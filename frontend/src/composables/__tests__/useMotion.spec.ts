import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const media = { matches: false, addEventListener: vi.fn() }

beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers()
    media.matches = false
    setActivePinia(createPinia())
    const saved: Record<string, string> = {}
    vi.stubGlobal('localStorage', { getItem: (k: string) => saved[k] ?? null, setItem: (k: string, v: string) => { saved[k] = v } })
    vi.stubGlobal('window', { matchMedia: () => media, addEventListener: vi.fn(), dispatchEvent: vi.fn() })
})

afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

describe('the Motion setting', () => {
    it('still applies after a reload, when the game loads after the settings', async () => {
        localStorage.setItem('uno_settings_v1', JSON.stringify({ motionOverride: 'reduce' }))
        const { useSettingsStore } = await import('../../stores/settingsStore')
        useSettingsStore()
        const { useMotion } = await import('../useMotion')
        expect(useMotion().reduced).toBe(true)
    })

    it('stops the screen shake while Reduced is on', async () => {
        const { useSettingsStore } = await import('../../stores/settingsStore')
        const { useScreenShake } = await import('../useScreenShake')
        const { isShaking, shake } = useScreenShake()

        shake()
        expect(isShaking.value).toBe(true)
        vi.advanceTimersByTime(500)
        expect(isShaking.value).toBe(false)

        useSettingsStore().setMotionOverride('reduce')
        shake()
        expect(isShaking.value).toBe(false)
    })
})
