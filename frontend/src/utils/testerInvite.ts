/**
 * The invite to test the Android app before it launches. Google opens an app to
 * everyone only after 12 people have tested it for 14 days in a row, and each
 * tester has to join the Google Group and then opt in on Google Play.
 */
import type { AppStore } from './appStoreAsks'

/** The testers' Google Group. Empty hides the invite. */
export const TESTER_GROUP_URL: string = 'https://groups.google.com/g/open-mercy-android-testers'

/** Google's page with "Become a tester" and the install link. It only opens for group members. */
export const TESTER_INSTALL_URL = 'https://play.google.com/apps/testing/com.openmercy.app'

const SHOWN_KEY = 'om_tester_invite_shown'
const DAY_KEY = 'om_tester_invite_day'
const STEP_KEY = 'om_tester_invite_step'
const LATER_KEY = 'om_tester_invite_later'
const MAX_SHOWN = 3

export type InviteStep = 'invite' | 'join' | 'install'

/** Whether this browser is one we want testers from: the lobby link shows whenever it is. */
export function testersWanted(v: { open: boolean; store: AppStore | null; native: boolean }): boolean {
    return v.open && v.store === 'google' && !v.native
}

/**
 * What to show this player, or null for nothing. A player who opened the group
 * is halfway, so the install step is waiting when they come back, and once a day
 * after a "later", until they open it.
 */
export function inviteStep(
    v: { open: boolean; store: AppStore | null; native: boolean },
    today: string,
): InviteStep | null {
    if (!testersWanted(v)) return null
    try {
        const step = localStorage.getItem(STEP_KEY)
        if (step === 'done') return null
        if (step === 'group') return localStorage.getItem(LATER_KEY) !== today ? 'install' : null
        const shown = Number(localStorage.getItem(SHOWN_KEY) ?? 0)
        localStorage.setItem(SHOWN_KEY, String(shown)) // throws when storage is full
        return shown < MAX_SHOWN && localStorage.getItem(DAY_KEY) !== today ? 'invite' : null
    } catch {
        return null // blocked storage could never mark it shown
    }
}

/**
 * Where the lobby link opens. It never expires: opening Google's page does not
 * mean the player became a tester there, and the game cannot tell.
 */
export function linkStep(): InviteStep {
    try {
        return localStorage.getItem(STEP_KEY) ? 'install' : 'join'
    } catch {
        return 'join'
    }
}

function write(key: string, value: string): void {
    try { localStorage.setItem(key, value) } catch { /* blocked storage never gets the invite */ }
}

export function markInviteShown(today: string): void {
    let shown = 0
    try { shown = Number(localStorage.getItem(SHOWN_KEY) ?? 0) } catch { /* same */ }
    write(SHOWN_KEY, String(shown + 1))
    write(DAY_KEY, today)
}

export function markGroupOpened(): void {
    write(STEP_KEY, 'group')
}

export function markInstallLater(today: string): void {
    write(LATER_KEY, today)
}

export function markInstallOpened(): void {
    write(STEP_KEY, 'done')
}
