import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'

const { rpc, channels, unsubscribe } = vi.hoisted(() => ({
    rpc: vi.fn(),
    channels: [] as { name: string, filter: unknown, fire: () => void, status: (s: string) => void }[],
    unsubscribe: vi.fn(),
}))
vi.mock('../../lib/supabase', () => ({
    supabase: {
        rpc,
        auth: { getSession: async () => ({ data: { session: { access_token: 't' } }, error: null }) },
        channel: (name: string) => {
            const ch = {
                name, filter: null as unknown, fire: () => {}, status: (_: string) => {},
                on: (_e: string, cfg: unknown, cb: () => void) => { ch.filter = cfg; ch.fire = cb; return ch },
                subscribe: (cb: (s: string) => void) => { ch.status = cb; return ch },
                unsubscribe,
            }
            channels.push(ch)
            return ch
        },
    },
}))

import { useNotificationStore, type Notification } from '../notificationStore'
import { useAuthStore } from '../authStore'

const note = (id: string, over: Partial<Notification> = {}): Notification => ({
    id, kind: 'follow', actor_id: id, actor_name: id, actor_code: null, data: {}, created_at: '2026-12-16T10:00:00+00:00', is_read: false, ...over,
})
const serve = (list: Notification[]) => rpc.mockImplementation(async (fn: string) => ({ data: fn === 'my_notifications' ? list : null, error: null }))

describe('notifications', () => {
    beforeEach(() => {
        setActivePinia(createPinia())
        rpc.mockReset()
        unsubscribe.mockReset()
        channels.length = 0
        serve([])
    })

    async function signIn(id = 'me') {
        const store = useNotificationStore()
        useAuthStore().user = { id } as never
        await nextTick()
        return store
    }

    it('lands live, for this player only, and tells whoever listens', async () => {
        const store = await signIn()
        const heard = vi.fn()
        store.onArrival(heard)
        const ch = channels[channels.length - 1]!
        expect(ch.filter).toEqual({ event: 'INSERT', schema: 'public', table: 'notifications', filter: 'user_id=eq.me' })

        serve([note('zoya')])
        ch.fire()
        await vi.waitFor(() => expect(store.unread.map(n => n.id)).toEqual(['zoya']))
        expect(heard).toHaveBeenCalledTimes(1)
    })

    it('reads what it missed each time the channel comes back', async () => {
        const store = await signIn()
        expect(store.channelState).toBe('joining')
        serve([note('zoya')])
        channels[channels.length - 1]!.status('SUBSCRIBED')
        await vi.waitFor(() => expect(store.items).toHaveLength(1))
        expect(store.channelState).toBe('live')
    })

    it('marks read what was on screen, and nothing else', async () => {
        const store = await signIn()
        serve([note('a'), note('b', { kind: 'invite' }), note('c', { is_read: true })])
        await store.refresh()
        await store.markRead(n => n.kind === 'follow')
        expect(rpc).toHaveBeenCalledWith('mark_notifications_read', { p_ids: ['a'] })
        expect(store.unread.map(n => n.id)).toEqual(['b'])

        // A list already in flight does not light it again.
        await store.refresh()
        expect(store.unread.map(n => n.id)).toEqual(['b'])
    })

    it('drops what was taken back here, without asking', async () => {
        const store = await signIn()
        serve([note('a'), note('b')])
        await store.refresh()
        rpc.mockClear()
        store.drop(n => n.actor_id === 'a')
        expect(store.items.map(n => n.id)).toEqual(['b'])
        expect(rpc).not.toHaveBeenCalled()
    })

    it('asks nothing of the server when there is nothing to read', async () => {
        const store = await signIn()
        await store.markRead()
        expect(rpc).not.toHaveBeenCalledWith('mark_notifications_read', expect.anything())
    })

    it('never shows one account another account\'s list', async () => {
        const store = await signIn('first')
        let release: (v: unknown) => void = () => {}
        rpc.mockImplementation(() => new Promise(res => { release = res }))
        const slow = store.refresh()
        await vi.waitFor(() => expect(rpc).toHaveBeenCalled())
        await signIn('second')
        release({ data: [note('zoya')], error: null })
        await slow
        expect(store.items).toEqual([])
    })

    it('stays quiet, and stops asking, until the SQL is run', async () => {
        const store = await signIn()
        rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } })
        await store.refresh()
        rpc.mockClear()
        await store.refresh()
        expect(rpc).not.toHaveBeenCalled()
        expect(store.items).toEqual([])
    })
})
