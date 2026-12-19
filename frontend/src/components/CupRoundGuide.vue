<template>
  <section class="crg" :aria-label="`How the ${info.name.toLowerCase()} works`">
    <header class="crg-head">
      <span class="crg-eyebrow">{{ info.name }} · {{ weekday }}</span>
      <h3 class="crg-title">{{ info.title }}</h3>
    </header>

    <div class="crg-field">
      <p class="crg-count"><strong>{{ info.players }}</strong> players · {{ info.tables }} · 3 games</p>
      <div class="crg-tables" aria-hidden="true">
        <span v-for="t in info.tableCount" :key="t" class="crg-table">
          <span v-for="s in info.seats" :key="s" class="crg-seat" :class="{ through: s <= info.through }"></span>
        </span>
      </div>
      <p class="crg-result">{{ info.result }}</p>
    </div>

    <div class="crg-block">
      <p class="crg-label">In your time ({{ offset }})</p>
      <ol class="crg-steps">
        <li v-for="(s, i) in steps" :key="s.title" class="crg-step">
          <span class="crg-when">
            <span class="crg-local" :class="{ first: i === 0 }">{{ s.when }}</span>
            <span v-if="s.utc" class="crg-utc">{{ s.utc }}</span>
          </span>
          <span class="crg-what">
            <span class="crg-step-title">{{ s.title }}</span>
            <span class="crg-body">{{ s.body }}</span>
          </span>
        </li>
      </ol>
      <p class="crg-rule">
        <Timer :size="14" :stroke-width="2" aria-hidden="true" />
        Every turn has 2 minutes. Run out the clock 3 turns in a row and you are out of that game.
      </p>
    </div>

    <div v-if="round === 3" class="crg-block">
      <p class="crg-label">What they win</p>
      <ul class="crg-prizes">
        <li v-for="p in prizes" :key="p.place" class="crg-prize">
          <img v-if="p.img" :src="p.img" alt="" width="24" height="24" />
          <span class="crg-place" :class="{ first: p.place === '1ST' }">{{ p.place }}</span>
          {{ p.text }}
        </li>
      </ul>
      <p class="crg-body">The 2x points don't start on their own. Tap START MY 2X on your profile when you want them, any time in the next 14 days.</p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { Timer } from 'lucide-vue-next'
import { cupMedal, utcLabel, utcTime, type MedalTier } from '../utils/cup'

const props = defineProps<{ round: 1 | 2 | 3; startsAt: string; cupId: number }>()

const MIN = 60_000

const ROUNDS = {
    1: { name: 'Round 1', title: 'The top 2 at every table go through', players: 50, tables: '10 tables of 5', tableCount: 10, seats: 5, through: 2, result: '20 go through' },
    2: { name: 'Semi-final', title: 'The winner of each table goes through', players: 20, tables: '4 tables of 5', tableCount: 4, seats: 5, through: 1, result: '4 go through' },
    3: { name: 'Final', title: 'Most points after 3 games wins the cup', players: 4, tables: '1 table', tableCount: 1, seats: 4, through: 1, result: '1 champion' },
} as const

const info = computed(() => ROUNDS[props.round])
const start = computed(() => Date.parse(props.startsAt))

/** The viewer's clock time, with the day when it falls on a different day from the round's start (check-in before midnight, say). */
const local = (ms: number) => {
    const at = new Date(ms)
    const otherDay = at.toDateString() !== new Date(start.value).toDateString()
    return new Intl.DateTimeFormat(undefined, { weekday: otherDay ? 'short' : undefined, hour: 'numeric', minute: '2-digit' }).format(at)
}
const utc = (ms: number) => utcTime(new Date(ms).toISOString())

const weekday = computed(() => new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(new Date(start.value)))
const offset = computed(() => utcLabel(new Date(start.value).getTimezoneOffset()))

const steps = computed(() => {
    const s = start.value
    const done = { when: `About ${local(s + 40 * MIN)}`, utc: utc(s + 40 * MIN), title: '3 games done' }
    if (props.round === 3) {
        return [
            { when: `About ${local(s)}`, utc: utc(s), title: 'No check-in', body: 'The final starts as soon as the last semi-final ends. Tap GO TO MY TABLE on the Mercy Cup card.' },
            { when: 'Right after', utc: '', title: 'Your table deals', body: 'As soon as all 4 are in, or after 3 minutes without the missing.' },
            { ...done, body: 'Points from all 3 games add up. Most points wins.' },
        ]
    }
    const first = props.round === 1
    return [
        { when: local(s - 30 * MIN), utc: utc(s - 30 * MIN), title: 'Check-in opens', body: first ? 'Tap CHECK IN on the gold Mercy Cup card on the home page.' : 'For the 20 who went through in round 1. Tap CHECK IN on the gold Mercy Cup card.' },
        { when: local(s), utc: utc(s), title: 'Tables are dealt', body: `Check in by ${local(s)} to keep your seat.${first ? ' Empty seats go to reserves.' : ''} Tap GO TO MY TABLE.` },
        { when: `By ${local(s + 3 * MIN)}`, utc: utc(s + 3 * MIN), title: 'Your table deals', body: 'As soon as all 5 are in, or after 3 minutes without the missing.' },
        { ...done, body: first ? 'Points from all 3 games add up. The top 2 at your table go through.' : 'Points from all 3 games add up. The player with the most points at your table goes through.' },
    ]
})

const medal = (tier: MedalTier) => cupMedal(props.cupId, tier) ?? cupMedal(1, tier)
const prizes = computed(() => [
    { place: '1ST', img: medal('gold'), text: 'Gold medal and 24 hours of 2x points' },
    { place: '2ND', img: medal('silver'), text: 'Silver medal and 12 hours of 2x points' },
    { place: '3RD', img: medal('bronze'), text: 'Bronze medal and 6 hours of 2x points' },
])
</script>

<style scoped>
.crg {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-6);
  padding: var(--spacing-6);
  border: 1px solid color-mix(in srgb, var(--color-cup) 24%, transparent);
  border-radius: var(--radius-lg);
  background:
    radial-gradient(100% 50% at 50% 0%, color-mix(in srgb, var(--color-cup) 7%, transparent), transparent 70%),
    var(--surface-metal-dark);
}

.crg-head {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
}

.crg-eyebrow,
.crg-label {
  margin: 0;
  font-size: var(--text-xs);
  font-weight: 600;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--text-muted);
}

.crg-title {
  margin: 0;
  font-family: var(--font-display);
  font-size: var(--text-2xl);
  font-weight: 400;
  line-height: 1.2;
  color: var(--text-primary);
}

.crg-field {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-3);
  padding: var(--spacing-4);
  border: 1px solid color-mix(in srgb, var(--color-cup) 35%, transparent);
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--color-cup) 6%, transparent);
}

.crg-count {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--text-secondary);
}

.crg-count strong {
  margin-right: var(--spacing-1);
  font-family: var(--font-display);
  font-size: var(--text-2xl);
  font-weight: 400;
  color: var(--color-cup);
  font-variant-numeric: tabular-nums;
}

.crg-tables {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.crg-table {
  display: inline-flex;
  gap: 3px;
  padding: 4px 5px;
  border-radius: var(--radius-sm);
  background: var(--surface-metal);
}

.crg-seat {
  width: 6px;
  height: 6px;
  border-radius: var(--radius-pill);
  background: #3a3d42;
}

.crg-seat.through {
  background: var(--color-cup);
}

.crg-result {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-primary);
}

.crg-block {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
}

.crg-steps,
.crg-prizes {
  margin: 0;
  padding: 0;
  list-style: none;
}

.crg-step {
  display: flex;
  gap: var(--spacing-4);
  padding: var(--spacing-3) 0;
  border-top: 1px solid var(--surface-metal);
}

.crg-when {
  flex: 0 0 7.5rem;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.crg-local {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-primary);
  font-variant-numeric: tabular-nums;
}

.crg-local.first {
  color: var(--color-cup);
}

.crg-utc {
  font-size: var(--text-xs);
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.crg-what {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.crg-step-title {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-primary);
}

.crg-body {
  margin: 0;
  font-size: var(--text-sm);
  line-height: 1.45;
  color: var(--text-secondary);
}

.crg-rule {
  display: flex;
  align-items: flex-start;
  gap: var(--spacing-2);
  margin: 0;
  padding-top: var(--spacing-3);
  border-top: 1px solid var(--surface-metal);
  font-size: var(--text-sm);
  line-height: 1.45;
  color: var(--text-secondary);
}

.crg-rule svg {
  flex-shrink: 0;
  margin-top: 3px;
  color: var(--text-muted);
}

.crg-prize {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  padding: var(--spacing-2) 0;
  border-top: 1px solid var(--surface-metal);
  font-size: var(--text-sm);
  color: var(--text-primary);
}

.crg-place {
  flex: 0 0 2.25rem;
  font-size: var(--text-xs);
  font-weight: 600;
  letter-spacing: 0.08em;
  color: var(--text-secondary);
}

.crg-place.first {
  color: var(--color-cup);
}

@media (max-width: 480px) {
  .crg {
    padding: var(--spacing-4);
  }

  .crg-step {
    gap: var(--spacing-3);
  }

  .crg-when {
    flex-basis: 7rem;
  }
}
</style>
