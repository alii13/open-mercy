/**
 * Notifications: what other players did that this one should hear about
 * (supabase/notifications.sql). Every kind comes through here - one list, one
 * live channel, one read state - and utils/notifications.ts says how each kind
 * reads and where it goes. A new kind needs nothing in this file.
 *
 * Live: the Realtime row is a nudge to read again, not data, the same way
 * inviteStore treats room_invites. A project without the SQL leaves the list
 * empty and nothing breaks.
 */

import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { supabase } from '../lib/supabase'
import { useAuthStore } from './authStore'
import { isFatalSchemaError } from '../utils/supabaseErrors'
import { hasLiveSession } from '../utils/liveSession'

export interface Notification {
    id: string
    kind: string
    actor_id: string
    actor_name: string
    /** Their /p/CODE. */
    actor_code: string | null
    data: Record<string, unknown>
    created_at: string
    is_read: boolean
}

export const useNotificationStore = defineStore('notifications', () => {
    /** Newest first. */
    const items = ref<Notification[]>([])
    const unread = computed(() => items.value.filter(n => !n.is_read))
    /** Joining means a read is coming; live means every new one reads at once. */
    const channelState = ref<'off' | 'joining' | 'live'>('off')

    let unavailable = false
    let channel: { unsubscribe: () => void } | null = null
    const listeners = new Set<() => void>()
    /** Read here, so a list already in flight does not light them again. */
    let readHere = new Set<string>()
    let seq = 0

    async function refresh(): Promise<void> {
        if (unavailable) return
        const mine = ++seq
        try {
            if (!(await hasLiveSession())) return
            const { data, error } = await supabase.rpc('my_notifications')
            if (mine !== seq) return
            if (error) {
                if (isFatalSchemaError(error)) unavailable = true
                return
            }
            items.value = ((data ?? []) as Notification[]).map(n => (readHere.has(n.id) ? { ...n, is_read: true } : n))
        } catch { /* transient - keep the list on screen */ }
    }

    async function markRead(which: (n: Notification) => boolean = () => true): Promise<void> {
        const ids = unread.value.filter(which).map(n => n.id)
        if (!ids.length) return
        ids.forEach(id => readHere.add(id))
        items.value = items.value.map(n => (readHere.has(n.id) ? { ...n, is_read: true } : n))
        try {
            if (await hasLiveSession()) await supabase.rpc('mark_notifications_read', { p_ids: ids })
        } catch { /* the next visit shows them unread again */ }
    }

    /** Taken back by something done here, such as a block. The server has hidden
     *  it already, and only new rows arrive live. */
    function drop(which: (n: Notification) => boolean): void {
        items.value = items.value.filter(n => !which(n))
    }

    /** Called when something new lands, and when the channel comes (back) up. */
    function onArrival(fn: () => void): void {
        listeners.add(fn)
    }

    function stop(): void {
        channel?.unsubscribe()
        channel = null
        channelState.value = 'off'
    }

    function start(userId: string): void {
        stop()
        const arrived = () => {
            void refresh()
            listeners.forEach(fn => fn())
        }
        const ch = supabase
            .channel(`notifications:${userId}`)
            .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` }, arrived)
        channel = ch
        channelState.value = 'joining'
        ch.subscribe((status: string) => {
            // A torn-down channel still reports its close.
            if (channel !== ch) return
            channelState.value = status === 'SUBSCRIBED' ? 'live' : 'off'
            // A row written while the socket was down is never replayed.
            if (status === 'SUBSCRIBED') arrived()
        })
    }

    // The store outlives a sign-out: the next account must not see this one's.
    watch(() => useAuthStore().user?.id, (id) => {
        seq++
        items.value = []
        readHere = new Set()
        if (id) start(id)
        else stop()
    }, { immediate: true })

    return { items, unread, channelState, refresh, markRead, drop, onArrival }
})
