<template>
  <Teleport to="body">
    <div
      ref="overlayEl"
      class="ds-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ds-title"
      tabindex="-1"
      @click.self="$emit('close')"
    >
      <div class="ds-sheet">
        <span class="ds-grabber" aria-hidden="true"></span>
        <header class="ds-head">
          <Avatar :uid="uid" :name="name" :size="40" />
          <h2 id="ds-title" class="ds-title">{{ shoutName(name) }} DARES YOU</h2>
          <button type="button" class="ds-close" aria-label="Close" @click="$emit('close')">
            <X :size="20" :stroke-width="2" aria-hidden="true" />
          </button>
        </header>

        <template v-if="timing !== 'today'">
          <template v-if="timing === 'ended'">
            <p class="ds-hero ds-hero--word">DARE ENDED</p>
            <p class="ds-copy">{{ name }}'s dare was for the {{ dateLabel }} deal. {{ mine === undefined ? `Play today's deal, then dare ${name} back.` : "Today's deal is a new shuffle." }}</p>
          </template>
          <template v-else>
            <p class="ds-hero ds-hero--word">TOMORROW'S DEAL</p>
            <p class="ds-copy">{{ name }}'s dare is for the {{ dateLabel }} deal. It opens at midnight your time.</p>
          </template>
          <template v-if="mine === undefined">
            <Button variant="hazard" size="lg" block @click="$emit('play')">PLAY TODAY'S DEAL</Button>
            <p class="ds-first">{{ FIRST_TIME }}</p>
          </template>
        </template>

        <template v-else-if="mine === undefined">
          <p v-if="typeof run === 'number'" class="ds-hero">
            <span class="ds-num">{{ run }}</span>
            <span class="ds-unit">MOVES</span>
          </p>
          <p v-else-if="run" class="ds-hero ds-hero--word">NOT CLEARED</p>
          <p class="ds-copy">{{ challenge }}</p>
          <Button variant="hazard" size="lg" block @click="$emit('play')">PLAY THE DEAL</Button>
          <p class="ds-first">{{ FIRST_TIME }}</p>
        </template>

        <template v-else-if="verdict">
          <p class="ds-hero ds-hero--word">{{ verdict.title }}</p>
          <p class="ds-copy">You already played today's deal. {{ verdict.line }}</p>
          <Button variant="hazard" size="lg" block @click="$emit('send')">
            {{ sent === 'copied' ? 'COPIED' : sent === 'shared' ? 'SENT' : 'SEND YOUR SCORE' }}
          </Button>
        </template>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { X } from 'lucide-vue-next'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import Avatar from './Avatar.vue'
import Button from './ui/Button.vue'
import { useInertApp } from '../composables/useInertApp'
import { Capacitor } from '@capacitor/core'
import { dareVerdict, shoutName, type DareRun } from '../utils/dailyDare'
import { firstTimeLine } from '../data/dareFirstTime'

const props = defineProps<{
  name: string
  uid: string | null
  /** The sender's run; null while their result has not saved yet. */
  run: DareRun | null
  /** The reader's own run on today's deal; undefined when they have not played it. */
  mine?: DareRun
  /** The link's date against the reader's today. */
  timing: 'today' | 'ended' | 'ahead'
  /** The link's deal, e.g. "Nov 29". */
  dateLabel: string
  /** SEND YOUR SCORE has gone out. */
  sent: 'shared' | 'copied' | null
}>()
const emit = defineEmits<{ close: []; play: []; send: [] }>()

useInertApp()

const FIRST_TIME = firstTimeLine(Capacitor.isNativePlatform())

const challenge = computed(() => {
  const { name, run } = props
  if (typeof run === 'number') return `${name} cleared today's deal in ${run} moves. You get the same cards. Clear it in fewer to win.`
  if (run === 'mercy') return `Mercy knocked ${name} out of today's deal. You get the same cards. Clear it to win.`
  if (run === 'bot') return `Terminator beat ${name} on today's deal. You get the same cards. Clear it to win.`
  return `You get the same cards ${name} got today. Play the deal, then send ${name} your score.`
})

const verdict = computed(() => props.run !== null && props.mine !== undefined
  ? dareVerdict(props.name, props.run, props.mine)
  : null)

// Same contract as the photo and socials sheets: Escape works wherever focus
// is, and focus goes back to whatever opened the sheet.
const overlayEl = ref<HTMLElement | null>(null)
const opener = document.activeElement as HTMLElement | null
function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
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
.ds-overlay {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--spacing-4);
  background: rgba(0, 0, 0, 0.82);
  outline: none;
}

.ds-sheet {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 400px;
  max-height: 100%;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: var(--spacing-6);
  background: var(--surface-metal-dark);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: var(--radius-lg);
  font-family: var(--font-body);
  color: var(--text-primary);
}

.ds-grabber {
  display: none;
  align-self: center;
  width: 40px;
  height: 4px;
  margin-bottom: var(--spacing-3);
  border-radius: 2px;
  background: rgba(255, 255, 255, 0.18);
}

/* Phones get a bottom sheet, like the photo and socials sheets. */
@media (max-width: 480px) {
  .ds-overlay {
    align-items: flex-end;
    padding: 0;
  }
  .ds-sheet {
    max-width: none;
    padding-top: var(--spacing-3);
    padding-bottom: calc(var(--spacing-8) + env(safe-area-inset-bottom));
    border-radius: 20px 20px 0 0;
    border-bottom: none;
  }
  .ds-grabber {
    display: block;
  }
}

.ds-head {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
}

.ds-close {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border: none;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.06);
  color: var(--text-secondary);
  cursor: pointer;
}
.ds-close:hover,
.ds-close:focus-visible {
  color: var(--text-primary);
  background: rgba(255, 255, 255, 0.12);
}

.ds-title {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-family: var(--font-display);
  font-size: var(--text-xl);
  font-weight: 400;
  letter-spacing: 0.06em;
  overflow-wrap: anywhere;
}

.ds-hero {
  display: flex;
  align-items: baseline;
  gap: var(--spacing-2);
  margin: var(--spacing-6) 0 0;
  color: var(--color-hazard);
}
.ds-num {
  font-family: var(--font-display);
  font-size: var(--text-hero);
  line-height: 0.9;
  font-variant-numeric: tabular-nums;
}
.ds-unit {
  font-family: var(--font-display);
  font-size: var(--text-xl);
  letter-spacing: 0.06em;
}
.ds-hero--word {
  font-family: var(--font-display);
  font-size: var(--text-3xl);
  line-height: 1.1;
  overflow-wrap: anywhere;
}

.ds-copy {
  margin: var(--spacing-3) 0 var(--spacing-6);
  font-size: var(--text-base);
  line-height: 1.5;
  color: var(--text-secondary);
}

.ds-first {
  margin: var(--spacing-4) 0 0;
  font-size: var(--text-sm);
  line-height: 1.5;
  color: var(--text-muted);
}
</style>
