<template>
  <Teleport to="body">
    <Transition name="turn-order">
      <div v-if="open" class="turn-order-overlay" :class="{ wide }" @pointerdown.self="$emit('close')" @keydown.esc="$emit('close')">
        <div
          ref="panelEl"
          class="turn-order"
          role="dialog"
          aria-modal="true"
          aria-labelledby="turn-order-title"
          tabindex="-1"
          :style="panelStyle"
        >
          <span class="turn-order-grabber" aria-hidden="true"></span>
          <header class="turn-order-head">
            <h2 id="turn-order-title" class="turn-order-title">Turn order from you</h2>
            <span class="turn-order-meta">{{ direction === 1 ? 'CW' : 'CCW' }} · {{ rows.length }} players</span>
          </header>
          <ol class="turn-order-rows">
            <li v-for="(row, i) in rows" :key="row.uid" class="turn-order-row" :class="{ 'is-you': i === 0 }">
              <span class="turn-order-step">{{ i === 0 ? '' : i }}</span>
              <SeatChip v-bind="row" class="turn-order-chip" @open="$emit('pick', row.uid)" />
            </li>
          </ol>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import SeatChip from './SeatChip.vue'
import type { Seat } from './PhoneSeats.vue'

const props = defineProps<{
  open: boolean
  /** You first, then everyone in the order they play after you. */
  rows: Seat[]
  direction: 1 | -1
  /** Desktop opens as a panel under the +N pill; phones get a bottom sheet. */
  wide: boolean
  anchor: DOMRect | null
}>()

defineEmits<{ close: []; pick: [uid: string] }>()

const panelEl = ref<HTMLElement | null>(null)

const panelStyle = computed(() => {
  if (!props.wide || !props.anchor) return undefined
  return { top: `${props.anchor.bottom + 10}px`, right: `${Math.max(16, window.innerWidth - props.anchor.right)}px` }
})

watch(() => props.open, async (isOpen) => {
  if (!isOpen) return
  await nextTick()
  panelEl.value?.focus()
})
</script>

<style scoped>
.turn-order-overlay {
  position: fixed;
  inset: 0;
  /* Above the quick-chat button and panel (2150-2500), which sit over the table. */
  z-index: 2600;
  display: flex;
  align-items: flex-end;
  background: rgba(0, 0, 0, 0.6);
}

.turn-order-overlay.wide {
  display: block;
  background: transparent;
}

.turn-order {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-height: 70vh;
  padding: var(--spacing-3) var(--spacing-2) calc(var(--spacing-4) + env(safe-area-inset-bottom));
  background: #121416;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-bottom: none;
  border-radius: 20px 20px 0 0;
  color: var(--text-primary);
  font-family: var(--font-body);
  outline: none;
}

.wide .turn-order {
  position: fixed;
  width: 380px;
  max-height: min(560px, calc(100vh - 120px));
  padding: var(--spacing-4) var(--spacing-2) var(--spacing-2);
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: var(--radius-lg);
  box-shadow: 0 18px 40px rgba(0, 0, 0, 0.6);
}

.turn-order-grabber {
  align-self: center;
  width: 40px;
  height: 4px;
  margin-bottom: var(--spacing-3);
  border-radius: 2px;
  background: rgba(255, 255, 255, 0.18);
}

.wide .turn-order-grabber {
  display: none;
}

.turn-order-head {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  padding: 0 var(--spacing-3) var(--spacing-3);
}

.turn-order-title,
.turn-order-meta {
  margin: 0;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--text-muted);
}

.turn-order-rows {
  margin: 0;
  padding: 0;
  list-style: none;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.turn-order-row {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  min-height: 52px;
  padding: 0 var(--spacing-3);
  border-radius: var(--radius-md);
}

/* You stay pinned while the rest of a big table scrolls under you. */
.turn-order-row.is-you {
  position: sticky;
  top: 0;
  z-index: 1;
  background: #1c1f22;
}

.turn-order-step {
  flex-shrink: 0;
  width: 20px;
  text-align: right;
  font-size: var(--text-xs);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
}

.turn-order-chip {
  flex: 1;
  min-width: 0;
}

.turn-order-chip :deep(.seat-chip-info) {
  flex: 1;
  display: grid;
  grid-template-columns: 1fr auto;
  grid-template-rows: auto auto;
  column-gap: var(--spacing-3);
}

.turn-order-chip :deep(.seat-chip-count) {
  grid-column: 2;
  grid-row: 1 / span 2;
  align-self: center;
  font-size: var(--text-sm);
}

.turn-order-enter-active { transition: opacity var(--duration-soft) var(--ease-strut); }
.turn-order-leave-active { transition: opacity var(--duration-snap) var(--ease-snap); }
.turn-order-enter-active .turn-order { transition: transform var(--duration-soft) var(--ease-strut); }
.turn-order-leave-active .turn-order { transition: transform var(--duration-snap) var(--ease-snap); }
.turn-order-enter-from,
.turn-order-leave-to { opacity: 0; }
.turn-order-overlay:not(.wide).turn-order-enter-from .turn-order,
.turn-order-overlay:not(.wide).turn-order-leave-to .turn-order { transform: translateY(40px); }
.wide.turn-order-enter-from .turn-order,
.wide.turn-order-leave-to .turn-order { transform: translateY(-6px); }

@media (prefers-reduced-motion: reduce) {
  .turn-order-enter-active,
  .turn-order-leave-active,
  .turn-order-enter-active .turn-order,
  .turn-order-leave-active .turn-order { transition: none; }
}
</style>
