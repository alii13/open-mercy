/**
 * The Buy Me a Coffee page that helps pay for the servers. Website only:
 * Apple requires tips for an app to go through its own in-app purchase, so
 * the app never links out to it.
 */
import { Capacitor } from '@capacitor/core'

export const SUPPORT_URL = 'https://buymeacoffee.com/openmercy'
export const showSupport = !Capacitor.isNativePlatform()

const SUPPORT_DAY_KEY = 'om_support_day'

/** One won game a day, so the link never reads as a toll on every win. */
export function shouldShowSupportAfterWin(native: boolean, today: string): boolean {
    if (native) return false
    try {
        return localStorage.getItem(SUPPORT_DAY_KEY) !== today
    } catch {
        return false // blocked storage could never mark it shown
    }
}

export function markSupportShown(today: string): void {
    try { localStorage.setItem(SUPPORT_DAY_KEY, today) } catch { /* private mode */ }
}
