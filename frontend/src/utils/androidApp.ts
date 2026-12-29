/**
 * What the Android app has to supply itself. Its web view has no share sheet
 * and leaves the phone's back button to the app. MainActivity.java is the
 * native half.
 */
import { Capacitor, registerPlugin } from '@capacitor/core'
import type { SharePlugin } from '@capacitor/share'
import { useSettingsStore } from '../stores/settingsStore'
import { goBack, isMenuPage, router } from './routes'

declare global {
    interface Window { omAndroidBack?: () => 'stay' | 'leave' }
}

/**
 * The phone's back button, which is also the swipe from either edge. It closes
 * whatever is open, then goes back a page. On home it leaves the app. It never
 * leaves a table: the hand fans out to the screen edges, so a card drag can
 * start the swipe, and the exit button is the way out.
 */
export function androidBack(): 'stay' | 'leave' {
    // A question (ConfirmDialog.vue) sits over everything, the chat included.
    const question = document.querySelector<HTMLElement>('.confirm-overlay')
    // The chat keeps its own history entries (ChatPanel.vue).
    if (!question && (window.history.state as { omChat?: number } | null)?.omChat) {
        window.history.back()
        return 'stay'
    }
    // Every sheet closes on Escape, or refuses it because it needs an answer.
    // data-back marks the menus and panels that close on it but are not modal,
    // and data-back="tap" the back button of a screen without its own address.
    const sheets = document.querySelectorAll<HTMLElement>('[aria-modal="true"], [data-back]')
    const top = question ?? sheets[sheets.length - 1]
    if (top) {
        if (top.dataset.back === 'tap') top.click()
        else escape(top.contains(document.activeElement) ? document.activeElement! : top)
        return 'stay'
    }
    const settings = useSettingsStore()
    if (settings.isOpen) {
        settings.close()
        return 'stay'
    }
    const page = router.currentRoute.value.name
    if (page === 'home') return 'leave'
    if (isMenuPage(page)) void goBack()
    else escape(document.body) // the lounge's trays
    return 'stay'
}

function escape(target: Element): void {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
}

function base64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result).split(',')[1]!)
        reader.onerror = () => reject(reader.error)
        reader.readAsDataURL(file)
    })
}

/** navigator.share over the phone's own share sheet, so every share button works as it does in Chrome. */
export function makeShare(
    sheet: Pick<SharePlugin, 'share'>,
    files: { save(o: { name: string; data: string }): Promise<{ uri: string }> },
): (data?: ShareData) => Promise<void> {
    return async ({ title, text, url, files: shared = [] } = {}) => {
        const uris = await Promise.all(shared.map(async f => (await files.save({ name: f.name, data: await base64(f) })).uri))
        try {
            await sheet.share({ title, text, url, ...(uris.length && { files: uris }) })
        } catch (err) {
            // The name browsers give a closed sheet, which the callers look for.
            if (/cancel/i.test(String((err as Error)?.message))) throw new DOMException('Share canceled', 'AbortError')
            throw err
        }
    }
}

export function startAndroidApp(): void {
    if (Capacitor.getPlatform() !== 'android') return
    window.omAndroidBack = androidBack
    // By name, as analytics.ts does: the package's web half stays out of the site.
    navigator.share = makeShare(registerPlugin<SharePlugin>('Share'), registerPlugin('ShareFile'))
    navigator.canShare = () => true
}
