import { describe, expect, it } from 'vitest'
import { bestMedal, goesThrough, cupCard, cupChampion, cupClock, cupCountdown, cupRounds, cupMomentText, cupWeekLabel, utcLabel, utcTime, knockoutCard, momentAgo, withLiveMoment, type CupMoment, type CupRow, type KnockoutBoard, type KnockoutRow } from '../cup'

const NOW = Date.parse('2026-12-24T12:20:00Z')
const cup = (over: Partial<CupRow> = {}): CupRow => ({
    id: 1,
    starts_at: '2026-12-21T00:00:00Z',
    closes_at: '2026-12-25T16:00:00Z',
    start_bar: 4500,
    bar: 4500,
    bar_live: false,
    next_rise_at: null,
    players: 1435,
    above_bar: 37,
    my_rank: 60,
    my_points: 4310,
    ...over,
})

describe('the cup card', () => {
    it('counts spots left and the gap to the starting bar until 50 players pass it', () => {
        const card = cupCard(cup(), NOW)
        expect(card.hero).toBe('13')
        expect(card.heroLabel).toBe('spots left of 50')
        expect(card.progress).toEqual({ mine: 4310, target: 4500, label: '190 to get in at 4,500' })
    })

    it('shows your place against the bar once it rises', () => {
        const live = { bar: 5100, bar_live: true, next_rise_at: '2026-12-24T13:00:00Z' }
        expect(cupCard(cup({ ...live, my_rank: 44, my_points: 5230 }), NOW)).toMatchObject({
            hero: '#44',
            heroLabel: "You're in, 130 above the bar",
            progress: null,
        })
        expect(cupCard(cup({ ...live, my_rank: 53, my_points: 4980 }), NOW)).toMatchObject({
            hero: '#53',
            heroLabel: '120 to get in at 5,100',
        })
    })

    it('says the race is over after the close', () => {
        const card = cupCard(cup({ my_rank: 44, my_points: 5230 }), Date.parse('2026-12-25T16:30:00Z'))
        expect(card.closed).toBe(true)
        expect(card.heroLabel).toBe('You made the top 50')
    })
})

describe('the cup countdown', () => {
    it('ticks in seconds under a day, and in days, hours and minutes above', () => {
        expect(cupClock((10 * 3600 + 42 * 60 + 48) * 1000)).toBe('10:42:48')
        expect(cupClock(((3 * 24 + 19) * 3600 + 11 * 60 + 30) * 1000)).toBe('3d 19h 11m')
        expect(cupClock(-5000)).toBe('00:00:00')
    })

    it('counts down to the close, then to each knockout round, then stops', () => {
        const closes = '2026-12-25T16:00:00Z'
        const at = (iso: string) => cupCountdown(closes, Date.parse(iso), 2)
        expect(at('2026-12-24T16:00:00Z')).toEqual({ label: 'Closes in', at: Date.parse('2026-12-25T16:00:00Z') })
        expect(at('2026-12-25T17:00:00Z')).toEqual({ label: 'Round 1 starts in', at: Date.parse('2026-12-26T15:00:00Z') })
        expect(at('2026-12-26T16:00:00Z')).toEqual({ label: 'Semi-final starts in', at: Date.parse('2026-12-27T15:00:00Z') })
        expect(at('2026-12-27T15:30:00Z')).toEqual({ label: 'Final starts in', at: Date.parse('2026-12-27T16:00:00Z') })
        expect(at('2026-12-27T16:30:00Z')).toBeNull()
    })

    it("counts down to cup #1's semi-final and final at their moved times", () => {
        const at = (iso: string) => cupCountdown('2026-12-18T16:00:00Z', Date.parse(iso), 1)
        expect(at('2026-12-20T15:43:00Z')).toEqual({ label: 'Semi-final starts in', at: Date.parse('2026-12-20T18:00:00Z') })
        expect(at('2026-12-20T18:30:00Z')).toEqual({ label: 'Final starts in', at: Date.parse('2026-12-20T19:00:00Z') })
        expect(cupRounds(1).map(r => r.hours)).toEqual([23, 50, 51])
    })
})

describe('the knockout card', () => {
    const SAT_CHECKIN = '2026-12-26T14:30:00Z'
    const SAT_START = '2026-12-26T15:00:00Z'
    const entry = (over: Partial<KnockoutRow> = {}): KnockoutRow => ({
        cup_id: 1, round: 1, role: 'qualifier', seed: 44, status: 'invited', checked_in: false,
        checkin_opens_at: SAT_CHECKIN, starts_at: SAT_START, round_seated: false,
        table_no: null, room_code: null, points: null, wins: null, place: null, registered: true,
        ...over,
    })
    const at = (iso: string) => Date.parse(iso)

    it('offers check-in only while it is open, and asks a guest to register instead', () => {
        expect(knockoutCard(entry(), at('2026-12-26T10:00:00Z')).action).toBeNull()
        const open = knockoutCard(entry(), at('2026-12-26T14:31:46Z'))
        expect(open).toMatchObject({ action: 'check-in', hero: '28:14', heroLabel: 'left to check in' })
        expect(knockoutCard(entry({ registered: false }), at('2026-12-26T14:31:46Z')).action).toBe('register')
    })

    it('sends a seated player to their table', () => {
        const card = knockoutCard(entry({ status: 'seated', checked_in: true, round_seated: true, table_no: 3, room_code: 'XK7P2M' }), at(SAT_START))
        expect(card).toMatchObject({ action: 'go-to-table', eyebrow: 'ROUND 1 · TABLE 3' })
    })

    it('tells a player who was never dealt in that they took no place', () => {
        const card = knockoutCard(entry({ status: 'out', checked_in: true, round_seated: true, table_no: 3 }), at(SAT_START))
        expect(card.title).toBe("You weren't dealt in at your table")
    })

    it('tells the podium about their 2x prize after the final', () => {
        const won = knockoutCard(entry({ round: 3, status: 'out', place: 1, points: 900 }), at('2026-12-27T17:00:00Z'))
        expect(won.title).toBe('You won Mercy Cup #1')
        expect(won.line).toContain('24 hours of 2x points')
        expect(knockoutCard(entry({ round: 3, status: 'out', place: 4 }), at('2026-12-27T17:00:00Z')).title).toBe('You finished 4th in the final')
    })

    it('tells a reserve who checked in that every seat was filled', () => {
        const card = knockoutCard(entry({ role: 'reserve', seed: 51, status: 'no_show', checked_in: true, round_seated: true }), at(SAT_START))
        expect(card.title).toBe('All the qualifiers showed up. Thanks for standing by.')
    })
})

describe('cup champion and best medal', () => {
    const player = (username: string, place: number | null) => ({ user_id: username, username, share_code: null, country: null, seed: 1, points: 0, wins: 0, place })
    const table = (round: 1 | 2 | 3, players: ReturnType<typeof player>[]) => ({ round, table_no: 1, room_code: `R${round}`, finished: true, players })

    it("names the final's winner, and no one before the final is played", () => {
        const board: KnockoutBoard = { rounds: [], tables: [table(2, [player('SemiWinner', 1)]), table(3, [player('Runner', 2), player('Champ', 1)])] }
        expect(cupChampion(board)).toBe('Champ')
        expect(cupChampion({ rounds: [], tables: [table(2, [player('SemiWinner', 1)]), table(3, [player('Champ', null)])] })).toBeNull()
    })

    it('shows the best medal they chose to show: higher place first, then the latest cup', () => {
        const t = (cup_id: number, place: number, show?: boolean) => ({ cup_id, place, awarded_at: '', players: 0, show })
        expect(bestMedal([t(1, 2), t(3, 2), t(2, 3)])).toMatchObject({ cup_id: 3, place: 2 })
        expect(bestMedal([t(1, 1, false), t(2, 3, true)])).toMatchObject({ cup_id: 2, place: 3 })
        expect(bestMedal([t(1, 1, false)])).toBeNull()
    })
})

describe('cup week label', () => {
    it('names the cup week from Monday to Sunday, with the year', () => {
        expect(cupWeekLabel('2026-12-14T00:00:00Z')).toBe('14 TO 20 DEC 2026')
        expect(cupWeekLabel('2026-12-28T00:00:00Z')).toBe('28 DEC TO 3 JAN 2027')
    })
})

describe('the race timeline', () => {
    const at = '2026-12-24T12:00:00Z'
    const moment = (over: Partial<CupMoment>): CupMoment => ({ kind: 'in', user_id: 'u1', username: 'SavageViper', share_code: 'abc', value: 50, at, total: 24, ...over })

    it('says who got in, and which spot they took while spots are left', () => {
        expect(cupMomentText(moment({ value: 50 }))).toEqual({ name: 'SavageViper', text: 'took spot #50', tag: 'TOP 50' })
        expect(cupMomentText(moment({ value: 61 }))).toEqual({ name: 'SavageViper', text: 'passed the bar', tag: 'IN' })
    })

    it('names a new leader, the bar rising, and the moment the bar starts to move', () => {
        expect(cupMomentText(moment({ kind: 'lead', value: 9800 }))).toEqual({ name: 'SavageViper', text: 'took the lead', tag: '#1' })
        expect(cupMomentText(moment({ kind: 'bar', user_id: null, username: null, value: 5120 }))).toEqual({ name: null, text: 'The bar rose to 5,120', tag: 'BAR' })
        expect(cupMomentText(moment({ kind: 'full', user_id: null, username: null, value: 4500 }))).toEqual({ name: null, text: '50 players passed 4,500. The bar starts rising', tag: 'BAR' })
    })

    it('says how long ago in minutes, then hours, then the weekday', () => {
        const now = Date.parse(at)
        expect(momentAgo(at, now + 30_000)).toBe('just now')
        expect(momentAgo(at, now + 2 * 60_000)).toBe('2m ago')
        expect(momentAgo(at, now + 3 * 3_600_000)).toBe('3h ago')
        expect(momentAgo('2026-12-21T09:12:00Z', now)).toMatch(/^(Sun|Mon)$/)
    })
})

describe('a live moment', () => {
    const m = (over: Partial<CupMoment>): CupMoment => ({ kind: 'in', user_id: 'u1', username: 'A', share_code: null, value: 40, at: '2026-12-24T12:00:00Z', total: 3, ...over })

    it('goes on top and counts toward the total', () => {
        const prev = [m({ at: '2026-12-24T11:00:00Z' }), m({ at: '2026-12-24T10:00:00Z' })]
        const next = withLiveMoment(prev, { kind: 'lead', user_id: 'u2', username: 'B', share_code: null, value: 9000, at: '2026-12-24T12:05:00Z' })
        expect(next.map(x => x.kind)).toEqual(['lead', 'in', 'in'])
        expect(next[0]!.total).toBe(4)
    })

    it('is ignored when the timeline already has it', () => {
        const prev = [m({})]
        expect(withLiveMoment(prev, { kind: 'in', user_id: 'u1', username: 'A', share_code: null, value: 40, at: '2026-12-24T12:00:00Z' })).toBe(prev)
    })
})

describe('UTC beside the local time', () => {
    it('gives the moment in UTC on a 24-hour clock', () => {
        expect(utcTime('2026-12-19T15:00:00Z')).toBe('15:00 UTC')
        expect(utcTime('2026-12-19T09:05:00Z')).toBe('09:05 UTC')
    })

    it('names the viewer offset from getTimezoneOffset', () => {
        expect(utcLabel(-330)).toBe('UTC+5:30')
        expect(utcLabel(300)).toBe('UTC-5')
        expect(utcLabel(0)).toBe('UTC')
    })
})

describe('who goes through', () => {
    it('sends a lone semi-final table\'s top 2 to the final, and each table\'s winner otherwise', () => {
        expect(goesThrough(1, 10)).toBe(2)
        expect(goesThrough(2, 1)).toBe(2)
        expect(goesThrough(2, 4)).toBe(1)
        expect(goesThrough(3, 1)).toBe(0)
    })
})
