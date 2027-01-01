/**
 * Warm the browser cache with every card face so no card ever pops in as a
 * ghost outline mid-game. ~2.6MB of WebP total; fired once, off the critical
 * path, from the pre-game surfaces. A few at a time: all at once, on a slow
 * connection they held the 3D table's code back by more than ten seconds.
 */

const urls = Object.values(
    import.meta.glob('@/assets/cards-webp/*.webp', { eager: true, query: '?url', import: 'default' })
) as string[]

const AT_ONCE = 4

let warmed = false

export function preloadCardImages(): void {
    if (warmed) return
    warmed = true
    const queue = [...urls]
    const next = () => {
        const url = queue.shift()
        if (!url) return
        const img = new Image()
        img.decoding = 'async'
        img.onload = img.onerror = next
        img.src = url
    }
    for (let i = 0; i < AT_ONCE; i++) next()
}
