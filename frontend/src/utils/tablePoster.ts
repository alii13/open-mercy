import tall from '../assets/table-tall.webp'
import wide from '../assets/table-wide.webp'

export const TABLE_TALL = tall
export const TABLE_WIDE = wide
/** Where lounge/scene.js switches to its portrait camera. */
export const TALL_SCREEN = '(max-aspect-ratio: 9/10)'

/** Fetch the picture this screen will show, ahead of the room opening. */
export function warmTablePoster(): void {
    new Image().src = matchMedia(TALL_SCREEN).matches ? tall : wide
}
