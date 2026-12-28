-- Learning from the iPhone app's reminders (frontend/src/composables/useAppReminders.ts).
-- Run any time; safe to run again. Until then the app reminds as usual and learns nothing.
--
-- The phone sends its own reminders, so the server never sees one go out. The
-- app hands over its plan instead, and every new plan replaces the part of the
-- old one that has not fired. What is left in the past counts as sent, including
-- for players who never came back: they are the misses, and without them every
-- wording would look like it works. (A deleted app counts too. No wording gains
-- from that, so comparing them stays fair, but the plain rates read a bit low.)
--
-- A reminder worked if the player finished a game within 2 hours of it, the
-- same test Duolingo uses. Taps are not needed: opening from the icon counts.

create table if not exists public.app_reminders (
    user_id uuid not null references auth.users (id) on delete cascade,
    -- The player's own calendar day. One usual and one late reminder a day is
    -- all the app sends, and all one account can add to the scores.
    day date not null,
    late boolean not null,
    fire_at timestamptz not null,
    variant text not null,
    days_away smallint not null,
    streak integer not null,
    hour smallint not null,
    primary key (user_id, day, late)
);
create index if not exists app_reminders_fire_at_idx on public.app_reminders (fire_at);
alter table public.app_reminders enable row level security;
revoke all on public.app_reminders from anon, authenticated;

-- How each wording does against others for the same situation: 1 is average,
-- 1.5 is half as good again. The situation is the wording's id without its last
-- word (cold-skip, cold-turn -> cold). Fewer players come back on day three than
-- on day two, so each send is held against others sent as many days in. Every
-- wording starts with 100 imaginary average sends and shows up here after 30
-- real ones, or luck would decide: at a few hundred sends a month, 20 made one
-- of eight equal wordings go out 10 times as often as another.
create or replace function public.app_reminder_scores()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
    with fired as (
        select r.variant, regexp_replace(r.variant, '-[^-]+$', '') as situation, r.days_away,
               exists (
                   select 1 from game_results g
                   where g.user_id = r.user_id and g.played_at >= r.fire_at and g.played_at < r.fire_at + interval '2 hours'
               )::int as played
        from app_reminders r
        where r.fire_at > now() - interval '90 days' and r.fire_at < now() - interval '2 hours'
    ), compared as (
        select variant, played,
               avg(played) over (partition by situation, days_away) as expected,
               avg(played) over (partition by situation) as usual
        from fired
    ), rated as (
        select variant, round((sum(played) + 100 * usual) / (sum(expected) + 100 * usual), 3) as score
        from compared where usual > 0
        group by variant, usual having count(*) >= 30
    )
    select coalesce(jsonb_object_agg(variant, score), '{}'::jsonb) from rated
$$;
revoke execute on function public.app_reminder_scores() from public, anon, authenticated;

-- Counting them reads every recent reminder, so it happens at most every 6 hours.
create table if not exists public.app_reminder_score_cache (
    only_row boolean primary key default true check (only_row),
    scores jsonb not null default '{}'::jsonb,
    counted_at timestamptz not null default '-infinity'
);
insert into public.app_reminder_score_cache default values on conflict do nothing;
alter table public.app_reminder_score_cache enable row level security;
revoke all on public.app_reminder_score_cache from anon, authenticated;

-- Takes the caller's new plan and answers with the scores, in one request.
create or replace function public.log_app_reminders(p_plan jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    due boolean;
begin
    if auth.uid() is null or jsonb_typeof(p_plan) is distinct from 'array' or jsonb_array_length(p_plan) > 12 then
        raise exception 'bad plan';
    end if;
    delete from app_reminders where user_id = auth.uid() and fire_at > now();
    insert into app_reminders (user_id, day, late, fire_at, variant, days_away, streak, hour)
    select auth.uid(), p.day, p.late, p.fire_at, p.variant, p.days_away, p.streak, p.hour
    from jsonb_to_recordset(p_plan) as p(day date, late boolean, fire_at timestamptz, variant text, days_away smallint, streak integer, hour smallint)
    where p.variant ~ '^[a-z0-9-]{1,32}$'
      and p.fire_at > now() and p.fire_at < now() + interval '35 days'
      and p.day between (p.fire_at - interval '1 day')::date and (p.fire_at + interval '1 day')::date
      and p.late is not null and p.days_away between 1 and 30 and p.streak between 0 and 10000 and p.hour between 0 and 23
    on conflict (user_id, day, late) do nothing;

    -- One caller counts; anyone else who finds it due meanwhile gets the old scores.
    select true into due from app_reminder_score_cache where counted_at < now() - interval '6 hours' for update skip locked;
    if due then
        update app_reminder_score_cache set scores = app_reminder_scores(), counted_at = now() where only_row;
    end if;
    return (select scores from app_reminder_score_cache);
end
$$;
revoke execute on function public.log_app_reminders(jsonb) from public, anon;
grant execute on function public.log_app_reminders(jsonb) to authenticated;

-- How it is doing (read in the SQL Editor). Swap the first column for
-- days_away, late, hour or `streak >= 3` to see which day, time or streak works.
--
-- select r.variant, count(*) as sent,
--        round(100.0 * avg(exists (select 1 from game_results g where g.user_id = r.user_id
--            and g.played_at >= r.fire_at and g.played_at < r.fire_at + interval '2 hours')::int), 1) as played_in_2h_pct
-- from public.app_reminders r
-- where r.fire_at < now() - interval '2 hours'
-- group by 1 order by sent desc;
