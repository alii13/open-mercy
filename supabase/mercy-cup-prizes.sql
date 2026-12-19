-- Mercy Cup, part 5: the prizes. Run after mercy-cup-follow.sql and
-- announcements.sql.
--
-- When the final ends, 1st, 2nd and 3rd get a medal for their profile and
-- 24, 12 or 6 hours of 2x points, which they start themselves within 14
-- days. Everyone gets the result in their inbox. A rehearsal awards nothing.
--
-- When the final ends it also adds next week's cup, so the "starts Monday"
-- in the result message holds. Delete that row to pause the cup.
--
-- This file replaces stamp_points_multiplier from announcements.sql so an
-- active prize boost doubles new games, and cup_finish_round from
-- mercy-cup-knockout.sql so the final awards the prizes. Re-running either
-- of those files drops the change again: re-run this file after it.

begin;

set local lock_timeout = '2s';

create table if not exists public.cup_medals (
    cup_id int not null references public.cups (id) on delete cascade,
    user_id uuid not null references auth.users (id) on delete cascade,
    place smallint not null check (place between 1 and 3),
    -- The winner can hide it; a hidden medal shows nowhere but their own profile.
    show boolean not null default true,
    awarded_at timestamptz not null default now(),
    primary key (cup_id, user_id)
);

create table if not exists public.cup_boosts (
    cup_id int not null references public.cups (id) on delete cascade,
    user_id uuid not null references auth.users (id) on delete cascade,
    hours smallint not null,
    start_by timestamptz not null,
    started_at timestamptz,
    ends_at timestamptz,
    primary key (cup_id, user_id)
);

create index if not exists cup_boosts_live on public.cup_boosts (user_id, ends_at);

alter table public.cups add column if not exists results_sent_at timestamptz;

alter table public.cup_medals enable row level security;
alter table public.cup_boosts enable row level security;
revoke all on table public.cup_medals, public.cup_boosts from anon, authenticated;

-- Medals, boosts and the result message, once.
create or replace function public.cup_award_prizes(p_cup int)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    c cups;
    names text[];
begin
    select * into c from cups where id = p_cup for update;
    if not found or c.rehearsal or c.results_sent_at is not null then
        return;
    end if;

    insert into cup_medals (cup_id, user_id, place)
    select p_cup, user_id, place from cup_entries
    where cup_id = p_cup and round = 3 and place between 1 and 3
    on conflict do nothing;

    insert into cup_boosts (cup_id, user_id, hours, start_by)
    select p_cup, user_id, case place when 1 then 24 when 2 then 12 else 6 end, now() + interval '14 days'
    from cup_entries
    where cup_id = p_cup and round = 3 and place between 1 and 3
    on conflict do nothing;

    select array_agg(coalesce(p.username, 'A player') order by e.place) into names
    from cup_entries e left join profiles p on p.id = e.user_id
    where e.cup_id = p_cup and e.round = 3 and e.place between 1 and 3;

    if cardinality(names) > 0 then
        perform send_inbox_message(
            format('%s won Mercy Cup #%s', names[1], p_cup),
            concat_ws(' ',
                case when cardinality(names) >= 2 then format('2nd %s.', names[2]) end,
                case when cardinality(names) >= 3 then format('3rd %s.', names[3]) end,
                format('Mercy Cup #%s starts Monday, and everyone starts at zero.', p_cup + 1)),
            'cup', 'SEE THE RESULTS', '/leaderboard/cup', null, interval '7 days');
    end if;

    -- Each of the three: where to start the 2x (the button on their profile).
    perform send_inbox_message(
        format('Your %s hours of 2x points are waiting', case e.place when 1 then 24 when 2 then 12 else 6 end),
        'Start them any time in the next 14 days. While they run, every game you play counts double.',
        'cup', 'START MY 2X', '/p/' || p.share_code, array[e.user_id], interval '14 days')
    from cup_entries e join profiles p on p.id = e.user_id
    where e.cup_id = p_cup and e.round = 3 and e.place between 1 and 3 and p.share_code is not null;

    insert into cups (id, starts_at, closes_at, start_bar)
    values (p_cup + 1, c.starts_at + interval '7 days', c.closes_at + interval '7 days', c.start_bar)
    on conflict (id) do nothing;

    update cups set results_sent_at = now() where id = p_cup;
end;
$$;

-- As in mercy-cup-knockout.sql, plus the prizes when the final ends.
-- mercy-cup-short-semi.sql replaces this: a semi-final at one table sends its top 2.
create or replace function public.cup_finish_round(p_cup int, p_round smallint)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    update cup_rounds set finished_at = coalesce(finished_at, now()) where cup_id = p_cup and round = p_round;

    update cup_entries set status = case when place <= (case when p_round = 1 then 2 else 1 end) and p_round < 3 then 'through' else 'out' end
    where cup_id = p_cup and round = p_round and status = 'seated';

    if p_round = 1 then
        insert into cup_entries (cup_id, round, user_id, role, seed)
        select p_cup, 2, user_id, 'qualifier', row_number() over (order by points desc, wins desc, seed)
        from cup_entries where cup_id = p_cup and round = 1 and status = 'through'
        on conflict do nothing;
        insert into cup_entries (cup_id, round, user_id, role, seed)
        select p_cup, 2, user_id, 'reserve', row_number() over (order by points desc, wins desc, seed)
        from cup_entries where cup_id = p_cup and round = 1 and place = 3
        on conflict do nothing;
    elsif p_round = 2 then
        insert into cup_entries (cup_id, round, user_id, role, seed)
        select p_cup, 3, user_id, 'qualifier', row_number() over (order by points desc, wins desc, seed)
        from cup_entries where cup_id = p_cup and round = 2 and status = 'through'
        on conflict do nothing;
    else
        perform cup_award_prizes(p_cup);
    end if;
end;
$$;

-- announcements.sql's stamp, plus a running prize boost: the bigger of the
-- two, never both.
create or replace function public.stamp_points_multiplier()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    new.points_multiplier := greatest(
        coalesce((
            select max(a.points_multiplier)
            from announcements a
            join announcement_players ap
              on ap.announcement_id = a.id and ap.user_id = new.user_id
            where a.points_multiplier is not null
              and new.played_at >= a.starts_at
              and new.played_at < a.ends_at
              and ap.joined_at <= new.played_at
        ), 1),
        case when exists (
            select 1 from cup_boosts b
            where b.user_id = new.user_id
              and b.started_at <= coalesce(new.played_at, now())
              and coalesce(new.played_at, now()) < b.ends_at
        ) then 2 else 1 end
    );
    return new;
exception when others then
    -- A failed stamp must never cost a player their saved game: count it once.
    raise warning 'stamp_points_multiplier(%): %', new.user_id, sqlerrm;
    new.points_multiplier := 1;
    return new;
end;
$$;

revoke execute on function public.stamp_points_multiplier() from public, anon, authenticated;
revoke execute on function public.cup_award_prizes(int) from public, anon, authenticated;

-- The signed-in player's medals and boosts, hidden medals included.
create or replace function public.my_cup_prizes()
returns table (cup_id int, place smallint, show boolean, awarded_at timestamptz, players bigint, hours smallint, start_by timestamptz, started_at timestamptz, ends_at timestamptz)
language sql
security definer
set search_path = public
stable
as $$
    select m.cup_id, m.place, m.show, m.awarded_at,
           (select count(*) from cup_points cp where cp.cup_id = m.cup_id),
           b.hours, b.start_by, b.started_at, b.ends_at
    from cup_medals m
    left join cup_boosts b on b.cup_id = m.cup_id and b.user_id = m.user_id
    where m.user_id = auth.uid()
    order by m.awarded_at desc;
$$;

-- Starts the player's 2x for that cup. Answers the end time, or null when
-- there is nothing to start (already started, too late, no prize).
create or replace function public.start_cup_boost(p_cup int)
returns timestamptz
language sql
security definer
set search_path = public
as $$
    update cup_boosts set started_at = now(), ends_at = now() + make_interval(hours => hours)
    where cup_id = p_cup and user_id = auth.uid() and started_at is null and now() < start_by
    returning ends_at;
$$;

create or replace function public.set_cup_medal_visible(p_cup int, p_show boolean)
returns void
language sql
security definer
set search_path = public
as $$
    update cup_medals set show = p_show where cup_id = p_cup and user_id = auth.uid();
$$;

revoke execute on function public.my_cup_prizes() from public, anon;
revoke execute on function public.start_cup_boost(int) from public, anon;
revoke execute on function public.set_cup_medal_visible(int, boolean) from public, anon;
grant execute on function public.my_cup_prizes() to authenticated;
grant execute on function public.start_cup_boost(int) to authenticated;
grant execute on function public.set_cup_medal_visible(int, boolean) to authenticated;

-- The medal beside names in lists: each player's best shown medal.
create or replace function public.cup_medals_for(p_users uuid[])
returns table (user_id uuid, place smallint, cup_id int)
language sql
security definer
set search_path = public
stable
as $$
    select distinct on (m.user_id) m.user_id, m.place, m.cup_id
    from cup_medals m
    where m.user_id = any (p_users[1:200]) and m.show
    order by m.user_id, m.place, m.cup_id desc;
$$;

-- A player's shown medals, for their profile's trophies.
create or replace function public.public_cup_trophies(p_user uuid)
returns table (cup_id int, place smallint, awarded_at timestamptz, players bigint)
language sql
security definer
set search_path = public
stable
as $$
    select m.cup_id, m.place, m.awarded_at, (select count(*) from cup_points cp where cp.cup_id = m.cup_id)
    from cup_medals m
    where m.user_id = p_user and m.show
    order by m.awarded_at desc;
$$;

grant execute on function public.cup_medals_for(uuid[]) to anon, authenticated;
grant execute on function public.public_cup_trophies(uuid) to anon, authenticated;

commit;
