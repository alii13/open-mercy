import { ref, watch } from 'vue'
import { supabase } from '../lib/supabase'

/** The two public numbers on a profile. Null until they are read, and for good
 *  when follow.sql has not run. */
export function useFollowCounts(userId: () => string | null | undefined) {
    const counts = ref<{ following: number, followers: number } | null>(null)

    async function read(): Promise<void> {
        const id = userId()
        if (!id) { counts.value = null; return }
        try {
            const { data, error } = await supabase.rpc('follow_counts', { p_user: id })
            // Another profile opened meanwhile.
            if (id !== userId()) return
            counts.value = error ? null : (Array.isArray(data) ? data[0] : data) ?? null
        } catch { /* keep the numbers on screen */ }
    }

    watch(userId, () => { counts.value = null; void read() }, { immediate: true })

    /** Moves with a press, before the server is asked again. */
    function bump(which: 'following' | 'followers', by: number): void {
        if (counts.value) counts.value = { ...counts.value, [which]: Math.max(0, counts.value[which] + by) }
    }

    return { counts, bump, read }
}
