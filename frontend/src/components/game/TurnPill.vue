<template>
  <!-- Phone header: whoever's turn it is (you, on yours), then +N for everyone else. -->
  <div class="turn-pill">
    <SeatChip v-if="seat" v-bind="seat" :avatar-size="30" @open="$emit('open', seat.uid)" />
    <span class="turn-pill-rule" aria-hidden="true"></span>
    <button
      type="button"
      class="turn-pill-more"
      data-seat="more"
      :aria-expanded="tableOpen"
      :aria-label="`Show all ${others + 1} players in turn order`"
      @click="$emit('table')"
    >
      +{{ others }}
      <ChevronUp v-if="tableOpen" :size="14" :stroke-width="2" aria-hidden="true" />
      <ChevronDown v-else :size="14" :stroke-width="2" aria-hidden="true" />
    </button>
  </div>
</template>

<script setup lang="ts">
import { ChevronDown, ChevronUp } from 'lucide-vue-next'
import SeatChip from './SeatChip.vue'
import type { Seat } from './PhoneSeats.vue'

defineProps<{
  seat: Seat | null
  /** Everyone not shown in the pill. */
  others: number
  tableOpen: boolean
}>()

defineEmits<{ open: [uid: string]; table: [] }>()
</script>

<style scoped>
.turn-pill {
  display: flex;
  align-items: center;
  gap: var(--spacing-1);
  min-width: 0;
  height: 48px;
  padding: 0 var(--spacing-1) 0 var(--spacing-2);
  background: rgba(0, 0, 0, 0.4);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: var(--radius-pill);
}

.turn-pill :deep(.seat-chip) {
  min-width: 0;
  padding-right: var(--spacing-2);
}

.turn-pill-rule {
  flex-shrink: 0;
  width: 1px;
  height: 24px;
  background: rgba(255, 255, 255, 0.14);
}

.turn-pill-more {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
  min-width: 44px;
  height: 44px;
  padding: 0 var(--spacing-2) 0 var(--spacing-3);
  background: none;
  border: none;
  border-radius: var(--radius-pill);
  color: var(--text-primary);
  font-family: var(--font-body);
  font-size: var(--text-sm);
  font-weight: 700;
  cursor: pointer;
}

.turn-pill-more:focus-visible {
  outline: 2px solid var(--color-neon-blue);
  outline-offset: -2px;
}
</style>
