/**
 * Web push reminders on the server: the wording and timing rules live in
 * shared/nudge.ts, and what a browser may subscribe with is checked here.
 */

export * from '../../shared/nudge'

/**
 * The browsers' own push services. The hourly sender POSTs to whatever
 * endpoint a row holds, so anything else is refused at the door.
 */
function isPushService(host: string): boolean {
    return host === 'fcm.googleapis.com'
        || host === 'updates.push.services.mozilla.com'
        || host === 'web.push.apple.com'
        || host.endsWith('.notify.windows.com')
}

const B64URL = /^[A-Za-z0-9_-]+$/
const DAY = /^\d{4}-\d{2}-\d{2}$/

function validTz(tz: unknown): tz is string {
    if (typeof tz !== 'string' || tz.length > 64) return false
    try {
        new Intl.DateTimeFormat('en', { timeZone: tz })
        return true
    } catch {
        return false
    }
}

/** What the browser sends to /push/subscribe, checked and shaped as a row. */
export function cleanSubscription(raw: unknown) {
    const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>
    const sub = b.subscription ?? {}
    const endpoint = sub.endpoint
    const p256dh = sub.keys?.p256dh
    const auth = sub.keys?.auth
    // No quotes, commas, brackets or spaces: push.ts lists endpoints in one PostgREST in.() filter.
    if (typeof endpoint !== 'string' || endpoint.length > 1024 || /["(),\s]/.test(endpoint)) return null
    let url: URL
    try { url = new URL(endpoint) } catch { return null }
    if (url.protocol !== 'https:' || !isPushService(url.hostname)) return null
    // p256dh is a 65-byte point (87 chars), auth 16 bytes (22 chars).
    if (typeof p256dh !== 'string' || !B64URL.test(p256dh) || p256dh.length < 80 || p256dh.length > 100) return null
    if (typeof auth !== 'string' || !B64URL.test(auth) || auth.length < 16 || auth.length > 32) return null
    if (!validTz(b.tz)) return null
    if (!Number.isInteger(b.hour) || b.hour < 0 || b.hour > 23) return null
    const day = (v: unknown) => (typeof v === 'string' && DAY.test(v) ? v : null)
    return {
        endpoint,
        p256dh,
        auth,
        tz: b.tz,
        play_hour: b.hour as number,
        streak: Number.isInteger(b.streak) ? Math.max(0, Math.min(10_000, b.streak)) : 0,
        last_played: day(b.lastPlayed),
        shield_used_on: day(b.shieldUsedOn),
    }
}
