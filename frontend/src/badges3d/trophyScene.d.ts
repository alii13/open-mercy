export interface TrophyScene {
    /** Drops the medal onto the base. Resolves when the words can come in. */
    land(): Promise<void>
    /** Cuts the name into the plate. Resolves when the last letter is done. */
    engrave(name: string): Promise<void>
    /** Also settles a fall or an engraving still under way. */
    dispose(): void
}

export function createTrophyScene(opts: {
    canvas: HTMLCanvasElement
    tier: number
    /** Multiplies the colour of the medal's wide flat faces. */
    deep: number
    /** The free space between the words, in CSS px from the canvas's top; `width` is the column's. */
    area: () => { top: number; bottom: number; width: number }
    reducedMotion?: boolean
    onLand?: () => void
    /** The graphics context died: show the picture instead. */
    onLost?: () => void
}): Promise<TrophyScene>
