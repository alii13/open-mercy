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

interface Known { user_id: string; username: string; share_code: null; skin: null; last_seen_at: null; i_follow: boolean; follows_me: boolean; blocked: boolean }
const known = (id: string, over: Partial<Known> = {}): Known => ({ user_id: id, username: 'Riya', share_code: null, skin: null, last_seen_at: null, i_follow: true, follows_me: true, blocked: false, ...over })
const social = reactive({
    rows: [] as Known[],
    get blocked() { return this.rows.filter((r: Known) => r.blocked) },
    get following() { return this.rows.filter((r: Known) => r.i_follow) },
    relation(id: string) {
        const r = this.rows.find((x: Known) => x.user_id === id)
        return { iFollow: !!r?.i_follow, followsMe: !!r?.follows_me, blocked: !!r?.blocked }
    },
    refresh: vi.fn(async () => {}),
})
const notifications = reactive({ items: [] as { id: string; kind: string; is_read: boolean; actor_id: string }[], get unread() { return this.items.filter(n => !n.is_read) }, markRead: vi.fn(async () => {}), drop: vi.fn() })
vi.mock('../notificationStore', () => ({ useNotificationStore: () => notifications }))
const disk = new Map<string, string>()
vi.stubGlobal('localStorage', { getItem: (k: string) => disk.get(k) ?? null, setItem: (k: string, v: string) => { disk.set(k, v) }, removeItem: (k: string) => { disk.delete(k) } })
vi.mock('../authStore', () => ({ useAuthStore: () => ({ user: { id: ME } }) }))
vi.mock('../socialStore', () => ({ useSocialStore: () => social }))
vi.mock('../../composables/useSoundEffects', () => ({ soundEffects: { playChatSend: vi.fn(), playChatReceive: vi.fn() } }))

// Real keys from the same Web Crypto the browser uses, so messages are sealed and opened for real.
const keyring = vi.hoisted(() => ({} as Record<string, { id: string; keys: CryptoKeyPair; pub: string }>))
vi.mock('../../utils/deviceKeys', () => ({ loadDevice: async () => ({ id: keyring.me!.id, keys: keyring.me!.keys }) }))

import { useChatStore } from '../chatStore'
import { encryptMessage, exportPublicKey, newDeviceKeys, resealMessage } from '../../utils/chatCrypto'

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
        if (name === 'publish_chat_device') return { data: { status: 'ok', has_chats: false }, error: null }
        if (name === 'chat_device_keys') {
            const d = args?.p_user === RIYA ? keyring.riya : args?.p_user === KABIR ? keyring.kabir : keyring.me
            return { data: d ? [{ device_id: d.id, public_key: d.pub }] : [], error: null }
        }
        if (name === 'chat_history' || name === 'my_conversations') return { data: [], error: null }
        return { data: 0, error: null }
    })
    social.rows = [known(RIYA)]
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
        social.rows = []
        notifications.items = []
        disk.clear()
    })

    // Each store watches the shared friends list; a live one from an earlier
    // test would open its own channels over this test's.
    afterEach(() => useChatStore().$dispose())

    it('publishes a key so anyone can write, but opens no live channel for someone who follows nobody', async () => {
        rpc.mockResolvedValue({ data: { status: 'ok', has_chats: false }, error: null })
        const chat = useChatStore()
        await vi.waitFor(() => expect(chat.available).toBe(true))
        await flush()
        expect(channels.size).toBe(0)
        expect(rpc.mock.calls.map(c => c[0])).toEqual(['publish_chat_device'])

        // Not again today: every visit would otherwise cost a request.
        chat.$dispose()
        setActivePinia(createPinia())
        rpc.mockClear()
        const again = useChatStore()
        await vi.waitFor(() => expect(again.available).toBe(true))
        expect(rpc).not.toHaveBeenCalled()
    })

    it('goes live for someone who has a chat, though they follow nobody', async () => {
        disk.set(`om:chat-used:${ME}`, '1')
        rpc.mockImplementation(async (name: string) => ({ data: name === 'publish_chat_device' ? { status: 'ok', has_chats: false } : 0, error: null }))
        useChatStore()
        await vi.waitFor(() => expect(channels.has(`chat:${ME}`)).toBe(true))
    })

    it('goes live on a new device for someone the server knows has chats', async () => {
        rpc.mockImplementation(async (name: string) => ({ data: name === 'publish_chat_device' ? { status: 'ok', has_chats: true } : 0, error: null }))
        useChatStore()
        await vi.waitFor(() => expect(channels.has(`chat:${ME}`)).toBe(true))
    })

    it('hides every chat surface until the SQL is run', async () => {
        rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } })
        const chat = useChatStore()
        await nextTick(); await flush()
        expect(chat.available).toBe(false)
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

    describe('after a browser loses its key', () => {
        it('seals the messages this device can open again for my new device, once an hour', async () => {
            const newLaptop = await makeDevice('dev-me-laptop-2')
            const mine = await encryptMessage('see you at 9', keyring.riya!.id, keyring.riya!.keys.privateKey, [{ device_id: keyring.me!.id, public_key: keyring.me!.pub }])
            const notMine = await encryptMessage('old phone only', keyring.riya!.id, keyring.riya!.keys.privateKey, [{ device_id: 'dev-old-phone', public_key: keyring.riya!.pub }])
            const row = (id: string, m: typeof mine) => ({ id, sender_id: RIYA, body: m.body, iv: m.iv, keys: m.keys, from_device: keyring.riya!.id })
            disk.set(`om:chat-used:${ME}`, '1')
            rpc.mockImplementation(async (name: string, args?: { p_user?: string }) => {
                if (name === 'publish_chat_device') return { data: { status: 'ok', has_chats: true }, error: null }
                if (name === 'chat_messages_to_reseal') return { data: [row('m-open', mine), row('m-locked', notMine)], error: null }
                if (name === 'chat_device_keys') {
                    const list = args?.p_user === ME ? [keyring.me!, newLaptop] : [keyring.riya!]
                    return { data: list.map(d => ({ device_id: d.id, public_key: d.pub })), error: null }
                }
                return { data: 0, error: null }
            })
            useChatStore()
            await vi.waitFor(() => expect(rpc.mock.calls.some(c => c[0] === 'add_chat_message_keys')).toBe(true))
            const items = rpc.mock.calls.find(c => c[0] === 'add_chat_message_keys')![1].p_items as { id: string; keys: Record<string, string> }[]
            expect(items.map(i => i.id)).toEqual(['m-open'])
            expect(Object.keys(items[0]!.keys)).toEqual([newLaptop.id])
            expect(items[0]!.keys[newLaptop.id]!.split('.')[2]).toBe(keyring.me!.id)

            useChatStore().$dispose()
            setActivePinia(createPinia())
            rpc.mockClear()
            useChatStore()
            await flush()
            expect(rpc.mock.calls.some(c => c[0] === 'chat_messages_to_reseal')).toBe(false)
        })

        it('opens a message that my other device sealed again for this one', async () => {
            const phone = await makeDevice('dev-me-phone')
            const sealed = await encryptMessage('rematch at 9', keyring.riya!.id, keyring.riya!.keys.privateKey, [{ device_id: phone.id, public_key: phone.pub }])
            const extra = await resealMessage(sealed, phone.id, phone.keys.privateKey, { device_id: keyring.riya!.id, public_key: keyring.riya!.pub }, { senderId: RIYA, fromDevice: keyring.riya!.id }, [{ device_id: keyring.me!.id, public_key: keyring.me!.pub }])
            const chat = await ready()
            const base = rpc.getMockImplementation()!
            rpc.mockImplementation((name: string, args?: { p_user?: string }) => {
                if (name === 'chat_device_keys' && args?.p_user === ME) return Promise.resolve({ data: [keyring.me!, phone].map(d => ({ device_id: d.id, public_key: d.pub })), error: null })
                if (name === 'chat_history') return Promise.resolve({ data: [{ id: 'm1', client_id: 'c1', from_me: false, kind: 'text', body: sealed.body, iv: sealed.iv, keys: { ...sealed.keys, ...extra }, from_device: keyring.riya!.id, room_code: null, created_at: new Date().toISOString(), read_at: null }], error: null })
                return base(name, args)
            })
            chat.isOpen = true
            await chat.openChat(RIYA)
            await vi.waitFor(() => expect(chat.messages.map(m => [m.body, m.locked])).toEqual([['rematch at 9', false]]))
        })
    })

    it('stops offering a retry once they have blocked you', async () => {
        const chat = await ready()
        social.rows = [known(RIYA, { follows_me: false })]
        await chat.openChat(RIYA)
        sendAnswer = async () => ({ data: { status: 'blocked' }, error: null })
        chat.send('hello?')
        await vi.waitFor(() => expect(last(chat.messages)?.state).toBe('failed'))
        expect(chat.active?.can).toBe('blocked')
        const sends = rpc.mock.calls.filter(c => c[0] === 'send_chat_message').length
        chat.retry(last(chat.messages)!.client_id)
        chat.send('again')
        await flush()
        expect(rpc.mock.calls.filter(c => c[0] === 'send_chat_message').length).toBe(sends)
    })

    describe('requests', () => {
        const STRANGER = { user_id: KABIR, username: 'Kabir', share_code: 'k1' }
        const row = (over: Record<string, unknown> = {}) => ({
            friend_id: KABIR, username: 'Kabir', share_code: 'k1', skin: null, last_seen_at: null, can_write: 'open', is_request: true,
            last_kind: 'invite', last_body: '', last_from_me: false, last_at: '2026-12-16T10:00:00Z', unread: 1, ...over,
        })
        const answers = (map: Record<string, unknown>) => {
            const base = rpc.getMockImplementation()!
            rpc.mockImplementation((name: string, args?: unknown) => (name in map ? Promise.resolve({ data: map[name], error: null }) : base(name, args)))
        }
        const sends = () => rpc.mock.calls.filter(c => c[0] === 'send_chat_message').length

        it('lets you write one message to someone new, then waits', async () => {
            const chat = await ready()
            chat.open(KABIR, STRANGER)
            expect(chat.active).toMatchObject({ username: 'Kabir', can: 'request' })
            // Nothing tells them you are here before they accept.
            await vi.waitFor(() => expect(chat.historyLoaded).toBe(true))
            expect([...channels.keys()].some(k => k.startsWith('dm:'))).toBe(false)

            sendAnswer = async () => ({ data: { status: 'sent', request: true, message: { id: 'm1' } }, error: null })
            chat.send('gg!')
            await vi.waitFor(() => expect(chat.active?.can).toBe('waiting'))
            chat.send('hello?')
            await flush()
            expect(sends()).toBe(1)
        })

        it('opens up live when they reply, or when their read receipt shows they accepted', async () => {
            for (const event of ['message', 'read']) {
                setActivePinia(createPinia())
                channels.clear()
                const chat = await ready()
                chat.open(KABIR, STRANGER)
                await vi.waitFor(() => expect(chat.historyLoaded).toBe(true))
                sendAnswer = async () => ({ data: { status: 'sent', request: true, message: { id: 'm1' } }, error: null })
                chat.send('gg!')
                await vi.waitFor(() => expect(chat.active?.can).toBe('waiting'))
                channels.get(`chat:${ME}`)!.handlers[event]!(event === 'read'
                    ? { payload: { reader: KABIR, read_at: new Date().toISOString() } }
                    : await incoming(KABIR, 'Kabir', 'one more?'))
                await vi.waitFor(() => expect(chat.active?.can).toBe('open'))
                chat.$dispose()
            }
        })

        it('writes straight to someone who follows you', async () => {
            const chat = await ready()
            social.rows = [known(KABIR, { i_follow: false })]
            await chat.openChat(KABIR)
            expect(chat.active?.can).toBe('open')
            // Its read receipt goes out on a timer: let it, or it lands in the next test.
            await vi.waitFor(() => expect(rpc).toHaveBeenCalledWith('mark_chat_read', { p_friend: KABIR }))
        })

        it('keeps requests out of the chats and the unread count, and does not mark them read', async () => {
            const chat = await ready()
            answers({ my_conversations: [row(), row({ friend_id: RIYA, username: 'Riya', is_request: false, unread: 2 })] })
            await chat.loadChats()
            expect(chat.requests.map(r => r.friend_id)).toEqual([KABIR])
            expect(chat.inboxChats.map(r => r.friend_id)).toEqual([RIYA])
            expect(chat.unreadTotal).toBe(2)
            await chat.openChat(KABIR)
            await flush()
            expect(rpc).not.toHaveBeenCalledWith('mark_chat_read', { p_friend: KABIR })
        })

        it('accepting opens the chat both ways and marks it read', async () => {
            const chat = await ready()
            answers({ my_conversations: [row()], accept_chat_request: 'accepted' })
            await chat.loadChats()
            await chat.openChat(KABIR)
            expect(await chat.acceptRequest(KABIR)).toBe(true)
            expect(chat.active).toMatchObject({ can: 'open', is_request: false })
            expect(chat.requests).toHaveLength(0)
            await vi.waitFor(() => expect(rpc).toHaveBeenCalledWith('mark_chat_read', { p_friend: KABIR }))
            expect([...channels.keys()].some(k => k.startsWith('dm:'))).toBe(true)
        })

        it('answering one clears its red count', async () => {
            const chat = await ready()
            answers({ my_conversations: [row()], accept_chat_request: 'accepted', delete_chat_request: 'deleted' })
            notifications.items = [{ id: 'n1', kind: 'message', is_read: false, actor_id: KABIR }]
            notifications.markRead.mockClear(); notifications.drop.mockClear()
            await chat.loadChats()
            expect(chat.newRequests).toBe(1)
            await chat.acceptRequest(KABIR)
            const which = (notifications.markRead.mock.calls as unknown as [(n: unknown) => boolean][])[0]![0]
            expect(which({ kind: 'message', actor_id: KABIR })).toBe(true)
            expect(which({ kind: 'message', actor_id: RIYA })).toBe(false)
            expect(which({ kind: 'follow', actor_id: KABIR })).toBe(false)
            await chat.deleteRequest(KABIR)
            expect(notifications.drop).toHaveBeenCalled()
        })

        it('accepting one leaves the other chats\' unread count alone', async () => {
            const chat = await ready()
            answers({ my_conversations: [row(), row({ friend_id: RIYA, username: 'Riya', is_request: false, unread: 1 })], accept_chat_request: 'accepted', mark_chat_read: 1, chat_unread_total: 1 })
            await chat.loadChats()
            await chat.openChat(KABIR)
            await chat.acceptRequest(KABIR)
            await vi.waitFor(() => expect(rpc).toHaveBeenCalledWith('mark_chat_read', { p_friend: KABIR }))
            expect(chat.unreadTotal).toBe(1)
        })

        it('asks for the count again when someone is blocked, from any screen', async () => {
            const chat = await ready()
            answers({ chat_unread_total: 2 })
            channels.get(`chat:${ME}`)!.rejoin!()
            await vi.waitFor(() => expect(chat.unreadTotal).toBe(2))
            answers({ chat_unread_total: 0 })
            social.rows = [known(RIYA), known(KABIR, { blocked: true, i_follow: false, follows_me: false })]
            await vi.waitFor(() => expect(chat.unreadTotal).toBe(0))
        })

        it('does not count someone twice once you follow them', async () => {
            const chat = await ready()
            notifications.items = [{ id: 'n1', kind: 'message', is_read: false, actor_id: KABIR }]
            social.rows = [known(KABIR, { follows_me: false })]
            expect(chat.newRequests).toBe(0)
        })

        it('opened from the inbox, waits to know it is a request before showing the box', async () => {
            const chat = await ready()
            let list: (v: unknown) => void = () => {}
            const base = rpc.getMockImplementation()!
            rpc.mockImplementation((name: string, args?: unknown) => (name === 'my_conversations' ? new Promise(r => { list = r }) : base(name, args)))
            chat.open(KABIR, STRANGER)
            await flush()
            expect(chat.historyLoaded).toBe(false)
            list({ data: [row()], error: null })
            await vi.waitFor(() => expect(chat.historyLoaded).toBe(true))
            expect(chat.active?.is_request).toBe(true)
            expect(rpc).not.toHaveBeenCalledWith('mark_chat_read', { p_friend: KABIR })
        })

        it('a list already on its way does not bring back a request you just answered', async () => {
            const chat = await ready()
            answers({ my_conversations: [row()], accept_chat_request: 'accepted' })
            await chat.loadChats()
            const slow: ((v: unknown) => void)[] = []
            const base = rpc.getMockImplementation()!
            rpc.mockImplementation((name: string, args?: unknown) => (name === 'my_conversations' && !slow.length ? new Promise(r => { slow.push(r) }) : base(name, args)))
            const load = chat.loadChats()
            await vi.waitFor(() => expect(slow).toHaveLength(1))
            answers({ my_conversations: [row({ is_request: false })] })
            await chat.acceptRequest(KABIR)
            slow[0]!({ data: [row()], error: null })
            await load
            await flush()
            expect(chat.requests).toHaveLength(0)
            expect(chat.chatsLoaded).toBe(true)
        })

        it('following them answers it too', async () => {
            const chat = await ready()
            answers({ my_conversations: [row()] })
            await chat.loadChats()
            social.rows = [known(KABIR, { follows_me: false })]
            expect(chat.requests).toHaveLength(0)
            expect(chat.inboxChats).toHaveLength(1)
        })

        it('deleting takes it off the list, and keeps it when the server did not answer', async () => {
            const chat = await ready()
            answers({ my_conversations: [row()], delete_chat_request: null })
            await chat.loadChats()
            await chat.openChat(KABIR)
            expect(await chat.deleteRequest(KABIR)).toBe(false)
            expect(chat.requests).toHaveLength(1)
            answers({ delete_chat_request: 'deleted' })
            expect(await chat.deleteRequest(KABIR)).toBe(true)
            expect(chat.chats).toHaveLength(0)
            expect(chat.activeId).toBeNull()
        })

        it('opens the chat asked for before this device was ready', async () => {
            rpc.mockImplementation(async (name: string) => ({ data: name === 'publish_chat_device' ? { status: 'ok', has_chats: false } : name === 'chat_unread_total' ? 0 : [], error: null }))
            const chat = useChatStore()
            chat.open(KABIR, STRANGER)
            expect(chat.isOpen).toBe(false)
            await vi.waitFor(() => expect(chat.activeId).toBe(KABIR))
        })

        it('reads the list again when a new request lands', async () => {
            const chat = await ready()
            await chat.loadChats()
            answers({ my_conversations: [row()] })
            notifications.items = [{ id: 'n1', kind: 'message', is_read: false, actor_id: KABIR }]
            await vi.waitFor(() => expect(chat.requests).toHaveLength(1))
            expect(chat.newRequests).toBe(1)
        })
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
            if (name === 'my_conversations') return Promise.resolve({ data: [row(RIYA, 'Riya'), row(KABIR, 'Kabir')], error: null })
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
