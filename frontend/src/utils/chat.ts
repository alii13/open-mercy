/**
 * Chat (supabase/friend-chat.sql): the pure parts the store and the
 * screens share. Nothing here talks to the network.
 */

export type ChatKind = 'text' | 'invite'

/**
 * Whether you can write to someone. `open`: it lands in their chats.
 * `request`: they do not follow you, so the first one goes to their Requests.
 * `waiting`: they have that one and have not answered.
 */
export type CanWrite = 'open' | 'request' | 'waiting' | 'blocked'

/** One message in a conversation, as the screen holds it. */
export interface ChatMessage {
    id: string | null
    client_id: string
    from_me: boolean
    kind: ChatKind
    body: string
    room_code: string | null
    created_at: string
    read_at: string | null
    /** Only your own messages leave 'sent': 'sending' until the server answers, 'failed' if it refused or never did. */
    state: 'sending' | 'sent' | 'failed'
    error?: string
    /** Sealed for other devices only: sent before this device had its key, and no other device of mine has sealed it again yet. */
    locked?: boolean
}

/** The sealed parts a message travels with (see chatCrypto.ts). */
export interface SealedParts {
    body: string
    iv: string | null
    keys: Record<string, string> | null
    from_device: string | null
}

/** One row of my_conversations(). */
export interface ChatRow {
    friend_id: string
    username: string
    share_code: string | null
    skin: string | null
    last_seen_at: string | null
    can_write: CanWrite
    /** Their message waits in your Requests. */
    is_request: boolean
    last_kind: ChatKind
    /** The last message's words once opened on this device; sealed until then. */
    last_body: string
    last_iv?: string | null
    last_keys?: Record<string, string> | null
    last_from_device?: string | null
    last_locked?: boolean
    last_from_me: boolean
    last_at: string
    unread: number
}

/** What the server pushes on chat:<your id> for each new message. */
export interface IncomingMessage {
    id?: string
    client_id?: string
    sender_id: string
    username: string
    share_code: string | null
    skin: string | null
    last_seen_at: string | null
    kind: ChatKind
    body: string
    iv?: string | null
    keys?: Record<string, string> | null
    from_device?: string | null
    room_code: string | null
    created_at: string
    locked?: boolean
}

export const MAX_CHARS = 500
/** From here the box shows a counter. */
export const COUNTER_FROM = 450
/** Messages closer than this from the same sender join into one group. */
const GROUP_MS = 60_000
/** A room invite stays joinable this long, matching room_invites. */
const INVITE_MS = 10 * 60_000

/** The pair channel: both ids, lower first, so each side names it the same way. */
export function dmTopic(me: string, friend: string): string {
    return me < friend ? `dm:${me}:${friend}` : `dm:${friend}:${me}`
}

/** For each message, whether it joins the one above and the one below. */
export function corners(list: ChatMessage[]): { up: boolean; down: boolean }[] {
    const joins = (a?: ChatMessage, b?: ChatMessage) =>
        !!a && !!b && a.from_me === b.from_me && a.kind === 'text' && b.kind === 'text'
        && Math.abs(Date.parse(b.created_at) - Date.parse(a.created_at)) < GROUP_MS
    return list.map((m, i) => ({ up: joins(list[i - 1], m), down: joins(m, list[i + 1]) }))
}

const clock = (iso: string) =>
    new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase()

/** The label under your newest message. */
export function statusLabel(m: ChatMessage): { text: string; seen: boolean; failed?: boolean } | null {
    if (!m.from_me) return null
    if (m.state === 'failed') {
        const text = m.error === 'rate_limited' ? 'Not sent. Slow down a moment'
            : m.error === 'no_device' ? 'Not sent. They need to open Open Mercy first'
            : m.error === 'waiting' ? 'Not sent. They have to accept your first message'
            : m.error === 'blocked' ? "Not sent. You can't message this player"
            : m.error === 'daily_limit' ? "Not sent. That's enough new people for today"
            : m.error === 'register_first' ? 'Not sent. Claim your account to message someone new'
            : 'Not sent. Tap to try again'
        return { text, seen: false, failed: true }
    }
    if (m.state === 'sending') return { text: 'Sending', seen: false }
    if (m.read_at) return { text: `Seen ${clock(m.read_at)}`, seen: true }
    return { text: 'Sent', seen: false }
}

/** A read receipt marks every one of your sent messages as seen. */
export function withReadReceipt(list: ChatMessage[], readAt: string): ChatMessage[] {
    return list.map(m => (m.from_me && m.state === 'sent' && !m.read_at ? { ...m, read_at: readAt } : m))
}

/** The chat list after a live message: that chat on top, one more unread unless it is open. */
export function mergeIncoming(list: ChatRow[], m: IncomingMessage, open: boolean): ChatRow[] {
    const prev = list.find(r => r.friend_id === m.sender_id)
    const next: ChatRow = {
        friend_id: m.sender_id,
        username: m.username,
        share_code: m.share_code,
        skin: m.skin,
        last_seen_at: m.last_seen_at ?? prev?.last_seen_at ?? null,
        // Their message reached your chats, so you can write back.
        can_write: 'open',
        is_request: false,
        last_kind: m.kind,
        last_body: m.body,
        last_locked: !!m.locked,
        last_from_me: false,
        last_at: m.created_at,
        unread: open ? 0 : (prev?.unread ?? 0) + 1,
    }
    return [next, ...list.filter(r => r.friend_id !== m.sender_id)]
}

/** The chat list after you send: that chat on top with your words. */
export function mergeOutgoing(list: ChatRow[], friend: Pick<ChatRow, 'friend_id' | 'username' | 'share_code' | 'skin' | 'last_seen_at'>, can: CanWrite, m: ChatMessage): ChatRow[] {
    const prev = list.find(r => r.friend_id === friend.friend_id)
    const next: ChatRow = {
        friend_id: friend.friend_id,
        username: friend.username,
        share_code: friend.share_code,
        skin: friend.skin,
        last_seen_at: friend.last_seen_at,
        can_write: can,
        is_request: false,
        last_kind: m.kind,
        last_body: m.body,
        last_from_me: true,
        last_at: m.created_at,
        unread: prev?.unread ?? 0,
    }
    return [next, ...list.filter(r => r.friend_id !== friend.friend_id)]
}

export function chatPreview(r: ChatRow): string {
    if (r.last_kind === 'invite') return r.last_from_me ? 'You: room invite' : 'Sent you a room invite'
    const words = r.last_locked ? 'Encrypted message' : r.last_body
    return r.last_from_me ? `You: ${words}` : words
}

export function inviteOpen(createdAt: string, now: number): boolean {
    return now - Date.parse(createdAt) < INVITE_MS
}
