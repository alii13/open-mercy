/**
 * The Mercy Cup race (supabase/mercy-cup.sql): what the lobby card says.
 */

/** One row of current_cup(). */
export interface CupRow {
    id: number
    starts_at: string
    closes_at: string
    start_bar: number
    bar: number
    /** True once 50 players have passed the starting bar: from then on it rises hourly. */
    bar_live: boolean
    next_rise_at: string | null
    players: number
    above_bar: number
    my_rank: number | null
    my_points: number | null
}

/** One row of cup_leaderboard(). */
export interface CupBoardRow {
    rank: number
    user_id: string | null
    username: string
    share_code: string | null
    country: string | null
    skin: string | null
    points: number
    games: number
    is_me: boolean
}

export const CUP_SPOTS = 50

export interface CupCard {
    closed: boolean
    hero: string
    heroLabel: string
    /** Your points against the starting bar, shown until the bar starts to rise. */
    progress: { mine: number; target: number; label: string } | null
}

const num = (n: number) => n.toLocaleString('en-US')

const pad2 = (n: number) => String(n).padStart(2, '0')

/** The cup's live clock: 10:42:48 under a day, 3d 19h 11m above. */
export function cupClock(ms: number): string {
    const s = Math.max(0, Math.floor(ms / 1000))
    const d = Math.floor(s / 86_400)
    const h = Math.floor((s % 86_400) / 3600)
    const m = Math.floor((s % 3600) / 60)
    return d > 0 ? `${d}d ${pad2(h)}h ${pad2(m)}m` : `${pad2(h)}:${pad2(m)}:${pad2(s % 60)}`
}

/**
 * Hours after the race closes that each knockout round starts. Mirrors the
 * cup_rounds rows mercy-cup-knockout.sql inserts at the close (23, 47, 48).
 */
export const CUP_ROUNDS: { name: string; label: string; hours: number; players: number }[] = [
    { name: 'Round 1', label: 'Round 1 starts in', hours: 23, players: 50 },
    { name: 'Semi-final', label: 'Semi-final starts in', hours: 47, players: 20 },
    { name: 'Final', label: 'Final starts in', hours: 48, players: 4 },
]

/** The device-local flag that retires a cup's popup: shown, or opened by hand, once per cup. */
export function cupAnnouncedKey(cupId: number): string {
    return `cupAnnounced:${cupId}`
}

/** Cups whose rounds moved after the close: hours after the close for each round, as in cup_rounds. */
const CUP_MOVED_HOURS: Record<number, number[]> = { 1: [23, 50, 51] }

/** A cup's rounds, with the hours of any round that moved. */
export function cupRounds(cupId: number): typeof CUP_ROUNDS {
    const moved = CUP_MOVED_HOURS[cupId]
    return moved ? CUP_ROUNDS.map((r, i) => ({ ...r, hours: moved[i] ?? r.hours })) : CUP_ROUNDS
}

/** What the cup card counts down to now: the close, then each round; null once the final starts. */
export function cupCountdown(closesAt: string, now: number, cupId: number): { label: string; at: number } | null {
    const close = Date.parse(closesAt)
    if (now < close) return { label: 'Closes in', at: close }
    for (const r of cupRounds(cupId)) {
        const at = close + r.hours * 3_600_000
        if (now < at) return { label: r.label, at }
    }
    return null
}

/** Minutes and seconds, for a wait of under an hour. */
export function shortCountdown(ms: number): string {
    const total = Math.max(0, Math.floor(ms / 1000))
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

export function cupCard(cup: CupRow, now: number): CupCard {
    const mine = cup.my_points ?? 0
    const rank = cup.my_rank

    if (now >= Date.parse(cup.closes_at)) {
        const inTop = rank !== null && rank <= CUP_SPOTS
        return {
            closed: true,
            hero: rank ? `#${rank}` : num(cup.players),
            heroLabel: inTop
                ? 'You made the top 50'
                : rank
                    ? `You finished #${rank} of ${num(cup.players)}. The top 50 play this weekend`
                    : 'players this week. The top 50 play this weekend',
            progress: null,
        }
    }

    if (!cup.bar_live) {
        const gap = cup.start_bar - mine
        return {
            closed: false,
            hero: String(Math.max(0, CUP_SPOTS - cup.above_bar)),
            heroLabel: 'spots left of 50',
            progress: {
                mine,
                target: cup.start_bar,
                label: gap > 0 ? `${num(gap)} to get in at ${num(cup.start_bar)}` : `You're in at ${num(cup.start_bar)}`,
            },
        }
    }

    if (rank && mine >= cup.bar) {
        return { closed: false, hero: `#${rank}`, heroLabel: `You're in, ${num(mine - cup.bar)} above the bar`, progress: null }
    }
    return {
        closed: false,
        hero: rank ? `#${rank}` : num(cup.bar),
        heroLabel: rank ? `${num(cup.bar - mine)} to get in at ${num(cup.bar)}` : 'points to get in. Every game counts',
        progress: null,
    }
}

const medals = import.meta.glob('../assets/cup-medals/mercy-cup-*.png', { eager: true, import: 'default' }) as Record<string, string>

export type MedalTier = 'gold' | 'silver' | 'bronze'
export const TIER_BY_PLACE: Record<number, MedalTier> = { 1: 'gold', 2: 'silver', 3: 'bronze' }

/** A cup's medal render (192 px, or 512 for the reveal), or null until that cup's medal is rendered. */
export function cupMedal(id: number, tier: MedalTier = 'gold', big = false): string | null {
    return medals[`../assets/cup-medals/mercy-cup-${id}-${tier}${big ? '@512' : ''}.png`] ?? null
}

/** "Mercy Cup #1 champion", the line a medal stands for. */
export function medalTitle(cupId: number, place: number): string {
    return place === 1 ? `Mercy Cup #${cupId} champion` : place === 2 ? `Mercy Cup #${cupId}, 2nd` : `Mercy Cup #${cupId}, 3rd`
}

/** The medal a player shows beside their name: best place, then the latest cup. Same order as cup_medals_for. */
export function bestMedal<T extends { cup_id: number; place: number; show?: boolean }>(medals: T[]): T | null {
    return medals
        .filter(m => m.show !== false)
        .reduce<T | null>((best, m) => (!best || m.place < best.place || (m.place === best.place && m.cup_id > best.cup_id) ? m : best), null)
}

/** The cup the lobby announces: the next one, from before it opens until its race closes (upcoming_cup). */
export type UpcomingCup = Pick<CupRow, 'id' | 'starts_at' | 'closes_at' | 'start_bar'>

const UTC_MONTH = new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' })

/** "14 TO 20 DEC 2026": the cup's week, Monday to the final on Sunday, in UTC like the cup itself. */
export function cupWeekLabel(startsAt: string): string {
    const start = new Date(startsAt)
    const end = new Date(start.getTime() + 6 * 86_400_000)
    const month = (d: Date) => UTC_MONTH.format(d).toUpperCase()
    const from = start.getUTCMonth() === end.getUTCMonth() ? `${start.getUTCDate()}` : `${start.getUTCDate()} ${month(start)}`
    return `${from} TO ${end.getUTCDate()} ${month(end)} ${end.getUTCFullYear()}`
}

/** The final's winner, or null until the final has a result. */
export function cupChampion(board: KnockoutBoard): string | null {
    return board.tables.find(t => t.round === 3)?.players.find(p => p.place === 1)?.username ?? null
}

/** "Fri 9:30 PM" in the viewer's own time zone. */
export function cupTime(iso: string): string {
    return new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso))
}

/** How many from each table reach the next round. A semi-final played at one
 *  table sends its top 2, so the final has two players (cup_finish_round). */
export function goesThrough(round: 1 | 2 | 3, tablesInRound: number): number {
    if (round === 1) return 2
    if (round === 2) return tablesInRound === 1 ? 2 : 1
    return 0
}

/** A one-off schedule change, shown on the knockout tab until the semi-final is dealt. */
export const CUP_MOVED_NOTE: Record<number, string> = {
    1: 'The semi-final and final moved 3 hours later.',
}

/** "15:00 UTC": the same moment for everyone, shown beside the viewer's own time. */
export function utcTime(iso: string): string {
    return `${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' }).format(new Date(iso))} UTC`
}

/** The viewer's offset as "UTC+5:30", "UTC-5" or "UTC", from Date#getTimezoneOffset (minutes behind UTC). */
export function utcLabel(offsetMinutes: number): string {
    if (offsetMinutes === 0) return 'UTC'
    const ahead = -offsetMinutes
    const abs = Math.abs(ahead)
    const mins = abs % 60
    return `UTC${ahead > 0 ? '+' : '-'}${Math.floor(abs / 60)}${mins ? `:${String(mins).padStart(2, '0')}` : ''}`
}

/** One row of my_cup_knockout(): the player's latest round this week. */
export interface KnockoutRow {
    cup_id: number
    round: 1 | 2 | 3
    role: 'qualifier' | 'reserve'
    seed: number
    status: 'invited' | 'removed' | 'seated' | 'no_show' | 'through' | 'out'
    checked_in: boolean
    checkin_opens_at: string
    starts_at: string
    round_seated: boolean
    table_no: number | null
    room_code: string | null
    points: number | null
    wins: number | null
    place: number | null
    registered: boolean
}

export interface KnockoutCard {
    eyebrow: string
    title: string
    /** A big number with its label, when there is one: the check-in clock. */
    hero: string | null
    heroLabel: string
    line: string
    action: 'check-in' | 'register' | 'go-to-table' | null
    actionLabel: string
}

const ROUND_NAME: Record<1 | 2 | 3, string> = { 1: 'ROUND 1', 2: 'SEMI-FINAL', 3: 'FINAL' }
const NEXT_STAGE: Record<1 | 2 | 3, string> = { 1: 'the knockout', 2: 'the semi-final', 3: 'the final' }

function ordinal(n: number): string {
    const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'
    return `${n}${s}`
}

/** What the lobby's cup card says once the player has a place in the knockout. */
export function knockoutCard(k: KnockoutRow, now: number): KnockoutCard {
    const round = ROUND_NAME[k.round]
    const reserve = k.role === 'reserve'
    const base = { hero: null, heroLabel: '', action: null, actionLabel: '' } as const
    const reserveNo = k.round === 1 ? k.seed - 50 : k.seed

    if (k.status === 'seated') {
        if (k.place !== null) {
            return { ...base, eyebrow: `${round} · TABLE ${k.table_no}`, title: `${ordinal(k.place)} at your table with ${num(k.points ?? 0)} points`, line: 'Waiting for the other tables to finish.' }
        }
        return { ...base, eyebrow: `${round} · TABLE ${k.table_no}`, title: 'Your table is ready', line: 'Three games. Total points decide it.', action: 'go-to-table', actionLabel: 'GO TO MY TABLE' }
    }
    if (k.status === 'out' && k.place === null) {
        return { ...base, eyebrow: round, title: "You weren't dealt in at your table", line: `Only players at the table when it deals take a place. Mercy Cup #${k.cup_id + 1} starts Monday.` }
    }
    if (k.status === 'out' && k.round === 3 && k.place !== null && k.place <= 3) {
        const hours = [0, 24, 12, 6][k.place]
        return { ...base, eyebrow: 'FINAL', title: k.place === 1 ? `You won Mercy Cup #${k.cup_id}` : `You finished ${ordinal(k.place)} in the final`, line: `Your prize is ${hours} hours of 2x points. Start it any time in the 14 days after the final.` }
    }
    if (k.status === 'out') {
        return { ...base, eyebrow: round, title: k.round === 3 ? `You finished ${ordinal(k.place ?? 4)} in the final` : `Out, ${ordinal(k.place ?? 0)} at your table`, line: `${num(k.points ?? 0)} points in three games. Mercy Cup #${k.cup_id + 1} starts Monday.` }
    }
    if (k.status === 'no_show') {
        return reserve && k.checked_in
            ? { ...base, eyebrow: round, title: 'All the qualifiers showed up. Thanks for standing by.', line: `Mercy Cup #${k.cup_id + 1} starts Monday.` }
            : { ...base, eyebrow: `${round} · CHECK-IN CLOSED`, title: 'You missed check-in', line: reserve ? 'The seats went to the reserves who checked in.' : 'Your seat went to a reserve.' }
    }

    // Invited: waiting for check-in, checking in, or checked in.
    const opens = Date.parse(k.checkin_opens_at)
    const starts = Date.parse(k.starts_at)
    const title = reserve ? `You're reserve #${reserveNo} for ${NEXT_STAGE[k.round]}` : `You're in ${NEXT_STAGE[k.round]}`
    if (k.round === 3) {
        return { ...base, eyebrow: `${round} · ${cupTime(k.starts_at)}`, title, line: 'Your seat is held. No check-in for the final.' }
    }
    if (!k.registered) {
        return { ...base, eyebrow: `${round} · ${cupTime(k.starts_at)}`, title, line: 'Cup tables are for registered players. Register before check-in closes to keep your seat.', action: 'register', actionLabel: 'REGISTER' }
    }
    if (k.checked_in) {
        return { ...base, eyebrow: `${round} · ${cupTime(k.starts_at)}`, title: "You're checked in", line: reserve ? "If a qualifier doesn't show, the seat is yours." : `Your table is set at ${cupTime(k.starts_at)}.` }
    }
    if (now < opens) {
        return { ...base, eyebrow: `${round} · ${cupTime(k.starts_at)}`, title, line: `Check-in opens ${cupTime(k.checkin_opens_at)}. Miss it and your seat goes to a reserve.` }
    }
    return {
        eyebrow: `${round} · ${cupTime(k.starts_at)}`,
        title,
        hero: shortCountdown(starts - now),
        heroLabel: 'left to check in',
        line: reserve ? 'Empty seats go to reserves in order.' : 'Miss it and your seat goes to a reserve.',
        action: 'check-in',
        actionLabel: reserve ? 'CHECK IN AS RESERVE' : 'CHECK IN',
    }
}

/** cup_knockout_board(): the weekend's rounds and tables. */
export interface KnockoutBoard {
    rounds: { round: 1 | 2 | 3; starts_at: string; seated: boolean; finished: boolean }[]
    tables: {
        round: 1 | 2 | 3
        table_no: number
        room_code: string
        finished: boolean
        players: { user_id: string; username: string; share_code: string | null; country: string | null; seed: number; points: number | null; wins: number | null; place: number | null }[]
    }[]
}

/** A cup table right now, from the game server's /cup/live. */
export interface LiveTable {
    done: boolean
    game: number
    playing: boolean
    totals: { userId: string; points: number; wins: number }[]
    watching: number
    votes: Record<string, number>
    votingOpen: boolean
}

/** The round being played or about to be: the latest one seated, else round 1. */
export function liveRound(board: KnockoutBoard): 1 | 2 | 3 {
    const seated = board.rounds.filter(r => r.seated)
    return (seated.length ? seated[seated.length - 1]!.round : 1)
}

/** One row of cup_timeline() (supabase/mercy-cup-timeline.sql), newest first. */
export interface CupMoment {
    kind: 'in' | 'lead' | 'bar' | 'full'
    user_id: string | null
    username: string | null
    share_code: string | null
    value: number | null
    at: string
    /** Every moment in the cup so far, for "See all". */
    total: number
}

/** A timeline line: the player (bold), what happened, and its tag. */
export function cupMomentText(m: CupMoment): { name: string | null; text: string; tag: string } {
    const v = m.value ?? 0
    switch (m.kind) {
        case 'in':
            // value is how many had passed the bar at that moment: while that is
            // 50 or fewer, it is the spot they took.
            return v > 0 && v <= CUP_SPOTS
                ? { name: m.username, text: `took spot #${v}`, tag: 'TOP 50' }
                : { name: m.username, text: 'passed the bar', tag: 'IN' }
        case 'lead':
            return { name: m.username, text: 'took the lead', tag: '#1' }
        case 'bar':
            return { name: null, text: `The bar rose to ${num(v)}`, tag: 'BAR' }
        case 'full':
            return { name: null, text: `50 players passed ${num(v)}. The bar starts rising`, tag: 'BAR' }
    }
}

const WEEKDAY = new Intl.DateTimeFormat('en-US', { weekday: 'short' })

/** "just now", "2m ago", "3h ago", then the weekday once it is a day old. */
export function momentAgo(at: string, now: number): string {
    const ms = now - Date.parse(at)
    if (ms < 60_000) return 'just now'
    if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m ago`
    if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)}h ago`
    return WEEKDAY.format(new Date(at))
}

/** The timeline with a pushed moment on top, counted in the total; unchanged if it is already there. */
export function withLiveMoment(prev: CupMoment[], m: Omit<CupMoment, 'total'>): CupMoment[] {
    if (prev.some(x => x.kind === m.kind && x.at === m.at && x.user_id === m.user_id)) return prev
    return [{ ...m, total: (prev[0]?.total ?? prev.length) + 1 }, ...prev]
}
