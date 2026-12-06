-- Mercy Cup rehearsal: a practice weekend on a clock of minutes.
--
-- It runs the real director and real cup tables with a few test accounts.
-- It awards nothing, shows on nobody else's screen, and sends no inbox
-- messages. Run after mercy-cup.sql and mercy-cup-knockout.sql.
--
-- 1. Put the test accounts' usernames in the list below. They need accounts,
--    not guest sessions: check-in refuses guests. 9 accounts play every round
--    (3 tables, then a semi-final of 2 tables, then a final). With 4 to 8
--    you rehearse round 1 and the semi-final.
-- 2. Run this file.
-- 3. Wake the director: open https://uno-game-server.shekhaliul44.workers.dev/cup/tick
-- 4. Each account opens the game: the cup card says check in. Round 1 deals
--    5 minutes after step 2, the semi-final once round 1 is over, the final
--    once the semi-final is over.
--
-- Clean up afterwards (removes the cup, its rounds, entries and tables):
--
--   delete from cups where id = 0;

begin;

insert into public.cups (id, starts_at, closes_at, start_bar, rehearsal, closed_at, invites_at, invites_sent_at)
values (0, now() - interval '2 hours', now() - interval '1 hour', 1, true, now(), now(), now());

insert into public.cup_rounds (cup_id, round, checkin_opens_at, starts_at) values
    (0, 1, now(), now() + interval '5 minutes'),
    (0, 2, now() + interval '6 minutes', now() + interval '8 minutes'),
    (0, 3, now() + interval '9 minutes', now() + interval '9 minutes');

insert into public.cup_entries (cup_id, round, user_id, role, seed)
select 0, 1, p.id, 'qualifier', row_number() over (order by p.username)
from public.profiles p
where p.username in ('TestAccount1', 'TestAccount2', 'TestAccount3', 'TestAccount4');

commit;

-- Watch it run:
--
--   select round, table_no, room_code, finished_at from cup_tables where cup_id = 0 order by round, table_no;
--   select round, seed, status, checked_in_at is not null as checked_in, place, points from cup_entries where cup_id = 0 order by round, seed;
