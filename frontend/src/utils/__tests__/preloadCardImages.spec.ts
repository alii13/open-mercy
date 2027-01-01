import { afterEach, expect, it, vi } from 'vitest'
import { preloadCardImages } from '../preloadCardImages'

afterEach(() => vi.unstubAllGlobals())

// All at once, on slow 4G the cards held the 3D table's code back by over ten seconds.
it('fetches the card pictures a few at a time, past any that fail', () => {
    const asked: { src?: string; onload?: () => void; onerror?: () => void }[] = []
    vi.stubGlobal('Image', class { constructor() { asked.push(this) } })
    preloadCardImages()
    expect(asked).toHaveLength(4)
    for (let i = 0; i < asked.length; i++) asked[i]![i % 2 ? 'onerror' : 'onload']!()
    const urls = Object.keys(import.meta.glob('@/assets/cards-webp/*.webp'))
    expect(new Set(asked.map((i) => i.src)).size).toBe(urls.length)
})
