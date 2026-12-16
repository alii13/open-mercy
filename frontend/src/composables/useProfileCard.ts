/**
 * The card that opens when the pointer rests on a player's face or name.
 *
 * One card for the whole app (ProfileCard.vue, mounted in App.vue). A screen
 * opts in with `v-profile-card="{ code, id, name }"` on the face and on the
 * name. Pointer only: a phone has no hover, and a tap opens the profile.
 * Never at the table, where a card would cover the game.
 */

import { ref, type Directive } from 'vue'
import { supabase } from '../lib/supabase'
import type { PublicProfile } from './useProfile'

export interface CardPlayer {
    /** Without a share code there is no profile, so no card. */
    code: string | null | undefined
    /** Some lists carry only the code. The profile answers with the id. */
    id?: string | null
    name: string
}

/** Long enough that crossing a list on the way elsewhere opens nothing and
 *  asks the server nothing. */
const OPEN_MS = 450
/** Time to travel from the name onto the card. */
const CLOSE_MS = 200

export const profileCard = ref<{ who: CardPlayer & { code: string }, anchor: HTMLElement } | null>(null)

const players = new WeakMap<HTMLElement, CardPlayer>()
let openTimer: ReturnType<typeof setTimeout> | null = null
let closeTimer: ReturnType<typeof setTimeout> | null = null
let waitingOn: HTMLElement | null = null

function stopOpening(): void {
    if (openTimer) clearTimeout(openTimer)
    openTimer = null
    waitingOn = null
}

export function keepProfileCard(): void {
    if (closeTimer) clearTimeout(closeTimer)
    closeTimer = null
}

export function closeProfileCard(): void {
    stopOpening()
    keepProfileCard()
    profileCard.value = null
}

export function leaveProfileCard(): void {
    stopOpening()
    keepProfileCard()
    // Only the card on screen: the next player's may be on its way already.
    closeTimer = setTimeout(() => { closeTimer = null; profileCard.value = null }, CLOSE_MS)
}

function onOver(e: PointerEvent): void {
    if (e.pointerType !== 'mouse') return
    const el = e.currentTarget as HTMLElement
    // The rank shield has its own popover.
    if ((e.target as Element).closest('.badge')) { closeProfileCard(); return }
    const who = players.get(el)
    if (!who?.code) return
    if (profileCard.value?.who.code === who.code) { keepProfileCard(); return }
    if (waitingOn === el) return
    stopOpening()
    waitingOn = el
    openTimer = setTimeout(() => {
        stopOpening()
        // Read again: a list that refreshed meanwhile may show someone else here.
        const now = players.get(el)
        if (!el.isConnected || !now?.code) return
        keepProfileCard()
        profileCard.value = { who: { ...now, code: now.code }, anchor: el }
    }, OPEN_MS)
}

export const vProfileCard: Directive<HTMLElement, CardPlayer> = {
    mounted(el, { value }) {
        players.set(el, value)
        el.addEventListener('pointerover', onOver)
        el.addEventListener('pointerleave', leaveProfileCard)
    },
    updated(el, { value }) {
        players.set(el, value)
    },
    beforeUnmount(el) {
        if (profileCard.value?.anchor === el || waitingOn === el) closeProfileCard()
    },
}

export interface CardFacts {
    profile: PublicProfile | null
    counts: { following: number, followers: number } | null
    /** Null for someone with no games, who ranks nowhere. */
    globalRank: number | null
}

/** public_profile adds up every game a player has, so going back over the same
 *  names does not ask again. */
const FRESH_MS = 60_000
const facts = new Map<string, { at: number, answer: Promise<CardFacts> }>()

async function readFacts(code: string, id: string | null | undefined): Promise<CardFacts> {
    const profile = Promise.resolve(supabase.rpc('public_profile', { p_share_code: code })).then(({ data, error }) => {
        if (error) throw error
        return ((data as PublicProfile[] | null)?.[0]) ?? null
    })
    const counts = (async () => {
        const uid = id ?? (await profile)?.user_id
        if (!uid) return null
        const { data, error } = await supabase.rpc('follow_counts', { p_user: uid })
        return error ? null : (data as NonNullable<CardFacts['counts']>[] | null)?.[0] ?? null
    })()
    const rank = (async () => {
        const { data, error } = await supabase.rpc('profile_rank', { p_share_code: code })
        return error ? null : (data as { global_rank: number | null }[] | null)?.[0]?.global_rank ?? null
    })()
    const [p, c, r] = await Promise.all([profile, counts, rank])
    return { profile: p, counts: c, globalRank: r }
}

export function loadCardFacts(who: CardPlayer & { code: string }): Promise<CardFacts> {
    const hit = facts.get(who.code)
    if (hit && Date.now() - hit.at < FRESH_MS) return hit.answer
    const answer = readFacts(who.code, who.id)
    facts.set(who.code, { at: Date.now(), answer })
    answer.catch(() => { if (facts.get(who.code)?.answer === answer) facts.delete(who.code) })
    return answer
}

/** A follow or unfollow moves both people's numbers. */
export function forgetCardFacts(): void {
    facts.clear()
}
