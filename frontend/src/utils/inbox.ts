/**
 * Inbox messages (supabase/inbox.sql): the row shape my_inbox returns and the
 * message the sheet renders.
 */

import { router } from './routes'

export type InboxIcon = 'cup' | 'news' | 'mail'

export interface InboxRow {
    id: string
    title: string
    body: string
    icon: string
    button_label: string | null
    button_route: string | null
    sent_at: string
    is_read: boolean
}

export interface InboxMessage {
    id: string
    title: string
    body: string
    icon: InboxIcon
    button: { label: string; path: string } | null
    sentAt: string
    read: boolean
}

// A path no named route matches falls through to the catch-all, which has no name.
function isAppPath(path: string): boolean {
    return path.startsWith('/') && router.resolve(path).name !== undefined
}

export function toMessage(r: InboxRow): InboxMessage {
    const button = r.button_label && r.button_route && isAppPath(r.button_route)
        ? { label: r.button_label, path: r.button_route }
        : null
    return {
        id: r.id,
        title: r.title,
        body: r.body,
        icon: r.icon === 'cup' || r.icon === 'mail' ? r.icon : 'news',
        button,
        sentAt: r.sent_at,
        read: r.is_read,
    }
}

export function unreadCount(messages: InboxMessage[]): number {
    return messages.filter(m => !m.read).length
}
