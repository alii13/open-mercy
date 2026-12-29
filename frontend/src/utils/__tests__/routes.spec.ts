import { describe, it, expect } from 'vitest'
import { router, toRoute, routePath, navigate, backTarget } from '../routes'

const parseRoute = (path: string) => toRoute(router.resolve(path))

describe('parseRoute', () => {
    it('maps / to home', () => {
        expect(parseRoute('/')).toEqual({ name: 'home' })
    })

    it('maps /leaderboard to the leaderboard', () => {
        expect(parseRoute('/leaderboard')).toEqual({ name: 'leaderboard' })
        expect(parseRoute('/leaderboard/')).toEqual({ name: 'leaderboard' })
    })

    it('maps /leaderboard/<tab> to that board', () => {
        expect(parseRoute('/leaderboard/alltime')).toEqual({ name: 'leaderboard', tab: 'alltime' })
        expect(parseRoute('/leaderboard/weekly')).toEqual({ name: 'leaderboard', tab: 'weekly' })
        expect(parseRoute('/leaderboard/daily')).toEqual({ name: 'leaderboard', tab: 'daily' })
        expect(parseRoute('/leaderboard/cup')).toEqual({ name: 'leaderboard', tab: 'cup' })
    })

    it('rejects a board name that does not exist', () => {
        expect(parseRoute('/leaderboard/nonsense')).toEqual({ name: 'home' })
    })

    it('maps /badges and /changelog to their pages', () => {
        expect(parseRoute('/badges')).toEqual({ name: 'badges' })
        expect(parseRoute('/changelog')).toEqual({ name: 'changelog' })
    })

    it('maps /badges/<slug> to that badge, so a shared badge opens on itself', () => {
        expect(parseRoute('/badges/god-of-no-mercy')).toEqual({ name: 'badges', badge: 'god-of-no-mercy' })
        expect(routePath({ name: 'badges', badge: 'god-of-no-mercy' })).toBe('/badges/god-of-no-mercy')
    })

    it('maps /d/<code>/<date> to a dare, and back to the same path', () => {
        expect(parseRoute('/d/9f3ac21b/2026-11-30')).toEqual({ name: 'dare', code: '9f3ac21b', date: '2026-11-30' })
        expect(routePath({ name: 'dare', code: '9f3ac21b', date: '2026-11-30' })).toBe('/d/9f3ac21b/2026-11-30')
    })

    it('sends a dare link with a broken date home', () => {
        expect(parseRoute('/d/9f3ac21b/yesterday')).toEqual({ name: 'home' })
    })

    it('maps /p/<code> to a profile', () => {
        expect(parseRoute('/p/9f3ac21b')).toEqual({ name: 'profile', code: '9f3ac21b' })
    })

    it('accepts mixed-case codes as-is', () => {
        expect(parseRoute('/p/Ab12Cd34')).toEqual({ name: 'profile', code: 'Ab12Cd34' })
    })

    it('maps /p/<code>/games to that player\'s games', () => {
        expect(parseRoute('/p/9f3ac21b/games')).toEqual({ name: 'profileGames', code: '9f3ac21b' })
        expect(routePath({ name: 'profileGames', code: '9f3ac21b' })).toBe('/p/9f3ac21b/games')
    })

    it('maps the two follow lists under a profile', () => {
        expect(parseRoute('/p/9f3ac21b/followers')).toEqual({ name: 'follows', code: '9f3ac21b', tab: 'followers' })
        expect(parseRoute('/p/9f3ac21b/Following')).toEqual({ name: 'follows', code: '9f3ac21b', tab: 'following' })
        expect(parseRoute('/p/9f3ac21b/friends')).toEqual({ name: 'home' })
        expect(routePath({ name: 'follows', code: '9f3ac21b', tab: 'following' })).toBe('/p/9f3ac21b/following')
    })

    it('maps /public to the public table', () => {
        expect(parseRoute('/public')).toEqual({ name: 'public' })
    })

    it('maps /daily, /bot and /friends to their screens', () => {
        expect(parseRoute('/daily')).toEqual({ name: 'daily' })
        expect(parseRoute('/bot')).toEqual({ name: 'bot' })
        expect(parseRoute('/friends')).toEqual({ name: 'friends' })
    })

    it('maps /r/<code> to that room, upper-casing a typed code', () => {
        expect(parseRoute('/r/ABCD')).toEqual({ name: 'room', code: 'ABCD' })
        expect(parseRoute('/r/xk7p2m')).toEqual({ name: 'room', code: 'XK7P2M' })
    })

    it("maps /t/<name> to that player's table, lower-casing a typed link", () => {
        expect(parseRoute('/t/Ali-K')).toEqual({ name: 'table', slug: 'ali-k' })
        expect(routePath({ name: 'table', slug: 'ali-k' })).toBe('/t/ali-k')
        expect(parseRoute('/t/ali/x')).toEqual({ name: 'home' })
    })

    it('rejects a room code the server could never mint', () => {
        expect(parseRoute('/r/ABC')).toEqual({ name: 'home' })
        expect(parseRoute('/r/AB01')).toEqual({ name: 'home' })
        expect(parseRoute('/r/ABCDEFGHJ')).toEqual({ name: 'home' })
    })

    it('rejects junk paths to home', () => {
        expect(parseRoute('/leaderboard/extra')).toEqual({ name: 'home' })
        expect(parseRoute('/changelog/extra')).toEqual({ name: 'home' })
        expect(parseRoute('/p/')).toEqual({ name: 'home' })
        expect(parseRoute('/p/has spaces')).toEqual({ name: 'home' })
        expect(parseRoute('/p/way-too-long-to-be-a-share-code-way-too-long')).toEqual({ name: 'home' })
        expect(parseRoute('/anything-else')).toEqual({ name: 'home' })
    })
})

describe('routePath', () => {
    it('is the inverse of parseRoute', () => {
        expect(routePath({ name: 'home' })).toBe('/')
        expect(routePath({ name: 'leaderboard' })).toBe('/leaderboard')
        expect(routePath({ name: 'leaderboard', tab: 'alltime' })).toBe('/leaderboard/alltime')
        // daily is the default, so it keeps the bare path rather than
        // minting a second URL for the same board.
        expect(routePath({ name: 'leaderboard', tab: 'daily' })).toBe('/leaderboard')
        expect(routePath({ name: 'badges' })).toBe('/badges')
        expect(routePath({ name: 'changelog' })).toBe('/changelog')
        expect(routePath({ name: 'profile', code: '9f3ac21b' })).toBe('/p/9f3ac21b')
        expect(routePath({ name: 'public' })).toBe('/public')
        expect(routePath({ name: 'room', code: 'XK7P2M' })).toBe('/r/XK7P2M')
        expect(routePath({ name: 'daily' })).toBe('/daily')
        expect(routePath({ name: 'bot' })).toBe('/bot')
        expect(routePath({ name: 'friends' })).toBe('/friends')
    })
})

describe('navigation', () => {
    it('sends an unknown path home, keeping the query and hash auth redirects ride on', async () => {
        await router.push('/nope?code=abc#type=recovery')
        expect(router.currentRoute.value.fullPath).toBe('/?code=abc#type=recovery')
    })

    it('sends an old invite link to its room, keeping the rest of the query', async () => {
        await router.push('/changelog')
        await router.push('/?join=xk7p2m&ref=x')
        expect(router.currentRoute.value.fullPath).toBe('/r/XK7P2M?ref=x')
    })

    it('leaves home alone when ?join holds no room code', async () => {
        await router.push('/changelog')
        await router.push('/?join=nope')
        expect(router.currentRoute.value.fullPath).toBe('/?join=nope')
    })

    it('keeps the query when navigating', async () => {
        await router.push('/changelog?ref=x')
        await navigate({ name: 'leaderboard', tab: 'weekly' })
        expect(router.currentRoute.value.fullPath).toBe('/leaderboard/weekly?ref=x')
    })
})

describe('backTarget', () => {
    it('goes back to a page you were reading', () => {
        expect(backTarget('/leaderboard/alltime')).toBe('/leaderboard/alltime')
        expect(backTarget('/p/9f3ac21b')).toBe('/p/9f3ac21b')
        expect(backTarget('/badges/warlord')).toBe('/badges/warlord')
    })

    it('does not walk back through the leaderboard\'s own tabs', () => {
        expect(backTarget('/leaderboard/weekly', '/leaderboard/alltime')).toBeNull()
        expect(backTarget('/p/9f3ac21b', '/p/77aa11bb')).toBe('/p/9f3ac21b')
    })

    it('never steps back into a room or a game, or out of the app', () => {
        expect(backTarget('/r/XK7P2M')).toBeNull()
        expect(backTarget('/public')).toBeNull()
        expect(backTarget('/daily')).toBeNull()
        expect(backTarget(null)).toBeNull()
    })
})
