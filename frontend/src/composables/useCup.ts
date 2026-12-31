/**
 * The Mercy Cup race (supabase/mercy-cup.sql).
 *
 * Read when the lobby or the cup board shows, at most once a minute: no
 * polling. A project without the SQL, or no cup this week, leaves `cup` null
 * and every cup surface hidden.
 */

import { ref, watch } from 'vue'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import { cupChampion, withLiveMoment, type CupBoardRow, type CupMoment, type CupRow, type KnockoutBoard, type KnockoutRow, type LiveTable, type UpcomingCup } from '../utils/cup'

const GAME_SERVER = (import.meta.env.VITE_GAME_SERVER_URL as string | undefined) || 'https://uno-game-server.shekhaliul44.workers.dev'

const cup = ref<CupRow | null>(null)
const board = ref<CupBoardRow[]>([])
/** The signed-in player's place in this week's knockout, or null. */
const knockout = ref<KnockoutRow | null>(null)
/** The weekend's rounds and tables, once the race has closed. */
const knockoutBoard = ref<KnockoutBoard | null>(null)
/** Running totals, viewers and votes per cup table, by room code. */
const live = ref<Record<string, LiveTable | null>>({})
/** Whether the signed-in player follows this week's knockout. */
const following = ref(false)
/** Last week's champion, named on the race card until the bar starts to rise. */
const champion = ref<string | null>(null)
let championFor = 0
/** The cup announcement is open; App.vue renders it over the lobby. */
const announceOpen = ref(false)
/** The lobby owes the follow-the-knockout sheet; App.vue holds the Android test invite back for it. */
const followSheetOwed = ref(false)
/** The race timeline and the bar's history; see loadTimeline. */
const timeline = ref<CupMoment[]>([])
const timelineReady = ref(false)
const barHistory = ref<{ hour: string; bar: number }[]>([])
/** The cup to announce, from before it opens until its race closes. */
const upcoming = ref<UpcomingCup | null>(null)
/** True once that read has answered, so the release card knows whether to wait. */
const upcomingProbed = ref(false)
/** True once the first read has answered, so a deep link knows whether the tab exists. */
const probed = ref(false)
let loadedFor: string | null | undefined
let lastRead = 0
const RECHECK_MS = 60_000

export async function loadCup(userId: string | null, force = false): Promise<void> {
    if (!force && loadedFor === userId && Date.now() - lastRead < RECHECK_MS) return
    loadedFor = userId
    lastRead = Date.now()
    try {
        const c = await supabase.rpc('current_cup')
        if (loadedFor !== userId) return
        cup.value = c.error ? null : (((c.data ?? []) as CupRow[])[0] ?? null)
        if (cup.value && cup.value.id > 1 && !cup.value.bar_live) void loadChampion(cup.value.id)
        if (cup.value) void loadTimeline(cup.value.id)
        // Knockout rows exist only once a race has closed, or for a rehearsal
        // when no race runs: skip the read while the race is open.
        const raceOpen = !!cup.value && Date.now() < Date.parse(cup.value.closes_at)
        const k = userId && !raceOpen ? await supabase.rpc('my_cup_knockout') : { data: [], error: null }
        if (loadedFor !== userId) return
        knockout.value = k.error ? null : (((k.data ?? []) as KnockoutRow[])[0] ?? null)
        // After the close the board is the weekend: one more read, only then.
        if (cup.value && Date.now() >= Date.parse(cup.value.closes_at)) {
            // Following first: the board arriving first would open the follow sheet for a follower.
            if (userId) {
                const f = await supabase.rpc('cup_is_following')
                following.value = !f.error && f.data === true
            }
            await loadKnockoutBoard()
        }
    } catch {
        // Offline: keep whatever the last good read showed.
    } finally {
        probed.value = true
    }
}

/** Once per visit: the card shows the name only while the bar has not started to rise. */
async function loadChampion(cupId: number): Promise<void> {
    if (championFor === cupId) return
    championFor = cupId
    try {
        const { data, error } = await supabase.rpc('cup_knockout_board', { p_cup: cupId - 1 })
        champion.value = error || !data ? null : cupChampion(data as KnockoutBoard)
    } catch {
        championFor = 0
    }
}

/**
 * The race so far (mercy-cup-timeline.sql). Read at most every 5 minutes for
 * the lobby line and the board, and in full only when "See all" opens. Until
 * the SQL is run the read errors and timelineReady stays false: nothing shows.
 */
const TIMELINE_MS = 5 * 60_000
let timelineReadAt = 0
let timelineCup = 0
let timelineRows = 0
let timelineSeq = 0
export async function loadTimeline(cupId: number, rows = 5, force = false): Promise<void> {
    if (!force && timelineCup === cupId && rows <= timelineRows && Date.now() - timelineReadAt < TIMELINE_MS) return
    const mine = ++timelineSeq
    try {
        const { data, error } = await supabase.rpc('cup_timeline', { p_cup: cupId, max_rows: rows })
        // A later read (the full list, say) wins over a slower earlier one.
        if (mine !== timelineSeq) return
        if (error) { timelineReady.value = false; return }
        timeline.value = (data ?? []) as CupMoment[]
        timelineReady.value = true
        // Only a read that worked counts toward the 5-minute wait.
        timelineReadAt = Date.now()
        timelineCup = cupId
        timelineRows = rows
    } catch {
        // Offline: keep the last moments.
    }
}

/**
 * Live moments, pushed by mercy-cup-timeline.sql on the private topic cup:<id>
 * the instant they happen. One channel is shared by everything on screen that
 * shows the race: each caller of watchCupLive holds it open, and it closes when
 * the last one lets go. A moment also refreshes the cup's numbers and the
 * standings, at most every 20 seconds, so spots left and ranks keep up.
 */
const liveWatchers = ref(0)
/** Bumped on every live moment, so a screen showing the standings can re-read them. */
const momentTick = ref(0)
let liveChannel: RealtimeChannel | null = null
let lastLiveRefresh = 0
let trailingRefresh: ReturnType<typeof setTimeout> | null = null
const LIVE_REFRESH_MS = 20_000

/** Re-read the cup's numbers and tell the standings to follow; a burst inside the wait gets one refresh at its end. */
function refreshAfterMoment(): void {
    const wait = LIVE_REFRESH_MS - (Date.now() - lastLiveRefresh)
    if (wait > 0) {
        trailingRefresh ??= setTimeout(() => { trailingRefresh = null; refreshAfterMoment() }, wait)
        return
    }
    lastLiveRefresh = Date.now()
    void loadCup(loadedFor ?? null, true)
    momentTick.value++
}

function closeLive(): void {
    if (trailingRefresh) { clearTimeout(trailingRefresh); trailingRefresh = null }
    if (liveChannel) { void supabase.removeChannel(liveChannel); liveChannel = null }
}

/** Called once per new live moment, never for moments read from the timeline. */
const momentListeners = new Set<(m: Omit<CupMoment, 'total'>) => void>()
export function onCupMoment(fn: (m: Omit<CupMoment, 'total'>) => void): () => void {
    momentListeners.add(fn)
    return () => momentListeners.delete(fn)
}

export function watchCupLive(): () => void {
    liveWatchers.value++
    let released = false
    return () => {
        if (released) return
        released = true
        liveWatchers.value--
    }
}

// Only once a timeline read has worked: before mercy-cup-timeline.sql runs there
// is nothing to push and no policy to let the private channel join.
watch(() => (liveWatchers.value > 0 && cup.value && timelineReady.value ? cup.value.id : 0), (cupId) => {
    closeLive()
    if (!cupId) return
    const ch = supabase
        .channel(`cup:${cupId}`, { config: { private: true } })
        .on('broadcast', { event: 'moment' }, ({ payload }) => {
            const moment = payload as Omit<CupMoment, 'total'>
            const next = withLiveMoment(timeline.value, moment)
            if (next === timeline.value) return
            timeline.value = next
            timelineReady.value = true
            refreshAfterMoment()
            for (const fn of momentListeners) fn(moment)
        })
    liveChannel = ch
    ch.subscribe((status: string) => {
        if (liveChannel !== ch) return
        // Moments pushed while the socket was down are never replayed: read them.
        if (status === 'SUBSCRIBED') void loadTimeline(cupId, Math.max(5, timelineRows), true)
        // A refused join would otherwise retry every few seconds for the whole visit.
        else if (status === 'CHANNEL_ERROR') closeLive()
    })
})

/** The bar hour by hour, for the board's chart: once per cup and visit, moved on only hourly. */
let barHistoryFor = 0
let barHistoryAt = 0
export async function loadBarHistory(cupId: number): Promise<void> {
    if (barHistoryFor === cupId && Date.now() - barHistoryAt < 60 * 60_000) return
    try {
        const { data, error } = await supabase.rpc('cup_bar_history', { p_cup: cupId })
        if (error) return
        barHistory.value = (data ?? []) as { hour: string; bar: number }[]
        barHistoryFor = cupId
        barHistoryAt = Date.now()
    } catch {
        // Keep the last chart.
    }
}

export async function loadCupBoard(): Promise<void> {
    if (!cup.value) return
    try {
        const { data, error } = await supabase.rpc('cup_leaderboard', { p_cup: cup.value.id })
        if (!error) board.value = (data ?? []) as CupBoardRow[]
    } catch {
        // Keep the last board.
    }
}

export async function loadKnockoutBoard(): Promise<void> {
    if (!cup.value) return
    try {
        const { data, error } = await supabase.rpc('cup_knockout_board', { p_cup: cup.value.id })
        if (!error) knockoutBoard.value = data as KnockoutBoard
    } catch {
        // Keep the last board.
    }
}

/**
 * Polls the live state of these cup tables every 15 s while the page is
 * visible. Returns the stop function. The game server caches each table for
 * 10 s, so a crowd watching costs one look per table, not one per viewer.
 */
export function pollCupLive(codes: () => string[]): () => void {
    let stopped = false
    let timer: number | undefined
    async function tick() {
        if (stopped) return
        const list = codes()
        if (list.length && document.visibilityState === 'visible') {
            try {
                const res = await fetch(`${GAME_SERVER}/cup/live?codes=${list.join(',')}`)
                if (res.ok && (res.headers.get('content-type') ?? '').includes('json')) live.value = { ...live.value, ...(await res.json()) }
            } catch {
                // The next tick tries again.
            }
        }
        if (!stopped) timer = window.setTimeout(tick, 15_000)
    }
    void tick()
    return () => {
        stopped = true
        if (timer) clearTimeout(timer)
    }
}

/** Follow or stop following the knockout. The answer is the SQL's: following, not_following, register_first, no_cup. */
export async function followCup(follow: boolean): Promise<string> {
    try {
        const { data, error } = await supabase.rpc('cup_follow', { p_follow: follow })
        if (error) return 'error'
        following.value = data === 'following'
        return String(data)
    } catch {
        return 'error'
    }
}

/** Check in for a round. The answer is the SQL's: checked_in, register_first, not_open, closed, not_invited. */
export async function checkInCup(round: number, userId: string): Promise<string> {
    try {
        const { data, error } = await supabase.rpc('cup_check_in', { p_round: round })
        if (error) return 'error'
        await loadCup(userId, true)
        return String(data)
    } catch {
        return 'error'
    }
}

/** Once per visit: the next cup, for the announcement. A project without upcoming_cup announces nothing. */
export async function loadUpcomingCup(): Promise<void> {
    if (upcomingProbed.value) return
    try {
        const { data, error } = await supabase.rpc('upcoming_cup')
        upcoming.value = error ? null : (((data ?? []) as UpcomingCup[])[0] ?? null)
    } catch {
        // Offline: no announcement this visit.
    } finally {
        upcomingProbed.value = true
    }
}

/** Opens the cup announcement, as What's New does. False when no cup is coming up. */
export function openCupAnnouncement(): boolean {
    if (!upcoming.value) return false
    announceOpen.value = true
    return true
}

export function useCup() {
    return { cup, board, probed, knockout, knockoutBoard, live, following, champion, announceOpen, followSheetOwed, upcoming, upcomingProbed, timeline, timelineReady, barHistory, momentTick }
}
