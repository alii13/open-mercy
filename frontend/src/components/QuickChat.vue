<template>
  <!-- The waiting room and the 3D lounge keep the button bottom left: no hand
       of cards there, and the lounge lays its controls out around it. In a
       game it sits in the top row on narrow screens (TableChatButton) and
       floats mid-right on wide ones, where the panel opens beside it. -->
  <button
    v-if="!inGame"
    ref="triggerEl"
    class="qc-trigger"
    :aria-label="unread ? 'Table chat, new messages' : 'Table chat'"
    aria-haspopup="dialog"
    :aria-expanded="open"
    @click="open = !open"
  >
    <MessageCircle :size="20" :stroke-width="2" aria-hidden="true" />
    <span v-if="unread" class="qc-dot" aria-hidden="true"></span>
  </button>
  <button
    v-else-if="mode === 'panel' && !open"
    ref="triggerEl"
    class="qc-float"
    :aria-label="unread ? 'Open table chat, new messages' : 'Open table chat'"
    title="Table chat (Enter)"
    @click="setPanel(true)"
  >
    <MessageCircle :size="20" :stroke-width="2" aria-hidden="true" />
    <span v-if="unread" class="qc-dot" aria-hidden="true"></span>
    <span v-else-if="draft.trim()" class="qc-dot qc-dot--draft" aria-hidden="true"></span>
  </button>

  <!-- Bubbles: under the sender's seat when it is on screen, else stacked by
       the chat button. -->
  <Teleport to="body">
    <TransitionGroup name="qc-bubble" tag="div" class="qc-bubble-layer" aria-hidden="true">
      <div
        v-for="b in bubbles"
        :key="b.n"
        class="qc-bubble"
        :class="{ mine: b.mine, anchored: b.anchored, high: !b.anchored && inGame }"
        :style="b.anchored
          ? { left: `${b.x}px`, top: `${b.y}px` }
          : inGame ? { top: `calc(env(safe-area-inset-top, 0px) + ${72 + b.slot * 58}px)` } : { bottom: `${152 + b.slot * 58}px` }"
      >
        <span v-if="!b.mine && !b.anchored" class="qc-bubble-name">{{ b.name }}</span>
        <span v-if="b.replyTo" class="qc-bubble-reply">
          <Reply :size="14" :stroke-width="2" aria-hidden="true" />{{ b.replyTo }}
        </span>
        <span class="qc-bubble-text">{{ b.text }}</span>
      </div>
    </TransitionGroup>
  </Teleport>

  <!-- Narrow screens and the waiting room: a sheet over the dimmed table. -->
  <Teleport to="body">
    <Transition name="qc-sheet">
      <div v-if="open && mode === 'sheet'" class="qc-backdrop" @click.self="open = false">
        <div ref="sheetEl" class="qc-sheet" role="dialog" aria-modal="true" aria-label="Table chat" tabindex="-1" @keydown.esc="open = false">
          <TableChatBody ref="bodyEl" :read-only="readOnly" @close="open = false" @escape="open = false" />
        </div>
      </div>
    </Transition>
  </Teleport>

  <!-- Wide screens in a game: a panel beside the table, never over a card. -->
  <Transition name="qc-panel">
    <aside v-if="open && mode === 'panel'" class="qc-panel" aria-label="Table chat">
      <TableChatBody
        ref="bodyEl"
        :read-only="readOnly"
        close-icon="chevron"
        :placeholder="boxFocused ? 'Message the table' : 'Press Enter to chat'"
        @close="setPanel(false)"
        @focusin="boxFocused = true"
        @focusout="boxFocused = false"
      />
    </aside>
  </Transition>
</template>

<script setup lang="ts">
import { seatEl } from '../utils/seatEl'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { MessageCircle, Reply } from 'lucide-vue-next'
import TableChatBody from './TableChatBody.vue'
import { useMultiplayerStore } from '../stores/multiplayerStore'
import { useAuthStore } from '../stores/authStore'
import { useInertApp } from '../composables/useInertApp'
import { panelWanted, rememberPanel, resetTableChat, useTableChat } from '../composables/useTableChat'

const props = withDefaults(defineProps<{
  /** On the game table, not the waiting room or the lounge. */
  inGame?: boolean
  /** Watching a cup table: read the chat, cannot send. */
  readOnly?: boolean
}>(), { inGame: false, readOnly: false })

const mpStore = useMultiplayerStore()
const authStore = useAuthStore()
const myId = computed(() => authStore.user?.id ?? null)
const { open, unread, draft, wide } = useTableChat()

const mode = computed<'panel' | 'sheet'>(() => (props.inGame && wide.value ? 'panel' : 'sheet'))

// --- Opening and closing ---

useInertApp(() => open.value && mode.value === 'sheet')
const sheetEl = ref<HTMLElement | null>(null)
const triggerEl = ref<HTMLElement | null>(null)
const bodyEl = ref<InstanceType<typeof TableChatBody> | null>(null)
const boxFocused = ref(false)

function setPanel(isOpen: boolean) {
  open.value = isOpen
  rememberPanel(isOpen)
}

/** Closed because the player's turn came, not by the player: focus stays put. */
let closedForTurn = false

watch(open, (o) => {
  if (o) {
    unread.value = false
    if (mode.value === 'sheet') void nextTick(() => sheetEl.value?.focus())
    return
  }
  if (closedForTurn) {
    closedForTurn = false
    return
  }
  // A dialog promised to hand focus back where it came from: our own button,
  // or the chat button in the game's top row.
  if (mode.value === 'sheet') (triggerEl.value ?? document.querySelector<HTMLElement>('.tcb'))?.focus()
})

// The panel follows the player's last choice; a narrow screen starts closed.
watch(mode, (m) => { open.value = m === 'panel' ? panelWanted() : false })

// A new room starts with an empty box.
watch(() => mpStore.roomCode, (code, was) => { if (was && code !== was) resetTableChat() })

// The sheet never sits over the hand on the player's turn; the draft stays.
watch(() => mpStore.isMyTurn, (mine) => {
  if (mine && props.inGame && mode.value === 'sheet' && open.value) {
    closedForTurn = true
    open.value = false
  }
})

/** Enter opens the panel and puts the cursor in the box, unless something else has focus. */
function onKeydown(e: KeyboardEvent) {
  if (e.key !== 'Enter' || e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
  if (mode.value !== 'panel' || props.readOnly) return
  const el = document.activeElement
  if (el && el !== document.body && el.closest('input, textarea, select, button, a, [tabindex], [contenteditable]')) return
  if (document.querySelector('[aria-modal="true"]')) return
  e.preventDefault()
  setPanel(true)
  void nextTick(() => bodyEl.value?.focusBox())
}

onMounted(() => {
  // The state is shared across mounts: the waiting room's open sheet must not
  // carry over onto the table.
  open.value = mode.value === 'panel' ? panelWanted() : false
  document.addEventListener('keydown', onKeydown)
})

// --- Bubbles ---

interface Bubble {
  n: number
  name: string
  text: string
  replyTo: string | null
  mine: boolean
  anchored: boolean
  x: number
  y: number
  /** Stack position for unanchored bubbles, so they never overlap. */
  slot: number
}

const bubbles = ref<Bubble[]>([])
const timers: ReturnType<typeof setTimeout>[] = []

watch(() => mpStore.lastChat, (m) => {
  if (!m) return
  const mine = m.userId === myId.value
  if (!open.value && !mine) unread.value = true
  // The open panel already shows your own message; a bubble would repeat it.
  if (mine && open.value && mode.value === 'panel') return
  // A player with no seat on screen gets an unanchored bubble, not one over +N.
  const seat = seatEl(m.userId, false)
  const rect = seat?.getBoundingClientRect()
  const anchored = !!rect && rect.width > 0
  const kept = bubbles.value.slice(-3)
  // Lowest unused slot: bubbles expire out of the middle on their own
  // timers, so counting survivors would stack two bubbles on one spot.
  const used = new Set(kept.filter(b => !b.anchored).map(b => b.slot))
  let slot = 0
  while (used.has(slot)) slot++
  bubbles.value = [...kept, {
    n: m.n,
    name: m.name,
    text: m.text,
    replyTo: m.reply ? (m.reply.userId === myId.value ? 'You' : m.reply.name) : null,
    mine,
    anchored,
    // Centred under the seat, but never past the screen edge: half the
    // bubble's widest (220px) plus a margin.
    x: anchored ? Math.min(Math.max(rect.left + rect.width / 2, 118), window.innerWidth - 118) : 0,
    y: anchored ? rect.bottom + 6 : 0,
    slot: anchored ? 0 : slot,
  }]
  // Typed words take longer to read than a phrase.
  const handle = setTimeout(() => {
    bubbles.value = bubbles.value.filter(b => b.n !== m.n)
    timers.splice(timers.indexOf(handle), 1)
  }, m.phrase ? 2600 : 5000)
  timers.push(handle)
})

onUnmounted(() => {
  timers.forEach(clearTimeout)
  document.removeEventListener('keydown', onKeydown)
})
</script>

<style scoped>
.qc-trigger {
  position: fixed;
  left: var(--spacing-3);
  bottom: 96px;
  z-index: 2150;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(10, 10, 11, 0.85);
  color: var(--text-secondary);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  backdrop-filter: blur(4px);
}

.qc-trigger:hover,
.qc-float:hover {
  color: var(--text-primary);
  border-color: rgba(255, 255, 255, 0.3);
}

.qc-float {
  position: fixed;
  right: var(--spacing-4);
  top: 50%;
  /* Above the hand, under toasts and every game pop-up. */
  z-index: 400;
  width: 48px;
  height: 48px;
  margin-top: -24px;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: var(--surface-metal-dark);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.5);
  color: var(--text-secondary);
  display: grid;
  place-items: center;
  cursor: pointer;
}

.qc-dot {
  position: absolute;
  top: 0;
  right: 0;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 2px solid var(--bg-concrete);
  background: var(--color-alert);
}

.qc-dot--draft {
  background: var(--color-neon-blue);
}

/* --- Bubbles --- */

.qc-bubble-layer {
  position: fixed;
  inset: 0;
  z-index: 2350;
  pointer-events: none;
}

.qc-bubble {
  position: fixed;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: var(--spacing-1) var(--spacing-3);
  /* The table is near-black: the bubble needs its own light to read. */
  background: rgba(44, 44, 50, 0.97);
  border: 1px solid rgba(255, 255, 255, 0.38);
  border-radius: 14px;
  max-width: 220px;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.75);
}

/* Anchored: centered under the seat. */
.qc-bubble.anchored { transform: translateX(-50%); }

/* Unanchored: by the chat button, bottom left in the waiting room and top right in a game. */
.qc-bubble:not(.anchored) { left: var(--spacing-3); }
.qc-bubble.high { left: auto; right: var(--spacing-3); }

.qc-bubble.mine { border-color: rgba(0, 243, 255, 0.55); }

.qc-bubble-name {
  font-family: var(--font-mono);
  font-size: 0.55rem;
  letter-spacing: 0.12em;
  color: var(--text-secondary);
  text-transform: uppercase;
  max-width: 200px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.qc-bubble-reply {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 200px;
  font-size: var(--text-xs);
  color: var(--color-neon-blue);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.qc-bubble-text {
  font-size: var(--text-sm);
  font-weight: 600;
  line-height: 1.3;
  color: #ffffff;
  text-align: center;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.qc-bubble-enter-active { transition: opacity 0.18s ease, scale 0.18s ease; }
.qc-bubble-leave-active { transition: opacity 0.35s ease; }
.qc-bubble-enter-from { opacity: 0; scale: 0.7; }
.qc-bubble-leave-to { opacity: 0; }

/* --- Sheet --- */

.qc-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2500;
  background: rgba(0, 0, 0, 0.5);
  display: flex;
  align-items: flex-end;
  justify-content: center;
}

.qc-sheet {
  width: 100%;
  max-width: 480px;
  height: min(520px, 75dvh);
  display: flex;
  flex-direction: column;
  background: var(--surface-metal-dark);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-bottom: none;
  border-radius: 20px 20px 0 0;
  outline: none;
}

.qc-sheet-enter-active,
.qc-sheet-leave-active { transition: opacity 0.2s ease; }
.qc-sheet-enter-active .qc-sheet,
.qc-sheet-leave-active .qc-sheet { transition: transform 0.25s ease; }
.qc-sheet-enter-from,
.qc-sheet-leave-to { opacity: 0; }
.qc-sheet-enter-from .qc-sheet,
.qc-sheet-leave-to .qc-sheet { transform: translateY(40px); }

/* --- Panel --- */

.qc-panel {
  position: fixed;
  right: var(--spacing-4);
  /* Under the top bar, and clear of the hand however wide it fans. */
  top: 84px;
  bottom: calc(var(--hand-band-h, 210px) + var(--spacing-4));
  max-height: 640px;
  margin: auto 0;
  /* Above the hand, under toasts and every game pop-up. */
  z-index: 400;
  width: 340px;
  display: flex;
  flex-direction: column;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: var(--radius-lg);
  background: color-mix(in srgb, var(--surface-metal-dark) 94%, transparent);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
}

.qc-panel-enter-active,
.qc-panel-leave-active { transition: opacity 0.2s ease, translate 0.2s ease; }
.qc-panel-enter-from,
.qc-panel-leave-to { opacity: 0; translate: 16px 0; }
</style>
