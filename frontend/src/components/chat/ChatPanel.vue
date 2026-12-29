<template>
  <Teleport to="body">
    <Transition name="cp-scrim">
      <div v-if="chat.isOpen" class="cp-scrim" aria-hidden="true" @click="chat.close()" />
    </Transition>
    <Transition name="cp">
      <aside v-if="chat.isOpen" ref="panel" class="cp" data-back="history" role="dialog" aria-label="Chats" aria-modal="true" tabindex="-1">
        <ChatThread v-if="chat.activeId" :key="chat.activeId" @back="chat.leaveChat()" />
        <ChatList v-else @close="chat.close()" />
      </aside>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { router } from '../../utils/routes'
import ChatList from './ChatList.vue'
import ChatThread from './ChatThread.vue'
import { useChatStore } from '../../stores/chatStore'
import { useInertApp } from '../../composables/useInertApp'

const chat = useChatStore()
const panel = ref<HTMLElement | null>(null)
let opener: HTMLElement | null = null

useInertApp(() => chat.isOpen)

watch(() => chat.isOpen, async (open) => {
  if (open) {
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    await nextTick()
    // A chat opened straight to a friend may have put focus in its message box already.
    if (panel.value && !panel.value.contains(document.activeElement)) panel.value.focus()
  } else if (opener?.isConnected) {
    opener.focus()
    opener = null
  }
}, { immediate: true })

function stepBack(): void {
  if (chat.activeId) chat.leaveChat()
  else if (chat.showRequests) chat.showRequests = false
  else chat.close()
}

function onKey(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || !chat.isOpen) return
  // A half-typed message is not thrown away by Escape.
  const t = e.target
  if (t instanceof HTMLTextAreaElement && t.value.trim()) return
  stepBack()
}

/*
 * The phone's back button steps out of the chat the way the on-screen back
 * does: a conversation back to the list, the list closed. Each layer adds one
 * history entry over the page's own, so back never moves the page underneath.
 * The entries copy the router's state, so the router sees the same page.
 */
let layers = 0
let ignorePops = 0
function pushLayer(): void {
  history.pushState({ ...history.state, omChat: layers + 1 }, '')
  layers++
}
function onPop(): void {
  if (ignorePops) { ignorePops--; return }
  if (!layers) return
  layers--
  stepBack()
}
/** Takes our entries off when the chat closes from the screen, not from back. */
function dropLayers(keep: number): void {
  const extra = layers - keep
  if (extra <= 0) return
  layers = keep
  // Only while our entry is on top: after a navigation, going back would undo it.
  if (!history.state?.omChat) return
  ignorePops++
  history.go(-extra)
}
/** The list, the Requests list over it, a conversation over either. */
const depth = computed(() => (chat.isOpen ? 1 + Number(chat.showRequests) + Number(!!chat.activeId) : 0))
watch(depth, (n) => {
  while (layers < n) pushLayer()
  dropLayers(n)
  // The panel can arrive already open: a chat asked for before it was ready.
}, { immediate: true })

// Moving to another page closes the chat, and so does entering a room, which
// moves to the room's page. The entries under the new page stay put: taking them
// off now would undo the move.
const stopRoute = router.afterEach((to, from) => { if (to.path !== from.path && chat.isOpen) { layers = 0; chat.close() } })

onMounted(() => {
  window.addEventListener('keydown', onKey)
  window.addEventListener('popstate', onPop)
})
onUnmounted(() => {
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('popstate', onPop)
  stopRoute()
  // Closed by a match starting, the panel goes before its watcher can run.
  dropLayers(0)
})
</script>

<style scoped>
/* A phone gets the whole screen; above 900px a drawer slides in from the
   right over a dimmed lobby, so the game stays in view. Over toasts, under
   nothing but the confirmation modals. */
.cp {
  position: fixed;
  inset: 0;
  z-index: calc(var(--z-toast) + 10);
  display: flex;
  flex-direction: column;
  background: var(--bg-concrete);
  padding-top: env(safe-area-inset-top, 0px);
  font-family: var(--font-body);
  outline: none;
}

/* The chat and the list by name, not every child: a browser extension such as
   Grammarly puts its own element in here, and it took half the height. */
.cp > .ct,
.cp > .cl {
  flex: 1;
  min-height: 0;
}

.cp-scrim {
  display: none;
}

.cp-enter-active {
  transition: transform var(--duration-soft) var(--ease-strut), opacity var(--duration-soft) var(--ease-snap);
}

.cp-leave-active {
  transition: transform var(--duration-snap) var(--ease-soft), opacity var(--duration-snap) var(--ease-soft);
}

.cp-enter-from,
.cp-leave-to {
  transform: translateX(100%);
}

@media (min-width: 901px) {
  .cp {
    left: auto;
    width: 420px;
    border-left: 1px solid var(--bg-concrete-light);
    box-shadow: -24px 0 60px rgba(0, 0, 0, 0.7);
  }

  .cp-scrim {
    display: block;
    position: fixed;
    inset: 0;
    z-index: calc(var(--z-toast) + 9);
    background: rgba(0, 0, 0, 0.55);
  }

  .cp-scrim-enter-active,
  .cp-scrim-leave-active {
    transition: opacity var(--duration-soft) var(--ease-snap);
  }

  .cp-scrim-enter-from,
  .cp-scrim-leave-to {
    opacity: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .cp-enter-active,
  .cp-leave-active { transition: none; }
}
</style>
