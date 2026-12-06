/**
 * Mercy Cup medals and 2x prizes (supabase/mercy-cup-prizes.sql): the
 * signed-in player's own, a profile's trophies, and the medal beside names
 * in lists. Every read hides its surface on error, like the rest of the cup.
 */

import { ref } from 'vue'
import { supabase } from '../lib/supabase'

export interface Trophy {
    cup_id: number
    place: number
    awarded_at: string
    players: number
    /** Own profile only. */
    show?: boolean
    hours?: number | null
    start_by?: string | null
    started_at?: string | null
    ends_at?: string | null
}

/** The signed-in player's medals and boosts, hidden ones included. */
export const myPrizes = ref<Trophy[]>([])

export async function loadMyPrizes(): Promise<Trophy[]> {
    try {
        const { data, error } = await supabase.rpc('my_cup_prizes')
        myPrizes.value = error ? [] : ((data ?? []) as Trophy[])
    } catch {
        // Keep the last read.
    }
    return myPrizes.value
}

export async function loadTrophies(userId: string, own: boolean): Promise<Trophy[]> {
    if (own) return loadMyPrizes()
    try {
        const { data, error } = await supabase.rpc('public_cup_trophies', { p_user: userId })
        return error ? [] : ((data ?? []) as Trophy[])
    } catch {
        return []
    }
}

/** Starts the 2x for a cup's prize; resolves to its end time, or null when there is nothing to start. */
export async function startCupBoost(cupId: number): Promise<string | null> {
    try {
        const { data, error } = await supabase.rpc('start_cup_boost', { p_cup: cupId })
        if (error || !data) return null
        await loadMyPrizes()
        return String(data)
    } catch {
        return null
    }
}

export async function setMedalVisible(cupId: number, show: boolean): Promise<void> {
    try {
        await supabase.rpc('set_cup_medal_visible', { p_cup: cupId, p_show: show })
        await loadMyPrizes()
    } catch {
        // The switch flips back on the next read.
    }
}

/** Best shown medal per player, for the medal beside names; cached for the visit. */
export const listMedals = ref<Record<string, { place: number; cup_id: number }>>({})
const asked = new Set<string>()

export async function fetchListMedals(ids: string[]): Promise<void> {
    const fresh = [...new Set(ids)].filter(id => !asked.has(id)).slice(0, 200)
    if (!fresh.length) return
    fresh.forEach(id => asked.add(id))
    try {
        const { data, error } = await supabase.rpc('cup_medals_for', { p_users: fresh })
        if (error) return
        const next = { ...listMedals.value }
        for (const r of (data ?? []) as { user_id: string; place: number; cup_id: number }[]) next[r.user_id] = { place: r.place, cup_id: r.cup_id }
        listMedals.value = next
    } catch {
        // No medals this visit.
    }
}
