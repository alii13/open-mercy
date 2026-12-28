/**
 * Daily challenge record — one scored attempt per local day.
 *
 * The scored row rides the normal game_results insert with
 * game_id = daily-YYYY-MM-DD. This module holds the device-local copy the
 * lobby card gates and displays on, plus the server lookup that covers the
 * case where the same player already played today's deal somewhere else.
 */

import { localDateString } from './seededRng'
import { supabase } from '../lib/supabase'

const KEY = 'uno_daily_v1'

export interface DailyRecord {
    date: string
    result: 'won' | 'lost' | 'eliminated'
    turns: number
    /**
     * One character per human turn, from gameStore.turnLog: p played, d drew,
     * x stacked on. Absent when the record came from the server, which stores
     * the outcome but not the run.
     */
    log?: string
}

/** The last deal played on this device, whichever day it was. */
export function lastDailyRecord(): DailyRecord | null {
    try {
        const raw = localStorage.getItem(KEY)
        return raw ? JSON.parse(raw) as DailyRecord : null
    } catch {
        return null
    }
}

/** Today's record, or null if the player hasn't played today's deal here. */
export function getDailyRecord(): DailyRecord | null {
    const rec = lastDailyRecord()
    return rec?.date === localDateString() ? rec : null
}

export function markDailyDone(rec: DailyRecord): void {
    try {
        localStorage.setItem(KEY, JSON.stringify(rec))
    } catch { /* localStorage disabled or quota */ }
}

// Bump the version when the saved shape changes: a save from the old shape
// would otherwise be restored into code that cannot read it.
export const DAILY_PROGRESS_KEY = 'uno_daily_game_v1'

/**
 * Today's daily while it is still being played. A reload reopens this game
 * rather than dealing a fresh one: a fresh deal of the same shuffle let a
 * player learn the deal, reload, and play it back from memory. `move` is a
 * move committed after `game` was saved; resuming replays it, so a reload
 * cannot take a move back once the player has seen what it led to.
 */
export interface DailyProgress<G, M> {
    date: string
    game: G
    move?: M
    /** The bot's MERCY catch landed while `move` was still playing out. */
    caught?: boolean
}

export function loadDailyProgress<G, M>(): DailyProgress<G, M> | null {
    try {
        const raw = localStorage.getItem(DAILY_PROGRESS_KEY)
        if (!raw) return null
        const p = JSON.parse(raw) as DailyProgress<G, M>
        return p.date === localDateString() ? p : null
    } catch {
        return null
    }
}

export function saveDailyProgress<G, M>(p: DailyProgress<G, M>): void {
    try {
        localStorage.setItem(DAILY_PROGRESS_KEY, JSON.stringify(p))
    } catch { /* localStorage disabled or quota */ }
}

export function clearDailyProgress(): void {
    try {
        localStorage.removeItem(DAILY_PROGRESS_KEY)
    } catch { /* localStorage disabled */ }
}

/**
 * The localStorage gate above is per device, so playing today's deal on a
 * phone and then opening a laptop looks like a fresh day — that is how two
 * players ended up with duplicate rows for the same deal. The unique index on
 * (user_id, game_id) where game_id like 'daily-%' now refuses the second
 * insert, so the client has to be able to say why.
 *
 * Deliberately narrow: this only runs when there is no local record AND the
 * caller has a user id, so the common case (already played here, or never
 * played) costs nothing. game_results RLS is owner-select-only, which is
 * exactly the access needed to read one's own row.
 *
 * Returns null on any failure — a lookup that does not answer must not block
 * someone from playing.
 *
 * The lobby asks on every mount, so an answer is kept for a few minutes,
 * "not played yet" included. A run finished on another device shows up on
 * the first ask after that.
 */
const REMOTE_FRESH_MS = 5 * 60_000
const remoteAnswers = new Map<string, { at: number; record: DailyRecord | null }>()

export async function fetchServerDailyRecord(
    userId: string,
    date: string,
): Promise<DailyRecord | null> {
    const key = `${userId}:${date}`
    const hit = remoteAnswers.get(key)
    if (hit && Date.now() - hit.at < REMOTE_FRESH_MS) return hit.record
    try {
        const { data, error } = await supabase
            .from('game_results')
            .select('result, cards_played_total, draws_taken')
            .eq('game_id', `daily-${date}`)
            .eq('user_id', userId)
            .maybeSingle()
        if (error) return null
        // No log: the server stores the outcome, not the run.
        const record: DailyRecord | null = data
            ? {
                date,
                result: data.result as DailyRecord['result'],
                turns: Number(data.cards_played_total ?? 0) + Number(data.draws_taken ?? 0),
            }
            : null
        remoteAnswers.set(key, { at: Date.now(), record })
        return record
    } catch {
        return null
    }
}

export interface DareSender {
    uid: string
    name: string
    /** Null while the sender's result has not saved yet. */
    result: DailyRecord['result'] | null
    moves: number
}

/**
 * Who sent a dare link and how they did on that day's deal
 * (supabase/daily-dare.sql). Null for an unknown code, and on any failure,
 * including the function not being installed yet: the visitor lands in the
 * plain lobby instead.
 */
export async function fetchDareSender(shareCode: string, date: string): Promise<DareSender | null> {
    try {
        const { data, error } = await supabase.rpc('daily_dare', { p_share_code: shareCode, p_date: date })
        const row = Array.isArray(data) ? data[0] : null
        if (error || !row) return null
        return {
            uid: row.user_id,
            name: row.username ?? 'Player',
            result: row.result ?? null,
            moves: Number(row.moves ?? 0),
        }
    } catch {
        return null
    }
}
