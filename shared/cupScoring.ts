/**
 * Mercy Cup table scoring, shared by the game server (which totals a cup
 * table's 3 games) and the client (which shows the running totals).
 *
 * The same weights as cup and all-time points (supabase/mercy-cup.sql,
 * frontend/src/utils/badges.ts), without the 25-point daily bonus: a table is
 * scored game by game. A game everyone else left early scores nothing for the
 * result, as everywhere else.
 */

export interface CupGameLine {
    won: boolean
    eliminated: boolean
    cardsPlayed: number
    drawCardsPlayed: number
    biggestStack: number
    mercyCalls: number
}

export function cupGamePoints(l: CupGameLine): number {
    const result = l.cardsPlayed >= 5 ? (l.won ? 100 : 12) : 0
    return result + l.drawCardsPlayed * 2 + l.biggestStack * 3 + l.mercyCalls * 4
}

export interface TableTotal {
    userId: string
    points: number
    wins: number
}

/** Best first: more points, then more wins, then the better seed (earlier in seedOrder). */
export function rankTable(totals: TableTotal[], seedOrder: string[]): TableTotal[] {
    const seed = (id: string) => {
        const i = seedOrder.indexOf(id)
        return i < 0 ? Number.MAX_SAFE_INTEGER : i
    }
    return [...totals].sort((a, b) => b.points - a.points || b.wins - a.wins || seed(a.userId) - seed(b.userId))
}
