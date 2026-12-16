<template>
  <!-- Your own Following list. Hidden entirely until follow.sql is run: an
       empty panel that cannot work is worse than no panel. -->
  <section v-if="!social.unavailable" class="fs">
    <div class="fs-main">
      <label v-if="social.following.length" class="fs-search">
        <Search :size="16" :stroke-width="2" aria-hidden="true" />
        <input v-model="query" type="search" placeholder="Search people you follow" aria-label="Search people you follow" />
      </label>
      <div v-if="online.length" class="fs-group">
        <div class="fs-label">
          <span>Online now</span>
          <span class="fs-live">{{ online.length }}</span>
        </div>
        <ul class="fs-list">
          <li v-for="f in online" :key="f.user_id" class="fs-row">
            <Avatar v-profile-card="{ code: f.share_code, id: f.user_id, name: f.username }" @click="openProfile(f)" :uid="f.user_id" :name="f.username" :size="48" v-bind="badgeProps(f)" :presence="f.last_seen_at" class="fs-shield" />
            <div class="fs-who">
              <button type="button" class="fs-name" @click="openProfile(f)"><span v-profile-card="{ code: f.share_code, id: f.user_id, name: f.username }">{{ f.username }}</span></button>
              <span class="fs-status">{{ f.follows_me ? 'Follows you' : (badges[f.user_id]?.badge.title ?? 'Online') }}</span>
            </div>
            <Button
              variant="primary"
              size="sm"
              class="fs-play"
              :disabled="busy === f.user_id || !!asked[f.user_id]"
              @click="play(f)"
            >{{ asked[f.user_id] ?? (busy === f.user_id ? '…' : 'INVITE') }}</Button>
          </li>
        </ul>
      </div>

      <div v-if="offline.length" class="fs-group">
        <div class="fs-label"><span>Offline</span></div>
        <ul class="fs-list">
          <li v-for="f in offline" :key="f.user_id" class="fs-row">
            <Avatar v-profile-card="{ code: f.share_code, id: f.user_id, name: f.username }" @click="openProfile(f)" :uid="f.user_id" :name="f.username" :size="48" v-bind="badgeProps(f)" class="fs-shield" />
            <div class="fs-who">
              <button type="button" class="fs-name" @click="openProfile(f)"><span v-profile-card="{ code: f.share_code, id: f.user_id, name: f.username }">{{ f.username }}</span></button>
              <span class="fs-status">{{ seenLabel(f) }}</span>
            </div>
            <FollowButton :user-id="f.user_id" :name="f.username" from="list" />
          </li>
        </ul>
      </div>

      <p v-if="query && !online.length && !offline.length" class="fs-none">You don't follow anyone called "{{ query }}"</p>

      <div v-if="read && !social.following.length" class="fs-empty">
        <h2 class="fs-empty-title">You don't follow anyone yet</h2>
        <p class="fs-empty-line">Start with someone you just played. They show up here, with a green dot when they're online.</p>
      </div>
    </div>

    <aside class="fs-side">
      <div v-if="social.recent.length" class="fs-group">
        <div class="fs-label"><span>Played recently</span></div>
        <ul class="fs-list">
          <li v-for="o in social.recent" :key="o.user_id" class="fs-row">
            <Avatar v-profile-card="{ code: o.share_code, id: o.user_id, name: o.username }" @click="openProfile(o)" :uid="o.user_id" :name="o.username" :size="48" v-bind="badgeProps(o)" :presence="o.last_seen_at" class="fs-shield" />
            <div class="fs-who">
              <button type="button" class="fs-name" @click="openProfile(o)"><span v-profile-card="{ code: o.share_code, id: o.user_id, name: o.username }">{{ o.username }}</span></button>
              <span class="fs-status">{{ headToHead(o) }}</span>
            </div>
            <FollowButton :user-id="o.user_id" :name="o.username" from="recent" />
          </li>
        </ul>
      </div>

      <div v-if="myLink" class="fs-group">
        <div class="fs-label"><span>Bring someone in</span></div>
        <ul class="fs-list">
          <li class="fs-row fs-row--link">
            <button type="button" class="fs-link" @click="copyLink">
              <Link2 :size="20" :stroke-width="2" class="fs-link-glyph fs-link-glyph--cyan" aria-hidden="true" />
              <span class="fs-who">
                <span class="fs-name">{{ copied ? 'Link copied' : canNativeShare ? 'Share your profile link' : 'Copy your profile link' }}</span>
                <span class="fs-status">{{ myLinkLabel }}</span>
              </span>
              <ChevronRight :size="16" class="fs-chev" aria-hidden="true" />
            </button>
          </li>
          <li class="fs-row fs-row--link">
            <a class="fs-link" :href="whatsappHref" target="_blank" rel="noopener">
              <MessageCircle :size="20" :stroke-width="2" class="fs-link-glyph fs-link-glyph--green" aria-hidden="true" />
              <span class="fs-who">
                <span class="fs-name">Send it on WhatsApp</span>
                <span class="fs-status">They land on your profile, ready to follow</span>
              </span>
              <ChevronRight :size="16" class="fs-chev" aria-hidden="true" />
            </a>
          </li>
        </ul>
      </div>

      <details v-if="social.blocked.length" class="fs-blocked">
        <summary>Blocked ({{ social.blocked.length }})</summary>
        <p class="fs-blocked-note">A blocked player can't follow you, invite you or message you.</p>
        <ul class="fs-list">
          <li v-for="b in social.blocked" :key="b.user_id" class="fs-row">
            <div class="fs-who"><span class="fs-name">{{ b.username }}</span></div>
            <FollowButton :user-id="b.user_id" :name="b.username" from="list" />
          </li>
        </ul>
      </details>
    </aside>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { ChevronRight, Link2, MessageCircle, Search } from 'lucide-vue-next'
import { useSocialStore, type FollowRow, type RecentOpponent } from '../stores/socialStore'
import { useAuthStore } from '../stores/authStore'
import { isOnline, relativeTime, byPresence } from '../utils/relativeTime'
import { useNow, usePoll } from '../composables/useClock'
import { useBadges } from '../composables/useBadges'
import { usePlayWithFriend } from '../composables/usePlayWithFriend'
import Avatar from './Avatar.vue'
import { vProfileCard } from '../composables/useProfileCard'
import Button from './ui/Button.vue'
import FollowButton from './FollowButton.vue'
import { navigate } from '../utils/routes'
import { siteOrigin } from '../utils/siteOrigin'

const social = useSocialStore()
const emit = defineEmits<{ (e: 'opened-room'): void }>()
const { busy, asked, playWith } = usePlayWithFriend()
const { badges, fetchBadges } = useBadges()

async function play(f: FollowRow) {
  // The room is open behind this screen; take them to it.
  if (await playWith(f.user_id)) emit('opened-room')
}

// Labels age on the shared clock; the list itself re-reads while it is on
// screen, because someone coming online is the whole point of this panel and
// the clock alone can only ever grey someone out.
const now = useNow()
const read = ref(false)
onMounted(() => {
  void social.refresh().finally(() => { read.value = true })
  void social.fetchRecent()
})
usePoll(() => { void social.refresh() }, 60_000)

// Ordered when the data changes, not when the clock moves, so a row never
// slides out from under a finger.
const sorted = ref<FollowRow[]>([])
watch(() => social.following, (rows) => { sorted.value = byPresence(rows) }, { immediate: true })

const query = ref('')
const matches = (f: FollowRow) => f.username.toLowerCase().includes(query.value.trim().toLowerCase())
const online = computed(() => sorted.value.filter(f => matches(f) && isOnline(f.last_seen_at, now.value)))
const offline = computed(() => sorted.value.filter(f => matches(f) && !isOnline(f.last_seen_at, now.value)))

const shownIds = computed(() => [...social.rows, ...social.recent].map(r => r.user_id))
watch(() => shownIds.value.join(','), () => {
  void fetchBadges(shownIds.value)
}, { immediate: true })

/** Only called under a v-if on the same lookup. */
function badgeProps(r: { user_id: string }) {
  const info = badges.value[r.user_id]
  return { badge: info?.badge, points: info?.points, progress: info?.progress }
}

/** "3 games · you lead 2-1", or just the count when nobody has won yet. */
function headToHead(o: RecentOpponent): string {
  const games = `${o.games} ${o.games === 1 ? 'game' : 'games'}`
  if (!o.my_wins && !o.their_wins) return `${games} together`
  const score = `${Math.max(o.my_wins, o.their_wins)}–${Math.min(o.my_wins, o.their_wins)}`
  if (o.my_wins === o.their_wins) return `${games} · level ${score}`
  return `${games} · ${o.my_wins > o.their_wins ? 'you lead' : 'they lead'} ${score}`
}

// Your own profile is the landing page for anyone you send this to: it
// carries Follow, so the link converts without a code to type.
const authStore = useAuthStore()
const myLink = computed(() => {
  const code = authStore.profile?.share_code
  return code ? `${siteOrigin()}/p/${code}` : ''
})
const myLinkLabel = computed(() => myLink.value.replace(/^https?:\/\//, ''))
const whatsappHref = computed(() =>
  `https://wa.me/?text=${encodeURIComponent(`Follow me on Open Mercy and let's play: ${myLink.value}`)}`)

// Same split as the lobby's room link: the share sheet on phones, the
// clipboard elsewhere. A refused clipboard leaves the row unconfirmed rather
// than claiming a copy that did not happen.
const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'
const copied = ref(false)
let copiedTimer: ReturnType<typeof setTimeout> | null = null
async function copyLink(): Promise<void> {
  try {
    if (canNativeShare) {
      await navigator.share({ title: 'Open Mercy', text: 'Follow me on Open Mercy', url: myLink.value })
      return
    }
    await navigator.clipboard.writeText(myLink.value)
  } catch {
    return
  }
  copied.value = true
  if (copiedTimer) clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => { copied.value = false }, 2000)
}

function seenLabel(f: FollowRow): string {
  const rel = relativeTime(f.last_seen_at, now.value)
  return rel ? `Seen ${rel}` : 'Offline'
}

function openProfile(f: { share_code: string | null }): void {
  if (f.share_code) navigate({ name: 'profile', code: f.share_code })
}

onUnmounted(() => {
  if (copiedTimer) clearTimeout(copiedTimer)
})
</script>

<style scoped>
/* Two columns on a desktop - the people you follow on the left, new people on
   the right - and one column on a phone. */
.fs {
  display: flex;
  align-items: flex-start;
  justify-content: center;
  gap: var(--spacing-8);
}

/* Capped at its two-column width, so a page with nothing in the side column
   does not stretch one row across the whole screen. */
.fs-main {
  flex: 1.6;
  min-width: 0;
  max-width: 40rem;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-6);
}

.fs-side {
  flex: 1;
  min-width: 0;
  max-width: 24rem;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-6);
}

.fs-group {
  display: flex;
  flex-direction: column;
}

.fs-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 0 var(--spacing-2);
  font-family: var(--font-body);
  font-size: var(--text-sm);
  color: var(--text-secondary);
}

.fs-live {
  font-weight: 600;
  color: var(--color-neon-green);
}

.fs-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.fs-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  min-height: 72px;
}

.fs-shield {
  flex: none;
}

.fs-who {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.fs-name {
  padding: 0;
  background: none;
  border: none;
  text-align: left;
  font-family: var(--font-body);
  font-size: 1rem;
  font-weight: 700;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}

/* The name reaches over its whole row, so a press anywhere but the button at the
   end opens the profile. */
button.fs-name { overflow: visible; }
button.fs-name > span {
  position: relative;
  z-index: 1;
  display: block;
  width: fit-content;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}
button.fs-name::after {
  content: '';
  position: absolute;
  inset: 0 calc(-1 * var(--spacing-2));
  border-radius: var(--radius-md);
  transition: background var(--duration-snap) var(--ease-snap);
}
button.fs-name:focus-visible { outline: none; }
button.fs-name:focus-visible::after { outline: 2px solid var(--color-neon-blue); }
button.fs-name:active::after { background: rgba(255, 255, 255, 0.07); }
/* Over the name's reach, so the shield still shows its own popover. */
.fs-shield { z-index: 1; cursor: pointer; }
.fs-row :deep(.fb) { z-index: 1; }
@media (hover: hover) {
  .fs-row:hover button.fs-name::after { background: rgba(255, 255, 255, 0.045); }
}

.fs-name:hover {
  color: var(--color-neon-blue);
}

.fs-status {
  font-family: var(--font-body);
  font-size: var(--text-sm);
  color: var(--text-secondary);
}

.fs-search {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
  height: 44px;
  margin-bottom: var(--spacing-4);
  padding: 0 var(--spacing-3);
  border-radius: var(--radius-md);
  background: var(--surface-metal-dark);
  border: 1px solid rgba(255, 255, 255, 0.08);
  color: var(--text-muted);
}

.fs-search input {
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

.fs-search input::placeholder {
  color: var(--text-muted);
}

.fs-search:focus-within {
  border-color: rgba(255, 255, 255, 0.2);
}

/* The lobby's red button, at a lean height: the row's action without
   outweighing the name beside it. */
.fs-play {
  min-height: 32px;
  height: 32px;
  padding: 0 var(--spacing-4);
  font-size: var(--text-xs);
  letter-spacing: 0.12em;
  position: relative;
  z-index: 1;
  overflow: visible;
}
.fs-play::before {
  content: '';
  position: absolute;
  inset: -6px 0;
}

.fs-empty {
  padding: var(--spacing-6) var(--spacing-2) var(--spacing-2);
  font-family: var(--font-body);
}

.fs-empty-title {
  margin: 0 0 var(--spacing-2);
  font-size: 1.25rem;
  font-weight: 700;
  color: var(--text-primary);
}

.fs-empty-line,
.fs-none {
  margin: 0;
  font-family: var(--font-body);
  font-size: var(--text-base);
  line-height: 1.5;
  color: var(--text-secondary);
}

.fs-blocked summary {
  padding: 0 var(--spacing-1) var(--spacing-2);
  font-family: var(--font-body);
  font-size: var(--text-sm);
  color: var(--text-secondary);
  cursor: pointer;
}

.fs-blocked-note {
  margin: 0 0 var(--spacing-2);
  padding: 0 var(--spacing-1);
  font-family: var(--font-body);
  font-size: var(--text-sm);
  color: var(--text-muted);
}

/* The lobby's "Or jump in" rows: glyph, two lines, chevron. */
.fs-row--link {
  padding: 0;
}

.fs-link {
  flex: 1;
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  min-height: 60px;
  padding: var(--spacing-3);
  background: none;
  border: none;
  border-radius: var(--radius-sm);
  text-align: left;
  text-decoration: none;
  cursor: pointer;
}

.fs-link:hover {
  background: rgba(255, 255, 255, 0.045);
}

.fs-link .fs-name {
  cursor: inherit;
}

.fs-link-glyph {
  flex: none;
  width: 28px;
}

.fs-link-glyph--cyan {
  color: var(--color-neon-blue);
}

.fs-link-glyph--green {
  color: #25d366;
}

.fs-chev {
  flex: none;
  color: var(--text-muted);
  transition: transform var(--duration-snap) var(--ease-snap);
}

.fs-link:hover .fs-chev {
  transform: translateX(3px);
  color: var(--text-secondary);
}

/* By the width it is given, not the window's: the same section sits on the
   Following page and inside the account dialog. Both parents are containers.
   868px is the old 900px window breakpoint less the page's padding. */
@container (max-width: 868px) {
  .fs {
    flex-direction: column;
    gap: var(--spacing-6);
  }

  .fs-main,
  .fs-side {
    width: 100%;
    max-width: none;
  }

}
</style>
