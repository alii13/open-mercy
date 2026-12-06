/**
 * The Mercy Cup race (supabase/mercy-cup.sql).
 *
 * Read when the lobby or the cup board shows, at most once a minute: no
 * polling. A project without the SQL, or no cup this week, leaves `cup` null
 * and every cup surface hidden.
 */

import { ref } from 'vue'
import { supabase } from '../lib/supabase'
import type { CupBoardRow, CupRow } from '../utils/cup'

const cup = ref<CupRow | null>(null)
const board = ref<CupBoardRow[]>([])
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
        const { data, error } = await supabase.rpc('current_cup')
        if (loadedFor !== userId) return
        cup.value = error ? null : (((data ?? []) as CupRow[])[0] ?? null)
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

export function useCup() {
    return { cup, board, probed }
}
