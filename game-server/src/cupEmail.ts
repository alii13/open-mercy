/**
 * Mercy Cup emails (supabase/mercy-cup-follow.sql), sent by the cup director
 * through Resend. Without the RESEND_API_KEY and CUP_EMAIL_SECRET secrets
 * nothing is sent and /health says cupEmail:false, the same as web push.
 */

export interface CupEmailEnv {
    /** Wrangler secret from the email service. */
    RESEND_API_KEY?: string
    /** Wrangler secret: signs the one-click unsubscribe links. */
    CUP_EMAIL_SECRET?: string
    /** Optional override of the sender; the domain must be verified in Resend. */
    CUP_EMAIL_FROM?: string
}

export function cupEmailConfigured(env: CupEmailEnv): boolean {
    return !!env.RESEND_API_KEY && !!env.CUP_EMAIL_SECRET
}

export type CupEmailKind = 'invite' | 'checkin' | 'live' | 'soon'

export interface CupEmailInput {
    cupId: number
    username: string
    role: 'qualifier' | 'reserve' | null
    seed: number | null
    unsubscribeUrl: string
    /** The round the email is about. */
    round?: 1 | 2 | 3
    /** When that round starts (ISO). */
    startsAt?: string
    /** Two-letter country from the player's profile: picks the local time shown. */
    country?: string | null
    /** Whether they have checked in for the round; unknown when the lookup failed. */
    checkedIn?: boolean
}

const SITE = 'https://open-mercy.com/'

/** The time zones a country's players see. Countries that span several show their main two. */
const ZONES: Record<string, { zone: string; label?: string }[]> = {
    US: [{ zone: 'America/New_York', label: 'Eastern' }, { zone: 'America/Los_Angeles', label: 'Pacific' }],
    CA: [{ zone: 'America/Toronto', label: 'Eastern' }, { zone: 'America/Vancouver', label: 'Pacific' }],
    AU: [{ zone: 'Australia/Sydney', label: 'Sydney' }, { zone: 'Australia/Perth', label: 'Perth' }],
    BR: [{ zone: 'America/Sao_Paulo', label: 'Brasília time' }],
    IN: [{ zone: 'Asia/Kolkata', label: 'India time' }],
    MX: [{ zone: 'America/Mexico_City', label: 'Mexico City time' }],
    ID: [{ zone: 'Asia/Jakarta', label: 'Jakarta time' }],
    GB: [{ zone: 'Europe/London' }], IE: [{ zone: 'Europe/Dublin' }], PT: [{ zone: 'Europe/Lisbon' }],
    ES: [{ zone: 'Europe/Madrid' }], FR: [{ zone: 'Europe/Paris' }], DE: [{ zone: 'Europe/Berlin' }],
    IT: [{ zone: 'Europe/Rome' }], NL: [{ zone: 'Europe/Amsterdam' }], BE: [{ zone: 'Europe/Brussels' }],
    PL: [{ zone: 'Europe/Warsaw' }], SE: [{ zone: 'Europe/Stockholm' }], RO: [{ zone: 'Europe/Bucharest' }],
    GR: [{ zone: 'Europe/Athens' }], TR: [{ zone: 'Europe/Istanbul' }], UA: [{ zone: 'Europe/Kyiv' }],
    EG: [{ zone: 'Africa/Cairo' }], NG: [{ zone: 'Africa/Lagos' }], KE: [{ zone: 'Africa/Nairobi' }],
    ZA: [{ zone: 'Africa/Johannesburg' }], MA: [{ zone: 'Africa/Casablanca' }], MG: [{ zone: 'Indian/Antananarivo' }],
    AE: [{ zone: 'Asia/Dubai' }], SA: [{ zone: 'Asia/Riyadh' }], PK: [{ zone: 'Asia/Karachi' }],
    BD: [{ zone: 'Asia/Dhaka' }], NP: [{ zone: 'Asia/Kathmandu' }], LK: [{ zone: 'Asia/Colombo' }],
    TH: [{ zone: 'Asia/Bangkok' }], VN: [{ zone: 'Asia/Ho_Chi_Minh' }], MY: [{ zone: 'Asia/Kuala_Lumpur' }],
    SG: [{ zone: 'Asia/Singapore' }], PH: [{ zone: 'Asia/Manila' }], JP: [{ zone: 'Asia/Tokyo' }],
    KR: [{ zone: 'Asia/Seoul' }], NZ: [{ zone: 'Pacific/Auckland' }],
    AR: [{ zone: 'America/Argentina/Buenos_Aires' }], CL: [{ zone: 'America/Santiago' }], CO: [{ zone: 'America/Bogota' }],
    PE: [{ zone: 'America/Lima' }], VE: [{ zone: 'America/Caracas' }], EC: [{ zone: 'America/Guayaquil' }],
}

function countryName(code: string): string {
    try {
        return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code
    } catch {
        return code
    }
}

function clock(date: Date, timeZone: string, withDay: boolean): string {
    return new Intl.DateTimeFormat('en-US', { timeZone, weekday: withDay ? 'long' : undefined, hour: 'numeric', minute: '2-digit' }).format(date)
}

/** "Saturday 10:00 AM Eastern, 7:00 AM Pacific (Saturday 15:00 UTC)": the player's own time first, UTC always. */
export function cupWhen(startsAt: string, country?: string | null): string {
    const date = new Date(startsAt)
    const utc = `${new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date)} UTC`
    const zones = country ? ZONES[country.toUpperCase()] : undefined
    if (!zones) return utc
    try {
        const firstDay = clock(date, zones[0]!.zone, true).split(' ')[0]
        const local = zones.map((z, i) => {
            const day = clock(date, z.zone, true).split(' ')[0]
            const time = clock(date, z.zone, i === 0 || day !== firstDay)
            return `${time} ${z.label ?? `in ${countryName(country!.toUpperCase())}`}`
        })
        return `${local.join(', ')} (${utc})`
    } catch {
        // An unknown zone must not stop the email: UTC alone is still right.
        return utc
    }
}

function ordinal(n: number): string {
    const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'
    return `${n}${s}`
}

function escapeHtml(s: string): string {
    return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

const ROUND_NAME = { 1: 'round 1', 2: 'the semi-finals', 3: 'the final' } as const
const CARD = 'the gold Mercy Cup card at the top of the open-mercy.com home page'

/** Subject, plain text and HTML for one player. Plain words, one action, one way out. */
export function cupEmail(kind: CupEmailKind, e: CupEmailInput): { subject: string; text: string; html: string } {
    const reserve = e.role === 'reserve'
    const reserveNo = (e.seed ?? 51) - 50
    const round = e.round ?? 1
    const roundName = ROUND_NAME[round]
    const starts = e.startsAt ? `${roundName[0]!.toUpperCase()}${roundName.slice(1)} ${round === 2 ? 'start' : 'starts'} ${cupWhen(e.startsAt, e.country)}.` : ''
    let subject: string
    let lines: string[]
    let cta: { label: string; url: string }
    let why: string

    if (kind === 'invite') {
        subject = reserve ? `You're reserve #${reserveNo} for the Mercy Cup knockout` : "You're in the Mercy Cup knockout"
        lines = reserve
            ? [
                `You finished the qualifier ${ordinal(e.seed ?? 51)}, so you're reserve #${reserveNo} for the knockout. If a qualifier doesn't check in, their seat goes to the reserves who checked in, in order.`,
                starts,
                `1. In the 30 minutes before, open ${CARD}. Tap CHECK IN AS RESERVE to stay in line.`,
                '2. If a seat opens for you, the card shows GO TO MY TABLE when round 1 starts. Tap it. Your table deals 3 minutes later.',
                '3. Each table plays 3 games, and the 2 players with the most points go through to the semi-finals the next day.',
                "We'll email you when check-in opens.",
            ]
            : [
                `You finished the qualifier ${ordinal(e.seed ?? 1)}, so you're one of the 50 players in the knockout.`,
                starts,
                `1. In the 30 minutes before, open ${CARD}. Tap CHECK IN, or your seat goes to a reserve.`,
                "2. When round 1 starts, the card shows GO TO MY TABLE. Tap it. Your table deals 3 minutes later, and anyone who isn't there is out.",
                '3. You play 3 games with 4 other players. The 2 with the most points go through.',
                'The semi-finals are the next day at the same time, with check-in again. Each semi-final winner goes to the final, which starts as soon as the semi-finals end. The top 3 win a Mercy Cup medal and 24, 12 or 6 hours of 2x points.',
                "We'll email you when check-in opens.",
            ]
        cta = { label: 'Open Open Mercy', url: SITE }
        why = `You got this because you made the Mercy Cup #${e.cupId} knockout.`
    } else if (kind === 'checkin') {
        subject = 'Check-in is open. Your seat is waiting'
        lines = reserve
            ? [
                `Check-in for ${roundName} of the Mercy Cup is open for 30 minutes. ${starts}`,
                `Open ${CARD} and tap CHECK IN AS RESERVE to stay in line for a seat a qualifier leaves empty.`,
                'If you get a seat, the card shows GO TO MY TABLE when the round starts. Tap it. Your table deals 3 minutes later.',
            ]
            : [
                `Check-in for ${roundName} of the Mercy Cup is open for 30 minutes. ${starts}`,
                `Open ${CARD} and tap CHECK IN. Miss it and your seat goes to a reserve.`,
                "When the round starts, the card shows GO TO MY TABLE. Tap it. Your table deals 3 minutes later, and anyone who isn't there is out.",
            ]
        cta = { label: 'Check in', url: SITE }
        why = `You got this because you're in the Mercy Cup #${e.cupId} knockout.`
    } else if (kind === 'soon') {
        const go = "When the round starts, the card shows GO TO MY TABLE. Tap it. Your table waits 3 minutes for everyone, then deals."
        if (e.checkedIn === true) {
            subject = `${roundName[0]!.toUpperCase()}${roundName.slice(1)} of the Mercy Cup starts in 5 minutes`
            lines = reserve
                ? [`You're checked in as a reserve. ${starts}`, `Keep ${CARD} open. If a qualifier doesn't show, the card shows GO TO MY TABLE when the round starts. Tap it. Your table waits 3 minutes, then deals.`]
                : [`You're checked in. ${starts}`, `Open ${CARD}. ${go}`]
        } else if (e.checkedIn === false) {
            subject = '5 minutes left to check in for the Mercy Cup'
            lines = reserve
                ? [`Check-in closes when ${roundName} starts. ${starts}`, `Open ${CARD} and tap CHECK IN AS RESERVE now to stay in line for an empty seat.`]
                : [`Check-in closes when ${roundName} starts. ${starts}`, `Open ${CARD} and tap CHECK IN now, or your seat goes to a reserve.`, go]
        } else {
            subject = `${roundName[0]!.toUpperCase()}${roundName.slice(1)} of the Mercy Cup starts in 5 minutes`
            lines = [starts, `If you haven't checked in, open ${CARD} and tap CHECK IN now.`, go]
        }
        cta = { label: 'Open Open Mercy', url: SITE }
        why = `You got this because you're in the Mercy Cup #${e.cupId} knockout.`
    } else {
        subject = 'Round 1 of the Mercy Cup starts now'
        lines = ['50 players, 10 tables, 3 games each. The top 2 at every table go through.', 'Pick a table and vote for who wins it. Voting closes after everyone’s first turn.']
        cta = { label: 'Watch and vote', url: `${SITE}leaderboard/cup` }
        why = `You got this because you followed the Mercy Cup #${e.cupId} knockout.`
    }
    lines = lines.map(l => l.trim()).filter(Boolean)

    const hello = `Hi ${e.username},`
    const footer = `${why} Cup emails only, never ads.`
    const text = [hello, '', ...lines.flatMap(l => [l, '']), `${cta.label}: ${cta.url}`, '', footer, `Stop cup emails: ${e.unsubscribeUrl}`].join('\n')
    const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f2f1ee;font-family:Helvetica,Arial,sans-serif;color:#1b1a18">
<table role="presentation" width="100%" style="max-width:480px;margin:0 auto;background:#0a0a0b;border-radius:16px;color:#f3efe6"><tr><td style="padding:28px 24px">
<p style="margin:0 0 16px;font-size:12px;letter-spacing:0.14em;color:#e2b04f">MERCY CUP #${e.cupId}</p>
<p style="margin:0 0 12px;font-size:16px">${escapeHtml(hello)}</p>
${lines.map(l => `<p style="margin:0 0 12px;font-size:15px;line-height:22px;color:#c9c3b8">${escapeHtml(l)}</p>`).join('\n')}
<p style="margin:20px 0 0"><a href="${cta.url}" style="display:inline-block;padding:14px 22px;border-radius:12px;background:#e2b04f;color:#1a1408;font-weight:700;text-decoration:none">${escapeHtml(cta.label)}</a></p>
</td></tr></table>
<p style="max-width:480px;margin:16px auto 0;font-size:12px;line-height:18px;color:#8a867e">${escapeHtml(footer)} <a href="${escapeHtml(e.unsubscribeUrl)}" style="color:#6b6760">Stop cup emails</a></p>
</body></html>`
    return { subject, text, html }
}

const encoder = new TextEncoder()

async function hmacKey(secret: string): Promise<CryptoKey> {
    return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}

function toBase64Url(bytes: ArrayBuffer): string {
    return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(s: string): Uint8Array {
    const b = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
    return Uint8Array.from(b, c => c.charCodeAt(0))
}

/** The unsubscribe token for one player: an HMAC of their id. */
export async function signUser(userId: string, secret: string): Promise<string> {
    return toBase64Url(await crypto.subtle.sign('HMAC', await hmacKey(secret), encoder.encode(`cup-unsubscribe:${userId}`)))
}

export async function verifyUser(userId: string, token: string, secret: string): Promise<boolean> {
    try {
        return await crypto.subtle.verify('HMAC', await hmacKey(secret), fromBase64Url(token), encoder.encode(`cup-unsubscribe:${userId}`))
    } catch {
        return false
    }
}

export interface CupEmailRow {
    user_id: string
    email: string
    username: string
    role: 'qualifier' | 'reserve' | null
    seed: number | null
    country?: string | null
    checkedIn?: boolean
}

/** The round an email is about, and when it starts. */
export interface CupEmailRound {
    round?: 1 | 2 | 3
    startsAt?: string
}

/**
 * Sends one kind of email to these players, 100 to a request (Resend's batch
 * limit). Returns how many went out. A failed batch is logged and skipped:
 * a late or second copy of a cup email does more harm than a missing one.
 */
export async function sendCupEmails(env: CupEmailEnv, workerUrl: string, cupId: number, kind: CupEmailKind, rows: CupEmailRow[], at: CupEmailRound = {}): Promise<number> {
    if (!cupEmailConfigured(env) || !rows.length) return 0
    const from = env.CUP_EMAIL_FROM || 'Open Mercy <cup@open-mercy.com>'
    let sent = 0
    for (let i = 0; i < rows.length; i += 100) {
        const batch = await Promise.all(rows.slice(i, i + 100).map(async (r) => {
            const unsubscribeUrl = `${workerUrl}/cup/unsubscribe?u=${encodeURIComponent(r.user_id)}&t=${await signUser(r.user_id, env.CUP_EMAIL_SECRET!)}`
            const mail = cupEmail(kind, { cupId, username: r.username, role: r.role, seed: r.seed, unsubscribeUrl, country: r.country, checkedIn: r.checkedIn, ...at })
            return {
                from,
                to: [r.email],
                subject: mail.subject,
                text: mail.text,
                html: mail.html,
                headers: { 'List-Unsubscribe': `<${unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
            }
        }))
        try {
            const res = await fetch('https://api.resend.com/emails/batch', {
                method: 'POST',
                headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
                body: JSON.stringify(batch),
                signal: AbortSignal.timeout(15_000),
            })
            if (res.ok) sent += batch.length
            else console.log('cup email batch failed', kind, res.status, (await res.text()).slice(0, 200))
        } catch (err) {
            console.log('cup email batch failed', kind, String(err))
        }
    }
    return sent
}
