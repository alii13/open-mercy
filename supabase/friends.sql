-- Friends. Run in the Supabase SQL Editor AFTER presence.sql (my_friends
-- returns last_seen_at). Additive: one table, five SECURITY DEFINER
-- functions, grants. Re-running the whole file is safe.
--
-- One row per pair, whichever way round the request went. The unique index on
-- (least, greatest) is what enforces that: without it A -> B and B -> A can
-- both exist, and "are we friends?" stops having one answer.
--
-- RLS is on and the table has no policies, so no client can read or write it
-- directly. Every path goes through the functions below, which is the only
-- place a rate limit or a block check can actually live.
--
-- On the revokes below: a new function is granted EXECUTE to PUBLIC by
-- Postgres and to anon by the project's default privileges, so both have to
-- be named. Revoking PUBLIC alone leaves anon holding its own grant - the
-- state this project was briefly in, where an unauthenticated caller could
-- still reach every function.
--
-- The auth.uid() check at the top of each body is the belt to that pair of
-- braces: even when a call gets through, it returns 'unauthorized', reads
-- nothing and writes nothing.

create table if not exists friendships (
    requester_id uuid not null references auth.users(id) on delete cascade,
    addressee_id uuid not null references auth.users(id) on delete cascade,
    status text not null check (status in ('pending', 'accepted', 'blocked', 'declined')),
    -- Who pressed block. Null unless status is 'blocked'; without it the row
    -- cannot say which side is unwelcome.
    blocked_by uuid references auth.users(id) on delete cascade,
    created_at timestamptz not null default now(),
    responded_at timestamptz,
    primary key (requester_id, addressee_id)
);

create unique index if not exists friendships_pair_idx
    on friendships (least(requester_id, addressee_id), greatest(requester_id, addressee_id));

create index if not exists friendships_addressee_idx on friendships (addressee_id, status);

-- Idempotent, so a database that ran an earlier copy of this file picks up
-- 'declined' instead of failing every refusal on the old check.
alter table friendships drop constraint if exists friendships_status_check;
alter table friendships add constraint friendships_status_check
    check (status in ('pending', 'accepted', 'blocked', 'declined'));

-- True when both sides pressed block. With room for only one blocker, the
-- second block was lost, and the first side could lift its own and come back.
alter table friendships add column if not exists blocked_both boolean not null default false;

alter table friendships enable row level security;

-- --- Writes -----------------------------------------------------------------

-- send_friend_request lives in follow.sql: asking is following.

-- Answer a request addressed to me. Declining keeps the row as 'declined'
-- rather than deleting it: a deleted refusal let the same person ask again
-- immediately, and handed their daily cap a free slot. The refusal expires
-- after a week in send_friend_request, so it bounds a pest without being a
-- permanent grudge.

create or replace function public.respond_friend_request(p_user uuid, p_accept boolean)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
    me uuid := auth.uid();
begin
    if me is null then return 'unauthorized'; end if;

    -- The locks follow_player takes, in its order, so an unfollow in this moment
    -- cannot turn an accept into a new follow.
    perform pg_advisory_xact_lock(hashtextextended('follow:' || me::text, 0));
    perform pg_advisory_xact_lock(hashtextextended('follow:' || least(me, p_user)::text || greatest(me, p_user)::text, 0));

    -- Accepting is following back, so it goes through follow_player (follow.sql)
    -- and its rules.
    if p_accept then
        if not exists (
            select 1 from friendships
            where requester_id = p_user and addressee_id = me and status = 'pending'
        ) then return 'not_found'; end if;
        if follow_player(p_user) not in ('followed', 'already') then return 'failed'; end if;
        return 'accepted';
    end if;

    update friendships set status = 'declined', responded_at = now()
    where requester_id = p_user and addressee_id = me and status = 'pending';
    if not found then return 'not_found'; end if;
    perform unnotify(p_user => me, p_actor => p_user, p_kind => 'follow');
    return 'declined';
end;
$$;

revoke execute on function public.respond_friend_request(uuid, boolean) from public, anon;
grant execute on function public.respond_friend_request(uuid, boolean) to authenticated;

-- Block. Overwrites whatever the pair had, including a follow both ways, and
-- follow_player refuses both directions afterwards. Both sides can block: each
-- block stands until the side that placed it lifts it.

create or replace function public.block_player(p_user uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
    me uuid := auth.uid();
    pair friendships%rowtype;
begin
    if me is null then return 'unauthorized'; end if;
    if p_user is null or p_user = me then return 'self'; end if;

    -- The same lock as follow_player, so a follow in this moment cannot make
    -- the block fail.
    perform pg_advisory_xact_lock(hashtextextended('follow:' || least(me, p_user)::text || greatest(me, p_user)::text, 0));

    select * into pair from friendships
    where least(requester_id, addressee_id) = least(me, p_user)
      and greatest(requester_id, addressee_id) = greatest(me, p_user)
    for update;

    if pair.status = 'blocked' then
        if pair.blocked_by <> me then
            update friendships set blocked_both = true
            where requester_id = pair.requester_id and addressee_id = pair.addressee_id;
        end if;
        return 'blocked';
    end if;

    delete from friendships
    where requester_id = pair.requester_id and addressee_id = pair.addressee_id;

    insert into friendships (requester_id, addressee_id, status, blocked_by, responded_at)
    values (me, p_user, 'blocked', me, now());
    perform unnotify(me, p_user);
    perform unnotify(p_user, me);
    perform drop_chat_request(me, p_user);
    return 'blocked';
end;
$$;

revoke execute on function public.block_player(uuid) from public, anon;
grant execute on function public.block_player(uuid) to authenticated;

-- Undo my own block. A block placed by the other side stays.

create or replace function public.unblock_player(p_user uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
    me uuid := auth.uid();
begin
    if me is null then return 'unauthorized'; end if;

    perform pg_advisory_xact_lock(hashtextextended('follow:' || least(me, p_user)::text || greatest(me, p_user)::text, 0));

    update friendships set blocked_by = p_user, blocked_both = false
    where status = 'blocked' and blocked_both
      and least(requester_id, addressee_id) = least(me, p_user)
      and greatest(requester_id, addressee_id) = greatest(me, p_user);
    if found then return 'unblocked'; end if;

    delete from friendships
    where status = 'blocked' and blocked_by = me
      and least(requester_id, addressee_id) = least(me, p_user)
      and greatest(requester_id, addressee_id) = greatest(me, p_user);
    if not found then return 'not_found'; end if;
    return 'unblocked';
end;
$$;

revoke execute on function public.unblock_player(uuid) from public, anon;
grant execute on function public.unblock_player(uuid) to authenticated;

-- --- Read -------------------------------------------------------------------

-- Everyone connected to me, in one round trip: accepted friends, requests in
-- both directions, and the people I have blocked. `incoming` is what the UI
-- needs to tell "they asked you" from "you asked them"; a block placed by the
-- other side is not returned at all, because there is nothing to act on.

create or replace function public.my_friends()
returns table (
    user_id uuid,
    username text,
    share_code text,
    skin text,
    last_seen_at timestamptz,
    status text,
    incoming boolean,
    created_at timestamptz
)
language sql
security definer
set search_path = public
stable
as $$
    select
        p.id,
        p.username,
        p.share_code,
        p.equipped_card_back,
        p.last_seen_at,
        f.status,
        f.addressee_id = auth.uid(),
        f.created_at
    from friendships f
    join profiles p
      on p.id = case when f.requester_id = auth.uid() then f.addressee_id else f.requester_id end
    where (f.requester_id = auth.uid() or f.addressee_id = auth.uid())
      and f.status <> 'declined'
      and (f.status <> 'blocked' or f.blocked_by = auth.uid() or f.blocked_both)
    order by f.created_at desc
$$;

revoke execute on function public.my_friends() from public, anon;
grant execute on function public.my_friends() to authenticated;

-- --- Removing a friend ------------------------------------------------------

-- Unfriend. Blocking was the only exit, and it is a much heavier hammer than
-- "we do not play any more" - it stops invites and requests in both
-- directions, permanently, and reads as an accusation. This just deletes the
-- pair row, so either side can ask again later.
--
-- Deliberately covers a pending request too: withdrawing one you sent should
-- not require the other person to answer it first.

create or replace function public.remove_friend(p_user uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
    me uuid := auth.uid();
begin
    if me is null then return 'unauthorized'; end if;

    perform pg_advisory_xact_lock(hashtextextended('follow:' || least(me, p_user)::text || greatest(me, p_user)::text, 0));

    delete from friendships
    where status in ('accepted', 'pending')
      and least(requester_id, addressee_id) = least(me, p_user)
      and greatest(requester_id, addressee_id) = greatest(me, p_user);
    if not found then return 'not_found'; end if;
    perform unnotify(p_user => me, p_actor => p_user, p_kind => 'follow');
    perform unnotify(p_user => p_user, p_actor => me, p_kind => 'follow');
    return 'removed';
end;
$$;

revoke execute on function public.remove_friend(uuid) from public, anon;
grant execute on function public.remove_friend(uuid) to authenticated;
