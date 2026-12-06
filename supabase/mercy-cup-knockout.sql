-- Mercy Cup, part 2: the knockout. Run after mercy-cup.sql and inbox.sql.
--
-- The cup director (the game server's '!cup' object) runs the weekend
-- through the service-role functions here: close the race, send the
-- invites, seat each round from the players who checked in, record each
-- table's result and build the next round. Every step is safe to run twice.
-- Players reach two functions: check in, and read their own knockout state.
--
-- Round 1: the top 50 at the close, reserves are players 51 to 60 with an
-- account. Semi-final: the top 2 of each round-1 table, reserves are the
-- round-1 third places by points. Final: each semi-final table's winner, no
-- reserves and no check-in.

begin;

set local lock_timeout = '2s';

alter table public.cups add column if not exists closed_at timestamptz;
alter table public.cups add column if not exists invites_at timestamptz;
alter table public.cups add column if not exists invites_sent_at timestamptz;

create table if not exists public.cup_rounds (
    cup_id int not null references public.cups (id) on delete cascade,
    round smallint not null check (round between 1 and 3),
    checkin_opens_at timestamptz not null,
    starts_at timestamptz not null,
    seated_at timestamptz,
    finished_at timestamptz,
    primary key (cup_id, round)
);

create table if not exists public.cup_entries (
    cup_id int not null,
    round smallint not null,
    user_id uuid not null references auth.users (id) on delete cascade,
    role text not null check (role in ('qualifier', 'reserve')),
    -- Order within the role: the race place in round 1, the previous round's result after.
    seed int not null,
    checked_in_at timestamptz,
    table_no int,
    -- The result at their table, once it has played.
    points int,
    wins int,
    place int,
    status text not null default 'invited'
        check (status in ('invited', 'removed', 'seated', 'no_show', 'through', 'out')),
    primary key (cup_id, round, user_id),
    foreign key (cup_id, round) references public.cup_rounds (cup_id, round) on delete cascade
);

create table if not exists public.cup_tables (
    cup_id int not null,
    round smallint not null,
    table_no int not null,
    room_code text not null,
    seats uuid[] not null,
    finished_at timestamptz,
    primary key (cup_id, round, table_no),
    foreign key (cup_id, round) references public.cup_rounds (cup_id, round) on delete cascade
);

alter table public.cup_rounds enable row level security;
alter table public.cup_entries enable row level security;
alter table public.cup_tables enable row level security;
revoke all on table public.cup_rounds, public.cup_entries, public.cup_tables from anon, authenticated;

-- 1st, 2nd, 3rd, 11th.
create or replace function public.cup_ordinal(n int)
returns text
language sql
immutable
as $$
    select n || case
        when n % 100 in (11, 12, 13) then 'th'
        when n % 10 = 1 then 'st'
        when n % 10 = 2 then 'nd'
        when n % 10 = 3 then 'rd'
        else 'th' end;
$$;

-- Closes the race: the weekend's times and the round-1 entries.
create or replace function public.cup_close(p_cup int)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    c cups;
    unit interval;
begin
    select * into c from cups where id = p_cup for update;
    if not found or c.closed_at is not null then
        return;
    end if;

    -- A rehearsal runs the same weekend on minutes instead of hours.
    unit := case when c.rehearsal then interval '1 minute' else interval '1 hour' end;

    insert into cup_rounds (cup_id, round, checkin_opens_at, starts_at) values
        (p_cup, 1, c.closes_at + unit * 22.5, c.closes_at + unit * 23),
        (p_cup, 2, c.closes_at + unit * 46.5, c.closes_at + unit * 47),
        (p_cup, 3, c.closes_at + unit * 48, c.closes_at + unit * 48)
    on conflict do nothing;

    insert into cup_entries (cup_id, round, user_id, role, seed)
    select p_cup, 1, ranked.user_id, case when ranked.rnk <= 50 then 'qualifier' else 'reserve' end, ranked.rnk
    from (
        select cp.user_id, u.is_anonymous,
               row_number() over (order by cp.points desc, cp.games, cp.reached_at) as rnk
        from cup_points cp
        join auth.users u on u.id = cp.user_id
        where cp.cup_id = p_cup
    ) ranked
    where ranked.rnk <= 50 or (ranked.rnk <= 60 and not coalesce(ranked.is_anonymous, false))
    on conflict do nothing;

    update cups set closed_at = now(), invites_at = c.closes_at + unit where id = p_cup;
end;
$$;

-- The inbox messages after the close: qualifiers, guests in the top 50,
-- reserves, and one shared message to everyone else who played.
create or replace function public.cup_send_invites(p_cup int)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    c cups;
    e record;
    everyone_else uuid[];
    when_line text := 'Round 1 is Saturday at 15:00 UTC (8:30 pm in India).';
begin
    select * into c from cups where id = p_cup for update;
    if not found or c.closed_at is null or c.invites_sent_at is not null then
        return;
    end if;
    -- Nobody outside the team ever sees a rehearsal's messages.
    if c.rehearsal then
        update cups set invites_sent_at = now() where id = p_cup;
        return;
    end if;

    for e in
        select ce.user_id, ce.role, ce.seed, coalesce(u.is_anonymous, false) as guest
        from cup_entries ce join auth.users u on u.id = ce.user_id
        where ce.cup_id = p_cup and ce.round = 1 and ce.status <> 'removed'
    loop
        if e.role = 'qualifier' and not e.guest then
            perform send_inbox_message(
                'You''re in the Mercy Cup knockout',
                format('You finished the qualifier %s. %s Tables of 5, 3 games each. Check in during the 30 minutes before to keep your seat.',
                       cup_ordinal(e.seed), when_line),
                'cup', 'SEE THE CUP', '/leaderboard/cup', array[e.user_id], interval '3 days');
        elsif e.role = 'qualifier' then
            perform send_inbox_message(
                'You''re in the knockout. Register to keep your seat',
                format('You finished the qualifier %s. Cup tables are for registered players. Register before check-in closes and you keep this account, your points and your place. %s',
                       cup_ordinal(e.seed), when_line),
                'cup', 'SEE THE CUP', '/leaderboard/cup', array[e.user_id], interval '3 days');
        else
            perform send_inbox_message(
                format('You''re reserve #%s for the knockout', e.seed - 50),
                format('You finished %s, just outside the top 50. If a qualifier doesn''t check in, their seat goes to the reserves who checked in, in order. Check in during the 30 minutes before round 1. %s',
                       cup_ordinal(e.seed), when_line),
                'cup', 'SEE THE CUP', '/leaderboard/cup', array[e.user_id], interval '3 days');
        end if;
    end loop;

    select array_agg(cp.user_id) into everyone_else
    from cup_points cp
    where cp.cup_id = p_cup
      and not exists (select 1 from cup_entries ce where ce.cup_id = p_cup and ce.round = 1 and ce.user_id = cp.user_id);
    if cardinality(everyone_else) > 0 then
        perform send_inbox_message(
            'The top 50 are set for the knockout',
            'The qualifier closed. Your final place is on the Mercy Cup board. ' || when_line || ' Watch any table and vote for who wins it.',
            'cup', 'SEE THE CUP', '/leaderboard/cup', everyone_else, interval '3 days');
    end if;

    update cups set invites_sent_at = now() where id = p_cup;
end;
$$;

-- Who sits down this round: checked-in players, qualifiers first, each in
-- seed order. The final has no check-in, so everyone invited to it counts.
create or replace function public.cup_lineup(p_cup int, p_round smallint)
returns table (user_id uuid, role text, seed int)
language sql
security definer
set search_path = public
stable
as $$
    select ce.user_id, ce.role, ce.seed
    from cup_entries ce
    where ce.cup_id = p_cup and ce.round = p_round and ce.status = 'invited'
      and (p_round = 3 or ce.checked_in_at is not null)
    order by (ce.role = 'reserve'), ce.seed;
$$;

-- The director dealt this round's tables. p_tables: [{table_no, room_code, seats: [uuid]}].
create or replace function public.cup_save_tables(p_cup int, p_round smallint, p_tables jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    if (select seated_at from cup_rounds where cup_id = p_cup and round = p_round) is not null then
        return;
    end if;

    insert into cup_tables (cup_id, round, table_no, room_code, seats)
    select p_cup, p_round, (t->>'table_no')::int, t->>'room_code',
           array(select jsonb_array_elements_text(t->'seats')::uuid)
    from jsonb_array_elements(p_tables) t
    on conflict do nothing;

    update cup_entries ce set status = 'seated', table_no = ct.table_no
    from cup_tables ct
    where ct.cup_id = p_cup and ct.round = p_round and ce.cup_id = p_cup and ce.round = p_round
      and ce.user_id = any (ct.seats);

    update cup_entries set status = 'no_show'
    where cup_id = p_cup and round = p_round and status = 'invited';

    update cup_rounds set seated_at = now() where cup_id = p_cup and round = p_round;
end;
$$;

-- Builds the next round from this one's results.
create or replace function public.cup_finish_round(p_cup int, p_round smallint)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    update cup_rounds set finished_at = coalesce(finished_at, now()) where cup_id = p_cup and round = p_round;

    -- Round 1 sends its top 2 through, the semi-final its winner. The final has no next round.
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
    end if;
end;
$$;

-- A table finished. p_results: [{user_id, points, wins}], best first.
-- Returns true when this was the round's last table. p_room must be the
-- table's saved room: a stray room opened by a retried seating is ignored.
drop function if exists public.cup_save_table_result(int, smallint, int, jsonb);
create or replace function public.cup_save_table_result(p_cup int, p_round smallint, p_table int, p_room text, p_results jsonb)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
    left_to_play int;
begin
    -- One table result at a time per round, so the last two tables reporting
    -- together can't both miss that the round is over.
    perform 1 from cup_rounds where cup_id = p_cup and round = p_round for update;

    update cup_tables set finished_at = now()
    where cup_id = p_cup and round = p_round and table_no = p_table and room_code = p_room and finished_at is null;
    if found then
        update cup_entries ce set points = (r.value->>'points')::int, wins = (r.value->>'wins')::int, place = r.ordinality
        from jsonb_array_elements(p_results) with ordinality r
        where ce.cup_id = p_cup and ce.round = p_round and ce.user_id = (r.value->>'user_id')::uuid;
    end if;

    select count(*) into left_to_play from cup_tables
    where cup_id = p_cup and round = p_round and finished_at is null;
    if left_to_play = 0 and (select finished_at from cup_rounds where cup_id = p_cup and round = p_round) is null then
        perform cup_finish_round(p_cup, p_round);
    end if;
    return left_to_play = 0;
end;
$$;

-- What the director needs to decide its next step, for the cups it runs:
-- any cup whose close is within two hours or whose weekend is still going.
create or replace function public.cup_director_state()
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', c.id,
        'rehearsal', c.rehearsal,
        'closes_at', c.closes_at,
        'closed', c.closed_at is not null,
        'invites_at', c.invites_at,
        'invited', c.invites_sent_at is not null,
        'rounds', (
            select coalesce(jsonb_agg(jsonb_build_object(
                'round', r.round, 'starts_at', r.starts_at,
                'seated', r.seated_at is not null, 'finished', r.finished_at is not null,
                'seated_at', r.seated_at) order by r.round), '[]'::jsonb)
            from cup_rounds r where r.cup_id = c.id
        ),
        'open_tables', (
            select coalesce(jsonb_agg(jsonb_build_object('round', t.round, 'table_no', t.table_no, 'room_code', t.room_code)), '[]'::jsonb)
            from cup_tables t where t.cup_id = c.id and t.finished_at is null
        )
    )), '[]'::jsonb)
    from cups c
    where c.closes_at <= now() + interval '2 hours'
      and c.closes_at > now() - interval '4 days'
      and not exists (select 1 from cup_rounds r where r.cup_id = c.id and r.round = 3 and r.finished_at is not null);
$$;

revoke execute on function public.cup_close(int) from public, anon, authenticated;
revoke execute on function public.cup_send_invites(int) from public, anon, authenticated;
revoke execute on function public.cup_lineup(int, smallint) from public, anon, authenticated;
revoke execute on function public.cup_save_tables(int, smallint, jsonb) from public, anon, authenticated;
revoke execute on function public.cup_finish_round(int, smallint) from public, anon, authenticated;
revoke execute on function public.cup_save_table_result(int, smallint, int, text, jsonb) from public, anon, authenticated;
revoke execute on function public.cup_director_state() from public, anon, authenticated;
grant execute on function public.cup_close(int) to service_role;
grant execute on function public.cup_send_invites(int) to service_role;
grant execute on function public.cup_lineup(int, smallint) to service_role;
grant execute on function public.cup_save_tables(int, smallint, jsonb) to service_role;
grant execute on function public.cup_save_table_result(int, smallint, int, text, jsonb) to service_role;
grant execute on function public.cup_finish_round(int, smallint) to service_role;
grant execute on function public.cup_director_state() to service_role;

-- A player checks in for a round of this week's cup. Answers:
-- checked_in, not_invited, register_first, not_open, closed.
create or replace function public.cup_check_in(p_round smallint)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
    r cup_rounds;
    e cup_entries;
begin
    if auth.uid() is null then
        return 'not_invited';
    end if;
    -- The caller's own cup this week, so a rehearsal cup can't hide the real one.
    select cr.* into r from cup_rounds cr
    join cups c on c.id = cr.cup_id
    join cup_entries ce on ce.cup_id = cr.cup_id and ce.round = cr.round and ce.user_id = auth.uid()
    where cr.round = p_round and now() >= c.starts_at and now() < c.starts_at + interval '7 days'
    order by c.starts_at desc limit 1;
    if not found then
        return 'not_invited';
    end if;
    select * into e from cup_entries where cup_id = r.cup_id and round = p_round and user_id = auth.uid();
    if not found or e.status in ('removed', 'through', 'out') then
        return 'not_invited';
    end if;
    if e.status = 'seated' then
        return 'checked_in';
    end if;
    if e.status = 'no_show' then
        return 'closed';
    end if;
    -- Cup tables are for registered players; the app can't talk its way past this.
    if coalesce((select is_anonymous from auth.users where id = auth.uid()), true) then
        return 'register_first';
    end if;
    if now() < r.checkin_opens_at then
        return 'not_open';
    end if;
    -- Check-in stays open until the round is dealt.
    if r.seated_at is not null then
        return 'closed';
    end if;
    update cup_entries set checked_in_at = coalesce(checked_in_at, now())
    where cup_id = r.cup_id and round = p_round and user_id = auth.uid();
    return 'checked_in';
end;
$$;

revoke execute on function public.cup_check_in(smallint) from public, anon;
grant execute on function public.cup_check_in(smallint) to authenticated;

-- The signed-in player's place in this week's knockout: their latest round.
create or replace function public.my_cup_knockout()
returns table (
    cup_id int,
    round smallint,
    role text,
    seed int,
    status text,
    checked_in boolean,
    checkin_opens_at timestamptz,
    starts_at timestamptz,
    round_seated boolean,
    table_no int,
    room_code text,
    points int,
    wins int,
    place int,
    registered boolean
)
language sql
security definer
set search_path = public
stable
as $$
    select ce.cup_id, ce.round, ce.role, ce.seed, ce.status, ce.checked_in_at is not null,
           r.checkin_opens_at, r.starts_at, r.seated_at is not null,
           ce.table_no, t.room_code, ce.points, ce.wins, ce.place,
           not coalesce((select is_anonymous from auth.users where id = auth.uid()), true)
    from cup_entries ce
    join cups c on c.id = ce.cup_id
    join cup_rounds r on r.cup_id = ce.cup_id and r.round = ce.round
    left join cup_tables t on t.cup_id = ce.cup_id and t.round = ce.round and t.table_no = ce.table_no
    -- A rehearsal shows only to the accounts entered in it.
    where ce.user_id = auth.uid()
      and now() >= c.starts_at and now() < c.starts_at + interval '7 days'
    order by ce.round desc
    limit 1;
$$;

revoke execute on function public.my_cup_knockout() from public, anon;
grant execute on function public.my_cup_knockout() to authenticated;

commit;

-- Remove an account from the knockout (cheating, farming). The seat goes to
-- a reserve at seating time:
--
--   update cup_entries set status = 'removed'
--   where cup_id = 1 and round = 1 and user_id = (select id from profiles where username = 'SomePlayer');
--
-- Check the top 50 before the invites go out (an hour after the close):
--
--   select ce.seed, p.username, cp.points, cp.games, ce.role
--   from cup_entries ce join profiles p on p.id = ce.user_id
--   join cup_points cp on cp.cup_id = ce.cup_id and cp.user_id = ce.user_id
--   where ce.cup_id = 1 and ce.round = 1 order by ce.seed;
