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
const auth = reactive({ isAuthenticated: true, isAnonymous: false, user: { id: 'me' } as { id: string } | null, signInAnonymously: vi.fn() })
const social = { follow: vi.fn(), refresh: vi.fn(async () => {}) }
vi.mock('../../stores/authStore', () => ({ useAuthStore: () => auth }))
vi.mock('../../stores/socialStore', () => ({ useSocialStore: () => social }))
const chat = { available: true, chatsLoaded: true, canWrite: vi.fn(() => 'request'), loadChats: vi.fn(async () => {}), open: vi.fn() }
vi.mock('../../stores/chatStore', () => ({ useChatStore: () => chat }))
vi.mock('../../utils/analytics', () => ({ track: vi.fn() }))

import { followWish, setFollowWish, useFollow } from '../useFollow'
import { accountStep, closeAccountModal } from '../useAccountModal'

const ZOYA = { id: 'zoya', name: 'Zoya' }

describe('following someone', () => {
    beforeEach(() => {
        disk.clear()
        setFollowWish(null)
        closeAccountModal()
        Object.assign(auth, { isAuthenticated: true, isAnonymous: false, user: { id: 'me' } })
        auth.signInAnonymously.mockReset()
        social.follow.mockReset().mockResolvedValue('followed')
        chat.open.mockReset()
        chat.canWrite.mockReset().mockReturnValue('request')
    })

    it('follows straight away on a claimed account', async () => {
        expect(await useFollow().follow(ZOYA, 'profile')).toBe('followed')
        expect(social.follow).toHaveBeenCalledWith('zoya')
        expect(accountStep.value).toBeNull()
    })

    it('sends a guest to claim, without asking the server to follow', async () => {
        auth.isAnonymous = true
        expect(await useFollow().follow(ZOYA, 'profile')).toBe('register_first')
        expect(social.follow).not.toHaveBeenCalled()
        expect(accountStep.value).toBe('claim')
        expect(followWish.value?.name).toBe('Zoya')
    })

    it('makes a signed-out visitor a guest first, then asks them to claim', async () => {
        Object.assign(auth, { isAuthenticated: false, user: null })
        auth.signInAnonymously.mockImplementation(async () => {
            Object.assign(auth, { isAuthenticated: true, isAnonymous: true, user: { id: 'new' } })
            return { success: true }
        })
        expect(await useFollow().follow(ZOYA, 'profile')).toBe('register_first')
        expect(accountStep.value).toBe('claim')
    })

    it('opens the claim screen when only the server knows the email is not confirmed', async () => {
        social.follow.mockResolvedValue('register_first')
        await useFollow().follow(ZOYA, 'profile')
        expect(accountStep.value).toBe('claim')
    })

    it('finishes the follow once claimed, and only once', async () => {
        auth.isAnonymous = true
        await useFollow().follow(ZOYA, 'profile')
        auth.isAnonymous = false
        expect(await useFollow().finishWish()).toBe('Zoya')
        expect(social.follow).toHaveBeenCalledTimes(1)
        expect(await useFollow().finishWish()).toBeNull()
        expect(social.follow).toHaveBeenCalledTimes(1)
    })

    it('opens a chat with anyone, and sends a guest to claim only for someone new', async () => {
        const who = { user_id: 'zoya', username: 'Zoya', share_code: 'z1' }
        await useFollow().message(who)
        expect(chat.open).toHaveBeenCalledWith('zoya', who)

        auth.isAnonymous = true
        chat.open.mockReset()
        await useFollow().message(who)
        expect(chat.open).not.toHaveBeenCalled()
        expect(followWish.value).toMatchObject({ name: 'Zoya', message: true })

        // Someone who follows the guest, or whom they already talk to.
        chat.canWrite.mockReturnValue('open')
        await useFollow().message(who)
        expect(chat.open).toHaveBeenCalledWith('zoya', who)
    })

    it('opens the chat, and follows nobody, after a claim made to message', async () => {
        auth.isAnonymous = true
        await useFollow().message({ user_id: 'zoya', username: 'Zoya', share_code: 'z1' })
        auth.isAnonymous = false
        expect(await useFollow().finishWish()).toBeNull()
        expect(chat.open).toHaveBeenCalledWith('zoya', { user_id: 'zoya', username: 'Zoya', share_code: 'z1' })
        expect(social.follow).not.toHaveBeenCalled()
    })

    it('is only for the guest who pressed it, not the next person on this device', async () => {
        auth.isAnonymous = true
        await useFollow().follow(ZOYA, 'profile')
        Object.assign(auth, { isAnonymous: false, user: { id: 'someone-else' } })
        expect(await useFollow().finishWish()).toBeNull()
        expect(social.follow).not.toHaveBeenCalled()
    })

    it('forgets a wish a day old, one for yourself, and one that is not ours', async () => {
        for (const wish of [
            { ...ZOYA, from: 'profile', by: 'me', at: Date.now() - 25 * 3600_000 },
            { id: 'me', name: 'Me', from: 'profile', by: 'me', at: Date.now() },
            { hello: 1 },
        ]) {
            disk.set('om:follow-after-claim', JSON.stringify(wish))
            expect(await useFollow().finishWish()).toBeNull()
        }
        disk.set('om:follow-after-claim', '{broken')
        expect(await useFollow().finishWish()).toBeNull()
        expect(social.follow).not.toHaveBeenCalled()
    })
})
