<template>
  <div class="cr-overlay" role="dialog" aria-modal="true" aria-labelledby="cr-stamp">
    <div class="cr-panel">
      <span class="cr-eyebrow">{{ eyebrow }}</span>
      <h2 id="cr-stamp" class="cr-stamp" :class="{ through }">{{ stamp }}</h2>
      <p class="cr-line">{{ line }}</p>

      <ol class="cr-table">
        <li v-for="(row, i) in ranked" :key="row.userId" :class="{ me: row.userId === myUserId, advances: i < advance }">
          <span class="cr-place">{{ i + 1 }}</span>
          <span class="cr-name">{{ row.userId === myUserId ? 'You' : nameOf(row.userId) }}</span>
          <span class="cr-points">{{ row.points.toLocaleString('en-US') }}</span>
        </li>
      </ol>

      <button type="button" class="cr-primary" @click="$emit('leave')">BACK TO LOBBY</button>
      <button type="button" class="cr-link" @click="$emit('see-cup')">See the cup</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { rankTable } from '@cupScoring'

const props = defineProps<{
  round: number
  table: number
  totals: { userId: string; points: number; wins: number }[]
  myUserId: string | null
  viewer: boolean
  names: Record<string, string>
}>()
defineEmits<{ leave: []; 'see-cup': [] }>()

const ROUND = ['', 'ROUND 1', 'SEMI-FINAL', 'FINAL']
/** Round 1 sends its top 2 through, the semi-final its winner. */
const advance = computed(() => (props.round === 1 ? 2 : props.round === 2 ? 1 : 0))
const left = computed(() => (props.round === 1 ? 20 : 4))
// totals arrive in seat order, best seed first: the last tie-break.
const ranked = computed(() => rankTable(props.totals, props.totals.map(t => t.userId)))
const myIndex = computed(() => ranked.value.findIndex(r => r.userId === props.myUserId))
const mine = computed(() => ranked.value[myIndex.value])
const through = computed(() => !props.viewer && myIndex.value >= 0 && myIndex.value < advance.value)
/** Round 1's third places become semi-final reserves (cup_finish_round). */
const firstReserve = computed(() => !props.viewer && props.round === 1 && myIndex.value === 2)

function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'
  return `${n}${s}`
}
function nameOf(id: string): string {
  return props.names[id] ?? 'Player'
}

const eyebrow = computed(() => `${ROUND[props.round]} · TABLE ${props.table}`)
const stamp = computed(() => {
  if (props.viewer || myIndex.value < 0) return 'DONE'
  if (props.round === 3) return ordinal(myIndex.value + 1).toUpperCase()
  if (firstReserve.value) return 'RESERVE'
  return through.value ? 'THROUGH' : 'OUT'
})
const line = computed(() => {
  if (props.viewer || !mine.value) {
    const names = ranked.value.slice(0, Math.max(1, advance.value)).map(r => nameOf(r.userId))
    return props.round === 3 ? `${names[0]} wins the final.` : `Through: ${names.join(' and ')}.`
  }
  const where = `${ordinal(myIndex.value + 1)} at table ${props.table} with ${mine.value.points.toLocaleString('en-US')} points.`
  if (props.round === 3) return `${where} That's the final.`
  if (firstReserve.value) return `${where} You're a reserve for the semi-finals: check in on the cup card tomorrow and take any seat a winner leaves empty.`
  if (!through.value) return where
  return props.round === 2 ? `${where} Your seat in the final is held.` : `${where} ${left.value} players left. Check in for the semi-finals on the cup card tomorrow.`
})
</script>

<style scoped>
.cr-overlay {
  position: fixed;
  inset: 0;
  /* Above the table's own layers (the quick-chat button sits at 2150-2500). */
  z-index: 2600;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding: var(--spacing-4);
  background: linear-gradient(180deg, rgba(10, 10, 11, 0.4) 0%, rgba(10, 10, 11, 0.94) 45%, var(--bg-concrete) 100%);
}

.cr-panel {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-3);
  width: 100%;
  max-width: 420px;
  padding-bottom: calc(var(--spacing-6) + env(safe-area-inset-bottom));
  font-family: var(--font-body);
  color: var(--text-primary);
}

.cr-eyebrow {
  font-size: var(--text-xs);
  font-weight: 600;
  letter-spacing: 0.12em;
  color: var(--text-secondary);
}

.cr-stamp {
  margin: 0;
  font-family: var(--font-display);
  font-size: var(--text-display);
  font-weight: 400;
  line-height: 1;
  letter-spacing: 0.02em;
  color: var(--text-primary);
}

.cr-stamp.through {
  color: var(--color-cup);
}

@media (prefers-reduced-motion: no-preference) {
  .cr-stamp {
    animation: cr-stamp var(--duration-strut) var(--ease-strut) both;
  }
}

@keyframes cr-stamp {
  from { opacity: 0; transform: scale(1.4) rotate(-4deg); }
  to { opacity: 1; transform: scale(1) rotate(-2deg); }
}

.cr-line {
  margin: 0;
  max-width: 340px;
  font-size: var(--text-base);
  line-height: 1.45;
  text-align: center;
  color: var(--text-secondary);
}

.cr-table {
  display: flex;
  flex-direction: column;
  width: 100%;
  margin: var(--spacing-2) 0;
  padding: 0;
  list-style: none;
  border-radius: var(--radius-lg);
  background: var(--surface-metal-dark);
  overflow: hidden;
}

.cr-table li {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  min-height: 44px;
  padding: 0 var(--spacing-4);
  font-size: var(--text-sm);
  color: var(--text-secondary);
  border-bottom: 1px solid var(--bg-concrete-light);
}

.cr-table li:last-child {
  border-bottom: none;
}

.cr-table li.advances {
  color: var(--text-primary);
}

.cr-table li.me {
  background: color-mix(in srgb, var(--color-cup) 9%, transparent);
  font-weight: 600;
}

.cr-place {
  width: 16px;
  color: var(--text-muted);
}

.cr-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cr-points {
  font-variant-numeric: tabular-nums;
  color: var(--color-cup);
}

.cr-primary {
  width: 100%;
  min-height: 48px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: var(--radius-md);
  background: var(--surface-metal);
  font-family: var(--font-display);
  font-size: var(--text-base);
  letter-spacing: 0.06em;
  color: var(--text-primary);
  cursor: pointer;
}

.cr-link {
  min-height: 44px;
  border: none;
  background: none;
  font-family: var(--font-body);
  font-size: var(--text-sm);
  color: var(--color-cup);
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}

.cr-primary:focus-visible,
.cr-link:focus-visible {
  outline: 2px solid var(--color-cup);
  outline-offset: 2px;
}
</style>
