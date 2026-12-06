import { describe, expect, it } from 'vitest'
import { cupCard, type CupRow } from '../cup'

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
            footnote: 'The bar rises in 40:00',
        })
        expect(cupCard(cup({ ...live, my_rank: 53, my_points: 4980 }), NOW)).toMatchObject({
            hero: '#53',
            heroLabel: '120 to get in at 5,100',
        })
    })

    it('says the race is over after the close', () => {
        const card = cupCard(cup({ my_rank: 44, my_points: 5230 }), Date.parse('2026-12-25T16:30:00Z'))
        expect(card.closed).toBe(true)
        expect(card.heroLabel).toBe('You made the top 50. The knockout is this weekend')
    })
})
