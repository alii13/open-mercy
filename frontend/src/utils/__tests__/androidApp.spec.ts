import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { androidBack, makeShare } from '../androidApp'
import { router } from '../routes'

// The store reaches the sound code, which needs a real window as it loads.
const settings = { isOpen: false, close: vi.fn() }
vi.mock('../../stores/settingsStore', () => ({ useSettingsStore: () => settings }))

const historyBack = vi.fn()
const body = { dispatchEvent: vi.fn() }
let sheets: unknown[] = []

beforeEach(async () => {
    settings.isOpen = false
    sheets = []
    vi.stubGlobal('window', { history: { state: null, back: historyBack } })
    vi.stubGlobal('document', { querySelectorAll: () => sheets, activeElement: null, body })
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
        const sheet = { contains: () => false, dispatchEvent: vi.fn() }
        sheets = [sheet]
        expect(androidBack()).toBe('stay')
        expect(sheet.dispatchEvent.mock.calls[0]![0].key).toBe('Escape')
    })

    it('closes a menu that is not a modal before leaving', () => {
        const menu = { contains: () => false, dispatchEvent: vi.fn() }
        vi.stubGlobal('document', { querySelectorAll: (s: string) => (s.includes('[data-back]') ? [menu] : []), activeElement: null, body })
        expect(androidBack()).toBe('stay')
        expect(menu.dispatchEvent.mock.calls[0]![0].key).toBe('Escape')
    })

    it('closes the settings drawer, which has no Escape of its own', () => {
        settings.isOpen = true
        expect(androidBack()).toBe('stay')
        expect(settings.close).toHaveBeenCalledOnce()
    })

    it('steps out of the chat, which keeps its own history', () => {
        vi.stubGlobal('window', { history: { state: { omChat: 1 }, back: historyBack } })
        expect(androidBack()).toBe('stay')
        expect(historyBack).toHaveBeenCalledOnce()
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
