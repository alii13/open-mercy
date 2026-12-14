-- Friend chat: text messages between accepted friends. Run in the Supabase
-- SQL Editor AFTER friends.sql and presence.sql. Additive: two tables, seven
-- SECURITY DEFINER functions, one helper, one trigger, five Realtime
-- policies. Re-running the whole file is safe. Until it runs, the app hides
-- Chats (it probes chat_unread_total once and treats an error as "no chat").
--
-- Real time without polling. A saved message is pushed by a trigger to the
-- reader's private topic chat:<their id>, so the app never asks the server
-- whether anything is new. Read receipts take the same path back. Typing and
-- "in this chat" ride the pair topic dm:<lower id>:<higher id>, which a client
-- joins only while that chat is open, and "online now" rides online:<id>,
-- which only players with friends announce.
--
-- The table has RLS on and no policies, so no client reads or writes it
-- directly: every path goes through the functions below, which is where the
-- friendship check, the length cap and the rate limit live.
--
-- End-to-end encrypted (owner, 14 Dec). Each device makes its own key pair
-- and keeps the private half; only public halves are stored here, in
-- chat_devices. A message's words arrive already sealed: body holds the
-- ciphertext, keys holds the message key wrapped once per addressed device,
-- and from_device names the sender's device so a reader can unwrap. This
-- database never holds a readable message, so the 500-character limit is the
-- app's to enforce; the server caps the sealed size instead.
--
-- Messages last 7 days (owner, 14 Dec). Every read hides older rows, so they
-- vanish on time, and each send deletes a batch of expired rows, so they
-- leave the database without a scheduled job.

create table if not exists public.chat_messages (
    id uuid primary key default gen_random_uuid(),
    sender_id uuid not null references auth.users(id) on delete cascade,
    recipient_id uuid not null references auth.users(id) on delete cascade,
    -- Made by the sending device, so a retry of a send whose answer was lost
    -- finds the row it already wrote instead of writing a second one.
    client_id uuid not null,
    kind text not null default 'text' check (kind in ('text', 'invite')),
    -- Sealed words (base64); empty on an invite.
    body text not null default '',
    iv text,
    keys jsonb,
    from_device uuid,
    -- Set on an invite: the room the PLAY button opened.
    room_code text,
    created_at timestamptz not null default now(),
    read_at timestamptz,
    unique (sender_id, client_id)
);

create index if not exists chat_messages_pair_idx
    on chat_messages ((least(sender_id, recipient_id)), (greatest(sender_id, recipient_id)), created_at desc);
create index if not exists chat_messages_unread_idx
    on chat_messages (recipient_id, sender_id) where read_at is null;
create index if not exists chat_messages_sender_idx on chat_messages (sender_id, created_at desc);
create index if not exists chat_messages_recipient_idx on chat_messages (recipient_id, created_at desc);
create index if not exists chat_messages_created_idx on chat_messages (created_at);

alter table chat_messages enable row level security;
revoke all on chat_messages from anon, authenticated;

-- Public keys, one per device. A player keeps at most 5: the oldest drops off.
create table if not exists public.chat_devices (
    user_id uuid not null references auth.users(id) on delete cascade,
    device_id uuid not null,
    public_key text not null,
    created_at timestamptz not null default now(),
    last_used_at timestamptz not null default now(),
    primary key (user_id, device_id)
);

alter table chat_devices enable row level security;
revoke all on chat_devices from anon, authenticated;

-- --- Devices ------------------------------------------------------------------

-- Publishes this device's public key, or marks it used. Returns ok or invalid.
create or replace function public.register_chat_device(p_device uuid, p_public_key text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
    me uuid := auth.uid();
begin
    if me is null then return 'unauthorized'; end if;
    -- A raw P-256 public key is 65 bytes: 87 characters of base64 and one '='.
    if p_device is null or p_public_key is null or p_public_key !~ '^[A-Za-z0-9+/]{87}=$' then
        return 'invalid';
    end if;
    insert into chat_devices (user_id, device_id, public_key)
    values (me, p_device, p_public_key)
    on conflict (user_id, device_id) do update set public_key = excluded.public_key, last_used_at = now();
    delete from chat_devices
    where user_id = me
      and device_id not in (select device_id from chat_devices where user_id = me order by last_used_at desc limit 5);
    return 'ok';
end;
$$;

revoke execute on function public.register_chat_device(uuid, text) from public, anon;
grant execute on function public.register_chat_device(uuid, text) to authenticated;

-- A player's device keys, for addressing a message to them or opening one
-- from them: yours, a friend's, or someone you have messages with.
create or replace function public.chat_device_keys(p_user uuid)
returns table (device_id uuid, public_key text)
language sql
security definer
set search_path = public
stable
as $$
    select d.device_id, d.public_key
    from chat_devices d
    where d.user_id = p_user
      and auth.uid() is not null
      and (
          p_user = auth.uid()
          or exists (
              select 1 from friendships f
              where f.status = 'accepted'
                and least(f.requester_id, f.addressee_id) = least(auth.uid(), p_user)
                and greatest(f.requester_id, f.addressee_id) = greatest(auth.uid(), p_user)
          )
          or exists (
              select 1 from chat_messages m
              where least(m.sender_id, m.recipient_id) = least(auth.uid(), p_user)
                and greatest(m.sender_id, m.recipient_id) = greatest(auth.uid(), p_user)
                and m.created_at > now() - interval '7 days'
          )
      )
    order by d.last_used_at desc
$$;

revoke execute on function public.chat_device_keys(uuid) from public, anon;
grant execute on function public.chat_device_keys(uuid) to authenticated;

-- --- Send ---------------------------------------------------------------------

-- Returns { status, message? }. status is one of: sent, not_friends, self,
-- empty, too_long, invalid, rate_limited, unauthorized. A text needs the
-- sealed p_body, p_iv, p_keys and p_from_device; an invite needs p_room_code.
create or replace function public.send_chat_message(
    p_to uuid,
    p_client_id uuid,
    p_body text default null,
    p_room_code text default null,
    p_from_device uuid default null,
    p_iv text default null,
    p_keys jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    me uuid := auth.uid();
    clean text := '';
    k text := 'text';
    m chat_messages;
begin
    if me is null then return jsonb_build_object('status', 'unauthorized'); end if;
    if p_to is null or p_to = me then return jsonb_build_object('status', 'self'); end if;
    if p_client_id is null then return jsonb_build_object('status', 'invalid'); end if;

    if not exists (
        select 1 from friendships
        where status = 'accepted'
          and least(requester_id, addressee_id) = least(me, p_to)
          and greatest(requester_id, addressee_id) = greatest(me, p_to)
    ) then
        return jsonb_build_object('status', 'not_friends');
    end if;

    if p_room_code is not null then
        if p_room_code !~ '^[A-Z0-9]{4,10}$' then return jsonb_build_object('status', 'invalid'); end if;
        k := 'invite';
    else
        clean := coalesce(p_body, '');
        if clean = '' then return jsonb_build_object('status', 'empty'); end if;
        -- 500 characters sealed is at most about 2,700 characters of base64.
        if char_length(clean) > 4000 then return jsonb_build_object('status', 'too_long'); end if;
        -- The nonce is 12 bytes (16 characters); each wrapped key is a 12-byte
        -- nonce and a 48-byte sealed key, addressed to a device id.
        if clean !~ '^[A-Za-z0-9+/]+={0,2}$'
           or p_iv is null or p_iv !~ '^[A-Za-z0-9+/]{16}$' or p_from_device is null
           or p_keys is null or jsonb_typeof(p_keys) <> 'object'
           or (select count(*) from jsonb_object_keys(p_keys)) not between 1 and 12
           or exists (
               select 1 from jsonb_each(p_keys) e
               where e.key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                  or jsonb_typeof(e.value) <> 'string'
                  or e.value #>> '{}' !~ '^[A-Za-z0-9+/]{16}\.[A-Za-z0-9+/]{64}$'
           ) then
            return jsonb_build_object('status', 'invalid');
        end if;
    end if;

    -- A retry of a message that already landed reads as sent, and skips the limit.
    select * into m from chat_messages where sender_id = me and client_id = p_client_id;
    if not found then
        if (select count(*) from chat_messages where sender_id = me and created_at > now() - interval '1 minute') >= 30 then
            return jsonb_build_object('status', 'rate_limited');
        end if;

        insert into chat_messages (sender_id, recipient_id, client_id, kind, body, room_code, iv, keys, from_device)
        values (me, p_to, p_client_id, k, clean, p_room_code,
                case when k = 'text' then p_iv end, case when k = 'text' then p_keys end, case when k = 'text' then p_from_device end)
        on conflict (sender_id, client_id) do nothing
        returning * into m;
        if m.id is null then
            select * into m from chat_messages where sender_id = me and client_id = p_client_id;
        end if;

        -- Expired messages leave in small batches, carried by the sends themselves.
        delete from chat_messages
        where id in (select id from chat_messages where created_at < now() - interval '7 days' limit 200);
    end if;

    return jsonb_build_object('status', 'sent', 'message', jsonb_build_object(
        'id', m.id, 'client_id', m.client_id, 'kind', m.kind,
        'room_code', m.room_code, 'created_at', m.created_at, 'read_at', m.read_at
    ));
end;
$$;

revoke execute on function public.send_chat_message(uuid, uuid, text, text, uuid, text, jsonb) from public, anon;
grant execute on function public.send_chat_message(uuid, uuid, text, text, uuid, text, jsonb) to authenticated;

-- --- Reads --------------------------------------------------------------------

-- The chat list: one row per person you have messages with in the last 7 days,
-- newest first, with the last message and how many you have not read. Friends
-- you never messaged come from my_friends on the client.
create or replace function public.my_chats()
returns table (
    friend_id uuid,
    username text,
    share_code text,
    skin text,
    last_seen_at timestamptz,
    is_friend boolean,
    last_kind text,
    last_body text,
    last_iv text,
    last_keys jsonb,
    last_from_device uuid,
    last_from_me boolean,
    last_at timestamptz,
    unread int
)
language sql
security definer
set search_path = public
stable
as $$
    with mine as (
        select m.*, case when m.sender_id = auth.uid() then m.recipient_id else m.sender_id end as other
        from chat_messages m
        where (m.sender_id = auth.uid() or m.recipient_id = auth.uid())
          and m.created_at > now() - interval '7 days'
    ),
    latest as (
        select distinct on (other) other, kind, body, iv, keys, from_device, sender_id = auth.uid() as from_me, created_at
        from mine
        order by other, created_at desc
    ),
    counts as (
        select other, count(*) filter (where recipient_id = auth.uid() and read_at is null)::int as n
        from mine
        group by other
    )
    select
        l.other, p.username, p.share_code, p.equipped_card_back, p.last_seen_at,
        exists (
            select 1 from friendships f
            where f.status = 'accepted'
              and least(f.requester_id, f.addressee_id) = least(auth.uid(), l.other)
              and greatest(f.requester_id, f.addressee_id) = greatest(auth.uid(), l.other)
        ),
        l.kind, l.body, l.iv, l.keys, l.from_device, l.from_me, l.created_at, coalesce(c.n, 0)
    from latest l
    join profiles p on p.id = l.other
    left join counts c on c.other = l.other
    order by l.created_at desc
    limit 50
$$;

revoke execute on function public.my_chats() from public, anon;
grant execute on function public.my_chats() to authenticated;

-- One conversation, newest first, at most 200 messages (7 days of chat).
create or replace function public.chat_history(p_friend uuid, p_limit int default 200)
returns table (
    id uuid,
    client_id uuid,
    from_me boolean,
    kind text,
    body text,
    iv text,
    keys jsonb,
    from_device uuid,
    room_code text,
    created_at timestamptz,
    read_at timestamptz
)
language sql
security definer
set search_path = public
stable
as $$
    select m.id, m.client_id, m.sender_id = auth.uid(), m.kind, m.body, m.iv, m.keys, m.from_device, m.room_code, m.created_at, m.read_at
    from chat_messages m
    where least(m.sender_id, m.recipient_id) = least(auth.uid(), p_friend)
      and greatest(m.sender_id, m.recipient_id) = greatest(auth.uid(), p_friend)
      and auth.uid() is not null
      and m.created_at > now() - interval '7 days'
    order by m.created_at desc
    limit least(greatest(coalesce(p_limit, 200), 1), 200)
$$;

revoke execute on function public.chat_history(uuid, int) from public, anon;
grant execute on function public.chat_history(uuid, int) to authenticated;

-- The red count at load: unread messages across every chat. One cheap read,
-- and the app keeps it current from live messages after that.
create or replace function public.chat_unread_total()
returns int
language sql
security definer
set search_path = public
stable
as $$
    select count(*)::int
    from chat_messages
    where recipient_id = auth.uid()
      and read_at is null
      and created_at > now() - interval '7 days'
$$;

revoke execute on function public.chat_unread_total() from public, anon;
grant execute on function public.chat_unread_total() to authenticated;

-- --- Read receipts ------------------------------------------------------------

-- Marks a friend's messages to you as read and tells them, so their "Sent"
-- turns into "Seen" without either side asking. Returns how many changed.
create or replace function public.mark_chat_read(p_friend uuid)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
    me uuid := auth.uid();
    n int;
begin
    if me is null or p_friend is null then return 0; end if;
    update chat_messages
       set read_at = now()
     where sender_id = p_friend
       and recipient_id = me
       and read_at is null
       and created_at > now() - interval '7 days';
    get diagnostics n = row_count;
    if n > 0 then
        begin
            perform realtime.send(
                jsonb_build_object('reader', me, 'read_at', now()),
                'read',
                'chat:' || p_friend,
                true
            );
        exception when others then
            raise warning 'mark_chat_read push: %', sqlerrm;
        end;
    end if;
    return n;
end;
$$;

revoke execute on function public.mark_chat_read(uuid) from public, anon;
grant execute on function public.mark_chat_read(uuid) to authenticated;

-- --- Live delivery ------------------------------------------------------------

-- Push every new message to its reader, with the name and look the app shows.
-- A failed push never costs the sender the saved message: the reader still
-- sees it on their next read.
create or replace function public.chat_messages_broadcast()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    who record;
begin
    select username, share_code, equipped_card_back as skin, last_seen_at into who
    from profiles where id = new.sender_id;
    perform realtime.send(
        jsonb_build_object(
            'id', new.id,
            'client_id', new.client_id,
            'sender_id', new.sender_id,
            'username', who.username,
            'share_code', who.share_code,
            'skin', who.skin,
            'last_seen_at', who.last_seen_at,
            'kind', new.kind,
            'body', new.body,
            'iv', new.iv,
            'keys', new.keys,
            'from_device', new.from_device,
            'room_code', new.room_code,
            'created_at', new.created_at
        ),
        'message',
        'chat:' || new.recipient_id,
        true
    );
    return null;
exception when others then
    raise warning 'chat_messages_broadcast: %', sqlerrm;
    return null;
end;
$$;

revoke execute on function public.chat_messages_broadcast() from public, anon, authenticated;

drop trigger if exists chat_messages_broadcast on chat_messages;
create trigger chat_messages_broadcast
    after insert on chat_messages
    for each row execute function public.chat_messages_broadcast();

-- The pair topic dm:<lower id>:<higher id> is open to its two members while
-- they are friends, and to nobody else.
create or replace function public.can_use_dm_topic(p_topic text)
returns boolean
language plpgsql
security definer
set search_path = public
stable
as $$
declare
    me uuid := auth.uid();
    a uuid;
    b uuid;
begin
    if me is null or p_topic is null or p_topic not like 'dm:%' then return false; end if;
    begin
        a := split_part(p_topic, ':', 2)::uuid;
        b := split_part(p_topic, ':', 3)::uuid;
    exception when others then
        return false;
    end;
    if a >= b or (me <> a and me <> b) then return false; end if;
    return exists (
        select 1 from friendships
        where status = 'accepted'
          and least(requester_id, addressee_id) = a
          and greatest(requester_id, addressee_id) = b
    );
end;
$$;

revoke execute on function public.can_use_dm_topic(text) from public, anon;
grant execute on function public.can_use_dm_topic(text) to authenticated;

-- Realtime policies. chat:<id> is receive-only and only for its owner: no
-- client can send on it, so nobody can fake a message or a read receipt.
drop policy if exists "chat: read your own channel" on realtime.messages;
create policy "chat: read your own channel"
on realtime.messages for select to authenticated
using (realtime.topic() = 'chat:' || auth.uid()::text and realtime.messages.extension = 'broadcast');

drop policy if exists "chat: pair channel, listen" on realtime.messages;
create policy "chat: pair channel, listen"
on realtime.messages for select to authenticated
using (realtime.messages.extension in ('broadcast', 'presence') and public.can_use_dm_topic(realtime.topic()));

drop policy if exists "chat: pair channel, send" on realtime.messages;
create policy "chat: pair channel, send"
on realtime.messages for insert to authenticated
with check (realtime.messages.extension in ('broadcast', 'presence') and public.can_use_dm_topic(realtime.topic()));

-- online:<id>: anyone signed in may watch; only its owner may announce. The
-- same last-seen time is already public through players_presence.
-- Watching allows broadcast as well: Realtime will not join a private channel
-- without broadcast read. Nothing can send one here, since announcing is
-- presence only (see chat-online-join.sql).
drop policy if exists "chat: online, watch" on realtime.messages;
create policy "chat: online, watch"
on realtime.messages for select to authenticated
using (realtime.topic() like 'online:%' and realtime.messages.extension in ('broadcast', 'presence'));

drop policy if exists "chat: online, announce" on realtime.messages;
create policy "chat: online, announce"
on realtime.messages for insert to authenticated
with check (realtime.topic() = 'online:' || auth.uid()::text and realtime.messages.extension = 'presence');
