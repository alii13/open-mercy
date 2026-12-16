import { describe, expect, it } from 'vitest'
import { chatPreview, corners, dmTopic, inviteOpen, mergeIncoming, statusLabel, withReadReceipt, type ChatMessage, type ChatRow } from '../chat'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'

const msg = (over: Partial<ChatMessage>): ChatMessage => ({
    id: 'm', client_id: 'c', from_me: true, kind: 'text', body: 'hi', room_code: null,
    created_at: '2026-12-14T10:00:00Z', read_at: null, state: 'sent', ...over,
})

const row = (over: Partial<ChatRow>): ChatRow => ({
    friend_id: B, username: 'Riya', share_code: null, skin: null, last_seen_at: null, can_write: 'open', is_request: false,
    last_kind: 'text', last_body: 'hi', last_from_me: false, last_at: '2026-12-14T09:00:00Z', unread: 0, ...over,
})

describe('chat helpers', () => {
    it('names the pair channel the same way from both sides', () => {
        expect(dmTopic(A, B)).toBe(`dm:${A}:${B}`)
        expect(dmTopic(B, A)).toBe(`dm:${A}:${B}`)
    })

    it('joins messages from one sender sent close together', () => {
        const list = [
            msg({ from_me: false, created_at: '2026-12-14T10:00:00Z' }),
            msg({ from_me: false, created_at: '2026-12-14T10:00:30Z' }),
            msg({ from_me: true, created_at: '2026-12-14T10:01:00Z' }),
            msg({ from_me: true, created_at: '2026-12-14T10:20:00Z' }),
        ]
        expect(corners(list)).toEqual([
            { up: false, down: true }, { up: true, down: false },
            { up: false, down: false }, { up: false, down: false },
        ])
    })

    it('labels only your newest message: sending, sent, then seen with the time', () => {
        expect(statusLabel(msg({ state: 'sending' }))).toEqual({ text: 'Sending', seen: false })
        expect(statusLabel(msg({}))).toEqual({ text: 'Sent', seen: false })
        expect(statusLabel(msg({ read_at: '2026-12-14T15:40:00Z' }))?.text).toMatch(/^Seen \d{1,2}:\d{2} (am|pm)$/)
        expect(statusLabel(msg({ state: 'failed' }))).toEqual({ text: 'Not sent. Tap to try again', seen: false, failed: true })
        expect(statusLabel(msg({ state: 'failed', error: 'rate_limited' }))?.text).toBe('Not sent. Slow down a moment')
        expect(statusLabel(msg({ state: 'failed', error: 'no_device' }))?.text).toBe('Not sent. They need to open Open Mercy first')
    })

    it('turns sent messages into seen when the read receipt arrives', () => {
        const list = [msg({ id: '1', created_at: '2026-12-14T10:00:00Z' }), msg({ id: '2', from_me: false }), msg({ id: '3', created_at: '2026-12-14T10:05:00Z' })]
        const out = withReadReceipt(list, '2026-12-14T10:06:00Z')
        expect(out.filter(m => m.from_me).every(m => m.read_at === '2026-12-14T10:06:00Z')).toBe(true)
        expect(out[1]?.read_at).toBeNull()
    })

    it('moves a chat to the top on a new message and counts it unread unless it is open', () => {
        const list = [row({ friend_id: A, username: 'Kabir', last_at: '2026-12-14T09:30:00Z' }), row({})]
        const incoming = { sender_id: B, username: 'Riya', share_code: null, skin: null, last_seen_at: null, kind: 'text' as const, body: 'rematch?', room_code: null, created_at: '2026-12-14T10:00:00Z' }
        const out = mergeIncoming(list, incoming, false)
        expect(out.map(r => r.friend_id)).toEqual([B, A])
        expect(out[0]).toMatchObject({ last_body: 'rematch?', unread: 1, last_from_me: false })
        expect(mergeIncoming(list, incoming, true)[0]?.unread).toBe(0)
        expect(mergeIncoming([], { ...incoming, sender_id: A, username: 'Kabir' }, false)).toHaveLength(1)
    })

    it('writes the list preview, with You: for your own and a label for invites', () => {
        expect(chatPreview(row({ last_from_me: true, last_body: 'gg' }))).toBe('You: gg')
        expect(chatPreview(row({ last_kind: 'invite', last_body: '' }))).toBe('Sent you a room invite')
        expect(chatPreview(row({ last_kind: 'invite', last_body: '', last_from_me: true }))).toBe('You: room invite')
        expect(chatPreview(row({ last_locked: true, last_body: '' }))).toBe('Encrypted message')
    })

    it('keeps an invite joinable for 10 minutes', () => {
        const at = '2026-12-14T10:00:00Z'
        expect(inviteOpen(at, Date.parse(at) + 9 * 60_000)).toBe(true)
        expect(inviteOpen(at, Date.parse(at) + 11 * 60_000)).toBe(false)
    })
})
