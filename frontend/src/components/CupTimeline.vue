<template>
  <ol class="ctl">
    <li v-for="m in shown" :key="`${m.kind}-${m.at}-${m.user_id ?? ''}`">
      <component
        :is="m.share_code ? 'button' : 'div'"
        :type="m.share_code ? 'button' : undefined"
        class="ctl-row"
        :class="{ clickable: !!m.share_code }"
        @click="m.share_code && navigate({ name: 'profile', code: m.share_code })"
      >
        <Avatar
          v-if="m.user_id"
          v-profile-card="{ code: m.share_code, id: m.user_id, name: m.username ?? '' }"
          :uid="m.user_id"
          :name="m.username ?? '?'"
          :badge="badgeFor?.(m.user_id)?.badge"
          :points="badgeFor?.(m.user_id)?.points"
          :progress="badgeFor?.(m.user_id)?.progress"
          :size="28"
          class="ctl-avatar"
        />
        <span v-else class="ctl-bar" aria-hidden="true"><ArrowUp :size="14" :stroke-width="2" /></span>
        <span class="ctl-text" :class="{ wrap }">
          <b v-if="line(m).name" v-profile-card="{ code: m.share_code, id: m.user_id, name: m.username ?? '' }" class="ctl-name">{{ line(m).name }}</b>
          {{ line(m).text }}
        </span>
        <span class="ctl-tag" :class="`ctl-tag--${m.kind}`">{{ line(m).tag }}</span>
        <span class="ctl-ago">{{ momentAgo(m.at, now) }}</span>
        <ChevronRight v-if="chevrons" :size="14" :stroke-width="2" class="ctl-go" :class="{ hidden: !m.share_code }" aria-hidden="true" />
      </component>
    </li>
  </ol>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { ArrowUp, ChevronRight } from 'lucide-vue-next'
import Avatar from './Avatar.vue'
import { vProfileCard } from '../composables/useProfileCard'
import { cupMomentText, momentAgo, type CupMoment } from '../utils/cup'
import { navigate } from '../utils/routes'
import type { Badge, Progress } from '../utils/badges'

const props = withDefaults(defineProps<{
  moments: CupMoment[]
  limit?: number
  now: number
  badgeFor?: (uid: string) => { badge: Badge; points: number; progress: Progress } | undefined
  /** The full list wraps long lines and marks rows that open a profile. */
  wrap?: boolean
  chevrons?: boolean
}>(), { limit: 5, wrap: false, chevrons: false })

const shown = computed(() => props.moments.slice(0, props.limit))
const line = (m: CupMoment) => cupMomentText(m)
</script>

<style scoped>
.ctl {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.ctl-row {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  width: 100%;
  min-height: 44px;
  padding: var(--spacing-1) 0;
  background: none;
  border: none;
  color: inherit;
  font: inherit;
  text-align: left;
}

.ctl-row.clickable {
  cursor: pointer;
}

.ctl-row.clickable:focus-visible {
  outline: 2px solid var(--color-cup);
  outline-offset: 2px;
  border-radius: var(--radius-sm);
}

.ctl-avatar {
  flex-shrink: 0;
}

.ctl-bar {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, var(--color-cup) 14%, transparent);
  color: var(--color-cup);
}

.ctl-text {
  flex: 1;
  min-width: 0;
  font-size: var(--text-sm);
  line-height: 1.35;
  color: var(--text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ctl-text.wrap {
  white-space: normal;
}

.ctl-name {
  font-weight: 700;
  color: var(--text-primary);
}

.ctl-tag {
  flex-shrink: 0;
  padding: 2px var(--spacing-2);
  border-radius: var(--radius-sm);
  font-size: var(--text-xs);
  font-weight: 700;
  letter-spacing: 0.12em;
  background: color-mix(in srgb, var(--color-neon-green) 14%, transparent);
  color: color-mix(in srgb, var(--color-neon-green) 85%, white);
}

.ctl-tag--lead,
.ctl-tag--bar {
  background: color-mix(in srgb, var(--color-cup) 14%, transparent);
  color: var(--color-cup);
}

.ctl-tag--full {
  background: rgba(255, 255, 255, 0.08);
  color: var(--text-secondary);
}

/* Wide enough for "59m ago" and "just now", so the tags beside it stay in one column. */
.ctl-ago {
  flex-shrink: 0;
  min-width: 3.5rem;
  white-space: nowrap;
  text-align: right;
  font-size: var(--text-xs);
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.ctl-go {
  flex-shrink: 0;
  color: var(--text-secondary);
}

.ctl-go.hidden {
  visibility: hidden;
}
</style>
