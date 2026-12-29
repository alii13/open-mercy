<template>
  <div class="tc">
    <header class="tc-head">
      <div class="tc-titles">
        <h2 class="tc-title">TABLE CHAT</h2>
        <p class="tc-sub">{{ playersLine }} · gone when the game ends</p>
      </div>
      <button type="button" class="tc-close" :aria-label="closeLabel" :title="closeLabel" @click="emit('close')">
        <ChevronRight v-if="closeIcon === 'chevron'" :size="20" :stroke-width="2" aria-hidden="true" />
        <X v-else :size="20" :stroke-width="2" aria-hidden="true" />
      </button>
    </header>

    <div ref="logEl" class="tc-log" @scroll.passive="onScroll">
      <p v-if="!mpStore.chatLog.length" class="tc-empty">Say something. The whole table sees it.</p>
      <div
        v-for="(m, i) in mpStore.chatLog"
        :key="m.n"
        class="tc-row"
        :class="{ mine: m.userId === myId, flash: flashId === m.id }"
        :data-chat-id="m.id"
      >
        <button
          v-if="m.userId !== myId && startsRun(i)"
          type="button"
          class="tc-name"
          :aria-label="`Options for ${m.name}`"
          @click="openMenu(m, $event.currentTarget as HTMLElement)"
        >{{ m.name }}</button>
        <div class="tc-line">
          <div
            class="tc-bubble"
            :class="{ mine: m.userId === myId, held: menu?.entry.n === m.n }"
            @pointerdown="pressStart(m, $event)"
            @pointermove="pressMove"
            @pointerup="pressEnd"
            @pointercancel="pressEnd"
            @pointerleave="pressEnd"
            @contextmenu.prevent="openMenu(m, $event.currentTarget as HTMLElement)"
          >
            <button
              v-if="m.reply"
              type="button"
              class="tc-quote"
              :aria-label="`Go to ${m.reply.name}'s message`"
              @click="jumpTo(m.reply.id)"
            >
              <span class="tc-quote-name">{{ m.reply.userId === myId ? 'You' : m.reply.name }}</span>
              <span class="tc-quote-text">{{ m.reply.text }}</span>
            </button>
            <span class="tc-text">{{ m.text }}</span>
          </div>
          <button
            v-if="!readOnly"
            type="button"
            class="tc-reply-btn"
            :aria-label="`Reply to ${m.userId === myId ? 'your message' : m.name}`"
            title="Reply"
            @click="startReply(m)"
          >
            <Reply :size="16" :stroke-width="2" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>

    <template v-if="!readOnly">
      <div class="tc-phrases" role="group" aria-label="Quick phrases">
        <button
          v-for="p in QUICK_CHAT"
          :key="p.id"
          type="button"
          class="tc-phrase"
          :class="{ emoji: p.group === 'emoji' }"
          :disabled="coolingDown"
          @click="sendPhrase(p.id)"
        >{{ p.text }}</button>
      </div>

      <div v-if="replyTo" class="tc-replying">
        <span class="tc-replying-bar" aria-hidden="true"></span>
        <span class="tc-replying-words">
          <span class="tc-replying-name">Replying to {{ replyTo.userId === myId ? 'yourself' : replyTo.name }}</span>
          <span class="tc-replying-text">{{ replyTo.text }}</span>
        </span>
        <button type="button" class="tc-replying-x" aria-label="Cancel reply" title="Cancel reply" @click="replyTo = null">
          <X :size="16" :stroke-width="2" aria-hidden="true" />
        </button>
      </div>

      <form class="tc-compose" @submit.prevent="sendText">
        <div class="tc-box-wrap">
          <input
            ref="boxEl"
            v-model="draft"
            class="tc-box"
            type="text"
            :placeholder="placeholder"
            aria-label="Message the table"
            enterkeyhint="send"
            autocomplete="off"
            @input="clampDraft"
            @keydown.esc.prevent="onEscape"
          />
          <span v-if="count >= COUNT_FROM" class="tc-count">{{ count }}/{{ TABLE_CHAT_MAX }}</span>
        </div>
        <button type="submit" class="tc-send" :class="{ ready: canSend }" :disabled="!canSend" aria-label="Send" title="Send">
          <ArrowUp :size="20" :stroke-width="2" aria-hidden="true" />
        </button>
      </form>
    </template>
    <p v-else class="tc-readonly">Only the players at this table can chat.</p>

    <Teleport to="body">
      <div v-if="menu" class="tc-menu-layer" data-back @click="menu = null" @contextmenu.prevent="menu = null" @keydown.esc.stop="menu = null">
        <div
          ref="menuEl"
          class="tc-menu"
          role="menu"
          :aria-label="`Options for ${menu.entry.name}`"
          :style="{ left: `${menu.x}px`, top: `${menu.y}px` }"
          @click.stop
        >
          <button v-if="!readOnly" type="button" role="menuitem" class="tc-menu-item" @click="startReply(menu.entry)">
            <Reply :size="16" :stroke-width="2" aria-hidden="true" />
            Reply
          </button>
          <button
            v-if="menu.entry.userId !== myId"
            type="button"
            role="menuitem"
            class="tc-menu-item danger"
            @click="toggleMute(menu.entry)"
          >
            <VolumeX :size="16" :stroke-width="2" aria-hidden="true" />
            {{ mpStore.mutedChatIds.has(menu.entry.userId) ? `Unmute ${menu.entry.name}` : `Mute ${menu.entry.name} in this game` }}
          </button>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { ArrowUp, ChevronRight, Reply, VolumeX, X } from 'lucide-vue-next'
import { QUICK_CHAT } from '@quickChat'
import { TABLE_CHAT_MAX } from '@tableChat'
import { useMultiplayerStore, type ChatEntry } from '../stores/multiplayerStore'
import { useAuthStore } from '../stores/authStore'
import { useTableChat } from '../composables/useTableChat'
import { chatCooldown } from '../utils/chatCooldown'

const props = withDefaults(defineProps<{
  readOnly?: boolean
  closeIcon?: 'x' | 'chevron'
  placeholder?: string
}>(), { readOnly: false, closeIcon: 'x', placeholder: 'Message the table' })

const emit = defineEmits<{ close: []; escape: [] }>()

const mpStore = useMultiplayerStore()
const authStore = useAuthStore()
const myId = computed(() => authStore.user?.id ?? null)
const { draft, replyTo } = useTableChat()
const { coolingDown, take } = chatCooldown()

const COUNT_FROM = 100
const closeLabel = computed(() => (props.closeIcon === 'chevron' ? 'Hide chat' : 'Close chat'))
const playersLine = computed(() => {
  const n = mpStore.presence.length
  return n === 1 ? '1 player' : `${n} players`
})

// --- The log ---

const logEl = ref<HTMLElement | null>(null)
let pinned = true

function onScroll() {
  const el = logEl.value
  if (el) pinned = el.scrollHeight - el.scrollTop - el.clientHeight < 40
}

function toBottom() {
  void nextTick(() => logEl.value?.scrollTo({ top: logEl.value.scrollHeight }))
}

// New messages keep the newest in view unless the reader scrolled up to read.
// By arrival number: the log stops growing at 50, its length stops changing.
watch(() => mpStore.lastChat?.n, () => { if (pinned) toBottom() })
toBottom()

/** A sender's name shows once over each run of their messages. */
function startsRun(i: number): boolean {
  return i === 0 || mpStore.chatLog[i - 1]!.userId !== mpStore.chatLog[i]!.userId
}

const flashId = ref<string | null>(null)
let flashTimer: ReturnType<typeof setTimeout> | null = null

function jumpTo(id: string) {
  const row = logEl.value?.querySelector<HTMLElement>(`[data-chat-id="${CSS.escape(id)}"]`)
  if (!row) return
  row.scrollIntoView({ block: 'center', behavior: 'smooth' })
  flashId.value = id
  if (flashTimer) clearTimeout(flashTimer)
  flashTimer = setTimeout(() => { flashId.value = null }, 900)
}

// --- Hold a message for its menu ---

const HOLD_MS = 450
const menu = ref<{ entry: ChatEntry; x: number; y: number } | null>(null)
const menuEl = ref<HTMLElement | null>(null)
let holdTimer: ReturnType<typeof setTimeout> | null = null
let holdFrom: { x: number; y: number } | null = null

/** Where focus was before the menu opened, so closing it puts focus back. */
let menuFrom: HTMLElement | null = null

watch(menu, (m, was) => {
  if (!m && was) {
    menuFrom?.focus()
    menuFrom = null
  }
})

function openMenu(entry: ChatEntry, el: HTMLElement) {
  if (props.readOnly && entry.userId === myId.value) return
  menuFrom ??= document.activeElement as HTMLElement | null
  const r = el.getBoundingClientRect()
  const width = 260
  const x = Math.min(Math.max(8, r.left), window.innerWidth - width - 8)
  // Above the message when there is room, else below it.
  const y = r.top > 140 ? r.top - 112 : r.bottom + 8
  menu.value = { entry, x, y }
  void nextTick(() => menuEl.value?.querySelector<HTMLElement>('[role="menuitem"]')?.focus())
}

function pressStart(entry: ChatEntry, e: PointerEvent) {
  if (e.pointerType === 'mouse') return
  holdFrom = { x: e.clientX, y: e.clientY }
  const el = e.currentTarget as HTMLElement
  holdTimer = setTimeout(() => {
    holdTimer = null
    navigator.vibrate?.(10)
    openMenu(entry, el)
  }, HOLD_MS)
}

function pressMove(e: PointerEvent) {
  if (holdTimer && holdFrom && Math.hypot(e.clientX - holdFrom.x, e.clientY - holdFrom.y) > 10) pressEnd()
}

function pressEnd() {
  if (holdTimer) clearTimeout(holdTimer)
  holdTimer = null
  holdFrom = null
}

function toggleMute(entry: ChatEntry) {
  mpStore.toggleChatMute(entry.userId)
  menu.value = null
}

// --- Writing ---

const boxEl = ref<HTMLInputElement | null>(null)
const count = computed(() => Array.from(draft.value).length)
const canSend = computed(() => !!draft.value.trim() && !coolingDown.value)

function clampDraft() {
  const chars = Array.from(draft.value)
  if (chars.length > TABLE_CHAT_MAX) draft.value = chars.slice(0, TABLE_CHAT_MAX).join('')
}

function startReply(entry: ChatEntry) {
  menu.value = null
  replyTo.value = entry
  focusBox()
}

function sendPhrase(phraseId: string) {
  if (!take()) return
  mpStore.sendChat(phraseId, replyTo.value?.id)
  replyTo.value = null
  pinned = true
}

function sendText() {
  if (!canSend.value || !take()) return
  if (!mpStore.sendChatText(draft.value, replyTo.value?.id)) return
  draft.value = ''
  replyTo.value = null
  pinned = true
}

function onEscape(e: KeyboardEvent) {
  if (replyTo.value) {
    // Cancelling the reply is all Esc does here: the sheet must not hear it and close.
    e.stopPropagation()
    replyTo.value = null
    return
  }
  boxEl.value?.blur()
  emit('escape')
}

function focusBox() {
  void nextTick(() => boxEl.value?.focus())
}

defineExpose({ focusBox })

onUnmounted(() => {
  pressEnd()
  if (flashTimer) clearTimeout(flashTimer)
})
</script>

<style scoped>
.tc {
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
  font-family: var(--font-body);
}

.tc-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-3);
  padding: var(--spacing-3) var(--spacing-4) var(--spacing-2);
}

.tc-titles {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.tc-title {
  margin: 0;
  font-family: var(--font-display);
  font-size: var(--text-base);
  font-weight: 400;
  letter-spacing: 0.06em;
  color: var(--text-primary);
}

.tc-sub {
  margin: 0;
  font-size: var(--text-xs);
  color: var(--text-muted);
}

.tc-close {
  flex: none;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: var(--radius-pill);
  background: none;
  color: var(--text-secondary);
  cursor: pointer;
}

.tc-close:hover {
  color: var(--text-primary);
  border-color: rgba(255, 255, 255, 0.24);
}

.tc-log {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-1);
  padding: var(--spacing-2) var(--spacing-4) var(--spacing-3);
}

/* Short logs sit at the bottom, by the text box. */
.tc-log > :first-child {
  margin-top: auto;
}

.tc-empty {
  margin: auto 0 var(--spacing-2);
  font-size: var(--text-sm);
  text-align: center;
  color: var(--text-muted);
}

.tc-row {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  border-radius: var(--radius-md);
  transition: background-color 0.3s ease;
}

.tc-row.mine {
  align-items: flex-end;
}

.tc-row.flash {
  background-color: color-mix(in srgb, var(--color-neon-blue) 14%, transparent);
}

.tc-name {
  margin-top: var(--spacing-2);
  padding: 0 2px;
  border: none;
  background: none;
  font-family: var(--font-body);
  font-size: var(--text-xs);
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--color-neon-blue);
  cursor: pointer;
}

.tc-line {
  display: flex;
  align-items: center;
  gap: var(--spacing-1);
  max-width: 88%;
}

.tc-row.mine .tc-line {
  flex-direction: row-reverse;
}

.tc-bubble {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-1);
  min-width: 0;
  padding: 8px 12px;
  border-radius: 16px 16px 16px 6px;
  background: var(--surface-metal);
  color: var(--text-primary);
  font-size: var(--text-sm);
  line-height: 1.4;
  overflow-wrap: anywhere;
  /* A long press opens the menu, not the phone's text selection. */
  -webkit-touch-callout: none;
  user-select: none;
  transition: transform 0.15s ease, box-shadow 0.15s ease;
}

.tc-bubble.mine {
  border-radius: 16px 16px 6px 16px;
  background: color-mix(in srgb, var(--color-alert) 80%, black);
  color: #fff;
}

.tc-bubble.held {
  transform: scale(1.03);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-neon-blue) 70%, transparent);
}

.tc-quote {
  display: flex;
  flex-direction: column;
  gap: 1px;
  margin: -2px -6px 0;
  padding: 6px 10px;
  border: none;
  border-left: 3px solid var(--color-neon-blue);
  border-radius: var(--radius-sm);
  background: rgba(0, 0, 0, 0.25);
  color: inherit;
  font-family: var(--font-body);
  text-align: left;
  cursor: pointer;
}

.tc-quote-name {
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-neon-blue);
}

.tc-bubble.mine .tc-quote-name {
  color: #fff;
}

.tc-quote-text {
  font-size: var(--text-xs);
  line-height: 1.35;
  opacity: 0.8;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

/* The reply arrow shows on hover with a mouse, and on keyboard focus. */
.tc-reply-btn {
  flex: none;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border: 1px solid color-mix(in srgb, var(--color-neon-blue) 50%, transparent);
  border-radius: var(--radius-pill);
  background: var(--surface-metal-dark);
  color: var(--color-neon-blue);
  cursor: pointer;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.12s ease;
}

.tc-reply-btn:focus-visible {
  opacity: 1;
  pointer-events: auto;
}

@media (hover: hover) and (pointer: fine) {
  .tc-line:hover .tc-reply-btn {
    opacity: 1;
    pointer-events: auto;
  }
}

.tc-phrases {
  display: flex;
  gap: var(--spacing-2);
  padding: 0 var(--spacing-4) var(--spacing-2);
  overflow-x: auto;
  scrollbar-width: none;
}

.tc-phrases::-webkit-scrollbar {
  display: none;
}

.tc-phrase {
  flex: none;
  padding: 6px 12px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: var(--radius-pill);
  background: rgba(255, 255, 255, 0.04);
  color: var(--text-primary);
  font-family: var(--font-body);
  font-size: var(--text-sm);
  cursor: pointer;
}

.tc-phrase.emoji {
  padding: 4px 10px;
  font-size: var(--text-base);
}

.tc-phrase:hover:not(:disabled) {
  border-color: var(--color-neon-blue);
}

.tc-phrase:disabled {
  opacity: 0.4;
  cursor: default;
}

.tc-replying {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  padding: var(--spacing-2) var(--spacing-3) var(--spacing-2) var(--spacing-4);
  border-top: 1px solid rgba(255, 255, 255, 0.06);
  background: var(--surface-metal-dark);
}

.tc-replying-bar {
  align-self: stretch;
  width: 3px;
  border-radius: 2px;
  background: var(--color-neon-blue);
}

.tc-replying-words {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.tc-replying-name {
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-neon-blue);
}

.tc-replying-text {
  font-size: var(--text-sm);
  color: var(--text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tc-replying-x {
  flex: none;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border: none;
  background: none;
  color: var(--text-muted);
  cursor: pointer;
}

.tc-compose {
  display: flex;
  align-items: flex-end;
  gap: var(--spacing-2);
  padding: var(--spacing-2) var(--spacing-3) calc(var(--spacing-3) + env(safe-area-inset-bottom, 0px));
  border-top: 1px solid rgba(255, 255, 255, 0.06);
}

.tc-box-wrap {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  border-radius: 22px;
  background: var(--surface-metal);
  border: 1px solid rgba(255, 255, 255, 0.08);
}

.tc-box-wrap:focus-within {
  border-color: rgba(255, 255, 255, 0.2);
}

.tc-box {
  min-height: 44px;
  padding: 11px var(--spacing-4);
  background: none;
  border: none;
  outline: none;
  font-family: var(--font-body);
  /* 16px keeps iOS from zooming into the box. */
  font-size: var(--text-base);
  color: var(--text-primary);
}

.tc-box::placeholder {
  color: var(--text-muted);
}

.tc-count {
  align-self: flex-end;
  padding: 0 var(--spacing-4) var(--spacing-2);
  font-size: var(--text-xs);
  color: var(--color-hazard);
  font-variant-numeric: tabular-nums;
}

.tc-send {
  flex: none;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border: none;
  border-radius: var(--radius-pill);
  background: var(--surface-metal);
  color: var(--text-muted);
  cursor: pointer;
}

.tc-send.ready {
  background: color-mix(in srgb, var(--color-alert) 80%, black);
  color: #fff;
}

.tc-send:disabled {
  cursor: default;
}

.tc-readonly {
  margin: 0;
  padding: var(--spacing-3) var(--spacing-4) calc(var(--spacing-4) + env(safe-area-inset-bottom, 0px));
  border-top: 1px solid rgba(255, 255, 255, 0.06);
  font-size: var(--text-sm);
  text-align: center;
  color: var(--text-muted);
}

.tc-menu-layer {
  position: fixed;
  inset: 0;
  z-index: 2600;
}

.tc-menu {
  position: fixed;
  width: 260px;
  display: flex;
  flex-direction: column;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: var(--radius-lg);
  background: var(--surface-metal);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
  overflow: hidden;
}

.tc-menu-item {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  min-height: 48px;
  padding: 0 var(--spacing-4);
  border: none;
  background: none;
  color: var(--text-primary);
  font-family: var(--font-body);
  font-size: var(--text-sm);
  text-align: left;
  cursor: pointer;
}

.tc-menu-item + .tc-menu-item {
  border-top: 1px solid rgba(255, 255, 255, 0.06);
}

.tc-menu-item:hover,
.tc-menu-item:focus-visible {
  background: rgba(255, 255, 255, 0.05);
}

.tc-menu-item.danger {
  color: var(--color-alert);
}
</style>
