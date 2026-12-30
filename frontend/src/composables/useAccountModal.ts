/**
 * The account modal is one global surface (mounted in App.vue), opened from
 * the account menu and from every "claim your account" button. Moving between
 * its steps never resizes it: the steps swap inside the same frame.
 */

import { ref } from 'vue'

export type AccountStep = 'home' | 'friends' | 'photo' | 'email' | 'claim' | 'delete'

/** null while closed. */
export const accountStep = ref<AccountStep | null>(null)

/** Opened to change the name: the field is ready to type in, and saving it closes the modal. */
export const renameOnly = ref(false)

export function openAccountModal(step: AccountStep = 'home'): void {
    renameOnly.value = false
    accountStep.value = step
}

export function openRename(): void {
    openAccountModal()
    renameOnly.value = true
}

/** The button a claim started from, for analytics. */
export type ClaimFrom = 'lobby' | 'menu' | 'streak' | 'result' | 'cup' | 'photo' | 'account' | 'follow' | 'rank'

const CLAIM_FROM_KEY = 'om_claim_from'
let openedFrom: ClaimFrom | null = null

export function openClaim(from: ClaimFrom): void {
    claimingFrom(from)
    openAccountModal('claim')
}

/** For a button that starts the sign-in itself, without the claim step. */
export function claimingFrom(from: ClaimFrom): void {
    openedFrom = from
}

/**
 * Called when a claim starts, not when the step opens: while an email claim
 * waits, the same buttons read CONFIRM EMAIL and must not take the credit.
 * localStorage, because Google leaves the page and the email link opens a new
 * tab. A failed Google trip reopens the step with no button, so the stored one
 * stands.
 */
export function rememberClaimFrom(): string | undefined {
    if (openedFrom) {
        try { localStorage.setItem(CLAIM_FROM_KEY, openedFrom) } catch { /* private mode */ }
    }
    return openedFrom ?? claimFrom()
}

/** On sign-out: the next guest in this browser is someone else. */
export function forgetClaimFrom(): void {
    openedFrom = null
    try { localStorage.removeItem(CLAIM_FROM_KEY) } catch { /* private mode */ }
}

export function claimFrom(): string | undefined {
    try { return localStorage.getItem(CLAIM_FROM_KEY) ?? undefined } catch { return undefined }
}

export function closeAccountModal(): void {
    accountStep.value = null
}
