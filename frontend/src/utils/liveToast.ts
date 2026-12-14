/**
 * Live toasts: one at a time, over the lobby and the boards, for things that
 * just happened to other players. The words live here; LiveToast.vue draws
 * them and runs the clock.
 *
 * A new kind of event needs a builder that returns a LiveToast. Its zone picks
 * the colour of the drain line, so the cup reads gold and a friend yellow.
 */

import { CUP_SPOTS, type CupMoment } from './cup'

export type ToastZone = 'cup' | 'chat'

export interface ToastFace { uid: string; name: string }

/** Where a tap on the toast goes. */
export type ToastTarget = 'cup' | 'chats' | { friend: string }

export interface LiveToast {
    zone: ToastZone
    /** The number that leads the toast, at hero size. */
    spot: number | null
    title: string
    /** Stressed opening of the second line, or null. */
    lead: string | null
    line: string
    /** Only the reader's own news glows. */
    glow: boolean
    ms: number
    /** Cup arrivals close together merge into one toast; null for anything that must stand alone. */
    arrivals: { names: string[]; gap: number } | null
    /** Faces lead the toast instead of a number. */
    faces?: ToastFace[]
    /** Messages from this friend merge into one toast showing the newest. */
    chatFrom?: string | null
    /** Absent means the cup standings. */
    target?: ToastTarget
}

export const TOAST_MS = 6_000
export const OWN_TOAST_MS = 10_000
/** Spots that fill this close to the toast on screen join it instead of queueing. */
export const MERGE_MS = 6_000
/** From here down the count of spots left is the news. */
const LAST_SPOTS = 5

const num = (n: number) => n.toLocaleString('en-US')

function arrivalsTitle(names: string[], spot: number): string {
    const [newest, ...rest] = names
    if (rest.length === 0) return spot === CUP_SPOTS ? `${newest} took the last spot` : `${newest} is in`
    if (rest.length === 1) return `${newest} and ${rest[0]} are in`
    return `${newest} and ${rest.length} others are in`
}

/** names is newest first; gap is what the reader still needs to get in, 0 once they are in. */
function cupArrivals(names: string[], spot: number, gap: number): LiveToast {
    const left = CUP_SPOTS - spot
    const base = { zone: 'cup' as const, spot, title: arrivalsTitle(names, spot), glow: false, ms: TOAST_MS, arrivals: { names, gap } }
    if (left === 0) return { ...base, lead: null, line: `All ${CUP_SPOTS} spots are taken` }
    if (left <= LAST_SPOTS) {
        return { ...base, lead: `${left} ${left === 1 ? 'spot' : 'spots'} left.`, line: gap > 0 ? `You need ${num(gap)}.` : '' }
    }
    return { ...base, lead: null, line: `${left} spots left in the Mercy Cup` }
}

/** barLive: all 50 spots are taken and the bar already rises every hour. */
export function cupYouIn(spot: number | null, barLive: boolean): LiveToast {
    return {
        zone: 'cup',
        spot,
        title: "You're in the Mercy Cup",
        lead: null,
        line: barLive
            ? 'The bar rises every hour, so keep playing to stay in.'
            : `Keep playing. Once all ${CUP_SPOTS} spots fill, the bar starts to rise.`,
        glow: true,
        ms: OWN_TOAST_MS,
        arrivals: null,
    }
}

/** The toast for a live cup moment, or null when it fills no spot. */
export function toastForMoment(
    m: Pick<CupMoment, 'kind' | 'user_id' | 'username' | 'value'>,
    me: string | null,
    gap: number,
): LiveToast | null {
    const v = m.value ?? 0
    if (m.kind === 'full') {
        return {
            zone: 'cup',
            spot: CUP_SPOTS,
            title: `All ${CUP_SPOTS} spots are taken`,
            lead: null,
            line: `Now each new player in pushes the ${CUP_SPOTS}th out. The bar is ${num(v)}.`,
            glow: false,
            ms: TOAST_MS,
            arrivals: null,
        }
    }
    // Past 50 the race has no spot to fill: the bar moves instead.
    if (m.kind !== 'in' || v < 1 || v > CUP_SPOTS) return null
    // An 'in' that fills spot 1 to 50 happens before the bar starts rising.
    if (me && m.user_id === me) return cupYouIn(v, false)
    return cupArrivals([m.username ?? 'A player'], v, gap)
}

function merge(onto: LiveToast, next: LiveToast): LiveToast | null {
    if (onto.chatFrom && onto.chatFrom === next.chatFrom) return next
    if (!onto.arrivals || !next.arrivals) return null
    return cupArrivals([...next.arrivals.names, ...onto.arrivals.names], Math.max(onto.spot ?? 0, next.spot ?? 0), next.arrivals.gap)
}

export interface ToastQueue {
    current: LiveToast | null
    /** When current went up, or last took a merge. */
    shownAt: number
    waiting: LiveToast[]
}

export const emptyQueue = (): ToastQueue => ({ current: null, shownAt: 0, waiting: [] })

export function enqueue(q: ToastQueue, t: LiveToast, now: number): ToastQueue {
    if (!q.current) return { current: t, shownAt: now, waiting: q.waiting }
    if (now - q.shownAt < MERGE_MS) {
        const merged = merge(q.current, t)
        if (merged) return { ...q, current: merged, shownAt: now }
    }
    const last = q.waiting[q.waiting.length - 1]
    const mergedLast = last && merge(last, t)
    if (mergedLast) return { ...q, waiting: [...q.waiting.slice(0, -1), mergedLast] }
    return { ...q, waiting: [...q.waiting, t] }
}

/** The toast on screen is done: show the next one. */
export function advance(q: ToastQueue, now: number): ToastQueue {
    const [next = null, ...rest] = q.waiting
    return { current: next, shownAt: now, waiting: rest }
}

/** A friend's message, shown while you are in the lobby but not in that chat. */
export function chatToast(from: ToastFace, body: string, kind: 'text' | 'invite'): LiveToast {
    return {
        zone: 'chat',
        spot: null,
        title: from.name,
        lead: null,
        line: kind === 'invite' ? 'Sent you a room invite' : body,
        glow: false,
        ms: TOAST_MS,
        arrivals: null,
        faces: [from],
        chatFrom: from.uid,
        target: { friend: from.uid },
    }
}

/** Messages that came in during a game, in one toast when it ends. */
export function chatCatchUp(count: number, from: ToastFace[]): LiveToast {
    const names = from.map(f => f.name)
    const who = names.length <= 2 ? names.join(' and ') : `${names[0]}, ${names[1]} and ${names.length - 2} more`
    return {
        zone: 'chat',
        spot: null,
        title: `${count} new ${count === 1 ? 'message' : 'messages'}`,
        lead: null,
        line: `From ${who} while you played`,
        glow: false,
        ms: TOAST_MS,
        arrivals: null,
        faces: from.slice(0, 2),
        chatFrom: null,
        target: from.length === 1 && from[0] ? { friend: from[0].uid } : 'chats',
    }
}
