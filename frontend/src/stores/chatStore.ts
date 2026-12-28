/**
 * Chat (supabase/friend-chat.sql).
 *
 * Anyone can write to anyone. Someone who does not follow you lands in your
 * Requests until you accept them; `active.can` says which side of that rule the
 * open chat is on.
 *
 * Real time with no polling. Every signed-in player publishes a device key, so
 * they can be written to. Those who can be written to live - they follow
 * someone, or have a chat - also hold one receive-only channel, chat:<their
 * id>, where the server pushes new messages and read receipts, and announce
 * themselves on online:<their id>. A new request arrives as a notification
 * instead. Opening a chat adds two more for as long as it stays open: the pair
 * channel (typing, and whether they have this chat open) and their online
 * channel.
 *
 * Reads happen once: the unread count at load, the chat list when it opens,
 * a conversation when it opens. After that every change arrives live.
 */

import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import { useAuthStore } from './authStore'
import { useNotificationStore } from './notificationStore'
import { useSocialStore } from './socialStore'
import { soundEffects } from '../composables/useSoundEffects'
import { decryptMessage, encryptMessage, exportPublicKey, resealMessage, resealedBy, type DeviceTarget, type SealedMessage } from '../utils/chatCrypto'
import { loadDevice, type DeviceIdentity } from '../utils/deviceKeys'
import {
    dmTopic, mergeIncoming, mergeOutgoing, withReadReceipt,
    type CanWrite, type ChatMessage, type ChatRow, type IncomingMessage, type SealedParts,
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

/** A device key is published again at most this often. */
const KEY_FRESH_MS = 24 * 3600_000
const keyStamp = (uid: string) => `om:chat-key:${uid}`
/** Messages are sealed again for this player's other devices at most this often. */
const RESEAL_MS = 3600_000
const resealStamp = (uid: string) => `om:chat-reseal:${uid}`
/** Set once this player has any chat: they hold the live channel from load. */
const usedFlag = (uid: string) => `om:chat-used:${uid}`
function stored(key: string): string | null {
    try { return localStorage.getItem(key) } catch { return null }
}
function store(key: string, value: string): void {
    try { localStorage.setItem(key, value) } catch { /* private mode: asked again next visit */ }
}

/** Enough of someone to open a chat with them before any message exists. */
export interface ChatPerson {
    user_id: string
    username: string
    share_code: string | null
    last_seen_at?: string | null
}

type Listener = (m: IncomingMessage) => void

export const useChatStore = defineStore('chat', () => {
    const authStore = useAuthStore()
    const social = useSocialStore()
    const notifications = useNotificationStore()

    /** False until this device's key is published: an unrun SQL file hides every chat surface. */
    const available = ref(false)
    const unreadTotal = ref(0)
    const chats = ref<ChatRow[]>([])
    const chatsLoaded = ref(false)

    /** The chat screen (phone) or drawer (desktop) is showing. */
    const isOpen = ref(false)
    const activeId = ref<string | null>(null)
    /** The panel is on the Requests list. */
    const showRequests = ref(false)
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
    /** Who the chat was opened with, kept for a header after they leave every list. */
    let openedAs: NonNullable<ReturnType<typeof findActive>> | null = null

    const me = computed(() => authStore.user?.id ?? null)
    /** Someone opened from a profile, with no chat and no follow between you yet. */
    const person = ref<ChatPerson | null>(null)
    /** Asked for before this device's key was ready. */
    let wanted: ChatPerson | null = null
    /** What the server said about writing to someone, until the list is read again. */
    const told = ref<Map<string, CanWrite>>(new Map())
    const tell = (id: string, can: CanWrite) => { told.value = new Map(told.value).set(id, can) }

    /** Following them answers their request. */
    const isRequest = (r: ChatRow) => r.is_request && !social.relation(r.friend_id).iFollow
    const requests = computed(() => chats.value.filter(isRequest))
    const inboxChats = computed(() => chats.value.filter(r => !isRequest(r)))
    /** Requests the player has not been shown yet, for the red counts. */
    const newRequests = computed(() => notifications.unread
        .filter(n => n.kind === 'message' && !social.relation(n.actor_id).iFollow).length)

    function canWrite(id: string): CanWrite {
        const rel = social.relation(id)
        if (rel.blocked) return 'blocked'
        if (rel.followsMe) return 'open'
        return told.value.get(id) ?? chats.value.find(r => r.friend_id === id)?.can_write ?? 'request'
    }

    function findActive(id: string) {
        const row = chats.value.find(r => r.friend_id === id)
        const known = social.rows.find(f => f.user_id === id) ?? (person.value?.user_id === id ? person.value : undefined)
        if (!row && !known) return null
        return {
            friend_id: id,
            username: known?.username ?? row!.username,
            share_code: known?.share_code ?? row?.share_code ?? null,
            skin: row?.skin ?? null,
            last_seen_at: known?.last_seen_at ?? row?.last_seen_at ?? null,
            can: canWrite(id),
            is_request: !!row && isRequest(row),
            mutual: social.relation(id).iFollow && social.relation(id).followsMe,
        }
    }
    const active = computed(() => {
        const id = activeId.value
        if (!id) return null
        const found = findActive(id)
        if (found) return found
        // Gone from every list meanwhile: keep the header.
        return openedAs?.friend_id === id ? { ...openedAs, can: canWrite(id), is_request: false, mutual: false } : null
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

    // --- This device, and the channels it holds --------------------------------

    /** Publishes this device's key, so anyone can write to this player. */
    async function prepare(uid: string): Promise<void> {
        const s = session
        const mine = await loadDevice(uid)
        if (!mine || s !== session) return
        const pub = await exportPublicKey(mine.keys.publicKey)
        const stamp = stored(keyStamp(uid))?.split('|') ?? []
        if (stamp[0] !== mine.id || Date.now() - Number(stamp[1]) > KEY_FRESH_MS) {
            const { data, error } = await supabase.rpc('publish_chat_device', { p_device: mine.id, p_public_key: pub })
            const answer = data as { status?: string; has_chats?: boolean } | null
            if (error || answer?.status !== 'ok' || s !== session) return
            store(keyStamp(uid), `${mine.id}|${Date.now()}`)
            // A new phone does not know yet, and someone who follows nobody would
            // never go live.
            if (answer.has_chats) chatted()
        }
        if (s !== session) return
        device = mine
        devicePublic = pub
        available.value = true
        if (wanted) { const who = wanted; wanted = null; open(who.user_id, who) }
        if (hasChats.value) void resealForMyDevices(uid)
    }

    /** True once this player has a chat, kept on the device across visits. */
    const hasChats = ref(false)
    function chatted(): void {
        if (hasChats.value || !me.value) return
        hasChats.value = true
        store(usedFlag(me.value), '1')
    }
    /** A message can land in their chats without a request first. */
    const reachableLive = computed(() => available.value && (social.following.length > 0 || hasChats.value || isOpen.value))

    async function connect(uid: string): Promise<void> {
        const s = session
        const { data, error } = await supabase.rpc('chat_unread_total')
        if (error || s !== session || ownChannel) return
        unreadTotal.value = typeof data === 'number' ? data : 0

        ownChannel = supabase
            .channel(`chat:${uid}`, { config: { private: true } })
            .on('broadcast', { event: 'message' }, ({ payload }) => receiveSealed(payload as IncomingMessage))
            .on('broadcast', { event: 'read' }, ({ payload }) => {
                const p = payload as { reader: string; read_at: string }
                // Only someone who accepted you sends one.
                tell(p.reader, 'open')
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
        chatsSeq++
        loading = null
        leaveChat()
        device = null
        devicePublic = ''
        devices.clear()
        deviceLoads.clear()
        missed.value = { count: 0, from: [] }
        told.value = new Map()
        person.value = null
        wanted = null
        hasChats.value = false
        showRequests.value = false
        for (const ch of [ownChannel, onlineChannel]) if (ch) void supabase.removeChannel(ch)
        ownChannel = null
        onlineChannel = null
        available.value = false
        unreadTotal.value = 0
        chats.value = []
        chatsLoaded.value = false
        isOpen.value = false
    }

    watch(me, (uid, prev) => {
        if (prev) stop()
        if (!uid) return
        hasChats.value = stored(usedFlag(uid)) === '1'
        void prepare(uid)
    }, { immediate: true })
    watch(reachableLive, (on) => { if (on && me.value && !ownChannel) void connect(me.value) }, { immediate: true })
    // Their unread messages leave the count, wherever the block was pressed.
    watch(() => social.blocked.length, () => {
        if (!ownChannel) return
        void refreshUnread()
        if (chatsLoaded.value) void loadChats()
    })
    // A request is told by its notification, not pushed as a message.
    watch(() => notifications.items.find(n => n.kind === 'message')?.id, (id) => { if (id && chatsLoaded.value) void loadChats() })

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

    /** A player's device key, read again once if it is not known yet. */
    async function deviceKey(userId: string, deviceId: string): Promise<string | undefined> {
        if (deviceId === device?.id && userId === me.value) return devicePublic
        return (await devicesOf(userId)).find(d => d.device_id === deviceId)?.public_key
            ?? (await devicesOf(userId, true)).find(d => d.device_id === deviceId)?.public_key
    }

    /** The device that wrapped this device's copy: the sender's, or my other device that sealed it again. */
    async function wrapperOf(m: SealedParts, senderId: string): Promise<DeviceTarget | null> {
        if (!device || !m.keys || !m.from_device || !me.value) return null
        const via = resealedBy({ keys: m.keys }, device.id)
        const owner = via ? me.value : senderId
        const deviceId = via ?? m.from_device
        const key = await deviceKey(owner, deviceId)
        return key ? { device_id: deviceId, public_key: key } : null
    }

    /** The words of a sealed message, or null when this device cannot open it. */
    async function unseal(m: SealedParts, senderId: string): Promise<string | null> {
        if (!device || !m.iv || !m.keys || !m.from_device || !m.keys[device.id]) return null
        const mine = device
        const wrapper = await wrapperOf(m, senderId)
        if (!wrapper) return null
        return decryptMessage({ body: m.body, iv: m.iv, keys: m.keys } as SealedMessage, mine.id, mine.keys.privateKey, wrapper, { senderId, fromDevice: m.from_device })
    }

    /**
     * A browser can delete this player's key on another device (Chrome clears
     * site storage when the disk fills up), and that device then makes a new
     * key nobody sealed for. This device seals every message it can open again
     * for the player's devices that miss a copy. Skipped when the SQL is not run.
     */
    async function resealForMyDevices(uid: string): Promise<void> {
        const s = session
        const mine = device
        if (!mine || Date.now() - Number(stored(resealStamp(uid)) ?? 0) < RESEAL_MS) return
        store(resealStamp(uid), String(Date.now()))
        const { data, error } = await supabase.rpc('chat_messages_to_reseal')
        if (error || s !== session || !Array.isArray(data) || !data.length) return
        const others = (await devicesOf(uid, true)).filter(d => d.device_id !== mine.id)
        if (s !== session || !others.length) return
        const items: { id: string; keys: Record<string, string> }[] = []
        for (const r of data as (SealedParts & { id: string; sender_id: string })[]) {
            if (s !== session) return
            if (!r.iv || !r.keys?.[mine.id] || !r.from_device) continue
            const missing = others.filter(d => !r.keys![d.device_id])
            if (!missing.length) continue
            const wrapper = await wrapperOf(r, r.sender_id)
            if (!wrapper) continue
            const keys = await resealMessage({ body: r.body, iv: r.iv, keys: r.keys }, mine.id, mine.keys.privateKey, wrapper, { senderId: r.sender_id, fromDevice: r.from_device }, missing)
            if (Object.keys(keys).length) items.push({ id: r.id, keys })
        }
        if (items.length && s === session) await supabase.rpc('add_chat_message_keys', { p_items: items })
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
        tell(m.sender_id, 'open')
        chatted()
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

    /** Bumped when an answer here makes a list on its way out of date. */
    let chatsSeq = 0
    let loading: Promise<void> | null = null

    function loadChats(): Promise<void> {
        const run = readChats().finally(() => { if (loading === run) loading = null })
        loading = run
        return run
    }

    async function readChats(): Promise<void> {
        const s = session
        const seq = ++chatsSeq
        const { data, error } = await supabase.rpc('my_conversations')
        const uid = me.value
        if (error || s !== session || !uid) return
        const rows = await Promise.all(((data ?? []) as ChatRow[]).map(async r => {
            if (r.last_kind !== 'text') return r
            const words = await unseal({ body: r.last_body, iv: r.last_iv ?? null, keys: r.last_keys ?? null, from_device: r.last_from_device ?? null }, r.last_from_me ? uid : r.friend_id)
            return { ...r, last_body: words ?? '', last_locked: words === null }
        }))
        if (s !== session || seq !== chatsSeq) return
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
        // The list is newer than anything said about one person before it.
        told.value = new Map()
        if (chats.value.length) chatted()
        unreadTotal.value = inboxChats.value.reduce((n, r) => n + r.unread, 0)
    }

    function open(friendId?: string, who?: ChatPerson): void {
        if (who) person.value = who
        if (!available.value) { wanted = who ?? null; return }
        isOpen.value = true
        if (!chatsLoaded.value) void loadChats()
        if (friendId) void openChat(friendId)
    }

    function close(): void {
        leaveChat()
        isOpen.value = false
        showRequests.value = false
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

        // The list says whether this is a request, which decides what the chat offers.
        await Promise.all([loadHistory(uid, friendId, stale), chatsLoaded.value ? null : loading ?? loadChats()])
        if (stale()) return
        historyLoaded.value = true
        scheduleRead(0)
        void checkReachable(friendId, stale, true)

        joinPair(uid, friendId)

        friendOnlineChannel = supabase
            .channel(`online:${friendId}`, { config: { private: true } })
            .on('presence', { event: 'sync' }, () => {
                friendOnline.value = !!friendOnlineChannel && Object.keys(friendOnlineChannel.presenceState()).length > 0
            })
        friendOnlineChannel.subscribe()
    }

    /** Typing, and whether they are in this chat. Only where both write freely:
     *  someone in Requests is not told anything until they are accepted. */
    function joinPair(uid: string, friendId: string): void {
        if (pairChannel || active.value?.can !== 'open' || active.value.is_request) return
        pairChannel = supabase
            .channel(dmTopic(uid, friendId), { config: { private: true, presence: { key: uid } } })
            .on('broadcast', { event: 'typing' }, ({ payload }) => {
                if ((payload as { from?: string }).from === friendId) setTyping(true)
            })
            .on('presence', { event: 'sync' }, () => {
                friendHere.value = !!pairChannel && friendId in pairChannel.presenceState()
            })
        const ch = pairChannel
        ch.subscribe((status: string) => {
            if (status === 'SUBSCRIBED') void ch.track({ at: Date.now() })
            // Refused until both have written: the next send tries again.
            else if (status === 'CHANNEL_ERROR' && pairChannel === ch) {
                pairChannel = null
                void supabase.removeChannel(ch)
            }
        })
    }
    watch(() => [active.value?.can, active.value?.is_request], () => {
        if (me.value && activeId.value && historyLoaded.value) joinPair(me.value, activeId.value)
    })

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
        // Looking at a request is not answering it.
        if (!id || active.value?.is_request) return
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
            .then(({ data, error }) => (error ? { status: 'failed' } : (data as { status: string; request?: boolean; message?: Partial<ChatMessage> })))
        const res = await Promise.race([call, timeout])
        // Signed out meanwhile: nothing here belongs to the next account.
        if (s !== session) return
        if (res.status === 'sent' && 'message' in res && res.message) {
            // The list shows a message once it is really sent, never one that failed.
            const sent = messages.value.find(m => m.client_id === clientId)
            const can = 'request' in res && res.request ? 'waiting' as const : 'open' as const
            tell(friendId, can)
            chatted()
            if (me.value && activeId.value === friendId) joinPair(me.value, friendId)
            chats.value = mergeOutgoing(chats.value, friend, can, {
                ...(sent ?? { id: null, client_id: clientId, from_me: true, read_at: null, state: 'sent' as const }),
                kind: 'room' in what ? 'invite' : 'text',
                body: 'room' in what ? '' : what.text,
                room_code: 'room' in what ? what.room : null,
                created_at: res.message.created_at ?? new Date().toISOString(),
            })
        }
        if (res.status === 'waiting' || res.status === 'blocked') tell(friendId, res.status)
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
        if (!body || !friend || (friend.can !== 'open' && friend.can !== 'request')) return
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
        if (friend.can !== 'open') return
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
        const friend = active.value
        if (!m || !friend || m.state !== 'failed') return
        // Trying again cannot work.
        if (friend.can !== 'open' && friend.can !== 'request') return
        messages.value = messages.value.map(x => (x.client_id === clientId ? { ...x, state: 'sending' as const, error: undefined } : x))
        void deliver(clientId, m.kind === 'invite' ? { room: m.room_code ?? '' } : { text: m.body }, friend)
    }

    // --- Requests ---------------------------------------------------------------

    const theirs = (id: string) => (n: { kind: string; actor_id: string }) => n.kind === 'message' && n.actor_id === id
    /** A list on its way was read before this answer: read it again. */
    function outdated(): void {
        chatsSeq++
        if (loading) void loadChats()
    }

    /** Moves them into your chats. From here they see when you have read. */
    async function acceptRequest(id: string): Promise<boolean> {
        const { data, error } = await supabase.rpc('accept_chat_request', { p_user: id })
        if (error || (data !== 'accepted' && data !== 'not_found')) return false
        tell(id, 'open')
        outdated()
        void notifications.markRead(theirs(id))
        // Never in the total, so reading it takes nothing off.
        chats.value = chats.value.map(r => (r.friend_id === id ? { ...r, is_request: false, can_write: 'open' as const, unread: 0 } : r))
        showRequests.value = false
        if (activeId.value === id) scheduleRead(0)
        return true
    }

    /** Throws their message away. They are not told. */
    async function deleteRequest(id: string): Promise<boolean> {
        const { data, error } = await supabase.rpc('delete_chat_request', { p_user: id })
        if (error || (data !== 'deleted' && data !== 'not_found')) return false
        forget(id)
        return true
    }

    /** Off the list and out of the open chat, after a delete or a block. */
    function forget(id: string): void {
        outdated()
        notifications.drop(theirs(id))
        if (activeId.value === id) leaveChat()
        chats.value = chats.value.filter(r => r.friend_id !== id)
        if (!requests.value.length) showRequests.value = false
    }

    function typing(): void {
        const uid = me.value
        if (!pairChannel || !uid || Date.now() - lastTypingSent < TYPING_EVERY_MS) return
        lastTypingSent = Date.now()
        void pairChannel.send({ type: 'broadcast', event: 'typing', payload: { from: uid } })
    }

    return {
        available, unreadTotal, chats, chatsLoaded, isOpen, activeId, messages, historyLoaded,
        friendHere, friendOnline, friendReachable, theyAreTyping, active, requests, inboxChats, newRequests, showRequests, canWrite,
        onChatMessage, takeMissed, loadChats, open, close, openChat, leaveChat, send, sendInvite, retry, typing, markRead, acceptRequest, deleteRequest, forget,
    }
})
