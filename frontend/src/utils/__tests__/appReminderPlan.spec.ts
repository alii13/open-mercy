import { describe, expect, it } from 'vitest'
import { reminderHour } from '@reminderHours'
import { planReminders, type ReminderFacts } from '../appReminderPlan'

// The last game: Tuesday 6 July 2027 at 18:10 on the phone's own clock.
const PLAYED = '2027-07-06'
const NOW = new Date(2027, 6, 6, 18, 10)
const july = (day: number, hour: number, minute = 0) => new Date(2027, 6, day, hour, minute)

const facts = (over: Partial<ReminderFacts> = {}): ReminderFacts => ({
    streak: { streak: 1, lastPlayed: PLAYED, shieldUsedOn: null }, hour: 18, lastDeal: null, seed: 'phone-a', ...over,
})
const streakOf = (streak: number, shieldUsedOn: string | null = null) => ({ streak, lastPlayed: PLAYED, shieldUsedOn })
const text = (r: { title: string; body: string }) => `${r.title} ${r.body}`

describe('planReminders', () => {
    it('spaces them out over a month and says goodbye on the last one', () => {
        const plan = planReminders(facts(), NOW)
        expect(plan.map(r => r.daysAway)).toEqual([1, 2, 3, 5, 7, 14, 30])
        expect(plan[0]!.at).toEqual(july(7, 18))
        expect(plan[6]!.variant).toMatch(/^goodbye-/)
    })

    it('says nothing on a day already played', () => {
        expect(planReminders(facts(), NOW).some(r => r.at.getDate() === 6)).toBe(false)
    })

    it('never plans a time that has passed or is about to', () => {
        for (const now of [july(7, 18), july(7, 17, 59), july(7, 20), july(9, 23), july(20, 12)]) {
            for (const r of planReminders(facts({ streak: streakOf(5, '2027-07-05') }), now)) {
                expect(r.at.getTime() - now.getTime()).toBeGreaterThan(60_000)
            }
        }
        expect(planReminders(facts(), new Date(2027, 7, 20))).toEqual([])
    })

    it('still reminds later today when the app is opened but no game is finished', () => {
        expect(planReminders(facts(), july(7, 9))[0]!.at).toEqual(july(7, 18))
    })

    it('has nothing to say before the first finished game', () => {
        expect(planReminders(facts({ streak: { streak: 0, lastPlayed: null, shieldUsedOn: null } }), NOW)).toEqual([])
    })

    it('adds a late warning on the one evening a real streak would end', () => {
        // Shield spent yesterday, so missing the 7th ends it.
        const spent = planReminders(facts({ streak: streakOf(5, '2027-07-05') }), NOW)
        const late = spent.filter(r => r.at.getHours() === 21)
        expect(late.map(r => r.at)).toEqual([july(7, 21, 30)])
        expect(late[0]!.title).toContain('5')
        expect(late[0]!.variant).toMatch(/^last-/)
    })

    it('moves the late warning to the shield\'s last day when the shield covers the first miss', () => {
        const plan = planReminders(facts({ streak: streakOf(5) }), NOW)
        expect(plan.filter(r => r.variant.startsWith('last-')).map(r => r.at)).toEqual([july(8, 21, 30)])
        expect(text(plan[0]!)).not.toMatch(/midnight|tonight|reset/i)
    })

    it('skips the late warning for a two-day streak, and when the usual reminder is already in the evening', () => {
        const late = (f: ReminderFacts) => planReminders(f, NOW).filter(r => r.variant.startsWith('last-'))
        expect(late(facts({ streak: streakOf(2, '2027-07-05') }))).toEqual([])
        expect(late(facts({ streak: streakOf(5, '2027-07-05'), hour: 20 }))).toEqual([])
    })

    it('brings up yesterday\'s deal the next day, and only then', () => {
        const wording = (result: 'won' | 'lost' | 'eliminated') => planReminders(facts({ lastDeal: { date: PLAYED, result } }), NOW)
        expect(wording('lost')[0]!.variant).toMatch(/^deal-lost-/)
        expect(wording('eliminated')[0]!.variant).toMatch(/^deal-out-/)
        expect(wording('won')[0]!.variant).toMatch(/^deal-won-/)
        expect(wording('lost').slice(1).some(r => r.variant.startsWith('deal-'))).toBe(false)
        const older = planReminders(facts({ lastDeal: { date: '2027-07-01', result: 'lost' } }), NOW)
        expect(older[0]!.variant).not.toMatch(/^deal-/)
    })

    it('puts a running streak before yesterday\'s deal', () => {
        const plan = planReminders(facts({ streak: streakOf(4), lastDeal: { date: PLAYED, result: 'lost' } }), NOW)
        expect(plan[0]!.variant).toMatch(/^keep-/)
    })

    it('gives every planned reminder its own id and wording', () => {
        // Days two and three of a one-day streak draw from the same wordings.
        for (let i = 0; i < 50; i++) {
            const plan = planReminders(facts({ seed: `phone-${i}` }), NOW)
            expect(new Set(plan.map(r => r.id)).size).toBe(plan.length)
            expect(new Set(plan.map(r => r.variant)).size).toBe(plan.length)
        }
    })

    it('sends no second one today when the hour is moved later after one went out', () => {
        const plan = planReminders(facts({ hour: 20, sentOn: '2027-07-07' }), july(7, 19))
        expect(plan.map(r => r.at)).toEqual([july(8, 20), july(9, 20), july(11, 20), july(13, 20), july(20, 20), new Date(2027, 7, 5, 20)])
    })

    it('keeps titles short enough for the lock screen', () => {
        for (const seed of ['a', 'b', 'c', 'd', 'e', 'f']) {
            for (const result of ['won', 'lost', 'eliminated'] as const) {
                const plans = [facts({ seed, lastDeal: { date: PLAYED, result } }), facts({ seed, streak: streakOf(999, '2027-07-05') }), facts({ seed, streak: streakOf(999) })]
                for (const r of plans.flatMap(f => planReminders(f, NOW))) expect(r.title.length).toBeLessThanOrEqual(45)
            }
        }
    })
})

describe('learning which wording works', () => {
    // Day two after a public-table game, across many phones.
    const dayTwo = (over: Partial<ReminderFacts>) => Array.from({ length: 600 }, (_, i) =>
        planReminders(facts({ seed: `phone-${i}`, ...over }), NOW)[0]!.variant)
    const share = (variants: string[], v: string) => variants.filter(x => x === v).length / variants.length

    it('spreads the wordings evenly before anything is known', () => {
        const seen = dayTwo({})
        for (const v of new Set(seen)) expect(share(seen, v)).toBeLessThan(0.27)
        expect(new Set(seen).size).toBe(5)
    })

    it('sends a better wording more often and a worse one less, but still sends both', () => {
        const seen = dayTwo({ scores: { 'first-scrap': 1.5, 'first-four': 0.6 } })
        expect(share(seen, 'first-scrap')).toBeGreaterThan(0.33)
        expect(share(seen, 'first-four')).toBeLessThan(0.11)
        expect(share(seen, 'first-four')).toBeGreaterThan(0)
    })

    it('leaves out wordings this phone saw lately, however good', () => {
        expect(dayTwo({ scores: { 'first-scrap': 2 }, recent: ['first-scrap'] })).not.toContain('first-scrap')
    })

    it('keeps its words when it plans again the same day', () => {
        const words = (now: Date) => planReminders(facts(), now).map(r => r.variant)
        expect(words(new Date(2027, 6, 6, 23, 50))).toEqual(words(NOW))
    })
})

describe('reminderHour', () => {
    it('stays between 9 in the morning and 9 at night, and treats after midnight as the night before', () => {
        expect([18, 9, 6, 23, 0, 3].map(reminderHour)).toEqual([18, 9, 9, 21, 21, 21])
    })
})
