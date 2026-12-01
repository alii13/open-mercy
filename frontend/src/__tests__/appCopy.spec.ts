/**
 * The store apps must never show another company's game name: App Review
 * rejects it. The website names UNO for search; the apps get plain copy.
 * These tests fail any change that lets UNO or Mattel reach the app.
 */
import { describe, expect, it } from 'vitest'
import { APP_FAQS } from '../data/landingFaqs'
import { APP_GUIDE_HTML } from '../content/landingGuide'
import { firstTimeLine } from '../data/dareFirstTime'
import { CHANGELOG } from '../data/changelog'

const OTHER_BRAND = /\bUNO\b|\bMattel\b/

/** The guide as the app shows it: `.guide-web` elements are hidden there by CSS. */
function visibleAppText(html: string): string {
    return html
        .replace(/<(\w+)[^>]*class="[^"]*\bguide-web\b[^"]*"[^>]*>[\s\S]*?<\/\1>/g, '')
        .replace(/<[^>]+>/g, ' ')
}

describe('copy the store apps show', () => {
    it('has no other brand in the FAQs', () => {
        for (const faq of APP_FAQS) expect(`${faq.q} ${faq.a}`).not.toMatch(OTHER_BRAND)
    })

    it('has no other brand in the home guide', () => {
        expect(visibleAppText(APP_GUIDE_HTML)).not.toMatch(OTHER_BRAND)
    })

    it("has no other brand in a dare's first-time line", () => {
        expect(firstTimeLine(true)).not.toMatch(OTHER_BRAND)
    })

    it('has no other brand in the changelog', () => {
        for (const entry of CHANGELOG) expect(`${entry.title} ${entry.body}`).not.toMatch(OTHER_BRAND)
    })
})

// Files whose UNO copy is hidden in the apps, each checked above or web-only.
const WEB_ONLY_COPY = new Set([
    '/src/data/landingFaqs.ts', // webOnly FAQs
    '/src/content/landingGuide.html', // .guide-web elements
    '/src/data/landingTagline.ts', // LandingPage shows it only on the website
    '/src/data/dareFirstTime.ts', // firstTimeLine(false)
])

const sources = import.meta.glob<string>(['/src/**/*.{ts,vue,html}', '!/src/**/__tests__/**', '!/src/**/*.{spec,test}.ts'], {
    query: '?raw',
    import: 'default',
    eager: true,
})

function withoutComments(code: string): string {
    return code
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1')
}

describe('new copy', () => {
    it('names UNO or Mattel only in files that hide it from the apps', () => {
        const leaks = Object.entries(sources)
            .filter(([path, code]) => !WEB_ONLY_COPY.has(path) && OTHER_BRAND.test(withoutComments(code)))
            .map(([path]) => path)
        expect(leaks).toEqual([])
    })
})
