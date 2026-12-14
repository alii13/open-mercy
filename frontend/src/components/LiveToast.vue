<template>
  <!-- One live region for the whole visit, so a toast that replaces another is still announced. -->
  <div role="status" aria-live="polite">
    <Transition name="live-toast">
      <div
        v-if="toast"
        :key="serial"
        class="lt"
        :class="[`lt--${toast.zone}`, { 'lt--glow': toast.glow, 'lt--paused': paused }]"
        @mouseenter="pause"
        @mouseleave="resume"
        @focusin="pause"
        @focusout="resume"
      >
        <button type="button" class="lt-body" @click="openTarget">
          <span v-if="toast.spot !== null" class="lt-spot" aria-hidden="true"><span class="lt-hash">#</span>{{ toast.spot }}</span>
          <span v-else-if="toast.faces?.length" class="lt-faces" :class="{ 'lt-faces--two': toast.faces.length > 1 }" aria-hidden="true">
            <Avatar v-for="f in toast.faces" :key="f.uid" :uid="f.uid" :name="f.name" :size="toast.faces.length > 1 ? 32 : 44" class="lt-face" />
          </span>
          <span class="lt-text">
            <span class="lt-title">{{ toast.title }}</span>
            <span v-if="toast.lead || toast.line" class="lt-line"><span v-if="toast.lead" class="lt-lead">{{ toast.lead }}</span> {{ toast.line }}</span>
          </span>
        </button>
        <button type="button" class="lt-close" aria-label="Dismiss notification" @click="dismiss">
          <X :size="16" :stroke-width="2" aria-hidden="true" />
        </button>
        <!-- Keyed by shownAt, so a merge refills the line. -->
        <div class="lt-timer" aria-hidden="true">
          <span :key="q.shownAt" :style="{ animationDuration: `${toast.ms}ms` }"></span>
        </div>
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { X } from 'lucide-vue-next'
import { useAuthStore } from '../stores/authStore'
import Avatar from './Avatar.vue'
import { onCupMoment, useCup } from '../composables/useCup'
import { useChatStore } from '../stores/chatStore'
import { navigate } from '../utils/routes'
import { advance, chatCatchUp, chatToast, cupYouIn, emptyQueue, enqueue, toastForMoment, type LiveToast } from '../utils/liveToast'

/** True while the friend toast holds the corner: the live one waits for it. */
const props = defineProps<{ held: boolean }>()

const authStore = useAuthStore()
const { cup } = useCup()
const chat = useChatStore()

const q = ref(emptyQueue())
/** Bumped when a different toast goes up, so a merge updates in place instead of replaying the entry. */
const serial = ref(0)
/** Pointer or focus is inside the toast: its clock stands still. */
const paused = ref(false)
const toast = computed(() => (props.held ? null : q.value.current))

const youInKey = (cupId: number) => `cupYouInToast:${cupId}`

function celebrated(cupId: number): boolean {
  try { return localStorage.getItem(youInKey(cupId)) === '1' } catch { return true }
}

function markCelebrated(cupId: number): void {
  try { localStorage.setItem(youInKey(cupId), '1') } catch { /* It may show once more. */ }
}

/** What the reader still needs to get in, 0 once they are in or the bar is rising. */
function gap(): number {
  const c = cup.value
  if (!c || c.bar_live) return 0
  return Math.max(0, c.start_bar - (c.my_points ?? 0))
}

function push(t: LiveToast): void {
  const before = q.value.current
  q.value = enqueue(q.value, t, Date.now())
  if (q.value.current !== before && !before) serial.value++
}

let timer: ReturnType<typeof setTimeout> | null = null
let remaining = 0
let startedAt = 0

function clearTimer(): void {
  if (timer) clearTimeout(timer)
  timer = null
}

function run(): void {
  clearTimer()
  if (paused.value) return
  startedAt = Date.now()
  timer = setTimeout(next, remaining)
}

function next(): void {
  clearTimer()
  paused.value = false
  const before = q.value.current
  q.value = advance(q.value, Date.now())
  if (q.value.current && q.value.current !== before) serial.value++
}

// A toast gets its full time when it goes up and again when it takes a merge.
// Immediate, so a toast pushed while this component sets up still gets a clock.
watch([toast, () => q.value.shownAt], ([t]) => {
  clearTimer()
  // Hidden under the pointer (a friend toast took the corner): no mouseleave
  // will come, so it must not come back paused.
  if (!t) { paused.value = false; return }
  remaining = t.ms
  run()
}, { immediate: true })

// Time spent behind the friend toast does not count: the merge window starts
// when the live toast is seen.
watch(() => props.held, (held, was) => {
  if (was && !held && q.value.current) q.value = { ...q.value, shownAt: Date.now() }
})

function pause(): void {
  if (paused.value) return
  paused.value = true
  if (timer) remaining = Math.max(0, remaining - (Date.now() - startedAt))
  clearTimer()
}

function resume(): void {
  if (!paused.value) return
  paused.value = false
  run()
}

let offMoment: (() => void) | null = null
let offChat: (() => void) | null = null
onMounted(() => {
  offChat = chat.onChatMessage((m) => push(chatToast({ uid: m.sender_id, name: m.username }, m.locked ? 'Encrypted message' : m.body, m.kind)))
  // Messages that came in during a game: one toast now that it is over.
  const missed = chat.takeMissed()
  if (missed.count) push(chatCatchUp(missed.count, missed.from))

  offMoment = onCupMoment((m) => {
    const c = cup.value
    const t = toastForMoment(m, authStore.user?.id ?? null, gap())
    if (!t || !c) return
    if (t.glow) {
      if (celebrated(c.id)) return
      markCelebrated(c.id)
    }
    push(t)
  })
})

// A player who got in during a game hears it the moment they are back: the
// live moment went out while this toast was not on screen.
watch(cup, (c) => {
  if (!c || c.my_points === null || Date.now() >= Date.parse(c.closes_at)) return
  if (c.my_points < (c.bar_live ? c.bar : c.start_bar) || celebrated(c.id)) return
  markCelebrated(c.id)
  push(cupYouIn(c.my_rank, c.bar_live))
}, { immediate: true })

function dismiss(): void {
  next()
}

function openTarget(): void {
  const target = q.value.current?.target ?? 'cup'
  next()
  if (target === 'cup') void navigate({ name: 'leaderboard', tab: 'cup' })
  else if (target === 'chats') chat.open()
  else chat.open(target.friend)
}

onUnmounted(() => {
  clearTimer()
  offMoment?.()
  offChat?.()
})
</script>

<style scoped>
/* Bottom-right on desktop, beside the lobby rather than over its buttons;
   under the header on a phone, so the bell and the menu stay in reach. On the
   toast layer, under modals. */
.lt {
  position: fixed;
  right: var(--spacing-6);
  bottom: calc(env(safe-area-inset-bottom, 0px) + var(--spacing-6));
  z-index: var(--z-toast);
  width: 26rem;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  background: var(--surface-metal);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: var(--radius-lg);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.8);
  overflow: hidden;
  font-family: var(--font-body);
  --lt-accent: var(--color-cup);
}

/* The reader's own news, and the only toast that glows. */
.lt--glow {
  border-color: color-mix(in srgb, var(--lt-accent) 55%, transparent);
  background:
    linear-gradient(90deg, color-mix(in srgb, var(--lt-accent) 10%, transparent), transparent 55%),
    var(--surface-metal);
  box-shadow:
    0 0 32px color-mix(in srgb, var(--lt-accent) 22%, transparent),
    0 24px 60px rgba(0, 0, 0, 0.8);
}

.lt-body {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  padding: var(--spacing-4) 0 var(--spacing-4) var(--spacing-4);
  background: none;
  border: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.lt-spot {
  flex: none;
  min-width: 4.5rem;
  display: flex;
  align-items: baseline;
  font-family: var(--font-display);
  font-size: var(--text-3xl);
  line-height: 1;
  color: var(--lt-accent);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* Friend chat is Open Mercy red. */
.lt--chat {
  --lt-accent: var(--color-alert);
}

.lt-faces {
  position: relative;
  flex: none;
  width: 44px;
  height: 44px;
}

.lt-faces--two .lt-face {
  position: absolute;
}

.lt-faces--two .lt-face:first-child {
  left: 0;
  top: 0;
}

.lt-faces--two .lt-face:last-child {
  right: 0;
  bottom: 0;
}

.lt-hash {
  font-size: var(--text-lg);
  color: var(--color-cup-dim);
}

.lt-text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.lt-title {
  font-size: var(--text-base);
  font-weight: 700;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lt-line {
  font-size: var(--text-sm);
  color: var(--text-secondary);
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow: hidden;
}

.lt-lead {
  font-weight: 600;
  color: var(--lt-accent);
}

.lt-close {
  align-self: flex-start;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  margin-top: var(--spacing-1);
  background: none;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
}

.lt-close:hover {
  color: var(--text-primary);
}

/* Inside the edge: the toast clips its overflow, which would cut an outer ring. */
.lt-body:focus-visible,
.lt-close:focus-visible {
  outline: 2px solid var(--focus-ring-color, var(--color-neon-blue));
  outline-offset: -2px;
}

.lt-timer {
  flex-basis: 100%;
  height: 2px;
  background: rgba(255, 255, 255, 0.06);
}

.lt-timer span {
  display: block;
  height: 100%;
  background: var(--lt-accent);
  transform-origin: left;
  animation: lt-drain linear forwards;
}

.lt--paused .lt-timer span {
  animation-play-state: paused;
}

@keyframes lt-drain {
  from { transform: scaleX(1); }
  to { transform: scaleX(0); }
}

.live-toast-enter-active {
  transition: opacity var(--duration-soft) var(--ease-snap), transform var(--duration-soft) var(--ease-snap);
}

.live-toast-leave-active {
  transition: opacity var(--duration-snap) var(--ease-soft), transform var(--duration-snap) var(--ease-soft);
}

.live-toast-enter-from,
.live-toast-leave-to {
  opacity: 0;
  transform: translateY(12px);
}

@media (max-width: 900px) {
  .lt {
    left: var(--spacing-3);
    right: var(--spacing-3);
    /* The lobby's top bar is 68px tall; the toast starts 8px under it. */
    top: calc(env(safe-area-inset-top, 0px) + 68px + var(--spacing-2));
    bottom: auto;
    width: auto;
  }

  .live-toast-enter-from,
  .live-toast-leave-to {
    transform: translateY(-12px);
  }
}

@media (prefers-reduced-motion: reduce) {
  .live-toast-enter-active,
  .live-toast-leave-active {
    transition: none;
  }

  .lt-timer span {
    animation: none;
  }
}
</style>
