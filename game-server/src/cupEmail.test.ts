import { describe, expect, it } from 'vitest'
import { cupEmail, signUser, verifyUser } from './cupEmail'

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

    it('signs an unsubscribe link that only works for its own player', async () => {
        const token = await signUser('user-1', 'secret')
        expect(await verifyUser('user-1', token, 'secret')).toBe(true)
        expect(await verifyUser('user-2', token, 'secret')).toBe(false)
        expect(await verifyUser('user-1', token, 'other-secret')).toBe(false)
    })
})
