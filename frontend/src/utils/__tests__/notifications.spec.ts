import { describe, expect, it } from 'vitest'
import { KINDS, notificationEntries, notificationTitle, type KindContext } from '../notifications'
import type { Notification } from '../../stores/notificationStore'

const AT = '2026-12-16T12:00:00+00:00'
const note = (id: string, over: Partial<Notification> = {}): Notification => ({
    id, kind: 'follow', actor_id: id, actor_name: id, actor_code: `${id}-code`, data: {}, created_at: AT, is_read: false, ...over,
})
const ctx = (over: Partial<KindContext> = {}): KindContext => ({ now: Date.parse(AT) + 60_000, myCode: 'mine', iFollow: () => false, ...over })

describe('notification lines', () => {
    it('names one, two, and then counts the rest', () => {
        expect(notificationTitle('follow', ['Zoya'])).toBe('Zoya followed you')
        expect(notificationTitle('follow', ['Zoya', 'Riya'])).toBe('Zoya and Riya followed you')
        expect(notificationTitle('follow', ['Zoya', 'Riya', 'Kabir', 'Aman'])).toBe('Zoya and 3 others followed you')
        expect(notificationTitle('invite', ['Zoya'])).toBe('Zoya invited you to play')
    })

    it('joins a day of follows, keeps days apart, and never joins invites', () => {
        const entries = notificationEntries([
            note('c', { created_at: '2026-12-16T12:30:00.5+00:00' }), note('b'), note('a', { created_at: '2026-12-12T12:00:00+00:00' }),
            note('x', { kind: 'invite' }), note('y', { kind: 'invite' }),
        ], () => false)
        expect(entries.map(e => e.items.map(n => n.id))).toEqual([['c', 'b'], ['a'], ['x'], ['y']])
        expect(entries[0]!.sentAt).toBe('2026-12-16T12:30:00.5+00:00')
    })

    it('does not light up people already read when a new one lands the same day', () => {
        const entries = notificationEntries([note('new'), note('seen')], n => n.id === 'new')
        expect(entries.map(e => [e.items.length, e.read])).toEqual([[1, false], [1, true]])
    })

    it('skips a kind this app does not know', () => {
        expect(notificationEntries([note('a', { kind: 'from_the_future' })], () => true)).toEqual([])
    })

    it('opens one follower\'s profile, and the list for several', () => {
        const { to } = KINDS.follow!
        expect(to([note('a')], ctx())).toEqual({ name: 'profile', code: 'a-code' })
        expect(to([note('a'), note('b')], ctx())).toEqual({ name: 'follows', code: 'mine', tab: 'followers' })
        expect(to([note('a', { actor_code: null })], ctx())).toBeNull()
    })

    it('opens the chat for a message from someone new, one line per person', () => {
        expect(KINDS.message!.to([note('a', { kind: 'message' })], ctx())).toEqual({ chat: 'a' })
        expect(notificationEntries([note('a', { kind: 'message' }), note('b', { kind: 'message' })], () => true)).toHaveLength(2)
    })

    it('opens your table while a friend may still be there, and their profile after', () => {
        const visit = [note('a', { kind: 'table', data: { slug: 'ali' } })]
        expect(KINDS.table!.to(visit, ctx())).toEqual({ name: 'table', slug: 'ali' })
        expect(KINDS.table!.to(visit, ctx({ now: Date.parse(AT) + 31 * 60_000 }))).toEqual({ name: 'profile', code: 'a-code' })
    })

    it('joins the room while the invite lives, and the profile after', () => {
        const invite = [note('a', { kind: 'invite', data: { room: 'ABCD12' } })]
        const later = ctx({ now: Date.parse(AT) + 11 * 60_000 })
        expect(KINDS.invite!.to(invite, ctx())).toEqual({ name: 'room', code: 'ABCD12' })
        expect(KINDS.invite!.to(invite, later)).toEqual({ name: 'profile', code: 'a-code' })
        expect(KINDS.invite!.line(invite, later)).toBe('This invite has ended. See their profile')
        expect(KINDS.invite!.to([note('a', { kind: 'invite', data: { room: 7 } })], ctx())).toEqual({ name: 'profile', code: 'a-code' })
    })
})
