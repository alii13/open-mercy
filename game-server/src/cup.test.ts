import { describe, expect, it } from 'vitest'
import { cupGamePoints, rankTable } from '../../shared/cupScoring'
import { addGame, cupSchedule, dueSteps, newSeries, seatTables, seriesResults, tallyVotes, votingOpen } from './cup'

describe('cup table scoring', () => {
    it('scores a game like the race, without the daily bonus', () => {
        const line = { won: true, eliminated: false, cardsPlayed: 9, drawCardsPlayed: 3, biggestStack: 4, mercyCalls: 1 }
        expect(cupGamePoints(line)).toBe(100 + 6 + 12 + 4)
        expect(cupGamePoints({ ...line, won: false })).toBe(12 + 6 + 12 + 4)
        // A game everyone else left early scores nothing for the result.
        expect(cupGamePoints({ ...line, cardsPlayed: 2 })).toBe(6 + 12 + 4)
    })

    it('ranks a table by points, then wins, then the better seed', () => {
        const ranked = rankTable(
            [
                { userId: 'c', points: 200, wins: 1 },
                { userId: 'a', points: 200, wins: 1 },
                { userId: 'b', points: 200, wins: 2 },
                { userId: 'd', points: 250, wins: 0 },
            ],
            ['a', 'b', 'c', 'd'],
        )
        expect(ranked.map(r => r.userId)).toEqual(['d', 'b', 'a', 'c'])
    })
})

describe('cup seating', () => {
    const seeds = (n: number, prefix = 'q') => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`)

    it('deals 50 qualifiers into 10 tables of 5 and keeps the top seeds apart', () => {
        const tables = seatTables(seeds(50), [], 10)
        expect(tables).toHaveLength(10)
        expect(tables.every(t => t.length === 5)).toBe(true)
        expect(tables[0]).toEqual(['q1', 'q20', 'q21', 'q40', 'q41'])
        for (let i = 1; i <= 10; i++) expect(tables.filter(t => t.includes(`q${i}`))).toHaveLength(1)
    })

    it('fills empty seats from the reserves in order, and never more than the seats', () => {
        const tables = seatTables(seeds(47), seeds(10, 'r'), 10)
        const seated = tables.flat()
        expect(seated).toHaveLength(50)
        expect(seated).toEqual(expect.arrayContaining(['r1', 'r2', 'r3']))
        expect(seated).not.toContain('r4')
    })

    it('plays short tables of at least 3 when too few show up', () => {
        const tables = seatTables(seeds(7), [], 10)
        expect(tables.map(t => t.length).sort()).toEqual([3, 4])
        expect(seatTables(seeds(1), [], 10)).toEqual([])
    })
})

describe('the cup schedule', () => {
    const close = Date.parse('2026-12-25T16:00:00Z')
    const s = cupSchedule(close)

    it('runs the weekend on fixed UTC times after the Friday close', () => {
        expect(new Date(s.invites).toISOString()).toBe('2026-12-25T17:00:00.000Z')
        expect(new Date(s.rounds[1].checkin).toISOString()).toBe('2026-12-26T14:30:00.000Z')
        expect(new Date(s.rounds[1].start).toISOString()).toBe('2026-12-26T15:00:00.000Z')
        expect(new Date(s.rounds[2].start).toISOString()).toBe('2026-12-27T15:00:00.000Z')
        expect(new Date(s.rounds[3].start).toISOString()).toBe('2026-12-27T16:00:00.000Z')
    })

    it('says which steps are due, in order, and none twice', () => {
        const none = { closed: false, invited: false, seated: [] as number[], finished: [] as number[] }
        // The close waits for result saves that are still retrying.
        expect(dueSteps(s, none, close + 60_000)).toEqual([])
        expect(dueSteps(s, none, s.close + 1)).toEqual(['close'])
        expect(dueSteps(s, { ...none, closed: true }, s.invites)).toEqual(['invite'])
        const afterInvites = { ...none, closed: true, invited: true }
        expect(dueSteps(s, afterInvites, s.rounds[1].start)).toEqual(['seat-1'])
        // The final waits for every semi-final table to finish.
        const semisPlaying = { ...afterInvites, seated: [1, 2], finished: [1] }
        expect(dueSteps(s, semisPlaying, s.rounds[3].start + 60_000)).toEqual([])
        expect(dueSteps(s, { ...semisPlaying, finished: [1, 2] }, s.rounds[3].start + 60_000)).toEqual(['seat-3'])
    })
})

describe('a cup table series', () => {
    const line = (won: boolean) => ({ won, eliminated: !won, cardsPlayed: 10, drawCardsPlayed: 0, biggestStack: 0, mercyCalls: 0 })

    it('totals three games and ranks the table', () => {
        let s = newSeries(['a', 'b', 'c'])
        s = addGame(s, { a: line(true), b: line(false), c: line(false) })
        s = addGame(s, { a: line(false), b: line(true), c: line(false) })
        s = addGame(s, { a: line(true), b: line(false) })
        expect(s.played).toBe(3)
        expect(seriesResults(s, ['a', 'b', 'c'])).toEqual([
            { user_id: 'a', points: 212, wins: 2 },
            { user_id: 'b', points: 124, wins: 1 },
            { user_id: 'c', points: 24, wins: 0 },
        ])
    })

    it('ranks only the players who were dealt a game, or who came when none could be', () => {
        expect(seriesResults(newSeries(['a', 'b', 'c']), ['a', 'b', 'c'], ['c']).map(r => r.user_id)).toEqual(['c'])
        const s = addGame(newSeries(['a', 'b', 'c']), { a: line(false), b: line(true) })
        expect(seriesResults(s, ['a', 'b', 'c']).map(r => r.user_id)).toEqual(['b', 'a'])
    })
})

describe('cup table votes', () => {
    it('stays open until everyone dealt into game 1 has had a turn', () => {
        expect(votingOpen(newSeries(['a', 'b', 'c']))).toBe(true)
        expect(votingOpen({ ...newSeries(['a', 'b', 'c']), firstDealt: 3, firstTurns: 2 })).toBe(true)
        expect(votingOpen({ ...newSeries(['a', 'b', 'c']), firstDealt: 3, firstTurns: 3 })).toBe(false)
        expect(votingOpen({ ...newSeries(['a', 'b']), played: 1 })).toBe(false)
    })

    it('counts one vote per viewer for seated players only', () => {
        expect(tallyVotes({ v1: 'a', v2: 'a', v3: 'b', v4: 'stranger' }, ['a', 'b', 'c'])).toEqual({ a: 2, b: 1, c: 0 })
    })
})
