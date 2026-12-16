<template>
  <Transition name="follow-toast">
    <div
      v-if="notice"
      :key="key"
      class="ft"
      :class="{ 'ft--paused': paused }"
      role="status"
      @mouseenter="pause"
      @mouseleave="resume"
      @focusin="pause"
      @focusout="resume"
    >
      <div class="ft-head">
        <Avatar
          :uid="lead!.id"
          :name="lead!.name"
          :size="44"
          :badge="info?.badge"
          :points="info?.points"
          :progress="info?.progress"
          class="ft-badge"
        />
        <div class="ft-text">
          <span class="ft-name">{{ title }}</span>
          <span class="ft-sub" :class="{ 'ft-sub--live': notice.kind === 'ping' && online }">{{ subtitle }}</span>
        </div>
        <button class="ft-close" aria-label="Dismiss notification" @click="social.dismissNotice()">
          <X :size="16" :stroke-width="2" aria-hidden="true" />
        </button>
      </div>
      <!-- A follow asks for nothing. Following back is offered only when one
           person followed and you do not follow them yet. -->
      <div v-if="notice.kind === 'ping' || canFollowBack" class="ft-actions">
        <Button
          v-if="notice.kind === 'follow'"
          variant="hazard"
          size="sm"
          class="ft-primary"
          :disabled="followingBack || (!!problem && problem !== 'TRY AGAIN')"
          @click="followBack"
        >{{ followingBack ? '…' : (problem ?? 'FOLLOW BACK') }}</Button>
        <Button
          v-else-if="!online"
          variant="primary"
          size="sm"
          class="ft-primary"
          :disabled="pinging || pingFailed === 'LIMIT TODAY'"
          @click="pingBack"
        >{{ pinging ? '…' : (pingFailed ?? 'PING BACK') }}</Button>
        <Button
          v-else
          variant="primary"
          size="sm"
          class="ft-primary"
          :disabled="busy !== null"
          @click="play"
        >{{ busy ? '…' : (asked[notice.row.user_id] === 'TRY AGAIN' ? 'TRY AGAIN' : 'INVITE') }}</Button>
        <button v-if="notice.kind === 'ping'" type="button" class="ft-later" @click="later">Later</button>
      </div>
      <div class="ft-timer" aria-hidden="true"><span :style="{ animationDuration: `${HIDE_MS}ms` }" /></div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { X } from 'lucide-vue-next'
import Avatar from './Avatar.vue'
import Button from './ui/Button.vue'
import { useAuthStore } from '../stores/authStore'
import { useSocialStore } from '../stores/socialStore'
import { useBadges } from '../composables/useBadges'
import { followProblem, useFollow } from '../composables/useFollow'
import { useFollowCounts } from '../composables/useFollowCounts'
import { usePlayWithFriend } from '../composables/usePlayWithFriend'
import { isOnline, relativeTime } from '../utils/relativeTime'
import { notificationTitle } from '../utils/notifications'

const auth = useAuthStore()
const social = useSocialStore()
const { follow } = useFollow()
const { badges, fetchBadges } = useBadges()
const { busy, asked, playWith } = usePlayWithFriend()

/** Long enough to read and reach for, short enough not to camp on the
 *  screen. The inbox keeps it after this. */
const HIDE_MS = 8000

const notice = computed(() => social.notice)
/** Whose face is on it: the newest follower, or whoever pinged. */
const lead = computed(() => {
  const n = notice.value
  if (n?.kind === 'ping') return { id: n.row.user_id, name: n.row.username }
  const newest = n?.people[0]
  return newest && { id: newest.actor_id, name: newest.actor_name }
})
const key = computed(() => notice.value
  ? `${notice.value.kind}:${notice.value.kind === 'follow' ? notice.value.people.map(n => n.id).join() : notice.value.row.user_id}`
  : '')
const info = computed(() => lead.value ? badges.value[lead.value.id] : undefined)
const online = computed(() => notice.value?.kind === 'ping' && isOnline(notice.value.row.last_seen_at, Date.now()))
const followingBack = ref(false)
const canFollowBack = computed(() => notice.value?.kind === 'follow' && notice.value.people.length === 1
  && (followingBack.value || !social.relation(notice.value.people[0]!.actor_id).iFollow))

const { counts } = useFollowCounts(() => (notice.value?.kind === 'follow' && notice.value.people.length > 1 ? auth.user?.id : null))

const title = computed(() => {
  const n = notice.value
  if (!n) return ''
  if (n.kind === 'ping') return n.row.username
  return notificationTitle('follow', n.people.map(p => p.actor_name))
})

const subtitle = computed(() => {
  const n = notice.value
  if (!n) return ''
  // A ping from hours ago to someone now offline: PLAY would invite them to
  // a room they will not see, so the toast says when, and offers a ping back.
  if (n.kind === 'ping') return online.value ? 'wants to play · online now' : `wanted to play · ${relativeTime(n.ping.created_at)}`
  if (n.people.length > 1) return counts.value && counts.value.followers >= n.people.length ? `You have ${counts.value.followers.toLocaleString('en-US')} followers now` : 'New followers'
  const who = n.people[0]!
  if (social.relation(who.actor_id).iFollow) return 'You follow each other now'
  const played = social.recent.find(r => r.user_id === who.actor_id)?.games
  if (played) return `You played ${played} ${played === 1 ? 'game' : 'games'} together this week`
  // Under a few seconds - or a server clock a moment ahead - reads as
  // "in 0 seconds" from relativeTime, so call it what it is.
  const age = Date.now() - Date.parse(who.created_at)
  return age < 5000 ? 'Just now' : relativeTime(who.created_at) || 'Just now'
})

// The clock stops while a pointer or keyboard focus is on the toast, so
// nobody loses the button on the way to it, and it never runs out mid-PLAY.
let hideTimer: ReturnType<typeof setTimeout> | null = null
let remaining = HIDE_MS
let startedAt = 0
const paused = ref(false)
const pinging = ref(false)
const problem = ref<string | null>(null)
/** Why PING BACK did not go out, as its label. */
const pingFailed = ref<string | null>(null)

function clearHide(): void {
  if (hideTimer) clearTimeout(hideTimer)
  hideTimer = null
}

function runHide(): void {
  clearHide()
  startedAt = Date.now()
  hideTimer = setTimeout(() => {
    if (busy.value || pinging.value || followingBack.value) return
    social.dismissNotice()
  }, remaining)
}

function pause(): void {
  if (paused.value || !hideTimer) return
  paused.value = true
  remaining = Math.max(0, remaining - (Date.now() - startedAt))
  clearHide()
}

function resume(): void {
  if (!paused.value) return
  paused.value = false
  runHide()
}

watch(key, (k) => {
  pingFailed.value = null
  clearHide()
  paused.value = false
  remaining = HIDE_MS
  problem.value = null
  if (!k || !lead.value) return
  social.noticeShown()
  void fetchBadges([lead.value.id])
  if (notice.value?.kind === 'follow' && notice.value.people.length === 1) void social.fetchRecent()
  runHide()
}, { immediate: true })
onUnmounted(clearHide)

async function followBack() {
  const who = lead.value
  if (!who || followingBack.value) return
  followingBack.value = true
  const why = followProblem(await follow(who, 'alert').finally(() => { followingBack.value = false }))
  if (why) problem.value = why.toUpperCase()
  else social.dismissNotice()
}

async function play() {
  const n = notice.value
  if (n?.kind !== 'ping') return
  // The waiting room takes over the screen on its own once the room exists.
  if (!(await playWith(n.row.user_id))) return
  await social.answerPing(n.ping.id)
}

async function pingBack() {
  const n = notice.value
  if (n?.kind !== 'ping' || pinging.value) return
  pinging.value = true
  try {
    const result = await social.sendPing(n.row.user_id)
    if (result === 'failed') pingFailed.value = 'TRY AGAIN'
    else if (result === 'rate_limited') pingFailed.value = 'LIMIT TODAY'
    // Sent, already sent, or no longer following each other: nothing left to answer.
    else await social.answerPing(n.ping.id)
  } finally {
    pinging.value = false
  }
}

/** "Later" on a ping retires it: it keeps for a day, and would otherwise
 *  come back on every visit. The close button only hides it for now. */
function later() {
  if (notice.value?.kind === 'ping') void social.answerPing(notice.value.ping.id)
}
</script>

<style scoped>
/* Bottom-right on desktop, where it sits beside the lobby rather than over
   CREATE GAME; full width at the top on a phone. On the toast layer, under
   modals - a confirmation dialog always wins. */
.ft {
  position: fixed;
  right: var(--spacing-6);
  bottom: calc(env(safe-area-inset-bottom, 0px) + var(--spacing-6));
  z-index: var(--z-toast);
  width: 26rem;
  display: flex;
  flex-direction: column;
  background: var(--surface-metal);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 10px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.8);
  overflow: hidden;
  font-family: var(--font-body);
}

.ft-head {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  padding: var(--spacing-4) var(--spacing-4) var(--spacing-3);
}

.ft-badge {
  flex: none;
}

.ft-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ft-name {
  font-size: 0.95rem;
  font-weight: 700;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ft-sub {
  font-size: 0.82rem;
  color: var(--text-secondary);
}

.ft-sub--live {
  color: var(--color-neon-green);
}

.ft-close {
  align-self: flex-start;
  flex: none;
  display: inline-flex;
  padding: var(--spacing-1);
  background: none;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
}

.ft-close:hover {
  color: var(--text-primary);
}

.ft-actions {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  /* Under the text, not under the shield. */
  padding: 0 var(--spacing-4) var(--spacing-4) calc(var(--spacing-4) + 48px + var(--spacing-3));
}

.ft-later {
  padding: var(--spacing-2);
  background: none;
  border: none;
  font-family: var(--font-body);
  font-size: 0.875rem;
  font-weight: 600;
  color: var(--text-secondary);
  cursor: pointer;
}

.ft-later:hover {
  color: var(--text-primary);
}

.ft-timer {
  height: 2px;
  background: rgba(255, 255, 255, 0.06);
}

.ft-timer span {
  display: block;
  height: 100%;
  background: var(--color-hazard);
  transform-origin: left;
  animation: ft-drain linear forwards;
}

.ft--paused .ft-timer span {
  animation-play-state: paused;
}

@keyframes ft-drain {
  from { transform: scaleX(1); }
  to { transform: scaleX(0); }
}

/* Top on a phone: the bottom edge already carries the poll card and the
   invite toast, and three things stacked there read as one pile. */
@media (max-width: 900px) {
  .ft {
    left: var(--spacing-3);
    right: var(--spacing-3);
    /* Under the lobby's 68px top bar, so the bell and the menu stay in reach. */
    top: calc(env(safe-area-inset-top, 0px) + 68px + var(--spacing-2));
    bottom: auto;
    width: auto;
  }

  .ft-actions {
    padding-left: var(--spacing-4);
  }

  .ft-primary {
    flex: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .ft-timer span {
    animation: none;
  }
}

.follow-toast-enter-active,
.follow-toast-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.follow-toast-enter-from,
.follow-toast-leave-to {
  opacity: 0;
  transform: translateY(12px);
}

/* After the base rule, so the phone version slides down from the top. */
@media (max-width: 900px) {
  .follow-toast-enter-from,
  .follow-toast-leave-to {
    transform: translateY(-12px);
  }
}
</style>
