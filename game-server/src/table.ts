/**
 * A player's own table (supabase/player-tables.sql): a private room whose code
 * never changes, opened whenever somebody comes to its link. Pure decisions
 * live here; the room object stores the results and makes the calls.
 */

export interface TableInfo {
    /** The link's last part: open-mercy.com/t/<slug>. */
    slug: string
    hostName: string
}

/** What open_table answers (supabase/player-tables.sql). */
export interface TableRow {
    host: string
    host_name: string
    slug: string
    code: string
    slot: number | null
    mode: string
    blocked: boolean
}

/** How long a game may stand with nobody connected before the table counts as left. */
export const TABLE_STALE_MS = 60_000

/**
 * Whether opening the table clears what is on it: when the people it remembers
 * have gone, so a visitor finds a table and not an old result, and when the
 * host wants the table back while others still look at a finished game.
 */
export function clearsTable(input: {
    phase: 'lobby' | 'playing' | 'finished'
    connected: number
    byHost: boolean
    /** Since the last person's socket closed; Infinity when the room no longer remembers. */
    goneFor: number
}): boolean {
    if (input.connected > 0) return input.byHost && input.phase === 'finished'
    return input.phase !== 'playing' || input.goneFor >= TABLE_STALE_MS
}

/** Friends the room has told the host about, and friends playing bots until the host comes. */
export interface TableGuests {
    told: string[]
    waiting: string[]
}

export const noGuests = (): TableGuests => ({ told: [], waiting: [] })

const without = (ids: string[], id: string) => ids.filter((x) => x !== id)

/** `hostHere`: the host was connected before this. */
export function someoneSat(guests: TableGuests, userId: string, at: { isHost: boolean; hostHere: boolean }): {
    guests: TableGuests
    tellHost: boolean
    /** The host is here now, so what they were told is over. */
    hostMet: boolean
    callBack: string[]
} {
    if (at.isHost) return { guests: noGuests(), tellHost: false, hostMet: guests.told.length > 0, callBack: guests.waiting }
    const waiting = without(guests.waiting, userId)
    const tellHost = !at.hostHere && !guests.told.includes(userId)
    return { guests: { told: tellHost ? [...guests.told, userId] : guests.told, waiting }, tellHost, hostMet: false, callBack: [] }
}

/** `back`: gone to play bots, and wants to hear when the host sits down. */
export function guestLeft(guests: TableGuests, userId: string, at: { back: boolean; hostHere: boolean }): {
    guests: TableGuests
    /** The host was told this friend is here, and they no longer are. */
    takeBack: boolean
} {
    if (guests.waiting.includes(userId)) return { guests, takeBack: false }
    if (at.back && !at.hostHere) return { guests: { ...guests, waiting: [...guests.waiting, userId] }, takeBack: false }
    return { guests: { ...guests, told: without(guests.told, userId) }, takeBack: guests.told.includes(userId) }
}

/**
 * Runs calls one after another. "Maya left" must never reach the database
 * before "Maya came", or the host is told about a friend who has gone.
 */
export function inOrder(): <T>(call: () => Promise<T>) => Promise<T> {
    let last: Promise<unknown> = Promise.resolve()
    return (call) => {
        const run = last.then(call)
        last = run.catch(() => {})
        return run
    }
}
