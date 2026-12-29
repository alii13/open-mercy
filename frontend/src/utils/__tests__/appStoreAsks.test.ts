import { describe, expect, it, beforeEach, vi } from 'vitest'
import { cardStore, deviceStore, markAppAskShown, markAppAskTapped, markRateAskShown, markRateAskTapped, shouldAskForApp, shouldAskForReview, shouldAskToRate } from '../appStoreAsks'

const store = new Map<string, string>()
vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v) },
})

const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
const MAC_OR_IPAD = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15'
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36'

describe('get the app card', () => {
    beforeEach(() => store.clear())

    it('sends each phone and tablet to its own store, and a computer to neither', () => {
        const LINUX = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'
        const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'
        expect(deviceStore({ userAgent: SAFARI, maxTouchPoints: 5 }, true)).toBe('apple')
        expect(deviceStore({ userAgent: MAC_OR_IPAD, maxTouchPoints: 5 }, true)).toBe('apple')
        expect(deviceStore({ userAgent: MAC_OR_IPAD, maxTouchPoints: 0 }, false)).toBe(null)
        expect(deviceStore({ userAgent: ANDROID, maxTouchPoints: 5 }, true)).toBe('google')
        expect(deviceStore({ userAgent: LINUX, maxTouchPoints: 5 }, true)).toBe('google')
        expect(deviceStore({ userAgent: LINUX, maxTouchPoints: 10 }, false)).toBe(null)
        expect(deviceStore({ userAgent: WINDOWS, maxTouchPoints: 10 }, false)).toBe(null)
    })

    it('shows only in a browser tab, never on an iPad, and on Android only once Google Play is live', () => {
        const iPhone = { userAgent: SAFARI, native: false, homeScreen: false, googleLive: false }
        const android = { ...iPhone, userAgent: ANDROID, googleLive: true }
        expect(cardStore('apple', iPhone)).toBe('apple')
        expect(cardStore('apple', { ...iPhone, native: true })).toBe(null)
        expect(cardStore('apple', { ...iPhone, homeScreen: true })).toBe(null)
        expect(cardStore('apple', { ...iPhone, userAgent: MAC_OR_IPAD })).toBe(null)
        expect(cardStore('google', android)).toBe('google')
        expect(cardStore('google', { ...android, googleLive: false })).toBe(null)
        expect(cardStore('google', { ...android, native: true })).toBe(null)
    })

    it('asks once a day, three times at most, and stops after a tap', () => {
        expect(shouldAskForApp(true, '2026-12-08')).toBe(true)
        markAppAskShown('2026-12-08')
        expect(shouldAskForApp(true, '2026-12-08')).toBe(false)
        markAppAskShown('2026-12-09')
        markAppAskShown('2026-12-10')
        expect(shouldAskForApp(true, '2026-12-11')).toBe(false)

        store.clear()
        markAppAskTapped()
        expect(shouldAskForApp(true, '2026-12-08')).toBe(false)
    })
})

describe('rating sheet', () => {
    it('waits for the second win and asks once per app version', () => {
        expect(shouldAskForReview({ wins: 1, version: '0.3.1', askedVersion: null })).toBe(false)
        expect(shouldAskForReview({ wins: 2, version: '0.3.1', askedVersion: null })).toBe(true)
        expect(shouldAskForReview({ wins: 9, version: '0.3.1', askedVersion: '0.3.1' })).toBe(false)
        expect(shouldAskForReview({ wins: 9, version: '0.3.2', askedVersion: '0.3.1' })).toBe(true)
    })

    it('does not ask once the player has opened the review page from the rate card', () => {
        expect(shouldAskForReview({ wins: 9, version: '0.3.4', askedVersion: null, rated: true })).toBe(false)
    })
})

describe('rate card', () => {
    beforeEach(() => store.clear())

    it('shows only in the app, once a day, five times at most, and stops after a tap', () => {
        expect(shouldAskToRate(false, '2026-12-24')).toBe(false)
        expect(shouldAskToRate(true, '2026-12-24')).toBe(true)
        markRateAskShown('2026-12-24')
        expect(shouldAskToRate(true, '2026-12-24')).toBe(false)
        for (const day of ['2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28']) markRateAskShown(day)
        expect(shouldAskToRate(true, '2026-12-29')).toBe(false)

        store.clear()
        markRateAskTapped()
        expect(shouldAskToRate(true, '2026-12-24')).toBe(false)
    })
})
