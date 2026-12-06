-- Mercy Cup, part 1: the race.
--
-- Every game a player finishes from Monday 00:00 UTC to Friday 16:00 UTC adds
-- to their cup points. The top 50 at the close play the weekend knockout
-- (part 2). Run once in the Supabase SQL Editor. Additive: four tables, one
-- trigger, read functions for the app, and the row for Mercy Cup #1.
--
-- Cup points use the all-time weights and walkover rule, with two
-- differences: they never count 2x (announcement days or prize boosts), so
-- a weekend of 2x can't decide the race, and they start from zero every cup.
--
-- The app checks for these functions once and hides the cup if they are
-- missing, so the frontend can merge before or after this runs.

begin;

-- The foreign keys lock auth.users briefly; never queue sign-ups behind this.
set local lock_timeout = '2s';

-- One row per cup. The id is the number players see: Mercy Cup #1.
create table if not exists public.cups (
    id int primary key check (id >= 0),
    starts_at timestamptz not null,
    closes_at timestamptz not null,
    start_bar int not null default 4500 check (start_bar > 0),
    -- A rehearsal cup tests the weekend on short clocks. It counts no games
    -- and the app never shows it.
    rehearsal boolean not null default false,
    check (closes_at > starts_at)
);

create table if not exists public.cup_points (
    cup_id int not null references public.cups (id) on delete cascade,
    user_id uuid not null references auth.users (id) on delete cascade,
    points int not null default 0,
    games int not null default 0,
    -- When the player last gained points. The last tie-break: whoever
    -- reached the score first ranks higher.
    reached_at timestamptz not null,
    primary key (cup_id, user_id)
);

create index if not exists cup_points_rank on public.cup_points (cup_id, points desc, games, reached_at);

-- One row per player per UTC day played in a cup; each day is worth 25 once.
create table if not exists public.cup_days (
    cup_id int not null references public.cups (id) on delete cascade,
    user_id uuid not null references auth.users (id) on delete cascade,
    day date not null,
    primary key (cup_id, user_id, day)
);

-- The bar for each hour, written by the first read in that hour, so every
-- player sees the same number all hour.
create table if not exists public.cup_bar_hours (
    cup_id int not null references public.cups (id) on delete cascade,
    hour timestamptz not null,
    bar int not null,
    primary key (cup_id, hour)
);

alter table public.cups enable row level security;
alter table public.cup_points enable row level security;
alter table public.cup_days enable row level security;
alter table public.cup_bar_hours enable row level security;
revoke all on table public.cups, public.cup_points, public.cup_days, public.cup_bar_hours from anon, authenticated;

-- Adds a saved game to the cup it was played in, if any.
create or replace function public.add_game_to_cup_points()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    cup int;
    game_points int;
    new_days integer := 0;
begin
    if new.played_at is null then
        return null;
    end if;

    select id into cup from cups
    where not rehearsal and new.played_at >= starts_at and new.played_at < closes_at
    order by starts_at desc
    limit 1;
    if cup is null then
        return null;
    end if;

    game_points :=
        case when (new.is_bot_game or new.cards_played_total >= 5) then
            case new.result when 'won' then 100 when 'lost' then 12 when 'eliminated' then 12 else 0 end
        else 0 end
        + new.draw_cards_played * 2
        + new.biggest_stack_survived * 3
        + new.uno_calls * 4;

    insert into cup_days (cup_id, user_id, day)
    values (cup, new.user_id, (new.played_at at time zone 'UTC')::date)
    on conflict do nothing;
    get diagnostics new_days = row_count;
    game_points := game_points + 25 * new_days;

    insert into cup_points as p (cup_id, user_id, points, games, reached_at)
    values (cup, new.user_id, game_points, 1, new.played_at)
    on conflict (cup_id, user_id) do update
        set points = p.points + excluded.points,
            games = p.games + 1,
            reached_at = case when excluded.points > 0 then excluded.reached_at else p.reached_at end;

    return null;
exception when others then
    -- A failed tally must never cost a player their saved game. rebuild_cup_points repairs the cup.
    raise warning 'add_game_to_cup_points(%): %', new.user_id, sqlerrm;
    return null;
end;
$$;

revoke execute on function public.add_game_to_cup_points() from public, anon, authenticated;

create or replace trigger game_results_cup_points
after insert on public.game_results
for each row execute function public.add_game_to_cup_points();

-- For the SQL Editor: recounts one cup from game_results, if the trigger
-- missed games (it was installed late, or a tally failed).
create or replace function public.rebuild_cup_points(p_cup int)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    c cups;
begin
    select * into c from cups where id = p_cup;
    if not found then
        raise exception 'rebuild_cup_points: no cup %', p_cup;
    end if;

    delete from cup_points where cup_id = p_cup;
    delete from cup_days where cup_id = p_cup;

    insert into cup_days (cup_id, user_id, day)
    select distinct p_cup, user_id, (played_at at time zone 'UTC')::date
    from game_results
    where played_at >= c.starts_at and played_at < c.closes_at;

    insert into cup_points (cup_id, user_id, points, games, reached_at)
    select p_cup, g.user_id, g.points + 25 * d.days, g.games, g.reached_at
    from (
        select
            user_id,
            count(*) as games,
            max(played_at) as reached_at,
            sum(
                case when (is_bot_game or cards_played_total >= 5) then
                    case result when 'won' then 100 when 'lost' then 12 when 'eliminated' then 12 else 0 end
                else 0 end
                + draw_cards_played * 2
                + biggest_stack_survived * 3
                + uno_calls * 4
            ) as points
        from game_results
        where played_at >= c.starts_at and played_at < c.closes_at
        group by user_id
    ) g
    join (
        select user_id, count(*) as days from cup_days where cup_id = p_cup group by user_id
    ) d using (user_id);
end;
$$;

revoke execute on function public.rebuild_cup_points(int) from public, anon, authenticated;

-- The bar right now. It starts at the cup's start_bar. Once 50 players are
-- at or above it, each hour it moves up to the 50th-best score rounded down
-- to the hundred, and it never goes down. It is a guide during the week:
-- the close takes the top 50 by rank, whatever the bar says.
create or replace function public.cup_bar(p_cup int)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
    c cups;
    this_hour timestamptz;
    bar_now int;
    previous int;
    above int;
    fiftieth int;
begin
    select * into c from cups where id = p_cup;
    if not found then
        return null;
    end if;

    -- The bar stops moving at the close.
    this_hour := date_trunc('hour', least(now(), c.closes_at));
    select bar into bar_now from cup_bar_hours where cup_id = p_cup and hour = this_hour;
    if found then
        return bar_now;
    end if;

    select coalesce(max(bar), c.start_bar) into previous
    from cup_bar_hours where cup_id = p_cup and hour < this_hour;

    bar_now := previous;
    select count(*) into above from cup_points where cup_id = p_cup and points >= previous;
    if above >= 50 then
        select points into fiftieth from cup_points
        where cup_id = p_cup
        order by points desc, games, reached_at
        offset 49 limit 1;
        bar_now := greatest(previous, (fiftieth / 100) * 100);
    end if;

    insert into cup_bar_hours (cup_id, hour, bar) values (p_cup, this_hour, bar_now)
    on conflict do nothing;
    select bar into bar_now from cup_bar_hours where cup_id = p_cup and hour = this_hour;
    return bar_now;
end;
$$;

revoke execute on function public.cup_bar(int) from public, anon, authenticated;

-- The cup the app shows: the one whose week (Monday to Sunday) is now.
-- bar_live is true once 50 players have passed the starting bar, which is
-- when the bar starts to rise. next_rise_at is null when it can't rise again.
create or replace function public.current_cup()
returns table (
    id int,
    starts_at timestamptz,
    closes_at timestamptz,
    start_bar int,
    bar int,
    bar_live boolean,
    next_rise_at timestamptz,
    players bigint,
    above_bar bigint,
    -- The signed-in player's rank and points; null before their first game.
    my_rank bigint,
    my_points int
)
language plpgsql
security definer
set search_path = public
as $$
declare
    c cups;
    bar_now int;
    live boolean;
    mine cup_points;
    mine_rank bigint;
begin
    select * into c from cups
    where not cups.rehearsal and now() >= cups.starts_at and now() < cups.starts_at + interval '7 days'
    order by cups.starts_at desc
    limit 1;
    if not found then
        return;
    end if;

    bar_now := cup_bar(c.id);
    live := (select count(*) from cup_points p where p.cup_id = c.id and p.points >= c.start_bar) >= 50;

    -- Same order as the leaderboard: points, then fewer games, then who got there first.
    select * into mine from cup_points p where p.cup_id = c.id and p.user_id = auth.uid();
    if found then
        select count(*) + 1 into mine_rank from cup_points p
        where p.cup_id = c.id
          and (p.points > mine.points
               or (p.points = mine.points and p.games < mine.games)
               or (p.points = mine.points and p.games = mine.games and p.reached_at < mine.reached_at));
    end if;

    return query
    select
        c.id,
        c.starts_at,
        c.closes_at,
        c.start_bar,
        bar_now,
        live,
        case when live and date_trunc('hour', now()) + interval '1 hour' < c.closes_at
             then date_trunc('hour', now()) + interval '1 hour' end,
        (select count(*) from cup_points p where p.cup_id = c.id),
        (select count(*) from cup_points p where p.cup_id = c.id and p.points >= bar_now),
        mine_rank,
        mine.points;
end;
$$;

grant execute on function public.current_cup() to anon, authenticated;

-- The cup's own leaderboard: points, then fewer games, then who got there first.
create or replace function public.cup_leaderboard(p_cup int, max_rows int default 60)
returns table (
    rank bigint,
    user_id uuid,
    username text,
    share_code text,
    country text,
    skin text,
    points int,
    games int,
    is_me boolean
)
language sql
security definer
set search_path = public
stable
as $$
    select
        row_number() over (order by cp.points desc, cp.games, cp.reached_at) as rank,
        cp.user_id,
        coalesce(pr.username, 'PLAYER') as username,
        pr.share_code,
        pr.country,
        pr.equipped_card_back as skin,
        cp.points,
        cp.games,
        (auth.uid() is not null and cp.user_id = auth.uid()) as is_me
    from cup_points cp
    left join profiles pr on pr.id = cp.user_id
    where cp.cup_id = p_cup
    order by 1
    limit least(max_rows, 200);
$$;

grant execute on function public.cup_leaderboard(int, int) to anon, authenticated;

-- Mercy Cup #1: Monday 21 Dec 2026, 5:30 am IST, to Friday 25 Dec, 9:30 pm IST.
insert into public.cups (id, starts_at, closes_at, start_bar)
values (1, '2026-12-21 00:00:00+00', '2026-12-25 16:00:00+00', 4500)
on conflict (id) do nothing;

commit;

-- Check (read-only): the current cup, its bar and the top 5.
--
--   select * from current_cup();
--   select rank, username, points, games from cup_leaderboard(1, 5);
--
-- Repair a cup after a late install or a failed tally:
--
--   select rebuild_cup_points(1);
