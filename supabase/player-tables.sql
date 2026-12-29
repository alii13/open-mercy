-- One permanent table per player, at open-mercy.com/t/<name>. Run in the
-- Supabase SQL Editor AFTER friend-chat.sql (is_blocked_pair), notifications.sql
-- and invites.sql. Additive: two tables, ten functions. Safe to re-run.
--
-- The table is a room code that belongs to one player for good. The game server
-- opens it when somebody comes (POST /tables/open) and it closes like any other
-- private room, so a link sent today still works next year.
--
-- Links live apart from the player, because a name can change: a rename makes a
-- new link and the old one keeps opening the same table.

create table if not exists public.player_tables (
    user_id uuid primary key references auth.users(id) on delete cascade,
    -- Seven characters. Random rooms have six, so the two can never be the same room.
    code text not null unique check (code ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{7}$'),
    -- Which of the game server's three candidates for this code holds the table.
    -- Set on the first opening and never changed: two friends arriving together
    -- must land in one room.
    slot smallint check (slot between 0 and 2),
    mode text not null default 'official' check (mode in ('official', 'house', 'casual')),
    created_at timestamptz not null default now()
);

create table if not exists public.table_links (
    slug text primary key check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    user_id uuid not null references auth.users(id) on delete cascade,
    -- The name it was made from, before any number was added to keep it unique.
    base text not null,
    created_at timestamptz not null default now()
);

create index if not exists table_links_user_idx on table_links (user_id, created_at desc);

alter table player_tables enable row level security;
alter table table_links enable row level security;
revoke all on player_tables, table_links from anon, authenticated;

-- "Zoé  K." becomes zoe-k. Empty when nothing in the name can go in a link.
create or replace function public.table_slug(p_name text)
returns text
language sql
immutable
set search_path = public
as $$
    select trim(both '-' from left(trim(both '-' from
        regexp_replace(
            regexp_replace(lower(normalize(coalesce(p_name, ''), NFKD)), E'[\u0300-\u036f]', '', 'g'),
            '[^a-z0-9]+', '-', 'g')), 30))
$$;

revoke execute on function public.table_slug(text) from public, anon, authenticated;

-- This player's table and the link for the name they have now, made on first
-- use. For the functions below only. No row when there is no such player.
create or replace function public.ensure_table(p_user uuid)
returns table (slug text, code text, slot smallint, mode text, host_name text)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
    my_name text;
    wanted text;
    link text;
    candidate text;
    n int := 0;
begin
    select p.username into my_name from profiles p where p.id = p_user;
    if not found then return; end if;
    perform pg_advisory_xact_lock(hashtextextended('table:' || p_user::text, 0));

    while not exists (select 1 from player_tables t where t.user_id = p_user) loop
        insert into player_tables (user_id, code)
        select p_user, string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 1 + floor(random() * 31)::int, 1), '')
        from generate_series(1, 7)
        on conflict do nothing;
    end loop;

    wanted := table_slug(my_name);
    select l.slug into link from table_links l
    where l.user_id = p_user and l.base = wanted
    order by l.created_at desc limit 1;

    -- Ten names is plenty, and a cap stops one player from taking them all.
    if link is null and (select count(*) from table_links l where l.user_id = p_user) >= 10 then
        select l.slug into link from table_links l where l.user_id = p_user order by l.created_at desc limit 1;
    end if;

    while link is null loop
        n := n + 1;
        candidate := case
            when wanted = '' then 'table-' || (1000 + floor(random() * 999000)::int)
            when n = 1 then wanted
            when n < 10 then wanted || '-' || n
            else wanted || '-' || (1000 + floor(random() * 999000)::int)
        end;
        insert into table_links (slug, user_id, base) values (candidate, p_user, wanted)
        on conflict do nothing
        returning table_links.slug into link;
    end loop;

    return query select link, t.code, t.slot, t.mode, coalesce(nullif(btrim(my_name), ''), 'Player')
    from player_tables t where t.user_id = p_user;
end;
$$;

revoke execute on function public.ensure_table(uuid) from public, anon, authenticated;

-- My own link, for the row after a game.
create or replace function public.my_table()
returns text
language sql
security definer
set search_path = public
as $$
    select t.slug from ensure_table(auth.uid()) t
$$;

revoke execute on function public.my_table() from public, anon;
grant execute on function public.my_table() to authenticated;

-- Whose table a link opens, for the preview a chat app shows. The name only.
create or replace function public.table_host(p_slug text)
returns text
language sql
security definer
set search_path = public
stable
as $$
    select coalesce(nullif(btrim(p.username), ''), 'Player')
    from table_links l join profiles p on p.id = l.user_id
    where l.slug = lower(p_slug)
$$;

revoke execute on function public.table_host(text) from public;
grant execute on function public.table_host(text) to anon, authenticated;

-- --- For the game server only -------------------------------------------------

-- What the server needs to open a table. No link means the visitor's own, which
-- also saves the rules they picked. No row when nobody has that link.
create or replace function public.open_table(p_visitor uuid, p_slug text default null, p_mode text default null)
returns table (host uuid, host_name text, slug text, code text, slot smallint, mode text, blocked boolean)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
    owner uuid := p_visitor;
begin
    if p_visitor is null then return; end if;
    if p_slug is not null then
        select l.user_id into owner from table_links l where l.slug = lower(p_slug);
        if not found then return; end if;
    end if;
    return query
        select owner, t.host_name, t.slug, t.code, t.slot,
               case when owner = p_visitor and p_mode in ('official', 'house', 'casual') then p_mode else t.mode end,
               owner <> p_visitor and is_blocked_pair(owner, p_visitor)
        from ensure_table(owner) t;
    if owner = p_visitor and p_mode in ('official', 'house', 'casual') then
        update player_tables set mode = p_mode where user_id = owner and mode <> p_mode;
    end if;
end;
$$;

-- The first opening decides the slot; a second one gets the first one's answer.
create or replace function public.set_table_slot(p_host uuid, p_slot int)
returns smallint
language plpgsql
security definer
set search_path = public
as $$
declare
    winner smallint;
begin
    update player_tables set slot = p_slot where user_id = p_host and slot is null;
    select t.slot into winner from player_tables t where t.user_id = p_host;
    return winner;
end;
$$;

-- Whether a block stands between two players: the door of a table asks.
create or replace function public.table_blocked(p_host uuid, p_visitor uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
    select is_blocked_pair(p_host, p_visitor)
$$;

-- A friend sat down and the host is not there: tell the host. Returns: sent,
-- again (the same visit, back after a dropped connection), too_soon,
-- rate_limited, blocked, self.
create or replace function public.table_visit(p_host uuid, p_visitor uuid, p_code text, p_players int default null, p_mode text default null)
returns text
language plpgsql
security definer
set search_path = public
as $$
begin
    if p_host is null or p_visitor is null or p_host = p_visitor then return 'self'; end if;
    -- One at a time per host and per visitor, or a burst would all pass the hourly limits.
    perform pg_advisory_xact_lock(hashtextextended('visit:' || p_host::text, 0));
    perform pg_advisory_xact_lock(hashtextextended('visitor:' || p_visitor::text, 0));
    if is_blocked_pair(p_host, p_visitor) then return 'blocked'; end if;

    update room_invites set left_at = null
    where from_user = p_visitor and to_user = p_host and kind = 'table'
      and seen_at is null and created_at > now() - interval '30 minutes';
    if found then return 'again'; end if;

    if exists (
        select 1 from room_invites
        where from_user = p_visitor and to_user = p_host and kind = 'table'
          and created_at > now() - interval '5 minutes'
    ) then return 'too_soon'; end if;
    if (
        select count(*) from room_invites
        where to_user = p_host and kind = 'table' and created_at > now() - interval '1 hour'
    ) >= 20 then return 'rate_limited'; end if;
    -- Links are easy to guess from names: one player cannot call on everyone.
    if (
        select count(*) from room_invites
        where from_user = p_visitor and kind = 'table' and created_at > now() - interval '1 hour'
    ) >= 20 then return 'rate_limited'; end if;

    delete from room_invites where created_at < now() - interval '1 day';
    insert into room_invites (from_user, to_user, room_code, players, mode, kind)
    values (p_visitor, p_host, upper(p_code), greatest(0, least(coalesce(p_players, 0), 20)), left(coalesce(p_mode, ''), 16), 'table');
    perform notify(p_user => p_host, p_kind => 'table', p_actor => p_visitor,
                   p_data => jsonb_build_object('slug', (select t.slug from ensure_table(p_host) t)), p_again => true);
    return 'sent';
end;
$$;

-- The friend left, or the host arrived (no visitor means everyone's).
create or replace function public.table_visit_over(p_host uuid, p_visitor uuid default null)
returns void
language sql
security definer
set search_path = public
as $$
    update room_invites set left_at = now()
    where to_user = p_host and kind = 'table' and left_at is null
      and (p_visitor is null or from_user = p_visitor)
$$;

-- The host is back, and this friend went to play bots until then. They asked to
-- be told, so there is no cooldown: the room sends it once per wait.
create or replace function public.table_ready(p_host uuid, p_visitor uuid, p_code text, p_players int default null, p_mode text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    if p_host = p_visitor or is_blocked_pair(p_host, p_visitor) then return; end if;
    insert into room_invites (from_user, to_user, room_code, players, mode, kind)
    values (p_host, p_visitor, upper(p_code), greatest(0, least(coalesce(p_players, 0), 20)), left(coalesce(p_mode, ''), 16), 'ready');
end;
$$;

revoke execute on function public.open_table(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.set_table_slot(uuid, int) from public, anon, authenticated;
revoke execute on function public.table_blocked(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.table_visit(uuid, uuid, text, int, text) from public, anon, authenticated;
revoke execute on function public.table_visit_over(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.table_ready(uuid, uuid, text, int, text) from public, anon, authenticated;
grant execute on function public.open_table(uuid, text, text) to service_role;
grant execute on function public.set_table_slot(uuid, int) to service_role;
grant execute on function public.table_blocked(uuid, uuid) to service_role;
grant execute on function public.table_visit(uuid, uuid, text, int, text) to service_role;
grant execute on function public.table_visit_over(uuid, uuid) to service_role;
grant execute on function public.table_ready(uuid, uuid, text, int, text) to service_role;
