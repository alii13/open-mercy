<template>
  <button
    v-if="!isMe"
    type="button"
    v-bind="$attrs"
    class="fb"
    :class="[`fb--${size}`, `fb--${look}`]"
    :aria-busy="social.pendingIds.has(userId)"
    :aria-label="ariaLabel"
    @click="press"
    @mouseenter="pointed = true"
    @mouseleave="pointed = false; fresh = false"
  >
    <Check v-if="look === 'following' && size !== 'row'" :size="16" :stroke-width="2" aria-hidden="true" />
    {{ label }}
  </button>
  <ConfirmDialog
    quiet
    :open="asking"
    :title="`Unfollow ${name}?`"
    message="They won't be told. You can follow again any time."
    confirm-label="Unfollow"
    cancel-label="Keep following"
    @confirm="asking = false; stop()"
    @cancel="asking = false"
  />
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { Check } from 'lucide-vue-next'
import ConfirmDialog from './ConfirmDialog.vue'
import { useAuthStore } from '../stores/authStore'
import { useSocialStore } from '../stores/socialStore'
import { followProblem, useFollow, type FollowFrom } from '../composables/useFollow'
import { track } from '../utils/analytics'

defineOptions({ inheritAttrs: false })

const props = withDefaults(defineProps<{
  userId: string
  name: string
  from: FollowFrom
  /** `bar` beside a profile's other buttons, `row` in a list, `block` full width. */
  size?: 'bar' | 'row' | 'block'
}>(), { size: 'row' })

/** The follower count on screen moves with the press, and back if it fails. */
const emit = defineEmits<{ (e: 'count', by: 1 | -1): void }>()

const social = useSocialStore()
const auth = useAuthStore()
const { follow } = useFollow()

const isMe = computed(() => auth.user?.id === props.userId)
const rel = computed(() => social.relation(props.userId))

const pointed = ref(false)
/** Just followed, with the pointer still on the button: it reads Following
 *  until the pointer leaves, so one press never looks like an undo. */
const fresh = ref(false)
const asking = ref(false)
const problem = ref<string | null>(null)
defineExpose({ asking })
let problemTimer: ReturnType<typeof setTimeout> | null = null
onUnmounted(() => { if (problemTimer) clearTimeout(problemTimer) })
watch(() => props.userId, () => { fresh.value = false; asking.value = false; problem.value = null })

const canHover = typeof window !== 'undefined' && window.matchMedia('(hover: hover)').matches
const armed = computed(() => canHover && pointed.value && !fresh.value && rel.value.iFollow)

const look = computed(() => {
  if (rel.value.blocked) return 'blocked'
  if (!rel.value.iFollow) return 'follow'
  return armed.value ? 'unfollow' : 'following'
})
const label = computed(() => {
  if (problem.value) return problem.value
  if (look.value === 'blocked') return 'Unblock'
  if (look.value === 'unfollow') return 'Unfollow'
  if (look.value === 'following') return 'Following'
  return rel.value.followsMe ? 'Follow back' : 'Follow'
})
const ariaLabel = computed(() => {
  if (problem.value) return undefined
  if (look.value === 'blocked') return `Unblock ${props.name}`
  return rel.value.iFollow ? `Following ${props.name}. Unfollow` : `${label.value}: ${props.name}`
})

function explain(text: string) {
  problem.value = text
  if (problemTimer) clearTimeout(problemTimer)
  problemTimer = setTimeout(() => { problem.value = null }, 2500)
}

// Ignored, not disabled, while a press is on its way: disabling the button
// under the pointer makes the browser forget the pointer is there.
async function press() {
  if (social.pendingIds.has(props.userId)) return
  if (rel.value.blocked) { await social.unblock(props.userId); return }
  if (rel.value.iFollow) {
    if (armed.value) await stop()
    else asking.value = true
    return
  }
  problem.value = null
  fresh.value = true
  const claimed = auth.isAuthenticated && !auth.isAnonymous
  if (claimed) emit('count', 1)
  const result = await follow({ id: props.userId, name: props.name }, props.from)
  if (result === 'followed') return
  if (claimed) emit('count', -1)
  fresh.value = false
  const why = followProblem(result)
  if (why) explain(why)
}

async function stop() {
  emit('count', -1)
  const result = await social.unfollow(props.userId)
  if (result === 'unfollowed') { track('player_unfollowed', { from: props.from }); return }
  emit('count', 1)
  explain('Try again')
}
</script>

<style scoped>
.fb {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-2);
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  font-family: var(--font-body);
  font-weight: 600;
  line-height: 1.25;
  white-space: nowrap;
  color: var(--text-primary);
  cursor: pointer;
  transition: background var(--duration-snap) var(--ease-snap), border-color var(--duration-snap) var(--ease-snap);
}

.fb--bar {
  width: 124px;
  height: 40px;
  font-size: var(--text-base);
}
.fb--block {
  width: 100%;
  height: 44px;
  font-size: var(--text-base);
}
.fb--row {
  position: relative;
  width: 112px;
  height: 40px;
  font-size: var(--text-sm);
}
/* 44px to the finger, 40px to the eye. */
.fb--row::before {
  content: '';
  position: absolute;
  inset: -3px 0;
}

/* Alert red, darkened just enough for white 16px text to read at 4.5:1. */
.fb--follow {
  background: color-mix(in srgb, var(--color-alert) 78%, var(--color-alert-dim));
  color: #fff;
}
/* A list of red buttons has no hero, so rows follow in grey. */
.fb--row.fb--follow { background: #2a2d33; }

.fb--following,
.fb--blocked { background: none; border-color: #3a3d42; }
.fb--row.fb--following { color: var(--text-secondary); }

.fb--unfollow {
  background: color-mix(in srgb, var(--color-alert) 10%, transparent);
  border-color: var(--color-alert);
  color: #ff8a8a;
}

@media (hover: hover) {
  .fb--follow:hover { background: color-mix(in srgb, var(--color-alert) 68%, var(--color-alert-dim)); }
  .fb--row.fb--follow:hover { background: #363a42; }
  .fb--blocked:hover { border-color: var(--text-muted); }
}

/* On a phone the profile's buttons share the bottom bar. */
@media (max-width: 1023px) {
  .fb--bar { flex: 1 1 auto; width: auto; height: 44px; }
}
</style>
