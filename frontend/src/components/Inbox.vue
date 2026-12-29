<template>
  <div v-if="available" class="ib" ref="rootEl">
    <button
      ref="triggerEl"
      class="ib-trigger"
      type="button"
      :aria-label="unread ? `Inbox, ${unread} unread` : 'Inbox'"
      :aria-expanded="open"
      @click="toggle"
    >
      <Bell :size="20" :stroke-width="2" aria-hidden="true" />
      <span v-if="unread" class="ib-count" aria-hidden="true">{{ unread > 9 ? '9+' : unread }}</span>
    </button>

    <!-- Same reason as WhatsNew: a bar with backdrop-filter traps fixed
         children, so only the phone sheet leaves for <body>. -->
    <Teleport to="body" :disabled="!sheetMode">
      <div v-if="open" class="ib-scrim" @click="close"></div>

      <div v-if="open" ref="panelEl" class="ib-panel" data-back role="dialog" aria-label="Inbox" :aria-modal="sheetMode ? 'true' : undefined">
        <span class="ib-grabber" aria-hidden="true"></span>
        <header class="ib-head">
          <button v-if="selected" ref="backEl" class="ib-back" type="button" aria-label="Back to inbox" @click="backToList">
            <ChevronLeft :size="20" :stroke-width="2" aria-hidden="true" />
            <span>INBOX</span>
          </button>
          <h2 v-else class="ib-title">
            INBOX
            <span v-if="unread" class="ib-new">{{ unread }} NEW</span>
          </h2>
          <button ref="closeEl" class="ib-close" type="button" aria-label="Close inbox" @click="close">
            <X :size="20" :stroke-width="2" aria-hidden="true" />
          </button>
        </header>

        <article v-if="selected" class="ib-detail">
          <div class="ib-meta">
            <span class="ib-icon" :class="`ib-icon--${selected.icon}`">
              <component :is="ICONS[selected.icon]" :size="20" :stroke-width="2" aria-hidden="true" />
            </span>
            <span>From Open Mercy · {{ relativeTime(selected.sentAt) }}</span>
          </div>
          <h3 class="ib-detail-title">{{ selected.title }}</h3>
          <p class="ib-detail-body">{{ selected.body }}</p>
          <button v-if="selected.button" class="ib-action" type="button" @click="follow(selected)">
            {{ selected.button.label }}
          </button>
        </article>

        <ol v-else-if="entries.length" class="ib-list">
          <li v-for="e in entries" :key="e.id">
            <button class="ib-row" :class="{ unread: !e.read }" type="button" @click="openEntry(e)">
              <span v-if="'items' in e" class="ib-face">
                <Avatar v-profile-card="{ code: e.items[0]!.actor_code, id: e.items[0]!.actor_id, name: e.items[0]!.actor_name }" :uid="e.items[0]!.actor_id" :name="e.items[0]!.actor_name" :size="40" />
                <component :is="KINDS[e.kind]!.icon" :size="14" :stroke-width="2" class="ib-face-mark" aria-hidden="true" />
              </span>
              <span v-else class="ib-icon" :class="`ib-icon--${e.icon}`">
                <component :is="ICONS[e.icon]" :size="20" :stroke-width="2" aria-hidden="true" />
              </span>
              <span class="ib-text">
                <span class="ib-row-top">
                  <span class="ib-row-title">{{ 'items' in e ? notificationTitle(e.kind, e.items.map(n => n.actor_name)) : e.title }}</span>
                  <span class="ib-when">{{ relativeTime(e.sentAt) }}</span>
                </span>
                <span class="ib-preview">{{ 'items' in e ? KINDS[e.kind]!.line(e.items, ctx) : e.body }}</span>
              </span>
              <span class="ib-dot" aria-hidden="true"></span>
              <span v-if="!e.read" class="sr-only">Unread</span>
            </button>
          </li>
        </ol>

        <div v-else class="ib-empty">
          <Bell :size="40" :stroke-width="2" aria-hidden="true" />
          <p class="ib-empty-title">No messages right now</p>
          <p class="ib-empty-body">New followers, cup invites and news land here.</p>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch, onMounted, onUnmounted } from 'vue'
import { Bell, ChevronLeft, Mail, Megaphone, Trophy, X } from 'lucide-vue-next'
import { loadInbox, markInboxRead, useInbox } from '../composables/useInbox'
import { useAuthStore } from '../stores/authStore'
import { useNotificationStore, type Notification } from '../stores/notificationStore'
import { useSocialStore } from '../stores/socialStore'
import { useChatStore } from '../stores/chatStore'
import { useNow } from '../composables/useClock'
import { KINDS, notificationEntries, notificationTitle, type KindContext, type NotificationEntry } from '../utils/notifications'
import Avatar from './Avatar.vue'
import { vProfileCard } from '../composables/useProfileCard'
import { relativeTime } from '../utils/relativeTime'
import { navigate, router } from '../utils/routes'
import { track } from '../utils/analytics'
import type { InboxIcon, InboxMessage } from '../utils/inbox'

const ICONS: Record<InboxIcon, typeof Mail> = { cup: Trophy, news: Megaphone, mail: Mail }

const authStore = useAuthStore()
const { messages, available } = useInbox()

// What players did sits among the messages from Open Mercy. It is live, so the
// bell lights the moment it happens. utils/notifications.ts has the kinds.
const notifications = useNotificationStore()
const social = useSocialStore()
const chat = useChatStore()
const now = useNow()
const ctx = computed<KindContext>(() => ({
    now: now.value,
    myCode: authStore.profile?.share_code ?? null,
    iFollow: id => social.relation(id).iFollow,
}))
/** Unread when this panel showed them: opening the inbox reads them all, as on
 *  X, but they stay lit until it closes so the player can tell which. */
const lit = ref<Set<string>>(new Set())
const isUnread = (n: Notification) => !n.is_read || lit.value.has(n.id)
const entries = computed<(InboxMessage | NotificationEntry)[]>(() =>
    [...messages.value, ...notificationEntries(notifications.items, isUnread)].sort((a, b) => Date.parse(b.sentAt) - Date.parse(a.sentAt)))
const unread = computed(() => entries.value.filter(e => !e.read).length)

// Must match the max-width in the media query below, as in WhatsNew.
const SHEET_BREAKPOINT = '(max-width: 640px)'

const emit = defineEmits<{ openChange: [open: boolean] }>()

const open = ref(false)
watch(() => open.value && notifications.unread.length > 0, (showing) => {
    if (!showing) return
    lit.value = new Set([...lit.value, ...notifications.unread.map(n => n.id)])
    void notifications.markRead()
})
const selected = ref<InboxMessage | null>(null)
const rootEl = ref<HTMLElement | null>(null)
const panelEl = ref<HTMLElement | null>(null)
const triggerEl = ref<HTMLButtonElement | null>(null)
const closeEl = ref<HTMLButtonElement | null>(null)
const backEl = ref<HTMLButtonElement | null>(null)
const sheetMode = ref(
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia(SHEET_BREAKPOINT).matches
        : false,
)
let sheetMql: MediaQueryList | null = null

function refresh() {
    const id = authStore.user?.id
    if (id) void loadInbox(id)
}

function toggle() {
    if (open.value) return close()
    track('inbox_opened', { unread: unread.value })
    open.value = true
    refresh()
    void nextTick(() => closeEl.value?.focus())
}

function close() {
    if (!open.value) return
    open.value = false
    selected.value = null
    lit.value = new Set()
    triggerEl.value?.focus()
}

function openEntry(e: InboxMessage | NotificationEntry) {
    if (!('items' in e)) return openMessage(e)
    track('inbox_notification_opened', { kind: e.kind, count: e.items.length })
    const to = KINDS[e.kind]!.to(e.items, ctx.value)
    close()
    if (!to) return
    if ('chat' in to) {
        const n = e.items[0]!
        chat.open(to.chat, { user_id: n.actor_id, username: n.actor_name, share_code: n.actor_code })
    } else void navigate(to)
}

function openMessage(m: InboxMessage) {
    track('inbox_message_opened', { message_id: m.id })
    selected.value = m
    void markInboxRead(m.id)
    void nextTick(() => backEl.value?.focus())
}

function backToList() {
    selected.value = null
    void nextTick(() => closeEl.value?.focus())
}

function follow(m: InboxMessage) {
    if (!m.button) return
    track('inbox_button_clicked', { message_id: m.id })
    const path = m.button.path
    close()
    void router.push({ path, query: router.currentRoute.value.query })
}

function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && open.value) close()
}

// The phone sheet is teleported out of rootEl, so a click inside it is tested
// separately. composedPath, not contains: opening a message replaces the row
// that was clicked, so by the time this runs the target is no longer in the panel.
function onClickAway(e: MouseEvent) {
    if (!open.value) return
    const path = e.composedPath()
    if ((rootEl.value && path.includes(rootEl.value)) || (panelEl.value && path.includes(panelEl.value))) return
    close()
}

function onSheetChange(e: MediaQueryListEvent) {
    sheetMode.value = e.matches
}

watch(() => authStore.user?.id, refresh)
// The lobby lifts its top bar above the release card while the inbox is open.
watch(open, v => emit('openChange', v))

onMounted(() => {
    refresh()
    window.addEventListener('keydown', onKey)
    window.addEventListener('click', onClickAway)
    if (typeof window.matchMedia === 'function') {
        sheetMql = window.matchMedia(SHEET_BREAKPOINT)
        sheetMode.value = sheetMql.matches
        sheetMql.addEventListener('change', onSheetChange)
    }
})
onUnmounted(() => {
    window.removeEventListener('keydown', onKey)
    window.removeEventListener('click', onClickAway)
    sheetMql?.removeEventListener('change', onSheetChange)
})
</script>

<style scoped>
/* Static, so the desktop panel anchors to the top bar's right edge: anchored
   to the envelope, it ran off the left of a 768px screen for guests. */
.ib {
  position: static;
  display: inline-flex;
}

.ib-trigger {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  padding: 0;
  background: none;
  border: none;
  border-radius: var(--radius-md);
  color: var(--text-secondary);
  cursor: pointer;
  transition: color var(--duration-snap) var(--ease-snap), background-color var(--duration-snap) var(--ease-snap);
}

.ib-trigger[aria-expanded='true'] {
  color: var(--text-primary);
  background: var(--surface-metal);
}

@media (hover: hover) {
  .ib-trigger:hover { color: var(--text-primary); }
}

.ib-count {
  position: absolute;
  top: 2px;
  right: 0;
  min-width: 20px;
  height: 20px;
  padding: 0 var(--spacing-1);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-pill);
  /* Alert red darkened a step: white on full alert red is 3.6:1, this is 5.5:1. */
  background: color-mix(in srgb, var(--color-alert) 80%, black);
  box-shadow: 0 0 0 2px var(--bg-concrete);
  font-family: var(--font-body);
  font-size: var(--text-xs);
  font-weight: 700;
  line-height: 1;
  color: white;
  font-variant-numeric: tabular-nums;
}

.ib-face {
  position: relative;
  flex: none;
  width: 40px;
  height: 40px;
}
.ib-face-mark {
  position: absolute;
  right: -6px;
  bottom: -4px;
  width: 20px;
  height: 20px;
  padding: 3px;
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, var(--color-alert) 78%, var(--color-alert-dim));
  box-shadow: 0 0 0 2px var(--bg-concrete-light);
  color: #fff;
}

.ib-scrim { display: none; }

.ib-panel {
  position: absolute;
  top: calc(100% + var(--spacing-2));
  right: var(--spacing-4);
  width: 420px;
  max-width: calc(100vw - var(--spacing-8));
  max-height: 70vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--bg-concrete-light);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: var(--radius-lg);
  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.75);
}

.ib-grabber { display: none; }

.ib-head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--spacing-3) var(--spacing-2) var(--spacing-2) var(--spacing-4);
}

.ib-title,
.ib-back {
  margin: 0;
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-3);
  font-family: var(--font-body);
  font-size: var(--text-xs);
  font-weight: 600;
  letter-spacing: 0.12em;
  color: var(--text-secondary);
}

.ib-new { color: color-mix(in srgb, var(--color-alert) 70%, white); }

.ib-back {
  gap: var(--spacing-2);
  min-height: 44px;
  margin-left: calc(-1 * var(--spacing-2));
  padding: 0 var(--spacing-2);
  background: none;
  border: none;
  cursor: pointer;
}

.ib-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  padding: 0;
  background: none;
  border: none;
  color: var(--text-secondary);
  cursor: pointer;
}

@media (hover: hover) {
  .ib-close:hover,
  .ib-back:hover { color: var(--text-primary); }
}

.ib-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  list-style: none;
  margin: 0;
  padding: 0 var(--spacing-2) var(--spacing-2);
  display: flex;
  flex-direction: column;
  gap: var(--spacing-1);
}

.ib-row {
  width: 100%;
  display: flex;
  align-items: flex-start;
  gap: var(--spacing-3);
  padding: var(--spacing-3);
  background: none;
  border: none;
  border-radius: var(--radius-lg);
  text-align: left;
  cursor: pointer;
  transition: background-color var(--duration-snap) var(--ease-snap);
}

.ib-row.unread { background: var(--surface-metal); }

@media (hover: hover) {
  .ib-row:hover { background: var(--surface-metal); }
}

.ib-icon {
  flex: none;
  width: 40px;
  height: 40px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-md);
  background: var(--surface-metal);
  color: var(--text-secondary);
}

.ib-row.unread .ib-icon { background: rgba(255, 255, 255, 0.06); color: var(--text-primary); }
.ib-icon--cup { color: var(--color-hazard); }
.ib-row.unread .ib-icon--cup,
.ib-detail .ib-icon--cup { background: rgba(255, 204, 0, 0.12); color: var(--color-hazard); }

.ib-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-1);
}

.ib-row-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--spacing-2);
}

.ib-row-title {
  font-family: var(--font-body);
  font-size: var(--text-base);
  line-height: 1.35;
  font-weight: 500;
  color: var(--text-secondary);
}

.ib-row.unread .ib-row-title {
  font-weight: 600;
  color: var(--text-primary);
}

.ib-when {
  flex: none;
  font-family: var(--font-body);
  font-size: var(--text-xs);
  color: var(--text-secondary);
  white-space: nowrap;
}

.ib-preview {
  font-family: var(--font-body);
  font-size: var(--text-sm);
  line-height: 1.45;
  color: var(--text-muted);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.ib-row.unread .ib-preview { color: var(--text-secondary); }

/* The dot keeps its slot on read rows, so titles line up down the list. */
.ib-dot {
  flex: none;
  width: 8px;
  height: 8px;
  /* Centred on the title's line, level with the name and the time. */
  margin-top: calc((var(--text-base) * 1.35 - 8px) / 2);
  border-radius: var(--radius-pill);
}

.ib-row.unread .ib-dot { background: var(--color-alert); }

.ib-detail {
  overflow-y: auto;
  overscroll-behavior: contain;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-4);
  padding: var(--spacing-2) var(--spacing-4) var(--spacing-4);
}

.ib-meta {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  font-family: var(--font-body);
  font-size: var(--text-sm);
  color: var(--text-secondary);
}

.ib-detail-title {
  margin: 0;
  font-family: var(--font-body);
  font-size: var(--text-2xl);
  line-height: 1.25;
  font-weight: 700;
  color: var(--text-primary);
  text-wrap: balance;
}

.ib-detail-body {
  margin: 0;
  font-family: var(--font-body);
  font-size: var(--text-base);
  line-height: 1.5;
  color: var(--text-secondary);
  white-space: pre-line;
}

.ib-action {
  margin-top: var(--spacing-2);
  min-height: 48px;
  padding: 0 var(--spacing-4);
  background: var(--surface-metal);
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: var(--radius-md);
  font-family: var(--font-display);
  font-size: var(--text-lg);
  letter-spacing: 0.06em;
  color: var(--text-primary);
  cursor: pointer;
  transition: scale var(--duration-snap) var(--ease-snap);
}

.ib-action:active { scale: 0.96; }

.ib-empty {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
  padding: var(--spacing-6) var(--spacing-4) var(--spacing-8);
  color: var(--text-muted);
}

.ib-empty-title {
  margin: var(--spacing-2) 0 0;
  font-family: var(--font-body);
  font-size: var(--text-lg);
  font-weight: 600;
  color: var(--text-primary);
}

.ib-empty-body {
  margin: 0;
  font-family: var(--font-body);
  font-size: var(--text-sm);
  line-height: 1.45;
  color: var(--text-secondary);
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

/* Phones: the trigger takes the burger's bordered look, and the panel becomes
   a bottom sheet. */
@media (max-width: 640px) {
  .ib-trigger {
    border: 1px solid rgba(255, 255, 255, 0.18);
    color: var(--text-primary);
  }

  .ib-count { top: -6px; right: -6px; }

  .ib-scrim {
    display: block;
    position: fixed;
    inset: 0;
    z-index: calc(var(--z-modal) - 1);
    background: rgba(0, 0, 0, 0.6);
  }

  .ib-panel {
    position: fixed;
    z-index: var(--z-modal);
    top: auto;
    right: 0;
    bottom: 0;
    left: 0;
    width: auto;
    max-width: none;
    max-height: 85vh;
    /* Matches PhotoSheet's phone sheet. */
    border-radius: 20px 20px 0 0;
    border-bottom: none;
    padding-bottom: env(safe-area-inset-bottom);
  }

  .ib-grabber {
    display: block;
    flex: none;
    width: 36px;
    height: 4px;
    margin: var(--spacing-3) auto 0;
    border-radius: var(--radius-pill);
    background: rgba(255, 255, 255, 0.18);
  }
}

@media (prefers-reduced-motion: reduce) {
  .ib-trigger,
  .ib-row,
  .ib-action { transition: none; }
  .ib-action:active { scale: 1; }
}
</style>
