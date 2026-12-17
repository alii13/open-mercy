<template>
  <section class="pcb" :style="tint" :aria-label="who.name">
    <div class="pcb-top">
      <button type="button" class="pcb-face" :aria-label="`Open ${who.name}'s profile`" @click="openProfile">
        <Avatar :uid="uid" :name="who.name" :size="64" :badge="rank?.badge" />
      </button>
      <FollowButton
        v-if="uid && !social.unavailable"
        ref="followBtn"
        :user-id="uid"
        :name="who.name"
        from="card"
        size="bar"
        @count="by => { if (counts) counts = { ...counts, followers: Math.max(0, counts.followers + by) } }"
      />
    </div>

    <div class="pcb-who">
      <button type="button" class="pcb-name" @click="openProfile">{{ who.name }}</button>
      <p v-if="rank || loading" class="pcb-rank"><template v-if="rank">{{ rank.badge.title }} · Rank {{ rank.badge.tier }} of {{ BADGES.length }}</template></p>
    </div>

    <template v-if="loading">
      <div class="pcb-line" aria-hidden="true"><span class="pcb-bar pcb-bar--wide"></span></div>
      <div class="pcb-line" aria-hidden="true"><span class="pcb-bar"></span></div>
      <div class="pcb-stats" aria-hidden="true"><span v-for="i in 3" :key="i" class="pcb-stat"><span class="pcb-block"></span></span></div>
    </template>
    <template v-else>
      <p v-if="country || seen" class="pcb-line">
        <span v-if="country">{{ flagEmoji(profile?.country) }} {{ country }}</span>
        <span v-if="country && seen" class="pcb-dot" aria-hidden="true">·</span>
        <span v-if="online" class="pcb-live" aria-hidden="true"></span>
        <span v-if="seen">{{ seen }}</span>
      </p>
      <p v-if="counts" class="pcb-line pcb-counts">
        <button type="button" class="pcb-count" @click="openFollows('following')"><strong>{{ counts.following.toLocaleString('en-US') }}</strong> Following</button>
        <button type="button" class="pcb-count" @click="openFollows('followers')"><strong>{{ counts.followers.toLocaleString('en-US') }}</strong> {{ counts.followers === 1 ? 'Follower' : 'Followers' }}</button>
        <span v-if="!isMe && uid && social.relation(uid).followsMe" class="pcb-follows-you">Follows you</span>
      </p>
      <dl v-if="profile && profile.games > 0" class="pcb-stats">
        <div v-if="globalRank" class="pcb-stat"><dd>#{{ globalRank.toLocaleString('en-US') }}</dd><dt>Global rank</dt></div>
        <div class="pcb-stat"><dd>{{ Math.round((profile.wins / profile.games) * 100) }}%</dd><dt>Win rate</dt></div>
        <div class="pcb-stat"><dd>{{ profile.wins.toLocaleString('en-US') }}</dd><dt>{{ profile.wins === 1 ? 'Win' : 'Wins' }}</dt></div>
      </dl>
      <p v-else-if="profile" class="pcb-none">No games yet</p>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import Avatar from './Avatar.vue'
import FollowButton from './FollowButton.vue'
import { useBadges } from '../composables/useBadges'
import { useNow } from '../composables/useClock'
import { usePresence } from '../composables/usePresence'
import { closeProfileCard, loadCardFacts, type CardFacts, type CardPlayer } from '../composables/useProfileCard'
import { useAuthStore } from '../stores/authStore'
import { useChatStore } from '../stores/chatStore'
import { useSocialStore } from '../stores/socialStore'
import { BADGES, rankInk } from '../utils/badges'
import { countryName } from '../utils/countryName'
import { flagEmoji } from '../utils/country'
import { isOnline, presenceLabel } from '../utils/relativeTime'
import { navigate, type FollowTab, type Route } from '../utils/routes'

const props = defineProps<{ who: CardPlayer & { code: string } }>()

const auth = useAuthStore()
const social = useSocialStore()
const { badges, fetchBadges } = useBadges()
const { presence, fetchPresence } = usePresence()
const now = useNow()

const loading = ref(true)
const profile = ref<CardFacts['profile']>(null)
const counts = ref<CardFacts['counts']>(null)
const globalRank = ref<CardFacts['globalRank']>(null)
const followBtn = ref<InstanceType<typeof FollowButton> | null>(null)

const uid = computed(() => props.who.id ?? profile.value?.user_id ?? null)
const isMe = computed(() => !!uid.value && uid.value === auth.user?.id)
const rank = computed(() => (uid.value ? badges.value[uid.value] : undefined))
const tint = computed(() => rank.value
  ? { '--rank': rank.value.badge.color, '--rank-ink': rankInk(rank.value.badge.color) }
  : undefined)
const country = computed(() => countryName(profile.value?.country))
const lastSeen = computed(() => (uid.value ? presence.value[uid.value] ?? null : null))
const online = computed(() => !isMe.value && isOnline(lastSeen.value, now.value))
const seen = computed(() => {
  if (isMe.value || !lastSeen.value) return ''
  return online.value ? 'Online now' : presenceLabel(lastSeen.value, now.value)
})

watch(uid, (id) => {
  if (!id) return
  void fetchBadges([id])
  void fetchPresence([id])
}, { immediate: true })

onMounted(async () => {
  try {
    const facts = await loadCardFacts(props.who)
    profile.value = facts.profile
    counts.value = facts.counts
    globalRank.value = facts.globalRank
  } catch {
    // Offline or too slow: the name, the rank and Follow still work.
  } finally {
    loading.value = false
  }
})

async function leaveFor(page: Route): Promise<void> {
  closeProfileCard()
  await navigate(page)
  // The card can open over a chat, with that page already underneath.
  useChatStore().close()
}

function openProfile(): void {
  void leaveFor({ name: 'profile', code: props.who.code })
}

function openFollows(tab: FollowTab): void {
  void leaveFor({ name: 'follows', code: props.who.code, tab })
}

defineExpose({ asking: computed(() => !!followBtn.value?.asking) })
</script>

<style scoped>
.pcb {
  --rank: #5a5f66;
  --rank-ink: var(--text-secondary);
  display: flex;
  flex-direction: column;
  gap: var(--spacing-3);
  padding: 20px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: var(--radius-lg);
  background:
    radial-gradient(260px 150px at 18% 0%, color-mix(in srgb, var(--rank) 20%, transparent), transparent),
    var(--surface-metal-dark);
  box-shadow: var(--shadow-lg);
  font-family: var(--font-body);
  color: var(--text-primary);
}

:where(.pcb button:not(.fb)) {
  padding: 0;
  border: none;
  background: none;
  font: inherit;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.pcb-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
}
/* The size it has beside a profile's name, in a narrow window too. */
.pcb-top :deep(.fb) { flex: none; width: 124px; height: 40px; }
.pcb-face {
  display: flex;
  border-radius: var(--radius-pill);
}

.pcb-who {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--spacing-1);
}
.pcb-name {
  max-width: 100%;
  overflow-wrap: anywhere;
  font-family: var(--font-display);
  font-size: var(--text-xl);
  line-height: 1.3;
}
.pcb-rank {
  margin: 0;
  min-height: 1.35em;
  font-size: var(--text-xs);
  font-weight: 600;
  line-height: 1.35;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--rank-ink);
}

.pcb-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--spacing-1) var(--spacing-2);
  margin: 0;
  min-height: 20px;
  font-size: var(--text-sm);
  line-height: 20px;
}
.pcb-dot { color: var(--text-muted); }
.pcb-live {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--color-neon-green);
}
.pcb-counts { column-gap: var(--spacing-4); }
.pcb-count strong { font-weight: 700; }
.pcb-follows-you {
  font-size: var(--text-xs);
  color: var(--text-muted);
}

.pcb-stats {
  display: flex;
  margin: 0;
  padding-top: var(--spacing-3);
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}
.pcb-stat {
  flex: 1;
  display: flex;
  flex-direction: column;
  height: 44px;
}
.pcb-stat dd {
  margin: 0;
  font-size: var(--text-xl);
  font-weight: 700;
  line-height: 26px;
  font-variant-numeric: tabular-nums;
}
.pcb-stat dt {
  font-size: var(--text-xs);
  line-height: 18px;
  color: var(--text-secondary);
}
.pcb-none {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--text-secondary);
}

.pcb-bar,
.pcb-block {
  display: block;
  width: 150px;
  height: 10px;
  border-radius: var(--radius-sm);
  background: rgba(255, 255, 255, 0.08);
}
.pcb-bar--wide { width: 190px; }
.pcb-block { width: 48px; height: 36px; }

@media (hover: hover) {
  .pcb-name:hover,
  .pcb-count:hover { text-decoration: underline; text-underline-offset: 3px; }
}
</style>
