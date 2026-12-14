-- Fix: players could not join their online:<id> presence channel.
--
-- Realtime refuses to join a private channel unless the reader may read
-- broadcast on it; presence alone is not enough. friend-chat.sql allowed only
-- presence on online:<id>, so every join was refused ("You do not have
-- permissions to read from this Channel topic") and the client retried every
-- few seconds - about 9,000 refused joins a day from 64 players, and no
-- "Online now" in chat.
--
-- Reading broadcast here is safe: nothing can send a broadcast on online:<id>,
-- because the only insert policy for these topics allows presence alone.
-- Run once in the SQL Editor. Safe to run again.

drop policy if exists "chat: online, watch" on realtime.messages;
create policy "chat: online, watch"
on realtime.messages for select to authenticated
using (realtime.topic() like 'online:%' and realtime.messages.extension in ('broadcast', 'presence'));
