import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick, reactive } from 'vue'

const ME = '11111111-1111-4111-8111-111111111111'
const RIYA = '22222222-2222-4222-8222-222222222222'
const KABIR = '33333333-3333-4333-8333-333333333333'

const { rpc, channels } = vi.hoisted(() => ({ rpc: vi.fn(), channels: new Map<string, { handlers: Record<string, (p: unknown) => void>; rejoin?: () => void }>() }))

// One fake channel per topic; a test fires a broadcast the way Realtime would.
vi.mock('../../lib/supabase', () => ({
    supabase: {
        rpc,
        channel: (topic: string) => {
            const handlers: Record<string, (p: unknown) => void> = {}
            const ch = {
                on: (_type: string, cfg: { event: string }, cb: (p: unknown) => void) => { handlers[cfg.event] = cb; return ch },
                // rejoin fires SUBSCRIBED again, as Realtime does after a dropped connection.
                subscribe: (cb?: (s: string) => void) => { const e = channels.get(topic); if (e) e.rejoin = () => cb?.('SUBSCRIBED'); cb?.('SUBSCRIBED'); return ch },
                track: vi.fn(async () => 'ok'),
                send: vi.fn(async () => 'ok'),
                presenceState: () => ({}),
            }
            channels.set(topic, { handlers })
            return ch
        },
        removeChannel: vi.fn(async () => 'ok'),
    },
}))

const social = reactive({ friends: [] as { user_id: string; username: string; share_code: null; skin: null; last_seen_at: null; created_at: string }[], refresh: vi.fn(async () => {}) })
vi.mock('../authStore', () => ({ useAuthStore: () => ({ user: { id: ME } }) }))
vi.mock('../socialStore', () => ({ useSocialStore: () => social }))
vi.mock('../../composables/useSoundEffects', () => ({ soundEffects: { playChatSend: vi.fn(), playChatReceive: vi.fn() } }))

// Real keys from the same Web Crypto the browser uses, so messages are sealed and opened for real.
const keyring = vi.hoisted(() => ({} as Record<string, { id: string; keys: CryptoKeyPair; pub: string }>))
vi.mock('../../utils/deviceKeys', () => ({ loadDevice: async () => ({ id: keyring.me!.id, keys: keyring.me!.keys }) }))

import { useChatStore } from '../chatStore'
import { encryptMessage, exportPublicKey, newDeviceKeys } from '../../utils/chatCrypto'

async function makeDevice(id: string) {
    const keys = await newDeviceKeys()
    return { id, keys, pub: await exportPublicKey(keys.publicKey) }
}

const flush = () => new Promise(r => setTimeout(r, 30))
const last = <T>(list: T[]): T | undefined => list[list.length - 1]
/** A message from a friend, sealed by their device for mine (or, with toDevice, for another device). */
async function incoming(from: string, name: string, body: string, toDevice?: string) {
    const sender = from === RIYA ? keyring.riya! : keyring.kabir!
    const sealed = await encryptMessage(body, sender.id, sender.keys.privateKey, [{ device_id: toDevice ?? keyring.me!.id, public_key: keyring.me!.pub }])
    return {
        payload: {
            id: crypto.randomUUID(), client_id: crypto.randomUUID(), sender_id: from, username: name, share_code: null, skin: null, last_seen_at: null,
            kind: 'text', body: sealed.body, iv: sealed.iv, keys: sealed.keys, from_device: sender.id, room_code: null, created_at: new Date().toISOString(),
        },
    }
}

/** What the fake server answers to send_chat_message; a test swaps it. */
let sendAnswer: () => Promise<unknown> = async () => ({ data: { status: 'sent', message: { id: crypto.randomUUID() } }, error: null })

async function ready() {
    rpc.mockImplementation(async (name: string, args?: { p_user?: string }) => {
        if (name === 'send_chat_message') return sendAnswer()
        if (name === 'chat_unread_total') return { data: 0, error: null }
        if (name === 'register_chat_device') return { data: 'ok', error: null }
        if (name === 'chat_device_keys') {
            const d = args?.p_user === RIYA ? keyring.riya : args?.p_user === KABIR ? keyring.kabir : keyring.me
            return { data: d ? [{ device_id: d.id, public_key: d.pub }] : [], error: null }
        }
        if (name === 'chat_history' || name === 'my_chats') return { data: [], error: null }
        return { data: 0, error: null }
    })
    social.friends = [{ user_id: RIYA, username: 'Riya', share_code: null, skin: null, last_seen_at: null, created_at: '2026-12-11T10:00:00Z' }]
    const chat = useChatStore()
    await nextTick(); await flush()
    return chat
}

describe('the chat store', () => {
    beforeEach(async () => {
        if (!keyring.me) {
            keyring.me = await makeDevice('dev-me')
            keyring.riya = await makeDevice('dev-riya')
            keyring.kabir = await makeDevice('dev-kabir')
        }
        setActivePinia(createPinia())
        rpc.mockReset()
        channels.clear()
        sendAnswer = async () => ({ data: { status: 'sent', message: { id: crypto.randomUUID() } }, error: null })
        social.friends = []
    })

    // Each store watches the shared friends list; a live one from an earlier
    // test would open its own channels over this test's.
    afterEach(() => useChatStore().$dispose())

    it('opens no live channel for a player with no friends', async () => {
        useChatStore()
        await nextTick(); await flush()
        expect(channels.size).toBe(0)
        expect(rpc).not.toHaveBeenCalled()
    })

    it('shows a message at once as sending, then sent', async () => {
        const chat = await ready()
        await chat.openChat(RIYA)
        let answer: (v: unknown) => void = () => {}
        sendAnswer = () => new Promise(r => { answer = r })
        chat.isOpen = true
        chat.send('rematch?')
        expect(last(chat.messages)).toMatchObject({ body: 'rematch?', from_me: true, state: 'sending' })
        await vi.waitFor(() => expect(rpc.mock.calls.some(c => c[0] === 'send_chat_message')).toBe(true))
        expect(last(chat.messages)?.state).toBe('sending')
        answer({ data: { status: 'sent', message: { id: 'm1', created_at: new Date().toISOString() } }, error: null })
        await vi.waitFor(() => expect(last(chat.messages)).toMatchObject({ id: 'm1', state: 'sent' }))
    })

    it('marks a refused send as not sent, and retries it with the same id', async () => {
        const chat = await ready()
        await chat.openChat(RIYA)
        sendAnswer = async () => ({ data: { status: 'rate_limited' }, error: null })
        chat.send('one more')
        await vi.waitFor(() => expect(last(chat.messages)?.state).toBe('failed'))
        const failed = last(chat.messages)!
        expect(failed).toMatchObject({ state: 'failed', error: 'rate_limited' })

        sendAnswer = async () => ({ data: { status: 'sent', message: { id: 'm2' } }, error: null })
        chat.retry(failed.client_id)
        await vi.waitFor(() => expect(last(chat.messages)?.state).toBe('sent'))
        const sends = rpc.mock.calls.filter(c => c[0] === 'send_chat_message')
        expect(sends).toHaveLength(2)
        expect(sends[0]![1].p_client_id).toBe(sends[1]![1].p_client_id)
        expect(last(chat.messages)).toMatchObject({ id: 'm2', state: 'sent' })
    })

    it('puts a message from the open chat straight in, with no unread and no toast', async () => {
        const chat = await ready()
        chat.isOpen = true
        await chat.openChat(RIYA)
        const toast = vi.fn()
        chat.onChatMessage(toast)
        channels.get(`chat:${ME}`)!.handlers.message!(await incoming(RIYA, 'Riya', 'you there?'))
        await flush()
        expect(last(chat.messages)).toMatchObject({ body: 'you there?', from_me: false })
        expect(chat.unreadTotal).toBe(0)
        expect(toast).not.toHaveBeenCalled()
    })

    it('counts a message from another chat as unread and raises a toast', async () => {
        const chat = await ready()
        const toast = vi.fn()
        chat.onChatMessage(toast)
        channels.get(`chat:${ME}`)!.handlers.message!(await incoming(KABIR, 'Kabir', 'gg'))
        await flush()
        expect(chat.unreadTotal).toBe(1)
        expect(toast).toHaveBeenCalledOnce()
        expect(chat.chats[0]).toMatchObject({ friend_id: KABIR, unread: 1, last_body: 'gg' })
    })

    it('keeps messages that arrive with no toast on screen for one catch-up later', async () => {
        const chat = await ready()
        const ch = channels.get(`chat:${ME}`)!
        ch.handlers.message!(await incoming(KABIR, 'Kabir', 'gg'))
        await flush()
        ch.handlers.message!(await incoming(KABIR, 'Kabir', 'one more?'))
        await flush()
        ch.handlers.message!(await incoming(RIYA, 'Riya', 'hi'))
        await flush()
        expect(chat.takeMissed()).toEqual({ count: 3, from: [{ uid: KABIR, name: 'Kabir' }, { uid: RIYA, name: 'Riya' }] })
        expect(chat.takeMissed().count).toBe(0)
    })

    it('turns your messages to seen when the read receipt arrives', async () => {
        const chat = await ready()
        await chat.openChat(RIYA)
        sendAnswer = async () => ({ data: { status: 'sent', message: { id: 'm3' } }, error: null })
        chat.send('gg')
        await vi.waitFor(() => expect(last(chat.messages)?.state).toBe('sent'))
        channels.get(`chat:${ME}`)!.handlers.read!({ payload: { reader: RIYA, read_at: '2026-12-14T10:00:00Z' } })
        expect(last(chat.messages)?.read_at).toBe('2026-12-14T10:00:00Z')
    })

    it('never sends readable words to the server, and seals for both sides', async () => {
        const chat = await ready()
        await chat.openChat(RIYA)
        sendAnswer = async () => ({ data: { status: 'sent', message: { id: 'm9' } }, error: null })
        chat.send('meet at the public table at 9')
        await vi.waitFor(() => expect(rpc.mock.calls.some(c => c[0] === 'send_chat_message')).toBe(true))
        const call = rpc.mock.calls.find(c => c[0] === 'send_chat_message')![1]
        expect(JSON.stringify(call)).not.toContain('public table')
        expect(Object.keys(call.p_keys).sort()).toEqual(['dev-me', 'dev-riya'])
        expect(call.p_from_device).toBe('dev-me')
        expect(last(chat.messages)?.body).toBe('meet at the public table at 9')
    })

    it('shows a message sealed for another device as locked', async () => {
        const chat = await ready()
        chat.isOpen = true
        await chat.openChat(RIYA)
        channels.get(`chat:${ME}`)!.handlers.message!(await incoming(RIYA, 'Riya', 'from before', 'dev-old-phone'))
        await flush()
        expect(last(chat.messages)).toMatchObject({ locked: true, body: '' })
    })

    it('keeps a message that arrives while the chat history is still loading', async () => {
        const chat = await ready()
        chat.isOpen = true
        let history: (v: unknown) => void = () => {}
        const base = rpc.getMockImplementation()!
        rpc.mockImplementation((name: string, args?: unknown) => (name === 'chat_history' ? new Promise(r => { history = r }) : base(name, args)))
        const opening = chat.openChat(RIYA)
        channels.get(`chat:${ME}`)!.handlers.message!(await incoming(RIYA, 'Riya', 'are you on?'))
        await vi.waitFor(() => expect(last(chat.messages)?.body).toBe('are you on?'))
        history({ data: [], error: null })
        await opening
        expect(chat.messages.map(m => m.body)).toEqual(['are you on?'])
    })

    it('shows messages that arrived while the connection was down once it comes back', async () => {
        const chat = await ready()
        chat.isOpen = true
        await chat.openChat(RIYA)
        const sealed = await encryptMessage('you there?', keyring.riya!.id, keyring.riya!.keys.privateKey, [{ device_id: keyring.me!.id, public_key: keyring.me!.pub }])
        const base = rpc.getMockImplementation()!
        rpc.mockImplementation((name: string, args?: unknown) => (name === 'chat_history'
            ? Promise.resolve({ data: [{ id: 'm1', client_id: 'c1', from_me: false, kind: 'text', body: sealed.body, iv: sealed.iv, keys: sealed.keys, from_device: keyring.riya!.id, room_code: null, created_at: new Date().toISOString(), read_at: null }], error: null })
            : base(name, args)))
        channels.get(`chat:${ME}`)!.rejoin!()
        await vi.waitFor(() => expect(chat.messages.map(m => m.body)).toEqual(['you there?']))
    })

    it('stops offering a retry once you are no longer friends', async () => {
        const chat = await ready()
        await chat.openChat(RIYA)
        sendAnswer = async () => ({ data: { status: 'not_friends' }, error: null })
        chat.send('hello?')
        await vi.waitFor(() => expect(last(chat.messages)?.state).toBe('failed'))
        expect(social.refresh).toHaveBeenCalled()
        const sends = rpc.mock.calls.filter(c => c[0] === 'send_chat_message').length
        chat.retry(last(chat.messages)!.client_id)
        await flush()
        expect(rpc.mock.calls.filter(c => c[0] === 'send_chat_message').length).toBe(sends)
    })

    it('keeps a message that failed out of the chat list', async () => {
        const chat = await ready()
        await chat.openChat(RIYA)
        sendAnswer = async () => ({ data: { status: 'rate_limited' }, error: null })
        chat.send('one too many')
        await vi.waitFor(() => expect(last(chat.messages)?.state).toBe('failed'))
        expect(chat.chats.find(r => r.friend_id === RIYA)).toBeUndefined()
    })

    it('offers a ping instead of the message box to a friend with no device yet', async () => {
        const chat = await ready()
        const base = rpc.getMockImplementation()!
        rpc.mockImplementation((name: string, args?: { p_user?: string }) => (name === 'chat_device_keys' && args?.p_user === RIYA
            ? Promise.resolve({ data: [], error: null })
            : base(name, args)))
        await chat.openChat(RIYA)
        await vi.waitFor(() => expect(chat.friendReachable).toBe(false))
    })

    it('keeps the other chats unread when the list loads before the open chat is marked read', async () => {
        const chat = await ready()
        const unread: Record<string, number> = { [RIYA]: 2, [KABIR]: 2 }
        const row = (id: string, name: string) => ({ friend_id: id, username: name, share_code: null, skin: null, last_seen_at: null, last_kind: 'invite', last_body: '', last_room_code: 'ROOM1', last_from_me: false, last_at: new Date().toISOString(), unread: unread[id] })
        const base = rpc.getMockImplementation()!
        rpc.mockImplementation((name: string, args?: { p_friend?: string }) => {
            if (name === 'my_chats') return Promise.resolve({ data: [row(RIYA, 'Riya'), row(KABIR, 'Kabir')], error: null })
            if (name === 'chat_unread_total') return Promise.resolve({ data: (unread[RIYA] ?? 0) + (unread[KABIR] ?? 0), error: null })
            if (name === 'mark_chat_read') { const n = unread[args!.p_friend!]; unread[args!.p_friend!] = 0; return Promise.resolve({ data: n, error: null }) }
            return base(name, args)
        })
        chat.isOpen = true
        chat.activeId = RIYA
        await chat.loadChats()
        await chat.openChat(RIYA)
        await vi.waitFor(() => expect(unread[RIYA]).toBe(0))
        await flush()
        expect(chat.unreadTotal).toBe(2)
    })

    it('sends the room card even though opening the room closed the chat', async () => {
        const chat = await ready()
        chat.isOpen = true
        await chat.openChat(RIYA)
        const friend = chat.active!
        chat.close()
        chat.sendInvite('ROOM42', friend)
        await vi.waitFor(() => expect(rpc.mock.calls.some(c => c[0] === 'send_chat_message' && c[1]?.p_room_code === 'ROOM42')).toBe(true))
    })

    it('keeps the message box when looking up the friend\'s devices fails', async () => {
        const chat = await ready()
        const base = rpc.getMockImplementation()!
        rpc.mockImplementation((name: string, args?: { p_user?: string }) => (name === 'chat_device_keys' && args?.p_user === RIYA
            ? Promise.resolve({ data: null, error: { message: 'network' } })
            : base(name, args)))
        await chat.openChat(RIYA)
        await flush()
        expect(chat.friendReachable).not.toBe(false)
    })

    it('lets you try again, and keeps the message box, when the device lookup fails during a send', async () => {
        const chat = await ready()
        const base = rpc.getMockImplementation()!
        rpc.mockImplementation((name: string, args?: { p_user?: string }) => (name === 'chat_device_keys' && args?.p_user === RIYA
            ? Promise.resolve({ data: null, error: { message: 'network' } })
            : base(name, args)))
        await chat.openChat(RIYA)
        chat.send('still there?')
        await vi.waitFor(() => expect(last(chat.messages)?.state).toBe('failed'))
        expect(last(chat.messages)?.error).toBe('failed')
        expect(chat.friendReachable).not.toBe(false)
    })
})
