import { describe, expect, it } from 'vitest'
import { advance, chatCatchUp, chatToast, cupYouIn, emptyQueue, enqueue, MERGE_MS, toastForMoment } from '../liveToast'

const ME = 'me-id'
const arrival = (name: string, spot: number) =>
    ({ kind: 'in' as const, user_id: `${name}-id`, username: name, value: spot })

describe('cup toasts', () => {
    it('names the player and how many spots are left', () => {
        const t = toastForMoment(arrival('Kavya', 3), ME, 4500)
        expect(t).toMatchObject({ spot: 3, title: 'Kavya is in', lead: null, line: '47 spots left in the Mercy Cup', glow: false })
    })

    it('stresses the last few spots and what the reader still needs', () => {
        expect(toastForMoment(arrival('Ravi', 48), ME, 4500)).toMatchObject({ lead: '2 spots left.', line: 'You need 4,500.' })
        expect(toastForMoment(arrival('Ravi', 49), ME, 0)).toMatchObject({ lead: '1 spot left.', line: '' })
        expect(toastForMoment(arrival('Ravi', 50), ME, 4500)).toMatchObject({ title: 'Ravi took the last spot', line: 'All 50 spots are taken' })
    })

    it('celebrates the reader getting in, longer and with the glow', () => {
        const t = toastForMoment({ kind: 'in', user_id: ME, username: 'Me', value: 12 }, ME, 0)
        expect(t).toMatchObject({ spot: 12, title: "You're in the Mercy Cup", glow: true, ms: 10_000 })
        expect(cupYouIn(30, true).line).toBe('The bar rises every hour, so keep playing to stay in.')
    })

    it('says when the 50th spot fills, and skips moments that fill no spot', () => {
        expect(toastForMoment({ kind: 'full', user_id: null, username: null, value: 4500 }, ME, 0))
            .toMatchObject({ spot: 50, title: 'All 50 spots are taken' })
        expect(toastForMoment(arrival('Kai', 51), ME, 0)).toBeNull()
        expect(toastForMoment({ kind: 'lead', user_id: 'x', username: 'Kai', value: 9000 }, ME, 0)).toBeNull()
    })
})

describe('the toast queue', () => {
    it('merges spots that fill within a few seconds into the toast on screen', () => {
        let q = enqueue(emptyQueue(), toastForMoment(arrival('Kavya', 30), ME, 4500)!, 0)
        q = enqueue(q, toastForMoment(arrival('Ravi', 31), ME, 4500)!, 2000)
        expect(q.current).toMatchObject({ spot: 31, title: 'Ravi and Kavya are in', line: '19 spots left in the Mercy Cup' })
        q = enqueue(q, toastForMoment(arrival('Aman', 32), ME, 4500)!, 4000)
        expect(q.current?.title).toBe('Aman and 2 others are in')
        expect(q.shownAt).toBe(4000)
        expect(q.waiting).toHaveLength(0)
    })

    it('shows one toast at a time and never merges the reader into others', () => {
        let q = enqueue(emptyQueue(), toastForMoment(arrival('Kavya', 30), ME, 4500)!, 0)
        q = enqueue(q, toastForMoment(arrival('Ravi', 31), ME, 4500)!, MERGE_MS + 1)
        q = enqueue(q, toastForMoment({ kind: 'in', user_id: ME, username: 'Me', value: 32 }, ME, 0)!, MERGE_MS + 2)
        expect(q.current?.title).toBe('Kavya is in')
        expect(q.waiting.map((t) => t.title)).toEqual(['Ravi is in', "You're in the Mercy Cup"])
        q = advance(q, 20_000)
        expect(q).toMatchObject({ current: { title: 'Ravi is in' }, shownAt: 20_000 })
    })
})

describe('chat toasts', () => {
    it('shows the friend and their words, and opens that chat', () => {
        const t = chatToast({ uid: 'r', name: 'Riya' }, 'rematch?', 'text')
        expect(t).toMatchObject({ zone: 'chat', title: 'Riya', line: 'rematch?', faces: [{ uid: 'r', name: 'Riya' }], target: { friend: 'r' } })
        expect(chatToast({ uid: 'k', name: 'Kabir' }, '', 'invite').line).toBe('Sent you a room invite')
    })

    it('merges messages from one friend into the toast on screen, showing the newest', () => {
        let q = enqueue(emptyQueue(), chatToast({ uid: 'r', name: 'Riya' }, 'you there?', 'text'), 0)
        q = enqueue(q, chatToast({ uid: 'r', name: 'Riya' }, 'rematch?', 'text'), 2000)
        expect(q.current?.line).toBe('rematch?')
        expect(q.waiting).toHaveLength(0)
        q = enqueue(q, chatToast({ uid: 'k', name: 'Kabir' }, 'gg', 'text'), 3000)
        expect(q.waiting.map(t => t.title)).toEqual(['Kabir'])
    })

    it('catches you up on messages that came in during a game', () => {
        expect(chatCatchUp(3, [{ uid: 'r', name: 'Riya' }, { uid: 'k', name: 'Kabir' }])).toMatchObject({
            title: '3 new messages', line: 'From Riya and Kabir while you played', target: 'chats',
        })
        expect(chatCatchUp(1, [{ uid: 'r', name: 'Riya' }])).toMatchObject({ title: '1 new message', target: { friend: 'r' } })
    })
})
