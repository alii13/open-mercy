import { describe, expect, it } from 'vitest'
import { guestLeft, inOrder, noGuests, someoneSat, clearsTable, TABLE_STALE_MS } from './table'

describe('opening a player\'s table', () => {
    const base = { connected: 0, byHost: false, goneFor: Infinity }

    it('clears out a game everyone has left, so the next visitor finds a table and not an old result', () => {
        expect(clearsTable({ ...base, phase: 'finished' })).toBe(true)
        expect(clearsTable({ ...base, phase: 'playing' })).toBe(true)
        expect(clearsTable({ ...base, phase: 'lobby' })).toBe(true)
    })

    it('leaves a game alone while its players may only have blinked', () => {
        expect(clearsTable({ ...base, phase: 'playing', goneFor: TABLE_STALE_MS - 1 })).toBe(false)
        expect(clearsTable({ ...base, phase: 'playing', connected: 1 })).toBe(false)
    })

    it('takes everyone still on a result back to the table when the host opens it', () => {
        expect(clearsTable({ ...base, phase: 'finished', connected: 2, byHost: true })).toBe(true)
        expect(clearsTable({ ...base, phase: 'finished', connected: 2 })).toBe(false)
    })
})

describe('who the table owes a word', () => {
    it('tells an absent host once per visit, and not again for a second tab', () => {
        const first = someoneSat(noGuests(), 'maya', { isHost: false, hostHere: false })
        expect(first.tellHost).toBe(true)
        expect(someoneSat(first.guests, 'maya', { isHost: false, hostHere: false }).tellHost).toBe(false)
        expect(someoneSat(noGuests(), 'maya', { isHost: false, hostHere: true }).tellHost).toBe(false)
    })

    it('takes the word back when the friend leaves', () => {
        const { guests } = someoneSat(noGuests(), 'maya', { isHost: false, hostHere: false })
        const left = guestLeft(guests, 'maya', { back: false, hostHere: false })
        expect(left.takeBack).toBe(true)
        expect(someoneSat(left.guests, 'maya', { isHost: false, hostHere: false }).tellHost).toBe(true)
    })

    it('calls a friend back from their bot game when the host sits down, once', () => {
        const sat = someoneSat(noGuests(), 'maya', { isHost: false, hostHere: false })
        const away = guestLeft(sat.guests, 'maya', { back: true, hostHere: false })
        expect(away.takeBack).toBe(false)
        // Their socket closing afterwards is the same departure.
        const closed = guestLeft(away.guests, 'maya', { back: false, hostHere: false })
        expect(closed).toEqual({ guests: away.guests, takeBack: false })
        const host = someoneSat(closed.guests, 'ali', { isHost: true, hostHere: false })
        expect(host).toMatchObject({ callBack: ['maya'], hostMet: true })
        expect(someoneSat(host.guests, 'ali', { isHost: true, hostHere: false }).callBack).toEqual([])
    })

    it('does not call back a friend who already returned', () => {
        const sat = someoneSat(noGuests(), 'maya', { isHost: false, hostHere: false })
        const away = guestLeft(sat.guests, 'maya', { back: true, hostHere: false })
        const back = someoneSat(away.guests, 'maya', { isHost: false, hostHere: false })
        expect(someoneSat(back.guests, 'ali', { isHost: true, hostHere: false }).callBack).toEqual([])
    })
})

describe('telling the database who came and went', () => {
    it('finishes a slow call before the next one starts, even when it fails', async () => {
        const said: string[] = []
        const tell = inOrder()
        const came = tell(async () => {
            await new Promise(r => setTimeout(r, 10))
            said.push('came')
            throw new Error('timeout')
        })
        const left = tell(async () => { said.push('left') })
        await expect(came).rejects.toThrow('timeout')
        await left
        expect(said).toEqual(['came', 'left'])
    })
})
