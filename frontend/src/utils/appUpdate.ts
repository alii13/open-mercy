/**
 * Tells iPhone players when the App Store has a newer Open Mercy.
 *
 * The app bundles its web code, so a player keeps the old game until they
 * install an update, and iOS automatic updates are off for some of them.
 * Apple's public lookup gives the store version; `app-version.json` on the
 * website gives a minimum, raised by hand when a game server change would
 * break older apps.
 */
import { siteOrigin } from './siteOrigin'

export const APP_STORE_URL = 'https://apps.apple.com/app/open-mercy-online-card-game/id6834576193'
const LOOKUP_URL = 'https://itunes.apple.com/lookup?bundleId=com.openmercy.app'
const DISMISSED_KEY = 'uno_update_dismissed_v1'

export type UpdateNeed = { kind: 'available' | 'required'; version: string } | null

function compareVersions(a: string, b: string): number {
    const pa = a.split('.').map(Number)
    const pb = b.split('.').map(Number)
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const d = (pa[i] ?? 0) - (pb[i] ?? 0)
        if (d) return Math.sign(d)
    }
    return 0
}

/**
 * Required only when the store already has a version at or above the
 * minimum: a player is never blocked with nothing to install.
 */
export function updateNeed(v: { installed: string; store: string | null; minimum: string | null; dismissed?: string | null }): UpdateNeed {
    if (!v.store || compareVersions(v.store, v.installed) <= 0) return null
    if (v.minimum && compareVersions(v.installed, v.minimum) < 0 && compareVersions(v.store, v.minimum) >= 0) {
        return { kind: 'required', version: v.store }
    }
    return v.dismissed === v.store ? null : { kind: 'available', version: v.store }
}

async function storeVersion(): Promise<string | null> {
    try {
        const res = await fetch(LOOKUP_URL)
        const body = await res.json() as { results?: { version?: string }[] }
        return body.results?.[0]?.version ?? null
    } catch {
        return null
    }
}

async function minimumVersion(): Promise<string | null> {
    try {
        const res = await fetch(`${siteOrigin()}/app-version.json`, { cache: 'no-store' })
        const body = await res.json() as { iosMinimum?: string }
        return body.iosMinimum ?? null
    } catch {
        return null
    }
}

function dismissedVersion(): string | null {
    try {
        return localStorage.getItem(DISMISSED_KEY)
    } catch {
        return null
    }
}

export function dismissUpdate(version: string): void {
    try {
        localStorage.setItem(DISMISSED_KEY, version)
    } catch { /* localStorage disabled: the card comes back next launch */ }
}

export async function checkForUpdate(installed: string): Promise<UpdateNeed> {
    const [store, minimum] = await Promise.all([storeVersion(), minimumVersion()])
    return updateNeed({ installed, store, minimum, dismissed: dismissedVersion() })
}
