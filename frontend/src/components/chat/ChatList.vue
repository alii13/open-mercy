<template>
  <div class="cl">
    <header class="cl-head">
      <button v-if="chat.showRequests" type="button" class="cl-close" aria-label="Back to chats" @click="chat.showRequests = false">
        <ChevronLeft :size="16" :stroke-width="2" aria-hidden="true" />
        <span>BACK</span>
      </button>
      <button v-else type="button" class="cl-close" aria-label="Close chats" @click="$emit('close')">
        <ChevronLeft :size="16" :stroke-width="2" class="cl-close-phone" aria-hidden="true" />
        <span class="cl-close-phone">BACK</span>
        <X :size="20" :stroke-width="2" class="cl-close-desk" aria-hidden="true" />
      </button>
      <h2 class="cl-title">{{ chat.showRequests ? 'REQUESTS' : 'CHATS' }}</h2>
    </header>

    <template v-if="social.mutuals.length || chat.chats.length">
      <label v-if="!chat.showRequests" class="cl-search">
        <Search :size="16" :stroke-width="2" aria-hidden="true" />
        <input v-model="query" type="search" placeholder="Search chats" aria-label="Search chats" />
      </label>

      <div class="cl-scroll">
        <p v-if="chat.showRequests" class="cl-note">From people you don't follow. They won't know you've looked until you accept.</p>
        <button v-else-if="chat.requests.length && !query" type="button" class="cl-row" @click="chat.showRequests = true">
          <span class="cl-inbox" aria-hidden="true"><Inbox :size="20" :stroke-width="2" /></span>
          <span class="cl-text">
            <span class="cl-line"><span class="cl-name">Requests</span></span>
            <span class="cl-line">
              <span class="cl-preview">From people you don't follow</span>
              <span class="cl-count">{{ chat.requests.length > 9 ? '9+' : chat.requests.length }}</span>
            </span>
          </span>
        </button>
        <ul v-if="rows.length" class="cl-list">
          <li v-for="r in rows" :key="r.friend_id">
            <button type="button" class="cl-row" @click="chat.openChat(r.friend_id)">
              <Avatar :uid="r.friend_id" :name="r.username" :size="48" v-bind="badgeProps(r.friend_id)" :presence="r.last_seen_at" />
              <span class="cl-text">
                <span class="cl-line">
                  <span class="cl-name">{{ r.username }}</span>
                  <span class="cl-time">{{ momentAgo(r.last_at, now) }}</span>
                </span>
                <span class="cl-line">
                  <span class="cl-preview" :class="{ 'cl-preview--unread': r.unread }">{{ chatPreview(r) }}</span>
                  <span v-if="r.unread && !chat.showRequests" class="cl-count">{{ r.unread > 9 ? '9+' : r.unread }}</span>
                </span>
              </span>
            </button>
          </li>
        </ul>

        <div v-if="starters.length && !chat.showRequests" class="cl-start">
          <div class="cl-label">Start a chat</div>
          <ul class="cl-list">
            <li v-for="f in starters" :key="f.user_id" class="cl-start-row">
              <Avatar :uid="f.user_id" :name="f.username" :size="40" v-bind="badgeProps(f.user_id)" :presence="f.last_seen_at" />
              <span class="cl-text">
                <span class="cl-name">{{ f.username }}</span>
                <span class="cl-seen">{{ seen(f.last_seen_at) }}</span>
              </span>
              <button type="button" class="cl-message" @click="chat.openChat(f.user_id)">
                <MessageCircle :size="16" :stroke-width="2" aria-hidden="true" />
                Message
              </button>
            </li>
          </ul>
        </div>

        <p v-if="query && !rows.length && !starters.length" class="cl-none">No chats with "{{ query }}"</p>
      </div>
    </template>

    <div v-else class="cl-empty">
      <MessageCircle :size="40" :stroke-width="2" aria-hidden="true" />
      <span class="cl-empty-title">No chats yet</span>
      <span class="cl-empty-body">Open any player's profile and tap Message. Start with someone you just played.</span>
      <Button variant="primary" size="md" @click="openFollowing">FIND PEOPLE</Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { ChevronLeft, Inbox, MessageCircle, Search, X } from 'lucide-vue-next'
import Avatar from '../Avatar.vue'
import Button from '../ui/Button.vue'
import { useChatStore } from '../../stores/chatStore'
import { useSocialStore } from '../../stores/socialStore'
import { useBadges } from '../../composables/useBadges'
import { navigate } from '../../utils/routes'
import { relativeTime, isOnline } from '../../utils/relativeTime'
import { momentAgo } from '../../utils/cup'
import { chatPreview } from '../../utils/chat'

defineEmits<{ close: [] }>()

const chat = useChatStore()
const social = useSocialStore()
const { badges, fetchBadges } = useBadges()

const query = ref('')
const now = ref(Date.now())
const clock = setInterval(() => { now.value = Date.now() }, 30_000)
onUnmounted(() => clearInterval(clock))

const match = (name: string) => name.toLowerCase().includes(query.value.trim().toLowerCase())
const rows = computed(() => (chat.showRequests ? chat.requests : chat.inboxChats.filter(r => match(r.username))))
const starters = computed(() => {
  const talking = new Set(chat.chats.map(r => r.friend_id))
  return social.mutuals.filter(f => !talking.has(f.user_id) && match(f.username))
})

watch(() => [...chat.chats.map(r => r.friend_id), ...social.mutuals.map(f => f.user_id)], ids => {
  if (ids.length) void fetchBadges([...new Set(ids)])
}, { immediate: true })

function badgeProps(id: string) {
  const info = badges.value[id]
  return { badge: info?.badge, points: info?.points, progress: info?.progress }
}

function seen(at: string | null): string {
  if (isOnline(at, now.value)) return 'Online now'
  const rel = relativeTime(at, now.value)
  return rel ? `Last seen ${rel}` : 'Offline'
}

function openFollowing(): void {
  chat.close()
  void navigate({ name: 'friends' })
}
</script>

<style scoped>
.cl-inbox {
  flex: none;
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  border-radius: var(--radius-pill);
  background: var(--surface-metal);
  color: var(--text-primary);
}

.cl-note {
  margin: 0;
  padding: var(--spacing-2) var(--spacing-4) var(--spacing-3);
  font-size: var(--text-sm);
  line-height: 1.5;
  color: var(--text-secondary);
}

.cl {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.cl-head {
  position: relative;
  flex: none;
  height: 52px;
  display: flex;
  align-items: center;
  padding: 0 var(--spacing-2);
  border-bottom: 1px solid var(--bg-concrete-light);
}

.cl-close {
  position: relative;
  z-index: 1;
  min-width: 44px;
  height: 44px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 var(--spacing-2);
  background: none;
  border: none;
  font-family: var(--font-body);
  font-size: var(--text-xs);
  letter-spacing: 0.12em;
  color: var(--text-secondary);
  cursor: pointer;
}

.cl-close-desk {
  display: none;
}

.cl-title {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0;
  font-family: var(--font-display);
  font-size: var(--text-lg);
  font-weight: 400;
  letter-spacing: 0.06em;
  color: var(--text-primary);
  pointer-events: none;
}

.cl-search {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
  height: 44px;
  margin: var(--spacing-3) var(--spacing-4) var(--spacing-1);
  padding: 0 var(--spacing-3);
  border-radius: var(--radius-md);
  background: var(--surface-metal-dark);
  border: 1px solid rgba(255, 255, 255, 0.08);
  color: var(--text-muted);
}

.cl-search input {
  flex: 1;
  min-width: 0;
  height: 100%;
  background: none;
  border: none;
  outline: none;
  font-family: var(--font-body);
  font-size: var(--text-base);
  color: var(--text-primary);
}

.cl-search input::placeholder {
  color: var(--text-muted);
}

.cl-search:focus-within {
  border-color: rgba(255, 255, 255, 0.2);
}

.cl-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-bottom: var(--spacing-6);
}

.cl-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.cl-row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  padding: var(--spacing-3) var(--spacing-4);
  background: none;
  border: none;
  text-align: left;
  font-family: var(--font-body);
  color: inherit;
  cursor: pointer;
}

.cl-row:hover {
  background: rgba(255, 255, 255, 0.03);
}

.cl-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.cl-line {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
}

.cl-name {
  flex: 1;
  min-width: 0;
  font-size: var(--text-base);
  font-weight: 700;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cl-time {
  flex: none;
  font-size: var(--text-xs);
  color: var(--text-muted);
}

.cl-preview {
  flex: 1;
  min-width: 0;
  font-size: var(--text-sm);
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cl-preview--unread {
  font-weight: 600;
  color: var(--text-primary);
}

.cl-count {
  flex: none;
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, var(--color-alert) 80%, black);
  font-size: var(--text-xs);
  font-weight: 700;
  color: #fff;
  font-variant-numeric: tabular-nums;
}

.cl-start {
  padding-top: var(--spacing-4);
}

.cl-label {
  padding: 0 var(--spacing-4) var(--spacing-2);
  font-size: var(--text-sm);
  color: var(--text-secondary);
}

.cl-start-row {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  padding: var(--spacing-2) var(--spacing-4);
}

.cl-seen {
  font-size: var(--text-sm);
  color: var(--text-muted);
}

.cl-message {
  flex: none;
  min-height: 36px;
  padding: 0 var(--spacing-3);
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-2);
  border-radius: var(--radius-md);
  border: 1px solid color-mix(in srgb, var(--color-alert) 45%, transparent);
  background: none;
  font-family: var(--font-body);
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-primary);
  cursor: pointer;
}

.cl-none {
  padding: var(--spacing-6) var(--spacing-4);
  margin: 0;
  text-align: center;
  font-size: var(--text-sm);
  color: var(--text-muted);
}

.cl-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-3);
  padding: 0 var(--spacing-8) var(--spacing-24);
  text-align: center;
  color: var(--text-muted);
}

.cl-empty-title {
  font-size: var(--text-lg);
  font-weight: 700;
  color: var(--text-primary);
}

.cl-empty-body {
  font-size: var(--text-sm);
  line-height: 1.5;
  color: var(--text-secondary);
  padding-bottom: var(--spacing-3);
}

@media (min-width: 901px) {
  .cl-close-phone { display: none; }
  .cl-close-desk { display: inline-flex; }
}
</style>
