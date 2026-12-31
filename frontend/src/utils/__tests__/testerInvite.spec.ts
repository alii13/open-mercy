import { beforeEach, describe, expect, it, vi } from 'vitest'
import { inviteStep, linkStep, markGroupOpened, markInstallLater, markInstallOpened, markInviteDone, markInviteShown } from '../testerInvite'

const store = new Map<string, string>()
vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v) },
})

const player = { open: true, store: 'google' as const, native: false }

describe('Android tester invite', () => {
    beforeEach(() => store.clear())

    it('is for every player in an Android browser while the test is open', () => {
        expect(inviteStep(player, '2027-01-04')).toBe('invite')
        expect(inviteStep({ ...player, open: false }, '2027-01-04')).toBe(null)
        expect(inviteStep({ ...player, store: 'apple' }, '2027-01-04')).toBe(null)
        expect(inviteStep({ ...player, store: null }, '2027-01-04')).toBe(null)
        expect(inviteStep({ ...player, native: true }, '2027-01-04')).toBe(null)
    })

    it('stays away when storage is full, since it could never count its showings', () => {
        const full = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('QuotaExceededError') })
        expect(inviteStep(player, '2027-01-04')).toBe(null)
        store.set('om_tester_invite_step', 'group')
        expect(inviteStep(player, '2027-01-04')).toBe(null)
        full.mockRestore()
    })

    it('asks once a day, three times at most', () => {
        markInviteShown('2027-01-04')
        expect(inviteStep(player, '2027-01-04')).toBe(null)
        expect(inviteStep(player, '2027-01-05')).toBe('invite')
        markInviteShown('2027-01-05')
        markInviteShown('2027-01-06')
        expect(inviteStep(player, '2027-01-07')).toBe(null)
    })

    it('brings a player who opened the group back to the install step, until they open it', () => {
        for (const day of ['2027-01-04', '2027-01-05', '2027-01-06']) markInviteShown(day)
        markGroupOpened()
        expect(inviteStep(player, '2027-01-06')).toBe('install')
        markInstallLater('2027-01-06')
        expect(inviteStep(player, '2027-01-06')).toBe(null)
        expect(inviteStep(player, '2027-01-07')).toBe('install')
    })

    it('keeps the download step waiting after Google\'s page, until the player is done with it', () => {
        markInstallOpened()
        expect(inviteStep(player, '2027-01-07')).toBe('download')
        markInviteDone()
        expect(inviteStep(player, '2027-01-07')).toBe(null)
    })

    it('lets a player retry from the lobby link, even after they opened Google\'s page', () => {
        expect(linkStep()).toBe('join')
        markGroupOpened()
        expect(linkStep()).toBe('install')
        markInstallOpened()
        expect(linkStep()).toBe('download')
        markInviteDone()
        expect(linkStep()).toBe('download')
    })
})
