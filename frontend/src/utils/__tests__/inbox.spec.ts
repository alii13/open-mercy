import { describe, expect, it } from 'vitest'
import inboxSql from '../../../../supabase/inbox.sql?raw'
import { toMessage, unreadCount, type InboxRow } from '../inbox'

const row = (over: Partial<InboxRow> = {}): InboxRow => ({
    id: 'm1',
    title: 'Hello',
    body: 'Body',
    icon: 'news',
    button_label: null,
    button_route: null,
    sent_at: '2026-12-06T10:00:00Z',
    is_read: false,
    ...over,
})

describe('inbox messages', () => {
    it('keeps a button whose path the app knows and drops one it does not', () => {
        expect(toMessage(row({ button_label: 'SEE MY TABLE', button_route: '/leaderboard' })).button)
            .toEqual({ label: 'SEE MY TABLE', path: '/leaderboard' })
        expect(toMessage(row({ button_label: 'OPEN', button_route: '/no-such-page' })).button).toBeNull()
    })

    it('counts only the messages not opened yet', () => {
        expect(unreadCount([row(), row({ id: 'm2', is_read: true }), row({ id: 'm3' })].map(toMessage))).toBe(2)
    })

    it('never lets the app call the send function', () => {
        expect(inboxSql).toMatch(/revoke execute on function public\.send_inbox_message\([^)]*\) from public, anon, authenticated;/)
        expect(inboxSql).not.toMatch(/grant execute on function public\.send_inbox_message/)
    })
})
