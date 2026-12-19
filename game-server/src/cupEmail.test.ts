import { describe, expect, it } from 'vitest'
import { cupEmail, cupWhen, signUser, verifyUser } from './cupEmail'

const unsub = 'https://example.workers.dev/cup/unsubscribe?u=abc&t=xyz'

describe('cup emails', () => {
    it('writes each kind with a way back to the game and a way out', () => {
        for (const kind of ['invite', 'checkin', 'live'] as const) {
            const e = cupEmail(kind, { cupId: 1, username: 'VelvetHammer', role: 'qualifier', seed: 44, unsubscribeUrl: unsub })
            expect(e.subject.length).toBeGreaterThan(10)
            expect(e.text).toContain(unsub)
            expect(e.html).toContain(unsub.replace(/&/g, '&amp;'))
            expect(e.text).toContain('https://open-mercy.com/')
            expect(`${e.subject}${e.text}`).not.toMatch(/—|UNO/)
        }
    })

    it('tells a reserve their place in line', () => {
        const e = cupEmail('invite', { cupId: 1, username: 'QuietStorm', role: 'reserve', seed: 51, unsubscribeUrl: unsub })
        expect(e.subject).toBe("You're reserve #1 for the Mercy Cup knockout")
    })

    it('gives the start in the player\'s own time, with UTC beside it', () => {
        const saturday = '2026-12-19T15:00:00Z'
        expect(cupWhen(saturday, 'US')).toBe('Saturday 10:00 AM Eastern, 7:00 AM Pacific (Saturday 15:00 UTC)')
        expect(cupWhen(saturday, 'IN')).toBe('Saturday 8:30 PM India time (Saturday 15:00 UTC)')
        expect(cupWhen(saturday, 'JP')).toBe('Sunday 12:00 AM in Japan (Saturday 15:00 UTC)')
        expect(cupWhen(saturday, null)).toBe('Saturday 15:00 UTC')

        const e = cupEmail('invite', { cupId: 1, username: 'QuietStorm', role: 'qualifier', seed: 7, unsubscribeUrl: unsub, round: 1, startsAt: saturday, country: 'br' })
        expect(e.text).toContain('Round 1 starts Saturday 12:00 PM Brasília time (Saturday 15:00 UTC).')
        expect(e.text).toContain('GO TO MY TABLE')
    })

    it('tells a player who has not checked in that 5 minutes are left', () => {
        const base = { cupId: 1, username: 'QuietStorm', role: 'qualifier' as const, seed: 7, unsubscribeUrl: unsub, round: 1 as const, startsAt: '2026-12-19T15:00:00Z' }
        expect(cupEmail('soon', { ...base, checkedIn: false }).subject).toBe('5 minutes left to check in for the Mercy Cup')
        expect(cupEmail('soon', { ...base, checkedIn: true }).subject).toBe('Round 1 of the Mercy Cup starts in 5 minutes')
    })

    it('signs an unsubscribe link that only works for its own player', async () => {
        const token = await signUser('user-1', 'secret')
        expect(await verifyUser('user-1', token, 'secret')).toBe(true)
        expect(await verifyUser('user-2', token, 'secret')).toBe(false)
        expect(await verifyUser('user-1', token, 'other-secret')).toBe(false)
    })
})
