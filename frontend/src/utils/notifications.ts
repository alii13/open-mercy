/**
 * How each kind of notification reads, and where a tap on it goes. This is the
 * only place in the app a new kind needs: add an entry to KINDS, and call
 * notify() where it happens (supabase/notifications.sql). A kind that is not
 * here is skipped, so an older app stays quiet about things it cannot show.
 */

import type { Component } from 'vue'
import { Armchair, Gamepad2, MessageCircle, UserPlus } from 'lucide-vue-next'
import type { Notification } from '../stores/notificationStore'
import type { Route } from './routes'

/** One line in the inbox: one notification, or several joined into one. */
export interface NotificationEntry {
    id: string
    kind: string
    /** Newest first; never empty. */
    items: Notification[]
    sentAt: string
    read: boolean
}

export interface KindContext {
    now: number
    /** The player's own /p/CODE. */
    myCode: string | null
    iFollow: (userId: string) => boolean
}

interface Kind {
    icon: Component
    /** Several from one day share a line: "Zoya and 3 others ...". */
    joins?: boolean
    /** What they did, after their name. */
    did: string
    line: (items: Notification[], ctx: KindContext) => string
    to: (items: Notification[], ctx: KindContext) => Route | { chat: string } | null
}

const profile = (n: Notification | undefined): Route | null => (n?.actor_code ? { name: 'profile', code: n.actor_code } : null)

/** As long as the invite itself lives (supabase/invites.sql). */
const INVITE_OPEN_MS = 10 * 60_000
const inviteRoom = (n: Notification | undefined, now: number) =>
    n && typeof n.data.room === 'string' && now - Date.parse(n.created_at) < INVITE_OPEN_MS ? n.data.room : null

/** As long as my_invites shows a friend waiting at your table (supabase/invites.sql). */
const VISIT_OPEN_MS = 30 * 60_000
const visitTable = (n: Notification | undefined, now: number) =>
    n && typeof n.data.slug === 'string' && now - Date.parse(n.created_at) < VISIT_OPEN_MS ? n.data.slug : null

export const KINDS: Record<string, Kind> = {
    follow: {
        icon: UserPlus,
        joins: true,
        did: 'followed you',
        line: (items, { iFollow }) => {
            if (items.length > 1) return 'See your followers'
            return iFollow(items[0]!.actor_id) ? 'You follow each other' : 'See their profile and follow back'
        },
        to: (items, { myCode }) => {
            if (items.length === 1) return profile(items[0])
            return myCode ? { name: 'follows', code: myCode, tab: 'followers' } : null
        },
    },
    invite: {
        icon: Gamepad2,
        did: 'invited you to play',
        line: ([n], { now }) => (inviteRoom(n, now) ? 'Tap to join their room' : 'This invite has ended. See their profile'),
        to: ([n], { now }) => {
            const code = inviteRoom(n, now)
            return code ? { name: 'room', code } : profile(n)
        },
    },
    /** A friend came to your table while you were away. */
    table: {
        icon: Armchair,
        did: 'came to your table',
        line: ([n], { now }) => (visitTable(n, now) ? 'Tap to sit down with them' : 'See their profile'),
        to: ([n], { now }) => {
            const slug = visitTable(n, now)
            return slug ? { name: 'table', slug } : profile(n)
        },
    },
    /** Someone new wrote. Their words are sealed, so the line never quotes them. */
    message: {
        icon: MessageCircle,
        did: 'sent you a message',
        line: () => 'Read it in your chats',
        to: ([n]) => (n ? { chat: n.actor_id } : null),
    },
}

/** "Zoya followed you", "Zoya and Riya followed you", "Zoya and 3 others followed you". */
export function notificationTitle(kind: string, names: string[]): string {
    const [first = '', second] = names
    const who = names.length === 1 ? first : names.length === 2 ? `${first} and ${second}` : `${first} and ${names.length - 1} others`
    return `${who} ${KINDS[kind]?.did ?? ''}`
}

/** Joins by the player's own day, and keeps unread apart from read: one that
 *  has just landed must not light up people they have already seen. */
export function notificationEntries(list: Notification[], isUnread: (n: Notification) => boolean): NotificationEntry[] {
    const entries = new Map<string, NotificationEntry>()
    for (const n of list) {
        const kind = KINDS[n.kind]
        if (!kind) continue
        const read = !isUnread(n)
        const id = kind.joins ? `${n.kind}:${new Date(n.created_at).toDateString()}:${read ? 'read' : 'new'}` : n.id
        const entry = entries.get(id)
        if (entry) entry.items.push(n)
        else entries.set(id, { id, kind: n.kind, items: [n], sentAt: n.created_at, read })
    }
    return [...entries.values()]
}
