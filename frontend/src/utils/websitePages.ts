/**
 * The site's written pages (rules, FAQ, privacy, terms) as seen from the iOS
 * and Android apps. Capacitor answers every address without a file ending with
 * the game itself, so inside the app these links would open the lobby. They
 * open on the website instead, in the phone's browser.
 */
import { Capacitor } from '@capacitor/core'
import { router } from './routes'
import { siteOrigin } from './siteOrigin'

/** The website address of a link the app has no screen for, or null when the link works as it is. */
export function websitePage(href: string): string | null {
    if (!/^\/(?!\/)/.test(href)) return null
    // Every app screen has its own route; the catch-all takes what is left.
    return router.resolve(href).matched[0]?.path.startsWith('/:rest') ? siteOrigin() + href : null
}

export function startWebsiteLinks(): void {
    if (!Capacitor.isNativePlatform()) return
    document.addEventListener('click', (e) => {
        const link = (e.target as Element | null)?.closest?.('a[href]')
        const page = link && websitePage(link.getAttribute('href')!)
        if (page) link.setAttribute('href', page)
    }, true)
}
