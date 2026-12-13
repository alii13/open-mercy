import { describe, expect, it } from 'vitest'
import cupSql from '../../../../supabase/mercy-cup.sql?raw'
import knockoutSql from '../../../../supabase/mercy-cup-knockout.sql?raw'
import prizesSql from '../../../../supabase/mercy-cup-prizes.sql?raw'
import announcementsSql from '../../../../supabase/announcements.sql?raw'
import timelineSql from '../../../../supabase/mercy-cup-timeline.sql?raw'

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

describe('the Mercy Cup knockout SQL', () => {
    const ko = withoutComments(knockoutSql)

    it('refuses guests at check-in in the database, not only in the app', () => {
        const checkIn = ko.match(/create or replace function public\.cup_check_in[\s\S]*?\$\$;/)?.[0] ?? ''
        expect(checkIn).toMatch(/is_anonymous[\s\S]*return 'register_first'/)
    })

    it('lets only the game server run the weekend', () => {
        for (const fn of ['cup_close\\(int\\)', 'cup_send_invites\\(int\\)', 'cup_save_tables\\(int, smallint, jsonb\\)', 'cup_save_table_result\\(int, smallint, int, text, jsonb\\)']) {
            expect(ko).toMatch(new RegExp(`revoke execute on function public\\.${fn} from public, anon, authenticated;`))
            expect(ko).not.toMatch(new RegExp(`grant execute on function public\\.${fn} to (anon|authenticated)`))
        }
    })
})

describe('the Mercy Cup prizes SQL', () => {
    const stamp = (sql: string) => withoutComments(sql).match(/create or replace function public\.stamp_points_multiplier\(\)[\s\S]*?\$\$;/)?.[0] ?? ''
    const announcementRule = (fn: string) => fn.match(/select max\(a\.points_multiplier\)[\s\S]*?ap\.joined_at <= new\.played_at/)?.[0].replace(/\s+/g, ' ')

    it('keeps the 2x-day rule from announcements.sql when it adds the prize boost', () => {
        expect(announcementRule(stamp(prizesSql))).toBeTruthy()
        expect(announcementRule(stamp(prizesSql))).toBe(announcementRule(stamp(announcementsSql)))
    })

    it('changes nothing in cup_finish_round but awarding the prizes after the final', () => {
        const finishRound = (sql: string) => (withoutComments(sql).match(/create or replace function public\.cup_finish_round[\s\S]*?\$\$;/)?.[0] ?? '').replace(/\s+/g, ' ')
        const prizes = finishRound(prizesSql)
        expect(prizes).toContain('else perform cup_award_prizes(p_cup);')
        expect(prizes.replace(' else perform cup_award_prizes(p_cup);', '')).toBe(finishRound(knockoutSql))
    })

    it('takes the bigger of a 2x day and a prize boost, never both', () => {
        expect(stamp(prizesSql)).toMatch(/new\.points_multiplier := greatest\(/)
    })
})

describe('the Mercy Cup timeline SQL', () => {
    const tl = withoutComments(timelineSql)
    const tally = tl.match(/create or replace function public\.add_game_to_cup_points\(\)[\s\S]*?\$\$;/)?.[0] ?? ''
    const bar = tl.match(/create or replace function public\.cup_bar\(p_cup int\)[\s\S]*?\$\$;/)?.[0] ?? ''

    it('keeps the tally exactly as mercy-cup.sql scores it', () => {
        const score = (fn: string) => fn.match(/game_points :=[\s\S]*?game_points := game_points \+ 25 \* new_days;/)?.[0]
        expect(score(tally)).toBeTruthy()
        expect(score(tally)).toBe(score(triggerFn))
        expect(tally).toMatch(/exception when others then[\s\S]*return null;\s*end;\s*\$\$;$/)
    })

    it('never lets a timeline write stop the tally or the bar', () => {
        for (const fn of [tally, bar]) {
            const writes = fn.match(/insert into cup_events/g) ?? []
            const guarded = fn.match(/exception when others then null;\s*end;/g) ?? []
            expect(writes.length).toBeGreaterThan(0)
            expect(guarded.length).toBe(writes.length)
        }
    })

    it('pushes each moment on a private channel players can read but never send to', () => {
        const push = tl.match(/create or replace function public\.cup_events_broadcast\(\)[\s\S]*?\$\$;/)?.[0] ?? ''
        expect(push).toMatch(/realtime\.send\([\s\S]*'moment',\s*'cup:' \|\| new\.cup_id,\s*true\)/)
        expect(push).toMatch(/exception when others then[\s\S]*return null;/)
        expect(tl).toMatch(/after insert on public\.cup_events/)
        expect(tl).toMatch(/on realtime\.messages for select to anon, authenticated\s+using \(realtime\.topic\(\) like 'cup:%' and realtime\.messages\.extension = 'broadcast'\)/)
        expect(tl).not.toMatch(/on realtime\.messages for (insert|update|delete|all)/)
    })

    it('opens only the two read functions to the app', () => {
        expect(tl).toMatch(/revoke all on table public\.cup_events from anon, authenticated;/)
        expect(tl).toMatch(/grant execute on function public\.cup_timeline\(int, int\) to anon, authenticated;/)
        expect(tl).toMatch(/grant execute on function public\.cup_bar_history\(int\) to anon, authenticated;/)
        expect(tl).toMatch(/revoke execute on function public\.add_game_to_cup_points\(\) from public, anon, authenticated;/)
        expect(tl).toMatch(/revoke execute on function public\.cup_bar\(int\) from public, anon, authenticated;/)
    })
})
