/**
 * Table chat state shared by the chat button in the game's top row and the
 * chat itself (QuickChat.vue), so either can open it and both show the same
 * unread dot and unsent draft.
 */

import { computed, ref } from 'vue'
import type { ChatEntry } from '../stores/multiplayerStore'
import { useScreenSize } from './useScreenSize'

/** From this width the game has room for the chat panel beside the table. */
export const CHAT_PANEL_MIN_WIDTH = 1280

const PANEL_KEY = 'tableChatPanel'

const open = ref(false)
const unread = ref(false)
const draft = ref('')
const replyTo = ref<ChatEntry | null>(null)

/** The panel starts open unless the player closed it last time. */
export function panelWanted(): boolean {
    try { return localStorage.getItem(PANEL_KEY) !== 'closed' } catch { return true }
}

export function rememberPanel(isOpen: boolean): void {
    try { localStorage.setItem(PANEL_KEY, isOpen ? 'open' : 'closed') } catch { /* Private mode: it opens again next game. */ }
}

/** A new room starts with an empty box and nothing quoted. */
export function resetTableChat(): void {
    open.value = false
    unread.value = false
    draft.value = ''
    replyTo.value = null
}

export function useTableChat() {
    const { screenWidth } = useScreenSize()
    const wide = computed(() => screenWidth.value >= CHAT_PANEL_MIN_WIDTH)
    return { open, unread, draft, replyTo, wide }
}
