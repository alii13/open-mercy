-- Mercy Cup, part 3: watching the knockout. Run after mercy-cup-knockout.sql.
--
-- One public read for the cup board's weekend view: the rounds, and each
-- cup table with its players and, once played, their result. The running
-- totals during a table come from the game server (/cup/live), not here.

create or replace function public.cup_knockout_board(p_cup int)
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
    select jsonb_build_object(
        'rounds', (
            select coalesce(jsonb_agg(jsonb_build_object(
                'round', r.round, 'starts_at', r.starts_at,
                'seated', r.seated_at is not null, 'finished', r.finished_at is not null) order by r.round), '[]'::jsonb)
            from cup_rounds r where r.cup_id = p_cup
        ),
        'tables', (
            select coalesce(jsonb_agg(jsonb_build_object(
                'round', t.round, 'table_no', t.table_no, 'room_code', t.room_code, 'finished', t.finished_at is not null,
                'players', (
                    select coalesce(jsonb_agg(jsonb_build_object(
                        'user_id', e.user_id, 'username', coalesce(p.username, 'PLAYER'), 'share_code', p.share_code,
                        'country', p.country, 'seed', e.seed, 'points', e.points, 'wins', e.wins, 'place', e.place)
                        order by coalesce(e.place, 99), e.seed), '[]'::jsonb)
                    from cup_entries e left join profiles p on p.id = e.user_id
                    where e.cup_id = t.cup_id and e.round = t.round and e.table_no = t.table_no
                )) order by t.round, t.table_no), '[]'::jsonb)
            from cup_tables t where t.cup_id = p_cup
        )
    );
$$;

grant execute on function public.cup_knockout_board(int) to anon, authenticated;
