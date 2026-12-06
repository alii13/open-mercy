-- Mercy Cup, the lobby announcement: the next cup, from before it opens until
-- its race closes. current_cup() starts answering only once a race has begun,
-- so the announcement reads this instead. Run after mercy-cup.sql; safe to run
-- again. Until it runs, the app announces nothing.

create or replace function public.upcoming_cup()
returns table (id int, starts_at timestamptz, closes_at timestamptz, start_bar int)
language sql
security definer
set search_path = public
stable
as $$
    select c.id, c.starts_at, c.closes_at, c.start_bar
    from cups c
    where not c.rehearsal and now() < c.closes_at
    order by c.starts_at
    limit 1;
$$;

revoke execute on function public.upcoming_cup() from public;
grant execute on function public.upcoming_cup() to anon, authenticated;
