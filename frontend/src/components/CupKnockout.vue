<template>
  <section class="ck" aria-label="The knockout">
    <div class="ck-stages" role="tablist">
      <button
        v-for="s in stages"
        :key="s.round"
        type="button"
        role="tab"
        class="ck-stage"
        :class="{ active: stage === s.round }"
        :aria-selected="stage === s.round"
        @click="stage = s.round"
      >
        <span class="ck-stage-name">{{ s.name }}</span>
        <span class="ck-stage-state">{{ s.state }}</span>
      </button>
    </div>

    <p v-if="movedNote" class="ck-moved">
      <Clock :size="14" :stroke-width="2" aria-hidden="true" />
      {{ movedNote }}
    </p>

    <CupRoundGuide v-if="!tables.length && guideRound" :key="stage" :round="stage" :starts-at="guideRound.starts_at" :cup-id="cup?.id ?? 1" />
    <p v-else-if="!tables.length" class="ck-empty">{{ emptyLine }}</p>

    <article
      v-for="t in tables"
      :key="t.room_code"
      class="ck-table"
      :class="{ done: t.done }"
    >
      <header class="ck-head">
        <span class="ck-name">TABLE {{ t.table_no }}</span>
        <span class="ck-game">{{ t.done ? 'Finished' : t.playing ? `Game ${t.game} of 3` : 'Dealing soon' }}</span>
        <span v-if="t.watching > 0" class="ck-watching"><span class="ck-dot" aria-hidden="true"></span>{{ t.watching.toLocaleString('en-US') }} watching</span>
      </header>

      <ol class="ck-players">
        <template v-for="(p, i) in t.players" :key="p.user_id">
          <li v-if="i === advance && !t.done && advance > 0" class="ck-cut" aria-hidden="true">
            <span>{{ advance === 2 ? 'TOP 2 GO THROUGH' : 'THE WINNER GOES THROUGH' }}</span>
          </li>
          <li
            class="ck-row"
            :class="{ lead: i === 0 && t.playing, through: t.done && i < advance, clickable: !!p.share_code }"
            :role="p.share_code ? 'button' : undefined"
            :tabindex="p.share_code ? 0 : undefined"
            @click="openProfile(p.share_code)"
            @keydown.enter="openProfile(p.share_code)"
          >
            <span class="ck-rank">{{ i + 1 }}</span>
            <BadgedName
              :code="p.share_code"
              :uid="p.user_id"
              :name="p.username"
              :badge="badges[p.user_id]?.badge"
              :points="badges[p.user_id]?.points"
              :progress="badges[p.user_id]?.progress"
              class="ck-ident"
            />
            <span v-if="flagEmoji(p.country)" class="ck-flag">{{ flagEmoji(p.country) }}</span>
            <span v-if="i === 0 && t.playing" class="ck-lead">LEADS</span>
            <span class="ck-points">{{ p.points.toLocaleString('en-US') }}</span>
          </li>
        </template>
      </ol>

      <footer class="ck-foot">
        <span v-if="t.crowd" class="ck-crowd">Crowd backs <strong>{{ t.crowd.name }}</strong> · {{ t.crowd.pct }}%</span>
        <span v-else-if="t.done" class="ck-crowd">Through: {{ t.through }}</span>
        <span v-else class="ck-crowd">{{ t.votingOpen ? 'Voting is open' : '' }}</span>
        <button v-if="!t.done" type="button" class="ck-watch" @click="watch(t.room_code)">
          {{ t.votingOpen ? 'Watch and vote' : 'Watch' }} <ChevronRight :size="14" :stroke-width="2" aria-hidden="true" />
        </button>
      </footer>
    </article>
  </section>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch as watchEffect } from 'vue'
import { ChevronRight, Clock } from 'lucide-vue-next'
import BadgedName from './BadgedName.vue'
import CupRoundGuide from './CupRoundGuide.vue'
import { loadKnockoutBoard, pollCupLive, useCup } from '../composables/useCup'
import { useBadges } from '../composables/useBadges'
import { flagEmoji } from '../utils/country'
import { CUP_MOVED_NOTE, goesThrough, utcTime, liveRound, type KnockoutBoard } from '../utils/cup'
import { navigate } from '../utils/routes'
import { track } from '../utils/analytics'

const props = defineProps<{ board: KnockoutBoard }>()

const { live, cup } = useCup()
const { badges, fetchBadges } = useBadges()
const stage = ref<1 | 2 | 3>(liveRound(props.board))
const advance = computed(() => goesThrough(stage.value, props.board.tables.filter(t => t.round === stage.value).length))

/** Until the semi-final is dealt, a schedule change stays in view on every tab. */
const movedNote = computed(() => {
    const semi = props.board.rounds.find(r => r.round === 2)
    return semi && !semi.seated && cup.value ? CUP_MOVED_NOTE[cup.value.id] ?? null : null
})

const NAMES = { 1: 'Round 1', 2: 'Semi-final', 3: 'Final' } as const
const COUNTS = { 1: '50 to 20', 2: '20 to 4', 3: '4 to 1' } as const
const stages = computed(() => ([1, 2, 3] as const).map(round => {
    const r = props.board.rounds.find(x => x.round === round)
    // The final starts when the last semi-final ends, so its time is only a guide.
    const at = r ? new Date(r.starts_at) : null
    const time = at ? `${new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(at)} ${round === 3 ? 'about ' : ''}${new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(at)} · ${utcTime(r!.starts_at)}` : ''
    const state = r?.finished ? `${COUNTS[round]} · done` : r?.seated ? `${COUNTS[round]} · live` : time
    return { round, name: NAMES[round], state }
}))

/** Before a round is dealt, its tab explains the round. */
const guideRound = computed(() => {
    const r = props.board.rounds.find(x => x.round === stage.value)
    return r && !r.seated && !r.finished ? r : null
})

const emptyLine = computed(() => {
    const r = props.board.rounds.find(x => x.round === stage.value)
    if (!r) return 'The knockout starts after the qualifier closes.'
    return r.seated || r.finished ? 'Nobody checked in for this round.' : 'The tables are dealt when check-in closes.'
})

const tables = computed(() => props.board.tables.filter(t => t.round === stage.value).map(t => {
    const l = live.value[t.room_code]
    const done = t.finished || !!l?.done
    // Live totals while the table plays; the saved result once it is done.
    const players = t.players.map(p => {
        const lt = l?.totals.find(x => x.userId === p.user_id)
        return { ...p, points: done && p.points !== null ? p.points : lt?.points ?? p.points ?? 0, wins: lt?.wins ?? p.wins ?? 0 }
    }).sort((a, b) => (a.place ?? 99) - (b.place ?? 99) || b.points - a.points || b.wins - a.wins || a.seed - b.seed)
    const votes = l?.votes ?? {}
    const total = Object.values(votes).reduce((a, b) => a + b, 0)
    const top = Object.entries(votes).sort((a, b) => b[1] - a[1])[0]
    const crowd = top && total > 0 ? { name: t.players.find(p => p.user_id === top[0])?.username ?? 'Player', pct: Math.round((top[1] / total) * 100) } : null
    return {
        ...t,
        done,
        players,
        playing: !!l?.playing,
        game: l?.game ?? 1,
        watching: l?.watching ?? 0,
        votingOpen: !!l?.votingOpen,
        crowd,
        through: players.slice(0, Math.max(1, advance.value)).map(p => p.username).join(' and '),
    }
}))

watchEffect(() => props.board.tables.flatMap(t => t.players.map(p => p.user_id)), (ids) => {
    if (ids.length) void fetchBadges(ids)
}, { immediate: true })

// Only the tables still playing need the game server.
const stopLive = pollCupLive(() => props.board.tables.filter(t => !t.finished).map(t => t.room_code).slice(0, 10))
// New rounds, finished tables and who went through come from Supabase:
// re-read the board every minute until the final is over.
const boardTimer = window.setInterval(() => {
    if (document.visibilityState === 'visible' && props.board.rounds.some(r => !r.finished)) void loadKnockoutBoard()
}, 60_000)
onUnmounted(() => {
    stopLive()
    clearInterval(boardTimer)
})

function openProfile(code: string | null) {
    if (code) void navigate({ name: 'profile', code })
}

function watch(code: string) {
    track('cup_table_watched', { cup: cup.value?.id ?? 0, round: stage.value })
    void navigate({ name: 'room', code })
}
</script>

<style scoped>
.ck {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-3);
  font-family: var(--font-body);
}

.ck-stages {
  display: flex;
  gap: var(--spacing-2);
}

.ck-stage {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  min-height: 48px;
  padding: var(--spacing-2) var(--spacing-3);
  border: 1px solid var(--bg-concrete-light);
  border-radius: var(--radius-md);
  background: none;
  font-family: var(--font-body);
  text-align: left;
  cursor: pointer;
}

.ck-stage.active {
  border-color: color-mix(in srgb, var(--color-cup) 55%, transparent);
  background: color-mix(in srgb, var(--color-cup) 8%, transparent);
}

.ck-stage-name {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-secondary);
}

.ck-stage.active .ck-stage-name {
  color: var(--color-cup);
}

.ck-stage-state {
  font-size: var(--text-xs);
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.ck-moved {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-cup);
}

.ck-moved svg {
  flex-shrink: 0;
}

.ck-empty {
  margin: var(--spacing-6) 0;
  font-size: var(--text-sm);
  text-align: center;
  color: var(--text-muted);
}

.ck-table {
  display: flex;
  flex-direction: column;
  border: 1px solid color-mix(in srgb, var(--color-cup) 24%, transparent);
  border-radius: var(--radius-lg);
  background:
    radial-gradient(100% 50% at 50% 0%, color-mix(in srgb, var(--color-cup) 7%, transparent), transparent 70%),
    var(--surface-metal-dark);
  overflow: hidden;
}

.ck-table.done {
  border-color: var(--bg-concrete-light);
  background: var(--surface-metal-dark);
}

.ck-head {
  display: flex;
  align-items: baseline;
  gap: var(--spacing-2);
  padding: var(--spacing-3) var(--spacing-4) var(--spacing-2);
}

.ck-name {
  font-family: var(--font-display);
  font-size: var(--text-base);
  letter-spacing: 0.06em;
  color: var(--text-primary);
}

.ck-game {
  font-size: var(--text-xs);
  color: var(--text-secondary);
}

.ck-watching {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-1);
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-neon-green);
  font-variant-numeric: tabular-nums;
}

.ck-dot {
  width: 6px;
  height: 6px;
  border-radius: var(--radius-pill);
  background: var(--color-neon-green);
}

.ck-players {
  margin: 0;
  padding: 0;
  list-style: none;
}

.ck-row {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  min-height: 44px;
  padding: 0 var(--spacing-4);
  font-size: var(--text-sm);
  color: var(--text-secondary);
}

.ck-row.clickable {
  cursor: pointer;
}

@media (hover: hover) {
  .ck-row.clickable:hover {
    background: rgba(255, 255, 255, 0.03);
  }
}

.ck-row.lead,
.ck-row.through {
  color: var(--text-primary);
  background: color-mix(in srgb, var(--color-cup) 7%, transparent);
}

.ck-rank {
  width: 14px;
  flex: none;
  font-weight: 600;
  color: var(--text-muted);
}

.ck-ident {
  min-width: 0;
}

.ck-flag {
  flex: none;
}

.ck-lead {
  flex: none;
  padding: 1px var(--spacing-1);
  border-radius: var(--radius-sm);
  background: var(--color-cup-dim);
  font-size: var(--text-xs);
  font-weight: 600;
  letter-spacing: 0.12em;
  color: var(--bg-concrete);
}

.ck-points {
  margin-left: auto;
  flex: none;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--color-cup);
}

.ck-cut {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
  padding: var(--spacing-1) var(--spacing-4);
  font-size: var(--text-xs);
  font-weight: 600;
  letter-spacing: 0.12em;
  color: var(--color-cup-dim);
}

.ck-cut::before,
.ck-cut::after {
  content: '';
  flex: 1;
  height: 1px;
  background: color-mix(in srgb, var(--color-cup) 35%, transparent);
}

.ck-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-3);
  min-height: 48px;
  padding: 0 var(--spacing-4);
  border-top: 1px solid var(--bg-concrete-light);
}

.ck-crowd {
  font-size: var(--text-xs);
  color: var(--text-secondary);
}

.ck-crowd strong {
  font-weight: 600;
  color: var(--text-primary);
}

.ck-watch {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-1);
  min-height: 44px;
  padding: 0;
  border: none;
  background: none;
  font-family: var(--font-body);
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-cup);
  cursor: pointer;
}

.ck-stage:focus-visible,
.ck-row:focus-visible,
.ck-watch:focus-visible {
  outline: 2px solid var(--color-cup);
  outline-offset: -2px;
}
</style>
