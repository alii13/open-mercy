-- Mercy Cup, part 4: following the knockout and the cup emails. Run after
-- mercy-cup-watch.sql.
--
-- Three emails, all from the game server's cup director, each only once:
-- - invite: the qualifiers and reserves with an account, after the close;
-- - check-in: the players invited to a round, when its check-in opens;
-- - live: the followers, when round 1 starts.
-- Qualifier emails are about a seat the player won; follower emails go only
-- to players who tapped Follow. Every email carries a one-click unsubscribe
-- that turns cup emails off for that player (profiles.cup_emails).
--
-- This file replaces cup_director_state from mercy-cup-knockout.sql so the
-- director sees which emails are due. Re-running mercy-cup-knockout.sql
-- drops that again (no emails go out): re-run this file after it.

begin;

set local lock_timeout = '2s';

-- The app never reads this; only the unsubscribe link writes it.
alter table public.profiles add column if not exists cup_emails boolean not null default true;

alter table public.cups add column if not exists invite_emails_at timestamptz;
alter table public.cups add column if not exists live_emails_at timestamptz;
alter table public.cup_rounds add column if not exists checkin_emails_at timestamptz;

create table if not exists public.cup_followers (
    cup_id int not null references public.cups (id) on delete cascade,
    user_id uuid not null references auth.users (id) on delete cascade,
    followed_at timestamptz not null default now(),
    primary key (cup_id, user_id)
);

alter table public.cup_followers enable row level security;
revoke all on table public.cup_followers from anon, authenticated;

-- Follow (or stop following) this week's knockout. Answers: following,
-- not_following, register_first, no_cup. Following needs an account, so the
-- email has somewhere to go.
create or replace function public.cup_follow(p_follow boolean)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
    c int;
begin
    if auth.uid() is null then
        return 'register_first';
    end if;
    select id into c from cups
    where not rehearsal and now() >= starts_at and now() < starts_at + interval '7 days'
    order by starts_at desc limit 1;
    if c is null then
        return 'no_cup';
    end if;
    if not p_follow then
        delete from cup_followers where cup_id = c and user_id = auth.uid();
        return 'not_following';
    end if;
    if coalesce((select is_anonymous from auth.users where id = auth.uid()), true) then
        return 'register_first';
    end if;
    insert into cup_followers (cup_id, user_id) values (c, auth.uid()) on conflict do nothing;
    return 'following';
end;
$$;

create or replace function public.cup_is_following()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
    select exists (
        select 1 from cup_followers f join cups c on c.id = f.cup_id
        where f.user_id = auth.uid() and not c.rehearsal
          and now() >= c.starts_at and now() < c.starts_at + interval '7 days'
    );
$$;

revoke execute on function public.cup_follow(boolean) from public, anon;
grant execute on function public.cup_follow(boolean) to authenticated;
revoke execute on function public.cup_is_following() from public, anon;
grant execute on function public.cup_is_following() to authenticated;

-- Who gets one email. Registered players with an address who have not
-- turned cup emails off. A rehearsal emails nobody.
create or replace function public.cup_email_batch(p_cup int, p_kind text, p_round smallint default null)
returns table (user_id uuid, email text, username text, role text, seed int)
language sql
security definer
set search_path = public
stable
as $$
    select u.id, u.email::text, coalesce(p.username, 'there'), x.role, x.seed
    from (
        select ce.user_id, ce.role, ce.seed from cup_entries ce
        where p_kind = 'invite' and ce.cup_id = p_cup and ce.round = 1 and ce.status <> 'removed'
        union all
        select ce.user_id, ce.role, ce.seed from cup_entries ce
        where p_kind = 'checkin' and ce.cup_id = p_cup and ce.round = p_round and ce.status = 'invited'
        union all
        select f.user_id, null, null from cup_followers f
        where p_kind = 'live' and f.cup_id = p_cup
          -- Round 1's players are busy playing it.
          and not exists (select 1 from cup_entries ce where ce.cup_id = p_cup and ce.round = 1 and ce.user_id = f.user_id and ce.status = 'seated')
    ) x
    join auth.users u on u.id = x.user_id
    left join profiles p on p.id = x.user_id
    join cups c on c.id = p_cup
    where not c.rehearsal
      and not coalesce(u.is_anonymous, false)
      and u.email is not null and u.email <> ''
      and coalesce(p.cup_emails, true);
$$;

-- Records that a kind of email went out, so it never goes twice.
create or replace function public.cup_mark_emails(p_cup int, p_kind text, p_round smallint default null)
returns void
language sql
security definer
set search_path = public
as $$
    update cups set invite_emails_at = coalesce(invite_emails_at, now()) where id = p_cup and p_kind = 'invite';
    update cups set live_emails_at = coalesce(live_emails_at, now()) where id = p_cup and p_kind = 'live';
    update cup_rounds set checkin_emails_at = coalesce(checkin_emails_at, now())
    where cup_id = p_cup and round = p_round and p_kind = 'checkin';
$$;

-- The unsubscribe link (the game server checks its signature first).
create or replace function public.cup_unsubscribe(p_user uuid)
returns void
language sql
security definer
set search_path = public
as $$
    update profiles set cup_emails = false where id = p_user;
$$;

revoke execute on function public.cup_email_batch(int, text, smallint) from public, anon, authenticated;
revoke execute on function public.cup_mark_emails(int, text, smallint) from public, anon, authenticated;
revoke execute on function public.cup_unsubscribe(uuid) from public, anon, authenticated;
grant execute on function public.cup_email_batch(int, text, smallint) to service_role;
grant execute on function public.cup_mark_emails(int, text, smallint) to service_role;
grant execute on function public.cup_unsubscribe(uuid) to service_role;

-- The director's view gains the email markers. Same shape as before plus
-- four fields, so the director reads it either way.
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
        'invite_emails_sent', c.invite_emails_at is not null,
        'live_emails_sent', c.live_emails_at is not null,
        'rounds', (
            select coalesce(jsonb_agg(jsonb_build_object(
                'round', r.round, 'starts_at', r.starts_at, 'checkin_opens_at', r.checkin_opens_at,
                'seated', r.seated_at is not null, 'finished', r.finished_at is not null,
                'seated_at', r.seated_at, 'checkin_emails_sent', r.checkin_emails_at is not null) order by r.round), '[]'::jsonb)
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

commit;

-- How many followed, and how many will get the live email:
--
--   select count(*) from cup_followers where cup_id = 1;
--   select count(*) from cup_email_batch(1, 'live');
