-- Follow: anyone can follow anyone, and nobody has to say yes. Run in the
-- Supabase SQL Editor AFTER friends.sql, presence.sql and notifications.sql, then
-- run friends-recent.sql again. Additive: one table, eight functions. No rows move.
-- Safe to re-run.
--
-- The follows live in `friendships`, which already holds them one row per pair:
--   pending   requester follows addressee
--   accepted  they follow each other
--   blocked   neither follows the other, and neither can
--   declined  nobody follows anybody (only the older apps write this)
-- One row for both directions means an installed app that still says "Add
-- friend" and the site that says "Follow" always agree, and everything that
-- asks for an accepted row (chat, pings) reads as "they follow each other".
--
-- created_at is when the requester followed; responded_at is when the
-- addressee followed back.

-- --- The log ------------------------------------------------------------------

-- Every follow of the last day. Unfollowing removes the pair's row, so a daily
-- limit counted there would hand the slot straight back.
create table if not exists public.follow_log (
    id bigint generated always as identity primary key,
    follower_id uuid not null references auth.users(id) on delete cascade,
    followed_id uuid not null references auth.users(id) on delete cascade,
    at timestamptz not null default now()
);

create index if not exists follow_log_follower_idx on follow_log (follower_id, at);
create index if not exists follow_log_followed_idx on follow_log (followed_id);

alter table follow_log enable row level security;
revoke all on follow_log from anon, authenticated;

-- --- Follow -------------------------------------------------------------------

-- A claimed account: a confirmed email, Google or Apple. For other functions only.
create or replace function public.is_claimed(p_user uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
    select exists (
        select 1 from auth.users
        where id = p_user and not coalesce(is_anonymous, false) and email_confirmed_at is not null
    )
$$;

revoke execute on function public.is_claimed(uuid) from public, anon, authenticated;

-- Returns: followed, already, blocked, register_first, rate_limited, self,
-- not_found, unauthorized.
--
-- Only a claimed account can follow. Anyone can make a guest account in one tap, so guests who could follow would
-- make every count worthless. Guests can be followed, and follows they made
-- before this rule stay.
create or replace function public.follow_player(p_user uuid)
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
    if not exists (select 1 from profiles where id = p_user) then return 'not_found'; end if;

    -- Mine first, so two tabs cannot both take the last slot of the day; then
    -- the pair's, so two people following each other at once end up mutual.
    perform pg_advisory_xact_lock(hashtextextended('follow:' || me::text, 0));
    perform pg_advisory_xact_lock(hashtextextended('follow:' || least(me, p_user)::text || greatest(me, p_user)::text, 0));

    select * into pair from friendships
    where least(requester_id, addressee_id) = least(me, p_user)
      and greatest(requester_id, addressee_id) = greatest(me, p_user)
    for update;

    if pair.status = 'accepted' or (pair.status = 'pending' and pair.requester_id = me) then return 'already'; end if;

    if not is_claimed(me) then return 'register_first'; end if;

    -- After the claim check, so throwaway accounts cannot probe who blocked whom.
    if pair.status = 'blocked' then return 'blocked'; end if;

    -- Stops a script, not a sociable player.
    if (select count(*) from follow_log where follower_id = me and at > now() - interval '24 hours') >= 50 then
        return 'rate_limited';
    end if;

    if pair.status = 'pending' then
        update friendships set status = 'accepted', responded_at = now()
        where requester_id = p_user and addressee_id = me;
    elsif pair.status = 'declined' then
        update friendships
        set requester_id = me, addressee_id = p_user, status = 'pending', created_at = now(), responded_at = null
        where requester_id = pair.requester_id and addressee_id = pair.addressee_id;
    else
        insert into friendships (requester_id, addressee_id, status) values (me, p_user, 'pending')
        on conflict do nothing;
        -- Only a block placed in this same moment can have taken the pair's row.
        if not found then return 'blocked'; end if;
    end if;

    delete from follow_log where follower_id = me and at < now() - interval '2 days';
    insert into follow_log (follower_id, followed_id) values (me, p_user);
    perform notify(p_user => p_user, p_kind => 'follow', p_actor => me);
    return 'followed';
end;
$$;

revoke execute on function public.follow_player(uuid) from public, anon;
grant execute on function public.follow_player(uuid) to authenticated;

-- Stops me following them. If they follow me, they still do: the row turns
-- round so they are the requester, dated when they followed. They are not told.
create or replace function public.unfollow_player(p_user uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
    me uuid := auth.uid();
begin
    if me is null then return 'unauthorized'; end if;
    if p_user is null or p_user = me then return 'self'; end if;

    perform pg_advisory_xact_lock(hashtextextended('follow:' || least(me, p_user)::text || greatest(me, p_user)::text, 0));

    perform unnotify(p_user => p_user, p_actor => me, p_kind => 'follow');
    delete from friendships where requester_id = me and addressee_id = p_user and status = 'pending';
    if found then return 'unfollowed'; end if;

    update friendships
    set created_at = case when requester_id = me then coalesce(responded_at, created_at) else created_at end,
        requester_id = p_user, addressee_id = me, status = 'pending', responded_at = null
    where status = 'accepted'
      and least(requester_id, addressee_id) = least(me, p_user)
      and greatest(requester_id, addressee_id) = greatest(me, p_user);
    if found then return 'unfollowed'; end if;
    return 'not_found';
end;
$$;

revoke execute on function public.unfollow_player(uuid) from public, anon;
grant execute on function public.unfollow_player(uuid) to authenticated;

-- "Add friend" in an installed app is a follow, under the same rules. The
-- answers are the ones those apps know; a guest there reads "Try again".
create or replace function public.send_friend_request(p_user uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
    result text := follow_player(p_user);
begin
    if result = 'register_first' then return 'failed'; end if;
    if result <> 'followed' then return result; end if;
    if exists (select 1 from friendships where requester_id = p_user and addressee_id = auth.uid() and status = 'accepted') then
        return 'accepted';
    end if;
    return 'sent';
end;
$$;

revoke execute on function public.send_friend_request(uuid) from public, anon;
grant execute on function public.send_friend_request(uuid) to authenticated;

-- --- Reads --------------------------------------------------------------------

-- Everyone I follow, everyone I blocked, and my newest 200 followers.
-- A block someone placed on me is not returned: there is nothing to act on.
create or replace function public.my_follows()
returns table (
    user_id uuid,
    username text,
    share_code text,
    skin text,
    last_seen_at timestamptz,
    i_follow boolean,
    follows_me boolean,
    blocked boolean
)
language sql
security definer
set search_path = public
stable
as $$
    with pairs as (
        select
            case when f.requester_id = auth.uid() then f.addressee_id else f.requester_id end as other,
            f.status = 'accepted' or (f.status = 'pending' and f.requester_id = auth.uid()) as i_follow,
            f.status = 'accepted' or (f.status = 'pending' and f.addressee_id = auth.uid()) as follows_me,
            f.status = 'blocked' as blocked,
            case when f.requester_id = auth.uid() then coalesce(f.responded_at, f.created_at) else f.created_at end as since
        from friendships f
        where (f.requester_id = auth.uid() or f.addressee_id = auth.uid())
          and f.status <> 'declined'
          and (f.status <> 'blocked' or f.blocked_by = auth.uid() or f.blocked_both)
    ),
    kept as (
        select * from pairs where i_follow or blocked
        union all
        (select * from pairs where follows_me and not i_follow order by since desc limit 200)
    )
    select
        k.other, p.username, p.share_code, p.equipped_card_back, p.last_seen_at,
        k.i_follow, k.follows_me, k.blocked
    from kept k
    join profiles p on p.id = k.other
    order by k.since desc
$$;

revoke execute on function public.my_follows() from public, anon;
grant execute on function public.my_follows() to authenticated;

-- Who counts as a follower in public: someone who has finished a real game (the
-- same guard as every score), so a throwaway account adds nothing on its own. You always see your own follow counted, so the number
-- moves when you press the button. No definer and no search_path, so Postgres
-- folds it into the two queries below instead of calling it per follower.
create or replace function public.counts_as_follower(p_follower uuid)
returns boolean
language sql
stable
as $$
    select p_follower = auth.uid() or exists (
        select 1 from public.game_results g
        where g.user_id = p_follower
          and (g.is_bot_game or g.cards_played_total >= 5)
    )
$$;

revoke execute on function public.counts_as_follower(uuid) from public, anon, authenticated;

-- The two public numbers on a profile.
create or replace function public.follow_counts(p_user uuid)
returns table (following int, followers int)
language sql
security definer
set search_path = public
stable
as $$
    select
        (count(*) filter (where f.status = 'accepted' or f.requester_id = p_user))::int,
        (count(*) filter (where (f.status = 'accepted' or f.addressee_id = p_user)
            and counts_as_follower(case when f.requester_id = p_user then f.addressee_id else f.requester_id end)))::int
    from friendships f
    where (f.requester_id = p_user or f.addressee_id = p_user)
      and f.status in ('pending', 'accepted')
$$;

revoke execute on function public.follow_counts(uuid) from public;
grant execute on function public.follow_counts(uuid) to anon, authenticated;

-- One of the two public lists, newest first, at most 200 people.
create or replace function public.follow_list(p_user uuid, p_tab text)
returns table (
    user_id uuid,
    username text,
    share_code text,
    last_seen_at timestamptz
)
language sql
security definer
set search_path = public
stable
as $$
    select p.id, p.username, p.share_code, p.last_seen_at
    from friendships f
    join profiles p on p.id = case when f.requester_id = p_user then f.addressee_id else f.requester_id end
    where (f.requester_id = p_user or f.addressee_id = p_user)
      and (
          (p_tab = 'following' and (f.status = 'accepted' or (f.status = 'pending' and f.requester_id = p_user)))
          or (p_tab = 'followers' and (f.status = 'accepted' or (f.status = 'pending' and f.addressee_id = p_user))
              and counts_as_follower(p.id))
      )
    order by case
        when (p_tab = 'following') = (f.requester_id = p_user) then f.created_at
        else coalesce(f.responded_at, f.created_at)
    end desc
    limit 200
$$;

revoke execute on function public.follow_list(uuid, text) from public;
grant execute on function public.follow_list(uuid, text) to anon, authenticated;
