-- Inbox: messages from Open Mercy to one player, a list of players, or everyone.
-- Run once in the Supabase SQL Editor. Additive: until this runs, the app hides
-- the envelope (it probes my_inbox once and treats an error as "no inbox").
--
-- Only Open Mercy writes messages. send_inbox_message is for the SQL Editor
-- (which runs as postgres); the app can only read its own messages and mark
-- them read. The tables stay closed to the API: no grants, RLS on, no policies.
--
-- Send to one player, a list, or everyone:
--
--   select send_inbox_message(
--       'You''re in the Mercy Cup knockout',
--       'Round 1 is Saturday at 8:30 pm. Check in from 8:00 to keep your seat.',
--       'cup', 'SEE MY TABLE', '/leaderboard',
--       array(select id from profiles where username = 'SomePlayer'));
--
--   select send_inbox_message('Title', 'Body');            -- everyone, news icon, 14 days
--   select send_inbox_message('Title', 'Body', p_expires_in => null);  -- never expires

begin;

set local lock_timeout = '2s';

create table if not exists public.inbox_messages (
    id uuid primary key default gen_random_uuid(),
    title text not null check (char_length(title) between 1 and 80),
    body text not null check (char_length(body) between 1 and 600),
    icon text not null default 'news' check (icon in ('cup', 'news', 'mail')),
    button_label text check (char_length(button_label) between 1 and 24),
    -- An app path such as /leaderboard. The app hides a button whose path it
    -- does not know, so a typo costs the button, not a broken screen.
    button_route text check (button_route ~ '^/[A-Za-z0-9/_-]*$'),
    -- False means only the players in inbox_recipients get it.
    to_everyone boolean not null default false,
    sent_at timestamptz not null default now(),
    expires_at timestamptz,
    check ((button_label is null) = (button_route is null))
);

create table if not exists public.inbox_recipients (
    message_id uuid not null references public.inbox_messages (id) on delete cascade,
    user_id uuid not null references auth.users (id) on delete cascade,
    primary key (message_id, user_id)
);

create index if not exists inbox_recipients_user on public.inbox_recipients (user_id);

create table if not exists public.inbox_reads (
    user_id uuid not null references auth.users (id) on delete cascade,
    message_id uuid not null references public.inbox_messages (id) on delete cascade,
    read_at timestamptz not null default now(),
    primary key (user_id, message_id)
);

alter table public.inbox_messages enable row level security;
alter table public.inbox_recipients enable row level security;
alter table public.inbox_reads enable row level security;
revoke all on table public.inbox_messages, public.inbox_recipients, public.inbox_reads from anon, authenticated;

-- The signed-in player's last 30 messages that have not expired, newest first.
-- The app counts unread from this list, so the envelope's count costs no
-- second request.
create or replace function public.my_inbox()
returns table (
    id uuid,
    title text,
    body text,
    icon text,
    button_label text,
    button_route text,
    sent_at timestamptz,
    is_read boolean
)
language sql
stable
security definer
set search_path = public
as $$
    select
        m.id, m.title, m.body, m.icon, m.button_label, m.button_route, m.sent_at,
        exists (select 1 from inbox_reads r where r.user_id = auth.uid() and r.message_id = m.id)
    from inbox_messages m
    where auth.uid() is not null
      and m.sent_at <= now()
      and (m.expires_at is null or m.expires_at > now())
      and (m.to_everyone or exists (
          select 1 from inbox_recipients x where x.message_id = m.id and x.user_id = auth.uid()
      ))
    order by m.sent_at desc
    limit 30;
$$;

revoke execute on function public.my_inbox() from public, anon;
grant execute on function public.my_inbox() to authenticated;

-- Marks messages read for the signed-in player. Only messages that player can
-- see count, so the "opened" numbers stay honest; at most 30 per call, the
-- length of the list.
create or replace function public.mark_inbox_read(p_ids uuid[])
returns void
language sql
security definer
set search_path = public
as $$
    insert into inbox_reads (user_id, message_id)
    select auth.uid(), m.id
    from inbox_messages m
    where auth.uid() is not null
      and m.id = any (p_ids[1:30])
      and (m.to_everyone or exists (
          select 1 from inbox_recipients x where x.message_id = m.id and x.user_id = auth.uid()
      ))
    on conflict do nothing;
$$;

revoke execute on function public.mark_inbox_read(uuid[]) from public, anon;
grant execute on function public.mark_inbox_read(uuid[]) to authenticated;

-- For the SQL Editor only. p_user_ids null sends to everyone; an empty list is
-- refused, so a query that matched nobody never turns into a message to all.
create or replace function public.send_inbox_message(
    p_title text,
    p_body text,
    p_icon text default 'news',
    p_button_label text default null,
    p_button_route text default null,
    p_user_ids uuid[] default null,
    p_expires_in interval default interval '14 days'
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
    new_id uuid;
begin
    if p_user_ids is not null and cardinality(p_user_ids) = 0 then
        raise exception 'send_inbox_message: the recipient list is empty';
    end if;

    insert into inbox_messages (title, body, icon, button_label, button_route, to_everyone, expires_at)
    values (p_title, p_body, p_icon, p_button_label, p_button_route, p_user_ids is null, now() + p_expires_in)
    returning id into new_id;

    if p_user_ids is not null then
        insert into inbox_recipients (message_id, user_id)
        select new_id, u from unnest(p_user_ids) as u
        on conflict do nothing;
    end if;

    return new_id;
end;
$$;

revoke execute on function public.send_inbox_message(text, text, text, text, text, uuid[], interval) from public, anon, authenticated;

-- Every player, new or old, starts with this one. It never expires.
insert into public.inbox_messages (id, title, body, icon, to_everyone, expires_at)
values (
    '00000000-0000-4000-8000-000000000001',
    'Welcome to Open Mercy',
    'This is your inbox. We''ll write here when something is for you: cup invites, results and news.',
    'mail',
    true,
    null
)
on conflict (id) do nothing;

commit;

-- How many players opened each message. For messages to everyone, "sent to"
-- is blank: everyone who visits while it is live can see it.
--
--   select m.sent_at::date, m.title,
--          case when m.to_everyone then null else (select count(*) from inbox_recipients x where x.message_id = m.id) end as sent_to,
--          (select count(*) from inbox_reads r where r.message_id = m.id) as opened
--   from inbox_messages m
--   order by m.sent_at desc;
