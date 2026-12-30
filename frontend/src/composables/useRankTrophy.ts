/**
 * The rank trophy: when a guest reaches a new rank, the medal lands on a trophy
 * base with a blank name plate, and signing in engraves it. One global surface
 * (mounted in App.vue), because it outlives the game that earned it: at a table
 * that keeps dealing it waits until the player leaves, and Google leaves the
 * page and comes back.
 */

import { ref } from 'vue'
import { useAuthStore } from '../stores/authStore'
import { badgeFor } from '../utils/badges'

export interface RankTrophy {
    uid: string
    tier: number
    mode: 'sp' | 'mp'
    /** Wait until the player has left the room: its next hand deals by itself. */
    hold: boolean
    /** Signed in: the plate takes the player's name. */
    signed: boolean
}

/** The trophy owed to this player; App.vue decides the moment it opens. */
export const rankTrophy = ref<RankTrophy | null>(null)

const SHOWN_KEY = 'om_rank_trophy_shown'
const SIGNING_KEY = 'om_rank_trophy_signing'

/** Blocked storage could never mark a trophy shown, so it would come back after every game. */
function storageBlocked(): boolean {
    try { localStorage.getItem(SHOWN_KEY); return false } catch { return true }
}

function read<T>(key: string): T | null {
    try { return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null } catch { return null }
}

function write(key: string, value: unknown): void {
    try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* private mode */ }
}

function remove(key: string): void {
    try { localStorage.removeItem(key) } catch { /* private mode */ }
}

/** Counted when it reaches the screen, so a trophy that never did is offered again. */
export function markRankTrophyShown(): void {
    const t = rankTrophy.value
    if (t) write(SHOWN_KEY, { uid: t.uid, tier: t.tier })
}

/** `keepSignIn`: a confirmation email is on its way, so the engraving is still to come. */
export function closeRankTrophy({ keepSignIn = false } = {}): void {
    rankTrophy.value = null
    if (!keepSignIn) remove(SIGNING_KEY)
}

export function useRankTrophy() {
    const authStore = useAuthStore()

    /** The highest rank this guest has already seen a trophy for. */
    function shownTier(uid: string): number {
        const shown = read<{ uid: string; tier: number }>(SHOWN_KEY)
        return shown?.uid === uid ? shown.tier : 1
    }

    /** Whether `points` is a rank this guest has not been shown yet. */
    function owed(points: number | null): number | null {
        const uid = authStore.user?.id
        if (points === null || !uid || !authStore.isAnonymous || authStore.claimPending || storageBlocked()) return null
        const { tier } = badgeFor(points)
        return tier > shownTier(uid) ? tier : null
    }

    /** After a finished game. True when the trophy is now owed. */
    function offer(points: number | null, { mode, hold = false }: { mode: 'sp' | 'mp'; hold?: boolean }): boolean {
        const tier = owed(points)
        if (!tier) return false
        rankTrophy.value = { uid: authStore.user!.id, tier, mode, hold, signed: false }
        return true
    }

    /** A sign-in starts from the trophy. Google leaves the page, and an email claim ends on a link. */
    function remember(): void {
        if (rankTrophy.value) write(SIGNING_KEY, rankTrophy.value)
    }

    /** Call when the account changes: signs the trophy, or drops one that belongs to someone else. */
    function settle(): void {
        const t = rankTrophy.value ?? read<RankTrophy>(SIGNING_KEY)
        const uid = authStore.user?.id
        if (!t || !uid) return
        if (t.uid !== uid) return closeRankTrophy()
        if (t.signed) return
        if (authStore.isAnonymous) {
            // Back from Google without signing in. Only an emailed link can still finish it.
            if (!rankTrophy.value && !authStore.claimPending) remove(SIGNING_KEY)
            return
        }
        remove(SIGNING_KEY)
        rankTrophy.value = { ...t, signed: true }
    }

    return { owed, offer, remember, settle }
}
