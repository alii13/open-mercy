import type { Card } from '../types/card'
import { getDrawValue } from '@engine'

/** The table read from your seat: who plays before you, after you, and everyone after you in play order. */
export interface TurnRing {
    prevId: string | null
    nextId: string | null
    order: string[]
}

export function turnRing(
    players: { user_id: string; seat_order: number }[],
    meId: string,
    eliminated: Set<string>,
    direction: 1 | -1,
): TurnRing {
    const live = [...players].sort((a, b) => a.seat_order - b.seat_order).filter(p => p.user_id === meId || !eliminated.has(p.user_id))
    const at = live.findIndex(p => p.user_id === meId)
    if (at === -1 || live.length < 2) return { prevId: null, nextId: null, order: [] }
    const n = live.length
    const order = Array.from({ length: n - 1 }, (_, i) => live[(((at + direction * (i + 1)) % n) + n) % n]!.user_id)
    return { prevId: order[order.length - 1]!, nextId: order[0]!, order }
}

export type Aim =
    | { kind: 'draw'; targetId: string; amount: number }
    | { kind: 'skip'; targetId: string }
    | { kind: 'reverse'; targetId: string }
    | { kind: 'roulette'; targetId: string }
    | { kind: 'skipAll' }

/**
 * Who the card hits if you play it now. A reverse names who plays next once it lands.
 * `seatedPlayers` counts everyone dealt in, knocked out or not: the engine's
 * two-player reverse rule (handleReverse) counts seats, not survivors.
 */
export function aimFor(card: Card, ring: TurnRing, seatedPlayers: number, drawStack: number): Aim | null {
    const { nextId, prevId } = ring
    if (!nextId || !prevId) return null
    switch (card.type) {
        case 'draw2':
        case 'draw4':
        case 'draw6':
        case 'draw10':
            return { kind: 'draw', targetId: nextId, amount: drawStack + getDrawValue(card) }
        case 'wildReverseDraw4':
            return { kind: 'draw', targetId: prevId, amount: drawStack + getDrawValue(card) }
        case 'skip':
            return { kind: 'skip', targetId: nextId }
        case 'reverse':
            return seatedPlayers === 2 ? { kind: 'skip', targetId: nextId } : { kind: 'reverse', targetId: prevId }
        case 'wildColorRoulette':
            return { kind: 'roulette', targetId: nextId }
        case 'skipEveryone':
            return { kind: 'skipAll' }
        default:
            return null
    }
}

export interface AimCopy {
    /** The line under the lifted card, or the tag over a hovered one. */
    card: string
    /** What the target's seat says while you aim at it. */
    seat: string | null
    /** Red for a punishment; a reverse only changes who goes next. */
    hostile: boolean
}

/** Worded so it stays true when the target stacks the draw onto someone else. */
export function aimCopy(aim: Aim, name: string): AimCopy {
    switch (aim.kind) {
        case 'draw': return { card: `+${aim.amount} GOES TO ${name}`, seat: `+${aim.amount} INCOMING`, hostile: true }
        case 'skip': return { card: `SKIPS ${name}`, seat: 'SKIPPED', hostile: true }
        case 'roulette': return { card: `ROULETTE FOR ${name}`, seat: 'ROULETTE', hostile: true }
        case 'reverse': return { card: `${name} GOES NEXT`, seat: 'GOES NEXT', hostile: false }
        case 'skipAll': return { card: 'SKIPS EVERYONE', seat: null, hostile: true }
    }
}

/** The seats a header row has room for: all of them, or `size` centred on you in seat order. */
export function seatWindow(seatOrder: string[], meId: string, size: number): { shown: string[]; hidden: string[] } {
    const n = seatOrder.length
    const at = seatOrder.indexOf(meId)
    if (n <= size || at === -1) return { shown: seatOrder, hidden: [] }
    const half = Math.floor(size / 2)
    const shown = Array.from({ length: size }, (_, i) => seatOrder[(((at - half + i) % n) + n) % n]!)
    return { shown, hidden: seatOrder.filter(id => !shown.includes(id)) }
}
