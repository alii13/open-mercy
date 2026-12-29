import { describe, expect, it } from 'vitest'
import { websitePage } from '../websitePages'

describe('links tapped in the apps', () => {
    it.each(['/rules/', '/privacy', '/rules/mercy-rule/?a=1#cards'])('opens %s on the website', (href) => {
        expect(websitePage(href)).toBe(`https://open-mercy.com${href}`)
    })

    it.each(['/', '/leaderboard', '/r/XK7P2M', '/changelog', '#how', 'https://github.com/alii13', '//elsewhere.example'])('leaves %s alone', (href) => {
        expect(websitePage(href)).toBeNull()
    })
})
