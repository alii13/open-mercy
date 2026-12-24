/**
 * The two asks that grow the iPhone app: the "get the app" card on iPhone
 * Safari, and Apple's rating sheet inside the app. Downloads and ratings are
 * what the App Store ranks on, besides the listing's words.
 */
import { Capacitor, registerPlugin } from '@capacitor/core'

const APP_ASKS_KEY = 'om_app_asks'
const APP_ASK_DAY_KEY = 'om_app_ask_day'
const APP_ASK_DONE_KEY = 'om_app_ask_done'
const MAX_APP_ASKS = 3
const WINS_KEY = 'om_app_wins'
const REVIEW_VERSION_KEY = 'om_review_asked_version'

function read(key: string): string | null {
    try { return localStorage.getItem(key) } catch { return null }
}

function write(key: string, value: string): void {
    try { localStorage.setItem(key, value) } catch { /* private mode: no ask is owed */ }
}

/**
 * An iPhone browser, not the app itself (its web view says iPhone too) and
 * not a home-screen web app. The app is iPhone only, so iPads are left out.
 */
export function isIPhoneBrowser(nav: { userAgent: string; standalone?: boolean }, native: boolean): boolean {
    return !native && nav.standalone !== true && /iPhone|iPod/.test(nav.userAgent)
}

/** At most three game-overs, never two on one day; tapping through retires it. */
export function shouldAskForApp(iPhoneBrowser: boolean, today: string): boolean {
    if (!iPhoneBrowser) return false
    try {
        if (localStorage.getItem(APP_ASK_DONE_KEY)) return false
        return Number(localStorage.getItem(APP_ASKS_KEY) ?? 0) < MAX_APP_ASKS && localStorage.getItem(APP_ASK_DAY_KEY) !== today
    } catch {
        return false // blocked storage could never mark it shown
    }
}

export function markAppAskShown(today: string): void {
    write(APP_ASKS_KEY, String(Number(read(APP_ASKS_KEY) ?? 0) + 1))
    write(APP_ASK_DAY_KEY, today)
}

export function markAppAskTapped(): void {
    write(APP_ASK_DONE_KEY, '1')
}

/**
 * Apple shows its rating sheet at most three times a year per device and
 * may show nothing, so it is asked for at a good moment: a real win, not the
 * first one on this device, once per app version. Never at a public table,
 * where the next hand deals under the sheet.
 */
export function shouldAskForReview(v: { wins: number; version: string; askedVersion: string | null; rated?: boolean }): boolean {
    return !v.rated && v.wins >= 2 && v.askedVersion !== v.version
}

/** The App Store's write-a-review page. Apple allows a plain link to it at any time. */
export const APP_REVIEW_URL = 'https://apps.apple.com/app/id6834576193?action=write-review'

const RATE_ASKS_KEY = 'om_rate_asks'
const RATE_ASK_DAY_KEY = 'om_rate_ask_day'
const RATE_ASK_DONE_KEY = 'om_rate_ask_done'
const MAX_RATE_ASKS = 5

/**
 * The rate card on a won game in the app, for the wins Apple's sheet skips
 * (it shows at most three times a year, and never at a public table). Once a
 * day, five times at most; tapping through retires it.
 */
export function shouldAskToRate(inApp: boolean, today: string): boolean {
    if (!inApp) return false
    try {
        if (localStorage.getItem(RATE_ASK_DONE_KEY)) return false
        return Number(localStorage.getItem(RATE_ASKS_KEY) ?? 0) < MAX_RATE_ASKS && localStorage.getItem(RATE_ASK_DAY_KEY) !== today
    } catch {
        return false // blocked storage could never mark it shown
    }
}

export function markRateAskShown(today: string): void {
    write(RATE_ASKS_KEY, String(Number(read(RATE_ASKS_KEY) ?? 0) + 1))
    write(RATE_ASK_DAY_KEY, today)
}

export function markRateAskTapped(): void {
    write(RATE_ASK_DONE_KEY, '1')
}

const appReview = Capacitor.getPlatform() === 'ios'
    ? registerPlugin<{ requestReview(): Promise<void> }>('AppReview')
    : null

/** Call once per won game in the app. Returns the ask to run once the stamp has landed, or null. */
export function noteAppWin(version: string): (() => void) | null {
    if (!appReview) return null
    const wins = Number(read(WINS_KEY) ?? 0) + 1
    write(WINS_KEY, String(wins))
    if (!shouldAskForReview({ wins, version, askedVersion: read(REVIEW_VERSION_KEY), rated: read(RATE_ASK_DONE_KEY) !== null })) return null
    const plugin = appReview
    return () => {
        write(REVIEW_VERSION_KEY, version)
        plugin.requestReview().catch(() => { /* an older build without the plugin */ })
    }
}
