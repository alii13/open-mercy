<template>
  <div ref="root" class="pm" @keydown.esc="open && close()">
    <button
      ref="opener"
      type="button"
      class="pm-btn"
      aria-haspopup="menu"
      :aria-expanded="open"
      :aria-label="`More for ${name}`"
      @click="open = !open"
    >
      <MoreHorizontal :size="20" :stroke-width="2" aria-hidden="true" />
    </button>
    <div v-if="open" ref="menu" class="pm-menu" data-back role="menu" @keydown.down.prevent="step(1)" @keydown.up.prevent="step(-1)">
      <button v-if="!blocked" type="button" class="pm-item" role="menuitem" :disabled="!!invite.busy.value" @click="play">
        <Gamepad2 :size="20" :stroke-width="2" aria-hidden="true" />
        {{ inviteLabel }}
      </button>
      <button type="button" class="pm-item" role="menuitem" @click="report">
        <Flag :size="20" :stroke-width="2" aria-hidden="true" />
        Report
      </button>
      <button v-if="!blocked && !social.unavailable" type="button" class="pm-item pm-item--danger" role="menuitem" @click="askBlock">
        <Ban :size="20" :stroke-width="2" aria-hidden="true" />
        Block
      </button>
    </div>
    <ConfirmDialog
      quiet
      :open="blocking"
      :title="`Block ${name}?`"
      message="You stop following each other. They can't follow you, invite you or message you."
      confirm-label="Block"
      cancel-label="Cancel"
      @confirm="block"
      @cancel="blocking = false"
    />
    <ReportPlayerDialog :target="reporting ? { id: userId, name } : null" room-code="" @close="reporting = false" />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { Ban, Flag, Gamepad2, MoreHorizontal } from 'lucide-vue-next'
import ConfirmDialog from './ConfirmDialog.vue'
import ReportPlayerDialog from './game/ReportPlayerDialog.vue'
import { useSocialStore } from '../stores/socialStore'
import { useFollow } from '../composables/useFollow'
import { usePlayWithFriend } from '../composables/usePlayWithFriend'
import { track } from '../utils/analytics'

const props = defineProps<{ userId: string, name: string }>()

const social = useSocialStore()
const { ensureSignedIn } = useFollow()
const blocked = computed(() => social.relation(props.userId).blocked)

const root = ref<HTMLElement | null>(null)
const opener = ref<HTMLButtonElement | null>(null)
const menu = ref<HTMLElement | null>(null)
const open = ref(false)
watch(open, (shown) => { if (shown) void nextTick(() => step(1)) })
/** Arrow keys walk the menu and wrap. */
function step(by: 1 | -1) {
  const items = [...(menu.value?.querySelectorAll<HTMLButtonElement>('.pm-item:not(:disabled)') ?? [])]
  const at = items.indexOf(document.activeElement as HTMLButtonElement)
  items[at < 0 ? 0 : (at + by + items.length) % items.length]?.focus()
}
function close() {
  open.value = false
  opener.value?.focus()
}
function onOutside(e: PointerEvent) {
  if (open.value && !root.value?.contains(e.target as Node)) open.value = false
}
onMounted(() => document.addEventListener('pointerdown', onOutside))
onUnmounted(() => document.removeEventListener('pointerdown', onOutside))

// Anyone may invite anyone (supabase/invites.sql). Opening the room moves the
// URL to /r/CODE (useRoomUrl), which shows the waiting room; navigating home
// from there would leave the room, so this does not navigate at all.
const invite = usePlayWithFriend()
const inviteLabel = computed(() => {
  if (invite.busy.value === props.userId) return 'Opening…'
  const asked = invite.asked.value[props.userId]
  return asked ? asked.charAt(0) + asked.slice(1).toLowerCase() : 'Invite to a game'
})
async function play() {
  if (await invite.playWith(props.userId, ensureSignedIn)) track('profile_play_together')
}

const reporting = ref(false)
async function report() {
  close()
  if (await ensureSignedIn()) reporting.value = true
}

const blocking = ref(false)
function askBlock() {
  close()
  blocking.value = true
}
async function block() {
  blocking.value = false
  if (await ensureSignedIn()) await social.block(props.userId)
}
</script>

<style scoped>
.pm { position: relative; flex: none; }

.pm-btn {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  background: var(--surface-metal-dark);
  border: 1px solid var(--surface-metal);
  border-radius: var(--radius-md);
  color: var(--text-primary);
  cursor: pointer;
}

.pm-menu {
  position: absolute;
  right: 0;
  top: calc(100% + var(--spacing-2));
  z-index: var(--z-hud);
  width: 240px;
  padding: var(--spacing-2);
  background: #16181b;
  border: 1px solid #2a2d33;
  border-radius: var(--radius-lg);
}

.pm-item {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  width: 100%;
  min-height: 48px;
  padding: 0 var(--spacing-3);
  background: none;
  border: none;
  border-radius: var(--radius-md);
  font-family: var(--font-body);
  font-size: var(--text-base);
  text-align: left;
  color: var(--text-primary);
  cursor: pointer;
}
.pm-item:disabled { color: var(--text-secondary); cursor: default; }
.pm-item--danger { color: #ff8a8a; }

@media (hover: hover) {
  .pm-btn:hover { border-color: var(--text-muted); }
  .pm-item:hover:not(:disabled) { background: var(--surface-metal); }
}

/* On a phone the buttons sit at the bottom of the screen: open upwards. */
@media (max-width: 1023px) {
  .pm-btn { width: 44px; height: 44px; }
  .pm-menu { top: auto; bottom: calc(100% + var(--spacing-2)); }
}
</style>
