<template>
  <Teleport to="body">
    <div class="cts-overlay" :class="{ wide }" @click.self="$emit('close')">
      <div ref="sheetEl" class="cts" role="dialog" aria-modal="true" aria-labelledby="cts-title" tabindex="-1">
        <span class="cts-grabber" aria-hidden="true"></span>
        <header class="cts-head">
          <h2 id="cts-title" class="cts-title">THE RACE SO FAR</h2>
          <span v-if="live" class="cts-live"><span class="cts-live-dot" aria-hidden="true"></span>LIVE</span>
          <button type="button" class="cts-close" aria-label="Close" @click="$emit('close')">
            <X :size="20" :stroke-width="2" aria-hidden="true" />
          </button>
        </header>
        <p class="cts-sub">Mercy Cup #{{ cupId }} · {{ total.toLocaleString('en-US') }} {{ total === 1 ? 'moment' : 'moments' }} so far</p>
        <CupTimeline class="cts-list" :moments="timeline" :limit="100" :now="now" :badge-for="badgeFor" wrap chevrons />
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { X } from 'lucide-vue-next'
import CupTimeline from './CupTimeline.vue'
import { loadTimeline, useCup } from '../composables/useCup'
import { useInertApp } from '../composables/useInertApp'
import type { Badge, Progress } from '../utils/badges'

const props = defineProps<{
  cupId: number
  now: number
  /** Desktop opens a centred modal; phones get a bottom sheet. */
  wide: boolean
  /** False once the race has closed. */
  live: boolean
  badgeFor?: (uid: string) => { badge: Badge; points: number; progress: Progress } | undefined
}>()

const emit = defineEmits<{ close: [] }>()

// First, so the page behind is awake again before focus goes back to the opener.
useInertApp()

const { timeline } = useCup()
const total = computed(() => timeline.value[0]?.total ?? timeline.value.length)
const sheetEl = ref<HTMLElement | null>(null)
const opener = document.activeElement as HTMLElement | null

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  void nextTick(() => sheetEl.value?.focus())
  void loadTimeline(props.cupId, 100, true)
})

onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown)
  if (opener?.isConnected) opener.focus()
})
</script>

<style scoped>
.cts-overlay {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal);
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: rgba(0, 0, 0, 0.7);
}

.cts-overlay.wide {
  align-items: center;
  padding: var(--spacing-4);
}

.cts {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
  width: 100%;
  max-height: 82vh;
  padding: var(--spacing-3) var(--spacing-6) calc(var(--spacing-8) + env(safe-area-inset-bottom));
  background: var(--surface-metal-dark);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-bottom: none;
  border-radius: 20px 20px 0 0;
  color: var(--text-primary);
  font-family: var(--font-body);
  outline: none;
}

.wide .cts {
  max-width: 480px;
  max-height: 80vh;
  padding: var(--spacing-6);
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: var(--radius-lg);
}

.cts-grabber {
  align-self: center;
  width: 40px;
  height: 4px;
  margin-bottom: var(--spacing-2);
  border-radius: 2px;
  background: rgba(255, 255, 255, 0.18);
}

.wide .cts-grabber {
  display: none;
}

.cts-head {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
}

.cts-title {
  margin: 0;
  font-family: var(--font-display);
  font-size: var(--text-xl);
  font-weight: 400;
}

.cts-live {
  display: flex;
  align-items: center;
  gap: var(--spacing-1);
  font-size: var(--text-xs);
  font-weight: 700;
  letter-spacing: 0.12em;
  color: color-mix(in srgb, var(--color-neon-green) 85%, white);
}

.cts-live-dot {
  width: 6px;
  height: 6px;
  border-radius: var(--radius-pill);
  background: var(--color-neon-green);
}

.cts-close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  margin-left: auto;
  border: none;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.06);
  color: var(--text-secondary);
  cursor: pointer;
}

.cts-close:hover,
.cts-close:focus-visible {
  color: var(--text-primary);
  background: rgba(255, 255, 255, 0.12);
}

.cts-sub {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--text-secondary);
}

.cts-list {
  overflow-y: auto;
  overscroll-behavior: contain;
}

.cts-list :deep(li + li) {
  border-top: 1px solid rgba(255, 255, 255, 0.06);
}
</style>
