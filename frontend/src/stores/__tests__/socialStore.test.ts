import { describe, expect, it, vi, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'

const { rpc, channels, unsubscribe } = vi.hoisted(() => ({
    rpc: vi.fn(),
    channels: [] as { name: string, filters: unknown[], fire: (i?: number) => void, status?: (s: string) => void }[],
    unsubscribe: vi.fn(),
}))
// The real check imports the client lazily, and vitest hands the second of two
// imports in one tick the unmocked module.
vi.mock('../../utils/liveSession', () => ({ hasLiveSession: async () => true }))
vi.mock('../../lib/supabase', () => ({
    supabase: {
        rpc,
        channel: (name: string) => {
            const handlers: (() => void)[] = []
            const ch = {
                name,
                filters: [] as unknown[],
                // One change matches one filter, so Realtime calls one handler.
                fire: (i = 0) => handlers[i]?.(),
                on: (_e: string, cfg: unknown, cb: () => void) => { ch.filters.push(cfg); handlers.push(cb); return ch },
                // Kept, so a test can report the join the way Realtime does.
                status: undefined as ((s: string) => void) | undefined,
                subscribe: (cb?: (s: string) => void) => { ch.status = cb; return ch },
                unsubscribe,
            }
            channels.push(ch)
            return ch
        },
    },
}))

import { useSocialStore, type FollowRow } from '../socialStore'
import { useNotificationStore, type Notification } from '../notificationStore'
import { useAuthStore } from '../authStore'

const T = (minute: number) => `2026-12-16T10:${String(minute).padStart(2, '0')}:00.123+00:00`
/** Someone who follows you and whom you follow; override to taste. */
const row = (over: Partial<FollowRow> = {}): FollowRow => ({
    user_id: 'u2',
    username: 'RIVAL',
    share_code: 'abc123',
    skin: null,
    last_seen_at: null,
    i_follow: true,
    follows_me: true,
    blocked: false,
    ...over,
})
const followed = (id: string, at: string, is_read = false): Notification => ({
    id: `n-${id}`, kind: 'follow', actor_id: id, actor_name: id, actor_code: null, data: {}, created_at: at, is_read,
})

function listReturns(rows: FollowRow[], answer = 'followed') {
    rpc.mockImplementation(async (fn: string) =>
        fn === 'my_follows' ? { data: rows, error: null }
        : fn === 'my_notifications' ? { data: [], error: null }
        : { data: answer, error: null })
}

const disk = new Map<string, string>()
vi.stubGlobal('localStorage', {
    getItem: (k: string) => disk.get(k) ?? null,
    setItem: (k: string, v: string) => { disk.set(k, v) },
    removeItem: (k: string) => { disk.delete(k) },
})

describe('social store', () => {
    beforeEach(() => {
        setActivePinia(createPinia())
        rpc.mockReset()
        channels.length = 0
        unsubscribe.mockReset()
        disk.clear()
    })

    it('splits one list into following, followers, both ways and blocked', async () => {
        listReturns([
            row({ user_id: 'both' }),
            row({ user_id: 'fan', i_follow: false }),
            row({ user_id: 'idol', follows_me: false }),
            row({ user_id: 'pest', i_follow: false, follows_me: false, blocked: true }),
        ])
        const social = useSocialStore()
        await social.refresh()

        expect(social.following.map(r => r.user_id)).toEqual(['both', 'idol'])
        expect(social.followers.map(r => r.user_id)).toEqual(['both', 'fan'])
        expect(social.mutuals.map(r => r.user_id)).toEqual(['both'])
        expect(social.blocked.map(r => r.user_id)).toEqual(['pest'])
    })

    it('hides every follow surface until the SQL is run', async () => {
        rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } })
        const social = useSocialStore()
        await social.refresh()
        expect(social.unavailable).toBe(true)

        // And stops asking, so a missing function costs one request, not one
        // per screen for the rest of the session.
        rpc.mockClear()
        await social.refresh()
        expect(rpc).not.toHaveBeenCalled()
    })

    it('keeps the list on screen through a dropped request', async () => {
        listReturns([row({ user_id: 'friend' })])
        const social = useSocialStore()
        await social.refresh()

        rpc.mockRejectedValueOnce(new Error('offline'))
        await social.refresh()
        expect(social.following).toHaveLength(1)
        expect(social.unavailable).toBe(false)
    })

    it('reads Following the moment you press it, before the server answers', async () => {
        let release: (v: unknown) => void = () => {}
        rpc.mockImplementation((fn: string) => fn === 'follow_player'
            ? new Promise(res => { release = res })
            : Promise.resolve({ data: [row({ follows_me: false })], error: null }))
        const social = useSocialStore()
        const pressed = social.follow('u2')
        expect(social.relation('u2').iFollow).toBe(true)

        await vi.waitFor(() => expect(rpc).toHaveBeenCalledWith('follow_player', { p_user: 'u2' }))
        release({ data: 'followed', error: null })
        expect(await pressed).toBe('followed')
        expect(social.following.map(r => r.user_id)).toEqual(['u2'])
    })

    it.each(['rate_limited', 'blocked', 'register_first', 'not_found'])('goes back to Follow when the server says %s', async (answer) => {
        listReturns([], answer)
        const social = useSocialStore()
        expect(await social.follow('u2')).toBe(answer)
        expect(social.relation('u2').iFollow).toBe(false)
    })

    it('goes back to Follow when the request never arrives', async () => {
        rpc.mockRejectedValue(new Error('offline'))
        const social = useSocialStore()
        expect(await social.follow('u2')).toBe('failed')
        expect(social.relation('u2').iFollow).toBe(false)
        expect(social.pendingIds.has('u2')).toBe(false)
    })

    it('refuses a second press while one is in flight', async () => {
        let release: (v: unknown) => void = () => {}
        rpc.mockImplementation((fn: string) => fn === 'follow_player'
            ? new Promise(res => { release = res })
            : Promise.resolve({ data: [], error: null }))
        const social = useSocialStore()
        const first = social.follow('u2')
        expect(await social.follow('u2')).toBe('failed')
        expect(await social.unfollow('u2')).toBe('failed')
        await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(1))
        release({ data: 'followed', error: null })
        await first
        expect(social.pendingIds.has('u2')).toBe(false)
    })

    it('unfollows without touching their follow of you', async () => {
        listReturns([row()])
        const social = useSocialStore()
        await social.refresh()

        listReturns([row({ i_follow: false })], 'unfollowed')
        expect(await social.unfollow('u2')).toBe('unfollowed')
        expect(rpc).toHaveBeenCalledWith('unfollow_player', { p_user: 'u2' })
        // remove_friend ends both directions; only the older apps use it.
        expect(rpc).not.toHaveBeenCalledWith('remove_friend', expect.anything())
        expect(social.relation('u2')).toEqual({ iFollow: false, followsMe: true, blocked: false })
        expect(social.mutuals).toHaveLength(0)
    })

    it('keeps Following when an unfollow did not go through', async () => {
        listReturns([row()])
        const social = useSocialStore()
        await social.refresh()
        listReturns([row()], 'failed')
        await social.unfollow('u2')
        expect(social.relation('u2').iFollow).toBe(true)
    })

    it('drops one account\'s list when another signs in on the same device', async () => {
        listReturns([row({ user_id: 'friend' })])
        const social = useSocialStore()
        const auth = useAuthStore()
        auth.user = { id: 'first' } as never
        await nextTick()
        await social.refresh()
        expect(social.following).toHaveLength(1)

        // A store outlives a sign-out; nothing reloads the page.
        auth.user = { id: 'second' } as never
        await nextTick()
        expect(social.rows).toHaveLength(0)
    })

    describe('played recently', () => {
        const opponent = (over: Record<string, unknown> = {}) => ({
            user_id: 'rival', username: 'RIVAL', share_code: 'r1', last_seen_at: null,
            games: 3, my_wins: 2, their_wins: 1, last_played: '2026-08-15T10:00:00Z', ...over,
        })

        it('lists people from recent multiplayer games', async () => {
            rpc.mockImplementation(async (fn: string) =>
                fn === 'recent_opponents' ? { data: [opponent()], error: null } : { data: [], error: null })
            const social = useSocialStore()
            await social.fetchRecent()
            expect(social.recent.map(r => r.user_id)).toEqual(['rival'])
        })

        it('keeps someone in place after you follow them, and leaves them out next time', async () => {
            rpc.mockImplementation(async (fn: string) =>
                fn === 'recent_opponents' ? { data: [opponent()], error: null }
                : fn === 'my_follows' ? { data: [row({ user_id: 'rival', follows_me: false })], error: null }
                : { data: 'followed', error: null })
            const social = useSocialStore()
            await social.fetchRecent()
            await social.follow('rival')
            // A row that vanished under the finger would read as nothing happening.
            expect(social.recent.map(r => r.user_id)).toEqual(['rival'])
            await social.fetchRecent()
            expect(social.recent).toHaveLength(0)
        })

        it('keeps a follower you do not follow back, and leaves out people you follow or blocked', async () => {
            rpc.mockImplementation(async (fn: string) =>
                fn === 'recent_opponents' ? { data: [opponent({ user_id: 'fan' }), opponent({ user_id: 'idol' }), opponent({ user_id: 'pest' })], error: null }
                : { data: [
                    row({ user_id: 'fan', i_follow: false }), row({ user_id: 'idol' }),
                    row({ user_id: 'pest', i_follow: false, follows_me: false, blocked: true }),
                ], error: null })
            const social = useSocialStore()
            await social.refresh()
            await social.fetchRecent()
            expect(social.recent.map(r => r.user_id)).toEqual(['fan'])
        })

        it('keeps the list when the follows are read again meanwhile', async () => {
            rpc.mockImplementation(async (fn: string) => ({ data: fn === 'recent_opponents' ? [opponent()] : [], error: null }))
            const social = useSocialStore()
            const asked = social.fetchRecent()
            await Promise.all([asked, social.refresh()])
            expect(social.recent).toHaveLength(1)
        })

        it('drops a list that was asked for before a sign-out', async () => {
            let release: (v: unknown) => void = () => {}
            const social = useSocialStore()
            const auth = useAuthStore()
            auth.user = { id: 'first' } as never
            await nextTick()
            rpc.mockReset()
            rpc.mockImplementationOnce(() => new Promise(res => { release = res }))
            const pending = social.fetchRecent()
            await vi.waitFor(() => expect(rpc).toHaveBeenCalled())
            auth.user = { id: 'second' } as never
            await nextTick()
            release({ data: [opponent()], error: null })
            await pending
            expect(social.recent).toHaveLength(0)
        })

        it('hides the section until its SQL is run, and stops asking', async () => {
            rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } })
            const social = useSocialStore()
            await social.fetchRecent()
            expect(social.recent).toHaveLength(0)
            rpc.mockClear()
            await social.fetchRecent()
            expect(rpc).not.toHaveBeenCalled()
            // The friends list itself is not affected by a missing extra.
            expect(social.unavailable).toBe(false)
        })
    })

    describe('new followers', () => {
        /** The inbox as the server would return it. */
        async function land(...list: Notification[]) {
            rpc.mockImplementation(async (fn: string) => ({ data: fn === 'my_notifications' ? list : [], error: null }))
            await useNotificationStore().refresh()
            await nextTick()
        }
        async function signedIn(id = 'me') {
            rpc.mockResolvedValue({ data: [], error: null })
            const social = useSocialStore()
            useAuthStore().user = { id } as never
            await nextTick()
            return social
        }
        const names = (s: ReturnType<typeof useSocialStore>) => s.notice?.kind === 'follow' ? s.notice.people.map(n => n.actor_id) : null

        it('says nothing about a follow already read in the inbox', async () => {
            const social = await signedIn()
            await land(followed('old', T(1), true))
            expect(social.notice).toBeNull()
        })

        it('announces someone who follows you', async () => {
            const social = await signedIn()
            await land(followed('zoya', T(5)), followed('old', T(1), true))
            expect(names(social)).toEqual(['zoya'])
        })

        it('leaves other kinds to the inbox', async () => {
            const social = await signedIn()
            await land({ ...followed('zoya', T(5)), kind: 'invite' })
            expect(social.notice).toBeNull()
        })

        it('joins several into one, newest first', async () => {
            const social = await signedIn()
            await land(followed('a', T(5)))
            await land(followed('c', T(9)), followed('b', T(7)), followed('a', T(5)))
            expect(names(social)).toEqual(['c', 'b', 'a'])
        })

        it('tells each follow once, across reads and reloads, and leaves the inbox lit', async () => {
            const social = await signedIn()
            await land(followed('zoya', T(5)))
            social.noticeShown()
            social.dismissNotice()
            await land(followed('zoya', T(5)))
            expect(social.notice).toBeNull()
            expect(useNotificationStore().unread).toHaveLength(1)

            setActivePinia(createPinia())
            const reloaded = await signedIn()
            await land(followed('zoya', T(5)))
            expect(reloaded.notice).toBeNull()
        })

        it('brings back a follow that landed during a game and was never shown', async () => {
            await signedIn()
            await land(followed('zoya', T(5)))
            // The tab closed before the lobby could show it.
            setActivePinia(createPinia())
            const reloaded = await signedIn()
            await land(followed('zoya', T(5)))
            expect(names(reloaded)).toEqual(['zoya'])
        })

        it('takes the alert away when they unfollow, or when the inbox is read', async () => {
            const social = await signedIn()
            await land(followed('zoya', T(5)))
            await land()
            expect(social.notice).toBeNull()

            await land(followed('riya', T(6)))
            expect(names(social)).toEqual(['riya'])
            await useNotificationStore().markRead()
            await nextTick()
            expect(social.notice).toBeNull()
        })

        it('keeps each account to its own followers on a shared device', async () => {
            const social = await signedIn()
            await land(followed('zoya', T(5)))
            social.noticeShown()
            await signedIn('other')
            expect(social.notice).toBeNull()
            // Older than the last one shown here, but news to this account.
            await land(followed('kabir', T(2)))
            expect(names(social)).toEqual(['kabir'])
        })
    })

    describe('pings', () => {
        const ping = (over: Record<string, unknown> = {}) => ({
            id: 'p1', from_user: 'friend', from_username: 'RIVAL', created_at: '2026-08-15T10:00:00Z', ...over,
        })
        function serve(opts: { rows?: FollowRow[], pings?: unknown[], sent?: unknown[], notes?: Notification[], send?: string, missing?: boolean } = {}) {
            rpc.mockImplementation(async (fn: string) => {
                if (fn === 'my_follows') return { data: opts.rows ?? [row({ user_id: 'friend' })], error: null }
                if (opts.missing && fn.includes('ping')) return { data: null, error: { code: 'PGRST202' } }
                if (fn === 'my_notifications') return { data: opts.notes ?? [], error: null }
                if (fn === 'my_pings') return { data: opts.pings ?? [], error: null }
                if (fn === 'my_sent_pings') return { data: opts.sent ?? [], error: null }
                if (fn === 'send_ping') return { data: opts.send ?? 'sent', error: null }
                return { data: 'dismissed', error: null }
            })
        }

        it('announces a ping from someone who wanted to play while you were away', async () => {
            serve({ pings: [ping()] })
            const social = useSocialStore()
            await social.refresh()
            await social.fetchPings()
            expect(social.notice).toEqual({
                kind: 'ping',
                row: expect.objectContaining({ user_id: 'friend' }),
                ping: expect.objectContaining({ id: 'p1' }),
            })
        })

        it('does not push a new follower off screen', async () => {
            serve({ pings: [ping()], notes: [followed('zoya', T(5))] })
            const social = useSocialStore()
            await useNotificationStore().refresh()
            await nextTick()
            await social.refresh()
            await social.fetchPings()
            expect(social.notice?.kind).toBe('follow')

            // It waits its turn rather than being lost.
            social.dismissNotice()
            expect(social.notice?.kind).toBe('ping')
        })

        it('waits for the list before announcing', async () => {
            serve({ pings: [ping()] })
            const social = useSocialStore()
            await social.fetchPings()
            expect(social.notice).toBeNull()
            await social.refresh()
            expect(social.notice?.kind).toBe('ping')
        })

        it('answering a ping retires it for good', async () => {
            serve({ pings: [ping()] })
            const social = useSocialStore()
            await social.refresh()
            await social.fetchPings()
            await social.answerPing('p1')
            expect(rpc).toHaveBeenCalledWith('dismiss_ping', { p_id: 'p1' })
            expect(social.notice).toBeNull()
        })

        it('brings the next ping up as soon as one is answered', async () => {
            serve({ pings: [ping(), ping({ id: 'p2', from_user: 'other' })], rows: [row({ user_id: 'friend' }), row({ user_id: 'other' })] })
            const social = useSocialStore()
            await social.refresh()
            await social.fetchPings()
            await social.answerPing('p1')
            expect(social.notice).toEqual(expect.objectContaining({ kind: 'ping', ping: expect.objectContaining({ id: 'p2' }) }))
        })

        it('gives a ping back when a new follower takes its place', async () => {
            serve({ pings: [ping()], notes: [followed('zoya', T(5))] })
            const social = useSocialStore()
            await social.refresh()
            await social.fetchPings()
            expect(social.notice?.kind).toBe('ping')

            await useNotificationStore().refresh()
            await nextTick()
            expect(social.notice?.kind).toBe('follow')
            social.dismissNotice()
            expect(social.notice?.kind).toBe('ping')
        })

        it('shows a ping once per session when it is only dismissed', async () => {
            serve({ pings: [ping()] })
            const social = useSocialStore()
            await social.refresh()
            await social.fetchPings()
            social.dismissNotice()
            await social.fetchPings()
            expect(social.notice).toBeNull()
        })

        it('remembers who you pinged, including a ping the server says was too soon', async () => {
            serve({ sent: [{ to_user: 'a', created_at: '2026-08-15T10:00:00Z' }] })
            const social = useSocialStore()
            await social.fetchPings()
            expect(social.pinged.has('a')).toBe(true)

            expect(await social.sendPing('b')).toBe('sent')
            expect(rpc).toHaveBeenCalledWith('send_ping', { p_user: 'b' })
            expect(social.pinged.has('b')).toBe(true)

            serve({ send: 'too_soon' })
            await social.sendPing('c')
            expect(social.pinged.has('c')).toBe(true)
        })

        it('turns pings off until their SQL is run, without hiding the list', async () => {
            serve({ missing: true })
            const social = useSocialStore()
            await social.refresh()
            await social.fetchPings()
            expect(social.pingsUnavailable).toBe(true)
            expect(social.unavailable).toBe(false)
            expect(social.following).toHaveLength(1)
        })

        it('re-reads when a ping arrives for the signed-in player', async () => {
            serve()
            const social = useSocialStore()
            const auth = useAuthStore()
            auth.user = { id: 'me' } as never
            await nextTick()
            await social.refresh()

            const ch = channels.find(c => c.name === 'pings:me')
            expect(ch!.filters).toEqual([expect.objectContaining({ table: 'pings', event: 'INSERT', filter: 'to_user=eq.me' })])

            serve({ pings: [ping()] })
            ch!.fire()
            await vi.waitFor(() => expect(social.notice?.kind).toBe('ping'))
        })
    })

    describe('live updates', () => {
        it('re-reads the moment someone follows', async () => {
            listReturns([])
            const social = useSocialStore()
            useAuthStore().user = { id: 'me' } as never
            await nextTick()
            listReturns([row({ user_id: 'zoya', i_follow: false })])
            channels.find(c => c.name === 'notifications:me')!.fire()
            await vi.waitFor(() => expect(social.followers).toHaveLength(1))
        })

        it('leaves a screen opening to the channel, and catches up only after a few minutes', async () => {
            listReturns([])
            const social = useSocialStore()
            useAuthStore().user = { id: 'me' } as never
            await nextTick()
            const reads = () => rpc.mock.calls.filter(([fn]) => fn === 'my_follows').length
            const ch = channels.find(c => c.name === 'notifications:me')!

            // Still joining: the join reads when it lands.
            await social.catchUp()
            expect(reads()).toBe(0)
            ch.status!('SUBSCRIBED')
            await vi.waitFor(() => expect(reads()).toBe(1))

            // Live and just read: a return to the lobby asks for nothing.
            await social.catchUp()
            expect(reads()).toBe(1)

            // Unfollows stay quiet on the channel, so an old list is re-read.
            const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6 * 60_000)
            await social.catchUp()
            expect(reads()).toBe(2)
            nowSpy.mockRestore()
        })

        it('drops a read that started before a sign-out', async () => {
            let release: (v: unknown) => void = () => {}
            const social = useSocialStore()
            const auth = useAuthStore()
            auth.user = { id: 'first' } as never
            await nextTick()
            rpc.mockReset()
            rpc.mockImplementation((fn: string) => fn === 'my_follows' ? new Promise(res => { release = res }) : Promise.resolve({ data: [], error: null }))
            const pending = social.refresh()
            await vi.waitFor(() => expect(rpc).toHaveBeenCalled())

            auth.user = { id: 'second' } as never
            await nextTick()
            release({ data: [row()], error: null })
            await pending

            // The first account's follower must not land on the second account's screen.
            expect(social.rows).toHaveLength(0)
            expect(social.notice).toBeNull()
        })

        it('ignores a slow read that lands after a newer one', async () => {
            listReturns([])
            const social = useSocialStore()
            await social.refresh()

            let release: (v: unknown) => void = () => {}
            rpc.mockImplementationOnce(() => new Promise(res => { release = res }))
            const slow = social.refresh()
            await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(2))

            listReturns([row()])
            await social.refresh()
            release({ data: [], error: null })
            await slow
            expect(social.following).toHaveLength(1)
        })

        it('closes the channel on sign-out', async () => {
            listReturns([])
            useSocialStore()
            const auth = useAuthStore()
            auth.user = { id: 'me' } as never
            await nextTick()
            auth.user = null
            await nextTick()
            expect(unsubscribe).toHaveBeenCalled()
        })
    })
})
