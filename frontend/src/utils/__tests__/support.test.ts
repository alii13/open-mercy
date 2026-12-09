import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { markSupportShown, shouldShowSupportAfterWin } from '../support'

const store = new Map<string, string>()
vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v) },
})

describe('support link after a win', () => {
    beforeEach(() => store.clear())

    it('never shows in the app', () => {
        expect(shouldShowSupportAfterWin(true, '2026-12-09')).toBe(false)
    })

    it('shows on one win a day on the website', () => {
        expect(shouldShowSupportAfterWin(false, '2026-12-09')).toBe(true)
        markSupportShown('2026-12-09')
        expect(shouldShowSupportAfterWin(false, '2026-12-09')).toBe(false)
        expect(shouldShowSupportAfterWin(false, '2026-12-10')).toBe(true)
    })
})

// Apple rejects an app that links out for tips, so every surface reads
// showSupport, which must be off inside the Capacitor app.
describe('support link on each platform', () => {
    afterEach(() => {
        vi.doUnmock('@capacitor/core')
        vi.resetModules()
    })

    async function loadOn(native: boolean) {
        vi.resetModules()
        vi.doMock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => native } }))
        return import('../support')
    }

    it('is hidden everywhere in the app', async () => {
        expect((await loadOn(true)).showSupport).toBe(false)
    })

    it('shows on the website', async () => {
        expect((await loadOn(false)).showSupport).toBe(true)
    })
})
