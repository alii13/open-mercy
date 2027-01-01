import { ref } from 'vue'
import { useMotion } from './useMotion'

const SHAKE_MS = 500

/** The whole-screen shake (`.shake-screen`). Does nothing while motion is reduced. */
export function useScreenShake() {
    const isShaking = ref(false)
    let timer: ReturnType<typeof setTimeout> | undefined

    function shake(): void {
        if (useMotion().reduced) return
        isShaking.value = true
        clearTimeout(timer)
        timer = setTimeout(() => { isShaking.value = false }, SHAKE_MS)
    }

    return { isShaking, shake }
}
