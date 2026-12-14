<template>
  <!-- In the knockout: one state, one real action. -->
  <section v-if="ko" class="cup-card cup-card--ko" :aria-label="`Mercy Cup #${koRow!.cup_id}`">
    <span class="cup-head">
      <img v-if="medal" :src="medal" alt="" class="cup-medal" width="48" height="48" />
      <Trophy v-else :size="20" :stroke-width="2" class="cup-medal-icon" aria-hidden="true" />
      <span class="cup-titles">
        <span class="cup-eyebrow">{{ ko.eyebrow }}</span>
        <span class="cup-title">{{ ko.title }}</span>
      </span>
    </span>
    <span v-if="ko.hero" class="cup-hero">
      <span class="cup-hero-value">{{ ko.hero }}</span>
      <span class="cup-hero-label">{{ ko.heroLabel }}</span>
    </span>
    <p class="cup-line">{{ notice || prizeLine || ko.line }}</p>
    <button v-if="ko.action" type="button" class="cup-action" :disabled="busy" @click="act">{{ ko.actionLabel }}</button>
    <button v-else-if="prize && !prize.started_at && now < Date.parse(prize.start_by ?? '')" type="button" class="cup-action" :disabled="busy" @click="startPrize">START MY {{ prize.hours }} HOURS OF 2X</button>
    <button type="button" class="cup-link cup-link--quiet" @click="openBoard">Standings <ChevronRight :size="14" :stroke-width="2" aria-hidden="true" /></button>
  </section>

  <!-- The weekend, for everyone outside the knockout: watch it. -->
  <section v-else-if="liveBoard" class="cup-card cup-card--ko" :aria-label="`Mercy Cup #${cup!.id}, live`">
    <span class="cup-head">
      <img v-if="medal" :src="medal" alt="" class="cup-medal" width="48" height="48" />
      <Trophy v-else :size="20" :stroke-width="2" class="cup-medal-icon" aria-hidden="true" />
      <span class="cup-titles">
        <span class="cup-eyebrow cup-eyebrow--live"><span class="cup-live-dot" aria-hidden="true"></span>LIVE · {{ ROUND_NAMES[liveBoard.round] }}</span>
        <span class="cup-title">The knockout is on: {{ liveBoard.players }} players, {{ liveBoard.tables }} tables</span>
      </span>
    </span>
    <span v-if="liveWatching > 0" class="cup-watching"><span class="cup-watching-dot" aria-hidden="true"></span>{{ liveWatching.toLocaleString('en-US') }} watching</span>
    <button type="button" class="cup-action" @click="openBoard">WATCH AND VOTE</button>
  </section>

  <button
    v-else-if="cup && card"
    type="button"
    class="cup-card cup-card--race"
    :aria-label="`Mercy Cup #${cup.id}. ${card.hero} ${card.heroLabel}. Open the cup standings`"
    @click="open"
  >
    <span class="cup-head">
      <img v-if="medal" :src="medal" alt="" class="cup-medal" width="48" height="48" />
      <Trophy v-else :size="20" :stroke-width="2" class="cup-medal-icon" aria-hidden="true" />
      <span class="cup-titles">
        <span class="cup-title">Mercy Cup #{{ cup.id }}</span>
        <span class="cup-sub">
          <template v-if="countdown">{{ countdown.label }} <span class="cup-clock">{{ cupClock(countdown.at - now) }}</span></template>
          <template v-else>Qualifier closed</template>
        </span>
      </span>
      <span class="cup-link">Standings <ChevronRight :size="14" :stroke-width="2" aria-hidden="true" /></span>
    </span>

    <span class="cup-hero">
      <span class="cup-hero-value">{{ card.hero }}</span>
      <span class="cup-hero-label">{{ card.heroLabel }}</span>
    </span>

    <span v-if="card.progress" class="cup-progress">
      <span class="cup-track"><span class="cup-fill" :style="{ width: fill }"></span></span>
      <span class="cup-progress-row">
        <span>You · {{ card.progress.mine.toLocaleString('en-US') }}</span>
        <span>{{ card.progress.label }}</span>
      </span>
    </span>

    <span v-if="latest" class="cup-tick">
      <span class="cup-tick-dot" aria-hidden="true"></span>
      <span class="cup-tick-text"><b v-if="latestLine!.name">{{ latestLine!.name }}</b> {{ latestLine!.text }}</span>
      <span class="cup-tick-ago">{{ momentAgo(latest.at, now) }}</span>
    </span>

    <span v-if="champion && !card.closed && !cup.bar_live" class="cup-footnote">Mercy Cup #{{ cup.id - 1 }} champion: <span class="cup-champion">{{ champion }}</span></span>
  </button>

  <!-- Before the race opens: count down to it. Tapping opens the cup popup. -->
  <button
    v-else-if="pre"
    type="button"
    class="cup-card cup-card--pre"
    :aria-label="`Mercy Cup #${pre.id}. See the cup`"
    @click="openAnnouncement"
  >
    <img v-if="preMedal" :src="preMedal" alt="" class="cup-medal cup-medal--pre" width="56" height="56" />
    <span class="cup-pre-titles">
      <span class="cup-eyebrow">MERCY CUP #{{ pre.id }}</span>
      <span class="cup-pre-when">
        <span class="cup-pre-label">STARTS IN</span>
        <span class="cup-pre-clock">{{ cupClock(Date.parse(pre.starts_at) - now) }}</span>
      </span>
      <span class="cup-sub">Top 3 win 2x points on everything</span>
    </span>
    <span class="cup-pre-go">
      <span class="cup-pre-go-text">See the cup</span>
      <ChevronRight :size="16" :stroke-width="2" aria-hidden="true" />
    </span>
  </button>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { ChevronRight, Trophy } from 'lucide-vue-next'
import { checkInCup, loadCup, pollCupLive, useCup, watchCupLive } from '../composables/useCup'
import { cupAnnouncedKey, cupCard, cupClock, cupCountdown, cupMedal, cupMomentText, cupTime, knockoutCard, momentAgo, TIER_BY_PLACE } from '../utils/cup'
import { loadMyPrizes, myPrizes, startCupBoost } from '../composables/useCupPrizes'
import { openAccountModal } from '../composables/useAccountModal'
import { useAuthStore } from '../stores/authStore'
import { navigate } from '../utils/routes'
import { track } from '../utils/analytics'

const { cup, knockout, knockoutBoard, live, champion, upcoming, announceOpen, timeline, timelineReady } = useCup()

const ROUND_NAMES = { 1: 'ROUND 1', 2: 'SEMI-FINAL', 3: 'FINAL' } as const
/** A round being played this weekend, for players outside the knockout. */
const liveBoard = computed(() => {
    const b = knockoutBoard.value
    const r = b?.rounds.find(x => x.seated && !x.finished)
    if (!b || !r) return null
    const tables = b.tables.filter(t => t.round === r.round)
    return { round: r.round, tables: tables.length, players: tables.reduce((n, t) => n + t.players.length, 0), codes: tables.map(t => t.room_code) }
})
const liveWatching = computed(() => (liveBoard.value?.codes ?? []).reduce((n, code) => n + (live.value[code]?.watching ?? 0), 0))
let stopLive: (() => void) | null = null
// Only the live section reads the game server: not for knockout players,
// whose card shows their own state, and not for tables that are done.
watch(() => (knockout.value && knockout.value.status !== 'removed' ? '' : liveBoard.value?.codes.join(',')), (codes) => {
    stopLive?.()
    stopLive = codes ? pollCupLive(() => liveBoard.value?.codes.filter(code => !live.value[code]?.done).slice(0, 10) ?? []) : null
}, { immediate: true })
const authStore = useAuthStore()

const now = ref(Date.now())
let ticker: number | undefined

const card = computed(() => (cup.value ? cupCard(cup.value, now.value) : null))
const countdown = computed(() => (cup.value ? cupCountdown(cup.value.closes_at, now.value) : null))
// The newest moment of the race, as one line under the numbers.
const latest = computed(() => (timelineReady.value && cup.value ? timeline.value[0] ?? null : null))
const latestLine = computed(() => (latest.value ? cupMomentText(latest.value) : null))
const koRow = computed(() => (knockout.value && knockout.value.status !== 'removed' ? knockout.value : null))
// The next cup, until its race opens and current_cup takes over the card.
const pre = computed(() => {
    const u = upcoming.value
    return !cup.value && !koRow.value && u && now.value < Date.parse(u.starts_at) ? u : null
})
const preMedal = computed(() => (pre.value ? cupMedal(pre.value.id) ?? cupMedal(1) : null))
// The moment the countdown hits zero, read the cup that just opened, once.
let openedFor = 0
watch(now, (t) => {
    const u = upcoming.value
    if (!u || cup.value || openedFor === u.id || t < Date.parse(u.starts_at)) return
    openedFor = u.id
    void loadCup(authStore.user?.id ?? null, true)
})
function openAnnouncement() {
    const u = pre.value
    if (u) {
        track('cup_countdown_opened', { cup: u.id })
        // Seen by hand counts as seen: it does not pop up again on the next visit.
        try { localStorage.setItem(cupAnnouncedKey(u.id), '1') } catch { /* It may show once more. */ }
    }
    announceOpen.value = true
}
const ko = computed(() => (koRow.value ? knockoutCard(koRow.value, now.value) : null))
/** 1st, 2nd or 3rd in the final. */
const podium = computed(() => {
    const k = koRow.value
    return k && k.round === 3 && k.status === 'out' && k.place !== null && k.place <= 3 ? k.place : 0
})
const medal = computed(() => cupMedal(koRow.value?.cup_id ?? cup.value?.id ?? 0, TIER_BY_PLACE[podium.value] ?? 'gold'))
watch(podium, (p) => { if (p) void loadMyPrizes() }, { immediate: true })
const prize = computed(() => (podium.value ? myPrizes.value.find(p => p.cup_id === koRow.value?.cup_id) ?? null : null))
const prizeLine = computed(() => {
    const ends = prize.value?.ends_at
    if (!ends) return ''
    return now.value < Date.parse(ends) ? `2x points on until ${cupTime(ends)}.` : 'Your 2x prize has been used. Mercy Cup starts again Monday.'
})
const busy = ref(false)
/** One line of feedback after a check-in that did not go through. */
const notice = ref('')

const NOTICES: Record<string, string> = {
    not_open: 'Check-in is not open yet.',
    closed: 'Check-in has closed.',
    not_invited: 'This seat is no longer yours.',
    error: "Couldn't check in. Check your connection and try again.",
}

async function startPrize() {
    const k = koRow.value
    if (!k) return
    busy.value = true
    notice.value = ''
    const ends = await startCupBoost(k.cup_id)
    busy.value = false
    if (ends) track('cup_boost_started', { cup: k.cup_id, place: podium.value, from: 'card' })
    else notice.value = "Couldn't start it. Check your connection and try again."
}

async function act() {
    const k = koRow.value
    const action = ko.value?.action
    if (!k || !action) return
    if (action === 'go-to-table' && k.room_code) {
        track('cup_table_opened', { cup: k.cup_id, round: k.round })
        void navigate({ name: 'room', code: k.room_code })
        return
    }
    if (action === 'register') {
        track('cup_register_opened', { cup: k.cup_id })
        openAccountModal('claim')
        return
    }
    busy.value = true
    notice.value = ''
    const answer = await checkInCup(k.round, authStore.user?.id ?? '')
    busy.value = false
    track('cup_checked_in', { cup: k.cup_id, round: k.round, answer })
    if (answer === 'register_first') openAccountModal('claim')
    else if (answer !== 'checked_in') notice.value = NOTICES[answer] ?? NOTICES.error!
}

function openBoard() {
    void navigate({ name: 'leaderboard', tab: 'cup' })
}
const fill = computed(() => {
    const p = card.value?.progress
    return p ? `${Math.min(100, Math.round((p.mine / p.target) * 100))}%` : '0%'
})

function open() {
    const c = cup.value
    if (!c || !card.value) return
    const state = card.value.closed
        ? 'closed'
        : !c.bar_live ? 'open' : (c.my_points ?? 0) >= c.bar ? 'in' : 'chasing'
    track('cup_card_opened', { cup: c.id, state })
    void navigate({ name: 'leaderboard', tab: 'cup' })
}

// Seating, table results and the next round happen on the server. While
// one is due for this player, re-read every 15 s so GO TO MY TABLE (or the
// next round) shows without a reload. Only knockout players ever poll.
let lastPoll = 0
watch(now, (t) => {
    const k = koRow.value
    if (!k || t - lastPoll < 15_000 || document.visibilityState !== 'visible') return
    const due = (k.status === 'invited' && t >= Date.parse(k.starts_at)) || (k.status === 'seated' && k.place !== null)
    if (!due) return
    lastPoll = t
    void loadCup(authStore.user?.id ?? null, true)
})

// The race's moments arrive live while the card is on screen.
let releaseLive: (() => void) | null = null
onMounted(() => {
    releaseLive = watchCupLive()
    void loadCup(authStore.user?.id ?? null)
    // The bar countdown is shown to the second.
    ticker = window.setInterval(() => { now.value = Date.now() }, 1000)
})
onUnmounted(() => {
    releaseLive?.()
    if (ticker) clearInterval(ticker)
    stopLive?.()
})
</script>

<style scoped>
.cup-card--ko {
  cursor: default;
}

.cup-eyebrow {
  font-size: var(--text-xs);
  font-weight: 600;
  letter-spacing: 0.12em;
  color: var(--color-cup);
}

.cup-eyebrow--live {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-1);
}

.cup-live-dot {
  width: 6px;
  height: 6px;
  border-radius: var(--radius-pill);
  background: var(--color-alert);
}

.cup-watching {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-1);
  padding: 2px var(--spacing-2);
  border: 1px solid color-mix(in srgb, var(--color-neon-green) 35%, transparent);
  border-radius: var(--radius-pill);
  background: color-mix(in srgb, var(--color-neon-green) 10%, transparent);
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--color-neon-green);
  font-variant-numeric: tabular-nums;
}

.cup-watching-dot {
  width: 6px;
  height: 6px;
  border-radius: var(--radius-pill);
  background: var(--color-neon-green);
}

.cup-line {
  margin: 0;
  font-size: var(--text-sm);
  line-height: 1.45;
  color: var(--text-secondary);
}

.cup-action {
  min-height: 48px;
  padding: 0 var(--spacing-4);
  border: none;
  border-radius: var(--radius-md);
  background: linear-gradient(180deg, var(--color-cup), var(--color-cup-dim));
  font-family: var(--font-display);
  font-size: var(--text-base);
  letter-spacing: 0.06em;
  color: var(--bg-concrete);
  cursor: pointer;
}

.cup-action:disabled {
  opacity: 0.6;
  cursor: progress;
}

.cup-action:focus-visible,
.cup-link--quiet:focus-visible {
  outline: 2px solid var(--color-cup);
  outline-offset: 2px;
}

.cup-link--quiet {
  align-self: flex-end;
  min-height: 44px;
  margin: calc(-1 * var(--spacing-3)) 0;
  padding: 0;
  border: none;
  background: none;
  font-family: var(--font-body);
  cursor: pointer;
}

.cup-card {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-3);
  width: 100%;
  padding: var(--spacing-4);
  text-align: left;
  font-family: var(--font-body);
  color: var(--text-primary);
  background:
    radial-gradient(120% 90% at 0% 0%, color-mix(in srgb, var(--color-cup) 12%, transparent), transparent 60%),
    var(--surface-metal-dark);
  border: 1px solid color-mix(in srgb, var(--color-cup) 28%, transparent);
  border-radius: var(--radius-lg);
  cursor: pointer;
  transition: border-color var(--duration-snap) var(--ease-snap), transform var(--duration-snap) var(--ease-snap);
}

@media (hover: hover) {
  .cup-card:hover {
    border-color: color-mix(in srgb, var(--color-cup) 50%, transparent);
  }
}

.cup-card:focus-visible {
  outline: 2px solid var(--color-cup);
  outline-offset: 2px;
}

@media (prefers-reduced-motion: no-preference) {
  .cup-card:active {
    transform: scale(0.98);
  }
}

.cup-head {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
}

.cup-medal {
  flex: none;
  width: 48px;
  height: 48px;
}

.cup-medal-icon {
  flex: none;
  color: var(--color-cup);
}

.cup-titles {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-1);
  min-width: 0;
}

.cup-title {
  font-size: var(--text-lg);
  font-weight: 600;
}

.cup-sub {
  font-size: var(--text-sm);
  color: var(--text-secondary);
}

.cup-hero {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--spacing-2) var(--spacing-3);
}

.cup-hero-value {
  font-size: var(--text-3xl);
  font-weight: 700;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  color: var(--color-cup);
}

.cup-hero-label {
  font-size: var(--text-base);
  color: var(--text-primary);
}

.cup-progress {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
}

.cup-track {
  display: block;
  height: 6px;
  border-radius: var(--radius-pill);
  background: var(--bg-concrete-light);
  overflow: hidden;
}

.cup-fill {
  display: block;
  height: 100%;
  border-radius: var(--radius-pill);
  background: linear-gradient(90deg, var(--color-cup-dim), var(--color-cup));
}

.cup-progress-row {
  display: flex;
  justify-content: space-between;
  gap: var(--spacing-3);
  font-size: var(--text-sm);
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary);
}

.cup-footnote {
  font-size: var(--text-sm);
  line-height: 1.4;
  color: var(--text-secondary);
}

.cup-champion {
  color: var(--color-cup);
  font-weight: 600;
}

.cup-link {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-1);
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-cup);
}

/* The live countdown, beside the label that says what it counts to. */
.cup-clock {
  font-weight: 600;
  color: var(--text-primary);
  font-variant-numeric: tabular-nums;
}

/* Standings sits at the card's top right, so the card ends with its numbers. */
.cup-head .cup-link {
  margin-left: auto;
  align-self: flex-start;
}

/* Before the race: the countdown is the hero. */
.cup-card--pre {
  flex-direction: row;
  align-items: center;
  gap: var(--spacing-4);
}

.cup-medal--pre {
  width: 56px;
  height: 56px;
  filter: drop-shadow(0 6px 12px rgba(0, 0, 0, 0.5));
}

.cup-pre-titles {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--spacing-1);
  min-width: 0;
}

.cup-pre-when {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-1);
}

.cup-pre-label {
  font-size: var(--text-xs);
  font-weight: 600;
  letter-spacing: 0.12em;
  color: var(--text-secondary);
}

.cup-pre-clock {
  font-family: var(--font-display);
  font-size: var(--text-3xl);
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

.cup-pre-go {
  flex: none;
  display: flex;
  align-items: center;
  color: var(--text-secondary);
}

.cup-pre-go-text {
  display: none;
}

/* The race's newest moment: one line, under the numbers. */
.cup-tick {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
  padding-top: var(--spacing-3);
  border-top: 1px solid var(--bg-concrete-light);
  font-size: var(--text-sm);
  color: var(--text-secondary);
  white-space: nowrap;
}

.cup-tick-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: var(--radius-pill);
  background: var(--color-neon-green);
}

.cup-tick-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cup-tick-text b {
  font-weight: 700;
  color: var(--text-primary);
}

.cup-tick-ago {
  flex: none;
  margin-left: auto;
  color: var(--text-secondary);
}

/* Wide lobby: one compact row across the cup slot. The head and its titles
   dissolve so their parts line up in that row. */
@media (min-width: 1180px) {
  .cup-card--race,
  .cup-card--pre {
    flex-direction: row;
    align-items: center;
    gap: var(--spacing-4);
    min-height: 64px;
    padding: var(--spacing-3) var(--spacing-6) var(--spacing-3) var(--spacing-4);
  }

  .cup-card--race .cup-head,
  .cup-card--race .cup-titles,
  .cup-card--pre .cup-pre-titles,
  .cup-card--pre .cup-pre-when {
    display: contents;
  }

  .cup-card--race .cup-medal,
  .cup-card--pre .cup-medal--pre {
    width: 40px;
    height: 40px;
  }

  .cup-card--race .cup-title,
  .cup-card--pre .cup-eyebrow {
    order: 1;
    font-family: var(--font-display);
    font-size: var(--text-lg);
    font-weight: 400;
    letter-spacing: 0;
    text-transform: uppercase;
    color: var(--text-primary);
    white-space: nowrap;
  }

  .cup-card--race .cup-hero,
  .cup-card--pre .cup-sub {
    order: 2;
    padding-left: var(--spacing-4);
    border-left: 1px solid rgba(255, 255, 255, 0.12);
    flex-wrap: nowrap;
    white-space: nowrap;
  }

  /* Takes the slack on row one and cuts a long line short rather than wrap. */
  .cup-card--race .cup-hero {
    flex: 1 1 0;
    min-width: 0;
  }

  .cup-card--race .cup-hero-label {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .cup-card--race .cup-hero-value {
    font-size: var(--text-2xl);
  }

  /* A grid, so the medal fills the card's height beside both rows: the
     numbers on top, the newest moment under them. */
  .cup-card--race {
    display: grid;
    grid-template-columns: auto auto minmax(0, 1fr) auto auto;
    column-gap: var(--spacing-4);
    row-gap: var(--spacing-1);
    align-content: center;
    padding-top: var(--spacing-2);
    padding-bottom: var(--spacing-2);
  }

  /* The art has clear space around the coin, so the box runs into the
     card's padding to let the coin itself fill the height. */
  .cup-card--race .cup-medal {
    grid-column: 1;
    grid-row: 1 / span 2;
    width: 60px;
    height: 60px;
    margin: calc(-1 * var(--spacing-1)) 0;
  }

  /* A cup without medal art shows the trophy icon in the same place. */
  .cup-card--race .cup-medal-icon {
    grid-column: 1;
    grid-row: 1 / span 2;
  }

  .cup-card--race .cup-title { grid-column: 2; grid-row: 1; }
  .cup-card--race .cup-hero { grid-column: 3; grid-row: 1; }
  .cup-card--race .cup-sub { grid-column: 4; grid-row: 1; }
  .cup-card--race .cup-link { grid-column: 5; grid-row: 1; }

  .cup-card--race .cup-progress,
  .cup-card--race .cup-footnote {
    display: none;
  }

  /* The timeline line takes the full width under the row. */
  /* Under the numbers as their second line, starting where the title starts.
     No divider: beside the medal the two lines read as one block. */
  .cup-card--race .cup-tick {
    grid-column: 2 / -1;
    grid-row: 2;
    padding-top: 0;
    border-top: none;
  }

  .cup-card--race .cup-sub,
  .cup-card--pre .cup-pre-label {
    order: 3;
    margin-left: auto;
    white-space: nowrap;
  }

  .cup-card--pre .cup-pre-clock {
    order: 4;
    font-size: var(--text-xl);
  }

  .cup-card--race .cup-link,
  .cup-card--pre .cup-pre-go {
    order: 5;
    margin-left: 0;
    align-self: center;
    padding-left: var(--spacing-4);
    border-left: 1px solid rgba(255, 255, 255, 0.12);
    font-size: var(--text-sm);
    font-weight: 600;
    color: var(--color-cup);
  }

  .cup-card--pre .cup-pre-go-text {
    display: inline;
  }
}
</style>
