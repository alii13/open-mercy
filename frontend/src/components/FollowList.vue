<template>
  <!-- One of a player's two public lists, newest first. -->
  <p v-if="state === 'failed'" class="fl-note">
    This list didn't load.
    <button type="button" class="fl-retry" @click="load">Try again</button>
  </p>
  <p v-else-if="state === 'ready' && !people.length" class="fl-note">{{ empty }}</p>
  <ul v-else-if="state === 'ready'" class="fl">
    <li v-for="p in people" :key="p.user_id" class="fl-row">
      <Avatar v-profile-card="{ code: p.share_code, id: p.user_id, name: p.username }" class="fl-face" @click="open(p)" :uid="p.user_id" :name="p.username" :size="48" :badge="badges[p.user_id]?.badge" :points="badges[p.user_id]?.points" :progress="badges[p.user_id]?.progress" :presence="p.last_seen_at" />
      <div class="fl-who">
        <button type="button" class="fl-name" @click="open(p)"><span v-profile-card="{ code: p.share_code, id: p.user_id, name: p.username }">{{ p.username }}</span></button>
        <span class="fl-sub">{{ sub(p) }}</span>
      </div>
      <FollowButton v-if="!social.unavailable" :user-id="p.user_id" :name="p.username" from="list" />
    </li>
  </ul>
  <p v-if="state === 'ready' && people.length === LIST_MAX" class="fl-note">Showing the newest {{ LIST_MAX }}.</p>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { supabase } from '../lib/supabase'
import { useAuthStore } from '../stores/authStore'
import { useSocialStore } from '../stores/socialStore'
import { useBadges } from '../composables/useBadges'
import { navigate, type FollowTab } from '../utils/routes'
import Avatar from './Avatar.vue'
import { vProfileCard } from '../composables/useProfileCard'
import FollowButton from './FollowButton.vue'

interface Person { user_id: string, username: string, share_code: string | null, last_seen_at: string | null }

const props = defineProps<{ userId: string, tab: FollowTab, empty: string }>()

/** follow_list's own cap (supabase/follow.sql). */
const LIST_MAX = 200

const auth = useAuthStore()
const social = useSocialStore()
const { badges, fetchBadges } = useBadges()
const people = ref<Person[]>([])
const state = ref<'loading' | 'ready' | 'failed'>('loading')

let seq = 0
async function load(): Promise<void> {
  const mine = ++seq
  state.value = 'loading'
  try {
    const { data, error } = await supabase.rpc('follow_list', { p_user: props.userId, p_tab: props.tab })
    if (mine !== seq) return
    if (error) { state.value = 'failed'; return }
    people.value = (data ?? []) as Person[]
    state.value = 'ready'
    if (people.value.length) void fetchBadges(people.value.map(p => p.user_id))
  } catch {
    if (mine === seq) state.value = 'failed'
  }
}
watch(() => [props.userId, props.tab], () => { void load() }, { immediate: true })

function sub(p: Person): string {
  const rank = badges.value[p.user_id]?.badge.title
  const note = p.user_id === auth.user?.id ? 'This is you' : social.relation(p.user_id).followsMe ? 'Follows you' : ''
  return [rank, note].filter(Boolean).join(' · ')
}

function open(p: Person): void {
  if (p.share_code) void navigate({ name: 'profile', code: p.share_code })
}
</script>

<style scoped>
.fl {
  list-style: none;
  margin: 0;
  padding: 0;
}
.fl-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  min-height: 72px;
}
.fl-who {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.fl-name {
  min-height: 28px;
  padding: 0;
  border: none;
  background: none;
  text-align: left;
  font-family: var(--font-body);
  font-size: var(--text-base);
  font-weight: 700;
  color: var(--text-primary);
  white-space: nowrap;
  cursor: pointer;
}
.fl-name > span {
  position: relative;
  z-index: 1;
  width: fit-content;
  max-width: 100%;
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
}
/* The name reaches over its whole row, so a press anywhere but the button at the
   end opens the profile. */
.fl-name::after {
  content: '';
  position: absolute;
  inset: 0 calc(-1 * var(--spacing-2));
  border-radius: var(--radius-md);
  transition: background var(--duration-snap) var(--ease-snap);
}
.fl-name:focus-visible { outline: none; }
.fl-name:focus-visible::after { outline: 2px solid var(--color-neon-blue); }
.fl-name:active::after { background: rgba(255, 255, 255, 0.07); }
/* Over the name's reach, so the shield still shows its own popover. */
.fl-face { z-index: 1; cursor: pointer; }
.fl-row :deep(.fb) { z-index: 1; }
.fl-sub {
  font-family: var(--font-body);
  font-size: var(--text-sm);
  color: var(--text-secondary);
}
.fl-note {
  margin: 0;
  padding: var(--spacing-6) var(--spacing-2);
  font-family: var(--font-body);
  font-size: var(--text-base);
  line-height: 1.5;
  color: var(--text-secondary);
}
.fl-retry {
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
@media (hover: hover) {
  .fl-name:hover { color: var(--color-neon-blue); }
  .fl-row:hover .fl-name::after { background: rgba(255, 255, 255, 0.045); }
}
</style>
