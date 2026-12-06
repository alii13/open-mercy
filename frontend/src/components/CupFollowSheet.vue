<template>
  <Teleport to="body">
    <div ref="overlayEl" class="cf-overlay" role="dialog" aria-modal="true" aria-labelledby="cf-when" tabindex="-1" @click.self="close">
      <div class="cf-sheet">
        <span class="cf-grabber" aria-hidden="true"></span>
        <img v-if="medal" :src="medal" alt="" class="cf-medal" width="120" height="120" />
        <span class="cf-eyebrow">MERCY CUP #{{ cupId }} · THE KNOCKOUT</span>
        <h2 id="cf-when" class="cf-when">{{ when }}</h2>

        <template v-if="done">
          <p class="cf-body">You're following. We'll email you when round 1 starts.</p>
          <button type="button" class="cf-primary" @click="close">DONE</button>
        </template>
        <template v-else>
          <p class="cf-body">The top 50 play at 10 tables. Watch any table and vote for who wins it. The final is on Sunday.</p>
          <button type="button" class="cf-primary" :disabled="busy" @click="follow">{{ guest ? 'REGISTER TO FOLLOW' : 'FOLLOW THE KNOCKOUT' }}</button>
          <p class="cf-note">{{ guest ? 'Following needs an account, so we can email you. Anyone can watch, with or without one.' : notice || 'We’ll email you when round 1 starts. Cup emails only.' }}</p>
          <button type="button" class="cf-link" @click="close">Not now</button>
        </template>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { followCup } from '../composables/useCup'
import { openAccountModal } from '../composables/useAccountModal'
import { useInertApp } from '../composables/useInertApp'
import { cupMedal } from '../utils/cup'
import { track } from '../utils/analytics'

const props = defineProps<{ cupId: number; startsAt: string; guest: boolean }>()
const emit = defineEmits<{ close: []; register: [] }>()

useInertApp()

const medal = computed(() => cupMedal(props.cupId))
const when = computed(() => new Intl.DateTimeFormat(undefined, { weekday: 'long', hour: 'numeric', minute: '2-digit' }).format(new Date(props.startsAt)).toUpperCase())
const busy = ref(false)
const done = ref(false)
const notice = ref('')

async function follow() {
    if (props.guest) {
        track('cup_follow_register_opened', { cup: props.cupId })
        // Not "seen": once registered, they get the sheet again on their next visit and can follow.
        emit('register')
        openAccountModal('claim')
        return
    }
    busy.value = true
    const answer = await followCup(true)
    busy.value = false
    track('cup_followed', { cup: props.cupId, answer })
    if (answer === 'following') done.value = true
    else if (answer === 'register_first') openAccountModal('claim')
    else notice.value = "Couldn't follow. Check your connection and try again."
}

function close() {
    emit('close')
}

// Same contract as the other sheets: Escape closes, focus goes back.
const overlayEl = ref<HTMLElement | null>(null)
const opener = document.activeElement as HTMLElement | null
function onKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') close()
}
onMounted(() => {
    document.addEventListener('keydown', onKeydown)
    overlayEl.value?.focus()
})
onBeforeUnmount(() => {
    document.removeEventListener('keydown', onKeydown)
    opener?.focus?.()
})
</script>

<style scoped>
.cf-overlay {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--spacing-4);
  background: rgba(0, 0, 0, 0.8);
  outline: none;
}

.cf-sheet {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-3);
  width: 100%;
  max-width: 420px;
  padding: var(--spacing-6);
  background:
    radial-gradient(90% 45% at 50% 0%, color-mix(in srgb, var(--color-cup) 14%, transparent), transparent 70%),
    var(--surface-metal-dark);
  border: 1px solid color-mix(in srgb, var(--color-cup) 30%, transparent);
  border-radius: var(--radius-lg);
  font-family: var(--font-body);
  color: var(--text-primary);
  text-align: center;
}

.cf-grabber {
  display: none;
  width: 40px;
  height: 4px;
  border-radius: 2px;
  background: rgba(255, 255, 255, 0.18);
}

@media (max-width: 480px) {
  .cf-overlay {
    align-items: flex-end;
    padding: 0;
  }
  .cf-sheet {
    max-width: none;
    padding-top: var(--spacing-3);
    padding-bottom: calc(var(--spacing-6) + env(safe-area-inset-bottom));
    border-radius: 20px 20px 0 0;
    border-bottom: none;
  }
  .cf-grabber {
    display: block;
  }
}

.cf-medal {
  width: 120px;
  height: 120px;
}

.cf-eyebrow {
  font-size: var(--text-xs);
  font-weight: 600;
  letter-spacing: 0.12em;
  color: var(--color-cup);
}

.cf-when {
  margin: 0;
  font-family: var(--font-display);
  font-size: var(--text-3xl);
  font-weight: 400;
  line-height: 1.1;
  letter-spacing: 0.02em;
}

.cf-body {
  margin: 0;
  font-size: var(--text-base);
  line-height: 1.5;
  color: var(--text-secondary);
}

.cf-primary {
  width: 100%;
  min-height: 52px;
  margin-top: var(--spacing-2);
  border: none;
  border-radius: var(--radius-md);
  background: linear-gradient(180deg, var(--color-cup), var(--color-cup-dim));
  font-family: var(--font-display);
  font-size: var(--text-base);
  letter-spacing: 0.06em;
  color: var(--bg-concrete);
  cursor: pointer;
}

.cf-primary:disabled {
  opacity: 0.6;
  cursor: progress;
}

.cf-note {
  margin: 0;
  font-size: var(--text-sm);
  line-height: 1.45;
  color: var(--text-muted);
}

.cf-link {
  min-height: 44px;
  border: none;
  background: none;
  font-family: var(--font-body);
  font-size: var(--text-sm);
  color: var(--text-secondary);
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}

.cf-primary:focus-visible,
.cf-link:focus-visible {
  outline: 2px solid var(--color-cup);
  outline-offset: 2px;
}
</style>
