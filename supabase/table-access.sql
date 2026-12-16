-- Who may touch which table directly. Run in the Supabase SQL Editor after the
-- files that create these tables. Safe to re-run. Live since 2026-12-16.
begin;
set local lock_timeout = '3s';

-- 1. Old multiplayer tables. Nothing has written since 15 July. Rows stay.
revoke all on public.games, public.game_players from anon, authenticated;
revoke execute on function public.commit_move(uuid, integer, jsonb, jsonb) from public, anon, authenticated;
revoke execute on function public.generate_room_code() from public, anon, authenticated;

-- 2. Feedback: still open to everyone, but only as yourself, at a sane size,
--    and at most 100 an hour in total.
--    Counted after each statement, so one request with many rows is counted too.
create or replace function public.limit_feedback() returns trigger
language plpgsql security definer set search_path = public
as $$
begin
    perform pg_advisory_xact_lock(hashtextextended('feedback', 0));
    if (select count(*) from feedback where created_at > now() - interval '1 hour') > 100 then
        raise exception 'too much feedback right now, try again later' using errcode = '54000';
    end if;
    return null;
end;
$$;
revoke execute on function public.limit_feedback() from public, anon, authenticated;
drop trigger if exists feedback_hourly_limit on public.feedback;
create trigger feedback_hourly_limit after insert on public.feedback
    for each statement execute function public.limit_feedback();
revoke all on public.feedback from anon, authenticated;
grant insert (message, email, user_id, page, user_agent) on public.feedback to anon, authenticated;
grant select on public.feedback to authenticated;
drop policy if exists "Anyone can submit feedback" on public.feedback;
create policy "Anyone can submit feedback" on public.feedback for insert to anon, authenticated
    with check (
        (user_id is null or user_id = auth.uid())
        and char_length(message) between 1 and 5000
        and coalesce(char_length(email), 0) <= 254
        and coalesce(char_length(page), 0) <= 500
        and coalesce(char_length(user_agent), 0) <= 1000
    );

-- 3. Direct write access the app never uses. Row rules already refused these;
--    now one wrong rule is not enough to open them.
revoke insert, update, delete, truncate on public.game_results, public.friendships, public.pings,
    public.room_invites, public.player_reports from anon, authenticated;
revoke select on public.player_reports from anon, authenticated;
revoke update, delete, truncate on public.poll_votes, public.kill_cards from anon, authenticated;
revoke delete, truncate on public.profiles from anon, authenticated;

-- 4. New tables start closed to players until a script opens them.
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;

commit;
