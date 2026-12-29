import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createSSRApp, reactive } from 'vue'
import { renderToString, type SSRContext } from 'vue/server-renderer'

const h = vi.hoisted(() => ({ mp: null as unknown, invites: null as unknown }))
vi.mock('../../stores/multiplayerStore', () => ({ useMultiplayerStore: () => h.mp }))
vi.mock('../../stores/inviteStore', () => ({ useInviteStore: () => h.invites }))
vi.mock('../../stores/gameStore', () => ({ useGameStore: () => ({ gameState: 'LOBBY' }) }))
vi.mock('../../composables/useClock', () => ({ usePoll: () => {} }))
vi.mock('../../composables/useSoundEffects', () => ({ soundEffects: {} }))

import InviteToast from '../InviteToast.vue'

async function screen(): Promise<string> {
    const ctx: SSRContext = {}
    await renderToString(createSSRApp(InviteToast), ctx)
    return ctx.teleports?.body ?? ''
}

describe('a friend at my table while I am in an online game', () => {
    const maya = { id: '1', from_username: 'Maya', kind: 'table' }
    const zed = { id: '2', from_username: 'Zed', kind: 'invite' }

    beforeEach(() => {
        h.mp = reactive({ currentGame: { status: 'playing' }, isViewer: false })
        h.invites = reactive({ invites: [maya, zed], current: maya, live: true })
    })

    it('shows in the chip during the game, and leaves it to the result card after', async () => {
        expect(await screen()).toContain('Maya')
        ;(h.mp as { currentGame: { status: string } }).currentGame.status = 'finished'
        const after = await screen()
        expect(after).not.toContain('Maya')
        expect(after).toContain('Zed')
    })
})
