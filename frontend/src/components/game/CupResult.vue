<template>
  <div class="cr-overlay" :class="{ podium: !!medal }" role="dialog" aria-modal="true" aria-labelledby="cr-stamp">
    <div class="cr-panel">
      <img v-if="medal" :src="medal" alt="" class="cr-medal" width="160" height="160" />
      <span class="cr-eyebrow">{{ eyebrow }}</span>
      <h2 id="cr-stamp" class="cr-stamp" :class="{ through, podium: !!medal }">{{ stamp }}</h2>
      <p class="cr-line">{{ line }}</p>

      <ol v-if="!medal" class="cr-table">
        <li v-for="(row, i) in ranked" :key="row.userId" :class="{ me: row.userId === myUserId, advances: i < advance }">
          <span class="cr-place">{{ i + 1 }}</span>
          <span class="cr-name">{{ row.userId === myUserId ? 'You' : nameOf(row.userId) }}</span>
          <span class="cr-points">{{ row.points.toLocaleString('en-US') }}</span>
        </li>
      </ol>

      <template v-if="prizeHours">
        <p v-if="boostEndsAt" class="cr-boost">2x points on until {{ boostEndsAt }}</p>
        <button v-else type="button" class="cr-start" :disabled="starting" @click="startBoost">
          {{ starting ? 'STARTING…' : `START MY ${prizeHours} HOURS OF 2X` }}
        </button>
        <p v-if="!boostEndsAt" class="cr-small">{{ startNote || 'Or start it any time in the next 14 days, from your inbox or your profile.' }}</p>
        <label class="cr-show">
          <span>Show it on my profile</span>
          <input type="checkbox" role="switch" :checked="showMedal" @change="toggleShow(($event.target as HTMLInputElement).checked)" />
        </label>
      </template>
      <button type="button" class="cr-primary" @click="$emit('leave')">BACK TO LOBBY</button>
      <button type="button" class="cr-link" @click="$emit('see-cup')">See the cup</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { rankTable } from '@cupScoring'
import { cupMedal, cupTime, TIER_BY_PLACE } from '../../utils/cup'
import { myPrizes, setMedalVisible, startCupBoost } from '../../composables/useCupPrizes'
import { useCup } from '../../composables/useCup'
import { track } from '../../utils/analytics'

const props = defineProps<{
  /** Absent from a Worker older than the prizes. */
  cupId?: number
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

/** 1, 2 or 3 in the final: the medal and the 2x prize. */
const podium = computed(() => (props.round === 3 && !props.viewer && myIndex.value >= 0 && myIndex.value < 3 ? myIndex.value + 1 : 0))
const medal = computed(() => (podium.value && props.cupId ? cupMedal(props.cupId, TIER_BY_PLACE[podium.value]!, true) : null))
const prizeHours = computed(() => (podium.value && props.cupId ? [0, 24, 12, 6][podium.value] : 0))
const { cup } = useCup()
/** Everyone in the qualifier race, for "You beat 1,434 players". */
const players = computed(() => (cup.value && cup.value.id === props.cupId ? cup.value.players : 0))
const showMedal = ref(true)
const starting = ref(false)
const boostEndsAt = ref('')
const startNote = ref('')

/** The table saves its result a moment after the last game, so the prize can lag the screen: try a few times. */
async function startBoost() {
  if (!props.cupId) return
  starting.value = true
  startNote.value = ''
  for (let i = 0; i < 4; i++) {
    const ends = await startCupBoost(props.cupId)
    if (ends) {
      boostEndsAt.value = cupTime(ends)
      track('cup_boost_started', { cup: props.cupId, place: podium.value, from: 'result' })
      break
    }
    await new Promise(r => setTimeout(r, 3000))
  }
  if (!boostEndsAt.value) startNote.value = "Couldn't start it yet. Try again from your profile in a minute."
  starting.value = false
}

/** The medal lands with the table's result, a moment after this screen: retry until it exists. */
async function toggleShow(show: boolean) {
  if (!props.cupId) return
  showMedal.value = show
  track('cup_medal_shown', { cup: props.cupId, show })
  for (let i = 0; i < 4; i++) {
    await setMedalVisible(props.cupId, show)
    if (myPrizes.value.some(p => p.cup_id === props.cupId)) break
    await new Promise(r => setTimeout(r, 3000))
  }
}

const PODIUM = ['', 'CHAMPION', '2ND PLACE', '3RD PLACE']
const eyebrow = computed(() => (medal.value ? PODIUM[podium.value]! : `${ROUND[props.round]} · TABLE ${props.table}`))
const stamp = computed(() => {
  if (medal.value) return `MERCY CUP #${props.cupId}`
  if (props.viewer || myIndex.value < 0) return 'DONE'
  if (props.round === 3) return ordinal(myIndex.value + 1).toUpperCase()
  if (firstReserve.value) return 'RESERVE'
  return through.value ? 'THROUGH' : 'OUT'
})
const line = computed(() => {
  if (medal.value) {
    const n = players.value
    const result = podium.value === 1
      ? (n > 1 ? `You beat ${(n - 1).toLocaleString('en-US')} players to win it.` : 'You won it.')
      : `You finished ${ordinal(podium.value)}${n > 1 ? ` of ${n.toLocaleString('en-US')} players` : ''}.`
    return `${result} The medal stays on your profile.`
  }
  if (props.viewer || !mine.value) {
    const names = ranked.value.slice(0, Math.max(1, advance.value)).map(r => nameOf(r.userId))
    return props.round === 3 ? `${names[0]} wins the final.` : `Through: ${names.join(' and ')}.`
  }
  const where = `${ordinal(myIndex.value + 1)} at table ${props.table} with ${mine.value.points.toLocaleString('en-US')} points.`
  if (props.round === 3) return podium.value ? where : `${where} You made the final.`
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
  align-items: flex-start;
  justify-content: center;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: var(--spacing-4);
  background: linear-gradient(180deg, rgba(10, 10, 11, 0.4) 0%, rgba(10, 10, 11, 0.94) 45%, var(--bg-concrete) 100%);
}

/* The medal reaches the top of the screen: cover the table bar behind it. */
.cr-overlay.podium {
  background: color-mix(in srgb, var(--bg-concrete) 96%, transparent);
}

.cr-panel {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-3);
  width: 100%;
  max-width: 420px;
  /* Sits at the bottom when it fits, scrolls from the top when it doesn't. */
  margin-top: auto;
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

.cr-stamp.podium {
  font-size: var(--text-3xl);
}

.cr-show {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  min-height: 52px;
  padding-top: var(--spacing-2);
  border-top: 1px solid var(--bg-concrete-light);
  font-size: var(--text-sm);
  color: var(--text-primary);
  cursor: pointer;
}

.cr-show input {
  appearance: none;
  position: relative;
  flex-shrink: 0;
  width: 44px;
  height: 26px;
  margin: 0;
  border-radius: var(--radius-pill);
  background: var(--surface-metal);
  cursor: pointer;
  transition: background-color 150ms ease-out;
}

.cr-show input::after {
  content: '';
  position: absolute;
  top: 3px;
  left: 3px;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--text-primary);
  transition: translate 150ms ease-out;
}

.cr-show input:checked {
  background: var(--color-cup-dim);
}

.cr-show input:checked::after {
  translate: 18px 0;
}

.cr-show input:focus-visible {
  outline: 2px solid var(--color-cup);
  outline-offset: 2px;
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

.cr-medal {
  width: 160px;
  height: 160px;
  object-fit: contain;
}

@media (max-height: 740px) {
  .cr-medal {
    width: 112px;
    height: 112px;
  }
}

@media (prefers-reduced-motion: no-preference) {
  .cr-medal {
    animation: cr-medal 700ms var(--ease-strut) both;
  }
}

@keyframes cr-medal {
  from { opacity: 0; transform: translateY(12px) scale(0.8); filter: blur(4px); }
  to { opacity: 1; transform: none; filter: none; }
}

.cr-start {
  width: 100%;
  min-height: 52px;
  border: none;
  border-radius: var(--radius-md);
  background: var(--color-cup);
  font-family: var(--font-display);
  font-size: var(--text-lg);
  letter-spacing: 0.06em;
  color: var(--bg-concrete);
  cursor: pointer;
}

.cr-start:disabled {
  opacity: 0.6;
  cursor: default;
}

.cr-boost {
  margin: 0;
  font-size: var(--text-base);
  font-weight: 600;
  color: var(--color-cup);
}

.cr-small {
  margin: 0;
  font-size: var(--text-xs);
  text-align: center;
  color: var(--text-muted);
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

.cr-start:focus-visible,
.cr-primary:focus-visible,
.cr-link:focus-visible {
  outline: 2px solid var(--color-cup);
  outline-offset: 2px;
}
</style>
