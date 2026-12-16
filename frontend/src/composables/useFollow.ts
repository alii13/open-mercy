/**
 * Following or messaging someone, from any screen. Only a claimed account can
 * follow, or write to someone new (supabase/follow.sql and friend-chat.sql
 * refuse a guest), so a guest claims first and what they pressed finishes by
 * itself. Google claims leave the page and
 * email claims finish on a link in a new tab, so the wish waits in
 * localStorage, the same way a photo does (usePhotoSheet.ts).
 */

import { ref } from 'vue'
import { useAuthStore } from '../stores/authStore'
import { useChatStore, type ChatPerson } from '../stores/chatStore'
import { useSocialStore, type FollowResult } from '../stores/socialStore'
import { openClaim } from './useAccountModal'
import { track } from '../utils/analytics'

export type FollowFrom = 'profile' | 'list' | 'recent' | 'result' | 'table' | 'alert' | 'chat' | 'card'

export interface FollowWish {
    id: string
    name: string
    from: FollowFrom
    at: number
    /** The guest who pressed it. Claiming keeps the id, so anyone else signed in
     *  here later is not them. */
    by: string | undefined
    /** They pressed Message, not Follow. */
    message?: boolean
    code?: string | null
}

const WISH_KEY = 'om:follow-after-claim'
/** An email link is clicked the same day or not at all. */
const WISH_LASTS_MS = 24 * 3600_000

function readWish(): FollowWish | null {
    try {
        const w = JSON.parse(localStorage.getItem(WISH_KEY) ?? 'null') as FollowWish | null
        return w && typeof w.id === 'string' && typeof w.name === 'string' && Date.now() - w.at < WISH_LASTS_MS ? w : null
    } catch {
        return null
    }
}

function storageWorks(): boolean {
    try { localStorage.getItem(WISH_KEY); return true } catch { return false }
}

/** Who the claim in progress is for. The claim screen names them. */
export const followWish = ref<FollowWish | null>(readWish())

export function setFollowWish(wish: FollowWish | null): void {
    followWish.value = wish
    try {
        if (wish) localStorage.setItem(WISH_KEY, JSON.stringify(wish))
        else localStorage.removeItem(WISH_KEY)
    } catch {
        // Private mode: the follow finishes only if the claim stays on this page.
    }
}

export function useFollow() {
    const auth = useAuthStore()
    const social = useSocialStore()

    /** A visitor from a shared link is often signed out: playing as a guest is
     *  the identity every claim starts from. */
    async function ensureSignedIn(): Promise<boolean> {
        if (auth.isAuthenticated) return true
        const res = await auth.signInAnonymously()
        if (res.success) await social.refresh()
        return res.success
    }

    async function follow(who: { id: string, name: string }, from: FollowFrom): Promise<FollowResult> {
        if (!(await ensureSignedIn())) return 'failed'
        const result = auth.isAnonymous ? 'register_first' : await social.follow(who.id)
        if (result === 'register_first') {
            setFollowWish({ ...who, from, at: Date.now(), by: auth.user?.id })
            openClaim('follow')
        }
        track(result === 'followed' ? 'player_followed' : 'player_follow_stopped', { from, ...(result === 'followed' ? {} : { why: result }) })
        return result
    }

    /** Opens a chat with anyone. A guest can answer people and write to anyone
     *  who follows them, and claims first for someone new. */
    async function message(who: ChatPerson): Promise<void> {
        if (!(await ensureSignedIn())) return
        const chat = useChatStore()
        if (auth.isAnonymous && chat.canWrite(who.user_id) === 'request') {
            // They may have a chat already that this visit has not read yet.
            if (chat.available && !chat.chatsLoaded) await chat.loadChats()
            if (chat.canWrite(who.user_id) === 'request') {
                setFollowWish({ id: who.user_id, name: who.username, code: who.share_code, from: 'profile', at: Date.now(), by: auth.user?.id, message: true })
                openClaim('follow')
                return
            }
        }
        track('chat_opened_from_profile', {})
        chat.open(who.user_id, who)
    }

    /** Once the account is claimed. Returns who was followed, or null. */
    async function finishWish(): Promise<string | null> {
        // The one in memory when storage is blocked and the claim stayed here.
        const wish = readWish() ?? (storageWorks() ? null : followWish.value)
        setFollowWish(null)
        if (!wish || wish.by !== auth.user?.id || wish.id === auth.user?.id) return null
        if (wish.message) {
            useChatStore().open(wish.id, { user_id: wish.id, username: wish.name, share_code: wish.code ?? null })
            return null
        }
        const result = await social.follow(wish.id)
        if (result !== 'followed') return null
        track('player_followed', { from: wish.from, claimed: true })
        return wish.name
    }

    return { follow, message, finishWish, ensureSignedIn }
}

/** Why a follow did not go out, short enough for the button. */
export function followProblem(result: FollowResult): string | null {
    if (result === 'rate_limited') return 'Limit today'
    if (result === 'blocked' || result === 'not_found') return "Can't follow"
    if (result === 'failed' || result === 'unauthorized') return 'Try again'
    return null
}
