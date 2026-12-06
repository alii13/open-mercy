/**
 * The Mercy Cup race (supabase/mercy-cup.sql).
 *
 * Read when the lobby or the cup board shows, at most once a minute: no
 * polling. A project without the SQL, or no cup this week, leaves `cup` null
 * and every cup surface hidden.
 */

import { ref } from 'vue'
import { supabase } from '../lib/supabase'
import type { CupBoardRow, CupRow, KnockoutRow } from '../utils/cup'

const cup = ref<CupRow | null>(null)
const board = ref<CupBoardRow[]>([])
/** The signed-in player's place in this week's knockout, or null. */
const knockout = ref<KnockoutRow | null>(null)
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
        // Knockout rows exist only once a race has closed, or for a rehearsal
        // when no race runs: skip the read while the race is open.
        const raceOpen = !!cup.value && Date.now() < Date.parse(cup.value.closes_at)
        const k = userId && !raceOpen ? await supabase.rpc('my_cup_knockout') : { data: [], error: null }
        if (loadedFor !== userId) return
        knockout.value = k.error ? null : (((k.data ?? []) as KnockoutRow[])[0] ?? null)
    } catch {
        // Offline: keep whatever the last good read showed.
    } finally {
        probed.value = true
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

export function useCup() {
    return { cup, board, probed, knockout }
}
