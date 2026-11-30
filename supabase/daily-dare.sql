-- Daily dare links (/d/<share_code>/<date>). Run in the Supabase SQL Editor.
-- Additive only: one SECURITY DEFINER function and a grant. No table changes.
--
-- EXPOSURE NOTE: returns one player's result on one day's deal, by share code.
-- profile_games (profile-games.sql) already lists every daily a player has
-- played, by the same share code, so this shows nothing new. user_id is
-- returned for the same reason public_profile returns it: the client looks up
-- the photo by id.
--
-- A share code with no result for that date returns its name with a null
-- result: the sender's save may still be on its way (bot results retry for
-- about five minutes), so the sheet says "no score yet" instead of nothing.
-- An unknown share code returns no row.

create or replace function public.daily_dare(p_share_code text, p_date date)
returns table (
    user_id uuid,
    username text,
    result text,
    moves int
)
language sql
security definer
set search_path = public
stable
as $$
    select p.id, p.username, gr.result, (gr.cards_played_total + gr.draws_taken)::int
    from profiles p
    left join game_results gr
        on gr.user_id = p.id
       and gr.game_id = 'daily-' || p_date::text
    where p.share_code = p_share_code
    order by gr.played_at
    limit 1
$$;

grant execute on function public.daily_dare(text, date) to anon, authenticated;
