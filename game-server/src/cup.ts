import { cupGamePoints, rankTable, type CupGameLine } from '../../shared/cupScoring'

/**
 * Mercy Cup knockout: seating and the weekend schedule. Pure, so the room
 * and the cup director stay thin and these stay testable.
 */

export const CUP_TABLE_SIZE = 5
/** Fewer than this and a table is not worth playing. */
export const CUP_TABLE_MIN = 3
/** Tables per round: round 1 seats 50, the semi-final 20, the final 4. */
export const CUP_TABLES: Record<1 | 2 | 3, number> = { 1: 10, 2: 4, 3: 1 }
/** Games each table plays; total points decide it. */
export const CUP_GAMES = 3
/** How long a table waits for all its players before dealing whoever is there. */
export const CUP_SEAT_WAIT_MS = 3 * 60_000
/** The pause between a table's games. */
export const CUP_BETWEEN_GAMES_MS = 20_000
/** Cup tables play the public table's rules, the ones most players know. */
export const CUP_RULES = 'house'

/**
 * Deal checked-in players into tables. Qualifiers come first in seed order;
 * reserves, in their order, fill the seats left empty and never more. Seeds
 * snake across the tables (1 to 10, then 10 to 1) so the top seeds meet late.
 * Too few players for every table plays fewer tables, none smaller than 3.
 */
export function seatTables(qualifiers: string[], reserves: string[], tables: number, size = CUP_TABLE_SIZE, min = CUP_TABLE_MIN): string[][] {
    const players = [...qualifiers, ...reserves].slice(0, tables * size)
    const count = Math.min(tables, Math.floor(players.length / min))
    if (count < 1) return []
    const out: string[][] = Array.from({ length: count }, () => [])
    players.forEach((id, i) => {
        const lap = Math.floor(i / count)
        const pos = i % count
        out[lap % 2 === 0 ? pos : count - 1 - pos]!.push(id)
    })
    return out
}

const HOUR = 3_600_000
/**
 * The top 50 are fixed this long after the close, so a game played just
 * before it whose result save is still retrying (up to about 15 minutes)
 * counts before the knockout list is drawn.
 */
export const CUP_CLOSE_GRACE_MS = 20 * 60_000

export interface CupRoundTimes {
    checkin: number
    start: number
}

export interface CupSchedule {
    close: number
    invites: number
    rounds: Record<1 | 2 | 3, CupRoundTimes>
}

/**
 * The weekend after a Friday 16:00 UTC close: invites an hour later, round 1
 * Saturday 15:00 UTC, the semi-final Sunday 15:00, the final Sunday 16:00.
 * Check-in opens 30 minutes before each start. The final has no check-in: its
 * four players just won their semi-final.
 */
export function cupSchedule(close: number): CupSchedule {
    return {
        close: close + CUP_CLOSE_GRACE_MS,
        invites: close + HOUR,
        rounds: {
            1: { checkin: close + 22.5 * HOUR, start: close + 23 * HOUR },
            2: { checkin: close + 46.5 * HOUR, start: close + 47 * HOUR },
            3: { checkin: close + 48 * HOUR, start: close + 48 * HOUR },
        },
    }
}

export interface CupProgress {
    closed: boolean
    invited: boolean
    /** Rounds whose tables are dealt. */
    seated: number[]
    /** Rounds whose every table has reported. */
    finished: number[]
}

export type CupStep = 'close' | 'invite' | 'seat-1' | 'seat-2' | 'seat-3'

/** The steps due now, in order. A round is seated only once the one before it has finished. */
export function dueSteps(s: CupSchedule, p: CupProgress, now: number): CupStep[] {
    const steps: CupStep[] = []
    if (now < s.close) return steps
    if (!p.closed) return ['close']
    if (!p.invited && now >= s.invites) steps.push('invite')
    for (const round of [1, 2, 3] as const) {
        if (p.seated.includes(round)) continue
        const ready = round === 1 ? p.invited : p.finished.includes(round - 1)
        if (ready && now >= s.rounds[round].start) steps.push(`seat-${round}`)
        break
    }
    return steps
}

/** When the director should next wake: the earliest scheduled time still ahead. */
export function nextWake(s: CupSchedule, p: CupProgress, now: number): number | null {
    const times = [s.close, s.invites, s.rounds[1].start, s.rounds[2].start, s.rounds[3].start].filter(t => t > now)
    if (p.finished.includes(3)) return null
    return times.length ? Math.min(...times) : now + 5 * 60_000
}

/** A cup table's running totals across its games. */
export interface CupSeries {
    played: number
    totals: Record<string, { points: number; wins: number }>
    done: boolean
    /** startedAt of the last game counted, so a game is never counted twice. */
    lastGame?: number
    /** The final order, kept so the director reads exactly what the table reported. */
    results?: { user_id: string; points: number; wins: number }[]
    /** Everyone dealt into at least one game: only they take a place. */
    dealt?: string[]
    /** Players dealt into game 1 and the turns played in it: voting closes once each has had a turn. */
    firstDealt?: number
    firstTurns?: number
}

/** Viewers vote until every player dealt into game 1 has had a turn. */
export function votingOpen(series: CupSeries): boolean {
    if (series.played > 0) return false
    if (series.firstDealt === undefined) return true
    return (series.firstTurns ?? 0) < series.firstDealt
}

/** Viewers backing each seated player. */
export function tallyVotes(votes: Record<string, string>, roster: string[]): Record<string, number> {
    const out: Record<string, number> = Object.fromEntries(roster.map(id => [id, 0]))
    for (const pick of Object.values(votes)) if (pick in out) out[pick]!++
    return out
}

export function newSeries(roster: string[]): CupSeries {
    return { played: 0, totals: Object.fromEntries(roster.map(id => [id, { points: 0, wins: 0 }])), done: false }
}

/** Adds one game. A seated player who was not dealt in scores nothing for it. */
export function addGame(series: CupSeries, lines: Record<string, CupGameLine>): CupSeries {
    const totals = { ...series.totals }
    for (const [id, l] of Object.entries(lines)) {
        const t = totals[id] ?? { points: 0, wins: 0 }
        totals[id] = { points: t.points + cupGamePoints(l), wins: t.wins + (l.won ? 1 : 0) }
    }
    return { ...series, played: series.played + 1, totals, dealt: [...new Set([...(series.dealt ?? []), ...Object.keys(lines)])] }
}

/**
 * The table's result, best first. Only players who were dealt a game rank;
 * when no game could be dealt (fewer than two came), the ones who came do.
 * Everyone else takes no place, so they go out and win nothing.
 */
export function seriesResults(series: CupSeries, roster: string[], present: string[] = []): { user_id: string; points: number; wins: number }[] {
    const ranked = roster.filter(id => (series.played === 0 ? present : series.dealt ?? []).includes(id))
    const totals = ranked.map(id => ({ userId: id, ...(series.totals[id] ?? { points: 0, wins: 0 }) }))
    return rankTable(totals, ranked).map(t => ({ user_id: t.userId, points: t.points, wins: t.wins }))
}
