/**
 * Regression tests for the auth store's guest/init robustness:
 *  - initialize() must release the `loading` gate even if getSession throws,
 *    or the whole app (gated on it) hangs on the splash forever.
 *  - signInAnonymously must reuse an existing session instead of minting a new
 *    anon user (which orphans the prior one's stats), and must ensure the
 *    profile row via an idempotent upsert.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { User } from '@supabase/supabase-js'
import type { UserProfile } from '../../lib/supabase'

const h = vi.hoisted(() => {
    const state = {
        getSession: async (): Promise<{ data: { session: unknown } }> => ({ data: { session: null } }),
        signInAnonymouslyCalls: 0,
        anonResult: { data: { user: { id: 'anon-1', is_anonymous: true } }, error: null } as unknown,
        signUpResult: { data: { user: { id: 'reg-1' }, session: null }, error: null } as unknown,
        profileRow: null as unknown,
        profileFetches: 0,
        upsertCalls: [] as { row: unknown; opts: unknown }[],
        rpcCalls: [] as { fn: string; args: unknown }[],
        rpcResult: { data: [] as unknown, error: null as unknown },
        upsertResults: [] as unknown[],
        updateUserCalls: [] as { attrs: unknown; opts: unknown }[],
        updateUserResult: { data: { user: null }, error: null } as unknown,
        resendCalls: [] as unknown[],
        verifyOtpCalls: [] as unknown[],
        verifyOtpResult: { data: { user: null, session: null }, error: null } as unknown,
        refreshSessionCalls: 0,
        authCallback: null as ((event: string, session: unknown) => void) | null,
        linkIdentityCalls: [] as unknown[],
        oauthCalls: [] as unknown[],
        oauthResult: {
            data: { provider: 'google', url: 'https://uno-supabase-proxy.workers.dev/auth/v1/authorize?provider=google' },
            error: null,
        } as unknown,
        navigations: [] as string[],
        replacedUrls: [] as string[],
        native: false,
        // Ordered record of the storage, rpc and sign-out calls account deletion makes.
        steps: [] as string[],
        rpcResults: {} as Record<string, { data: unknown; error: unknown }>,
        avatarFiles: [] as { name: string }[],
        loc: { origin: 'https://uno-no-mercy.com', pathname: '/', search: '', hash: '' },
        reset() {
            state.getSession = async () => ({ data: { session: null } })
            state.signInAnonymouslyCalls = 0
            state.profileRow = null
            state.profileFetches = 0
            state.upsertCalls = []
            state.rpcCalls = []
            state.rpcResult = { data: [], error: null }
            state.upsertResults = []
            state.updateUserCalls = []
            state.updateUserResult = { data: { user: null }, error: null }
            state.resendCalls = []
            state.verifyOtpCalls = []
            state.verifyOtpResult = { data: { user: null, session: null }, error: null }
            state.refreshSessionCalls = 0
            state.authCallback = null
            state.linkIdentityCalls = []
            state.oauthCalls = []
            state.oauthResult = {
                data: { provider: 'google', url: 'https://uno-supabase-proxy.workers.dev/auth/v1/authorize?provider=google' },
                error: null,
            }
            state.navigations = []
            state.replacedUrls = []
            state.native = false
            state.steps = []
            state.rpcResults = {}
            state.avatarFiles = []
            state.loc.pathname = '/'
            state.loc.search = ''
            state.loc.hash = ''
        },
    }
    return { state }
})

vi.mock('../../lib/supabase', () => ({
    supabase: {
        auth: {
            getSession: () => h.state.getSession(),
            onAuthStateChange: (cb: (event: string, session: unknown) => void) => {
                h.state.authCallback = cb
                return { data: { subscription: { unsubscribe() {} } } }
            },
            signInAnonymously: async () => { h.state.signInAnonymouslyCalls++; return h.state.anonResult },
            signUp: async () => h.state.signUpResult,
            updateUser: async (attrs: unknown, opts: unknown) => {
                h.state.updateUserCalls.push({ attrs, opts })
                return h.state.updateUserResult
            },
            resend: async (opts: unknown) => { h.state.resendCalls.push(opts); return { error: null } },
            // Like auth-js: a session from a reset link reports PASSWORD_RECOVERY, any other SIGNED_IN.
            verifyOtp: async (params: { type: string }) => {
                h.state.verifyOtpCalls.push(params)
                const result = h.state.verifyOtpResult as { data: { session: unknown } }
                if (result.data.session) h.state.authCallback?.(params.type === 'recovery' ? 'PASSWORD_RECOVERY' : 'SIGNED_IN', result.data.session)
                return result
            },
            refreshSession: async () => { h.state.refreshSessionCalls++; return { data: {}, error: null } },
            linkIdentity: async (creds: unknown) => { h.state.linkIdentityCalls.push(creds); return h.state.oauthResult },
            signInWithOAuth: async (creds: unknown) => { h.state.oauthCalls.push(creds); return h.state.oauthResult },
            signOut: async (opts?: { scope?: string }) => { h.state.steps.push(`signOut:${opts?.scope ?? 'global'}`); return { error: null } },
        },
        rpc: async (fn: string, args: unknown) => {
            h.state.rpcCalls.push({ fn, args })
            h.state.steps.push(`rpc:${fn}:${JSON.stringify(args ?? {})}`)
            return h.state.rpcResults[`${fn}:${JSON.stringify(args ?? {})}`] ?? h.state.rpcResult
        },
        storage: {
            from: (bucket: string) => ({
                list: async (folder: string) => { h.state.steps.push(`list:${bucket}/${folder}`); return { data: h.state.avatarFiles, error: null } },
                remove: async (paths: string[]) => { h.state.steps.push(`remove:${paths.join(',')}`); return { data: [], error: null } },
            }),
        },
        from: () => {
            const b: Record<string, unknown> = {}
            b.select = () => b
            b.eq = () => b
            b.maybeSingle = async () => { h.state.profileFetches++; return { data: h.state.profileRow, error: null } }
            b.upsert = async (row: unknown, opts: unknown) => {
                h.state.upsertCalls.push({ row, opts })
                return (h.state.upsertResults.shift() ?? { error: null }) as { error: unknown }
            }
            return b
        },
    },
}))

// The iOS and Android apps sign in through the system sheet, which returns an ID token.
vi.mock('../../utils/nativeSignIn', () => ({
    get isNativeApp() { return h.state.native },
    get canSignInWithApple() { return h.state.native },
    revokeAppleSignIn: async (token: string) => { h.state.steps.push(`apple-revoke:${token}`) },
    nativeIdToken: async (provider: string) => ({ token: `id-token-${provider}`, nonce: 'raw-nonce' }),
    SignInCancelled: class extends Error {},
}))

const { track, setAnalyticsUser } = vi.hoisted(() => ({ track: vi.fn(), setAnalyticsUser: vi.fn() }))
vi.mock('../../utils/analytics', () => ({ track, setAnalyticsUser }))
// The router owns the URL, so a rewrite is a router.replace.
vi.mock('../../utils/routes', () => ({
    router: {
        replace: async (url: string) => { h.state.replacedUrls.push(url) },
        currentRoute: { value: { fullPath: '/r/XK7P2M' } },
    },
}))

vi.stubGlobal('window', {
    location: Object.assign(h.state.loc, {
        assign: (url: string) => { h.state.navigations.push(url) },
    }),
})

// The node test environment has no sessionStorage, and the Google claim marker
// depends on it surviving a navigation.
const session = new Map<string, string>()
vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => session.get(k) ?? null,
    setItem: (k: string, v: string) => { session.set(k, v) },
    removeItem: (k: string) => { session.delete(k) },
})

const local = new Map<string, string>()
vi.stubGlobal('localStorage', {
    getItem: (k: string) => local.get(k) ?? null,
    setItem: (k: string, v: string) => { local.set(k, v) },
    removeItem: (k: string) => { local.delete(k) },
})

import { useAuthStore } from '../authStore'
import { takeReturnPath } from '../../utils/oauthRedirect'
import { forgetClaimFrom, openClaim } from '../../composables/useAccountModal'

beforeEach(() => {
    setActivePinia(createPinia())
    h.state.reset()
    session.clear()
    local.clear()
    forgetClaimFrom()
    track.mockClear()
})

describe('authStore init + guest robustness', () => {
    it('releases the loading gate even when getSession rejects', async () => {
        h.state.getSession = async () => { throw new Error('network down / expired token') }
        const auth = useAuthStore()

        await auth.initialize()

        // App.vue is gated on this — it must never stay true after init.
        expect(auth.loading).toBe(false)
    })

    // Without this GA4 falls back to its own cookie, which Safari caps at seven
    // days — every returning Safari player reads as a new one and D7/D30 cohort
    // retention is pinned near zero regardless of how the game actually does.
    it('gives GA4 the user id on an existing session, and clears it on sign-out', async () => {
        h.state.getSession = async () => ({ data: { session: { user: { id: 'u-123' }, access_token: 't' } } })
        const auth = useAuthStore()

        await auth.initialize()

        expect(setAnalyticsUser).toHaveBeenCalledWith('u-123')

        // Guests count too: anonymous sign-in mints an id and claiming keeps it.
        h.state.authCallback?.('SIGNED_OUT', null)
        expect(setAnalyticsUser).toHaveBeenLastCalledWith(null)
    })

    it('reuses an existing session instead of minting a new anonymous user', async () => {
        const auth = useAuthStore()
        // Simulate an already-signed-in (reused) session.
        auth.user = { id: 'existing' } as User
        auth.profile = { id: 'existing', username: 'KeepMe', created_at: '' } as UserProfile

        const res = await auth.signInAnonymously()

        expect(res.success).toBe(true)
        expect(h.state.signInAnonymouslyCalls).toBe(0) // no new anon user minted
        expect(auth.user?.id).toBe('existing')
    })

    it('ensures the guest profile via an idempotent upsert on a fresh sign-in', async () => {
        const auth = useAuthStore()

        const res = await auth.signInAnonymously('Bob')

        expect(res.success).toBe(true)
        expect(h.state.signInAnonymouslyCalls).toBe(1)
        expect(h.state.upsertCalls).toHaveLength(1)
        expect(h.state.upsertCalls[0]!.row).toMatchObject({ id: 'anon-1', username: 'Bob' })
        expect(h.state.upsertCalls[0]!.opts).toMatchObject({ onConflict: 'id', ignoreDuplicates: true })
    })
})

describe('claiming a guest account (in-place anonymous conversion)', () => {
    function seedGuest(auth: ReturnType<typeof useAuthStore>) {
        auth.user = { id: 'anon-1', is_anonymous: true } as unknown as User
        auth.profile = { id: 'anon-1', username: 'RecklessShark28', created_at: '' } as UserProfile
    }

    it('converts in place via updateUser, preserving the user id', async () => {
        const auth = useAuthStore()
        seedGuest(auth)
        h.state.updateUserResult = {
            data: { user: { id: 'anon-1', is_anonymous: true, new_email: 'a@b.com' } },
            error: null,
        }

        const res = await auth.claimAccount('a@b.com', 'secret123')

        expect(res).toMatchObject({ success: true, needsConfirmation: true })
        expect(h.state.updateUserCalls).toHaveLength(1)
        expect(h.state.updateUserCalls[0]!.attrs).toMatchObject({ email: 'a@b.com', password: 'secret123' })
        expect(h.state.updateUserCalls[0]!.opts).toMatchObject({ emailRedirectTo: 'https://uno-no-mercy.com' })
        expect(auth.user?.id).toBe('anon-1') // same identity — stats stay attached
        expect(auth.claimPending).toBe(true)
        expect(track).toHaveBeenCalledWith('guest_claim_email_sent', expect.anything())
    })

    it('refuses for non-guest sessions without calling the API', async () => {
        const auth = useAuthStore()
        auth.user = { id: 'reg-1', is_anonymous: false } as unknown as User

        const res = await auth.claimAccount('a@b.com', 'secret123')

        expect(res.success).toBe(false)
        expect(h.state.updateUserCalls).toHaveLength(0)
    })

    it('maps the email-already-registered collision to a distinct code', async () => {
        const auth = useAuthStore()
        seedGuest(auth)
        h.state.updateUserResult = {
            data: { user: null },
            error: { message: 'A user with this email address has already been registered', code: 'email_exists' },
        }

        const res = await auth.claimAccount('taken@b.com', 'secret123')

        expect(res.success).toBe(false)
        expect(res.code).toBe('email_exists')
        expect(auth.claimPending).toBe(false)
        expect(track).toHaveBeenCalledWith('guest_claim_email_exists', expect.anything())
    })

    it('claimPending derives from the pending email, and clears on conversion', async () => {
        const auth = useAuthStore()
        expect(auth.claimPending).toBe(false)
        auth.user = { id: 'anon-1', is_anonymous: true, new_email: 'a@b.com' } as unknown as User
        expect(auth.claimPending).toBe(true)
        auth.user = { id: 'anon-1', is_anonymous: false, email: 'a@b.com' } as unknown as User
        expect(auth.claimPending).toBe(false)
    })

    it('resends the pending confirmation email', async () => {
        const auth = useAuthStore()
        auth.user = { id: 'anon-1', is_anonymous: true, new_email: 'a@b.com' } as unknown as User

        const res = await auth.resendClaimEmail()

        expect(res.success).toBe(true)
        expect(h.state.resendCalls[0]).toMatchObject({ type: 'email_change', email: 'a@b.com' })
    })

    it('USER_UPDATED refreshes the profile through the auth listener', async () => {
        const auth = useAuthStore()
        // A present row keeps the missing-profile self-heal out of this test:
        // the assertion is about the listener firing exactly one fetch.
        h.state.profileRow = { id: 'anon-1', username: 'RecklessShark28', created_at: '' }
        await auth.initialize()
        const fetchesBefore = h.state.profileFetches

        h.state.authCallback!('USER_UPDATED', {
            user: { id: 'anon-1', is_anonymous: true, new_email: 'a@b.com' },
            access_token: 't',
        })
        await new Promise(r => setTimeout(r, 1))

        expect(h.state.profileFetches).toBe(fetchesBefore + 1)
        expect(auth.claimPending).toBe(true)
    })

    it('refreshes the token when a guest with an email claim pending comes back to the page', async () => {
        // The confirmation link opens in another browser (Safari, from the apps),
        // so only a fresh token tells this page the claim landed.
        const auth = useAuthStore()
        await auth.initialize()

        // What auth-js sends on every hidden-to-visible switch.
        h.state.authCallback!('SIGNED_IN', {
            user: { id: 'anon-1', is_anonymous: true, new_email: 'a@b.com' },
            access_token: 't',
        })
        await new Promise(r => setTimeout(r, 1))

        expect(h.state.refreshSessionCalls).toBe(1)
    })

    it('leaves the profile alone when the same player comes back to the tab, unless the last read is old', async () => {
        const auth = useAuthStore()
        const user = { id: 'anon-1', is_anonymous: true }
        h.state.getSession = async () => ({ data: { session: { user, access_token: 't' } } })
        h.state.profileRow = { id: 'anon-1', username: 'RecklessShark28', created_at: '' }
        await auth.initialize()
        const fetchesBefore = h.state.profileFetches

        // What auth-js sends on every hidden-to-visible switch, and hourly.
        h.state.authCallback!('SIGNED_IN', { user: { ...user }, access_token: 't' })
        h.state.authCallback!('TOKEN_REFRESHED', { user: { ...user }, access_token: 't2' })
        await new Promise(r => setTimeout(r, 1))
        expect(h.state.profileFetches).toBe(fetchesBefore)

        // Another device may have changed the card back since: an old read is refreshed.
        const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 16 * 60_000)
        h.state.authCallback!('SIGNED_IN', { user: { ...user }, access_token: 't3' })
        await new Promise(r => setTimeout(r, 1))
        later.mockRestore()
        expect(h.state.profileFetches).toBe(fetchesBefore + 1)
    })

    it('tracks completion when the confirmed session lands', async () => {
        const auth = useAuthStore()
        await auth.initialize()
        seedGuest(auth)
        h.state.updateUserResult = {
            data: { user: { id: 'anon-1', is_anonymous: true, new_email: 'a@b.com' } },
            error: null,
        }
        await auth.claimAccount('a@b.com', 'secret123')

        h.state.authCallback!('SIGNED_IN', {
            user: { id: 'anon-1', is_anonymous: false, email: 'a@b.com' },
            access_token: 't2',
        })

        expect(track).toHaveBeenCalledWith('guest_claim_completed', expect.anything())
        expect(auth.isAnonymous).toBe(false)
        expect(auth.user?.id).toBe('anon-1')
    })
})

describe('claiming a guest account with Google', () => {
    function seedGuest(auth: ReturnType<typeof useAuthStore>) {
        auth.user = { id: 'anon-1', is_anonymous: true } as unknown as User
        auth.profile = { id: 'anon-1', username: 'RecklessShark28', created_at: '' } as UserProfile
    }

    it('links the identity in place rather than starting a new session', async () => {
        const auth = useAuthStore()
        seedGuest(auth)

        const res = await auth.linkGoogleIdentity()

        expect(res.success).toBe(true)
        expect(h.state.linkIdentityCalls).toHaveLength(1)
        expect(h.state.linkIdentityCalls[0]).toMatchObject({
            provider: 'google',
            options: { redirectTo: 'https://uno-no-mercy.com' },
        })
        // The guarantee the whole feature rests on: the identity is added to the
        // existing user, so nothing is signed out and no new user is minted.
        expect(h.state.oauthCalls).toHaveLength(0)
        expect(h.state.signInAnonymouslyCalls).toBe(0)
        expect(auth.user?.id).toBe('anon-1')
        expect(auth.profile?.username).toBe('RecklessShark28')
        expect(track).toHaveBeenCalledWith('guest_claim_google_started', expect.anything())
    })

    /**
     * Regression guard for a real break. Passing skipBrowserRedirect makes us
     * responsible for the navigation, but linkIdentity resolves the provider URL
     * server-side, so the url it returns is Google's — and the origin rewrite we
     * used to apply turned it into <project>.supabase.co/o/oauth2/v2/auth, which
     * Supabase answers with "requested path is invalid".
     */
    it('leaves the navigation to the SDK and never rewrites the provider URL', async () => {
        const auth = useAuthStore()
        seedGuest(auth)

        await auth.linkGoogleIdentity()

        const opts = (h.state.linkIdentityCalls[0] as { options: Record<string, unknown> }).options
        expect(opts.skipBrowserRedirect).toBeUndefined()
        expect(h.state.navigations).toHaveLength(0)
    })

    it('refuses for a non-guest session without calling the API', async () => {
        const auth = useAuthStore()
        auth.user = { id: 'reg-1', is_anonymous: false } as unknown as User

        const res = await auth.linkGoogleIdentity()

        expect(res.success).toBe(false)
        expect(h.state.linkIdentityCalls).toHaveLength(0)
        expect(h.state.navigations).toHaveLength(0)
    })

    it('surfaces a link failure to the caller', async () => {
        const auth = useAuthStore()
        seedGuest(auth)
        h.state.oauthResult = {
            data: { provider: 'google', url: null },
            error: { message: 'Manual linking is disabled', code: 'manual_linking_disabled' },
        }

        const res = await auth.linkGoogleIdentity()

        expect(res.success).toBe(false)
        expect(res.error).toBe('Manual linking is disabled')
    })

    it('remembers the page it left, since Google always returns to /', async () => {
        const auth = useAuthStore()
        seedGuest(auth)

        await auth.linkGoogleIdentity()

        expect(takeReturnPath()).toBe('/r/XK7P2M')
        expect(takeReturnPath()).toBeNull()
    })

    it('forgets the page when the browser never left for Google', async () => {
        const auth = useAuthStore()
        seedGuest(auth)
        h.state.oauthResult = {
            data: { provider: 'google', url: null },
            error: { message: 'Manual linking is disabled', code: 'manual_linking_disabled' },
        }

        await auth.linkGoogleIdentity()

        expect(takeReturnPath()).toBeNull()
    })

    it('uses a plain OAuth sign-in when there is no guest to preserve', async () => {
        const auth = useAuthStore()

        const res = await auth.signInWithGoogle()

        expect(res.success).toBe(true)
        expect(h.state.oauthCalls).toHaveLength(1)
        expect(h.state.linkIdentityCalls).toHaveLength(0)
        expect((h.state.oauthCalls[0] as { options: Record<string, unknown> }).options.skipBrowserRedirect)
            .toBeUndefined()
    })
})

describe('attributing a completed claim to how it happened', () => {
    it('reports an email claim as email', async () => {
        const auth = useAuthStore()
        await auth.initialize()
        auth.user = { id: 'anon-1', is_anonymous: true } as unknown as User
        h.state.updateUserResult = {
            data: { user: { id: 'anon-1', is_anonymous: true, new_email: 'a@b.com' } },
            error: null,
        }
        await auth.claimAccount('a@b.com', 'secret123')

        h.state.authCallback!('SIGNED_IN', {
            user: { id: 'anon-1', is_anonymous: false, email: 'a@b.com' },
            access_token: 't',
        })

        expect(track).toHaveBeenCalledWith('guest_claim_completed', { method: 'email' })
    })

    /**
     * The regression this whole change exists for. linkIdentity leaves the page,
     * so the completion is observed by a *fresh* store on the return trip. An
     * in-memory flag cannot survive that, and the previous latch was only ever
     * set by the email path, so Google conversions recorded a start and no finish.
     */
    it('reports a Google claim as google, across the page navigation', async () => {
        const first = useAuthStore()
        first.user = { id: 'anon-1', is_anonymous: true } as unknown as User
        await first.linkGoogleIdentity()

        // The redirect: everything in memory is gone, only sessionStorage remains.
        setActivePinia(createPinia())
        track.mockClear()
        const returned = useAuthStore()
        h.state.getSession = async () => ({
            data: { session: { user: { id: 'anon-1', is_anonymous: false }, access_token: 't' } },
        })

        await returned.initialize()
        h.state.authCallback!('SIGNED_IN', {
            user: { id: 'anon-1', is_anonymous: false },
            access_token: 't',
        })

        expect(track).toHaveBeenCalledWith('guest_claim_completed', { method: 'google' })
    })

    it('does not report a completion while the guest is still anonymous', async () => {
        const auth = useAuthStore()
        auth.user = { id: 'anon-1', is_anonymous: true } as unknown as User
        await auth.linkGoogleIdentity()
        track.mockClear()

        h.state.authCallback = null
        await auth.initialize()
        h.state.authCallback!('SIGNED_IN', {
            user: { id: 'anon-1', is_anonymous: true },
            access_token: 't',
        })

        expect(track).not.toHaveBeenCalledWith('guest_claim_completed', expect.anything())
    })

    /**
     * A collision leaves the marker behind. Without clearing it, the next
     * successful Google sign-in in the same tab would be counted as a guest
     * conversion that never happened.
     */
    it('drops the marker when the link came back failed, so nothing is misattributed', async () => {
        const first = useAuthStore()
        first.user = { id: 'anon-1', is_anonymous: true } as unknown as User
        await first.linkGoogleIdentity()

        setActivePinia(createPinia())
        track.mockClear()
        h.state.loc.search = '?error_code=identity_already_exists'
        const returned = useAuthStore()
        await returned.initialize()

        // Later in the same tab: a real sign-in, not a claim.
        h.state.authCallback!('SIGNED_IN', {
            user: { id: 'someone-else', is_anonymous: false },
            access_token: 't',
        })

        expect(track).not.toHaveBeenCalledWith('guest_claim_completed', expect.anything())
    })
})

describe('attributing a claim to the button that opened it', () => {
    const guest = { id: 'anon-1', is_anonymous: true } as unknown as User
    const claimed = { user: { id: 'anon-1', is_anonymous: false }, access_token: 't' }

    it('keeps the button across the Google round trip', async () => {
        const first = useAuthStore()
        first.user = guest
        openClaim('lobby')
        await first.linkGoogleIdentity()
        expect(track).toHaveBeenCalledWith('guest_claim_google_started', { from: 'lobby' })

        setActivePinia(createPinia())
        track.mockClear()
        const returned = useAuthStore()
        h.state.getSession = async () => ({ data: { session: claimed } })
        await returned.initialize()
        h.state.authCallback!('SIGNED_IN', claimed)

        expect(track).toHaveBeenCalledWith('guest_claim_completed', { method: 'google', from: 'lobby' })
    })

    it('credits the button that started an email claim, not one tapped while it waits', async () => {
        const auth = useAuthStore()
        await auth.initialize()
        auth.user = guest
        h.state.updateUserResult = {
            data: { user: { id: 'anon-1', is_anonymous: true, new_email: 'a@b.com' } },
            error: null,
        }
        openClaim('result')
        await auth.claimAccount('a@b.com', 'secret123')
        expect(track).toHaveBeenCalledWith('guest_claim_started', { from: 'result' })

        // The lobby button reads CONFIRM EMAIL now and opens the same step.
        openClaim('lobby')
        h.state.authCallback!('SIGNED_IN', claimed)

        expect(track).toHaveBeenCalledWith('guest_claim_completed', { method: 'email', from: 'result' })
    })

    it('forgets the button on sign-out, so the next guest here is not credited with it', async () => {
        const auth = useAuthStore()
        await auth.initialize()
        auth.user = guest
        openClaim('cup')
        await auth.linkGoogleIdentity()
        h.state.authCallback!('SIGNED_OUT', null)
        track.mockClear()

        auth.user = { id: 'anon-2', is_anonymous: true } as unknown as User
        await auth.linkGoogleIdentity()

        expect(track).toHaveBeenCalledWith('guest_claim_google_started', { from: undefined })
    })
})

describe('the OAuth return trip', () => {
    it('surfaces the collision that linkIdentity could not report at the call site', async () => {
        h.state.loc.search = '?error=server_error&error_code=identity_already_exists&error_description=Identity+is+already+linked'
        const auth = useAuthStore()

        await auth.initialize()

        expect(auth.oauthError?.code).toBe('identity_already_exists')
        expect(track).toHaveBeenCalledWith('guest_claim_google_taken', expect.anything())
    })

    it('clears the error from the URL so a refresh does not resurrect it', async () => {
        h.state.loc.search = '?error_code=identity_already_exists'
        const auth = useAuthStore()

        await auth.initialize()

        expect(h.state.replacedUrls).toEqual(['/'])
    })

    it('leaves a clean return trip alone', async () => {
        const auth = useAuthStore()

        await auth.initialize()

        expect(auth.oauthError).toBeNull()
        expect(h.state.replacedUrls).toHaveLength(0)
    })
})

describe('signUp with email confirmation pending', () => {
    it('does not authenticate a user who has no session yet', async () => {
        const auth = useAuthStore()
        h.state.signUpResult = { data: { user: { id: 'reg-1' }, session: null }, error: null }

        const res = await auth.signUp('a@b.com', 'password1', 'NewPlayer')

        expect(res.success).toBe(true)
        expect(res.needsConfirmation).toBe(true)
        // The whole app gates on this — a session-less signup must not flip it,
        // or games silently stop recording and a refresh logs the user out.
        expect(auth.isAuthenticated).toBe(false)
        expect(auth.user).toBeNull()
    })

    it('authenticates immediately when signUp returns a session', async () => {
        const auth = useAuthStore()
        h.state.signUpResult = { data: { user: { id: 'reg-2' }, session: { access_token: 't' } }, error: null }

        const res = await auth.signUp('a@b.com', 'password1', 'NewPlayer')

        expect(res.success).toBe(true)
        expect(res.needsConfirmation).toBe(false)
        expect(auth.isAuthenticated).toBe(true)
        expect(auth.user?.id).toBe('reg-2')
    })
})

describe('username collision resilience', () => {
    const collision = { error: { code: '23505', message: 'duplicate key value violates unique constraint "profiles_username_key"' } }

    it('retries the guest profile upsert with a fresh handle on a 23505 collision', async () => {
        h.state.upsertResults = [collision, { error: null }]
        const auth = useAuthStore()

        const res = await auth.signInAnonymously()

        expect(res.success).toBe(true)
        expect(h.state.upsertCalls).toHaveLength(2)
        const first = (h.state.upsertCalls[0]!.row as { username: string }).username
        const second = (h.state.upsertCalls[1]!.row as { username: string }).username
        expect(second).not.toBe(first)
        expect(second).toMatch(/\d{4}$/)
    })

    it('does not retry on a non-collision error', async () => {
        h.state.upsertResults = [{ error: { code: '42501', message: 'permission denied' } }]
        const auth = useAuthStore()

        const res = await auth.signInAnonymously()

        expect(res.success).toBe(true) // a profile failure never blocks play
        expect(h.state.upsertCalls).toHaveLength(1)
    })

    it('self-heals a missing profile row for a returning guest', async () => {
        h.state.getSession = async () => ({
            data: { session: { user: { id: 'anon-9', is_anonymous: true, user_metadata: { username: 'GrimViper12' } }, access_token: 't' } },
        })
        h.state.profileRow = null
        const auth = useAuthStore()

        await auth.initialize()

        expect(h.state.upsertCalls).toHaveLength(1)
        expect(h.state.upsertCalls[0]!.row).toMatchObject({ id: 'anon-9', username: 'GrimViper12' })
    })

    it('leaves an unconfirmed email signup for the confirmation trigger', async () => {
        h.state.getSession = async () => ({
            data: { session: { user: { id: 'reg-9', is_anonymous: false }, access_token: 't' } },
        })
        h.state.profileRow = null
        const auth = useAuthStore()

        await auth.initialize()

        expect(h.state.upsertCalls).toHaveLength(0)
    })

    it('reports a taken name as taken on rename', async () => {
        const auth = useAuthStore()
        await auth.signInAnonymously('Bob')
        h.state.upsertResults = [collision]

        const res = await auth.updateUsername('Ali')

        expect(res.success).toBe(false)
        expect(res.error).toBe('That name is already taken')
    })

    describe('suggestUsernames', () => {
        it('asks for three names built on the rejected one', async () => {
            h.state.rpcResult = { data: ['Rahul4821', 'Rahul7390', 'Rahul1122'], error: null }
            const auth = useAuthStore()

            const out = await auth.suggestUsernames('Rahul')

            expect(out).toEqual(['Rahul4821', 'Rahul7390', 'Rahul1122'])
            expect(h.state.rpcCalls).toEqual([
                { fn: 'username_suggestions', args: { p_base: 'Rahul', p_count: 3 } },
            ])
        })

        it('returns nothing when the SQL has not been run, so the surface just stays hidden', async () => {
            h.state.rpcResult = { data: null, error: { code: '42883', message: 'no function' } }
            const auth = useAuthStore()
            expect(await auth.suggestUsernames('Rahul')).toEqual([])
        })

        it('drops anything in the payload that is not a usable name', async () => {
            h.state.rpcResult = { data: ['Rahul4821', '', null, 7, 'Rahul9'], error: null }
            const auth = useAuthStore()
            expect(await auth.suggestUsernames('Rahul')).toEqual(['Rahul4821', 'Rahul9'])
        })

        it('returns nothing rather than throwing when the call itself fails', async () => {
            h.state.rpcResult = { data: undefined, error: null }
            const auth = useAuthStore()
            expect(await auth.suggestUsernames('Rahul')).toEqual([])
        })
    })
})

describe('changing the email on an account', () => {
    const emailUser = { id: 'reg-1', is_anonymous: false, email: 'old@b.com', app_metadata: { providers: ['email'] } }

    it('sends the confirmation links for an email account and shows the change as pending', async () => {
        const auth = useAuthStore()
        auth.user = { ...emailUser } as unknown as User
        h.state.updateUserResult = { data: { user: { ...emailUser, new_email: 'new@b.com' } }, error: null }

        const res = await auth.changeEmail('  New@B.com ')

        expect(res).toEqual({ success: true })
        expect(h.state.updateUserCalls[0]!.attrs).toEqual({ email: 'new@b.com' })
        expect(h.state.updateUserCalls[0]!.opts).toMatchObject({ emailRedirectTo: 'https://uno-no-mercy.com' })
        expect(auth.emailChangePending).toBe(true)
        expect(auth.claimPending).toBe(false)
        expect(track).toHaveBeenCalledWith('email_change_sent', expect.anything())
    })

    it('refuses a Google account and the current address without calling the API', async () => {
        const auth = useAuthStore()
        auth.user = { ...emailUser, email: 'g@gmail.com', app_metadata: { providers: ['google'] } } as unknown as User
        expect(auth.canChangeEmail).toBe(false)
        expect((await auth.changeEmail('new@b.com')).success).toBe(false)

        auth.user = { ...emailUser } as unknown as User
        expect(auth.canChangeEmail).toBe(true)
        expect(await auth.changeEmail('OLD@b.com')).toEqual({ success: false, error: 'same_email' })
        expect(h.state.updateUserCalls).toHaveLength(0)
    })

    it('tells a taken address apart from the email send limit', async () => {
        const auth = useAuthStore()
        auth.user = { ...emailUser } as unknown as User

        h.state.updateUserResult = { data: { user: null }, error: { message: 'A user with this email address has already been registered', code: 'email_exists' } }
        expect(await auth.changeEmail('taken@b.com')).toEqual({ success: false, error: 'email_exists' })

        h.state.updateUserResult = { data: { user: null }, error: { message: 'email rate limit exceeded', code: 'over_email_send_rate_limit', status: 429 } }
        expect(await auth.changeEmail('new@b.com')).toEqual({ success: false, error: 'rate_limited' })
    })

    it('turns the first of the two confirmation links into a notice and clears it from the URL', async () => {
        h.state.loc.hash = '#message=Confirmation+link+accepted.+Please+proceed+to+confirm+link+sent+to+the+other+email'
        const auth = useAuthStore()

        await auth.initialize()

        expect(auth.authNotice).toMatch(/other address/)
        expect(h.state.replacedUrls).toEqual(['/'])
    })

    it('says so when the change lands, in the tab that asked or a new one', async () => {
        const auth = useAuthStore()
        h.state.getSession = async () => ({ data: { session: { user: { ...emailUser }, access_token: 't' } } })
        await auth.initialize()
        h.state.updateUserResult = { data: { user: { ...emailUser, new_email: 'new@b.com' } }, error: null }
        await auth.changeEmail('new@b.com')
        expect(auth.authNotice).toBeNull()

        h.state.authCallback!('USER_UPDATED', { user: { ...emailUser, email: 'new@b.com' }, access_token: 't2' })
        expect(auth.authNotice).toBe('Your email is now new@b.com.')
        expect(auth.emailChangePending).toBe(false)

        // The last link usually opens a new tab, which only ever sees the new address.
        setActivePinia(createPinia())
        local.set('om_email_change_to', 'newer@b.com')
        h.state.getSession = async () => ({ data: { session: { user: { ...emailUser, email: 'newer@b.com' }, access_token: 't3' } } })
        const fresh = useAuthStore()
        await fresh.initialize()
        expect(fresh.authNotice).toBe('Your email is now newer@b.com.')
        expect(local.has('om_email_change_to')).toBe(false)
    })
})

describe('switching a Google or Apple account to email sign-in', () => {
    const googleUser = { id: 'g-1', is_anonymous: false, email: 'g@gmail.com', app_metadata: { providers: ['google'] }, user_metadata: {} }

    it('sets the password and sends the links for the new address, and marks the account as email sign-in', async () => {
        const auth = useAuthStore()
        auth.user = { ...googleUser } as unknown as User
        expect(auth.canSwitchToEmail).toBe(true)
        h.state.updateUserResult = { data: { user: { ...googleUser, new_email: 'me@b.com', user_metadata: { email_sign_in: true } } }, error: null }

        const res = await auth.switchToEmail(' Me@B.com ', 'secret1')

        expect(res).toEqual({ success: true })
        expect(h.state.updateUserCalls[0]!.attrs).toEqual({ email: 'me@b.com', password: 'secret1', data: { email_sign_in: true } })
        expect(h.state.updateUserCalls[0]!.opts).toMatchObject({ emailRedirectTo: 'https://uno-no-mercy.com' })
        expect(auth.emailChangePending).toBe(true)
    })

    it('keeps the Google address when the player types it, and only sets the password', async () => {
        const auth = useAuthStore()
        auth.user = { ...googleUser } as unknown as User
        h.state.updateUserResult = { data: { user: { ...googleUser, user_metadata: { email_sign_in: true } } }, error: null }

        expect(await auth.switchToEmail('G@gmail.com', 'secret1')).toEqual({ success: true })

        expect(h.state.updateUserCalls[0]!.attrs).toEqual({ password: 'secret1', data: { email_sign_in: true } })
        expect(auth.canChangeEmail).toBe(true)
        expect(auth.canSwitchToEmail).toBe(false)
    })

    it('refuses a short password and a guest without calling the API', async () => {
        const auth = useAuthStore()
        auth.user = { ...googleUser } as unknown as User
        expect(await auth.switchToEmail('me@b.com', '12345')).toEqual({ success: false, error: 'too_short' })

        auth.user = { ...googleUser, is_anonymous: true, app_metadata: {} } as unknown as User
        expect(auth.canSwitchToEmail).toBe(false)
        expect((await auth.switchToEmail('me@b.com', 'secret1')).success).toBe(false)
        expect(h.state.updateUserCalls).toHaveLength(0)
    })

    it('names the error Supabase gives, so the player is not told to retry what cannot work', async () => {
        const auth = useAuthStore()
        const cases: [Record<string, unknown>, string][] = [
            [{ code: 'reauthentication_needed', status: 400 }, 'reauth'],
            [{ code: 'same_password', status: 422 }, 'same_password'],
            [{ code: 'weak_password', status: 422 }, 'weak_password'],
            [{ code: 'email_exists', status: 422 }, 'email_exists'],
            [{ code: 'over_email_send_rate_limit', status: 429 }, 'rate_limited'],
            [{ code: 'unexpected_failure', status: 500 }, 'failed'],
        ]
        for (const [error, expected] of cases) {
            auth.user = { ...googleUser } as unknown as User
            h.state.updateUserResult = { data: { user: null }, error: { message: 'x', ...error } }
            expect(await auth.switchToEmail('me@b.com', 'secret1')).toEqual({ success: false, error: expected })
        }
    })

    it('remembers a new address for the landing notice, and records nothing when the address stays', async () => {
        const auth = useAuthStore()
        auth.user = { ...googleUser } as unknown as User
        h.state.updateUserResult = { data: { user: { ...googleUser, user_metadata: { email_sign_in: true } } }, error: null }
        await auth.switchToEmail('g@gmail.com', 'secret1')
        expect(local.has('om_email_change_to')).toBe(false)
        expect(track).not.toHaveBeenCalledWith('email_change_sent', expect.anything())

        auth.user = { ...googleUser } as unknown as User
        h.state.updateUserResult = { data: { user: { ...googleUser, new_email: 'me@b.com', user_metadata: { email_sign_in: true } } }, error: null }
        await auth.switchToEmail('me@b.com', 'secret1')
        expect(local.has('om_email_change_to')).toBe(true)
        expect(track).toHaveBeenCalledWith('email_change_sent', expect.anything())
    })

    it('treats a switched account as an email account, since Supabase still lists only Google', () => {
        const auth = useAuthStore()
        auth.user = { ...googleUser, email: 'me@b.com', user_metadata: { email_sign_in: true } } as unknown as User
        expect(auth.canChangeEmail).toBe(true)
        expect(auth.canSwitchToEmail).toBe(false)
    })
})

describe('an expired email link', () => {
    it('reads as an expired link for a signed-in player, not as a failed guest claim', async () => {
        const user = { id: 'reg-1', is_anonymous: false, email: 'old@b.com', app_metadata: { providers: ['email'] } }
        h.state.getSession = async () => ({ data: { session: { user, access_token: 't' } } })
        h.state.loc.hash = '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired'
        const auth = useAuthStore()

        await auth.initialize()

        expect(auth.oauthError).toBeNull()
        expect(auth.authNotice).toMatch(/expired or was already used/)
        expect(h.state.replacedUrls).toEqual(['/'])
    })

    it('still opens the auth screen for a signed-out visitor, whose old link may be a reset or sign-up link', async () => {
        h.state.loc.hash = '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired'
        const auth = useAuthStore()

        await auth.initialize()

        expect(auth.oauthError?.code).toBe('otp_expired')
        expect(auth.authNotice).toBeNull()
    })
})

// The emails link to open-mercy.com with the token in the query string. Gmail
// files a reset from open-mercy.com that links to supabase.co as phishing.
describe('an email link that points at the site', () => {
    it('finishes the link from its token and takes the token off the URL', async () => {
        h.state.loc.search = '?token_hash=abc123&type=recovery'
        const auth = useAuthStore()

        await auth.initialize()

        expect(h.state.verifyOtpCalls).toEqual([{ token_hash: 'abc123', type: 'recovery' }])
        expect(h.state.replacedUrls).toEqual(['/'])
    })

    // The old link signed in before getSession; this one signs in after it, and
    // PASSWORD_RECOVERY is not an event the listener loads the profile for.
    it('loads the profile of the player a reset link signs in, so the game shows their name', async () => {
        const user = { id: 'reg-1', is_anonymous: false, email: 'a@b.com' }
        h.state.loc.search = '?token_hash=abc123&type=recovery'
        h.state.verifyOtpResult = { data: { user, session: { user, access_token: 't' } }, error: null }
        h.state.profileRow = { id: 'reg-1', username: 'Ace' }
        const auth = useAuthStore()

        await auth.initialize()

        expect(auth.username).toBe('Ace')
    })

    it('reads a used or expired token like an expired link from the old emails', async () => {
        h.state.loc.search = '?token_hash=used&type=recovery'
        h.state.verifyOtpResult = {
            data: { user: null, session: null },
            error: { code: 'otp_expired', message: 'Email link is invalid or has expired' },
        }
        const auth = useAuthStore()

        await auth.initialize()

        expect(auth.oauthError?.code).toBe('otp_expired')
    })

    // auth-js gives a network failure no code. The token was never spent, so the email's link still works.
    it('does not call a link expired when Supabase could not be reached', async () => {
        h.state.loc.search = '?token_hash=fresh&type=recovery'
        h.state.verifyOtpResult = { data: { user: null, session: null }, error: { message: 'Failed to fetch' } }
        const auth = useAuthStore()

        await auth.initialize()

        expect(auth.oauthError?.code).not.toBe('otp_expired')
        expect(auth.oauthError?.message).toMatch(/open it again from the email/)
    })

    it('asks for the other link after the first of an email change\'s two links', async () => {
        const user = { id: 'reg-1', is_anonymous: false, email: 'old@b.com', app_metadata: { providers: ['email'] } }
        h.state.getSession = async () => ({ data: { session: { user, access_token: 't' } } })
        h.state.loc.search = '?token_hash=first&type=email_change'
        const auth = useAuthStore()

        await auth.initialize()

        expect(auth.authNotice).toMatch(/link we sent to your other address/)
    })
})

describe('claiming a guest account with Google in the app', () => {
    // signInWithIdToken would mint a second user and strand the guest's stats,
    // so the app has to link the token to the account the guest already has.
    it('links the ID token to the same account instead of starting a new one', async () => {
        h.state.native = true
        h.state.getSession = async () => ({ data: { session: { user: { id: 'anon-1', is_anonymous: true }, access_token: 't' } } })
        const auth = useAuthStore()
        await auth.initialize()

        const result = await auth.linkGoogleIdentity()

        expect(result.success).toBe(true)
        expect(h.state.linkIdentityCalls).toEqual([{ provider: 'google', token: 'id-token-google', nonce: 'raw-nonce' }])
        expect(h.state.navigations).toEqual([])
    })
})

describe('deleting an account', () => {
    async function signedIn() {
        h.state.getSession = async () => ({ data: { session: { user: { id: 'u-1' }, access_token: 't' } } })
        const auth = useAuthStore()
        await auth.initialize()
        h.state.steps = []
        return auth
    }

    // Storage only lets the owner delete the photo, so it has to go while the
    // account still exists, and only once the server is known to have the
    // function: a missing function must cost the player nothing.
    it('removes the photo, then the account, then the session on this device', async () => {
        h.state.avatarFiles = [{ name: '1700000000000' }]
        const auth = await signedIn()

        const result = await auth.deleteAccount()

        expect(result.success).toBe(true)
        expect(h.state.steps).toEqual([
            'rpc:delete_my_account:{"dry_run":true}',
            'list:avatars/u-1',
            'remove:u-1/1700000000000',
            'rpc:delete_my_account:{}',
            'signOut:local',
        ])
        expect(auth.user).toBeNull()
    })

    it('touches nothing when the server cannot delete accounts', async () => {
        h.state.rpcResults['delete_my_account:{"dry_run":true}'] = {
            data: null,
            error: { code: 'PGRST202', message: 'Could not find the function public.delete_my_account' },
        }
        const auth = await signedIn()

        const result = await auth.deleteAccount()

        expect(result.success).toBe(false)
        expect(h.state.steps).toEqual(['rpc:delete_my_account:{"dry_run":true}'])
        expect(auth.user?.id).toBe('u-1')
    })

    // Apple requires its tokens revoked with the account, and the revoke needs
    // the session that deleting ends, so it has to come before anything else goes.
    it('in the iPhone app, revokes Sign in with Apple before deleting anything', async () => {
        h.state.native = true
        h.state.getSession = async () => ({ data: { session: { user: { id: 'u-1', identities: [{ provider: 'apple' }] }, access_token: 't' } } })
        const auth = useAuthStore()
        await auth.initialize()
        h.state.steps = []

        const result = await auth.deleteAccount()

        expect(result.success).toBe(true)
        expect(h.state.steps.slice(0, 3)).toEqual(['rpc:delete_my_account:{"dry_run":true}', 'apple-revoke:t', 'list:avatars/u-1'])
    })
})
