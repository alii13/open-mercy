import { beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'

const disk = vi.hoisted(() => {
    const m = new Map<string, string>()
    vi.stubGlobal('localStorage', {
        getItem: (k: string) => m.get(k) ?? null,
        setItem: (k: string, v: string) => { m.set(k, v) },
        removeItem: (k: string) => { m.delete(k) },
    })
    return m
})
const auth = reactive({ isAnonymous: true, claimPending: false, user: { id: 'guest' } as { id: string } | null })
vi.mock('../../stores/authStore', () => ({ useAuthStore: () => auth }))

import { closeRankTrophy, markRankTrophyShown, rankTrophy, useRankTrophy } from '../useRankTrophy'

const SCRAPPER = 260
const ENFORCER = 610

describe('the rank trophy', () => {
    const { offer, remember, settle } = useRankTrophy()

    beforeEach(() => {
        disk.clear()
        closeRankTrophy()
        Object.assign(auth, { isAnonymous: true, claimPending: false, user: { id: 'guest' } })
    })

    /** Google left the page and came back: only storage survives. */
    const reload = () => { rankTrophy.value = null }

    it('goes to a guest who reached a rank, once per rank', () => {
        expect(offer(SCRAPPER, { mode: 'sp' })).toBe(true)
        expect(rankTrophy.value).toMatchObject({ tier: 2, signed: false })
        markRankTrophyShown()
        closeRankTrophy()

        expect(offer(SCRAPPER + 50, { mode: 'sp' })).toBe(false)
        expect(offer(ENFORCER, { mode: 'sp' })).toBe(true)
        expect(rankTrophy.value?.tier).toBe(3)
    })

    it('is still owed when it never reached the screen', () => {
        offer(SCRAPPER, { mode: 'mp', hold: true })
        reload()
        expect(offer(SCRAPPER + 12, { mode: 'mp', hold: true })).toBe(true)
    })

    it('is not offered when storage is blocked, which could never remember it was shown', () => {
        const get = vi.spyOn(localStorage, 'getItem').mockImplementation(() => { throw new Error('blocked') })
        expect(offer(SCRAPPER, { mode: 'sp' })).toBe(false)
        get.mockRestore()
    })

    it('is not for the starting rank, unknown points, registered players or a claim waiting on its email', () => {
        expect(offer(100, { mode: 'sp' })).toBe(false)
        expect(offer(null, { mode: 'sp' })).toBe(false)
        auth.claimPending = true
        expect(offer(SCRAPPER, { mode: 'sp' })).toBe(false)
        Object.assign(auth, { claimPending: false, isAnonymous: false })
        expect(offer(SCRAPPER, { mode: 'sp' })).toBe(false)
        expect(rankTrophy.value).toBeNull()
    })

    it('comes back signed after Google leaves the page, and only once', () => {
        offer(SCRAPPER, { mode: 'sp' })
        remember()
        reload()
        auth.isAnonymous = false
        settle()
        expect(rankTrophy.value).toMatchObject({ tier: 2, signed: true })

        reload()
        settle()
        expect(rankTrophy.value).toBeNull()
    })

    it('forgets a sign-in that was given up at Google', () => {
        offer(SCRAPPER, { mode: 'sp' })
        remember()
        reload()
        settle()
        auth.isAnonymous = false
        settle()
        expect(rankTrophy.value).toBeNull()
    })

    it('waits for a session that loads late', () => {
        offer(SCRAPPER, { mode: 'sp' })
        remember()
        reload()
        auth.user = null
        settle()
        Object.assign(auth, { isAnonymous: false, user: { id: 'guest' } })
        settle()
        expect(rankTrophy.value?.signed).toBe(true)
    })

    it('is signed on the spot when the claim lands with the screen open', () => {
        offer(SCRAPPER, { mode: 'sp' })
        auth.isAnonymous = false
        settle()
        expect(rankTrophy.value?.signed).toBe(true)
    })

    it('never carries over to another account', () => {
        offer(SCRAPPER, { mode: 'sp' })
        remember()
        Object.assign(auth, { isAnonymous: false, user: { id: 'someone-else' } })
        settle()
        expect(rankTrophy.value).toBeNull()

        Object.assign(auth, { user: { id: 'guest' } })
        settle()
        expect(rankTrophy.value).toBeNull()
    })

    it('forgets the sign-in when the player says not now, unless an email is on its way', () => {
        offer(SCRAPPER, { mode: 'sp' })
        remember()
        closeRankTrophy()
        auth.isAnonymous = false
        settle()
        expect(rankTrophy.value).toBeNull()

        auth.isAnonymous = true
        offer(SCRAPPER, { mode: 'sp' })
        remember()
        closeRankTrophy({ keepSignIn: true })
        auth.isAnonymous = false
        settle()
        expect(rankTrophy.value?.signed).toBe(true)
    })
})
