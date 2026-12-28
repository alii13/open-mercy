-- Chat key recovery. Run after friend-chat.sql; safe to run again.
--
-- A browser can delete a device's chat key: Chrome clears site storage when
-- the disk fills up, and keeps the login. The game then makes a new key, and
-- every message sealed before that stays locked on the device. Another device
-- of the same player that can still open those messages seals each message key
-- again for the new device and stores the extra copy here. The server only
-- holds copies it cannot open, and only for devices of the player who asks.
--
-- A copy made this way is "<nonce>.<wrapped key>.<device that made it>", next
-- to the two-part copies the sender made (see frontend/src/utils/chatCrypto.ts).

-- The caller's sealed messages from the last 7 days that miss a copy for one
-- of the caller's devices. A device that can open one seals it again.
create or replace function public.chat_messages_to_reseal()
returns table (id uuid, sender_id uuid, body text, iv text, keys jsonb, from_device uuid)
language sql
stable
security definer
set search_path = public
as $$
    with mine as (
        select coalesce(array_agg(device_id::text), '{}') as ids from chat_devices where user_id = auth.uid()
    ), mail as (
        select m.* from chat_messages m where m.sender_id = auth.uid()
        union all
        select m.* from chat_messages m where m.recipient_id = auth.uid() and not m.hidden
    )
    select x.id, x.sender_id, x.body, x.iv, x.keys, x.from_device
    from mail x, mine
    where auth.uid() is not null
      and x.kind = 'text' and x.keys is not null and x.from_device is not null
      and x.created_at > now() - interval '7 days'
      and not (x.keys ?& mine.ids)
    order by x.created_at desc
    limit 300;
$$;

revoke execute on function public.chat_messages_to_reseal() from public, anon;
grant execute on function public.chat_messages_to_reseal() to authenticated;

-- Stores copies made by chat_messages_to_reseal's caller. p_items is
-- [{ "id": message id, "keys": { device id: copy } }]. Takes only copies for
-- the caller's own devices, made by another of the caller's devices that the
-- message already names, on a message the caller sent or received. A device id
-- another player has registered is refused, so nobody can plant a copy for
-- someone else's device. Never replaces a copy already there. Returns how many
-- messages gained a copy.
create or replace function public.add_chat_message_keys(p_items jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
    me uuid := auth.uid();
    mine text[];
    item jsonb;
    cur jsonb;
    extra jsonb;
    added integer := 0;
begin
    if me is null or p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 300 then
        return 0;
    end if;
    select coalesce(array_agg(device_id::text), '{}') into mine from chat_devices where user_id = me;

    for item in select value from jsonb_array_elements(p_items) loop
        if jsonb_typeof(item) <> 'object' or jsonb_typeof(item->'keys') <> 'object'
           or coalesce(item->>'id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
            continue;
        end if;

        select m.keys into cur
        from chat_messages m
        where m.id = (item->>'id')::uuid
          and (m.sender_id = me or m.recipient_id = me)
          and m.kind = 'text' and m.keys is not null
          and m.created_at > now() - interval '7 days'
        for update;
        if cur is null then continue; end if;

        select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into extra
        from jsonb_each(item->'keys') e
        where e.key = any(mine)
          and not cur ? e.key
          and not exists (select 1 from chat_devices d where d.device_id::text = e.key and d.user_id <> me)
          and jsonb_typeof(e.value) = 'string'
          and e.value #>> '{}' ~ '^[A-Za-z0-9+/]{16}\.[A-Za-z0-9+/]{64}\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          and split_part(e.value #>> '{}', '.', 3) = any(mine)
          and split_part(e.value #>> '{}', '.', 3) <> e.key
          and cur ? split_part(e.value #>> '{}', '.', 3);
        -- A message names 64 devices at most, so a partner who keeps making
        -- new device ids cannot grow a row without end.
        if extra = '{}'::jsonb or (select count(*) from jsonb_object_keys(extra || cur)) > 64 then continue; end if;

        update chat_messages m set keys = cur || extra where m.id = (item->>'id')::uuid;
        added := added + 1;
    end loop;
    return added;
end;
$$;

revoke execute on function public.add_chat_message_keys(jsonb) from public, anon;
grant execute on function public.add_chat_message_keys(jsonb) to authenticated;
