/**
 * The cup director: runs a Mercy Cup weekend (supabase/mercy-cup-knockout.sql).
 *
 * Each tick reads the cups in play from Postgres, runs the steps that are due
 * (close, invites, seat a round), collects finished tables, and returns when
 * to wake next. It keeps nothing in memory: every step's state lives in
 * Postgres and every step is safe to run twice, so a lost alarm or a crash
 * costs a delay, never a wrong result. The room object hosts it under the
 * reserved name '!cup' and supplies the dependencies.
 */

import { CUP_SEAT_WAIT_MS, CUP_TABLE_MIN, CUP_TABLE_SIZE, CUP_TABLES, cupSchedule, dueSteps, nextWake, seatTables, type CupProgress, type CupSchedule } from './cup'

type Round = 1 | 2 | 3

/** One cup from cup_director_state(). */
export interface DirectorCup {
    id: number
    rehearsal: boolean
    closes_at: string
    closed: boolean
    invites_at: string | null
    invited: boolean
    rounds: { round: Round; starts_at: string; seated: boolean; finished: boolean; checkin_opens_at?: string; seated_at?: string | null; checkin_emails_sent?: boolean }[]
    open_tables: { round: Round; table_no: number; room_code: string }[]
    // Absent until supabase/mercy-cup-follow.sql has run: then no email is due.
    invite_emails_sent?: boolean
    live_emails_sent?: boolean
}

export type EmailKind = 'invite' | 'checkin' | 'live' | 'soon'
export interface DueEmail {
    kind: EmailKind
    round?: Round
    /** Too late to be useful: mark it sent without sending. */
    stale?: boolean
}

/** A "round 1 starts now" email older than this would mislead. */
const LIVE_EMAIL_WINDOW_MS = 30 * 60_000
/** The "starts in 5 minutes" email goes this long before a round starts. */
export const SOON_EMAIL_MS = 5 * 60_000

/** The cup emails due now. Each goes once; one that would arrive too late is skipped. */
export function dueEmails(c: DirectorCup, now: number): DueEmail[] {
    if (c.invite_emails_sent === undefined) return []
    const due: DueEmail[] = []
    if (c.invited && !c.invite_emails_sent) due.push({ kind: 'invite' })
    for (const r of c.rounds) {
        if (r.round === 3 || r.checkin_emails_sent || !r.checkin_opens_at) continue
        if (now >= Date.parse(r.checkin_opens_at)) due.push({ kind: 'checkin', round: r.round, stale: r.seated || now >= Date.parse(r.starts_at) })
    }
    const round1 = c.rounds.find(r => r.round === 1)
    if (!c.live_emails_sent && round1?.seated) {
        const age = round1.seated_at ? now - Date.parse(round1.seated_at) : 0
        due.push({ kind: 'live', stale: age > LIVE_EMAIL_WINDOW_MS })
    }
    return due
}

export interface TableResult {
    user_id: string
    points: number
    wins: number
}

/** What a cup table tells the director about itself. */
export interface TableStatus {
    done: boolean
    results: TableResult[]
}

export interface CupTableInfo {
    cupId: number
    round: Round
    table: number
    /** The seated players, best seed first. */
    roster: string[]
    /** When the table deals: it waits up to CUP_SEAT_WAIT_MS for everyone. */
    startsAt: number
}

export interface DirectorDeps {
    rpc<T = unknown>(fn: string, args?: Record<string, unknown>): Promise<T>
    /** Creates and activates a cup table; resolves to its room code. */
    openTable(info: CupTableInfo): Promise<string>
    tableStatus(roomCode: string): Promise<TableStatus | null>
    /** Remembers which "starts in 5 minutes" emails went, so each goes once. */
    sent: { has(key: string): Promise<boolean>; add(key: string): Promise<void> }
    /** Sends one kind of cup email to these players; resolves to how many went out. */
    sendEmails(cupId: number, kind: EmailKind, rows: unknown[], at: { round: Round; startsAt?: string }): Promise<number>
    now(): number
}

/** The schedule from Postgres once the race has closed, the default before. */
export function scheduleFor(c: DirectorCup): CupSchedule {
    const base = cupSchedule(Date.parse(c.closes_at))
    const start = (round: Round) => {
        const row = c.rounds.find(r => r.round === round)
        return row ? { checkin: Date.parse(row.starts_at), start: Date.parse(row.starts_at) } : base.rounds[round]
    }
    return {
        close: base.close,
        invites: c.invites_at ? Date.parse(c.invites_at) : base.invites,
        rounds: { 1: start(1), 2: start(2), 3: start(3) },
    }
}

export function progressFor(c: DirectorCup): CupProgress {
    return {
        closed: c.closed,
        invited: c.invited,
        seated: c.rounds.filter(r => r.seated).map(r => r.round),
        finished: c.rounds.filter(r => r.finished).map(r => r.round),
    }
}

/** Deal a round's checked-in players into tables and record them. */
export async function seatRound(deps: DirectorDeps, cupId: number, round: Round, startsAt: number): Promise<void> {
    const lineup = await deps.rpc<{ user_id: string; role: string }[]>('cup_lineup', { p_cup: cupId, p_round: round })
    const qualifiers = lineup.filter(l => l.role === 'qualifier').map(l => l.user_id)
    const reserves = lineup.filter(l => l.role === 'reserve').map(l => l.user_id)
    // The final plays even with two: they each won a semi-final. So does a
    // semi-final only two reached, or the cup would end without a champion.
    const min = round === 3 || (round === 2 && lineup.length < CUP_TABLE_MIN) ? 2 : CUP_TABLE_MIN
    const tables = seatTables(qualifiers, reserves, CUP_TABLES[round], CUP_TABLE_SIZE, min)
    const saved: { table_no: number; room_code: string; seats: string[] }[] = []
    for (const [i, roster] of tables.entries()) {
        const code = await deps.openTable({ cupId, round, table: i + 1, roster, startsAt: Math.max(deps.now(), startsAt) })
        saved.push({ table_no: i + 1, room_code: code, seats: roster })
    }
    await deps.rpc('cup_save_tables', { p_cup: cupId, p_round: round, p_tables: saved })
    // Nobody to seat: the round is over before it starts.
    if (!saved.length) await deps.rpc('cup_finish_round', { p_cup: cupId, p_round: round })
}

/** One pass over the cups in play. Resolves to when to wake next, or null for nothing to do. */
export async function directorTick(deps: DirectorDeps): Promise<number | null> {
    const cups = await deps.rpc<DirectorCup[]>('cup_director_state')
    let wake: number | null = null
    const soon = (t: number) => { wake = wake === null ? t : Math.min(wake, t) }

    for (const c of cups) {
        const now = deps.now()
        const schedule = scheduleFor(c)
        const progress = progressFor(c)
        const steps = dueSteps(schedule, progress, now)
        for (const step of steps) {
            if (step === 'close') await deps.rpc('cup_close', { p_cup: c.id })
            else if (step === 'invite') await deps.rpc('cup_send_invites', { p_cup: c.id })
            else {
                const round = Number(step.slice('seat-'.length)) as Round
                await seatRound(deps, c.id, round, schedule.rounds[round].start)
            }
        }
        // A step usually unlocks the next one (close, then invites): look again shortly.
        if (steps.length) soon(now + 5_000)

        for (const e of dueEmails(c, now)) {
            if (!e.stale) {
                const rows = await deps.rpc<unknown[]>('cup_email_batch', { p_cup: c.id, p_kind: e.kind, p_round: e.round ?? null })
                const round = e.round ?? 1
                await deps.sendEmails(c.id, e.kind, rows ?? [], { round, startsAt: c.rounds.find(r => r.round === round)?.starts_at })
            }
            await deps.rpc('cup_mark_emails', { p_cup: c.id, p_kind: e.kind, p_round: e.round ?? null })
        }

        // Wake for the emails that fall between the steps: check-in opening, and 5 minutes before each start.
        for (const r of c.rounds) {
            if (r.checkin_opens_at && !r.checkin_emails_sent && Date.parse(r.checkin_opens_at) > now) soon(Date.parse(r.checkin_opens_at))
        }
        if (c.invite_emails_sent !== undefined) {
            for (const r of c.rounds) {
                if (r.round === 3) continue
                const start = Date.parse(r.starts_at)
                const key = `soon:${c.id}:${r.round}`
                if (now < start - SOON_EMAIL_MS) {
                    soon(start - SOON_EMAIL_MS)
                    continue
                }
                if (await deps.sent.has(key)) continue
                // Once the table has dealt the email can only mislead; the batch is also empty once the round is seated.
                if (!r.seated && now < start + CUP_SEAT_WAIT_MS) {
                    const rows = await deps.rpc<unknown[]>('cup_email_batch', { p_cup: c.id, p_kind: 'checkin', p_round: r.round })
                    await deps.sendEmails(c.id, 'soon', rows ?? [], { round: r.round, startsAt: r.starts_at })
                }
                await deps.sent.add(key)
            }
        }

        // The fast path is the table reporting itself; this catches a report that never arrived.
        for (const t of c.open_tables) {
            const status = await deps.tableStatus(t.room_code)
            if (status?.done) {
                await deps.rpc('cup_save_table_result', { p_cup: c.id, p_round: t.round, p_table: t.table_no, p_room: t.room_code, p_results: status.results })
            }
        }
        if (c.open_tables.length) soon(now + 60_000)

        // Every table reported but the round never finished (a finish call
        // that failed after the last result was saved): finish it now.
        for (const r of c.rounds) {
            if (r.seated && !r.finished && !c.open_tables.some(t => t.round === r.round)) {
                await deps.rpc('cup_finish_round', { p_cup: c.id, p_round: r.round })
                soon(now + 5_000)
            }
        }

        const next = nextWake(schedule, progress, now)
        if (next !== null) soon(next)
    }
    return wake
}
