import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { androidBack, makeShare } from '../androidApp'
import { router } from '../routes'

const historyBack = vi.fn()
const body = { dispatchEvent: vi.fn() }
/** An open sheet or menu. A covered one has another on top of its middle. */
function overlay({ back = '', covered = false } = {}) {
    const el = {
        dataset: { back }, dispatchEvent: vi.fn(), click: vi.fn(),
        getBoundingClientRect: () => ({ left: open.indexOf(el), top: 0, width: 0, height: 0 }),
        contains: (hit: unknown) => hit === el && !covered,
    }
    return el
}
let open: ReturnType<typeof overlay>[] = []

beforeEach(async () => {
    open = []
    vi.stubGlobal('window', { history: { state: null, back: historyBack } })
    vi.stubGlobal('document', { querySelectorAll: () => open, elementFromPoint: (x: number) => open[x], activeElement: null, body })
    vi.stubGlobal('KeyboardEvent', class { key: string; constructor(_: string, o: { key: string }) { this.key = o.key } })
    await router.push('/')
})
afterEach(() => {
    vi.unstubAllGlobals()
    vi.clearAllMocks()
})

describe("the phone's back button", () => {
    it('leaves the app from home', () => {
        expect(androidBack()).toBe('leave')
    })

    it.each(['/r/XK7P2M', '/t/shekh', '/bot', '/daily', '/public'])('stays at the table on %s', async (path) => {
        await router.push(path)
        expect(androidBack()).toBe('stay')
        expect(router.currentRoute.value.path).toBe(path)
    })

    it('goes home from a page opened by a link', async () => {
        await router.push('/leaderboard')
        expect(androidBack()).toBe('stay')
        await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/'))
    })

    it('closes an open sheet before leaving', () => {
        open = [overlay()]
        expect(androidBack()).toBe('stay')
        expect(open[0]!.dispatchEvent.mock.calls[0]![0].key).toBe('Escape')
    })

    it('closes the sheet the player sees, wherever it sits in the page', () => {
        open = [overlay(), overlay({ covered: true })]
        androidBack()
        expect(open[0]!.dispatchEvent).toHaveBeenCalledOnce()
        expect(open[1]!.dispatchEvent).not.toHaveBeenCalled()
    })

    it('taps the back button of a screen that has no address, like sign-in', () => {
        open = [overlay({ back: 'tap' })]
        expect(androidBack()).toBe('stay')
        expect(open[0]!.click).toHaveBeenCalledOnce()
    })

    it('steps out of the chat, which keeps its own history', () => {
        open = [overlay({ back: 'history' })]
        expect(androidBack()).toBe('stay')
        expect(historyBack).toHaveBeenCalledOnce()
    })

    it('leaves from home after a closed chat left its history behind', () => {
        vi.stubGlobal('window', { history: { state: { omChat: 2 }, back: historyBack } })
        expect(androidBack()).toBe('leave')
        expect(historyBack).not.toHaveBeenCalled()
    })
})

describe('the share sheet', () => {
    it('reports a closed sheet the way a browser does, so no link is copied behind it', async () => {
        const share = makeShare({ share: () => Promise.reject(new Error('Share canceled')) }, { save: vi.fn() })
        await expect(share({ text: 'hi' })).rejects.toMatchObject({ name: 'AbortError' })
    })

    it('passes on any other failure, which the buttons answer by copying the link', async () => {
        const share = makeShare({ share: () => Promise.reject(new Error('Unsupported url')) }, { save: vi.fn() })
        await expect(share({ text: 'hi' })).rejects.toThrow('Unsupported url')
    })
})
