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

export type CupEmailKind = 'invite' | 'checkin' | 'live'

export interface CupEmailInput {
    cupId: number
    username: string
    role: 'qualifier' | 'reserve' | null
    seed: number | null
    unsubscribeUrl: string
}

const SITE = 'https://open-mercy.com/'
const WHEN = 'Saturday at 15:00 UTC (8:30 pm in India)'

function ordinal(n: number): string {
    const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'
    return `${n}${s}`
}

function escapeHtml(s: string): string {
    return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

/** Subject, plain text and HTML for one player. Plain words, one action, one way out. */
export function cupEmail(kind: CupEmailKind, e: CupEmailInput): { subject: string; text: string; html: string } {
    const reserve = e.role === 'reserve'
    const reserveNo = (e.seed ?? 51) - 50
    let subject: string
    let lines: string[]
    let cta: { label: string; url: string }
    let why: string

    if (kind === 'invite') {
        subject = reserve ? `You're reserve #${reserveNo} for the Mercy Cup knockout` : "You're in the Mercy Cup knockout"
        lines = reserve
            ? [`You finished the qualifier ${ordinal(e.seed ?? 51)}, just outside the top 50.`, `If a qualifier doesn't check in, their seat goes to the reserves who checked in, in order. Round 1 is ${WHEN}.`, 'Check in on the cup card in the 30 minutes before to stay in line.']
            : [`You finished the qualifier ${ordinal(e.seed ?? 1)}. Round 1 is ${WHEN}: tables of 5, 3 games each.`, 'Check in on the cup card in the 30 minutes before, or your seat goes to a reserve.']
        cta = { label: 'See the cup', url: `${SITE}leaderboard/cup` }
        why = `You got this because you made the Mercy Cup #${e.cupId} knockout.`
    } else if (kind === 'checkin') {
        subject = 'Check-in is open. Your seat is waiting'
        lines = reserve
            ? ['Check-in for the next round of the Mercy Cup is open for 30 minutes.', 'Check in to stay in line for a seat a qualifier leaves empty.']
            : ['Check-in for the next round of the Mercy Cup is open for 30 minutes.', 'Check in on the cup card to keep your seat. Miss it and the seat goes to a reserve.']
        cta = { label: 'Check in', url: SITE }
        why = `You got this because you're in the Mercy Cup #${e.cupId} knockout.`
    } else {
        subject = 'Round 1 of the Mercy Cup starts now'
        lines = ['50 players, 10 tables, 3 games each. The top 2 at every table go through.', 'Pick a table and vote for who wins it. Voting closes after everyone’s first turn.']
        cta = { label: 'Watch and vote', url: `${SITE}leaderboard/cup` }
        why = `You got this because you followed the Mercy Cup #${e.cupId} knockout.`
    }

    const hello = `Hi ${e.username},`
    const footer = `${why} Cup emails only, never ads.`
    const text = [hello, '', ...lines, '', `${cta.label}: ${cta.url}`, '', footer, `Stop cup emails: ${e.unsubscribeUrl}`].join('\n')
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
}

/**
 * Sends one kind of email to these players, 100 to a request (Resend's batch
 * limit). Returns how many went out. A failed batch is logged and skipped:
 * a late or second copy of a cup email does more harm than a missing one.
 */
export async function sendCupEmails(env: CupEmailEnv, workerUrl: string, cupId: number, kind: CupEmailKind, rows: CupEmailRow[]): Promise<number> {
    if (!cupEmailConfigured(env) || !rows.length) return 0
    const from = env.CUP_EMAIL_FROM || 'Open Mercy <cup@open-mercy.com>'
    let sent = 0
    for (let i = 0; i < rows.length; i += 100) {
        const batch = await Promise.all(rows.slice(i, i + 100).map(async (r) => {
            const unsubscribeUrl = `${workerUrl}/cup/unsubscribe?u=${encodeURIComponent(r.user_id)}&t=${await signUser(r.user_id, env.CUP_EMAIL_SECRET!)}`
            const mail = cupEmail(kind, { cupId, username: r.username, role: r.role, seed: r.seed, unsubscribeUrl })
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
