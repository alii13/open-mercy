/**
 * Follows: who you follow, who follows you, and the people you blocked.
 *
 * A store rather than a composable because unrelated screens read the same
 * state - the Following page, every profile, the game-over modal, chat.
 *
 * Feature-detects like every other definer surface: until follow.sql runs,
 * `unavailable` is true and each screen hides its follow controls rather than
 * showing broken ones.
 *
 * Live: someone following you is a notification (notificationStore), and each
 * one that lands re-reads this list. New followers also raise a `notice` for
 * the alert, once, including the ones that landed while the player was away.
 */

import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { supabase } from '../lib/supabase'
import { useAuthStore } from './authStore'
import { useNotificationStore, type Notification } from './notificationStore'
import { isFatalSchemaError } from '../utils/supabaseErrors'
import { hasLiveSession } from '../utils/liveSession'

export interface FollowRow {
    user_id: string
    username: string
    share_code: string | null
    skin: string | null
    last_seen_at: string | null
    i_follow: boolean
    follows_me: boolean
    blocked: boolean
}

/** What follow_player answers. 'register_first' is a guest: only a claimed
 *  account can follow. */
export type FollowResult =
    | 'followed' | 'already' | 'blocked' | 'register_first'
    | 'rate_limited' | 'self' | 'not_found' | 'unauthorized' | 'failed'

export interface Relation { iFollow: boolean, followsMe: boolean, blocked: boolean }

/** Someone you shared a multiplayer table with lately and do not follow. */
export interface RecentOpponent {
    user_id: string
    username: string
    share_code: string | null
    last_seen_at: string | null
    games: number
    my_wins: number
    their_wins: number
    last_played: string
}

/** Someone you follow, who follows you, asking to play while you were away.
 *  No room: it outlives any. */
export interface Ping {
    id: string
    from_user: string
    from_username: string
    created_at: string
}

export type SocialNotice =
    /** New followers, newest first. Several arrive as one. */
    | { kind: 'follow', people: Notification[] }
    | { kind: 'ping', row: FollowRow, ping: Ping }

/** The newest follower an alert has told this account about, on this device.
 *  The inbox keeps its own unread state, on the server. */
const toldKey = (uid: string) => `om:followers-told:${uid}`

export const useSocialStore = defineStore('social', () => {
    const rows = ref<FollowRow[]>([])
    const loading = ref(false)
    /** True once the SQL is known to be missing - hides every follow control. */
    const unavailable = ref(false)
    /** User ids with a request in flight, so a button can disable itself. */
    const pendingIds = ref<Set<string>>(new Set())
    const recentRows = ref<RecentOpponent[]>([])
    /** Separate from `unavailable`: a missing extra must not hide the list. */
    let recentUnavailable = false
    /** The one thing the toast shows. */
    const notice = ref<SocialNotice | null>(null)
    /** Followers up to here have had their alert. Null until it is looked up. */
    let toldAt: string | null = null
    /** A press shows at once; the server's answer settles it. */
    const pressed = ref<Map<string, boolean>>(new Map())
    const notifications = useNotificationStore()
    let lastReadAt = 0

    const pings = ref<Ping[]>([])
    /** People you pinged inside the server's six-hour window. */
    const pinged = ref<Set<string>>(new Set())
    /** Separate from `unavailable`, like the recent list. */
    const pingsUnavailable = ref(false)
    let announcedPings = new Set<string>()
    let pingChannel: { unsubscribe: () => void } | null = null
    /** Bumped only on an account change. Pings and recent opponents are not
     *  ordered against the follows read, so readSeq would drop them for no reason. */
    let accountSeq = 0

    const following = computed(() => rows.value.filter(r => r.i_follow))
    const followers = computed(() => rows.value.filter(r => r.follows_me))
    /** You follow each other: who you can chat with and ping. */
    const mutuals = computed(() => rows.value.filter(r => r.i_follow && r.follows_me))
    const blocked = computed(() => rows.value.filter(r => r.blocked))

    const byId = computed(() => new Map(rows.value.map(r => [r.user_id, r])))

    /** Where you stand with someone - the one lookup behind every button. */
    function relation(userId: string): Relation {
        const r = byId.value.get(userId)
        return {
            iFollow: pressed.value.get(userId) ?? r?.i_follow ?? false,
            followsMe: r?.follows_me ?? false,
            blocked: r?.blocked ?? false,
        }
    }

    const recent = computed(() => recentRows.value.filter(r => !relation(r.user_id).blocked))

    /** Bumped by every read and every account change. A read answers only if
     *  it is still the latest - a slow one landing after a newer one would
     *  undo a follow on screen, and one landing after a sign-out
     *  would put the last account's list on the next account's screen. */
    let readSeq = 0

    async function refresh(): Promise<void> {
        if (unavailable.value) return
        const seq = ++readSeq
        loading.value = true
        try {
            if (!(await hasLiveSession())) return
            const { data, error } = await supabase.rpc('my_follows')
            if (seq !== readSeq) return
            if (error) {
                if (isFatalSchemaError(error)) {
                    unavailable.value = true
                    stop()
                }
                return
            }
            rows.value = (data ?? []) as FollowRow[]
            lastReadAt = Date.now()
            // A ping that arrived before the list did waits for it.
            raisePing()
        } catch {
            /* transient - keep whatever list is on screen */
        } finally {
            loading.value = false
        }
    }

    /** For a screen opening. A joining channel reads the moment it lands and a
     *  live one reads on every change it carries, so the only thing left to
     *  catch is what Realtime keeps quiet on purpose (an unfollow):
     *  worth a read every few minutes, not on every return to the lobby. */
    const CATCH_UP_MS = 5 * 60_000
    function catchUp(): Promise<void> {
        if (notifications.channelState === 'joining') return Promise.resolve()
        if (notifications.channelState === 'live' && Date.now() - lastReadAt < CATCH_UP_MS) return Promise.resolve()
        return refresh()
    }

    function readTold(): string {
        try { return localStorage.getItem(toldKey(useAuthStore().user?.id ?? '')) ?? '' } catch { return '' }
    }

    function raiseFollows(): void {
        const told = toldAt ??= readTold()
        const fresh = notifications.unread.filter(n => n.kind === 'follow' && n.created_at > told)
        if (!fresh.length) {
            if (notice.value?.kind === 'follow') dismissNotice()
            return
        }
        // A ping on screen gives way to a new follower, and comes back after.
        if (notice.value?.kind === 'ping') announcedPings.delete(notice.value.ping.id)
        notice.value = { kind: 'follow', people: fresh }
    }
    // Read in the inbox counts as told, so the alert goes too.
    watch(() => notifications.items, raiseFollows)

    /** On screen now, so a reload does not tell it again. Not on arrival: one
     *  that lands during a game is only shown once the player is back. */
    function noticeShown(): void {
        if (notice.value?.kind !== 'follow') return
        try {
            localStorage.setItem(toldKey(useAuthStore().user?.id ?? ''), notice.value.people[0]?.created_at ?? '')
        } catch { /* private mode */ }
    }

    /** Only into an empty slot, and only from someone you still follow who
     *  follows you. */
    function raisePing(): void {
        if (notice.value) return
        for (const p of pings.value) {
            if (announcedPings.has(p.id)) continue
            const from = mutuals.value.find(r => r.user_id === p.from_user)
            if (!from) continue
            announcedPings.add(p.id)
            notice.value = { kind: 'ping', row: from, ping: p }
            return
        }
    }

    async function fetchPings(): Promise<void> {
        if (unavailable.value || pingsUnavailable.value) return
        const seq = accountSeq
        try {
            if (!(await hasLiveSession())) return
            const [got, sent] = await Promise.all([
                supabase.rpc('my_pings'),
                supabase.rpc('my_sent_pings'),
            ])
            if (seq !== accountSeq) return
            const error = got.error ?? sent.error
            if (error) {
                if (isFatalSchemaError(error)) {
                    pingsUnavailable.value = true
                    stopPings()
                }
                return
            }
            pings.value = (got.data ?? []) as Ping[]
            pinged.value = new Set(((sent.data ?? []) as { to_user: string }[]).map(r => r.to_user))
            raisePing()
        } catch { /* transient - a ping keeps for a day */ }
    }

    async function sendPing(userId: string): Promise<string> {
        if (pingsUnavailable.value) return 'failed'
        const seq = accountSeq
        try {
            if (!(await hasLiveSession())) return 'failed'
            const { data, error } = await supabase.rpc('send_ping', { p_user: userId })
            if (seq !== accountSeq) return 'failed'
            if (error) {
                if (isFatalSchemaError(error)) pingsUnavailable.value = true
                return 'failed'
            }
            // too_soon means one already went out - from another tab, say.
            if (data === 'sent' || data === 'too_soon') pinged.value = new Set(pinged.value).add(userId)
            return typeof data === 'string' ? data : 'failed'
        } catch {
            return 'failed'
        }
    }

    /** Answered or waved away: either way it must not come back tomorrow. */
    async function answerPing(id: string): Promise<void> {
        pings.value = pings.value.filter(p => p.id !== id)
        if (notice.value?.kind === 'ping' && notice.value.ping.id === id) {
            notice.value = null
            raisePing()
        }
        try {
            if (!(await hasLiveSession())) return
            await supabase.rpc('dismiss_ping', { p_id: id })
        } catch { /* already off screen */ }
    }

    function dismissNotice(): void {
        if (notice.value?.kind === 'follow') {
            noticeShown()
            toldAt = notice.value.people[0]?.created_at ?? toldAt
        }
        notice.value = null
        raisePing()
    }

    async function call(fn: string, args: Record<string, unknown>): Promise<string> {
        // Same guard as the read. The point is not the log line: on a stale
        // token this refreshes first, so the click succeeds rather than showing
        // a generic failure for something that would have worked a moment later.
        if (!(await hasLiveSession())) return 'failed'
        const { data, error } = await supabase.rpc(fn, args)
        if (error) {
            if (isFatalSchemaError(error)) unavailable.value = true
            return 'failed'
        }
        return typeof data === 'string' ? data : 'failed'
    }

    async function fetchRecent(): Promise<void> {
        if (unavailable.value || recentUnavailable) return
        const seq = accountSeq
        try {
            if (!(await hasLiveSession())) return
            const { data, error } = await supabase.rpc('recent_opponents')
            // Asked for by an account that has since signed out.
            if (seq !== accountSeq) return
            if (error) {
                if (isFatalSchemaError(error)) recentUnavailable = true
                return
            }
            // Not filtered again as you follow people: a row that left under the
            // finger would read as the press doing nothing.
            recentRows.value = ((data ?? []) as RecentOpponent[]).filter(r => !relation(r.user_id).iFollow)
        } catch { /* transient - keep the list on screen */ }
    }

    async function change(userId: string, want: boolean): Promise<string> {
        if (unavailable.value || pendingIds.value.has(userId)) return 'failed'
        const seq = accountSeq
        pendingIds.value = new Set(pendingIds.value).add(userId)
        pressed.value = new Map(pressed.value).set(userId, want)
        try {
            const result = await call(want ? 'follow_player' : 'unfollow_player', { p_user: userId }).catch(() => 'failed')
            if (seq !== accountSeq) return 'failed'
            await refresh()
            return result
        } finally {
            if (seq === accountSeq) {
                const ids = new Set(pendingIds.value)
                ids.delete(userId)
                pendingIds.value = ids
                const p = new Map(pressed.value)
                p.delete(userId)
                pressed.value = p
            }
        }
    }

    const follow = (userId: string) => change(userId, true) as Promise<FollowResult>
    /** Ends your follow only. They still follow you, and are not told. */
    const unfollow = (userId: string) => change(userId, false)

    async function block(userId: string): Promise<void> {
        await call('block_player', { p_user: userId })
        notifications.drop(n => n.actor_id === userId)
        await refresh()
    }

    async function unblock(userId: string): Promise<void> {
        await call('unblock_player', { p_user: userId })
        await refresh()
    }

    function stopPings(): void {
        pingChannel?.unsubscribe()
        pingChannel = null
    }

    function stop(): void {
        stopPings()
    }

    function start(userId: string): void {
        stop()
        if (unavailable.value) return
        if (pingsUnavailable.value) return
        const pingNudge = () => { void fetchPings() }
        pingChannel = supabase
            .channel(`pings:${userId}`)
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'pings', filter: `to_user=eq.${userId}` }, pingNudge)
            .subscribe((status: string) => { if (status === 'SUBSCRIBED') pingNudge() })
    }

    function reset(): void {
        readSeq++
        lastReadAt = 0
        rows.value = []
        recentRows.value = []
        pendingIds.value = new Set()
        notice.value = null
        toldAt = null
        pressed.value = new Map()
        accountSeq++
        pings.value = []
        pinged.value = new Set()
        announcedPings = new Set()
    }

    notifications.onArrival(() => { if (useAuthStore().user) void refresh() })

    // A Pinia store outlives a sign-out, because nothing reloads the page.
    // Without this, signing in as someone else on the same device shows the
    // previous account's follows and block list until a read
    // returns - another person's social graph on a stranger's screen.
    watch(() => useAuthStore().user?.id, (id) => {
        reset()
        if (id) start(id)
        else stop()
    }, { immediate: true })

    return {
        rows, loading, unavailable, pendingIds, notice, recent, pinged, pingsUnavailable,
        following, followers, mutuals, blocked, relation,
        refresh, catchUp, fetchRecent, follow, unfollow, block, unblock, reset, dismissNotice, noticeShown,
        fetchPings, sendPing, answerPing,
    }
})
