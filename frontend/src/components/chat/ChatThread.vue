<template>
  <div class="ct">
    <header class="ct-head">
      <button type="button" class="ct-back" aria-label="Back to chats" @click="$emit('back')">
        <ChevronLeft :size="20" :stroke-width="2" aria-hidden="true" />
      </button>
      <Avatar
        v-if="friend"
        v-profile-card="cardOf(friend)"
        class="ct-face"
        :uid="friend.friend_id"
        :name="friend.username"
        :size="36"
        :badge="badge?.badge"
        :points="badge?.points"
        :progress="badge?.progress"
        :presence="presenceFor"
        @click="openProfile"
      />
      <button v-if="friend" v-profile-card="cardOf(friend)" type="button" class="ct-who" @click="openProfile">
        <span class="ct-name">{{ friend.username }}</span>
        <span class="ct-status" :class="{ 'ct-status--live': live }">{{ statusText }}</span>
      </button>
      <Button
        v-if="friend?.can === 'open' && !friend.is_request"
        variant="primary"
        size="sm"
        class="ct-play"
        :disabled="!!busy"
        @click="play"
      >{{ busy ? '…' : (friend && invited[friend.friend_id] && invited[friend.friend_id] !== 'INVITED' ? invited[friend.friend_id] : 'INVITE') }}</Button>
    </header>

    <div ref="scroller" class="ct-body" @scroll.passive="onScroll">
      <div class="ct-spacer" />
      <div v-if="friend && chat.historyLoaded && (!chat.messages.length || stranger)" class="ct-intro">
        <Avatar :uid="friend.friend_id" :name="friend.username" :size="72" :badge="badge?.badge" :points="badge?.points" :progress="badge?.progress" />
        <span class="ct-intro-name">{{ friend.username }}</span>
        <span v-if="introLine" class="ct-intro-line">{{ introLine }}</span>
        <span v-if="friend.mutual" class="ct-intro-line">You follow each other</span>
        <div v-if="canType && !chat.messages.length" class="ct-starters">
          <button v-for="s in STARTERS" :key="s" type="button" class="ct-chip" @click="useStarter(s)">{{ s }}</button>
        </div>
      </div>
      <p v-if="chat.historyLoaded" class="ct-lock">
        <Lock :size="14" :stroke-width="2" aria-hidden="true" />
        <span>Messages are end-to-end encrypted. No one outside this chat, not even Open Mercy, can read them. They disappear after 7 days.</span>
      </p>

      <TransitionGroup tag="div" class="ct-list" name="msg">
        <template v-for="(item, i) in items" :key="item.key">
          <div v-if="item.type === 'day'" :key="item.key" class="ct-day">{{ item.label }}</div>
          <ChatInviteCard
            v-else-if="item.m.kind === 'invite' && item.m.room_code"
            :key="item.key"
            :name="friend?.username ?? ''"
            :code="item.m.room_code"
            :created-at="item.m.created_at"
            :mine="item.m.from_me"
            :now="now"
            :class="{ 'ct-gap': gapBefore(i) }"
            @join="join(item.m.room_code)"
          />
          <div
            v-else-if="item.m.locked"
            :key="item.key"
            class="ct-msg ct-msg--locked"
            :class="[item.m.from_me ? 'ct-msg--mine' : 'ct-msg--theirs', { 'ct-gap': gapBefore(i) }]"
          ><Lock :size="14" :stroke-width="2" aria-hidden="true" /> Sent before this device was signed in</div>
          <div
            v-else
            :key="item.key"
            class="ct-msg"
            :class="[item.m.from_me ? 'ct-msg--mine' : 'ct-msg--theirs', {
              'ct-msg--up': item.c.up, 'ct-msg--down': item.c.down,
              'ct-gap': gapBefore(i), 'ct-msg--sending': item.m.state === 'sending', 'ct-msg--failed': item.m.state === 'failed',
            }]"
          >{{ item.m.body }}</div>
          <!-- The row spans the width with the label on the right: when "Sent"
               becomes the wider "Seen 7:10 pm" the row's edges stay put, so the
               list's slide has no sideways move to make. -->
          <div v-if="item.type === 'msg' && item.status" :key="item.key + ':status'" class="ct-state-row">
            <button
              type="button"
              class="ct-state"
              :class="{ 'ct-state--seen': item.status.seen, 'ct-state--failed': item.status.failed }"
              :disabled="!item.status.failed"
              @click="chat.retry(item.m.client_id)"
            >
              <Clock v-if="item.m.state === 'sending'" :size="14" :stroke-width="2" aria-hidden="true" />
              <CheckCheck v-else-if="item.status.seen" :size="14" :stroke-width="2" aria-hidden="true" />
              <Check v-else-if="!item.status.failed" :size="14" :stroke-width="2" aria-hidden="true" />
              <CircleAlert v-else :size="14" :stroke-width="2" aria-hidden="true" />
              {{ item.status.text }}
            </button>
          </div>
        </template>
        <div v-if="chat.theyAreTyping" key="typing" class="ct-typing" :aria-label="`${friend?.username} is typing`">
          <i /><i /><i />
        </div>
      </TransitionGroup>
    </div>

    <!-- Someone new wrote to you. -->
    <footer v-if="friend?.is_request" class="ct-answer">
      <p class="ct-answer-line">You don't follow {{ friend.username }}. They won't know you've seen this unless you accept.</p>
      <button type="button" class="ct-accept" :disabled="answering" @click="answer('accept')">{{ answerFailed ? 'Try again' : 'Accept' }}</button>
      <div class="ct-answer-row">
        <button type="button" class="ct-quiet" :disabled="answering" @click="answer('delete')">Delete</button>
        <button type="button" class="ct-quiet ct-quiet--danger" @click="reporting = true">Block or report</button>
      </div>
    </footer>
    <footer v-else-if="friend?.can === 'waiting'" class="ct-answer">
      <h3 class="ct-answer-title">Waiting for {{ friend.username }}</h3>
      <p class="ct-answer-line">They don't follow you yet, so your message is in their Requests. You can write more once they accept.</p>
    </footer>
    <footer v-else-if="friend?.can === 'blocked'" class="ct-answer">
      <p class="ct-answer-line">{{ blockedByMe ? `You blocked ${friend.username}.` : `You can't message ${friend.username}.` }} Your messages stay here until they expire.</p>
      <FollowButton v-if="blockedByMe" :user-id="friend.friend_id" :name="friend.username" from="chat" size="block" />
    </footer>
    <footer v-else-if="friend && chat.friendReachable === false" class="ct-answer">
      <h3 class="ct-answer-title">{{ friend.username }} can't get messages yet</h3>
      <template v-if="friend.mutual">
        <p class="ct-answer-line">They haven't opened the game since chat arrived. Ping them to come back, and you can chat as soon as they do.</p>
        <button
          type="button"
          class="ct-add"
          :disabled="pinging || social.pinged.has(friend.friend_id)"
          @click="ping"
        >{{ social.pinged.has(friend.friend_id) ? 'PINGED' : (pingError ?? 'PING') }}</button>
      </template>
      <template v-else>
        <p class="ct-answer-line">They haven't opened the game since chat arrived. {{ social.relation(friend.friend_id).iFollow ? "You follow them, and they'll see it when they're back." : "Follow them now and they'll see it when they're back." }}</p>
        <FollowButton v-if="!social.relation(friend.friend_id).iFollow" :user-id="friend.friend_id" :name="friend.username" from="chat" size="block" />
      </template>
    </footer>
    <template v-else-if="friend && (friend.can === 'open' || chat.historyLoaded)">
      <p v-if="friend.can === 'request'" class="ct-first">{{ friend.username }} doesn't follow you, so this goes to their Requests. One message until they accept.</p>
      <footer class="ct-foot">
        <div class="ct-box-wrap">
          <textarea
            ref="box"
            v-model="draft"
            class="ct-box"
            rows="1"
            :maxlength="MAX_CHARS"
            :placeholder="`Message ${friend.username}`"
            :aria-label="`Message ${friend.username}`"
            @input="onInput"
            @keydown.enter.exact.prevent="submit"
          />
          <span v-if="draft.length >= COUNTER_FROM" class="ct-count">{{ draft.length }} / {{ MAX_CHARS }}</span>
        </div>
        <button type="button" class="ct-send" :class="{ 'ct-send--ready': canSend }" :disabled="!canSend" aria-label="Send message" @click="submit">
          <ArrowUp :size="20" :stroke-width="2" aria-hidden="true" />
        </button>
      </footer>
    </template>
    <ReportPlayerDialog :target="reporting && friend ? { id: friend.friend_id, name: friend.username } : null" room-code="" offer-block @close="reporting = false" @blocked="friend && chat.forget(friend.friend_id)" />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { ArrowUp, Check, CheckCheck, ChevronLeft, CircleAlert, Clock, Lock } from 'lucide-vue-next'
import Avatar from '../Avatar.vue'
import Button from '../ui/Button.vue'
import FollowButton from '../FollowButton.vue'
import ChatInviteCard from './ChatInviteCard.vue'
import { useChatStore } from '../../stores/chatStore'
import { useSocialStore } from '../../stores/socialStore'
import { useMultiplayerStore } from '../../stores/multiplayerStore'
import { useBadges } from '../../composables/useBadges'
import { useFollowCounts } from '../../composables/useFollowCounts'
import { vProfileCard, type CardPlayer } from '../../composables/useProfileCard'
import { track } from '../../utils/analytics'
import ReportPlayerDialog from '../game/ReportPlayerDialog.vue'
import { navigate, router } from '../../utils/routes'
import { usePlayWithFriend } from '../../composables/usePlayWithFriend'
import { isOnline, relativeTime } from '../../utils/relativeTime'
import { COUNTER_FROM, MAX_CHARS, corners, statusLabel, type ChatMessage } from '../../utils/chat'

defineEmits<{ back: [] }>()

const STARTERS = ['Want to play?', 'gg last game', 'Rematch?']

const chat = useChatStore()
const social = useSocialStore()
const mpStore = useMultiplayerStore()
const { badges, fetchBadges } = useBadges()
const { busy, asked: invited, playWith } = usePlayWithFriend()

const friend = computed(() => chat.active)
const badge = computed(() => (friend.value ? badges.value[friend.value.friend_id] : undefined))
watch(() => friend.value?.friend_id, id => { if (id) void fetchBadges([id]) }, { immediate: true })

const cardOf = (f: { share_code: string | null, friend_id: string, username: string }): CardPlayer =>
  ({ code: f.share_code, id: f.friend_id, name: f.username })

async function openProfile(): Promise<void> {
  const code = friend.value?.share_code
  if (!code) return
  await navigate({ name: 'profile', code })
  // Moving to another page closes the chat. Their profile may be the page already underneath.
  chat.close()
}

/** Someone new, on either side: the chat opens with who they are. */
const stranger = computed(() => !!friend.value && (friend.value.is_request || friend.value.can === 'request' || friend.value.can === 'waiting'))
const canType = computed(() => !!friend.value && !friend.value.is_request && chat.friendReachable !== false
  && (friend.value.can === 'open' || friend.value.can === 'request'))
const blockedByMe = computed(() => !!friend.value && social.relation(friend.value.friend_id).blocked)
const { counts } = useFollowCounts(() => (stranger.value ? friend.value?.friend_id : null))
const introLine = computed(() => {
  const n = counts.value?.followers
  return [badge.value?.badge.title, n === undefined ? '' : `${n.toLocaleString('en-US')} ${n === 1 ? 'follower' : 'followers'}`].filter(Boolean).join(' · ')
})

const answering = ref(false)
const answerFailed = ref(false)
const reporting = ref(false)
async function answer(how: 'accept' | 'delete'): Promise<void> {
  const f = friend.value
  if (!f || answering.value) return
  answering.value = true
  const ok = how === 'accept' ? await chat.acceptRequest(f.friend_id) : await chat.deleteRequest(f.friend_id)
  answering.value = false
  answerFailed.value = !ok
  if (ok) track('chat_request_answered', { how })
}

const now = ref(Date.now())
const clock = setInterval(() => { now.value = Date.now() }, 30_000)

// Live presence flips at once; the heartbeat covers the moment before it answers.
// Nobody blocked shows presence.
const live = computed(() => !!friend.value && friend.value.can !== 'blocked' && (chat.friendHere || chat.friendOnline === true
  || (chat.friendOnline === null && isOnline(friend.value?.last_seen_at, now.value))))
const presenceFor = computed(() => {
  if (!friend.value || friend.value.can === 'blocked') return null
  return live.value ? new Date(now.value).toISOString() : friend.value.last_seen_at ?? null
})
const statusText = computed(() => {
  if (!friend.value) return ''
  if (friend.value.can === 'blocked') return 'Chat closed'
  if (live.value) return 'Online now'
  const rel = relativeTime(friend.value.last_seen_at, now.value)
  return rel ? `Last seen ${rel}` : 'Offline'
})

type Item =
  | { type: 'day'; key: string; label: string }
  | { type: 'msg'; key: string; m: ChatMessage; c: { up: boolean; down: boolean }; status: ReturnType<typeof statusLabel> }

const DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
function dayLabel(iso: string): string {
  const d = new Date(iso)
  const today = new Date(now.value)
  const yesterday = new Date(now.value - 86_400_000)
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase()
  if (d.toDateString() === today.toDateString()) return `Today ${time}`
  if (d.toDateString() === yesterday.toDateString()) return `Yesterday ${time}`
  return `${DAY.format(d)} ${time}`
}

function status(m: ChatMessage) {
  const label = statusLabel(m)
  return label && m.state === 'sent' && friend.value?.can === 'waiting' ? { ...label, text: 'Sent as a request' } : label
}

const items = computed<Item[]>(() => {
  const list = chat.messages
  const cs = corners(list)
  let newestMine = -1
  list.forEach((m, i) => { if (m.from_me) newestMine = i })
  const out: Item[] = []
  list.forEach((m, i) => {
    const prev = list[i - 1]
    // A time line opens the chat and any break longer than an hour.
    if (!prev || Date.parse(m.created_at) - Date.parse(prev.created_at) > 3_600_000) {
      out.push({ type: 'day', key: `day:${m.client_id}`, label: dayLabel(m.created_at) })
    }
    const failed = m.state === 'failed'
    out.push({ type: 'msg', key: m.client_id, m, c: cs[i] ?? { up: false, down: false }, status: i === newestMine || failed ? status(m) : null })
  })
  return out
})

/** More air where the sender changes or a time line ends. */
function gapBefore(i: number): boolean {
  const cur = items.value[i]
  const prev = items.value[i - 1]
  if (!cur || cur.type !== 'msg' || !prev || prev.type !== 'msg') return false
  return prev.m.from_me !== cur.m.from_me
}

// --- Scrolling ---------------------------------------------------------------

const scroller = ref<HTMLElement | null>(null)
let stuck = true
function onScroll(): void {
  const el = scroller.value
  if (el) stuck = el.scrollHeight - el.scrollTop - el.clientHeight < 80
}
function toBottom(smooth: boolean): void {
  const el = scroller.value
  const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth && !still ? 'smooth' : 'auto' })
}
watch(() => [chat.messages.length, chat.theyAreTyping], async (_, old) => {
  const first = !old || old[0] === 0
  await nextTick()
  if (first || stuck) toBottom(!first)
})
watch(() => chat.messages[chat.messages.length - 1], async (m, prev) => {
  if (!m?.from_me || m.client_id === prev?.client_id) return
  await nextTick()
  toBottom(true)
})

// --- The box -----------------------------------------------------------------

const box = ref<HTMLTextAreaElement | null>(null)
const draft = ref('')
const canSend = computed(() => draft.value.trim().length > 0)

function grow(): void {
  const el = box.value
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.min(el.scrollHeight, 140)}px`
}

function onInput(): void {
  grow()
  if (draft.value.trim()) chat.typing()
}

function submit(): void {
  if (!canSend.value) return
  chat.send(draft.value)
  draft.value = ''
  void nextTick(grow)
}

function useStarter(s: string): void {
  draft.value = s
  void nextTick(() => { grow(); box.value?.focus() })
}

// --- Play and join -------------------------------------------------------------

async function play(): Promise<void> {
  const f = friend.value
  if (!f) return
  await playWith(f.friend_id)
  // The room card in the chat is the invite here, so it goes out even when the
  // separate invite was refused as too soon. With no room, the button says why.
  // Opening the room closes the chat, so only switching to another chat stops it.
  if (!mpStore.roomCode || invited.value[f.friend_id] === 'BLOCKED') return
  if (chat.activeId && chat.activeId !== f.friend_id) return
  chat.sendInvite(mpStore.roomCode, f)
  chat.close()
}

async function join(code: string): Promise<void> {
  chat.close()
  // The same join as an invite toast: it leaves any room you are waiting in first.
  // A room that has ended is explained in the lobby, so go there to see why.
  if (!(await mpStore.joinGame(code, 'link')) && router.currentRoute.value.name !== 'home') void navigate({ name: 'home' })
}

const pinging = ref(false)
const pingError = ref<string | null>(null)
async function ping(): Promise<void> {
  const f = friend.value
  if (!f || pinging.value) return
  pinging.value = true
  const result = await social.sendPing(f.friend_id)
  pinging.value = false
  if (result === 'sent' || result === 'too_soon') return
  // They unfollowed you: the list says where that leaves this chat.
  if (result === 'not_friends') { void social.refresh(); return }
  pingError.value = result === 'rate_limited' ? 'LIMIT TODAY' : 'TRY AGAIN'
  setTimeout(() => { pingError.value = null }, 2500)
}

// Ready to type as soon as there is a box: for someone new it appears once the
// chat knows where they stand. Not on a phone, where it would raise the keyboard.
watch(box, (el) => {
  if (el && window.matchMedia('(hover: hover)').matches) el.focus({ preventScroll: true })
})
onUnmounted(() => clearInterval(clock))
</script>

<style scoped>
.ct {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.ct-head {
  flex: none;
  height: 64px;
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  padding: 0 var(--spacing-3) 0 var(--spacing-2);
  border-bottom: 1px solid var(--bg-concrete-light);
}

.ct-back {
  width: 44px;
  height: 44px;
  flex: none;
  display: grid;
  place-items: center;
  background: none;
  border: none;
  color: var(--text-secondary);
  cursor: pointer;
}

.ct-face {
  cursor: pointer;
}

.ct-who {
  min-width: 0;
  min-height: 44px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 1px;
  padding: 0;
  background: none;
  border: none;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.ct-name {
  max-width: 100%;
  font-size: var(--text-base);
  font-weight: 700;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (hover: hover) {
  .ct-who:hover .ct-name { color: var(--color-neon-blue); }
}

.ct-status {
  font-size: var(--text-xs);
  color: var(--text-muted);
  transition: color var(--duration-soft) var(--ease-snap);
}

.ct-status--live {
  color: var(--color-neon-green);
}

/* The lobby's red button, at a lean height. */
.ct-play {
  flex: none;
  margin-left: auto;
  min-height: 32px;
  height: 32px;
  padding: 0 var(--spacing-4);
  font-size: var(--text-xs);
  letter-spacing: 0.12em;
}

.ct-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  /* A row sliding into place must never open a sideways scrollbar. */
  overflow-x: hidden;
  overscroll-behavior: contain;
  display: flex;
  flex-direction: column;
  padding: var(--spacing-4) var(--spacing-3) var(--spacing-2);
}

.ct-spacer {
  flex: 1;
}

.ct-intro {
  align-self: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-2);
  padding-bottom: var(--spacing-4);
  text-align: center;
}

.ct-intro-name {
  font-size: var(--text-xl);
  font-weight: 700;
  color: var(--text-primary);
}

.ct-intro-line {
  font-size: var(--text-sm);
  color: var(--text-secondary);
}

/* The encryption promise, at the top of every chat, as WhatsApp places it. */
.ct-lock {
  align-self: center;
  max-width: 20rem;
  margin: 0 0 var(--spacing-3);
  padding: var(--spacing-2) var(--spacing-3);
  display: flex;
  gap: var(--spacing-2);
  border-radius: var(--radius-md);
  background: var(--surface-metal-dark);
  font-size: var(--text-xs);
  line-height: 1.5;
  color: var(--text-secondary);
  text-align: left;
}

.ct-lock svg {
  flex: none;
  margin-top: 2px;
  color: var(--text-muted);
}

.ct-starters {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--spacing-2);
  padding-top: var(--spacing-4);
}

.ct-chip {
  min-height: 36px;
  padding: 0 var(--spacing-4);
  border-radius: var(--radius-pill);
  border: 1px solid color-mix(in srgb, var(--color-alert) 45%, transparent);
  background: none;
  color: var(--text-primary);
  font-family: var(--font-body);
  font-size: var(--text-sm);
  cursor: pointer;
}

.ct-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ct-day {
  align-self: center;
  padding: var(--spacing-3) 0 var(--spacing-2);
  font-size: var(--text-xs);
  color: var(--text-muted);
}

.ct-msg {
  max-width: 75%;
  padding: 10px 14px;
  border-radius: 18px;
  font-size: var(--text-base);
  line-height: 1.4;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  transition: border-radius var(--duration-snap) var(--ease-snap), opacity var(--duration-snap) var(--ease-snap);
}

.ct-msg--theirs {
  align-self: flex-start;
  background: var(--surface-metal);
  color: var(--text-primary);
  transform-origin: 0% 100%;
}

/* The bell count's red: white on full alert red is too faint to read. */
.ct-msg--mine {
  align-self: flex-end;
  background: color-mix(in srgb, var(--color-alert) 80%, black);
  color: #fff;
  transform-origin: 100% 100%;
}

.ct-msg--theirs.ct-msg--down { border-bottom-left-radius: 6px; }
.ct-msg--theirs.ct-msg--up { border-top-left-radius: 6px; }
.ct-msg--mine.ct-msg--down { border-bottom-right-radius: 6px; }
.ct-msg--mine.ct-msg--up { border-top-right-radius: 6px; }

.ct-gap {
  margin-top: var(--spacing-2);
}

/* Sealed for a device that is not this one: say so, quietly. */
.ct-msg.ct-msg--locked {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-2);
  background: none;
  border: 1px dashed rgba(255, 255, 255, 0.14);
  font-size: var(--text-sm);
  font-style: italic;
  color: var(--text-muted);
}

.ct-msg--sending,
.ct-msg--failed {
  opacity: 0.6;
}

.ct-state-row {
  align-self: stretch;
  display: flex;
  justify-content: flex-end;
}

.ct-state {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px var(--spacing-1) 0;
  background: none;
  border: none;
  font-family: var(--font-body);
  font-size: var(--text-xs);
  color: var(--text-muted);
}

.ct-state:disabled {
  cursor: default;
}

.ct-state--seen {
  color: var(--text-primary);
}

.ct-state--failed {
  color: color-mix(in srgb, var(--color-alert) 60%, white);
  font-weight: 600;
  cursor: pointer;
}

.ct-typing {
  align-self: flex-start;
  margin-top: var(--spacing-2);
  display: flex;
  gap: 5px;
  padding: 14px var(--spacing-4);
  border-radius: 18px 18px 18px 6px;
  background: var(--surface-metal);
  transform-origin: 0% 100%;
}

.ct-typing i {
  width: 7px;
  height: 7px;
  border-radius: var(--radius-pill);
  background: var(--text-secondary);
  animation: ct-wave 1.2s infinite ease-in-out;
}

.ct-typing i:nth-child(2) { animation-delay: 0.15s; }
.ct-typing i:nth-child(3) { animation-delay: 0.3s; }

@keyframes ct-wave {
  0%, 60%, 100% { opacity: 0.35; transform: translateY(0); }
  30% { opacity: 1; transform: translateY(-3px); }
}

/* Messages: yours rise from the box with a small overshoot; theirs grow from
   their corner. Everything already on screen slides with them. */
.msg-move {
  transition: transform var(--duration-soft) cubic-bezier(0.34, 1.4, 0.64, 1);
}

.msg-enter-active {
  transition: transform 380ms cubic-bezier(0.34, 1.4, 0.64, 1), opacity var(--duration-snap) linear;
}

.msg-enter-from.ct-msg--mine,
.msg-enter-from.ci--mine {
  transform: translateY(28px) scale(0.92);
  opacity: 0;
}

.msg-enter-from.ct-msg--theirs,
.msg-enter-from.ct-typing,
.msg-enter-from.ci:not(.ci--mine) {
  transform: scale(0.6);
  opacity: 0;
}

.msg-enter-from.ct-state-row,
.msg-enter-from.ct-day {
  opacity: 0;
}

.msg-leave-active {
  display: none;
}

.ct-foot {
  flex: none;
  display: flex;
  align-items: flex-end;
  gap: var(--spacing-2);
  padding: var(--spacing-2) var(--spacing-3) calc(env(safe-area-inset-bottom, 0px) + var(--spacing-3));
  border-top: 1px solid var(--bg-concrete-light);
}

.ct-box-wrap {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  border-radius: 22px;
  background: var(--surface-metal);
  border: 1px solid rgba(255, 255, 255, 0.08);
}

.ct-box {
  min-height: 44px;
  max-height: 140px;
  padding: 11px var(--spacing-4);
  background: none;
  border: none;
  resize: none;
  outline: none;
  font-family: var(--font-body);
  font-size: var(--text-base);
  line-height: 22px;
  color: var(--text-primary);
}

.ct-box::placeholder {
  color: var(--text-muted);
}

.ct-box-wrap:focus-within {
  border-color: rgba(255, 255, 255, 0.2);
}

.ct-count {
  align-self: flex-end;
  padding: 0 var(--spacing-4) var(--spacing-2);
  font-size: var(--text-xs);
  color: var(--color-hazard);
  font-variant-numeric: tabular-nums;
}

.ct-send {
  width: 44px;
  height: 44px;
  flex: none;
  display: grid;
  place-items: center;
  border-radius: var(--radius-pill);
  border: none;
  background: var(--surface-metal);
  color: #5b5b63;
  cursor: pointer;
  transition: background var(--duration-snap) var(--ease-snap), color var(--duration-snap) var(--ease-snap), transform var(--duration-snap) cubic-bezier(0.34, 1.4, 0.64, 1);
}

.ct-send--ready {
  background: color-mix(in srgb, var(--color-alert) 80%, black);
  color: #fff;
}

.ct-send--ready:active {
  transform: scale(0.9);
}

.ct-answer {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-3);
  padding: var(--spacing-4) var(--spacing-4) calc(env(safe-area-inset-bottom, 0px) + var(--spacing-4));
  border-top: 1px solid var(--bg-concrete-light);
}

.ct-answer-title {
  margin: 0 0 calc(-1 * var(--spacing-2));
  font-size: var(--text-base);
  font-weight: 700;
  color: var(--text-primary);
}

.ct-answer-line,
.ct-first {
  margin: 0;
  font-size: var(--text-sm);
  line-height: 1.5;
  color: var(--text-secondary);
}

/* Above the box, before the one message a stranger gets. */
.ct-first {
  flex: none;
  padding: var(--spacing-3) var(--spacing-4) 0;
  border-top: 1px solid var(--bg-concrete-light);
}
.ct-first + .ct-foot { border-top: none; }

.ct-accept,
.ct-quiet {
  min-height: 44px;
  border: none;
  border-radius: var(--radius-md);
  font-family: var(--font-body);
  font-size: var(--text-base);
  font-weight: 600;
  cursor: pointer;
}
/* The same red as Follow: white text reads at 4.5:1 on it. */
.ct-accept {
  background: color-mix(in srgb, var(--color-alert) 78%, var(--color-alert-dim));
  color: #fff;
}
.ct-accept:disabled,
.ct-quiet:disabled { opacity: 0.6; cursor: wait; }
.ct-answer-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--spacing-2);
}
.ct-quiet {
  background: none;
  color: var(--text-primary);
}
.ct-quiet--danger { color: #ff8a8a; }
@media (hover: hover) {
  .ct-quiet:hover:not(:disabled) { background: var(--surface-metal-dark); }
}

.ct-add {
  min-height: 40px;
  padding: 0 var(--spacing-4);
  border-radius: var(--radius-md);
  border: 1px solid var(--color-hazard);
  background: none;
  font-family: var(--font-display);
  font-size: var(--text-sm);
  letter-spacing: 0.06em;
  color: var(--color-hazard);
  cursor: pointer;
}

@media (prefers-reduced-motion: reduce) {
  .msg-move,
  .msg-enter-active { transition: none; }
  .ct-typing i { animation: none; opacity: 0.7; }
}
</style>
