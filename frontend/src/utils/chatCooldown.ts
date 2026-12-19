/**
 * The client side of the server's chat limit (game-server/src/chatLimit.ts:
 * one message a second, three every five seconds), so a send the room would
 * silently drop is never offered. Module scope: the window outlives the chat
 * component, which remounts when the waiting room hands over to the table.
 */

import { ref } from 'vue'

const WINDOW_MS = 5_000
const BURST = 3
const GAP_MS = 1_000

const sendTimes: number[] = []
const coolingDown = ref(false)
let timer: ReturnType<typeof setTimeout> | null = null

/** Records a send if the limit allows one now. */
function take(now = Date.now()): boolean {
    if (coolingDown.value) return false
    while (sendTimes.length && now - sendTimes[0]! >= WINDOW_MS) sendTimes.shift()
    sendTimes.push(now)
    coolingDown.value = true
    const wait = sendTimes.length >= BURST ? sendTimes[0]! + WINDOW_MS - now : GAP_MS
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => { coolingDown.value = false }, Math.max(GAP_MS, wait))
    return true
}

export function chatCooldown() {
    return { coolingDown, take }
}
