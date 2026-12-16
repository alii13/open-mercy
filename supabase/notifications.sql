-- Notifications: something another player did that this player should hear
-- about, live in the bell inbox. Run in the Supabase SQL Editor BEFORE
-- follow.sql and invites.sql. Additive: one table, one policy, four functions,
-- one publication change. Safe to re-run.
--
-- To add a kind:
--   1. Where the thing happens, in its SECURITY DEFINER function:
--        perform notify(p_user => them, p_kind => 'dare', p_actor => me,
--                       p_data => jsonb_build_object('date', d), p_key => d::text);
--   2. One entry in frontend/src/utils/notifications.ts: its words, its icon
--      and where a tap goes. An app that does not know the kind skips it.
-- Nothing else: the list, the red count, the live update, the read state and
-- the grouping are shared.
--
-- Messages from Open Mercy itself stay in inbox_messages (inbox.sql). The app
-- shows both in one list.

create table if not exists public.notifications (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    kind text not null check (kind ~ '^[a-z_]{1,32}$'),
    -- Who did it. The name is read fresh each time, so a rename shows.
    actor_id uuid not null references auth.users(id) on delete cascade,
    -- What the tap needs, such as a room code. Never anything private.
    data jsonb not null default '{}',
    -- Tells two of the same kind from the same person apart: a room code, say.
    key text not null default '',
    created_at timestamptz not null default now(),
    read_at timestamptz,
    -- Taken back (an unfollow, a block). Kept, so doing it again is not news.
    gone boolean not null default false,
    unique (user_id, kind, actor_id, key)
);

create index if not exists notifications_user_idx on notifications (user_id, created_at desc);
create index if not exists notifications_actor_idx on notifications (actor_id);

-- Realtime only delivers a row its reader may SELECT. Yours, and no writes. Not
-- the taken-back ones: they would say who unfollowed or blocked you.
alter table notifications enable row level security;
revoke all on notifications from anon, authenticated;
grant select on notifications to authenticated;
drop policy if exists notifications_read_own on notifications;
create policy notifications_read_own on notifications for select using (user_id = auth.uid() and not gone);

do $$
begin
    alter publication supabase_realtime add table notifications;
exception when duplicate_object then null;
end;
$$;

-- For other functions only. Once per person and key: doing it again brings a
-- taken-back one into the list with its first date, unlit. p_again is for the
-- things that are news every time, such as an invite to play.
create or replace function public.notify(
    p_user uuid,
    p_kind text,
    p_actor uuid,
    p_data jsonb default '{}',
    p_key text default '',
    p_again boolean default false
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    if p_user is null or p_actor is null or p_user = p_actor then return; end if;

    -- The list goes back 30 days, so nothing older is worth keeping.
    delete from notifications where user_id = p_user and created_at < now() - interval '30 days';
    -- Deleted and added back rather than updated: the app listens for new rows.
    if p_again then
        delete from notifications where user_id = p_user and kind = p_kind and actor_id = p_actor and key = p_key;
    end if;

    insert into notifications (user_id, kind, actor_id, data, key)
    values (p_user, p_kind, p_actor, p_data, p_key)
    on conflict (user_id, kind, actor_id, key) do update set gone = false, data = excluded.data;
end;
$$;

revoke execute on function public.notify(uuid, text, uuid, jsonb, text, boolean) from public, anon, authenticated;

-- For other functions only: p_actor took it back. No kind means everything
-- between the two, for a block.
create or replace function public.unnotify(p_user uuid, p_actor uuid, p_kind text default null)
returns void
language sql
security definer
set search_path = public
as $$
    update notifications set gone = true
    where user_id = p_user and actor_id = p_actor and (p_kind is null or kind = p_kind) and not gone
$$;

revoke execute on function public.unnotify(uuid, uuid, text) from public, anon, authenticated;

-- My newest 50 from the last 30 days.
create or replace function public.my_notifications()
returns table (
    id uuid,
    kind text,
    actor_id uuid,
    actor_name text,
    actor_code text,
    data jsonb,
    created_at timestamptz,
    is_read boolean
)
language sql
security definer
set search_path = public
stable
as $$
    select n.id, n.kind, n.actor_id, p.username, p.share_code, n.data, n.created_at, n.read_at is not null
    from notifications n
    join profiles p on p.id = n.actor_id
    where n.user_id = auth.uid()
      and not n.gone
      and n.created_at > now() - interval '30 days'
    order by n.created_at desc
    limit 50
$$;

revoke execute on function public.my_notifications() from public, anon;
grant execute on function public.my_notifications() to authenticated;

-- The ones the app had on screen, so one that lands in between stays new.
create or replace function public.mark_notifications_read(p_ids uuid[])
returns void
language sql
security definer
set search_path = public
as $$
    update notifications set read_at = now()
    where user_id = auth.uid() and id = any (p_ids[1:50]) and read_at is null
$$;

revoke execute on function public.mark_notifications_read(uuid[]) from public, anon;
grant execute on function public.mark_notifications_read(uuid[]) to authenticated;
