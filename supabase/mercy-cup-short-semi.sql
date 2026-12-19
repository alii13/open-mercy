-- Mercy Cup: a semi-final played at one table sends its top 2 to the final.
--
-- A semi-final sends one winner from each table, and the final needs two
-- players. When so few reach the semi-final that it seats a single table,
-- the cup would end with one finalist and no champion. Run after
-- mercy-cup-prizes.sql; this replaces its cup_finish_round.

create or replace function public.cup_finish_round(p_cup int, p_round smallint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    goes_through int := case
        when p_round = 1 then 2
        when p_round = 2 and (select count(*) from cup_tables where cup_id = p_cup and round = 2) = 1 then 2
        else 1
    end;
begin
    update cup_rounds set finished_at = coalesce(finished_at, now()) where cup_id = p_cup and round = p_round;

    -- Round 1 sends its top 2 through, the semi-final its winner (top 2 at a lone table). The final has no next round.
    update cup_entries set status = case when place <= goes_through and p_round < 3 then 'through' else 'out' end
    where cup_id = p_cup and round = p_round and status = 'seated';

    if p_round = 1 then
        insert into cup_entries (cup_id, round, user_id, role, seed)
        select p_cup, 2, user_id, 'qualifier', row_number() over (order by points desc, wins desc, seed)
        from cup_entries where cup_id = p_cup and round = 1 and status = 'through'
        on conflict do nothing;
        insert into cup_entries (cup_id, round, user_id, role, seed)
        select p_cup, 2, user_id, 'reserve', row_number() over (order by points desc, wins desc, seed)
        from cup_entries where cup_id = p_cup and round = 1 and place = 3
        on conflict do nothing;
    elsif p_round = 2 then
        insert into cup_entries (cup_id, round, user_id, role, seed)
        select p_cup, 3, user_id, 'qualifier', row_number() over (order by points desc, wins desc, seed)
        from cup_entries where cup_id = p_cup and round = 2 and status = 'through'
        on conflict do nothing;
    else
        perform cup_award_prizes(p_cup);
    end if;
end;
$$;

revoke execute on function public.cup_finish_round(int, smallint) from public, anon, authenticated;

grant execute on function public.cup_finish_round(int, smallint) to service_role;
