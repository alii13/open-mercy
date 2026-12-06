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
    footnote: string
}

const num = (n: number) => n.toLocaleString('en-US')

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
                ? 'You made the top 50. The knockout is this weekend'
                : rank
                    ? `You finished #${rank} of ${num(cup.players)}. The top 50 play this weekend`
                    : 'players this week. The top 50 play this weekend',
            progress: null,
            footnote: '',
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
            footnote: 'Every game you finish counts. Once 50 players pass the bar, it rises every hour.',
        }
    }

    const footnote = cup.next_rise_at
        ? `The bar rises in ${shortCountdown(Date.parse(cup.next_rise_at) - now)}`
        : 'The bar stays put until the close'

    if (rank && mine >= cup.bar) {
        return { closed: false, hero: `#${rank}`, heroLabel: `You're in, ${num(mine - cup.bar)} above the bar`, progress: null, footnote }
    }
    return {
        closed: false,
        hero: rank ? `#${rank}` : num(cup.bar),
        heroLabel: rank ? `${num(cup.bar - mine)} to get in at ${num(cup.bar)}` : 'points to get in. Every game counts',
        progress: null,
        footnote,
    }
}

const medals = import.meta.glob('../assets/cup-medals/mercy-cup-*-gold.png', { eager: true, import: 'default' }) as Record<string, string>

/** The gold medal render for a cup, or null until that cup's medal is rendered. */
export function cupMedal(id: number): string | null {
    return medals[`../assets/cup-medals/mercy-cup-${id}-gold.png`] ?? null
}

/** "Fri 9:30 PM" in the viewer's own time zone. */
export function cupTime(iso: string): string {
    return new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso))
}
