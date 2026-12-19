import { describe, expect, it } from 'vitest'
import { directorTick, type DirectorCup, type DirectorDeps } from './cupDirector'
import { CUP_CLOSE_GRACE_MS } from './cup'

const close = Date.parse('2026-12-25T16:00:00Z')
const round1 = close + 23 * 3_600_000

function fakeDeps(cups: DirectorCup[], over: Partial<DirectorDeps> & { lineup?: { user_id: string; role: string }[] } = {}) {
    const calls: { fn: string; args?: Record<string, unknown> }[] = []
    const opened: { roster: string[]; table: number }[] = []
    const deps: DirectorDeps = {
        async rpc<T>(fn: string, args?: Record<string, unknown>) {
            calls.push({ fn, args })
            if (fn === 'cup_director_state') return cups as T
            if (fn === 'cup_lineup') return (over.lineup ?? []) as T
            return null as T
        },
        async openTable(info) {
            opened.push({ roster: info.roster, table: info.table })
            return `ROOM${info.table}`
        },
        async tableStatus() { return null },
        async sendEmails() { return 0 },
        sent: (() => { const keys = new Set<string>(); return { has: async (k: string) => keys.has(k), add: async (k: string) => { keys.add(k) } } })(),
        now: () => round1,
        ...over,
    }
    return { deps, calls, opened }
}

const cup = (over: Partial<DirectorCup> = {}): DirectorCup => ({
    id: 1,
    rehearsal: false,
    closes_at: new Date(close).toISOString(),
    closed: true,
    invites_at: new Date(close + 3_600_000).toISOString(),
    invited: true,
    rounds: [1, 2, 3].map(r => ({ round: r as 1 | 2 | 3, starts_at: new Date(close + (r === 1 ? 23 : r === 2 ? 47 : 48) * 3_600_000).toISOString(), seated: false, finished: false })),
    open_tables: [],
    ...over,
})

describe('the cup director', () => {
    it('sends each cup email once, and skips one that would arrive too late', async () => {
        const invited = cup({ invite_emails_sent: false, live_emails_sent: false })
        invited.rounds = invited.rounds.map(r => ({ ...r, checkin_opens_at: new Date(Date.parse(r.starts_at) - 1_800_000).toISOString(), checkin_emails_sent: false }))
        const sent: string[] = []
        const starts: (string | undefined)[] = []
        const { deps, calls } = fakeDeps([invited], { now: () => round1 - 60_000, sendEmails: async (_c, kind, _rows, at) => { sent.push(kind); starts.push(at.startsAt); return 1 } })
        await directorTick(deps)
        expect(sent).toEqual(['invite', 'checkin', 'soon'])
        expect(starts).toEqual([new Date(round1).toISOString(), new Date(round1).toISOString(), new Date(round1).toISOString()])
        expect(calls.filter(c => c.fn === 'cup_mark_emails').map(c => c.args?.p_kind)).toEqual(['invite', 'checkin'])

        const lateLive = cup({ invite_emails_sent: true, live_emails_sent: false })
        lateLive.rounds[0] = { ...lateLive.rounds[0]!, seated: true, seated_at: new Date(round1).toISOString() }
        const late = fakeDeps([lateLive], { now: () => round1 + 2 * 3_600_000, sendEmails: async (_c, kind) => { sent.push(`late-${kind}`); return 1 } })
        await directorTick(late.deps)
        expect(sent).not.toContain('late-live')
        expect(late.calls.some(c => c.fn === 'cup_mark_emails' && c.args?.p_kind === 'live')).toBe(true)
    })

    it('wakes when check-in opens, and skips a check-in email once the round has started', async () => {
        const opens = round1 - 1_800_000
        const waiting = cup({ invite_emails_sent: true, live_emails_sent: false })
        waiting.rounds = waiting.rounds.map(r => ({ ...r, checkin_opens_at: new Date(Date.parse(r.starts_at) - 1_800_000).toISOString(), checkin_emails_sent: false }))
        expect(await directorTick(fakeDeps([waiting], { now: () => opens - 3_600_000 }).deps)).toBe(opens)

        const sent: string[] = []
        await directorTick(fakeDeps([waiting], { now: () => round1 + 60_000, sendEmails: async (_c, kind) => { sent.push(kind); return 1 } }).deps)
        expect(sent).not.toContain('checkin')
    })

    it('sends the 5-minute email once per round, and wakes for it', async () => {
        const ready = cup({ invite_emails_sent: true, live_emails_sent: false })
        ready.rounds = ready.rounds.map(r => ({ ...r, checkin_opens_at: new Date(Date.parse(r.starts_at) - 1_800_000).toISOString(), checkin_emails_sent: true }))
        expect(await directorTick(fakeDeps([ready], { now: () => round1 - 10 * 60_000 }).deps)).toBe(round1 - 5 * 60_000)

        const sent: { kind: string; round: number }[] = []
        const { deps } = fakeDeps([ready], { now: () => round1 - 4 * 60_000, sendEmails: async (_c, kind, _rows, at) => { sent.push({ kind, round: at.round }); return 1 } })
        await directorTick(deps)
        await directorTick(deps)
        expect(sent.filter(e => e.kind === 'soon')).toEqual([{ kind: 'soon', round: 1 }])
    })

    it('seats round 1 from the checked-in players when it starts', async () => {
        const lineup = [
            ...Array.from({ length: 48 }, (_, i) => ({ user_id: `q${i + 1}`, role: 'qualifier' })),
            ...Array.from({ length: 5 }, (_, i) => ({ user_id: `r${i + 1}`, role: 'reserve' })),
        ]
        const { deps, calls, opened } = fakeDeps([cup()], { lineup })
        await directorTick(deps)
        expect(opened).toHaveLength(10)
        expect(opened.flatMap(o => o.roster)).toEqual(expect.arrayContaining(['r1', 'r2']))
        const save = calls.find(c => c.fn === 'cup_save_tables')
        expect(save?.args).toMatchObject({ p_cup: 1, p_round: 1 })
        expect((save?.args?.p_tables as unknown[]).length).toBe(10)
    })

    it('seats a semi-final that only two players reached', async () => {
        const semi = cup()
        semi.rounds[0] = { ...semi.rounds[0]!, seated: true, finished: true }
        const lineup = [{ user_id: 'q1', role: 'qualifier' }, { user_id: 'q2', role: 'qualifier' }]
        const { deps, opened } = fakeDeps([semi], { lineup, now: () => Date.parse(semi.rounds[1]!.starts_at) })
        await directorTick(deps)
        expect(opened).toEqual([{ roster: ['q1', 'q2'], table: 1 }])
    })

    it('records a finished table it hears about on its rounds', async () => {
        const seated = cup({ open_tables: [{ round: 1, table_no: 4, room_code: 'ROOM4' }] })
        seated.rounds[0]!.seated = true
        const results = [{ user_id: 'a', points: 300, wins: 2 }]
        const { deps, calls } = fakeDeps([seated], { tableStatus: async () => ({ done: true, results }) })
        const wake = await directorTick(deps)
        expect(calls.find(c => c.fn === 'cup_save_table_result')?.args).toEqual({ p_cup: 1, p_round: 1, p_table: 4, p_room: 'ROOM4', p_results: results })
        // Open tables keep it checking every minute.
        expect(wake).toBe(round1 + 60_000)
    })

    it('finishes a round whose tables have all reported', async () => {
        const stalled = cup()
        stalled.rounds[0]!.seated = true
        const { deps, calls } = fakeDeps([stalled])
        await directorTick(deps)
        expect(calls.find(c => c.fn === 'cup_finish_round')?.args).toEqual({ p_cup: 1, p_round: 1 })
    })

    it('closes the race first, and does nothing before the close', async () => {
        const open = cup({ closed: false, invited: false, invites_at: null, rounds: [] })
        const before = fakeDeps([open], { now: () => close - 1 })
        await directorTick(before.deps)
        expect(before.calls.map(c => c.fn)).toEqual(['cup_director_state'])
        const after = fakeDeps([open], { now: () => close + CUP_CLOSE_GRACE_MS + 1 })
        await directorTick(after.deps)
        expect(after.calls.map(c => c.fn)).toEqual(['cup_director_state', 'cup_close'])
    })
})
