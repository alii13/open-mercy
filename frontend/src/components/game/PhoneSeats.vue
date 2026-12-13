<template>
  <!-- Your two neighbours, docked to the screen edges just above your hand.
       The seats never move: on a Reverse only the arrow changes sides. -->
  <div class="phone-seats">
    <div
      v-for="side in sides"
      :key="side"
      class="seat-tab"
      :class="[`seat-tab--${side}`, {
        'is-next': nextSide === side,
        'is-aimed': aimFor(side),
        hostile: aimFor(side)?.hostile,
      }]"
    >
      <template v-if="seat(side)">
        <SeatChip
          v-bind="seat(side)!"
          :align="side"
          :aim="aimFor(side)"
          @open="$emit('open', seat(side)!.uid)"
        />
        <Transition :name="`cue-${side}`">
          <span v-if="nextSide === side" class="seat-cue" aria-hidden="true">
            <ChevronsRight v-if="side === 'right'" :size="16" :stroke-width="2" />
            <ChevronsLeft v-else :size="16" :stroke-width="2" />
          </span>
        </Transition>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ChevronsLeft, ChevronsRight } from 'lucide-vue-next'
import SeatChip from './SeatChip.vue'
import type { Badge as BadgeType, Progress } from '../../utils/badges'

export interface Seat {
  uid: string
  name: string
  avatarName?: string
  cardCount: number
  badge?: BadgeType
  badgePoints?: number
  badgeProgress?: Progress
  isTurn?: boolean
  isEliminated?: boolean
  isDisconnected?: boolean
  isSpeaking?: boolean
}

const props = defineProps<{
  left: Seat | null
  right: Seat | null
  nextSide: 'left' | 'right'
  aim: { targetId: string; label: string; hostile: boolean } | null
}>()

defineEmits<{ open: [uid: string] }>()

const sides = ['left', 'right'] as const

function seat(side: 'left' | 'right'): Seat | null {
  return side === 'left' ? props.left : props.right
}

function aimFor(side: 'left' | 'right') {
  const s = seat(side)
  return s && props.aim?.targetId === s.uid ? { label: props.aim.label, hostile: props.aim.hostile } : null
}
</script>

<style scoped>
.phone-seats {
  position: absolute;
  left: 0;
  right: 0;
  bottom: calc(100% + var(--spacing-3));
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  gap: var(--spacing-3);
  pointer-events: none;
}

.seat-tab {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
  min-width: 0;
  height: 58px;
  padding: 0 var(--spacing-3) 0 var(--spacing-3);
  background: var(--surface-metal-dark);
  border: 1px solid rgba(255, 255, 255, 0.1);
  pointer-events: auto;
  opacity: 0.72;
  transition:
    opacity var(--duration-soft) var(--ease-soft),
    border-color var(--duration-snap) var(--ease-snap);
}

.seat-tab:empty {
  visibility: hidden;
}

.seat-tab--left {
  border-left: none;
  border-radius: 0 var(--radius-pill) var(--radius-pill) 0;
}

.seat-tab--right {
  flex-direction: row-reverse;
  border-right: none;
  border-radius: var(--radius-pill) 0 0 var(--radius-pill);
}

.seat-tab.is-next,
.seat-tab.is-aimed {
  opacity: 1;
}

.seat-tab.is-aimed.hostile {
  border-color: var(--color-alert);
}

.seat-cue {
  display: flex;
  color: var(--text-primary);
}

.seat-tab.hostile .seat-cue {
  color: color-mix(in srgb, var(--color-alert) 85%, white);
}

/* The arrow enters from the middle of the screen, so a Reverse reads as the
   arrow crossing over to the other seat. */
.cue-right-enter-active,
.cue-left-enter-active {
  transition: transform var(--duration-soft) var(--ease-strut), opacity var(--duration-soft) var(--ease-strut);
}
.cue-right-leave-active,
.cue-left-leave-active {
  transition: opacity var(--duration-snap) var(--ease-snap);
}
.cue-right-enter-from { transform: translateX(-120px); opacity: 0; }
.cue-left-enter-from { transform: translateX(120px); opacity: 0; }
.cue-right-leave-to,
.cue-left-leave-to { opacity: 0; }

@media (prefers-reduced-motion: reduce) {
  .cue-right-enter-active,
  .cue-left-enter-active,
  .cue-right-leave-active,
  .cue-left-leave-active { transition: none; }
}
</style>
