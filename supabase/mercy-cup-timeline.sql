-- Mercy Cup, the race timeline: who got in, who took the lead, when the bar
-- rose. Run after mercy-cup.sql. Safe to run again. Until it runs, the app
-- shows no timeline and no bar chart.
--
-- This file replaces add_game_to_cup_points and cup_bar from mercy-cup.sql
-- with the same bodies plus one guarded write each. Re-running mercy-cup.sql
-- drops the writes again: re-run this file after it.
--
-- A moment is written once, when it happens. Writes are cheap (indexed reads
-- on cup_points) and wrapped, so a failed write never costs a player their
-- tally or the bar its hour.
--
-- Each moment is also pushed live on the private Realtime topic cup:<id>.
-- The one policy below lets any player receive on cup topics and nobody send,
-- so no one can broadcast a fake moment to everyone else.

begin;

set local lock_timeout = '2s';

create table if not exists public.cup_events (
    id bigint generated always as identity primary key,
    cup_id int not null references public.cups (id) on delete cascade,
    -- in: passed the bar (value = how many are past it now)
    -- lead: took #1 (value = their points)
    -- bar: the bar rose (value = the new bar)
    -- full: 50 players passed the starting bar, so the bar starts rising
    kind text not null check (kind in ('in', 'lead', 'bar', 'full')),
    user_id uuid references auth.users (id) on delete cascade,
    value int,
    at timestamptz not null default now()
);

create index if not exists cup_events_latest on public.cup_events (cup_id, at desc);
-- The bar rises at most once an hour, and the bar fills once per cup.
create unique index if not exists cup_events_one_bar_an_hour on public.cup_events (cup_id, at) where kind = 'bar';
create unique index if not exists cup_events_one_full on public.cup_events (cup_id) where kind = 'full';

alter table public.cup_events enable row level security;
revoke all on table public.cup_events from anon, authenticated;

-- mercy-cup.sql's tally, plus: a player passing the bar, and a new #1.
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
    before_points int;
    after_points int;
    bar_now int;
    top_other int;
    past_bar int;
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
            reached_at = case when excluded.points > 0 then excluded.reached_at else p.reached_at end
    returning points into after_points;

    -- Taken from the row this save wrote, so two games saving at once each see their own step.
    before_points := after_points - game_points;
    if after_points > before_points then
        begin
            select bar into bar_now from cup_bar_hours where cup_id = cup order by hour desc limit 1;
            if bar_now is null then
                select start_bar into bar_now from cups where id = cup;
            end if;
            if before_points < bar_now and after_points >= bar_now then
                select count(*) into past_bar from cup_points where cup_id = cup and points >= bar_now;
                insert into cup_events (cup_id, kind, user_id, value, at)
                values (cup, 'in', new.user_id, past_bar, new.played_at);
            end if;
        exception when others then null;
        end;

        begin
            select max(points) into top_other from cup_points where cup_id = cup and user_id <> new.user_id;
            if top_other is not null and before_points <= top_other and after_points > top_other then
                insert into cup_events (cup_id, kind, user_id, value, at)
                values (cup, 'lead', new.user_id, after_points, new.played_at);
            end if;
        exception when others then null;
        end;
    end if;

    return null;
exception when others then
    -- A failed tally must never cost a player their saved game. rebuild_cup_points repairs the cup.
    raise warning 'add_game_to_cup_points(%): %', new.user_id, sqlerrm;
    return null;
end;
$$;

revoke execute on function public.add_game_to_cup_points() from public, anon, authenticated;

-- mercy-cup.sql's bar, plus: the bar rising, and the moment 50 pass the start.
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
    wrote int;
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
    get diagnostics wrote = row_count;

    -- Only the call that wrote this hour's row records it, so a moment is written once.
    if wrote > 0 and not c.rehearsal then
        if above >= 50 and previous = c.start_bar then
            begin
                insert into cup_events (cup_id, kind, value, at)
                values (p_cup, 'full', c.start_bar, this_hour)
                on conflict do nothing;
            exception when others then null;
            end;
        end if;
        if bar_now > previous then
            begin
                insert into cup_events (cup_id, kind, value, at)
                values (p_cup, 'bar', bar_now, this_hour)
                on conflict do nothing;
            exception when others then null;
            end;
        end if;
    end if;

    select bar into bar_now from cup_bar_hours where cup_id = p_cup and hour = this_hour;
    return bar_now;
end;
$$;

revoke execute on function public.cup_bar(int) from public, anon, authenticated;

-- The latest moments, newest first, with the name and share code the app links to.
create or replace function public.cup_timeline(p_cup int, max_rows int default 20)
returns table (kind text, user_id uuid, username text, share_code text, value int, at timestamptz, total bigint)
language sql
security definer
set search_path = public
stable
as $$
    select e.kind, e.user_id,
           case when e.user_id is not null then coalesce(p.username, 'PLAYER') end,
           p.share_code, e.value, e.at,
           count(*) over () as total
    from cup_events e
    left join profiles p on p.id = e.user_id
    where e.cup_id = p_cup
    order by e.at desc, e.id desc
    limit least(greatest(max_rows, 1), 100);
$$;

revoke execute on function public.cup_timeline(int, int) from public;
grant execute on function public.cup_timeline(int, int) to anon, authenticated;

-- The bar hour by hour, for the chart.
create or replace function public.cup_bar_history(p_cup int)
returns table (hour timestamptz, bar int)
language sql
security definer
set search_path = public
stable
as $$
    select h.hour, h.bar from cup_bar_hours h where h.cup_id = p_cup order by h.hour;
$$;

revoke execute on function public.cup_bar_history(int) from public;
grant execute on function public.cup_bar_history(int) to anon, authenticated;

-- Push every new moment to the players watching, with the name the app shows.
create or replace function public.cup_events_broadcast()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    who_name text;
    who_code text;
begin
    if new.user_id is not null then
        select coalesce(p.username, 'PLAYER'), p.share_code into who_name, who_code
        from profiles p where p.id = new.user_id;
        who_name := coalesce(who_name, 'PLAYER');
    end if;
    perform realtime.send(
        jsonb_build_object(
            'kind', new.kind,
            'user_id', new.user_id,
            'username', who_name,
            'share_code', who_code,
            'value', new.value,
            'at', new.at
        ),
        'moment', 'cup:' || new.cup_id, true);
    return null;
exception when others then
    -- A moment that fails to push is still on the timeline for the next read.
    return null;
end;
$$;

revoke execute on function public.cup_events_broadcast() from public, anon, authenticated;

create or replace trigger cup_events_broadcast
after insert on public.cup_events
for each row execute function public.cup_events_broadcast();

-- Receive-only: players can listen on cup topics; there is no insert policy,
-- so a client can never send on them.
drop policy if exists "cup moments: anyone can listen" on realtime.messages;
create policy "cup moments: anyone can listen"
on realtime.messages for select to anon, authenticated
using (realtime.topic() like 'cup:%' and realtime.messages.extension = 'broadcast');

commit;
