/// <reference types="@cloudflare/workers-types" />

import { verifySupabaseToken, type AuthEnv } from './auth'
import type { ClientMsg, GameEvent, PresencePlayer, ServerMsg } from './protocol'
import { applyIntent, applyUnoCatch, clearTimeouts, cupLinesFor, forceEliminate, persistResults, personalView, playHouseTurn, retryResults, startGame, timeOutTurn, updateStats, viewEventFor, type GameRecord, type ResultBatch } from './game'
import { dueTimeout, nextTurnClock } from './turnClock'
import { dirCodes, dirRegister, liveTables, normalizeDir } from './directory'
import { cleanName, cleanSkin, isStackingMode } from './validate'
import { frameTooBig, newBucket, overCap, socketVerdict, MAX_SOCKETS_PER_USER, MAX_UNSIGNED_SOCKETS, type Bucket } from './socketLimit'
import { createAllowed } from './createLimit'
import { addParticipant, createMeeting, deactivateMeeting, voiceConfigured, type VoiceEnv } from './voice'
import { gcWindowMs } from './roomGc'
import { ROOM_CODE_ALPHABET, isRoomCode, normalizeRoomCode } from '../../shared/roomCode'
import { doorVerdict, PUBLIC_SEATS } from './seats'
import { NEXT_DEAL_MS, autoStartTick, canDeal, hostStartTick } from './autoStart'
import { houseClockFor, housePlanAtDeal, houseStep, leavesTable, newHouseSeat, thinkMs, walkDelayMs, type HouseSeat } from './house'
import { chatAllowed, loungeAllowed } from './chatLimit'
import { cleanLoungeAct, LOUNGE_FACES, LOUNGE_TABLE, type LoungeAct } from '../../shared/lounge'
import { shortCache } from './shortCache'
import { rateKey } from './rateKey'
import { sendRoomInvite } from './invites'
import { clearsTable, guestLeft, inOrder, noGuests, someoneSat, type TableGuests, type TableInfo, type TableRow } from './table'
import { deleteSubscription, pushConfigured, saveSubscription, sendNudges, type PushEnv } from './push'
import { appleRevokeConfigured, revokeAppleTokens, type AppleEnv } from './appleRevoke'
import { chatFrame, type RecentChat } from './tableChat'
import type { StackingMode } from '../../shared/engine'
import { CUP_BETWEEN_GAMES_MS, CUP_GAMES, CUP_RULES, CUP_SEAT_WAIT_MS, addGame, newSeries, seriesResults, tallyVotes, votingOpen, type CupSeries } from './cup'
import { directorTick, type CupTableInfo, type TableStatus } from './cupDirector'
import { cupEmailConfigured, sendCupEmails, verifyUser, type CupEmailEnv, type CupEmailRow } from './cupEmail'

// Where this Worker answers, for links in cup emails (the unsubscribe page).
const WORKER_URL = 'https://uno-game-server.shekhaliul44.workers.dev'

interface Env extends AuthEnv, VoiceEnv, PushEnv, AppleEnv, CupEmailEnv {
    ROOM: DurableObjectNamespace
    /** Optional wrangler secret; enables server-side game_results persistence. */
    SUPABASE_SERVICE_KEY?: string
    /** Per-IP ceilings, checked before any Supabase or Durable Object work. */
    CREATE_LIMITER?: RateLimit
    JOIN_LIMITER?: RateLimit
    READ_LIMITER?: RateLimit
}

/** True once `key` is over the limit. A missing binding never blocks play. */
async function over(limiter: RateLimit | undefined, key: string): Promise<boolean> {
    return !!limiter && !(await limiter.limit({ key })).success
}

const DIR_CACHE_MS = 1_000
const publicRoomsCache = shortCache<unknown>(DIR_CACHE_MS)
const liveTablesCache = shortCache<unknown>(DIR_CACHE_MS)

const CONTINENT_HINTS: Record<string, string> = {
    AS: 'apac',
    OC: 'oc',
    EU: 'weur',
    NA: 'enam',
    SA: 'sam',
    AF: 'afr',
}

// Placement lottery (phase 0 finding: auto-placement lands a continent away
// ~60% of the time even with a location hint). Each room code maps to
// CANDIDATES sibling objects; at creation the worker — which runs at the
// creator's edge colo — times a probe to each and activates the closest.
// Joins ask all candidates in parallel who is active.
const CANDIDATES = 3

// A disconnected player holding the turn gets this long to come back before
// the room resolves the turn for them (the server-side watchdog).
const TURN_GRACE_MS = 20 * 1000

// How long a player who hit 1 card without calling UNO stays catchable.
const CATCH_WINDOW_MS = 8 * 1000

// A public table shows the result this long, then goes back to the lounge for
// the next deal with everyone still seated.
const NEXT_HAND_MS = 10 * 1000

// The alphabet is shared with the client (../../shared/roomCode). It lived in two
// places with different rules, which is what let a code containing 0 or 1 pass the
// client and then miss this worker's route.
function generateRoomCode(): string {
    const bytes = new Uint8Array(6)
    crypto.getRandomValues(bytes)
    let code = ''
    for (const b of bytes) code += ROOM_CODE_ALPHABET[b % ROOM_CODE_ALPHABET.length]
    return code
}

function candidateStub(env: Env, code: string, i: number, hint?: string): DurableObjectStub {
    const id = env.ROOM.idFromName(`${code}#${i}`)
    return env.ROOM.get(id, hint ? { locationHint: hint as DurableObjectLocationHint } : undefined)
}

// Singleton directory of open public rooms (quick match). Reuses the room DO
// class under a reserved name that can't collide with share codes.
function directoryStub(env: Env): DurableObjectStub {
    return env.ROOM.get(env.ROOM.idFromName('!directory'))
}

// The Mercy Cup director (cupDirector.ts), the same way: one instance under a
// reserved name, running the weekend on its own alarm.
function cupDirectorStub(env: Env): DurableObjectStub {
    return env.ROOM.get(env.ROOM.idFromName('!cup'))
}

/** A service-role call to a Supabase function; throws on any refusal. */
async function serviceRpc<T>(env: Env, fn: string, args: Record<string, unknown> = {}): Promise<T> {
    if (!env.SUPABASE_SERVICE_KEY) throw new Error('no service key')
    const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${fn}`, {
        method: 'POST',
        headers: {
            apikey: env.SUPABASE_SERVICE_KEY,
            Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`,
            'content-type': 'application/json',
        },
        body: JSON.stringify(args),
        signal: AbortSignal.timeout(8_000),
    })
    if (!res.ok) throw new Error(`${fn} ${res.status} ${(await res.text()).slice(0, 200)}`)
    const text = await res.text()
    return (text ? JSON.parse(text) : null) as T
}

/** Adds each player's profile country to the cup email rows, so the email shows their local time. On any failure the email shows UTC only. */
async function withCountries(env: Env, rows: CupEmailRow[]): Promise<CupEmailRow[]> {
    if (!rows.length || !env.SUPABASE_SERVICE_KEY) return rows
    const byId = new Map<string, string | null>()
    try {
        for (let i = 0; i < rows.length; i += 100) {
            const ids = rows.slice(i, i + 100).map(r => r.user_id).join(',')
            const res = await fetch(`${env.SUPABASE_URL}/rest/v1/profiles?select=id,country&id=in.(${ids})`, {
                headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}` },
                signal: AbortSignal.timeout(8_000),
            })
            if (!res.ok) return rows
            for (const p of await res.json<{ id: string; country: string | null }[]>()) byId.set(p.id, p.country)
        }
    } catch {
        return rows
    }
    return rows.map(r => ({ ...r, country: byId.get(r.user_id) ?? null }))
}

/** Marks who has checked in for a round, for the "starts in 5 minutes" email. On any failure the email uses wording that fits both. */
async function withCheckIns(env: Env, cupId: number, round: number, rows: CupEmailRow[]): Promise<CupEmailRow[]> {
    if (!rows.length || !env.SUPABASE_SERVICE_KEY) return rows
    const byId = new Map<string, boolean>()
    try {
        for (let i = 0; i < rows.length; i += 100) {
            const ids = rows.slice(i, i + 100).map(r => r.user_id).join(',')
            const res = await fetch(`${env.SUPABASE_URL}/rest/v1/cup_entries?select=user_id,checked_in_at&cup_id=eq.${cupId}&round=eq.${round}&user_id=in.(${ids})`, {
                headers: { apikey: env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}` },
                signal: AbortSignal.timeout(8_000),
            })
            if (!res.ok) return rows
            for (const e of await res.json<{ user_id: string; checked_in_at: string | null }[]>()) byId.set(e.user_id, e.checked_in_at !== null)
        }
    } catch {
        return rows
    }
    return rows.map(r => ({ ...r, checkedIn: byId.get(r.user_id) }))
}

/** The placement lottery: which candidate for this code answers this edge fastest. */
async function closestCandidate(env: Env, code: string, hint?: string): Promise<{ i: number; ms: number }> {
    const timings = await Promise.all(
        Array.from({ length: CANDIDATES }, async (_, i) => {
            const stub = candidateStub(env, code, i, hint)
            // First probe pays cold creation; the second measures the
            // settled worker→DO path.
            await stub.fetch('https://do/probe')
            const t1 = Date.now()
            await stub.fetch('https://do/probe')
            return { i, ms: Date.now() - t1 }
        })
    )
    timings.sort((a, b) => a.ms - b.ms)
    return timings[0]!
}

/** Find which lottery candidate holds the active room, if any. */
async function locateRoom(env: Env, code: string): Promise<DurableObjectStub | null> {
    const probes = Array.from({ length: CANDIDATES }, async (_, i) => {
        const stub = candidateStub(env, code, i)
        const res = await stub.fetch('https://do/is-active')
        if (!(await res.json<boolean>())) throw new Error('inactive')
        return stub
    })
    return Promise.any(probes).catch(() => null)
}

// Browser origins allowed to call the HTTP endpoints (WebSockets don't
// preflight). Allowlist, not '*': the game's domains plus local dev.
function corsOrigin(req: Request): string | null {
    const origin = req.headers.get('Origin')
    if (!origin) return null
    if (origin === 'https://uno-no-mercy.com' || origin === 'https://www.uno-no-mercy.com') return origin
    if (origin === 'https://open-mercy.com' || origin === 'https://www.open-mercy.com') return origin
    if (origin === 'https://uno-no-mercy.pages.dev') return origin
    if (/^http:\/\/localhost(:\d+)?$/.test(origin)) return origin
    // The iOS and Android apps: Capacitor serves the bundled web build from these.
    if (origin === 'capacitor://localhost' || origin === 'https://localhost') return origin
    if (/^https:\/\/[a-z0-9-]+\.uno-no-mercy\.pages\.dev$/.test(origin)) return origin
    return null
}

/** Accept the socket just long enough to say the room is gone, then close. */
function roomGoneSocket(): Response {
    const pair = new WebSocketPair()
    const server = pair[1]
    server.accept()
    server.send(JSON.stringify({ t: 'error', code: 'room-not-found' }))
    server.close(1011, 'room gone')
    return new Response(null, { status: 101, webSocket: pair[0] })
}

function withCors(res: Response, req: Request): Response {
    const origin = corsOrigin(req)
    if (!origin) return res
    const out = new Response(res.body, res)
    out.headers.set('Access-Control-Allow-Origin', origin)
    out.headers.set('Vary', 'Origin')
    return out
}

export default {
    async fetch(req: Request, env: Env): Promise<Response> {
        const url = new URL(req.url)
        const hint = CONTINENT_HINTS[(req.cf?.continent as string) ?? '']
        const ip = rateKey(req.headers.get('CF-Connecting-IP') ?? '')

        if (req.method === 'OPTIONS') {
            const origin = corsOrigin(req)
            if (!origin) return new Response(null, { status: 403 })
            return new Response(null, {
                headers: {
                    'Access-Control-Allow-Origin': origin,
                    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
                    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
                    'Access-Control-Max-Age': '86400',
                    'Vary': 'Origin',
                },
            })
        }

        // Create a room: run the placement lottery and activate the winner.
        // Creation is authenticated — the creator becomes the room host.
        if (req.method === 'POST' && url.pathname === '/rooms') {
            if (await over(env.CREATE_LIMITER, ip)) {
                return withCors(new Response('too many requests', { status: 429 }), req)
            }
            const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
            const creator = await verifySupabaseToken(token, env)
            if (!creator) return withCors(new Response('unauthorized', { status: 401 }), req)
            const allowed = await directoryStub(env).fetch('https://do/create-allow', {
                method: 'POST', body: JSON.stringify({ userId: creator.userId }),
            })
            if (!(await allowed.json<boolean>())) return withCors(new Response('too many rooms', { status: 429 }), req)
            const opts = await req.json<{ public?: boolean; stackingMode?: string }>().catch(() => ({} as { public?: boolean; stackingMode?: string }))
            const stackingMode: StackingMode = isStackingMode(opts.stackingMode) ? opts.stackingMode : 'official'
            const code = generateRoomCode()
            const winner = await closestCandidate(env, code, hint)
            await candidateStub(env, code, winner.i).fetch('https://do/activate', {
                method: 'POST',
                body: JSON.stringify({ code, hostUserId: creator.userId, stackingMode, isPublic: !!opts.public }),
            })
            if (opts.public) {
                await directoryStub(env).fetch('https://do/dir-register', { method: 'POST', body: JSON.stringify({ code }) })
            }
            return withCors(Response.json({ code, placementMs: winner.ms }), req)
        }

        // Open a player's own table: the one a link names, or the caller's with
        // no slug. Opening one that is already open joins what is there.
        if (req.method === 'POST' && url.pathname === '/tables/open') {
            if (await over(env.JOIN_LIMITER, ip)) return withCors(new Response('too many requests', { status: 429 }), req)
            const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
            const visitor = await verifySupabaseToken(token, env)
            if (!visitor) return withCors(new Response('unauthorized', { status: 401 }), req)
            const opts = await req.json<{ slug?: unknown; stackingMode?: unknown }>().catch(() => null)
            const slug = typeof opts?.slug === 'string' ? opts.slug.slice(0, 64) : null
            try {
                const [row] = await serviceRpc<TableRow[]>(env, 'open_table', {
                    p_visitor: visitor.userId, p_slug: slug, p_mode: isStackingMode(opts?.stackingMode) ? opts.stackingMode : null,
                })
                // A blocked visitor hears what a wrong link says: nobody is told they are blocked.
                if (!row || row.blocked) return withCors(new Response('no such table', { status: 404 }), req)
                const slot = row.slot ?? await serviceRpc<number>(env, 'set_table_slot', {
                    p_host: row.host, p_slot: (await closestCandidate(env, row.code, hint)).i,
                })
                const byHost = row.host === visitor.userId
                const opened = await candidateStub(env, row.code, slot).fetch('https://do/table-open', {
                    method: 'POST', body: JSON.stringify({ row, byHost }),
                })
                if (!opened.ok) throw new Error(`table-open ${opened.status}`)
                return withCors(Response.json({ code: row.code, slug: row.slug, hostName: row.host_name, mine: byHost }), req)
            } catch (err) {
                // No service key, or player-tables.sql has not run: the client falls back to a plain room.
                console.log('table not opened', String(err))
                return withCors(new Response('unavailable', { status: 503 }), req)
            }
        }

        if (url.pathname === '/health') {
            console.log('health check, secret bound:', !!env.SUPABASE_SERVICE_KEY)
            return withCors(Response.json({ ok: true, resultsPersistence: !!env.SUPABASE_SERVICE_KEY, voice: voiceConfigured(env), push: pushConfigured(env), cupEmail: cupEmailConfigured(env) }), req)
        }

        // Daily reminders. The public key is what a browser subscribes with;
        // null tells the client reminders are off on this deploy.
        if (url.pathname === '/push/key') {
            return withCors(Response.json({ key: pushConfigured(env) ? env.VAPID_PUBLIC_KEY : null }), req)
        }
        // Account deletion in the iOS app: revoke the player's Sign in with
        // Apple tokens first, as Apple requires (appleRevoke.ts).
        if (req.method === 'POST' && url.pathname === '/account/apple-revoke') {
            if (await over(env.CREATE_LIMITER, `apple:${ip}`)) return withCors(new Response('too many requests', { status: 429 }), req)
            if (!appleRevokeConfigured(env)) return withCors(new Response('not configured', { status: 503 }), req)
            if (Number(req.headers.get('content-length') ?? 0) > 4096) return withCors(new Response('too large', { status: 413 }), req)
            const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
            const user = await verifySupabaseToken(token, env)
            if (!user) return withCors(new Response('unauthorized', { status: 401 }), req)
            const body = await req.json<{ code?: unknown }>().catch(() => null)
            const code = typeof body?.code === 'string' ? body.code : ''
            if (!code || code.length > 1024) return withCors(new Response('bad request', { status: 400 }), req)
            const status = await revokeAppleTokens(code, { APPLE_KEY_ID: env.APPLE_KEY_ID!, APPLE_PRIVATE_KEY: env.APPLE_PRIVATE_KEY! })
            return withCors(new Response(null, { status }), req)
        }
        if (req.method === 'POST' && (url.pathname === '/push/subscribe' || url.pathname === '/push/unsubscribe')) {
            if (Number(req.headers.get('content-length') ?? 0) > 4096) return withCors(new Response('too large', { status: 413 }), req)
            const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
            const user = await verifySupabaseToken(token, env)
            if (!user) return withCors(new Response('unauthorized', { status: 401 }), req)
            const body = await req.json<Record<string, unknown>>().catch(() => null)
            const status = url.pathname === '/push/subscribe'
                ? await saveSubscription(env, user.userId, body)
                : await deleteSubscription(env, user.userId, body?.endpoint)
            return withCors(new Response(null, { status }), req)
        }

        // These need no sign-in and land on one shared object each.
        if (['/public-rooms', '/live-tables', '/cup/live', '/cup/tick'].includes(url.pathname)
            && await over(env.READ_LIMITER, ip)) {
            return withCors(new Response('too many requests', { status: 429 }), req)
        }

        // Open public rooms for quick match. Stays a bare array of codes:
        // deployed clients consume this shape, and the Worker ships ahead of
        // the frontend.
        // Cached for DIR_CACHE_MS, so quick match can miss a room opened in
        // that last second and host its own instead.
        if (url.pathname === '/public-rooms') {
            const codes = await publicRoomsCache(() => directoryStub(env).fetch('https://do/dir-list').then(r => r.json()))
            return withCors(Response.json(codes), req)
        }

        // Same directory, enough detail to render a table without a round trip
        // per room. Carries no player names by design — see directory.ts.
        if (url.pathname === '/live-tables') {
            const tables = await liveTablesCache(() => directoryStub(env).fetch('https://do/dir-tables').then(r => r.json()))
            return withCors(Response.json(tables), req)
        }

        // Wakes the cup director. Safe to call any time: it only runs the steps
        // whose time has come, and ignores calls closer than 10 s apart.
        if (url.pathname === '/cup/tick') {
            const res = await cupDirectorStub(env).fetch('https://do/cup-tick', { method: 'POST' })
            return withCors(new Response(await res.text(), { status: res.status }), req)
        }

        // The "Stop cup emails" link (cupEmail.ts). Opening it (GET) only asks;
        // mail scanners open links, so a GET must change nothing. The button
        // on that page, and a mail app's one-click unsubscribe, POST, which
        // turns one player's cup emails off, only with a valid signature.
        if (url.pathname === '/cup/unsubscribe') {
            const userId = url.searchParams.get('u') ?? ''
            const token = url.searchParams.get('t') ?? ''
            const ok = !!env.CUP_EMAIL_SECRET && /^[0-9a-f-]{36}$/i.test(userId) && await verifyUser(userId, token, env.CUP_EMAIL_SECRET)
            const page = (body: string, status: number) => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Open Mercy</title><body style="margin:0;padding:48px 24px;background:#0a0a0b;color:#e6e6e6;font-family:Helvetica,Arial,sans-serif;text-align:center">${body}<p><a href="https://open-mercy.com/" style="color:#e2b04f">Back to Open Mercy</a></p></body>`, {
                status,
                headers: { 'content-type': 'text/html; charset=utf-8' },
            })
            if (!ok) return page('<p style="font-size:18px">This link didn\u2019t work. Open the game and try again from your next cup email.</p>', 400)
            if (req.method !== 'POST') {
                return page('<p style="font-size:18px">Stop Mercy Cup emails?</p><form method="post"><button type="submit" style="min-height:48px;padding:0 24px;border:none;border-radius:12px;background:#e2b04f;color:#1a1408;font-size:16px;font-weight:700;cursor:pointer">Stop cup emails</button></form>', 200)
            }
            const done = await serviceRpc(env, 'cup_unsubscribe', { p_user: userId }).then(() => true, () => false)
            return done
                ? page('<p style="font-size:18px">You won\u2019t get Mercy Cup emails anymore. You can still follow the cup in the game.</p>', 200)
                : page('<p style="font-size:18px">That didn\u2019t go through. Try the button again in a minute.</p>', 502)
        }

        // The live knockout page: each cup table's running totals, viewers and
        // votes, for up to 10 room codes, cached briefly by the director.
        if (url.pathname === '/cup/live') {
            const codes = (url.searchParams.get('codes') ?? '').split(',').map(normalizeRoomCode).filter(isRoomCode).slice(0, 10)
            if (!codes.length) return withCors(Response.json({}), req)
            const res = await cupDirectorStub(env).fetch(`https://do/cup-live?codes=${codes.join(',')}`)
            return withCors(Response.json(await res.json()), req)
        }

        // Join a room over WebSocket: /room/CODE/ws
        // Deliberately loose: match any code shape here and judge it below. The
        // pattern used to be [A-Za-z2-9]+, so a code containing 0 or 1 missed the
        // route entirely and fell through to the router's bare 404 — which is the
        // very thing the comment below warns about. That accounted for one in
        // eight hand-typed joins, reported only as an anonymous ws_closed_1006.
        const roomWs = url.pathname.match(/^\/room\/([^/]{1,32})\/ws$/)
        if (roomWs) {
            if (req.headers.get('Upgrade') !== 'websocket') {
                return new Response('expected websocket', { status: 426 })
            }
            // Before locateRoom: even a made-up code costs CANDIDATES object probes.
            if (await over(env.JOIN_LIMITER, ip)) {
                return new Response('too many requests', { status: 429 })
            }
            // A 404 on the upgrade reaches the client as an anonymous 1006 —
            // indistinguishable from a network drop. Accept the socket and
            // deliver the verdict in-protocol so dead links are diagnosable.
            const code = normalizeRoomCode(roomWs[1]!)
            if (!isRoomCode(code)) return roomGoneSocket()
            const stub = await locateRoom(env, code)
            if (!stub) return roomGoneSocket()
            return stub.fetch('https://do/room-ws', req)
        }

        return new Response('not found', { status: 404 })
    },

    // Hourly (wrangler.toml [triggers]): send the reminders that are due.
    async scheduled(_ctrl: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
        ctx.waitUntil(sendNudges(env))
        // The cup director keeps its own alarm; this hourly wake starts it the
        // first time and recovers it if an alarm is ever lost.
        ctx.waitUntil(cupDirectorStub(env).fetch('https://do/cup-tick', { method: 'POST' }).catch(() => undefined))
    },
}

interface RoomRecord {
    code: string
    createdAt: number
    hostUserId: string
    stackingMode: string
    isPublic: boolean
    /** RealtimeKit meeting backing this room's voice channel; created lazily. */
    voiceMeetingId?: string
    /** Set on a Mercy Cup table: who sits, which table, when it deals. */
    cup?: CupTableInfo
    /** Set on a player's own permanent table (table.ts). */
    table?: TableInfo
}

interface RosterEntry {
    name: string
    joinedAt: number
    /** Equipped card-back skin id — cosmetic, client-reported at auth. */
    skin?: string
}

// One DO alarm serves seven clocks; the earliest due time is armed.
interface RoomTimers {
    gcAt: number
    graceAt?: number
    graceSeat?: string
    // The turn limit for whoever is on turn (see turnClock.ts).
    turnAt?: number
    turnSeat?: string
    catchAt?: number
    catchFor?: string
    // The deal clock (autoStart.ts): a public table's auto-start, or the
    // 3-2-1 after a private room's START.
    startAt?: number
    // House seats (house.ts): the next walk in or out and idle act in the
    // lobby ('lobby'), or the next action of the house seat on turn (its id).
    houseAt?: number
    houseFor?: string
    // A finished public game goes back to the lounge.
    nextHandAt?: number
    // The next retry of results a save could not write ('pendingResults').
    resultsAt?: number
}

// viewer: someone watching a cup table they are not seated at.
type SocketTag = { userId: string; viewer?: boolean; at?: number } | null
/** A socket that has connected but not signed in yet. `at`: when it connected. */
type UnsignedTag = { at: number }

export class GameRoomDO {
    // In-memory game cache; undefined = not loaded from storage yet (fresh
    // wake), null = loaded and no game. Engine transitions are synchronous,
    // and storage ops are input-gated, so intents never interleave mid-move.
    private game: GameRecord | null | undefined
    private seq = 0
    // Cached room visibility so the GC clock picks its window without a storage
    // read per activity; hydrated at activate and lazily on a fresh wake.
    private roomIsPublic: boolean | undefined
    // Per-user quick-chat timestamps. In-memory: hibernation clears it, which
    // is acceptable for a best-effort spam guard.
    private chatTimes = new Map<string, number[]>()
    /** The room's recent chat for replies to quote, mirrored to storage; null until read after a wake. */
    private chatRecent: Promise<RecentChat[]> | null = null
    private chatSeq = 0
    private loungeTimes = new Map<string, number[]>()
    /** Last spot on the 3D table per player, for late joiners. Where a person
     *  drops their card is also stored ('spot:<id>'), so a room that slept
     *  still knows where its people stand; house seats stay in memory. */
    private loungeSpots = new Map<string, [number, number]>()
    private spotsLoaded = false
    private tableCalls = inOrder()
    /** When each player's last socket closed, for the seat grace at the door. In memory: hibernation forgets it, which counts as long gone. */
    private goneAt = new Map<string, number>()
    // Per-socket message buckets (see socketLimit.ts).
    private buckets = new WeakMap<WebSocket, Bucket>()
    // Voice tokens already minted this wake, so a repeated voice-join reuses
    // one instead of adding another RealtimeKit participant.
    private voiceTokens = new Map<string, { meetingId: string; token: string }>()
    // Room creations per user; only the '!directory' instance uses this.
    private createTimes = new Map<string, number[]>()
    // Last director pass; only the '!cup' instance uses this.
    private lastCupTick = 0
    private cupPass: Promise<void> | null = null
    private cupAgain = false
    // Cup tables' live state for /cup/live, by room code; only '!cup' uses this.
    private cupLive = new Map<string, { at: number; status: unknown }>()
    private cupCodes: string[] | undefined
    /** The last lobby list entry this room sent, and when. */
    private dirSent = { body: '', at: 0 }

    constructor(private ctx: DurableObjectState, private env: Env) {
        // Clients ping every 25 seconds. The runtime answers this exact text
        // itself, so a ping never wakes a hibernating room.
        ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'))
    }

    private async loadGame(): Promise<GameRecord | null> {
        if (this.game === undefined) {
            const stored = await this.ctx.storage.get<{ game: GameRecord | null; seq: number }>('game')
            this.game = stored?.game ?? null
            this.seq = stored?.seq ?? 0
        }
        return this.game
    }

    private async saveGame(): Promise<void> {
        if (this.game) await this.ctx.storage.put('game', { game: this.game, seq: this.seq })
    }

    private roomStatus(): 'lobby' | 'playing' | 'finished' {
        if (!this.game) return 'lobby'
        return this.game.engine.gameState === 'GAME_OVER' ? 'finished' : 'playing'
    }

    // --- Timer multiplexing (GC, turn grace, catch window) ---

    private async getTimers(): Promise<RoomTimers> {
        return (await this.ctx.storage.get<RoomTimers>('timers')) ?? { gcAt: 0 }
    }

    private async queueResults(batch: ResultBatch): Promise<void> {
        const pending = (await this.ctx.storage.get<ResultBatch[]>('pendingResults')) ?? []
        await this.armResults([...pending, batch])
    }

    /** Stores what is left to save and sets the retry clock to the soonest batch. */
    private async armResults(pending: ResultBatch[]): Promise<void> {
        const t = await this.getTimers()
        if (pending.length) {
            await this.ctx.storage.put('pendingResults', pending)
            t.resultsAt = Math.min(...pending.map(b => b.dueAt))
        } else {
            await this.ctx.storage.delete('pendingResults')
            delete t.resultsAt
        }
        await this.putTimers(t)
    }

    private async putTimers(t: RoomTimers): Promise<void> {
        await this.ctx.storage.put('timers', t)
        const due = [t.gcAt, t.graceAt, t.catchAt, t.startAt, t.turnAt, t.houseAt, t.nextHandAt, t.resultsAt].filter((x): x is number => !!x)
        if (due.length) await this.ctx.storage.setAlarm(Math.min(...due))
    }

    /** Public rooms back quick-match and must clear fast; private (invite-link)
     *  rooms linger so a shared link survives a join-later gap. Cached so this
     *  stays at most one storage read per DO wake. */
    private async isRoomPublic(): Promise<boolean> {
        if (this.roomIsPublic === undefined) {
            const room = await this.ctx.storage.get<RoomRecord>('room')
            this.roomIsPublic = !!room?.isPublic
        }
        return this.roomIsPublic
    }

    /** Any room activity pushes garbage collection out. */
    private async touchGc(): Promise<void> {
        const t = await this.getTimers()
        t.gcAt = Date.now() + gcWindowMs(await this.isRoomPublic())
        await this.putTimers(t)
    }

    /** Arm (or cancel) the grace clock for a disconnected current player. */
    private async armTurnGrace(exclude?: WebSocket): Promise<void> {
        await this.loadGame()
        const t = await this.getTimers()
        const s = this.game?.engine
        const current = s && s.gameState === 'PLAYING' ? s.players[s.currentPlayerIndex] : null
        const connected = await this.liveIds(exclude)
        if (current && !current.isEliminated && !connected.has(current.id)) {
            if (t.graceSeat !== current.id || !t.graceAt) {
                t.graceAt = Date.now() + TURN_GRACE_MS
                t.graceSeat = current.id
                await this.putTimers(t)
            }
        } else if (t.graceAt) {
            delete t.graceAt
            delete t.graceSeat
            await this.putTimers(t)
        }
    }

    /** Point the turn clock at whoever is on turn; `actor` made the turn move that led here. */
    private async armTurnClock(actor?: string): Promise<void> {
        const t = await this.getTimers()
        const s = this.game?.engine
        const current = s && s.gameState === 'PLAYING' ? s.players[s.currentPlayerIndex] : undefined
        // The seat on turn moved and is back to a fresh action: an extra turn.
        const newTurn = !!current && actor === current.id && s?.turnState === 'WAITING_FOR_ACTION'
        const next = nextTurnClock({ seat: t.turnSeat, at: t.turnAt }, current && !current.isEliminated ? current.id : null, newTurn, Date.now())
        if (next.seat === t.turnSeat && next.at === t.turnAt) return
        t.turnSeat = next.seat
        t.turnAt = next.at
        await this.putTimers(t)
    }

    /** Open/close UNO catch windows based on this batch's events. */
    private async processCatchWindows(events: GameEvent[]): Promise<void> {
        const t = await this.getTimers()
        let dirty = false
        for (const ev of [...events]) {
            if (ev.t === 'AT_ONE') {
                t.catchAt = Date.now() + CATCH_WINDOW_MS
                t.catchFor = ev.playerId
                dirty = true
                events.push({ t: 'UNO_WINDOW_OPEN', playerId: ev.playerId })
            }
            const closes = (ev.t === 'UNO_CALLED' || ev.t === 'ELIMINATED') && ev.playerId === t.catchFor
            if ((closes || ev.t === 'GAME_OVER') && t.catchFor) {
                const who = t.catchFor
                delete t.catchAt
                delete t.catchFor
                dirty = true
                events.push({ t: 'UNO_WINDOW_CLOSED', playerId: who })
            }
        }
        if (dirty) await this.putTimers(t)
    }

    private async rosterList(): Promise<{ userId: string; name: string; joinedAt: number }[]> {
        const roster = (await this.ctx.storage.get<Record<string, RosterEntry>>('roster')) ?? {}
        return Object.entries(roster)
            .map(([userId, e]) => ({ userId, name: e.name, joinedAt: e.joinedAt }))
            .sort((a, b) => a.joinedAt - b.joinedAt)
    }

    // --- House seats (house.ts) ---

    private async houseSeats(): Promise<Record<string, HouseSeat>> {
        return (await this.ctx.storage.get<Record<string, HouseSeat>>('house')) ?? {}
    }

    /** People connected, once each however many tabs they have open. */
    private humanCount(exclude?: WebSocket): number {
        return new Set(this.roomSockets(exclude).map(s => s.userId)).size
    }

    /** Open sockets plus house seats: everyone the game treats as at the table. */
    private async liveIds(exclude?: WebSocket): Promise<Set<string>> {
        const ids = new Set(this.roomSockets(exclude).map(s => s.userId))
        for (const id of Object.keys(await this.houseSeats())) ids.add(id)
        return ids
    }

    /** Roster and house seats in one join order: the lobby's player list. */
    private async seatList(): Promise<{ userId: string; name: string; joinedAt: number; skin?: string }[]> {
        const roster = (await this.ctx.storage.get<Record<string, RosterEntry>>('roster')) ?? {}
        const house = await this.houseSeats()
        return [...Object.entries(roster), ...Object.entries(house)]
            .map(([userId, e]) => ({ userId, name: e.name, joinedAt: e.joinedAt, skin: e.skin }))
            .sort((a, b) => a.joinedAt - b.joinedAt)
    }

    /** A house seat's lounge act, relayed exactly as a person's would be. */
    private houseAct(userId: string, act: LoungeAct): void {
        if (act.kind === 'move') this.loungeSpots.set(userId, [act.x, act.z])
        for (const s of this.roomSockets()) this.send(s.ws, { t: 'lounge', userId, act })
    }

    private houseChat(userId: string, phraseIds: string[]): void {
        void this.relayChat({ phraseId: phraseIds[Math.floor(Math.random() * phraseIds.length)] }, userId)
    }

    /** The room's recent chat, read from storage once per wake: a room that slept still has what a reply quotes. */
    private chatHistory(): Promise<RecentChat[]> {
        // One read per wake, shared: two messages arriving together must not
        // each load the list and have the second overwrite the first's append.
        this.chatRecent ??= this.ctx.storage.get<RecentChat[]>('chatRecent').then(r => r ?? [])
        return this.chatRecent
    }

    /** Build, save and send one chat message to everyone at the table, the sender included. False when it is refused. */
    private async relayChat(msg: { phraseId?: unknown; text?: unknown; replyTo?: unknown }, userId: string): Promise<boolean> {
        const recent = await this.chatHistory()
        const frame = chatFrame(msg, userId, recent, () => this.nextChatId())
        if (!frame) return false
        await this.ctx.storage.put('chatRecent', recent)
        for (const s of this.roomSockets()) this.send(s.ws, frame)
        return true
    }

    /** Unique within the room: the clock part keeps it unique after the counter restarts on a wake. */
    private nextChatId(): string {
        return `${Date.now().toString(36)}-${++this.chatSeq}`
    }

    /**
     * Point the house clock at the next thing a house seat does: in the lobby
     * the next walk in or out, or an idle act while any are seated; in a game
     * the turn of a house seat on turn. Anything else clears it.
     */
    private async armHouse(): Promise<void> {
        if (!(await this.isRoomPublic())) return
        await this.loadGame()
        const t = await this.getTimers()
        const houseIds = Object.keys(await this.houseSeats())
        const s = this.game?.engine
        const current = s && s.gameState === 'PLAYING' ? s.players[s.currentPlayerIndex] : null
        const key = houseClockFor({ status: this.roomStatus(), humans: this.humanCount(), houseIds, current })
        if (key === null) {
            if (t.houseAt === undefined) return
            delete t.houseAt
            delete t.houseFor
        } else {
            if (t.houseAt !== undefined && t.houseFor === key) return
            let delay = walkDelayMs(Math.random)
            if (key !== 'lobby' && s) {
                const sockets = new Set(this.roomSockets().map(x => x.userId))
                const personPlaying = s.players.some(p => !p.isEliminated && sockets.has(p.id))
                delay = thinkMs(Math.random, personPlaying ? 'normal' : sockets.size ? 'brisk' : 'rush')
            }
            t.houseAt = Date.now() + delay
            t.houseFor = key
        }
        await this.putTimers(t)
    }

    /** The house clock fired. */
    private async houseTick(): Promise<void> {
        await this.loadGame()
        const status = this.roomStatus()
        const house = await this.houseSeats()

        if (status === 'playing' && this.game) {
            const s = this.game.engine
            const current = s.players[s.currentPlayerIndex]
            const seat = current && house[current.id]
            if (seat && !current.isEliminated) {
                await this.broadcastGame(playHouseTurn(this.game, current.id, seat.dials), undefined, current.id)
                return
            }
        }

        if (status === 'lobby') {
            const humans = this.humanCount()
            const ids = Object.keys(house).sort((a, b) => house[a]!.joinedAt - house[b]!.joinedAt)
            // Nobody left to see them go.
            if (humans === 0 && ids.length) {
                await this.ctx.storage.put('house', {})
                for (const id of ids) this.loungeSpots.delete(id)
                await this.broadcastPresence()
                return
            }
            const step = houseStep(humans, ids.length)
            if (step === 1) {
                const { id, seat } = newHouseSeat(Math.random, Date.now())
                house[id] = seat
                await this.ctx.storage.put('house', house)
                await this.broadcastPresence()
                if (Math.random() < 0.35) this.houseChat(id, ['hi', 'gl'])
                return
            }
            if (step === -1) {
                const id = ids[ids.length - 1]!
                delete house[id]
                this.loungeSpots.delete(id)
                await this.ctx.storage.put('house', house)
                await this.broadcastPresence()
                return
            }
            if (ids.length && Math.random() < 0.5) {
                const id = ids[Math.floor(Math.random() * ids.length)]!
                const r = Math.random()
                if (r < 0.45) {
                    this.houseAct(id, { kind: 'draw', face: LOUNGE_FACES[Math.floor(Math.random() * LOUNGE_FACES.length)]! })
                } else if (r < 0.8) {
                    const a = Math.random() * 2 * Math.PI
                    const k = 0.55 + Math.random() * 0.3
                    this.houseAct(id, { kind: 'move', x: Math.cos(a) * LOUNGE_TABLE.rx * k, z: Math.sin(a) * LOUNGE_TABLE.rz * k, drag: false })
                } else {
                    this.houseChat(id, ['gl', 'hi', 'e-fire', 'e-laugh'])
                }
            }
        }
        await this.armHouse()
    }

    /**
     * Deal a public table: everyone connected plus the house seats that fill
     * it to HOUSE_FILL. House seats a person has made room for leave now;
     * any that had not walked in yet sit down now.
     */
    private async dealPublic(mode: StackingMode): Promise<boolean> {
        const sockets = new Set(this.roomSockets().map(x => x.userId))
        const roster = (await this.ctx.storage.get<Record<string, RosterEntry>>('roster')) ?? {}
        const humans = Object.keys(roster).filter(id => sockets.has(id))
        const house = await this.houseSeats()
        const plan = housePlanAtDeal(Object.keys(house).sort((a, b) => house[a]!.joinedAt - house[b]!.joinedAt), humans.length)
        for (const id of plan.drop) {
            delete house[id]
            this.loungeSpots.delete(id)
        }
        const ids = [...plan.keep]
        for (let i = 0; i < plan.add; i++) {
            const { id, seat } = newHouseSeat(Math.random, Date.now())
            house[id] = seat
            ids.push(id)
        }
        if (!canDeal(humans.length, humans.length + ids.length)) return false
        for (const id of ids) house[id]!.hands++
        await this.ctx.storage.put('house', house)
        const seated = (await this.seatList()).filter(p => sockets.has(p.userId) || p.userId in house)
        const { game, events } = startGame(seated, mode)
        game.house = ids
        this.game = game
        await this.refreshDirectory(roster)
        await this.broadcastGame(events)
        return true
    }

    /** Deal a private room to everyone connected; false with fewer than two. */
    private async dealPrivate(mode: StackingMode): Promise<boolean> {
        const roster = await this.rosterList()
        const connected = new Set(this.roomSockets().map(s => s.userId))
        const seated = roster.filter(r => connected.has(r.userId))
        if (seated.length < 2) return false
        const { game, events } = startGame(seated, mode)
        this.game = game
        // Disarm a count still running so the alarm doesn't fire into a running game.
        const t = await this.getTimers()
        if (t.startAt !== undefined) {
            delete t.startAt
            await this.putTimers(t)
        }
        await this.broadcastGame(events)
        return true
    }

    /** Back to an empty table: whoever is connected keeps their seat, and people who left give theirs up. */
    private async clearGame(): Promise<Record<string, RosterEntry>> {
        this.game = null
        this.seq++
        await this.ctx.storage.put('game', { game: null, seq: this.seq })
        const sockets = new Set(this.roomSockets().map(x => x.userId))
        const roster = (await this.ctx.storage.get<Record<string, RosterEntry>>('roster')) ?? {}
        for (const id of Object.keys(roster)) if (!sockets.has(id)) delete roster[id]
        await this.ctx.storage.put('roster', roster)
        return roster
    }

    /**
     * A finished public game goes back to the lounge: the result clears,
     * whoever is still connected keeps their seat, people who left give theirs
     * up, and house seats that have played their hands leave. The next deal
     * is NEXT_DEAL_MS away: the 45-second wait is for people sitting down,
     * and everyone here already has.
     */
    private async nextHand(): Promise<void> {
        const roster = await this.clearGame()
        const house = await this.houseSeats()
        for (const [id, seat] of Object.entries(house)) {
            if (leavesTable(seat)) {
                delete house[id]
                this.loungeSpots.delete(id)
            }
        }
        await this.ctx.storage.put('house', house)
        // The presence frame's tick keeps this deadline, or drops it if nobody stayed.
        const t = await this.getTimers()
        t.startAt = Date.now() + NEXT_DEAL_MS
        await this.putTimers(t)
        for (const { ws, userId } of this.roomSockets()) this.send(ws, await this.snapshotFor(userId))
        await this.broadcastPresence(roster)
    }

    private viewFor(userId: string, roster: { userId: string; name: string }[], roomRec: RoomRecord | undefined, turnAt: number | undefined, connected: Set<string>) {
        // Same id scheme as game_results rows — distinct per dealt game.
        const gameId = this.game && roomRec ? `do-${roomRec.code}-${this.game.startedAt}` : null
        const view = personalView(this.game ?? null, this.roomStatus(), userId, roster, connected, roomRec?.hostUserId ?? null, gameId)
        if (!this.game && roomRec) view.stackingMode = roomRec.stackingMode as StackingMode
        view.turnEndsInMs = turnAt && this.roomStatus() === 'playing' ? Math.max(0, turnAt - Date.now()) : null
        return view
    }

    private async snapshotFor(userId: string): Promise<ServerMsg> {
        const roster = await this.seatList()
        const roomRec = await this.ctx.storage.get<RoomRecord>('room')
        const { turnAt } = await this.getTimers()
        return { t: 'snapshot', seq: this.seq, game: this.viewFor(userId, roster, roomRec, turnAt, await this.liveIds()) }
    }

    /**
     * Send an intent's events (personalized) + a fresh snapshot to every seated
     * socket. `actor` is set only for a turn move (not a MERCY call or a
     * catch), so the turn clock can tell a new turn from anything else.
     */
    private async broadcastGame(events: GameEvent[], intentId?: string, actor?: string): Promise<void> {
        this.seq++
        await this.processCatchWindows(events)
        if (this.game) updateStats(this.game, events)
        if (actor) await this.countCupTurn()
        // Before the snapshots, so they carry the new turn's time.
        await this.armTurnClock(actor)
        const { turnAt } = await this.getTimers()
        const roster = await this.seatList()
        const roomRec = await this.ctx.storage.get<RoomRecord>('room')
        const connected = await this.liveIds()
        for (const { ws, userId } of this.roomSockets()) {
            for (const ev of events) {
                this.send(ws, { t: 'event', seq: this.seq, ev: viewEventFor(ev, userId), intentId })
            }
            this.send(ws, { t: 'snapshot', seq: this.seq, game: this.viewFor(userId, roster, roomRec, turnAt, connected) })
        }
        if (this.game && roomRec && events.some(e => e.t === 'GAME_OVER')) {
            if (roomRec.isPublic) {
                const t = await this.getTimers()
                t.nextHandAt = Date.now() + NEXT_HAND_MS
                await this.putTimers(t)
                const house = this.game.house ?? []
                if (house.length && Math.random() < 0.4) this.houseChat(house[Math.floor(Math.random() * house.length)]!, ['gg', 'gg', 'close', 'wow'])
            }
            await persistResults(this.game, roomRec.code, this.env, batch => this.queueResults(batch))
            if (roomRec.cup) await this.cupGameOver(roomRec)
            // The room just left the joinable pool. Tell the directory now —
            // waiting for the next presence change would leave a window where
            // a finished room (inProgress: false) re-enters quick match.
            if (roomRec.isPublic) {
                await this.refreshDirectory(await this.ctx.storage.get<Record<string, RosterEntry>>('roster') ?? {})
            }
        }
        await this.saveGame()
        await this.armTurnGrace()
        await this.armHouse()
        await this.touchGc()
    }

    // --- A player's own table (table.ts) ---

    /** Someone came to the table's link. Creates the room, or readies the one that is here. */
    private async openTable(row: TableRow, byHost: boolean): Promise<void> {
        const existing = await this.ctx.storage.get<RoomRecord>('room')
        await this.loadGame()
        const lastGone = Math.max(-Infinity, ...this.goneAt.values())
        const clears = !!existing && clearsTable({
            phase: this.roomStatus(), connected: this.humanCount(), byHost, goneFor: Date.now() - lastGone,
        })
        const room: RoomRecord = existing ?? {
            code: row.code, createdAt: Date.now(), hostUserId: row.host, stackingMode: row.mode, isPublic: false,
        }
        if (clears) {
            const { gcAt, resultsAt } = await this.getTimers()
            await this.putTimers({ gcAt, resultsAt })
            await this.clearGame()
        }
        const newRules = byHost && this.roomStatus() === 'lobby' && room.stackingMode !== row.mode
        if (newRules) room.stackingMode = row.mode
        room.table = { slug: row.slug, hostName: row.host_name }
        await this.ctx.storage.put('room', room)
        this.roomIsPublic = false
        await this.touchGc()
        if (!clears && !newRules) return
        for (const { ws, userId } of this.roomSockets()) this.send(ws, await this.snapshotFor(userId))
        await this.broadcastPresence()
    }

    /** Tells the host or the friends who wait for them, in the background: a table never waits on it. */
    private tellTable(fn: string, room: RoomRecord, visitor?: string, details = true): void {
        const args = {
            p_host: room.hostUserId,
            ...(visitor ? { p_visitor: visitor } : {}),
            ...(details ? { p_code: room.code, p_players: this.humanCount(), p_mode: room.stackingMode } : {}),
        }
        this.ctx.waitUntil(this.tableCalls(() => serviceRpc(this.env, fn, args)).catch(err => console.log(`${fn} failed`, String(err))))
    }

    private async tableGuests(): Promise<TableGuests> {
        return (await this.ctx.storage.get<TableGuests>('tableGuests')) ?? noGuests()
    }

    private async tableSat(room: RoomRecord, userId: string, hostHere: boolean): Promise<void> {
        const sat = someoneSat(await this.tableGuests(), userId, { isHost: userId === room.hostUserId, hostHere })
        await this.ctx.storage.put('tableGuests', sat.guests)
        if (sat.tellHost) this.tellTable('table_visit', room, userId)
        if (sat.hostMet) this.tellTable('table_visit_over', room, undefined, false)
        for (const friend of sat.callBack) this.tellTable('table_ready', room, friend)
    }

    /** A friend left the table, or their last connection closed. */
    private async tableLeft(ws: WebSocket, back = false): Promise<void> {
        const tag = ws.deserializeAttachment() as SocketTag
        if (!tag || !('userId' in tag)) return
        const room = await this.ctx.storage.get<RoomRecord>('room')
        if (!room?.table || tag.userId === room.hostUserId) return
        const others = this.roomSockets(ws)
        if (others.some(s => s.userId === tag.userId)) return
        const hostHere = others.some(s => s.userId === room.hostUserId)
        const left = guestLeft(await this.tableGuests(), tag.userId, { back, hostHere })
        await this.ctx.storage.put('tableGuests', left.guests)
        if (left.takeBack) this.tellTable('table_visit_over', room, tag.userId, false)
    }

    // --- Mercy Cup tables (cup.ts) and the director (cupDirector.ts) ---

    private async cupSeries(cup: CupTableInfo): Promise<CupSeries> {
        return (await this.ctx.storage.get<CupSeries>('cupSeries')) ?? newSeries(cup.roster)
    }

    /** The table's state for every socket: totals, the next game, viewers. */
    private async broadcastCup(room: RoomRecord): Promise<void> {
        const cup = room.cup
        if (!cup) return
        const series = await this.cupSeries(cup)
        const sockets = this.roomSockets()
        const msg: ServerMsg = {
            t: 'cup',
            cupId: cup.cupId,
            round: cup.round,
            table: cup.table,
            game: Math.min(series.played + 1, CUP_GAMES),
            games: CUP_GAMES,
            totals: cup.roster.map(id => ({ userId: id, ...(series.totals[id] ?? { points: 0, wins: 0 }) })),
            done: series.done,
            ...(series.played === 0 && this.roomStatus() === 'lobby' ? { startsInMs: Math.max(0, cup.startsAt - Date.now()) } : {}),
            watching: new Set(sockets.filter(x => x.viewer).map(x => x.userId)).size,
            votes: tallyVotes((await this.ctx.storage.get<Record<string, string>>('cupVotes')) ?? {}, cup.roster),
            votingOpen: votingOpen(series),
        }
        for (const { ws } of sockets) this.send(ws, msg)
    }

    /** A turn move in game 1 of a cup table: voting closes once everyone has had one. */
    private async countCupTurn(): Promise<void> {
        const room = await this.ctx.storage.get<RoomRecord>('room')
        if (!room?.cup) return
        const series = await this.cupSeries(room.cup)
        if (!votingOpen(series) || series.firstDealt === undefined) return
        const next = { ...series, firstTurns: (series.firstTurns ?? 0) + 1 }
        await this.ctx.storage.put('cupSeries', next)
        if (!votingOpen(next)) await this.broadcastCup(room)
    }

    /** A seated player arrived: the table may be complete and due. */
    private async cupArrived(room: RoomRecord): Promise<void> {
        await this.broadcastCup(room)
        await this.loadGame()
        if (Date.now() >= room.cup!.startsAt && this.roomStatus() === 'lobby') await this.cupDeal(room)
    }

    /**
     * Deal the table's next game. The first game waits up to CUP_SEAT_WAIT_MS
     * for every seated player, then deals whoever came. A player who is not
     * here for a deal scores nothing for that game. Fewer than two ends the table.
     */
    private async cupDeal(room: RoomRecord): Promise<void> {
        const cup = room.cup!
        const series = await this.cupSeries(cup)
        if (series.done) return
        const live = new Set(this.roomSockets().filter(x => !x.viewer).map(x => x.userId))
        const present = cup.roster.filter(id => live.has(id))
        const now = Date.now()
        const deadline = cup.startsAt + CUP_SEAT_WAIT_MS
        if (series.played === 0 && present.length < cup.roster.length && now < deadline) {
            const t = await this.getTimers()
            t.startAt = Math.min(deadline, now + 15_000)
            await this.putTimers(t)
            await this.broadcastCup(room)
            return
        }
        if (present.length < 2) {
            await this.finishCupSeries(room, series, present)
            return
        }
        const seated = (await this.rosterList()).filter(r => present.includes(r.userId))
        const { game, events } = startGame(seated, CUP_RULES)
        this.game = game
        if (series.played === 0) await this.ctx.storage.put('cupSeries', { ...series, firstDealt: seated.length, firstTurns: 0 })
        const t = await this.getTimers()
        if (t.startAt !== undefined) {
            delete t.startAt
            await this.putTimers(t)
        }
        await this.broadcastGame(events)
        await this.broadcastCup(room)
    }

    /** A cup game ended: count it, then deal the next one or finish the table. */
    private async cupGameOver(room: RoomRecord): Promise<void> {
        if (!this.game) return
        const cup = room.cup!
        let series = await this.cupSeries(cup)
        if (series.done || series.lastGame === this.game.startedAt) return
        series = { ...addGame(series, cupLinesFor(this.game)), lastGame: this.game.startedAt }
        if (series.played >= CUP_GAMES) {
            await this.finishCupSeries(room, series, [])
            return
        }
        await this.ctx.storage.put('cupSeries', series)
        const t = await this.getTimers()
        t.startAt = Date.now() + CUP_BETWEEN_GAMES_MS
        await this.putTimers(t)
        await this.broadcastCup(room)
    }

    /** The table is done: keep the result and tell the director. */
    private async finishCupSeries(room: RoomRecord, series: CupSeries, present: string[]): Promise<void> {
        const cup = room.cup!
        const done: CupSeries = { ...series, done: true, results: seriesResults(series, cup.roster, present) }
        await this.ctx.storage.put('cupSeries', done)
        await this.broadcastCup(room)
        try {
            await cupDirectorStub(this.env).fetch('https://do/cup-table-done', {
                method: 'POST',
                body: JSON.stringify({ cupId: cup.cupId, round: cup.round, table: cup.table, room: room.code, results: done.results }),
            })
        } catch (err) {
            // The director's own rounds read /cup-status and pick the result up.
            console.log('cup table report failed', String(err))
        }
    }

    /**
     * One director pass at a time. The pass awaits Supabase and other rooms,
     * which lets the alarm, the cron and a table's report in meanwhile; two
     * passes at once could seat a round twice. A call during a pass runs one
     * more pass after it, so a fresh table result is never missed.
     */
    private async runCupDirector(): Promise<void> {
        if (this.cupPass) {
            this.cupAgain = true
            return this.cupPass
        }
        this.cupPass = (async () => {
            do {
                this.cupAgain = false
                await this.cupDirectorPass()
            } while (this.cupAgain)
        })()
        try {
            await this.cupPass
        } finally {
            this.cupPass = null
        }
    }

    /** Codes of recent cup tables: the only rooms /cup/live may wake. */
    private async rememberCupCode(code: string): Promise<void> {
        const codes = await this.knownCupCodes()
        if (codes.includes(code)) return
        this.cupCodes = [...codes, code].slice(-100)
        await this.ctx.storage.put('cupCodes', this.cupCodes)
    }

    private async knownCupCodes(): Promise<string[]> {
        return (this.cupCodes ??= (await this.ctx.storage.get<string[]>('cupCodes')) ?? [])
    }

    /** One director pass, then sleep until the next thing is due. */
    private async cupDirectorPass(): Promise<void> {
        this.lastCupTick = Date.now()
        if (!this.env.SUPABASE_SERVICE_KEY) return
        try {
            const wake = await directorTick({
                rpc: (fn, args) => serviceRpc(this.env, fn, args),
                openTable: async (info) => {
                    const code = generateRoomCode()
                    const res = await candidateStub(this.env, code, 0).fetch('https://do/activate', {
                        method: 'POST',
                        body: JSON.stringify({ code, hostUserId: 'cup', stackingMode: CUP_RULES, isPublic: false, cup: info }),
                    })
                    // Throw before cup_save_tables records a room nobody can play in; the next pass retries.
                    if (!res.ok) throw new Error(`cup table ${info.round}/${info.table} did not open: ${res.status}`)
                    await this.rememberCupCode(code)
                    return code
                },
                // The director opens every cup table on candidate 0, so no lottery probe is needed.
                tableStatus: async (code) => {
                    await this.rememberCupCode(code)
                    return (await candidateStub(this.env, code, 0).fetch('https://do/cup-status')).json<TableStatus | null>()
                },
                sent: {
                    has: async (key) => (await this.ctx.storage.get<boolean>(`cup-email:${key}`)) === true,
                    add: async (key) => { await this.ctx.storage.put(`cup-email:${key}`, true) },
                },
                sendEmails: async (cupId, kind, rows, at) => {
                    let list = await withCountries(this.env, rows as CupEmailRow[])
                    if (kind === 'soon') list = await withCheckIns(this.env, cupId, at.round, list)
                    return sendCupEmails(this.env, WORKER_URL, cupId, kind, list, at)
                },
                now: () => Date.now(),
            })
            await this.ctx.storage.setAlarm(wake ?? Date.now() + 30 * 60_000)
        } catch (err) {
            console.log('cup director pass failed', String(err))
            await this.ctx.storage.setAlarm(Date.now() + 60_000)
        }
    }

    async fetch(req: Request): Promise<Response> {
        const url = new URL(req.url)

        switch (url.pathname) {
            case '/probe':
                return new Response('ok')

            case '/is-active':
                return Response.json(!!(await this.ctx.storage.get('room')))

            case '/activate': {
                const body = await req.json<{ code: string; hostUserId: string; stackingMode?: string; isPublic?: boolean; cup?: CupTableInfo }>()
                const room: RoomRecord = {
                    code: body.code, createdAt: Date.now(), hostUserId: body.hostUserId,
                    stackingMode: isStackingMode(body.stackingMode) ? body.stackingMode : 'official', isPublic: !!body.isPublic,
                    ...(body.cup ? { cup: body.cup } : {}),
                }
                await this.ctx.storage.put('room', room)
                this.roomIsPublic = !!body.isPublic
                await this.touchGc()
                if (room.cup) {
                    await this.ctx.storage.put('cupSeries', newSeries(room.cup.roster))
                    // The deal clock: the table deals at its start time, waiting a little for latecomers.
                    const t = await this.getTimers()
                    t.startAt = room.cup.startsAt
                    await this.putTimers(t)
                }
                return new Response('ok')
            }

            case '/table-open': {
                const { row, byHost } = await req.json<{ row: TableRow; byHost: boolean }>()
                await this.openTable(row, byHost)
                return new Response('ok')
            }

            // --- The cup director (this DO under the reserved '!cup' name) ---
            case '/cup-tick': {
                if (Date.now() - this.lastCupTick < 10_000) return new Response('soon')
                await this.ctx.storage.put('cupDirector', true)
                await this.runCupDirector()
                return new Response('ok')
            }
            case '/cup-table-done': {
                const body = await req.json<{ cupId: number; round: number; table: number; room: string; results: TableStatus['results'] }>()
                await this.ctx.storage.put('cupDirector', true)
                try {
                    await serviceRpc(this.env, 'cup_save_table_result', { p_cup: body.cupId, p_round: body.round, p_table: body.table, p_room: body.room, p_results: body.results })
                } catch (err) {
                    // The director's own rounds ask the table again.
                    console.log('cup table result not saved', String(err))
                }
                this.lastCupTick = 0
                await this.runCupDirector()
                return new Response('ok')
            }
            case '/cup-live': {
                const known = await this.knownCupCodes()
                const codes = (url.searchParams.get('codes') ?? '').split(',').filter(c => known.includes(c)).slice(0, 10)
                const now = Date.now()
                const out: Record<string, unknown> = {}
                await Promise.all(codes.map(async (code) => {
                    const hit = this.cupLive.get(code)
                    if (hit && now - hit.at < 10_000) {
                        out[code] = hit.status
                        return
                    }
                    try {
                        const status = await (await candidateStub(this.env, code, 0).fetch('https://do/cup-status')).json()
                        this.cupLive.set(code, { at: now, status })
                        out[code] = status
                    } catch {
                        out[code] = hit?.status ?? null
                    }
                }))
                // Codes come from the request: drop stale entries so the map stays small.
                for (const [code, entry] of this.cupLive) if (now - entry.at > 60_000) this.cupLive.delete(code)
                return Response.json(out)
            }

            // --- On a cup table: what the director and the live page read ---
            case '/cup-status': {
                const room = await this.ctx.storage.get<RoomRecord>('room')
                if (!room?.cup) return Response.json(null)
                await this.loadGame()
                const series = await this.cupSeries(room.cup)
                const votes = (await this.ctx.storage.get<Record<string, string>>('cupVotes')) ?? {}
                const status: TableStatus & Record<string, unknown> = {
                    done: series.done,
                    results: series.results ?? [],
                    game: Math.min(series.played + 1, CUP_GAMES),
                    playing: this.roomStatus() === 'playing',
                    totals: room.cup.roster.map(id => ({ userId: id, ...(series.totals[id] ?? { points: 0, wins: 0 }) })),
                    watching: new Set(this.roomSockets().filter(x => x.viewer).map(x => x.userId)).size,
                    votes: tallyVotes(votes, room.cup.roster),
                    votingOpen: votingOpen(series),
                }
                return Response.json(status)
            }

            // --- Public-rooms directory (this DO under the reserved '!directory' name) ---
            case '/dir-register': {
                const body = await req.json<{ code: string; snapshot?: unknown }>()
                const dir = normalizeDir(await this.ctx.storage.get('dir'))
                if (!dirRegister(dir, body.code, body.snapshot, Date.now())) {
                    return new Response('directory full', { status: 409 })
                }
                await this.ctx.storage.put('dir', dir)
                return new Response('ok')
            }
            case '/create-allow': {
                const { userId } = await req.json<{ userId: string }>()
                const times = this.createTimes.get(userId) ?? []
                const ok = createAllowed(times, Date.now())
                this.createTimes.set(userId, times)
                return Response.json(ok)
            }
            case '/dir-unregister': {
                const { code } = await req.json<{ code: string }>()
                const dir = normalizeDir(await this.ctx.storage.get('dir'))
                delete dir[code]
                await this.ctx.storage.put('dir', dir)
                return new Response('ok')
            }
            case '/dir-list': {
                return Response.json(dirCodes(await this.ctx.storage.get('dir')))
            }
            case '/dir-tables': {
                return Response.json(liveTables(await this.ctx.storage.get('dir'), Date.now()))
            }

            case '/room-ws': {
                if (!(await this.ctx.storage.get('room'))) {
                    // Same in-protocol verdict as the router: a 404 upgrade
                    // rejection reaches the client as an anonymous 1006.
                    return roomGoneSocket()
                }
                const unsigned = this.ctx.getWebSockets()
                    .map(ws => ({ ws, tag: ws.deserializeAttachment() as UnsignedTag | SocketTag }))
                    .filter(s => s.ws.readyState === WebSocket.OPEN && !(s.tag && 'userId' in s.tag))
                    .sort((a, b) => (a.tag?.at ?? 0) - (b.tag?.at ?? 0))
                for (const s of overCap(unsigned, MAX_UNSIGNED_SOCKETS - 1)) s.ws.close(1008, 'sign-in took too long')
                const pair = new WebSocketPair()
                this.ctx.acceptWebSocket(pair[1])
                pair[1].serializeAttachment({ at: Date.now() } satisfies UnsignedTag)
                return new Response(null, { status: 101, webSocket: pair[0] })
            }

            default:
                return new Response('not found', { status: 404 })
        }
    }

    async webSocketMessage(ws: WebSocket, raw: ArrayBuffer | string) {
        let bucket = this.buckets.get(ws)
        if (!bucket) this.buckets.set(ws, bucket = newBucket(Date.now()))
        const verdict = socketVerdict(bucket, Date.now())
        if (verdict === 'close') {
            ws.close(1008, 'rate limited')
            return
        }
        if (verdict === 'drop') return
        if (frameTooBig(raw)) {
            ws.close(1009, 'message too big')
            return
        }

        const attached = ws.deserializeAttachment() as UnsignedTag | SocketTag
        const tag: SocketTag = attached && 'userId' in attached ? attached : null

        let msg: ClientMsg
        try {
            msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw))
        } catch {
            this.send(ws, { t: 'error', code: 'bad-message' })
            return
        }

        // First frame must authenticate the socket.
        if (!tag) {
            if (msg.t !== 'auth') {
                this.send(ws, { t: 'error', code: 'unauthorized' })
                ws.close(1008, 'auth required')
                return
            }
            const verified = await verifySupabaseToken(msg.token, this.env)
            if (!verified) {
                this.send(ws, { t: 'error', code: 'unauthorized' })
                ws.close(1008, 'invalid token')
                return
            }
            const room = await this.ctx.storage.get<RoomRecord>('room')
            if (!room) {
                this.send(ws, { t: 'error', code: 'room-not-found' })
                ws.close(1011, 'room gone')
                return
            }
            // A cup table seats only its own players. Anyone else watches: they
            // get the table and its totals and are never dealt in.
            if (room.cup && !room.cup.roster.includes(verified.userId)) {
                ws.serializeAttachment({ userId: verified.userId, viewer: true, at: Date.now() })
                this.closeExtraSockets(verified.userId)
                await this.loadGame()
                this.send(ws, { t: 'hello', roomCode: room.code, userId: verified.userId, hostUserId: null, isPublic: false, viewer: true })
                this.send(ws, await this.snapshotFor(verified.userId))
                await this.broadcastCup(room)
                return
            }
            // The code of a table never changes, so a block has to hold here too,
            // not only at the link. A check that cannot run lets them in.
            if (room.table && verified.userId !== room.hostUserId
                && await serviceRpc<boolean>(this.env, 'table_blocked', { p_host: room.hostUserId, p_visitor: verified.userId }).catch(() => false)) {
                this.send(ws, { t: 'error', code: 'room-not-found' })
                ws.close(1011, 'room gone')
                return
            }
            const hostHere = this.roomSockets(ws).some(s => s.userId === room.hostUserId)
            const roster = (await this.ctx.storage.get<Record<string, RosterEntry>>('roster')) ?? {}
            // The seat rules live in seats.ts: a seated player always gets
            // back in, a public table stays open to strangers until it deals,
            // and a full table in its lobby hands on a seat gone past its grace.
            await this.loadGame()
            const verdict = doorVerdict({
                userId: verified.userId,
                rosterIds: Object.keys(roster),
                liveIds: this.roomSockets(ws).map(s => s.userId),
                goneAt: Object.fromEntries(this.goneAt),
                isPublic: room.isPublic,
                phase: this.roomStatus(),
                now: Date.now(),
            })
            if (!verdict.seat) {
                this.send(ws, { t: 'error', code: 'room-full' })
                ws.close(1008, 'room full')
                return
            }
            if (verdict.evict) {
                delete roster[verdict.evict]
                this.loungeSpots.delete(verdict.evict)
                this.goneAt.delete(verdict.evict)
            }
            this.goneAt.delete(verified.userId)
            const entry = roster[verified.userId]
            const name = cleanName(msg.name)
            const skin = cleanSkin(msg.skin)
            if (entry) {
                if (name !== 'PLAYER') entry.name = name
                entry.skin = skin || entry.skin
            } else {
                roster[verified.userId] = { name, joinedAt: Date.now(), skin }
            }
            await this.ctx.storage.put('roster', roster)
            ws.serializeAttachment({ userId: verified.userId, at: Date.now() })
            this.closeExtraSockets(verified.userId)
            // Activity resets the GC clock.
            await this.touchGc()

            this.send(ws, { t: 'hello', roomCode: room.code, userId: verified.userId, hostUserId: room.hostUserId, isPublic: room.isPublic, table: room.table })
            await this.broadcastPresence(roster)
            // Catch the joiner up — lobby state or a running game.
            await this.loadGame()
            this.send(ws, await this.snapshotFor(verified.userId))
            // A reconnecting current player cancels their grace clock.
            await this.armTurnGrace()
            if (room.cup) await this.cupArrived(room)
            if (room.table) await this.tableSat(room, verified.userId, hostHere)
            return
        }

        // Viewers watch and vote. Nothing else they send changes the table.
        if (tag.viewer && msg.t !== 'ping' && msg.t !== 'cup-vote') return

        switch (msg.t) {
            case 'ping':
                this.send(ws, { t: 'pong', now: msg.now })
                return

            case 'cup-vote': {
                // One vote per viewer per table, for a seated player, while voting is open.
                const room = await this.ctx.storage.get<RoomRecord>('room')
                if (!room?.cup || !tag.viewer || !room.cup.roster.includes(msg.pick)) return
                if (!votingOpen(await this.cupSeries(room.cup))) return
                const votes = (await this.ctx.storage.get<Record<string, string>>('cupVotes')) ?? {}
                if (votes[tag.userId] === msg.pick) return
                votes[tag.userId] = msg.pick
                await this.ctx.storage.put('cupVotes', votes)
                await this.broadcastCup(room)
                return
            }

            case 'leave': {
                // Leaving the lobby removes the seat; leaving a running game
                // keeps the roster entry so the player can reconnect.
                await this.loadGame()
                if (!this.game) {
                    const roster = (await this.ctx.storage.get<Record<string, RosterEntry>>('roster')) ?? {}
                    delete roster[tag.userId]
                    await this.ctx.storage.put('roster', roster)
                    await this.dropSpot(tag.userId)
                }
                await this.tableLeft(ws, msg.back === true)
                ws.close(1000, 'left')
                return
            }

            case 'rename': {
                const roster = (await this.ctx.storage.get<Record<string, RosterEntry>>('roster')) ?? {}
                const entry = roster[tag.userId]
                if (entry && msg.name) {
                    const name = cleanName(msg.name)
                    entry.name = name
                    await this.ctx.storage.put('roster', roster)
                    await this.loadGame()
                    const seated = this.game?.engine.players.find(p => p.id === tag.userId)
                    if (seated) seated.name = name
                    await this.saveGame()
                    const room = await this.ctx.storage.get<RoomRecord>('room')
                    if (room?.table && room.hostUserId === tag.userId) {
                        await this.ctx.storage.put('room', { ...room, table: { ...room.table, hostName: name } })
                    }
                }
                await this.broadcastPresence(roster)
                return
            }

            case 'voice-join': {
                // Voice rides the authed game socket: only seated roster
                // members can mint a RealtimeKit token. Never blocks the game.
                const room = await this.ctx.storage.get<RoomRecord>('room')
                if (!room || !voiceConfigured(this.env)) {
                    this.send(ws, { t: 'error', code: 'voice-unavailable' })
                    return
                }
                try {
                    let meetingId = room.voiceMeetingId
                    if (!meetingId) {
                        meetingId = await createMeeting(this.env, `uno-${room.code}`)
                        // Two simultaneous joiners can race the creation —
                        // whoever persisted first wins, the loser's meeting
                        // is abandoned (free).
                        const latest = await this.ctx.storage.get<RoomRecord>('room')
                        if (latest?.voiceMeetingId) {
                            meetingId = latest.voiceMeetingId
                        } else if (latest) {
                            latest.voiceMeetingId = meetingId
                            await this.ctx.storage.put('room', latest)
                        }
                    }
                    const minted = this.voiceTokens.get(tag.userId)
                    let token: string
                    if (minted?.meetingId === meetingId) {
                        token = minted.token
                    } else {
                        const roster = (await this.ctx.storage.get<Record<string, RosterEntry>>('roster')) ?? {}
                        const name = roster[tag.userId]?.name ?? 'PLAYER'
                        // The room host gets the moderation preset (mute others).
                        token = await addParticipant(this.env, meetingId, {
                            name, customParticipantId: tag.userId, isHost: tag.userId === room.hostUserId,
                        })
                        this.voiceTokens.set(tag.userId, { meetingId, token })
                    }
                    this.send(ws, { t: 'voice-token', token, meetingId })
                    await this.touchGc()
                } catch (err) {
                    console.error('voice-join failed:', err)
                    this.send(ws, { t: 'error', code: 'voice-unavailable' })
                }
                return
            }

            case 'badge-up': {
                // A cosmetic "so-and-so reached a new badge" — relay to everyone
                // else at the table. No game state, no persistence.
                const tier = Number(msg.tier)
                // Mirrors BADGES.length in frontend/src/utils/badges.ts.
                if (!Number.isFinite(tier) || tier < 1 || tier > 20) return
                for (const s of this.roomSockets()) {
                    if (s.userId !== tag.userId) this.send(s.ws, { t: 'badge-up', userId: tag.userId, tier })
                }
                return
            }

            case 'chat': {
                // A quick phrase or typed text, rebuilt by chatFrame so only a
                // canonical phrase id or cleaned text reaches the table, and
                // echoed to everyone including the sender so one frame drives
                // every client's bubbles.
                const times = this.chatTimes.get(tag.userId) ?? []
                // Over the limit: drop silently — an error per spam tap is
                // itself spam. Checked before building, so a refused message
                // never lands in the history a reply can quote.
                if (!chatAllowed(times, Date.now())) return
                this.chatTimes.set(tag.userId, times)
                if (!(await this.relayChat(msg, tag.userId))) this.send(ws, { t: 'error', code: 'bad-message' })
                return
            }

            case 'lounge': {
                // The 3D table: relay a rebuilt act to the rest of the table,
                // only while people are at it: the lobby, and a player's own
                // table after a game, where they wait for the host's next deal.
                // Never the raw frame.
                await this.loadGame()
                const atTable = this.roomStatus() === 'lobby'
                    || (this.roomStatus() === 'finished' && !!(await this.ctx.storage.get<RoomRecord>('room'))?.table)
                if (!atTable) return
                const act = cleanLoungeAct(msg.act)
                if (!act) {
                    this.send(ws, { t: 'error', code: 'bad-message' })
                    return
                }
                const times = this.loungeTimes.get(tag.userId) ?? []
                // Over the limit: drop silently, like chat.
                if (!loungeAllowed(times, Date.now())) return
                this.loungeTimes.set(tag.userId, times)
                if (act.kind === 'move') this.loungeSpots.set(tag.userId, [act.x, act.z])
                for (const s of this.roomSockets()) {
                    if (s.userId !== tag.userId) this.send(s.ws, { t: 'lounge', userId: tag.userId, act })
                }
                // Where the card comes to rest, not every frame of a drag: one write per placement.
                // Private rooms only: a public table's strangers come and go, and it keeps spots in memory as before.
                if (act.kind === 'move' && !act.drag && !(await this.isRoomPublic())) await this.ctx.storage.put(`spot:${tag.userId}`, [act.x, act.z])
                return
            }

            case 'kick': {
                const roomRec = await this.ctx.storage.get<RoomRecord>('room')
                if (roomRec?.hostUserId !== tag.userId || msg.userId === tag.userId) {
                    this.send(ws, { t: 'error', code: 'not-host' })
                    return
                }
                const roster = (await this.ctx.storage.get<Record<string, RosterEntry>>('roster')) ?? {}
                delete roster[msg.userId]
                await this.ctx.storage.put('roster', roster)
                await this.dropSpot(msg.userId)
                const house = await this.houseSeats()
                if (msg.userId in house) {
                    delete house[msg.userId]
                    await this.ctx.storage.put('house', house)
                }
                for (const s of this.roomSockets()) {
                    if (s.userId === msg.userId) s.ws.close(1008, 'kicked')
                }
                await this.broadcastPresence(roster)
                // Mid-game, a kick is a forced elimination — the seat can't return.
                await this.loadGame()
                if (this.game && this.roomStatus() === 'playing') {
                    const events = forceEliminate(this.game, msg.userId)
                    if (events) await this.broadcastGame(events)
                }
                return
            }

            case 'start': {
                await this.loadGame()
                if (this.game && this.roomStatus() === 'playing') {
                    this.send(ws, { t: 'error', code: 'already-started' })
                    return
                }
                const roomRec = await this.ctx.storage.get<RoomRecord>('room')
                if (roomRec?.hostUserId !== tag.userId) {
                    this.send(ws, { t: 'error', code: 'not-host' })
                    return
                }
                const mode = isStackingMode(msg.stackingMode) ? msg.stackingMode
                    : isStackingMode(roomRec.stackingMode) ? roomRec.stackingMode : 'official'
                if (roomRec.isPublic) {
                    // Only from the lounge: dealing over a result screen would
                    // skip the return to the table and its seat clean-up.
                    if (this.roomStatus() !== 'lobby') {
                        this.send(ws, { t: 'error', code: 'already-started' })
                        return
                    }
                    const t = await this.getTimers()
                    delete t.startAt
                    delete t.nextHandAt
                    await this.putTimers(t)
                    if (!(await this.dealPublic(mode))) this.send(ws, { t: 'error', code: 'need-players' })
                    return
                }
                if (this.roomStatus() === 'lobby') {
                    // From the table: a short count so every screen plays the
                    // 3-2-1, then the alarm deals. A second START changes nothing.
                    const t = await this.getTimers()
                    const humans = new Set(this.roomSockets().map(s => s.userId)).size
                    const next = hostStartTick({ at: t.startAt }, { phase: 'lobby', humans, now: Date.now(), start: true })
                    if (next.at === undefined) {
                        this.send(ws, { t: 'error', code: 'need-players' })
                        return
                    }
                    if (next.at === t.startAt) return
                    if (roomRec.stackingMode !== mode) await this.ctx.storage.put('room', { ...roomRec, stackingMode: mode })
                    t.startAt = next.at
                    await this.putTimers(t)
                    await this.broadcastPresence()
                    return
                }
                // A rematch from the result screen deals at once.
                if (!(await this.dealPrivate(mode))) this.send(ws, { t: 'error', code: 'need-players' })
                return
            }

            case 'invite': {
                // The socket is what proves membership: this DO authenticated
                // it into this room. Nothing else can make that claim, which
                // is the whole reason the invite does not go straight from
                // the client to Supabase.
                await this.loadGame()
                const target = String(msg.userId ?? '')
                if (!target) return
                if (this.roomStatus() !== 'lobby') {
                    this.send(ws, { t: 'invite-result', userId: target, result: 'not-in-lobby' })
                    return
                }
                const roomRec = await this.ctx.storage.get<RoomRecord>('room')
                if (!roomRec) return
                // Only the room knows how full it is and what rules it deals.
                const result = await sendRoomInvite(this.env, tag.userId, target, roomRec.code, {
                    players: this.roomSockets().length,
                    mode: String(roomRec.stackingMode ?? 'official'),
                })
                this.send(ws, { t: 'invite-result', userId: target, result })
                await this.touchGc()
                return
            }

            case 'intent': {
                const game = await this.loadGame()
                if (!game || this.roomStatus() !== 'playing') {
                    this.send(ws, { t: 'error', code: 'not-started', intentId: msg.id })
                    return
                }

                // Catching a missed UNO call is window-gated room state, not a rule.
                if (msg.action.kind === 'CATCH_UNO') {
                    const target = msg.action.targetUserId
                    const t = await this.getTimers()
                    const targetPlayer = game.engine.players.find(p => p.id === target)
                    const caller = game.engine.players.find(p => p.id === tag.userId)
                    const windowOpen = t.catchFor === target && (t.catchAt ?? 0) > Date.now()
                    if (!windowOpen || !caller || caller.isEliminated || target === tag.userId || !targetPlayer || targetPlayer.isEliminated
                        || targetPlayer.hand.length !== 1 || game.engine.hasCalledUno[target]) {
                        this.send(ws, { t: 'error', code: 'invalid-intent', intentId: msg.id })
                        return
                    }
                    delete t.catchAt
                    delete t.catchFor
                    await this.putTimers(t)
                    const events = applyUnoCatch(game, target)
                    events.push({ t: 'UNO_WINDOW_CLOSED', playerId: target })
                    await this.broadcastGame(events, msg.id)
                    return
                }

                const res = applyIntent(game, tag.userId, msg.action)
                if (!res.ok) {
                    this.send(ws, { t: 'error', code: 'invalid-intent', intentId: msg.id })
                    return
                }
                // A MERCY call is allowed on your own turn and repeatable, so
                // it neither restarts the clock nor counts as playing the turn.
                const turnMove = msg.action.kind !== 'CALL_UNO'
                if (turnMove) clearTimeouts(game, tag.userId)
                await this.broadcastGame(res.events, msg.id, turnMove ? tag.userId : undefined)
                return
            }

            default:
                this.send(ws, { t: 'error', code: 'bad-message' })
        }
    }

    // The closing socket is still enumerable in getWebSockets() while these
    // handlers run — exclude it or it counts itself as connected.
    private markGone(ws: WebSocket) {
        const tag = ws.deserializeAttachment() as SocketTag
        if (!tag || !('userId' in tag)) return
        if (this.roomSockets(ws).some(s => s.userId === tag.userId)) return
        this.goneAt.set(tag.userId, Date.now())
    }

    async webSocketClose(ws: WebSocket) {
        this.markGone(ws)
        await this.tableLeft(ws)
        await this.broadcastPresence(undefined, ws)
        await this.armTurnGrace(ws)
    }

    async webSocketError(ws: WebSocket) {
        this.markGone(ws)
        await this.tableLeft(ws)
        await this.broadcastPresence(undefined, ws)
        await this.armTurnGrace(ws)
    }

    // The single alarm dispatches whichever clocks are due: catch-window
    // expiry, turn grace for an absent player, the turn limit, lobby
    // auto-start, house seats, the return to the lounge, result-save
    // retries, and room GC.
    async alarm() {
        // The '!cup' instance runs the cup director and has no room clocks.
        if (await this.ctx.storage.get('cupDirector')) {
            await this.runCupDirector()
            return
        }
        const now = Date.now()
        const t = await this.getTimers()

        const catchDue = !!t.catchAt && t.catchAt <= now
        const catchWho = t.catchFor
        if (catchDue) { delete t.catchAt; delete t.catchFor }

        const graceDue = !!t.graceAt && t.graceAt <= now
        const graceSeat = t.graceSeat
        if (graceDue) { delete t.graceAt; delete t.graceSeat }

        const turnDue = !!t.turnAt && t.turnAt <= now
        const turnSeat = t.turnSeat
        if (turnDue) { delete t.turnAt; delete t.turnSeat }

        const startDue = !!t.startAt && t.startAt <= now
        if (startDue) delete t.startAt

        const houseDue = !!t.houseAt && t.houseAt <= now
        if (houseDue) { delete t.houseAt; delete t.houseFor }

        const nextHandDue = !!t.nextHandAt && t.nextHandAt <= now
        if (nextHandDue) delete t.nextHandAt

        const resultsDue = !!t.resultsAt && t.resultsAt <= now
        if (resultsDue) delete t.resultsAt

        const gcDue = !!t.gcAt && t.gcAt <= now
        if (gcDue) t.gcAt = now + gcWindowMs(await this.isRoomPublic())
        await this.putTimers(t)

        if (catchDue && catchWho) {
            await this.loadGame()
            if (this.game && this.roomStatus() === 'playing') {
                await this.broadcastGame([{ t: 'UNO_WINDOW_CLOSED', playerId: catchWho }])
            }
        }

        if (graceDue && graceSeat) {
            await this.loadGame()
            const s = this.game?.engine
            const connected = await this.liveIds()
            if (this.game && s && this.roomStatus() === 'playing'
                && s.players[s.currentPlayerIndex]?.id === graceSeat
                && !connected.has(graceSeat)) {
                await this.broadcastGame(timeOutTurn(this.game, graceSeat, false))
            }
        }

        // The limit ran out. A seat that dropped is usually the grace clock's
        // (above, it acts sooner); if the limit lands first it still times out,
        // as absent, so going offline across the deadline cannot stop the clock.
        if (turnDue && turnSeat) {
            await this.loadGame()
            const s = this.game?.engine
            const connected = await this.liveIds()
            const due = this.game && s && this.roomStatus() === 'playing'
                ? dueTimeout(turnSeat, s.players[s.currentPlayerIndex]?.id ?? null, connected)
                : null
            if (this.game && due) await this.broadcastGame(timeOutTurn(this.game, due.seat, due.present))
        }

        if (startDue) {
            // The countdown hit zero: deal to whoever is connected, plus the
            // house seats at a public table. A table that cannot deal reopens
            // and the presence frame clears every clock.
            await this.loadGame()
            const roomRec = await this.ctx.storage.get<RoomRecord>('room')
            if (roomRec?.cup) {
                if (this.roomStatus() !== 'playing') await this.cupDeal(roomRec)
            } else if (roomRec && this.roomStatus() === 'lobby') {
                const mode = roomRec.stackingMode as StackingMode
                const dealt = roomRec.isPublic ? await this.dealPublic(mode) : await this.dealPrivate(mode)
                if (!dealt) await this.broadcastPresence()
            }
        }

        // A deal above re-arms the clock for its first house turn; that turn
        // waits for its own pause rather than going now.
        if (houseDue && (await this.getTimers()).houseAt === undefined) await this.houseTick()

        if (nextHandDue) {
            await this.loadGame()
            if ((await this.isRoomPublic()) && this.roomStatus() === 'finished') await this.nextHand()
        }

        // Last, so a slow database never holds up the game clocks above.
        if (resultsDue) {
            const pending = (await this.ctx.storage.get<ResultBatch[]>('pendingResults')) ?? []
            const left = await retryResults(pending, this.env)
            // A game that ended while those requests were out appended its batch
            // (queueResults); writing back only what was read would drop it.
            const added = ((await this.ctx.storage.get<ResultBatch[]>('pendingResults')) ?? []).slice(pending.length)
            await this.armResults([...left, ...added])
        }

        // An alarm that threw after clearing resultsAt left these without a clock.
        const unsaved = await this.ctx.storage.get<ResultBatch[]>('pendingResults')
        if (unsaved && !(await this.getTimers()).resultsAt) await this.armResults(unsaved)

        // A room still holding unsaved results waits for them: deleteAll would drop the game.
        if (gcDue && this.roomSockets().length === 0 && !unsaved) {
            const roomRec = await this.ctx.storage.get<RoomRecord>('room')
            if (roomRec?.isPublic) {
                await directoryStub(this.env).fetch('https://do/dir-unregister', {
                    method: 'POST', body: JSON.stringify({ code: roomRec.code }),
                })
            }
            if (roomRec?.voiceMeetingId) await deactivateMeeting(this.env, roomRec.voiceMeetingId)
            await this.ctx.storage.deleteAll()
            this.chatRecent = null
            this.chatTimes.clear()
            this.game = undefined
            this.roomIsPublic = undefined
            this.loungeSpots.clear()
            this.spotsLoaded = false
        }
    }

    private closeExtraSockets(userId: string) {
        // getWebSockets() lists the newest first, so order by when each signed in.
        const at = (ws: WebSocket) => (ws.deserializeAttachment() as SocketTag)?.at ?? 0
        const own = this.roomSockets().filter(s => s.userId === userId && s.ws.readyState === WebSocket.OPEN).map(s => s.ws)
            .sort((a, b) => at(a) - at(b))
        for (const ws of overCap(own, MAX_SOCKETS_PER_USER)) ws.close(1008, 'too many connections')
    }

    private roomSockets(exclude?: WebSocket): { ws: WebSocket; userId: string; viewer?: boolean }[] {
        const sockets: { ws: WebSocket; userId: string; viewer?: boolean }[] = []
        for (const ws of this.ctx.getWebSockets()) {
            if (ws === exclude) continue
            const tag = ws.deserializeAttachment() as SocketTag
            if (tag && 'userId' in tag) sockets.push({ ws, userId: tag.userId, viewer: tag.viewer })
        }
        return sockets
    }

    private send(ws: WebSocket, msg: ServerMsg) {
        try {
            ws.send(JSON.stringify(msg))
        } catch { /* socket already gone */ }
    }

    private async broadcastPresence(rosterIn?: Record<string, RosterEntry>, exclude?: WebSocket) {
        const roster = rosterIn ?? (await this.ctx.storage.get<Record<string, RosterEntry>>('roster')) ?? {}
        const sockets = this.roomSockets(exclude)
        const connectedIds = new Set(sockets.map(s => s.userId))
        const house = await this.houseSeats()
        const players: PresencePlayer[] = [...Object.entries(roster), ...Object.entries(house)]
            .sort((a, b) => a[1].joinedAt - b[1].joinedAt)
            .map(([userId, entry]) => ({ userId, name: entry.name, connected: connectedIds.has(userId) || userId in house, skin: entry.skin }))
        // Presence changes are exactly when the auto-start clock moves, so the
        // frame carries it and the clients never need to poll.
        // The host's countdown counts players still seated: a socket the host just kicked may not have closed yet.
        const seated = [...connectedIds].filter(id => id in roster).length
        const auto = await this.tickAutoStart(connectedIds.size, seated)
        await this.loadSpots()
        const spots = Object.fromEntries([...this.loungeSpots].filter(([id]) => id in roster || id in house))
        const frame: ServerMsg = { t: 'presence', players, ...auto, ...(Object.keys(spots).length ? { spots } : {}) }
        for (const { ws } of sockets) {
            this.send(ws, frame)
        }
        // Pass the connected count: this path runs from close handlers where
        // the closing socket is excluded, and roomSockets() would recount it.
        await this.refreshDirectory(roster, connectedIds.size)
        await this.armHouse()
    }

    /** After hibernation, read the stored spots back once; a newer one in memory wins. */
    private async loadSpots(): Promise<void> {
        if (this.spotsLoaded) return
        this.spotsLoaded = true
        const saved = await this.ctx.storage.list<[number, number]>({ prefix: 'spot:' })
        for (const [key, spot] of saved) {
            const id = key.slice('spot:'.length)
            if (!this.loungeSpots.has(id)) this.loungeSpots.set(id, spot)
        }
    }

    /** A player who left or was removed takes their card's spot with them. */
    private async dropSpot(userId: string): Promise<void> {
        this.loungeSpots.delete(userId)
        await this.ctx.storage.delete(`spot:${userId}`)
    }

    /** Advance the auto-start clock; returns the presence-frame fields. */
    private async tickAutoStart(humans: number, seated: number): Promise<{ autoStartInMs?: number }> {
        // A cup table's deal clock belongs to the cup code (cupDeal, cupGameOver):
        // the lobby rules here would delete it between games and stall the table.
        if ((await this.ctx.storage.get<RoomRecord>('room'))?.cup) return {}
        const isPublic = await this.isRoomPublic()
        await this.loadGame()
        const t = await this.getTimers()
        const now = Date.now()
        const input = { phase: this.roomStatus(), humans: isPublic ? humans : seated, now }
        const next = isPublic ? autoStartTick({ at: t.startAt }, { ...input, isPublic }) : hostStartTick({ at: t.startAt }, input)
        if (next.at !== t.startAt) {
            if (next.at === undefined) delete t.startAt; else t.startAt = next.at
            await this.putTimers(t)
        }
        return next.at === undefined ? {} : { autoStartInMs: Math.max(0, next.at - now) }
    }

    /**
     * Publish this room's snapshot to the public directory so the landing page
     * can render it without a round trip per room. Private rooms are never in
     * the directory, so they skip it entirely.
     *
     * Never allowed to fail loudly: the directory is a shop window, and a
     * window that will not update must not take the game down with it.
     */
    private async refreshDirectory(roster: Record<string, RosterEntry>, connected?: number): Promise<void> {
        try {
            if (!(await this.isRoomPublic())) return
            const room = await this.ctx.storage.get<RoomRecord>('room')
            if (!room) return
            const humans = connected ?? this.humanCount()
            // A hibernated DO wakes with `game` unloaded and roomStatus()
            // reads it directly — without this, the presence broadcast a
            // backgrounded phone triggers would report a playing or finished
            // room as a fresh lobby and hand it back to quick match.
            await this.loadGame()
            const house = Object.values(await this.houseSeats())
            const players = Object.keys(roster).length + house.length
            const skins = [...Object.values(roster), ...house].map(e => e.skin).filter(Boolean) as string[]
            const body = JSON.stringify({
                code: room.code,
                snapshot: {
                    players,
                    connected: humans + house.length,
                    // Quick match sorts on people, so they concentrate.
                    humans,
                    // By people connected: the door hands a closed tab's
                    // seat to the next stranger, and a person always
                    // takes a seat over a house player.
                    seatsFree: Math.max(0, PUBLIC_SEATS - humans),
                    // Kept alongside status so a rollback still reads sane entries.
                    inProgress: this.roomStatus() === 'playing',
                    status: this.roomStatus(),
                    mode: room.stackingMode,
                    skins,
                },
            })
            // Every room shares one list, so the same news twice in 5 s is sent once.
            if (body === this.dirSent.body && Date.now() - this.dirSent.at < 5_000) return
            const res = await directoryStub(this.env).fetch('https://do/dir-register', { method: 'POST', body })
            if (res.ok) this.dirSent = { body, at: Date.now() }
        } catch {
            // Directory unreachable — the room plays on regardless.
        }
    }
}
