import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { flagEmoji, usableCountry } from '../country'

const db = vi.hoisted(() => {
    const is = vi.fn(async () => ({ error: null }))
    const eq = vi.fn(() => ({ is }))
    const update = vi.fn(() => ({ eq }))
    return { is, eq, update }
})
vi.mock('../../lib/supabase', () => ({
    supabase: {
        auth: { getSession: async () => ({ data: { session: { user: { id: 'me' } } } }) },
        from: () => ({ update: db.update }),
    },
}))
vi.mock('../siteOrigin', () => ({ siteOrigin: () => 'https://open-mercy.test' }))

describe('flagEmoji', () => {
    it('renders ISO alpha-2 as regional-indicator flags', () => {
        expect(flagEmoji('IN')).toBe('🇮🇳')
        expect(flagEmoji('us')).toBe('🇺🇸')
        expect(flagEmoji('Br')).toBe('🇧🇷')
    })

    it('returns empty for missing or malformed codes', () => {
        expect(flagEmoji(null)).toBe('')
        expect(flagEmoji(undefined)).toBe('')
        expect(flagEmoji('')).toBe('')
        expect(flagEmoji('IND')).toBe('')
        expect(flagEmoji('1N')).toBe('')
    })
})

describe('usableCountry', () => {
    it('accepts real alpha-2 codes uppercased', () => {
        expect(usableCountry('in')).toBe('IN')
        expect(usableCountry('US')).toBe('US')
    })

    it("rejects Cloudflare's non-country sentinels and junk", () => {
        expect(usableCountry('XX')).toBeNull()
        expect(usableCountry('T1')).toBeNull()
        expect(usableCountry('USA')).toBeNull()
        expect(usableCountry(null)).toBeNull()
        expect(usableCountry(undefined)).toBeNull()
    })
})

describe('syncCountryToProfile', () => {
    beforeEach(() => {
        vi.resetModules()
        vi.clearAllMocks()
        vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ country: 'AE' }), {
            headers: { 'content-type': 'application/json' },
        })))
    })
    afterEach(() => vi.unstubAllGlobals())

    it('keeps the stored country when the player opens the game somewhere else', async () => {
        const { syncCountryToProfile } = await import('../country')
        await syncCountryToProfile('IN')
        expect(db.update).not.toHaveBeenCalled()
    })

    it('fills a profile that has no country, and only while it still has none', async () => {
        const { syncCountryToProfile } = await import('../country')
        await syncCountryToProfile(null)
        expect(db.update).toHaveBeenCalledWith({ country: 'AE' })
        expect(db.eq).toHaveBeenCalledWith('id', 'me')
        expect(db.is).toHaveBeenCalledWith('country', null)
    })
})
