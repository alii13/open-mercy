import { describe, expect, it } from 'vitest'
import type { Card } from '../../types/card'
import { aimCopy, aimFor, seatWindow, turnRing } from '../turnAim'

const seats = (...ids: string[]) => ids.map((user_id, seat_order) => ({ user_id, seat_order }))
const card = (type: Card['type'], color: Card['color'] = 'red'): Card => ({ id: 'c', type, color })
const table = seats('rahul', 'jim', 'me', 'sofia', 'owl')

describe('turnRing', () => {
    it('reads the table from your seat in the direction of play', () => {
        expect(turnRing(table, 'me', new Set(), 1)).toEqual({ prevId: 'jim', nextId: 'sofia', order: ['sofia', 'owl', 'rahul', 'jim'] })
        expect(turnRing(table, 'me', new Set(), -1)).toEqual({ prevId: 'sofia', nextId: 'jim', order: ['jim', 'rahul', 'owl', 'sofia'] })
    })

    it('steps over knocked-out players', () => {
        expect(turnRing(table, 'me', new Set(['sofia']), 1).nextId).toBe('owl')
    })
})

describe('aimFor', () => {
    const ring = turnRing(table, 'me', new Set(), 1)

    it('names who draws, counting the stack you add to', () => {
        expect(aimFor(card('draw4', 'wild'), ring, 5, 0)).toEqual({ kind: 'draw', targetId: 'sofia', amount: 4 })
        expect(aimFor(card('draw4', 'wild'), ring, 5, 8)).toEqual({ kind: 'draw', targetId: 'sofia', amount: 12 })
    })

    it('sends a reverse +4 the other way', () => {
        expect(aimFor(card('wildReverseDraw4', 'wild'), ring, 5, 0)).toEqual({ kind: 'draw', targetId: 'jim', amount: 4 })
    })

    it('treats a reverse between two players as a skip', () => {
        const duel = turnRing(seats('me', 'sofia'), 'me', new Set(), 1)
        expect(aimFor(card('reverse'), duel, 2, 0)).toEqual({ kind: 'skip', targetId: 'sofia' })
        expect(aimFor(card('reverse'), ring, 5, 0)).toEqual({ kind: 'reverse', targetId: 'jim' })
    })

    it('has nothing to aim for an ordinary card', () => {
        expect(aimFor(card('number'), ring, 5, 0)).toBeNull()
        expect(aimFor(card('skipEveryone'), ring, 5, 0)).toEqual({ kind: 'skipAll' })
    })
})

describe('aimCopy', () => {
    it('says where a draw lands without promising who ends up drawing it', () => {
        expect(aimCopy({ kind: 'draw', targetId: 'sofia', amount: 12 }, 'SOFIA.K')).toEqual({ card: '+12 GOES TO SOFIA.K', seat: '+12 INCOMING', hostile: true })
    })

    it('marks a reverse as friendly and names who plays next', () => {
        expect(aimCopy({ kind: 'reverse', targetId: 'jim' }, 'JIM')).toEqual({ card: 'JIM GOES NEXT', seat: 'GOES NEXT', hostile: false })
    })

    it('has no seat to mark when the card skips everyone', () => {
        expect(aimCopy({ kind: 'skipAll' }, '')).toEqual({ card: 'SKIPS EVERYONE', seat: null, hostile: true })
    })
})

describe('seatWindow', () => {
    const order = ['rahul', 'jim', 'me', 'sofia', 'owl', 'arjun', 'lena']

    it('keeps the whole table when it fits', () => {
        expect(seatWindow(order.slice(0, 5), 'me', 5)).toEqual({ shown: ['rahul', 'jim', 'me', 'sofia', 'owl'], hidden: [] })
    })

    it('shows the two seats either side of you and hides the rest', () => {
        expect(seatWindow(order, 'me', 5)).toEqual({ shown: ['rahul', 'jim', 'me', 'sofia', 'owl'], hidden: ['arjun', 'lena'] })
        expect(seatWindow(order, 'lena', 5)).toEqual({ shown: ['owl', 'arjun', 'lena', 'rahul', 'jim'], hidden: ['me', 'sofia'] })
    })
})
