import { describe, expect, it } from 'vitest'
import cupSql from '../../../../supabase/mercy-cup.sql?raw'

const withoutComments = (sql: string) => sql.replace(/--.*$/gm, '')
const body = withoutComments(cupSql)
const triggerFn = body.match(/create or replace function public\.add_game_to_cup_points\(\)[\s\S]*?\$\$;/)?.[0] ?? ''

describe('the Mercy Cup SQL', () => {
    it('scores a game with the same weights as all-time points, and no 2x', () => {
        expect(triggerFn).toMatch(/when 'won' then 100 when 'lost' then 12 when 'eliminated' then 12/)
        expect(triggerFn).toMatch(/draw_cards_played \* 2/)
        expect(triggerFn).toMatch(/biggest_stack_survived \* 3/)
        expect(triggerFn).toMatch(/uno_calls \* 4/)
        expect(triggerFn).toMatch(/\(new\.is_bot_game or new\.cards_played_total >= 5\)/)
        expect(body).not.toMatch(/points_multiplier/)
    })

    it('never stops a result from saving when the tally fails', () => {
        expect(triggerFn).toMatch(/exception when others then[\s\S]*return null;/)
    })

    it('keeps the tally and rebuild functions away from the app', () => {
        expect(body).toMatch(/revoke execute on function public\.add_game_to_cup_points\(\) from public, anon, authenticated;/)
        expect(body).toMatch(/revoke execute on function public\.rebuild_cup_points\(int\) from public, anon, authenticated;/)
        expect(body).toMatch(/revoke execute on function public\.cup_bar\(int\) from public, anon, authenticated;/)
    })
})
