/**
 * The on-screen element for a player's seat, for flying cards and chat bubbles.
 * Every seat element carries `data-seat="<user id>"`. A player with no seat on
 * screen (a big table on a phone) can fall back to the +N button that lists them.
 */
export function seatEl(userId: string, fallbackToMore = true): HTMLElement | null {
    const seat = document.querySelector<HTMLElement>(`[data-seat="${CSS.escape(userId)}"]`)
    if (seat || !fallbackToMore) return seat
    return document.querySelector<HTMLElement>('[data-seat="more"]')
}
