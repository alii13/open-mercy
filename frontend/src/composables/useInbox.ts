/**
 * The signed-in player's inbox (supabase/inbox.sql).
 *
 * Read when the lobby shows and again when the player opens the inbox, at most
 * once a minute: no polling and no live channel. A project without the SQL, or
 * a failed first read, leaves `available` false and the envelope hidden.
 */

import { computed, ref } from 'vue'
import { supabase } from '../lib/supabase'
import { toMessage, unreadCount, type InboxMessage, type InboxRow } from '../utils/inbox'

const messages = ref<InboxMessage[]>([])
const available = ref(false)
let loadedFor: string | null = null
/** Opened this session: a load already in flight must not bring their dots back. */
const readHere = new Set<string>()
let lastRead = 0
const RECHECK_MS = 60_000

export async function loadInbox(userId: string): Promise<void> {
    if (loadedFor === userId && Date.now() - lastRead < RECHECK_MS) return
    if (loadedFor !== userId) {
        messages.value = []
        available.value = false
        readHere.clear()
    }
    loadedFor = userId
    lastRead = Date.now()
    try {
        const { data, error } = await supabase.rpc('my_inbox')
        if (loadedFor !== userId) return
        if (error) return
        messages.value = ((data ?? []) as InboxRow[]).map(toMessage).map(m => (readHere.has(m.id) ? { ...m, read: true } : m))
        available.value = true
    } catch {
        // Offline or the SQL has not run: keep whatever the last good read showed.
    }
}

export async function markInboxRead(id: string): Promise<void> {
    const m = messages.value.find(x => x.id === id)
    if (!m || m.read) return
    m.read = true
    readHere.add(id)
    try {
        await supabase.rpc('mark_inbox_read', { p_ids: [id] })
    } catch {
        // The dot is already gone; the next read brings it back if this never landed.
    }
}

export function useInbox() {
    return {
        messages,
        available,
        unread: computed(() => unreadCount(messages.value)),
    }
}
