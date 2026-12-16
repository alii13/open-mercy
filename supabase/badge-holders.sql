-- How many players have reached each badge tier, for the badges screen
-- ("Held by 1 in 82 players"). Run in the Supabase SQL Editor. Additive only:
-- one SECURITY DEFINER function + grant. Returns counts only, never who.
--
-- Reads the saved totals (alltime-score-totals.sql, run that first), which use
-- the same scoring as player_points(). Adding up every game instead averaged
-- 1.7 s a call by 2026-12-16.
-- Thresholds are passed in from frontend/src/utils/badges.ts (BADGES), so the
-- tier table stays in TS; at most 20 are read (there are 20 tiers).
-- Raw earned points, no decay: a badge, once reached, is never lost.

create or replace function public.badge_holders(thresholds bigint[])
returns table (threshold bigint, players bigint, total bigint)
language sql security definer set search_path = public stable
as $$
    with ts as (
        select distinct t from unnest(thresholds[1:20]) as u(t) where t is not null
    ),
    buckets as (
        select width_bucket(p.points, (select array_agg(t order by t) from ts)) as bucket, count(*) as n
        from player_alltime_totals p
        group by 1
    )
    select ts.t,
           coalesce((select sum(n) from buckets where bucket >= ts.place), 0)::bigint,
           coalesce((select sum(n) from buckets), 0)::bigint
    from (select t, row_number() over (order by t) as place from ts) ts;
$$;

grant execute on function public.badge_holders to anon, authenticated;
