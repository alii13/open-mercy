<template>
  <div class="fp">
    <header class="fp-top">
      <button type="button" class="back-link" @click="$emit('back')">
        <ChevronLeft :size="14" :stroke-width="2" aria-hidden="true" />
        BACK
      </button>
      <h1 class="fp-title">{{ name }}</h1>
      <span class="fp-spacer" aria-hidden="true" />
    </header>

    <div class="fp-body">
      <p v-if="missing" class="fp-note">This player doesn't exist any more.</p>
      <p v-else-if="failed" class="fp-note">
        This page didn't load.
        <button type="button" class="fp-retry" @click="find">Try again</button>
      </p>
      <p v-else-if="social.unavailable" class="fp-note">Follows are warming up. Check back in a moment.</p>
      <template v-else-if="userId">
        <div class="fp-tabs" role="tablist" :aria-label="`${name}'s follows`">
          <button
            v-for="t in TABS"
            :id="`fp-tab-${t.id}`"
            :key="t.id"
            type="button"
            role="tab"
            class="fp-tab"
            :class="{ 'is-on': tab === t.id }"
            :aria-selected="tab === t.id"
            aria-controls="fp-panel"
            :tabindex="tab === t.id ? 0 : -1"
            @keydown.left.prevent="swap"
            @keydown.right.prevent="swap"
            @click="pick(t.id)"
          >{{ counts ? `${counts[t.id].toLocaleString('en-US')} ` : '' }}{{ t.label }}</button>
        </div>
        <div id="fp-panel" role="tabpanel" :aria-labelledby="`fp-tab-${tab}`" :class="{ 'fp-list': !(isOwn && tab === 'following') }">
          <!-- A new room has already moved the URL to /r/CODE; going home from there would leave it. -->
          <FollowingSection v-if="isOwn && tab === 'following'" @opened-room="onFollows() && $emit('home')" />
          <FollowList v-else :user-id="userId" :tab="tab" :empty="empty" />
        </div>
      </template>
    </div>

    <SiteFooter />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { ChevronLeft } from 'lucide-vue-next'
import FollowingSection from './FollowingSection.vue'
import FollowList from './FollowList.vue'
import SiteFooter from './SiteFooter.vue'
import { supabase } from '../lib/supabase'
import { useAuthStore } from '../stores/authStore'
import { useNotificationStore, type Notification } from '../stores/notificationStore'
import { useSocialStore } from '../stores/socialStore'
import { useFollowCounts } from '../composables/useFollowCounts'
import { router, routePath, type FollowTab } from '../utils/routes'

/** No code is your own page, at /friends. */
const props = defineProps<{ code?: string, tab: FollowTab }>()
defineEmits<{ (e: 'back'): void, (e: 'home'): void }>()

const TABS: { id: FollowTab, label: string }[] = [
  { id: 'following', label: 'Following' },
  { id: 'followers', label: 'Followers' },
]

const auth = useAuthStore()
const social = useSocialStore()
const isOwn = computed(() => !!auth.user && (!props.code || props.code === auth.profile?.share_code))

const other = ref<{ id: string, username: string } | null>(null)
const missing = ref(false)
const failed = ref(false)
async function find(): Promise<void> {
  const code = props.code
  other.value = null
  missing.value = false
  failed.value = false
  if (!code || isOwn.value) return
  const { data, error } = await supabase.from('profiles').select('id, username').eq('share_code', code).maybeSingle()
  if (code !== props.code || isOwn.value) return
  if (data) other.value = data as { id: string, username: string }
  else if (error) failed.value = true
  else missing.value = true
}
watch(() => [props.code, isOwn.value], () => { void find() }, { immediate: true })

const userId = computed(() => (isOwn.value ? auth.user?.id : other.value?.id) ?? null)
const name = computed(() => (isOwn.value ? auth.username : other.value?.username) ?? '')
const { counts, read } = useFollowCounts(() => userId.value)
// Your own count follows your own presses; someone else's moves on their page.
watch(() => social.following.length, (n) => { if (isOwn.value && counts.value && counts.value.following !== n) void read() })

const empty = computed(() => {
  if (isOwn.value) return 'No followers yet. Play a few games, or send your profile link to someone you know.'
  return props.tab === 'followers' ? 'No followers yet.' : `${name.value} doesn't follow anyone yet.`
})

// Looking at this page is seeing who followed you: no alert on the way out.
onMounted(() => { if (auth.isAuthenticated) void social.catchUp() })
watch(() => [isOwn.value, social.notice] as const, ([own, n]) => { if (own && n?.kind === 'follow') social.dismissNotice() }, { immediate: true })
// The Followers list is the inbox's follows in full, so opening it reads them.
const notifications = useNotificationStore()
const isFollow = (n: Notification) => n.kind === 'follow'
watch(() => isOwn.value && props.tab === 'followers' && notifications.unread.some(isFollow), (showing) => { if (showing) void notifications.markRead(isFollow) }, { immediate: true })

const onFollows = () => ['friends', 'follows'].includes(String(router.currentRoute.value.name))

/** Replaced, not pushed: BACK leaves the page instead of walking the tabs. */
async function pick(tab: FollowTab): Promise<void> {
  const code = props.code ?? auth.profile?.share_code
  if (code) await router.replace(routePath({ name: 'follows', code, tab }))
}

/** Two tabs, so either arrow goes to the other one. */
async function swap(): Promise<void> {
  const other: FollowTab = props.tab === 'following' ? 'followers' : 'following'
  await pick(other)
  await nextTick()
  document.getElementById(`fp-tab-${other}`)?.focus()
}
</script>

<style scoped>
.fp {
  display: flex;
  flex-direction: column;
  min-height: 100dvh;
}

.fp-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-2);
  min-height: 52px;
  padding: 0 var(--spacing-4);
}

.fp-title {
  flex: 1;
  min-width: 0;
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: center;
  font-family: var(--font-display), sans-serif;
  font-size: var(--text-lg);
  letter-spacing: 0.02em;
  color: var(--text-primary);
}

.back-link {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-1);
  width: 4.5rem;
  min-height: 44px;
  background: none;
  border: none;
  padding: 0;
  color: var(--text-secondary);
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  letter-spacing: 0.14em;
  cursor: pointer;
}

.back-link:hover { color: var(--text-primary); }

/* Balances the back link so the name sits centred. */
.fp-spacer { width: 4.5rem; }

.fp-body {
  flex: 1;
  width: 100%;
  container-type: inline-size;
  max-width: 65rem;
  margin: 0 auto;
  padding: 0 var(--spacing-4) var(--spacing-8);
}

.fp-tabs {
  display: flex;
  margin: 0 calc(-1 * var(--spacing-4)) var(--spacing-4);
  border-bottom: 1px solid var(--surface-metal);
}

.fp-tab {
  flex: 1;
  min-height: 48px;
  padding: 0 var(--spacing-2);
  background: none;
  border: none;
  border-bottom: 2px solid transparent;
  font-family: var(--font-body);
  font-size: var(--text-base);
  font-weight: 600;
  color: var(--text-secondary);
  cursor: pointer;
}

.fp-tab.is-on {
  border-bottom-color: var(--color-alert);
  color: var(--text-primary);
}

@media (hover: hover) {
  .fp-tab:hover { color: var(--text-primary); }
}

/* A single list stays at reading width on a wide screen. */
.fp-list {
  max-width: 40rem;
  margin: 0 auto;
}

.fp-note {
  margin: var(--spacing-8) 0 0;
  text-align: center;
  font-family: var(--font-body);
  font-size: var(--text-base);
  color: var(--text-secondary);
}

.fp-retry {
  min-height: 44px;
  padding: 0 var(--spacing-2);
  border: none;
  background: none;
  font: inherit;
  font-weight: 600;
  color: var(--text-primary);
  text-decoration: underline;
  cursor: pointer;
}
</style>
