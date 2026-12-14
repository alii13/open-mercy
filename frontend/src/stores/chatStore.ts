/**
 * Friend chat (supabase/friend-chat.sql).
 *
 * Real time with no polling. Each player with at least one friend holds one
 * receive-only channel, chat:<their id>, where the server pushes new messages
 * and read receipts, and announces themselves on online:<their id>. Opening a
 * chat adds two more for as long as it stays open: the pair channel (typing,
 * and whether the friend has this chat open) and the friend's online channel.
 * A player with no friends opens nothing.
 *
 * Reads happen once: the unread count at load, the chat list when it opens,
 * a conversation when it opens. After that every change arrives live.
 */

import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import { useAuthStore } from './authStore'
import { useSocialStore } from './socialStore'
import { soundEffects } from '../composables/useSoundEffects'
import { decryptMessage, encryptMessage, exportPublicKey, type DeviceTarget, type SealedMessage } from '../utils/chatCrypto'
import { loadDevice, type DeviceIdentity } from '../utils/deviceKeys'
import {
    dmTopic, mergeIncoming, mergeOutgoing, withReadReceipt,
    type ChatMessage, type ChatRow, type IncomingMessage, type SealedParts,
} from '../utils/chat'

/** A send with no answer by now is shown as not sent, with a retry. */
const SEND_TIMEOUT_MS = 10_000
/** At most one "typing" signal this often while the box is in use. */
const TYPING_EVERY_MS = 3_000
/** The dots vanish this long after the last signal. */
const TYPING_SHOWS_MS = 4_000
/** Device keys are re-read at most this often per player. */
const DEVICES_MS = 60_000
/** An unknown sender device forces a re-read, but no more often than this. */
const DEVICES_REFRESH_MS = 10_000

type Listener = (m: IncomingMessage) => void

export const useChatStore = defineStore('chat', () => {
    const authStore = useAuthStore()
    const social = useSocialStore()

    /** False until chat_unread_total answers: an unrun SQL file hides every chat surface. */
    const available = ref(false)
    const unreadTotal = ref(0)
    const chats = ref<ChatRow[]>([])
    const chatsLoaded = ref(false)

    /** The chat screen (phone) or drawer (desktop) is showing. */
    const isOpen = ref(false)
    const activeId = ref<string | null>(null)
    const messages = ref<ChatMessage[]>([])
    const historyLoaded = ref(false)
    /** The friend is typing in this chat; clears itself a few seconds after the last signal. */
    const theyAreTyping = ref(false)
    /** The friend has this chat open right now. */
    const friendHere = ref(false)
    /** The friend is anywhere in Open Mercy right now; null until their channel answers. */
    const friendOnline = ref<boolean | null>(null)
    /**
     * Whether the open chat's friend has a device key, so a message can be
     * sealed for them. False for a friend who has not opened the game since
     * chat arrived: the chat offers a ping instead. Null while unknown.
     */
    const friendReachable = ref<boolean | null>(null)
    /** Messages that arrived with no toast on screen (a game was running). */
    const missed = ref<{ count: number; from: { uid: string; name: string }[] }>({ count: 0, from: [] })

    let ownChannel: RealtimeChannel | null = null
    let onlineChannel: RealtimeChannel | null = null
    let pairChannel: RealtimeChannel | null = null
    let friendOnlineChannel: RealtimeChannel | null = null
    let lastTypingSent = 0
    let readTimer: ReturnType<typeof setTimeout> | null = null
    let typingTimer: ReturnType<typeof setTimeout> | null = null
    const listeners = new Set<Listener>()
    /** This device's key pair; chat stays hidden on a browser that cannot hold one. */
    let device: DeviceIdentity | null = null
    let devicePublic = ''
    const devices = new Map<string, { at: number; list: DeviceTarget[] }>()
    const deviceLoads = new Map<string, Promise<DeviceTarget[]>>()
    /** Bumped on sign-out: async work started before it drops its result. */
    let session = 0
    /** Bumped whenever the open chat changes: a slower load for an old chat drops its result. */
    let openSeq = 0
    /** Live messages open one at a time, so they land in the order they arrived. */
    let inbox: Promise<void> = Promise.resolve()
    /** The friend as the chat was opened, kept for a header after they leave every list. */
    let openedAs: NonNullable<ReturnType<typeof findActive>> | null = null

    const me = computed(() => authStore.user?.id ?? null)
    const hasFriends = computed(() => social.friends.length > 0)
    function findActive(id: string) {
        const row = chats.value.find(r => r.friend_id === id)
        const friend = social.friends.find(f => f.user_id === id)
        if (!row && !friend) return null
        return {
            friend_id: id,
            username: friend?.username ?? row!.username,
            share_code: friend?.share_code ?? row?.share_code ?? null,
            skin: friend?.skin ?? row?.skin ?? null,
            last_seen_at: friend?.last_seen_at ?? row?.last_seen_at ?? null,
            is_friend: !!friend,
            friends_since: friend?.created_at ?? null,
        }
    }
    const active = computed(() => {
        const id = activeId.value
        if (!id) return null
        const found = findActive(id)
        if (found) return found
        // Unfriended before any message reached the list: keep the header, closed.
        return openedAs?.friend_id === id ? { ...openedAs, is_friend: false, friends_since: null } : null
    })

    function setTyping(on: boolean): void {
        if (typingTimer) { clearTimeout(typingTimer); typingTimer = null }
        theyAreTyping.value = on
        if (on) typingTimer = setTimeout(() => { theyAreTyping.value = false; typingTimer = null }, TYPING_SHOWS_MS)
    }

    function onChatMessage(fn: Listener): () => void {
        listeners.add(fn)
        return () => listeners.delete(fn)
    }

    // --- Channels you hold while you have friends -----------------------------

    async function start(uid: string): Promise<void> {
        const s = session
        const { data, error } = await supabase.rpc('chat_unread_total')
        if (error || s !== session) return
        const mine = await loadDevice(uid)
        if (!mine || s !== session) return
        const pub = await exportPublicKey(mine.keys.publicKey)
        const reg = await supabase.rpc('register_chat_device', { p_device: mine.id, p_public_key: pub })
        if (reg.error || reg.data !== 'ok' || s !== session) return
        device = mine
        devicePublic = pub
        available.value = true
        unreadTotal.value = typeof data === 'number' ? data : 0

        ownChannel = supabase
            .channel(`chat:${uid}`, { config: { private: true } })
            .on('broadcast', { event: 'message' }, ({ payload }) => receiveSealed(payload as IncomingMessage))
            .on('broadcast', { event: 'read' }, ({ payload }) => {
                const p = payload as { reader: string; read_at: string }
                if (p.reader === activeId.value) messages.value = withReadReceipt(messages.value, p.read_at)
            })
        let joinedOnce = false
        ownChannel.subscribe((status: string) => {
            if (status !== 'SUBSCRIBED') return
            // Messages sent while the socket was down are never replayed: re-read
            // the count, and after a reconnect the list and the open chat too.
            void refreshUnread()
            if (!joinedOnce) { joinedOnce = true; return }
            if (chatsLoaded.value) void loadChats()
            if (activeId.value) void reloadHistory()
        })

        onlineChannel = supabase.channel(`online:${uid}`, { config: { private: true, presence: { key: uid } } })
        onlineChannel.subscribe((status: string) => {
            if (status === 'SUBSCRIBED') void onlineChannel?.track({ at: Date.now() })
        })
    }

    function stop(): void {
        session++
        leaveChat()
        device = null
        devicePublic = ''
        devices.clear()
        deviceLoads.clear()
        missed.value = { count: 0, from: [] }
        for (const ch of [ownChannel, onlineChannel]) if (ch) void supabase.removeChannel(ch)
        ownChannel = null
        onlineChannel = null
        available.value = false
        unreadTotal.value = 0
        chats.value = []
        chatsLoaded.value = false
        isOpen.value = false
    }

    watch(() => (me.value && hasFriends.value ? me.value : null), (uid, prev) => {
        if (prev) stop()
        if (uid) void start(uid)
    }, { immediate: true })

    async function refreshUnread(): Promise<void> {
        const s = session
        const { data, error } = await supabase.rpc('chat_unread_total')
        if (!error && typeof data === 'number' && s === session) unreadTotal.value = data
    }

    // --- Encryption -------------------------------------------------------------

    /** One request per player at a time, shared by every message that needs it. */
    function devicesOf(userId: string, fresh = false): Promise<DeviceTarget[]> {
        const hit = devices.get(userId)
        // A forced look never trusts a cached "no devices": the friend may have just made one.
        if (hit && !(fresh && !hit.list.length) && Date.now() - hit.at < (fresh ? DEVICES_REFRESH_MS : DEVICES_MS)) return Promise.resolve(hit.list)
        const pending = deviceLoads.get(userId)
        if (pending) return pending
        const s = session
        const load = (async () => {
            const { data, error } = await supabase.rpc('chat_device_keys', { p_user: userId })
            if (error) return hit?.list ?? []
            const list = (data ?? []) as DeviceTarget[]
            if (s === session) devices.set(userId, { at: Date.now(), list })
            return list
        })().finally(() => { if (deviceLoads.get(userId) === load) deviceLoads.delete(userId) })
        deviceLoads.set(userId, load)
        return load
    }

    /** The words of a sealed message, or null when this device cannot open it. */
    async function unseal(m: SealedParts, senderId: string): Promise<string | null> {
        if (!device || !m.iv || !m.keys || !m.from_device || !m.keys[device.id]) return null
        const mine = device
        const from = m.from_device
        const senderKey = from === mine.id && senderId === me.value
            ? devicePublic
            : (await devicesOf(senderId)).find(d => d.device_id === from)?.public_key
                ?? (await devicesOf(senderId, true)).find(d => d.device_id === from)?.public_key
        if (!senderKey) return null
        return decryptMessage({ body: m.body, iv: m.iv, keys: m.keys } as SealedMessage, mine.id, mine.keys.privateKey, { device_id: from, public_key: senderKey })
    }

    /** Seals for every device of the friend and of you. Null when the friend has none yet. */
    async function seal(friendId: string, text: string): Promise<{ sealed: SealedMessage; from: string } | null> {
        const uid = me.value
        const mine = device
        if (!mine || !uid) return null
        let theirs = await devicesOf(friendId)
        if (!theirs.length) theirs = await devicesOf(friendId, true)
        if (!theirs.length) return null
        const ours = await devicesOf(uid)
        const targets = new Map<string, DeviceTarget>()
        for (const d of [...theirs, ...ours, { device_id: mine.id, public_key: devicePublic }]) targets.set(d.device_id, d)
        const sealed = await encryptMessage(text, mine.id, mine.keys.privateKey, [...targets.values()])
        // Every one of their keys was unusable: nothing they could open.
        if (!theirs.some(d => sealed.keys[d.device_id])) return null
        return { sealed, from: mine.id }
    }

    function receiveSealed(m: IncomingMessage): void {
        const s = session
        inbox = inbox.then(async () => {
            if (m.kind !== 'text') {
                if (s === session) receive(m)
                return
            }
            const words = await unseal({ body: m.body, iv: m.iv ?? null, keys: m.keys ?? null, from_device: m.from_device ?? null }, m.sender_id)
            if (s === session) receive({ ...m, body: words ?? '', locked: words === null })
        }).catch(() => {})
    }

    function receive(m: IncomingMessage): void {
        const inChat = isOpen.value && activeId.value === m.sender_id
        const seeing = inChat && (typeof document === 'undefined' || document.visibilityState === 'visible')
        chats.value = mergeIncoming(chats.value, m, seeing)
        if (inChat) {
            setTyping(false)
            // They wrote from a device, so they have a key.
            friendReachable.value = true
            if (!messages.value.some(x => x.id && x.id === m.id)) {
                messages.value = [...messages.value, {
                    id: m.id ?? null, client_id: m.client_id ?? crypto.randomUUID(), from_me: false, kind: m.kind,
                    body: m.body, room_code: m.room_code, created_at: m.created_at, read_at: null, state: 'sent', locked: m.locked,
                }]
            }
            if (seeing) {
                soundEffects.playChatReceive()
                scheduleRead()
            } else {
                // Read when the tab comes back: see the visibility listener below.
                unreadTotal.value++
            }
            return
        }
        unreadTotal.value++
        if (listeners.size) {
            for (const fn of listeners) fn(m)
            soundEffects.playChatReceive()
        } else {
            const from = missed.value.from.some(f => f.uid === m.sender_id)
                ? missed.value.from
                : [...missed.value.from, { uid: m.sender_id, name: m.username }]
            missed.value = { count: missed.value.count + 1, from }
        }
    }

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && isOpen.value && activeId.value) scheduleRead(0)
        })
    }

    function takeMissed(): { count: number; from: { uid: string; name: string }[] } {
        const out = missed.value
        missed.value = { count: 0, from: [] }
        return out
    }

    // --- The list --------------------------------------------------------------

    async function loadChats(): Promise<void> {
        const s = session
        const { data, error } = await supabase.rpc('my_chats')
        const uid = me.value
        if (error || s !== session || !uid) return
        const rows = await Promise.all(((data ?? []) as ChatRow[]).map(async r => {
            if (r.last_kind !== 'text') return r
            const words = await unseal({ body: r.last_body, iv: r.last_iv ?? null, keys: r.last_keys ?? null, from_device: r.last_from_device ?? null }, r.last_from_me ? uid : r.friend_id)
            return { ...r, last_body: words ?? '', last_locked: words === null }
        }))
        if (s !== session) return
        // Messages that arrived or were sent while this loaded are newer than the snapshot.
        const live = new Map(chats.value.map(r => [r.friend_id, r]))
        const merged = rows.map(r => {
            const l = live.get(r.friend_id)
            const row = l && l.last_at > r.last_at ? { ...l, unread: Math.max(l.unread, r.unread) } : r
            return isOpen.value && activeId.value === r.friend_id ? { ...row, unread: 0 } : row
        })
        const extra = chats.value.filter(r => !rows.some(x => x.friend_id === r.friend_id))
        chats.value = [...extra, ...merged].sort((a, b) => b.last_at.localeCompare(a.last_at))
        chatsLoaded.value = true
        unreadTotal.value = chats.value.reduce((n, r) => n + r.unread, 0)
    }

    function open(friendId?: string): void {
        isOpen.value = true
        if (!chatsLoaded.value) void loadChats()
        if (friendId) void openChat(friendId)
    }

    function close(): void {
        leaveChat()
        isOpen.value = false
    }

    // --- One conversation ------------------------------------------------------

    async function openChat(friendId: string): Promise<void> {
        const uid = me.value
        if (!uid) return
        leaveChat()
        const seq = openSeq
        const stale = () => seq !== openSeq
        activeId.value = friendId
        openedAs = findActive(friendId)
        messages.value = []
        historyLoaded.value = false
        friendHere.value = false
        friendOnline.value = null
        friendReachable.value = null

        await loadHistory(uid, friendId, stale)
        if (stale()) return
        historyLoaded.value = true
        scheduleRead(0)
        void checkReachable(friendId, stale, true)

        pairChannel = supabase
            .channel(dmTopic(uid, friendId), { config: { private: true, presence: { key: uid } } })
            .on('broadcast', { event: 'typing' }, ({ payload }) => {
                if ((payload as { from?: string }).from === friendId) setTyping(true)
            })
            .on('presence', { event: 'sync' }, () => {
                friendHere.value = !!pairChannel && friendId in pairChannel.presenceState()
            })
        pairChannel.subscribe((status: string) => {
            if (status === 'SUBSCRIBED') void pairChannel?.track({ at: Date.now() })
        })

        friendOnlineChannel = supabase
            .channel(`online:${friendId}`, { config: { private: true } })
            .on('presence', { event: 'sync' }, () => {
                friendOnline.value = !!friendOnlineChannel && Object.keys(friendOnlineChannel.presenceState()).length > 0
            })
        friendOnlineChannel.subscribe()
    }

    /** Reads the chat from the server and merges it with what is on screen. */
    async function loadHistory(uid: string, friendId: string, stale: () => boolean): Promise<void> {
        const { data, error } = await supabase.rpc('chat_history', { p_friend: friendId, p_limit: 200 })
        if (stale() || error) return
        const rows = ((data ?? []) as (Omit<ChatMessage, 'state'> & SealedParts)[]).reverse()
        const opened = await Promise.all(rows.map(async ({ iv, keys, from_device, ...r }) => {
            if (r.kind !== 'text') return { ...r, state: 'sent' as const }
            const words = await unseal({ body: r.body, iv, keys, from_device }, r.from_me ? uid : friendId)
            return { ...r, body: words ?? '', locked: words === null, state: 'sent' as const }
        }))
        if (stale()) return
        // Keep what arrived, or is still being sent, while the history loaded.
        const known = (x: ChatMessage) => opened.some(o => (o.id && o.id === x.id) || o.client_id === x.client_id)
        messages.value = [...opened, ...messages.value.filter(x => !known(x))]
    }

    async function reloadHistory(): Promise<void> {
        const uid = me.value
        const friendId = activeId.value
        if (!uid || !friendId) return
        const seq = openSeq
        await loadHistory(uid, friendId, () => seq !== openSeq)
        if (seq === openSeq && friendReachable.value !== true) void checkReachable(friendId, () => seq !== openSeq, true)
        if (seq === openSeq && (typeof document === 'undefined' || document.visibilityState === 'visible')) scheduleRead(0)
    }

    function leaveChat(): void {
        openSeq++
        if (readTimer) { clearTimeout(readTimer); readTimer = null }
        for (const ch of [pairChannel, friendOnlineChannel]) if (ch) void supabase.removeChannel(ch)
        pairChannel = null
        friendOnlineChannel = null
        activeId.value = null
        messages.value = []
        setTyping(false)
        friendHere.value = false
        friendOnline.value = null
        friendReachable.value = null
    }

    async function checkReachable(friendId: string, stale: () => boolean, fresh = false): Promise<void> {
        const list = await devicesOf(friendId, fresh)
        if (stale()) return
        if (list.length) friendReachable.value = true
        // Only a real answer of "no devices" shows the ping; a failed lookup is not one.
        else if (devices.has(friendId)) friendReachable.value = false
    }

    // A friend coming online may have just made their key: look again.
    watch(friendOnline, (on) => {
        const id = activeId.value
        if (!on || !id || friendReachable.value !== false) return
        const seq = openSeq
        void checkReachable(id, () => seq !== openSeq, true)
    })

    function scheduleRead(delay = 400): void {
        if (readTimer) clearTimeout(readTimer)
        readTimer = setTimeout(() => { readTimer = null; void markRead() }, delay)
    }

    async function markRead(): Promise<void> {
        const id = activeId.value
        if (!id) return
        const row = chats.value.find(r => r.friend_id === id)
        if (row?.unread) {
            unreadTotal.value = Math.max(0, unreadTotal.value - row.unread)
            chats.value = chats.value.map(r => (r.friend_id === id ? { ...r, unread: 0 } : r))
        }
        const s = session
        const had = row?.unread ?? 0
        const { data } = await supabase.rpc('mark_chat_read', { p_friend: id })
        // The server marked more than the list knew about (the list had not loaded,
        // messages came in while offline, or the list already recounted). Only the
        // server knows the right total now, so ask it.
        if (s === session && typeof data === 'number' && data > had) void refreshUnread()
    }

    type Target = NonNullable<typeof active.value>

    async function deliver(clientId: string, what: { text: string } | { room: string }, friend: Target): Promise<void> {
        const friendId = friend.friend_id
        const s = session
        let payload: Record<string, unknown>
        if ('room' in what) {
            payload = { p_room_code: what.room }
        } else {
            const out = await seal(friendId, what.text).catch(() => null)
            if (s !== session) return
            if (!out) {
                // A failed lookup is not "no devices": that one can just be tried again.
                const none = devices.get(friendId)?.list.length === 0
                messages.value = messages.value.map(m => (m.client_id === clientId ? { ...m, state: 'failed' as const, error: none ? 'no_device' : 'failed' } : m))
                if (none && activeId.value === friendId) friendReachable.value = false
                return
            }
            if (activeId.value === friendId) friendReachable.value = true
            payload = { p_body: out.sealed.body, p_iv: out.sealed.iv, p_keys: out.sealed.keys, p_from_device: out.from }
        }
        const timeout = new Promise<{ status: 'timeout' }>(resolve => setTimeout(() => resolve({ status: 'timeout' }), SEND_TIMEOUT_MS))
        const call = supabase.rpc('send_chat_message', { p_to: friendId, p_client_id: clientId, ...payload })
            .then(({ data, error }) => (error ? { status: 'failed' } : (data as { status: string; message?: Partial<ChatMessage> })))
        const res = await Promise.race([call, timeout])
        // Signed out meanwhile: nothing here belongs to the next account.
        if (s !== session) return
        if (res.status === 'sent' && 'message' in res && res.message) {
            // The list shows a message once it is really sent, never one that failed.
            const sent = messages.value.find(m => m.client_id === clientId)
            chats.value = mergeOutgoing(chats.value, friend, {
                ...(sent ?? { id: null, client_id: clientId, from_me: true, read_at: null, state: 'sent' as const }),
                kind: 'room' in what ? 'invite' : 'text',
                body: 'room' in what ? '' : what.text,
                room_code: 'room' in what ? what.room : null,
                created_at: res.message.created_at ?? new Date().toISOString(),
            })
        }
        if (res.status === 'not_friends') void social.refresh()
        messages.value = messages.value.map(m => {
            if (m.client_id !== clientId) return m
            if (res.status === 'sent' && 'message' in res && res.message) {
                return { ...m, id: res.message.id ?? m.id, created_at: res.message.created_at ?? m.created_at, state: 'sent' as const, error: undefined }
            }
            return { ...m, state: 'failed' as const, error: res.status }
        })
    }

    function send(text: string): void {
        const body = text.trim()
        const friend = active.value
        if (!body || !friend || !friend.is_friend) return
        const m: ChatMessage = {
            id: null, client_id: crypto.randomUUID(), from_me: true, kind: 'text', body, room_code: null,
            created_at: new Date().toISOString(), read_at: null, state: 'sending',
        }
        messages.value = [...messages.value, m]
        soundEffects.playChatSend()
        if (typeof navigator.vibrate === 'function') navigator.vibrate(8)
        lastTypingSent = 0
        void deliver(m.client_id, { text: body }, friend)
    }

    /** Takes the friend, not the open chat: opening the room closes the chat first. */
    function sendInvite(roomCode: string, friend: Target): void {
        if (!friend.is_friend) return
        const m: ChatMessage = {
            id: null, client_id: crypto.randomUUID(), from_me: true, kind: 'invite', body: '', room_code: roomCode,
            created_at: new Date().toISOString(), read_at: null, state: 'sending',
        }
        if (activeId.value === friend.friend_id) messages.value = [...messages.value, m]
        void deliver(m.client_id, { room: roomCode }, friend)
    }

    /** Same client id as the first try, so a send that did land is never stored twice. */
    function retry(clientId: string): void {
        const m = messages.value.find(x => x.client_id === clientId)
        // No longer friends: trying again cannot work.
        const friend = active.value
        if (!m || !friend || m.state !== 'failed' || m.error === 'not_friends') return
        messages.value = messages.value.map(x => (x.client_id === clientId ? { ...x, state: 'sending' as const, error: undefined } : x))
        void deliver(clientId, m.kind === 'invite' ? { room: m.room_code ?? '' } : { text: m.body }, friend)
    }

    function typing(): void {
        const uid = me.value
        if (!pairChannel || !uid || Date.now() - lastTypingSent < TYPING_EVERY_MS) return
        lastTypingSent = Date.now()
        void pairChannel.send({ type: 'broadcast', event: 'typing', payload: { from: uid } })
    }

    return {
        available, unreadTotal, chats, chatsLoaded, isOpen, activeId, messages, historyLoaded,
        friendHere, friendOnline, friendReachable, theyAreTyping, active, hasFriends,
        onChatMessage, takeMissed, loadChats, open, close, openChat, leaveChat, send, sendInvite, retry, typing, markRead,
    }
})
