<template>
  <!-- data-seat is the seat contract flying cards and chat bubbles look up (utils/seatEl.ts). -->
  <button
    type="button"
    class="seat-chip"
    :class="[`seat-chip--${align}`, { 'is-turn': isTurn, 'is-out': isEliminated }]"
    :data-seat="seatTarget ? uid : undefined"
    :aria-label="ariaLabel"
    @click="$emit('open')"
  >
    <Avatar
      :uid="uid"
      :name="avatarName ?? name"
      :badge="badge"
      :points="badgePoints"
      :progress="badgeProgress"
      :state="avatarState"
      :size="avatarSize"
    />
    <span class="seat-chip-info">
      <span class="seat-chip-name">{{ name }}</span>
      <span v-if="badge" class="seat-chip-rank" :style="{ color: rankColor }">{{ badge.title }}</span>
      <span v-if="aim" class="seat-chip-count" :class="{ hostile: aim.hostile }">{{ aim.label }}</span>
      <span v-else-if="isEliminated" class="seat-chip-count is-out">OUT</span>
      <span v-else class="seat-chip-count">{{ cardCount }} INTEL</span>
    </span>
  </button>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import Avatar from '../Avatar.vue'
import { rankInk, type Badge as BadgeType, type Progress } from '../../utils/badges'

const props = withDefaults(defineProps<{
  uid: string
  name: string
  /** Your seat is labelled YOU; the avatar's initial still comes from your name. */
  avatarName?: string
  cardCount: number
  badge?: BadgeType
  badgePoints?: number
  badgeProgress?: Progress
  isTurn?: boolean
  isEliminated?: boolean
  isDisconnected?: boolean
  isSpeaking?: boolean
  /** Set while you aim a card at this seat. */
  aim?: { label: string; hostile: boolean } | null
  align?: 'left' | 'right'
  avatarSize?: number
  /** False in lists, so flying cards and chat bubbles never target a row in a sheet. */
  seatTarget?: boolean
}>(), { align: 'left', avatarSize: 32, aim: null, seatTarget: true })

defineEmits<{ open: [] }>()

const rankColor = computed(() => props.badge ? rankInk(props.badge.color) : undefined)

const avatarState = computed(() => {
  if (props.isEliminated) return 'out'
  if (props.isDisconnected) return 'disconnected'
  if (props.isSpeaking) return 'speaking'
  if (props.isTurn) return 'turn'
  return null
})

const ariaLabel = computed(() => {
  const parts = [props.name, props.isEliminated ? 'out' : `${props.cardCount} cards`]
  if (props.isTurn) parts.push('their turn')
  if (props.aim) parts.push(props.aim.label.toLowerCase())
  return parts.join(', ')
})
</script>

<style scoped>
.seat-chip {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  min-height: 44px;
  padding: 0;
  background: none;
  border: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.seat-chip--right {
  flex-direction: row-reverse;
  text-align: right;
}

.seat-chip-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.seat-chip--right .seat-chip-info {
  align-items: flex-end;
}

.seat-chip-name {
  font-family: var(--font-body);
  font-size: var(--text-sm);
  font-weight: 700;
  line-height: 1.1;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 120px;
}

.seat-chip.is-turn .seat-chip-name {
  color: var(--color-neon-blue);
}

.seat-chip-rank {
  font-family: var(--font-body);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.16em;
  line-height: 1.1;
  text-transform: uppercase;
  white-space: nowrap;
}

.seat-chip-count {
  font-family: var(--font-display);
  font-size: var(--text-xs);
  line-height: 14px;
  color: var(--color-hazard);
  white-space: nowrap;
}

.seat-chip-count.hostile,
.seat-chip-count.is-out {
  color: color-mix(in srgb, var(--color-alert) 85%, white);
}

.seat-chip.is-out {
  opacity: 0.6;
}

.seat-chip:focus-visible {
  outline: 2px solid var(--color-neon-blue);
  outline-offset: 4px;
  border-radius: var(--radius-sm);
}
</style>
