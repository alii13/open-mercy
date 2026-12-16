import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CardPlayer } from '../useProfileCard'

const rpc = vi.fn()
vi.mock('../../lib/supabase', () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }))

const { closeProfileCard, keepProfileCard, loadCardFacts, forgetCardFacts, profileCard, vProfileCard } = await import('../useProfileCard')

/** The tests run without a page: an element is whatever the directive asks of one. */
function row(who: CardPlayer) {
  const el = Object.assign(new EventTarget(), { isConnected: true }) as unknown as HTMLElement
  const hooks = vProfileCard as unknown as Record<'mounted' | 'beforeUnmount', (el: HTMLElement, b: { value: CardPlayer }) => void>
  hooks.mounted(el, { value: who })
  return {
    over(on: 'face' | 'shield' = 'face', pointerType = 'mouse') {
      const e = new Event('pointerover')
      Object.defineProperties(e, {
        pointerType: { value: pointerType },
        target: { value: { closest: () => (on === 'shield' ? {} : null) } },
      })
      el.dispatchEvent(e)
    },
    leave: () => el.dispatchEvent(new Event('pointerleave')),
    unmount: () => hooks.beforeUnmount(el, { value: who }),
  }
}
const ana = { code: 'aaa', id: '1', name: 'Ana' }

describe('profile card', () => {
  beforeEach(() => { vi.useFakeTimers(); rpc.mockReset(); forgetCardFacts() })
  afterEach(() => { closeProfileCard(); vi.useRealTimers() })

  it('opens for a pointer that rests, and not for one passing through, a finger, a shield or a player with no profile', () => {
    const a = row(ana)
    a.over()
    vi.advanceTimersByTime(200)
    a.leave()
    a.over('face', 'touch')
    a.over('shield')
    row({ code: null, name: 'Guest' }).over()
    vi.advanceTimersByTime(2000)
    expect(profileCard.value).toBeNull()

    a.over()
    vi.advanceTimersByTime(500)
    expect(profileCard.value?.who.name).toBe('Ana')
    a.over('shield')
    expect(profileCard.value).toBeNull()
  })

  it('stays open on the way from the name to the card, and goes with the row it opened from', () => {
    const a = row(ana)
    a.over()
    vi.advanceTimersByTime(500)
    a.leave()
    vi.advanceTimersByTime(100)
    keepProfileCard()
    vi.advanceTimersByTime(2000)
    expect(profileCard.value).not.toBeNull()
    a.unmount()
    expect(profileCard.value).toBeNull()
  })

  it('moves from one player straight to the next', () => {
    const a = row(ana)
    const b = row({ code: 'bbb', id: '2', name: 'Ben' })
    a.over()
    vi.advanceTimersByTime(500)
    a.leave()
    b.over()
    vi.advanceTimersByTime(500)
    expect(profileCard.value?.who.name).toBe('Ben')
  })

  it('asks once per player, and again after a failure', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'offline' } })
    await expect(loadCardFacts(ana)).rejects.toBeTruthy()
    rpc.mockReset()
    rpc.mockImplementation(async (fn: string) => ({ error: null, data: fn === 'public_profile' ? [{ username: 'Ana' }] : fn === 'profile_rank' ? [{ global_rank: 7 }] : [{ following: 1, followers: 2 }] }))
    await Promise.all([loadCardFacts(ana), loadCardFacts(ana)])
    expect(await loadCardFacts(ana)).toMatchObject({ counts: { followers: 2 }, globalRank: 7 })
    expect(rpc).toHaveBeenCalledTimes(3)
  })
})
