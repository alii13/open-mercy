<template>
  <div class="lb-page">
    <header class="lb-topbar">
      <button class="back-link" @click="$emit('back')">
        <ChevronLeft :size="14" :stroke-width="2" aria-hidden="true" />
        BACK
      </button>
      <h1 class="lb-title">LEADERBOARDS</h1>
      <span class="lb-topbar-spacer" aria-hidden="true"></span>
    </header>

    <div class="lb-body" :class="{ 'lb-body--cup': tab === 'cup' && !!cup }">
      <div class="lb-tabs-wrap">
        <div class="lb-tabs" role="tablist">
          <button
            class="lb-tab"
            :class="{ active: tab === 'daily' }"
            role="tab"
            :aria-selected="tab === 'daily'"
            @click="switchTab('daily')"
          >
            TODAY'S CHALLENGE
          </button>
          <button
            class="lb-tab"
            :class="{ active: tab === 'weekly' }"
            role="tab"
            :aria-selected="tab === 'weekly'"
            @click="switchTab('weekly')"
          >
            THIS WEEK
          </button>
          <button
            v-if="lb.alltimeAvailable.value"
            class="lb-tab"
            :class="{ active: tab === 'alltime' }"
            role="tab"
            :aria-selected="tab === 'alltime'"
            @click="switchTab('alltime')"
          >
            ALL TIME
          </button>
          <button
            v-if="cup"
            class="lb-tab lb-tab--cup"
            :class="{ active: tab === 'cup' }"
            role="tab"
            :aria-selected="tab === 'cup'"
            @click="switchTab('cup')"
          >
            MERCY CUP
          </button>
        </div>
      </div>

      <!-- Everything under the tabs. It lays out as plain children of the body,
           except on a wide cup tab, where it is the left column beside the cards. -->
      <div class="lb-main">
        <!-- The cup's own board: cup points only, back to zero every Monday.
             One slim line on phones; on a wide screen the right column carries it. -->
        <section v-if="tab === 'cup' && cup" class="lb-cup" aria-label="Mercy Cup">
          <img v-if="cupMedal(cup.id)" :src="cupMedal(cup.id)!" alt="" class="lb-cup-medal" width="28" height="28" />
          <span class="lb-cup-title">MERCY CUP #{{ cup.id }}</span>
          <span class="lb-cup-bar">Bar <b>{{ cup.bar.toLocaleString('en-US') }}</b></span>
          <button type="button" class="lb-cup-rules" @click="openCupRules">How it works</button>
        </section>
        <button v-if="tab === 'cup' && hasKnockout" type="button" class="lb-cup-toggle" @click="cupView = cupView === 'knockout' ? 'race' : 'knockout'">
          {{ cupView === 'knockout' ? 'See the final race standings' : 'Back to the knockout' }}
        </button>

        <CupKnockout v-if="tab === 'cup' && hasKnockout && cupView === 'knockout'" :board="knockoutBoard!" />

        <AllTimeBoard
          v-else-if="tab === 'alltime'"
          :rows="lb.alltime.value"
          :context="lb.alltimeContext.value"
          :champion="lb.champion.value"
          :countries="lb.countries.value"
          :country="lb.country.value"
          :loading="lb.alltimeLoading.value"
          :my-country="myCountry"
          @update:country="onCountryChange"
        />

        <p v-else-if="tab === 'cup' ? cupLoading : lb.loading.value" class="lb-empty">LOADING...</p>

        <p v-else-if="rows.length === 0" class="lb-empty">
          {{ tab === 'daily' ? "No one has played today's deal yet. Be first."
            : tab === 'cup' ? 'No one has played in this cup yet. Every game you finish counts.'
            : 'No wins recorded this week yet.' }}
        </p>

        <template v-else>
          <!-- Top three get the stage -->
          <div ref="podiumEl" class="lb-podium">
            <component
              :is="row.share_code ? 'button' : 'div'"
              v-for="row in podium"
              :key="row.rank"
              class="lb-pod"
              :class="[`lb-pod--${row.rank}`, { me: row.is_me, clickable: !!row.share_code }]"
              @click="openProfile(row)"
            >
              <Crown v-if="row.rank === 1" class="lb-pod-crown" :size="16" aria-hidden="true" />
              <Avatar
                v-profile-card="{ code: row.share_code, id: row.user_id, name: row.username }"
                :uid="row.user_id"
                :name="row.username"
                :badge="badgeInfoFor(row)?.badge"
                :points="badgeInfoFor(row)?.points"
                :progress="badgeInfoFor(row)?.progress"
                :presence="row.user_id ? presence[row.user_id] ?? null : undefined"
                badge-link
                class="lb-pod-emblem"
              />
              <span class="lb-pod-badge" :class="medalClass(row.rank)">{{ row.rank }}</span>
              <span class="lb-pod-who">
                <span v-profile-card="{ code: row.share_code, id: row.user_id, name: row.username }" class="lb-pod-name">
                  {{ row.is_me ? 'YOU' : row.username }}
                  <template v-if="flagEmoji(row.country)"> {{ flagEmoji(row.country) }}</template>
                </span>
                <img v-if="listMedal(row.user_id)" :src="listMedal(row.user_id)!.src" :alt="listMedal(row.user_id)!.title" :title="listMedal(row.user_id)!.title" class="lb-medal" width="16" height="16" />
              </span>
              <span class="lb-pod-metric" :class="{ out: metric(row).out }">{{ metric(row).main }}</span>
              <span class="lb-pod-sub">{{ metric(row).sub }}</span>
            </component>
          </div>

          <!-- The race so far, between the podium and everyone else. Phones only:
               wide screens show it in the right column. -->
          <section v-if="tab === 'cup' && timelineReady && timeline.length" class="lb-race lb-race--inline" aria-label="The race so far">
            <span class="lb-race-head"><span class="lb-race-label">THE RACE SO FAR</span><span v-if="!cupClosed" class="lb-race-live"><span class="lb-race-dot" aria-hidden="true"></span>LIVE</span></span>
            <CupTimeline :moments="timeline" :limit="3" :now="now" :badge-for="badgeFor" />
            <button v-if="timelineTotal > 3" type="button" class="lb-race-all" @click="openTimeline">See all {{ timelineTotal }} moments <ChevronRight :size="14" :stroke-width="2" aria-hidden="true" /></button>
          </section>

          <!-- Everyone else -->
          <ol v-if="rest.length" ref="listEl" class="lb-list" :class="{ 'lb-list--cup': tab === 'cup' }">
            <template v-for="row in rest" :key="row.rank">
            <li v-if="row.rank === firstBelowBar" class="lb-bar-line" aria-hidden="true">
              <span>THE BAR · {{ cup?.bar.toLocaleString('en-US') }}</span>
            </li>
            <li
              class="lb-row"
              :class="{ me: row.is_me, clickable: !!row.share_code, below: belowBar(row) }"
              :role="row.share_code ? 'button' : undefined"
              :tabindex="row.share_code ? 0 : undefined"
              @click="openProfile(row)"
              @keydown.enter="openProfile(row)"
            >
              <span class="lb-rank">{{ row.rank }}</span>
              <BadgedName
                :code="row.share_code"
                :uid="row.user_id"
                :name="row.username"
                :badge="badgeInfoFor(row)?.badge"
                :points="badgeInfoFor(row)?.points"
                :progress="badgeInfoFor(row)?.progress"
                :presence="row.user_id ? presence[row.user_id] ?? null : undefined"
                link
                class="lb-ident"
              >
                <span class="lb-name">{{ row.is_me ? 'YOU' : row.username }}</span>
              </BadgedName>
              <img v-if="listMedal(row.user_id)" :src="listMedal(row.user_id)!.src" :alt="listMedal(row.user_id)!.title" :title="listMedal(row.user_id)!.title" class="lb-medal" width="16" height="16" />
              <span v-if="flagEmoji(row.country)" class="lb-flag" :title="row.country ?? ''">{{ flagEmoji(row.country) }}</span>
              <span class="lb-score" :class="{ out: metric(row).out }">
                {{ metric(row).main }}<template v-if="metric(row).sub"> · {{ metric(row).sub }}</template>
              </span>
            </li>
            </template>
          </ol>

          <p v-if="footerLine" class="lb-context">{{ footerLine }}</p>
        </template>

        <!-- Global weekly records: three skill archetypes get famous, not
             just the win grinders. -->
        <section v-if="tab !== 'alltime' && tab !== 'cup' && lb.spotlights.value.length" class="lb-records">
          <h3 class="lb-records-title">THIS WEEK'S RECORDS</h3>
          <div class="lb-records-strip">
            <button
              v-for="s in lb.spotlights.value"
              :key="s.kind"
              class="lb-record"
              :disabled="!s.share_code"
              @click="s.share_code && navigate({ name: 'profile', code: s.share_code })"
            >
              <span class="lb-record-kind">
                <component :is="SPOT_META[s.kind].icon" :size="14" :stroke-width="2" aria-hidden="true" />
                {{ SPOT_META[s.kind].label }}
              </span>
              <span class="lb-record-value">{{ SPOT_META[s.kind].fmt(s.value) }}</span>
              <span v-profile-card="{ code: s.share_code, name: s.username }" class="lb-record-name">{{ s.username }} {{ flagEmoji(s.country) }}</span>
            </button>
          </div>
        </section>
      </div>

      <!-- Wide screens: the cup, your race, the bar, the race so far and the prize, beside the standings. -->
      <aside v-if="tab === 'cup' && cup && raceCard" class="lb-rail" aria-label="Mercy Cup">
        <section class="lb-w lb-w--cup">
          <span class="lb-w-cup">
            <img v-if="cupMedal(cup.id)" :src="cupMedal(cup.id)!" alt="" width="44" height="44" />
            <span class="lb-w-cup-titles">
              <span class="lb-w-cup-name">MERCY CUP #{{ cup.id }}</span>
              <span class="lb-w-quiet">The top 50 play the knockout on the weekend</span>
            </span>
          </span>
          <span class="lb-w-row">
            <span v-if="railCountdown" class="lb-w-quiet">{{ railCountdown.label }} <b class="lb-w-strong">{{ cupClock(railCountdown.at - now) }}</b></span>
            <span v-else class="lb-w-quiet">The race is closed</span>
            <button type="button" class="lb-w-link" @click="openCupRules">How it works <ChevronRight :size="14" :stroke-width="2" aria-hidden="true" /></button>
          </span>
        </section>

        <section class="lb-w">
          <span class="lb-w-label">YOUR RACE</span>
          <span class="lb-w-hero"><span class="lb-w-hero-value">{{ raceCard.hero }}</span><span class="lb-w-hero-label">{{ raceCard.heroLabel }}</span></span>
          <template v-if="raceCard.progress">
            <span class="lb-w-track"><span class="lb-w-fill" :style="{ width: raceFill }"></span></span>
            <span class="lb-w-row lb-w-quiet"><span>You · {{ raceCard.progress.mine.toLocaleString('en-US') }}</span><span>{{ raceCard.progress.label }}</span></span>
          </template>
        </section>

        <section class="lb-w">
          <span class="lb-w-row"><span class="lb-w-label">THE BAR</span><span class="lb-w-quiet">{{ cupBarLabel }}</span></span>
          <span class="lb-w-hero"><span class="lb-w-bar">{{ cup.bar.toLocaleString('en-US') }}</span><span v-if="barRise > 0" class="lb-w-up">+{{ barRise.toLocaleString('en-US') }} since the start</span></span>
          <svg v-if="barChart" class="lb-w-chart" :viewBox="`0 0 ${barChart.w} ${barChart.h}`" preserveAspectRatio="none" aria-hidden="true">
            <path :d="barChart.area" class="lb-w-chart-area" />
            <path :d="barChart.line" class="lb-w-chart-line" />
          </svg>
        </section>

        <section v-if="timelineReady && timeline.length" class="lb-w">
          <span class="lb-w-row"><span class="lb-w-label">THE RACE SO FAR</span><span v-if="!cupClosed" class="lb-race-live"><span class="lb-race-dot" aria-hidden="true"></span>LIVE</span></span>
          <CupTimeline :moments="timeline" :limit="5" :now="now" :badge-for="badgeFor" />
          <button v-if="timelineTotal > 5" type="button" class="lb-race-all" @click="openTimeline">See all {{ timelineTotal }} moments <ChevronRight :size="14" :stroke-width="2" aria-hidden="true" /></button>
        </section>

        <section class="lb-w lb-w--prize">
          <span class="lb-w-label">WHAT YOU WIN</span>
          <span class="lb-w-prize"><span class="lb-w-2x">2X</span><span class="lb-w-cup-titles"><span class="lb-w-cup-name">POINTS ON EVERYTHING</span><span class="lb-w-quiet">24h for 1st · 12h for 2nd · 6h for 3rd</span></span></span>
        </section>
      </aside>
    </div>

    <SiteFooter />

    <CupTimelineSheet v-if="timelineOpen && cup" :cup-id="cup.id" :now="now" :wide="sheetWide" :live="!cupClosed" :badge-for="badgeFor" @close="timelineOpen = false" />

    <CupSheet v-if="cupRulesOpen && cup" :cup="cup" @close="cupRulesOpen = false" />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, nextTick, watch } from 'vue'
import { ChevronLeft, ChevronRight, Crown, Shield, Zap } from 'lucide-vue-next'
import gsap from 'gsap'
import { useLeaderboard, type DailyRow, type WeeklyRow } from '../composables/useLeaderboard'
import { useMotion } from '../composables/useMotion'
import { navigate, currentRoute, type LeaderboardTab } from '../utils/routes'
import { formatCountdown, msUntilLocalMidnight } from '../utils/countdown'
import { flagEmoji } from '../utils/country'
import { useBadges } from '../composables/useBadges'
import { usePresence } from '../composables/usePresence'
import SiteFooter from './SiteFooter.vue'
import AllTimeBoard from './AllTimeBoard.vue'
import { useAuthStore } from '../stores/authStore'
import { track } from '../utils/analytics'
import Avatar from './Avatar.vue'
import { vProfileCard } from '../composables/useProfileCard'
import BadgedName from './BadgedName.vue'
import CupSheet from './CupSheet.vue'
import { useScreenSize } from '../composables/useScreenSize'
import CupKnockout from './CupKnockout.vue'
import { loadBarHistory, loadCup, loadCupBoard, useCup, watchCupLive } from '../composables/useCup'
import CupTimeline from './CupTimeline.vue'
import CupTimelineSheet from './CupTimelineSheet.vue'
import { CUP_SPOTS, cupCard, cupClock, cupCountdown, cupMedal, shortCountdown, type CupBoardRow } from '../utils/cup'
import { fetchListMedals, listMedal } from '../composables/useCupPrizes'

defineEmits<{ (e: 'back'): void }>()

type Row = DailyRow | WeeklyRow | CupBoardRow

const lb = useLeaderboard()
const authStore = useAuthStore()
/** Pins the viewer's own country to the top of the board's filter. */
const myCountry = computed(() => authStore.profile?.country ?? null)
// A deep link names its board: /leaderboard/alltime opens on all-time rather
// than dropping the visitor on today's deal, which is not what the link
// promised. The bare /leaderboard still means the daily board.
const routeTab = currentRoute.value.name === 'leaderboard' ? currentRoute.value.tab : undefined
const tab = ref<LeaderboardTab>(routeTab ?? 'daily')
const podiumEl = ref<HTMLElement | null>(null)
const listEl = ref<HTMLElement | null>(null)
const motion = useMotion()

// The all-time board renders itself, so `rows` only ever feeds the podium.
const { cup, board: cupBoard, probed: cupProbed, knockoutBoard, timeline, timelineReady, barHistory, momentTick } = useCup()
/** After the close the cup tab shows the knockout, with the race one tap away. */
const hasKnockout = computed(() => !!knockoutBoard.value?.rounds.length)
const cupView = ref<'knockout' | 'race'>('knockout')
const cupLoading = ref(false)
const cupRulesOpen = ref(false)
const rows = computed<Row[]>(() =>
    tab.value === 'daily' ? lb.daily.value : tab.value === 'cup' ? cupBoard.value : lb.weekly.value,
)
// Podium renders 2nd · 1st · 3rd so the champion holds the center.
const podium = computed(() => {
    const top = rows.value.slice(0, 3)
    return [top[1], top[0], top[2]].filter((r): r is Row => !!r)
})
const rest = computed(() => rows.value.slice(3))

// Badge chips for every visible row — feature-detects until badges.sql +
// the user_id-exposing board functions are installed.
const { badges, fetchBadges } = useBadges()
// Presence rides along in the same pass: one batched call per board, and the
// dot answers "could I play them right now" without opening a profile.
const { presence, fetchPresence } = usePresence()
watch(rows, (rs) => {
    const ids = rs.map(r => r.user_id).filter((x): x is string => !!x)
    if (ids.length) {
        void fetchBadges(ids)
        void fetchPresence(ids)
        void fetchListMedals(ids)
    }
}, { immediate: true })

function badgeInfoFor(row: Row) {
    return row.user_id ? badges.value[row.user_id] : undefined
}

function switchTab(next: LeaderboardTab) {
    if (tab.value === next) return
    tab.value = next
    track('leaderboard_tab_viewed', { tab: next })
    // Keep the URL on the board being shown, so it stays shareable and the
    // browser's back button walks the tabs.
    navigate({ name: 'leaderboard', tab: next })
}

// Back and forward change the route without re-mounting this page, so the
// tab has to follow the URL or the browser buttons move the address bar and
// leave the board behind.
watch(currentRoute, (r) => {
    if (r.name !== 'leaderboard') return
    tab.value = r.tab ?? 'daily'
})

// A deep link can land before the feature probe finishes. If the all-time
// board turns out not to be installed, fall back rather than showing a tab
// that is not there.
watch(() => lb.alltimeAvailable.value, (ok) => {
    if (!ok && tab.value === 'alltime') tab.value = 'daily'
})
// Same for the cup tab outside a cup week.
watch([cupProbed, cup], ([done, c]) => {
    if (done && !c && tab.value === 'cup') tab.value = 'daily'
})

// 'global' rather than an absent param: an unset value would be
// indistinguishable from the event not firing at all in GA4.
function onCountryChange(next: string | null) {
    track('leaderboard_filtered', { country: next ?? 'global' })
    void lb.setCountry(next)
}

function openProfile(row: Row) {
    if (row.share_code) navigate({ name: 'profile', code: row.share_code })
}

function medalClass(rank: number): string {
    return rank === 1 ? 'gold' : rank === 2 ? 'silver' : rank === 3 ? 'bronze' : ''
}

function clock(secs: number): string {
    if (!secs || secs <= 0) return '—'
    return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`
}

function metric(row: Row): { main: string; sub: string; out: boolean } {
    if ('points' in row) return { main: row.points.toLocaleString('en-US'), sub: '', out: false }
    if ('result' in row) {
        return row.result === 'won'
            ? { main: `${row.effort} MOVES`, sub: clock(row.duration_secs), out: false }
            : { main: row.result.toUpperCase(), sub: '', out: true }
    }
    return { main: `${row.wins}W`, sub: `${row.games} GAMES`, out: false }
}

const SPOT_META = {
    fastest_win: { label: 'FASTEST WIN', icon: Zap, fmt: clock },
    biggest_stack: { label: 'STACK SURVIVOR', icon: Shield, fmt: (v: number) => `+${v}` },
    most_wins: { label: 'MOST WINS', icon: Crown, fmt: (v: number) => `${v}W` },
} as const

// The daily board keys on the viewer's local date, so the deal flips at
// their local midnight.
const now = ref(Date.now())
let ticker: number | undefined
const dealCountdown = computed(() =>
    formatCountdown(msUntilLocalMidnight(new Date(now.value))),
)

// The gold line sits above the first row under the bar.
const firstBelowBar = computed(() => {
    const c = cup.value
    if (tab.value !== 'cup' || !c) return null
    return cupBoard.value.slice(3).find(r => r.points < c.bar)?.rank ?? null
})
function belowBar(row: Row): boolean {
    return tab.value === 'cup' && !!cup.value && 'points' in row && row.points < cup.value.bar
}
const cupClosed = computed(() => !!cup.value && now.value >= Date.parse(cup.value.closes_at))
const cupBarLabel = computed(() => {
    const c = cup.value
    if (!c) return ''
    if (cupClosed.value) return 'The final bar'
    if (!c.bar_live) return `${Math.max(0, CUP_SPOTS - c.above_bar)} spots left`
    return c.next_rise_at ? `Rises in ${shortCountdown(Date.parse(c.next_rise_at) - now.value)}` : 'Set until the close'
})
// ── The cup's right column and timeline ───────────────────────────────────
const raceCard = computed(() => (cup.value ? cupCard(cup.value, now.value) : null))
const raceFill = computed(() => {
    const p = raceCard.value?.progress
    return p ? `${Math.min(100, Math.round((p.mine / p.target) * 100))}%` : '0%'
})
const railCountdown = computed(() => (cup.value ? cupCountdown(cup.value.closes_at, now.value, cup.value.id) : null))
const barRise = computed(() => (cup.value ? cup.value.bar - cup.value.start_bar : 0))
/** The bar hour by hour as a step line, once it has moved at least once. */
const barChart = computed(() => {
    const pts = barHistory.value.map(h => h.bar)
    if (pts.length < 2 || pts[pts.length - 1] === pts[0]) return null
    const w = 320, h = 72
    const min = Math.min(...pts), max = Math.max(...pts)
    const y = (v: number) => Math.round(h - 4 - ((v - min) / (max - min)) * (h - 8))
    const x = (i: number) => Math.round((i / (pts.length - 1)) * w)
    const line = pts.map((v, i) => (i ? `H${x(i)}V${y(v)}` : `M0,${y(v)}`)).join('')
    return { w, h, line, area: `${line}V${h}H0Z` }
})
const timelineTotal = computed(() => timeline.value[0]?.total ?? timeline.value.length)
// Live while the cup tab is open: moments arrive as they happen, and a moment
// re-reads the standings (useCup spaces those reads at least 20 seconds apart).
let releaseLive: (() => void) | null = null
watch(tab, (t) => {
    if (t === 'cup' && !releaseLive) releaseLive = watchCupLive()
    else if (t !== 'cup' && releaseLive) { releaseLive(); releaseLive = null }
}, { immediate: true })
onUnmounted(() => { releaseLive?.(); releaseLive = null })
watch(momentTick, () => { if (tab.value === 'cup') void loadCupBoard() })
const timelineOpen = ref(false)
const { screenWidth } = useScreenSize()
const sheetWide = computed(() => screenWidth.value >= 760)
// The chart only shows in the wide layout's right column: load it when that layout appears.
watch(() => (tab.value === 'cup' && cup.value && screenWidth.value >= 1180 ? cup.value.id : 0), (id) => {
    if (id) void loadBarHistory(id)
}, { immediate: true })
function openTimeline() {
    if (cup.value) track('cup_timeline_opened', { cup: cup.value.id })
    timelineOpen.value = true
}
function badgeFor(uid: string) {
    return badges.value[uid]
}
// Timeline players get their level shields too.
watch([timeline, tab], ([ms, t]) => {
    if (t !== 'cup') return
    const ids = ms.map(m => m.user_id).filter((x): x is string => !!x)
    if (ids.length) void fetchBadges(ids)
}, { immediate: true })

function openCupRules() {
    if (!cup.value) return
    track('cup_rules_opened', { cup: cup.value.id })
    cupRulesOpen.value = true
}

const footerLine = computed(() => {
    if (tab.value === 'cup') {
        const c = cup.value
        if (!c?.players) return ''
        const parts = [`${c.players.toLocaleString('en-US')} PLAYERS IN THE CUP THIS WEEK`]
        if (c.my_rank && c.my_rank > cupBoard.value.length) parts.unshift(`YOU'RE #${c.my_rank} WITH ${(c.my_points ?? 0).toLocaleString('en-US')}`)
        return parts.join(' · ')
    }
    const ctx = tab.value === 'daily' ? lb.dailyContext.value : lb.weeklyContext.value
    const parts: string[] = []
    if (ctx?.total_players) {
        const scope = tab.value === 'daily' ? 'TODAY' : 'THIS WEEK'
        if (ctx.my_rank) {
            const pct = Math.max(1, Math.ceil((ctx.my_rank / ctx.total_players) * 100))
            parts.push(`YOU'RE #${ctx.my_rank} · TOP ${pct}% OF ${ctx.total_players} PLAYERS ${scope}`)
        } else {
            parts.push(`${ctx.total_players} PLAYERS ${scope}`)
        }
    }
    if (tab.value === 'daily') parts.push(`NEW DEAL IN ${dealCountdown.value}`)
    return parts.join(' · ')
})

// Pods pop and rows stagger in on load and tab switch. Final state matches
// the natural layout and clears inline props, so GSAP never fights Vue.
function animateIn() {
    if (motion.reduced) return
    const pods = podiumEl.value?.querySelectorAll('.lb-pod')
    if (pods?.length) {
        gsap.set(pods, { opacity: 0, y: 10, scale: 0.96 })
        motion.soft(pods, { opacity: 1, y: 0, scale: 1, stagger: 0.05, clearProps: 'all' })
    }
    const rowEls = listEl.value?.querySelectorAll('.lb-row')
    if (rowEls?.length) {
        gsap.set(rowEls, { opacity: 0, y: 8 })
        motion.soft(rowEls, { opacity: 1, y: 0, stagger: 0.025, clearProps: 'all' })
    }
}

watch([tab, () => lb.loading.value], async () => {
    await nextTick()
    animateIn()
})

/** The cup tab exists only while a cup runs; its standings load only when it is open. */
async function loadCupTab() {
    cupLoading.value = true
    try {
        await loadCup(authStore.user?.id ?? null)
        if (tab.value === 'cup') await loadCupBoard()

    } finally {
        cupLoading.value = false
    }
}
watch(tab, (t) => { if (t === 'cup') void loadCupTab() })

onMounted(() => {
    void lb.fetchBoards()
    // Separate probe: a project without leaderboards-alltime.sql keeps the
    // other two tabs rather than losing the whole page.
    void lb.fetchAlltime()
    void loadCupTab()
    // Ticks to the second: at 30s with whole-minute display the number sat
    // unchanged for up to a minute and read as static text.
    ticker = window.setInterval(() => { now.value = Date.now() }, 1000)
})
onUnmounted(() => { if (ticker) clearInterval(ticker) })
</script>

<style scoped>
.lb-page {
  min-height: 100vh;
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  background: var(--bg-void, #0a0a0a);
}

.lb-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-3);
  padding: var(--spacing-4) var(--spacing-6);
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
}

.back-link {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-1);
  background: none;
  border: none;
  padding: var(--spacing-2);
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  letter-spacing: 0.12em;
  color: var(--text-secondary);
  cursor: pointer;
  min-height: 44px;
  white-space: nowrap;
}

.back-link:hover {
  color: var(--color-neon-blue);
}

.lb-title {
  font-family: var(--font-display);
  font-size: 1.2rem;
  letter-spacing: 0.14em;
  color: var(--text-primary);
  margin: 0;
}

/* Balances the back link so the title stays centered. */
.lb-topbar-spacer {
  width: 72px;
}

.lb-body {
  flex: 1;
  width: 100%;
  max-width: 720px;
  margin: 0 auto;
  padding: var(--spacing-4) var(--spacing-4) var(--spacing-8);
  display: flex;
  flex-direction: column;
  gap: var(--spacing-4);
}

.lb-tabs-wrap {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--bg-void, #0a0a0a);
  padding: var(--spacing-2) 0;
}

.lb-tabs {
  display: flex;
  padding: 3px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.02);
}

.lb-tab {
  flex: 1;
  background: none;
  border: none;
  border-radius: 999px;
  padding: var(--spacing-2) var(--spacing-3);
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  letter-spacing: 0.12em;
  color: var(--text-muted);
  cursor: pointer;
  min-height: 38px;
}

.lb-tab.active {
  background: rgba(0, 229, 255, 0.12);
  color: var(--color-neon-blue);
}

.lb-empty {
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  color: var(--text-muted);
  text-align: center;
  padding: var(--spacing-8) 0;
  margin: 0;
}

/* ---- Podium ---- */

.lb-podium {
  display: flex;
  align-items: flex-end;
  justify-content: center;
  gap: var(--spacing-3);
  padding: var(--spacing-4) 0 var(--spacing-2);
}

.lb-pod {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-1);
  flex: 1;
  max-width: 180px;
  min-width: 0;
  padding: var(--spacing-3) var(--spacing-2);
  background: rgba(255, 255, 255, 0.02);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: var(--radius-md);
  font: inherit;
  color: inherit;
}

.lb-pod.clickable { cursor: pointer; }
.lb-pod.clickable:hover { border-color: rgba(0, 229, 255, 0.4); }

.lb-pod--1 {
  padding-top: var(--spacing-4);
  padding-bottom: var(--spacing-4);
  border-color: rgba(255, 215, 0, 0.35);
  background: rgba(255, 215, 0, 0.03);
}

.lb-pod.me { box-shadow: 0 0 0 1px rgba(0, 229, 255, 0.5); }

.lb-pod-crown {
  color: #ffd700;
  filter: drop-shadow(0 0 4px rgba(255, 215, 0, 0.5));
}

.lb-pod-emblem { --av-size: 52px; }
.lb-pod--1 .lb-pod-emblem { --av-size: 64px; }

/* Medal badge overlaps the avatar's lower edge, between presence and pip. */
.lb-pod-badge {
  width: 20px;
  height: 20px;
  margin-top: -12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  font-family: var(--font-mono);
  font-size: 0.62rem;
  font-weight: 700;
  color: #0a0a0a;
  background: rgba(255, 255, 255, 0.3);
  z-index: 1;
}

.lb-pod-badge.gold { background: #ffd700; box-shadow: 0 0 8px rgba(255, 215, 0, 0.45); }
.lb-pod-badge.silver { background: #c9ced6; }
.lb-pod-badge.bronze { background: #cd7f32; }

.lb-pod-who {
  display: flex;
  align-items: center;
  gap: var(--spacing-1);
  max-width: 100%;
  margin-top: var(--spacing-1);
}

.lb-pod-name {
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  letter-spacing: 0.06em;
  color: var(--text-primary);
}

.lb-pod.me .lb-pod-name { color: var(--color-neon-blue); }

.lb-pod-metric {
  font-family: var(--font-display);
  font-size: 0.95rem;
  letter-spacing: 0.06em;
  color: var(--color-hazard, #ffcc00);
}

.lb-pod--1 .lb-pod-metric { font-size: 1.1rem; }

.lb-pod-metric.out { color: var(--color-alert, #ff2a2a); font-size: 0.7rem; }

.lb-pod-sub {
  font-family: var(--font-mono);
  font-size: 0.6rem;
  letter-spacing: 0.1em;
  color: var(--text-muted);
  min-height: 0.8em;
}

/* ---- List (rank 4+) ---- */

.lb-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}

.lb-row {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  padding: var(--spacing-3) var(--spacing-3);
  border-bottom: 1px solid rgba(255, 255, 255, 0.05);
  font-family: var(--font-mono);
  font-size: var(--text-sm);
}

.lb-row.clickable { cursor: pointer; }

.lb-row.clickable:hover {
  background: rgba(255, 255, 255, 0.03);
}

.lb-row.clickable:hover .lb-name { color: var(--color-neon-blue); }

.lb-row.me {
  background: rgba(0, 229, 255, 0.06);
  border: 1px solid rgba(0, 229, 255, 0.35);
  border-radius: var(--radius-sm);
}

.lb-rank {
  width: 2.2rem;
  flex-shrink: 0;
  text-align: right;
  color: var(--text-muted);
  font-size: var(--text-sm);
  letter-spacing: 0.04em;
}

.lb-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-primary);
  letter-spacing: 0.04em;
}

.lb-row.me .lb-name {
  color: var(--color-neon-blue);
}

.lb-medal {
  flex-shrink: 0;
  width: 16px;
  height: 16px;
  object-fit: contain;
  vertical-align: -2px;
}

.lb-flag {
  flex-shrink: 0;
  font-size: var(--text-sm);
  line-height: 1;
}

.lb-ident {
  flex: 1;
  min-width: 0;
}

.lb-score {
  flex-shrink: 0;
  color: rgba(0, 229, 255, 0.85);
  letter-spacing: 0.06em;
  font-size: var(--text-xs);
}

.lb-score.out { color: rgba(255, 42, 42, 0.75); }

.lb-context {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  letter-spacing: 0.1em;
  color: var(--color-hazard, #ffcc00);
  text-align: center;
  padding: var(--spacing-2) 0;
  margin: 0;
}

/* ---- Weekly records strip ---- */

.lb-records {
  margin-top: var(--spacing-2);
}

.lb-records-title {
  font-family: var(--font-display);
  font-size: 0.8rem;
  letter-spacing: 0.14em;
  color: var(--text-muted);
  margin: 0 0 var(--spacing-2);
}

.lb-records-strip {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: var(--radius-sm);
  overflow: hidden;
}

.lb-record {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: var(--spacing-3) var(--spacing-2);
  background: none;
  border: none;
  border-left: 1px solid rgba(255, 255, 255, 0.08);
  cursor: pointer;
  min-width: 0;
}

.lb-record:first-child { border-left: none; }
.lb-record:disabled { cursor: default; }
.lb-record:hover:not(:disabled) { background: rgba(255, 204, 0, 0.04); }

.lb-record-kind {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-1);
  font-family: var(--font-mono);
  font-size: 0.55rem;
  letter-spacing: 0.1em;
  color: var(--text-muted);
  white-space: nowrap;
}

.lb-record-value {
  font-family: var(--font-display);
  font-size: 1rem;
  color: var(--color-hazard, #ffcc00);
}

.lb-record-name {
  font-family: var(--font-mono);
  font-size: 0.62rem;
  color: var(--text-secondary);
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

@media (max-width: 480px) {
  .lb-score { font-size: 0.65rem; }
  .lb-row { gap: var(--spacing-2); padding: var(--spacing-3) var(--spacing-2); }
  .lb-podium { gap: var(--spacing-2); }
  .lb-pod { padding: var(--spacing-2) var(--spacing-1); }
  .lb-pod-name { font-size: 0.62rem; }
}

/* ---- Mercy Cup tab ---- */

.lb-tab--cup.active {
  background: color-mix(in srgb, var(--color-cup) 14%, transparent);
  color: var(--color-cup);
}

.lb-cup {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  min-height: 52px;
  padding: var(--spacing-1) var(--spacing-4) var(--spacing-1) var(--spacing-3);
  background:
    radial-gradient(100% 90% at 0% 0%, color-mix(in srgb, var(--color-cup) 12%, transparent), transparent 70%),
    var(--surface-metal-dark);
  border: 1px solid color-mix(in srgb, var(--color-cup) 28%, transparent);
  border-radius: var(--radius-lg);
  font-family: var(--font-body);
  white-space: nowrap;
}

.lb-cup-medal {
  flex: none;
  width: 28px;
  height: 28px;
}

.lb-cup-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  font-family: var(--font-display);
  font-size: var(--text-base);
  color: var(--text-primary);
}

.lb-cup-bar {
  font-size: var(--text-sm);
  color: var(--text-secondary);
}

.lb-cup-bar b {
  color: var(--color-cup);
  font-variant-numeric: tabular-nums;
}

.lb-cup-rules {
  min-height: 44px;
  margin-left: auto;
  padding: 0;
  border: none;
  background: none;
  font-family: var(--font-body);
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-cup);
  cursor: pointer;
}

/* The cup tab breathes like the lobby: one gap between every block, so the
   podium drops its own padding there. */
.lb-body--cup {
  gap: var(--spacing-6);
}

.lb-body--cup .lb-podium {
  padding-top: 0;
  padding-bottom: 0;
}

.lb-race {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
  padding: var(--spacing-4);
  background: var(--surface-metal-dark);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: var(--radius-lg);
}

.lb-race-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.lb-race-label,
.lb-w-label {
  font-size: var(--text-xs);
  font-weight: 700;
  letter-spacing: 0.12em;
  color: var(--text-secondary);
}

.lb-race-live {
  display: flex;
  align-items: center;
  gap: var(--spacing-1);
  font-size: var(--text-xs);
  font-weight: 700;
  letter-spacing: 0.12em;
  color: color-mix(in srgb, var(--color-neon-green) 85%, white);
}

.lb-race-dot {
  width: 6px;
  height: 6px;
  border-radius: var(--radius-pill);
  background: var(--color-neon-green);
}

.lb-race-all {
  align-self: flex-start;
  display: flex;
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

/* The right column exists only on wide screens. */
.lb-rail {
  display: none;
}

.lb-w {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-3);
  padding: var(--spacing-4);
  background: var(--surface-metal-dark);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: var(--radius-lg);
}

.lb-w--cup,
.lb-w--prize {
  background:
    radial-gradient(120% 140% at 0% 0%, color-mix(in srgb, var(--color-cup) 12%, transparent), transparent 60%),
    var(--surface-metal-dark);
  border-color: color-mix(in srgb, var(--color-cup) 28%, transparent);
}

.lb-w-cup,
.lb-w-prize {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
}

.lb-w-cup-titles {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-1);
  min-width: 0;
}

.lb-w-cup-name {
  font-family: var(--font-display);
  font-size: var(--text-lg);
  color: var(--text-primary);
}

.lb-w-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: var(--spacing-3);
}

.lb-w-quiet {
  font-size: var(--text-sm);
  color: var(--text-secondary);
}

.lb-w-strong {
  font-weight: 700;
  color: var(--text-primary);
  font-variant-numeric: tabular-nums;
}

.lb-w-link {
  display: flex;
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

.lb-w-hero {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--spacing-2) var(--spacing-3);
}

.lb-w-hero-value,
.lb-w-2x {
  font-family: var(--font-display);
  font-size: var(--text-3xl);
  line-height: 1;
  color: var(--color-cup);
}

.lb-w-2x {
  font-size: var(--text-display);
}

.lb-w-hero-label {
  font-size: var(--text-base);
  color: var(--text-primary);
}

.lb-w-bar {
  font-family: var(--font-display);
  font-size: var(--text-2xl);
  line-height: 1;
  color: var(--text-primary);
  font-variant-numeric: tabular-nums;
}

.lb-w-up {
  font-size: var(--text-sm);
  color: color-mix(in srgb, var(--color-neon-green) 85%, white);
}

.lb-w-track {
  display: block;
  height: 6px;
  border-radius: var(--radius-pill);
  background: var(--bg-concrete-light);
  overflow: hidden;
}

.lb-w-fill {
  display: block;
  height: 100%;
  background: var(--color-cup);
}

.lb-w-chart {
  display: block;
  width: 100%;
  height: 72px;
}

.lb-w-chart-area {
  fill: color-mix(in srgb, var(--color-cup) 12%, transparent);
}

.lb-w-chart-line {
  fill: none;
  stroke: var(--color-cup);
  stroke-width: 2;
}

/* The left column only exists as a box on a wide cup tab. */
.lb-main {
  display: contents;
}

/* Wide screens: standings on the left, the cup's cards on the right. */
@media (min-width: 1180px) {
  .lb-body--cup {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 360px;
    column-gap: var(--spacing-6);
    align-items: start;
    max-width: 1120px;
  }

  .lb-body--cup > .lb-tabs-wrap {
    grid-column: 1 / -1;
  }

  .lb-body--cup > .lb-main {
    grid-column: 1;
    grid-row: 2;
    display: flex;
    flex-direction: column;
    gap: var(--spacing-6);
    min-width: 0;
  }

  .lb-body--cup .lb-cup,
  .lb-body--cup .lb-race--inline {
    display: none;
  }

  .lb-body--cup > .lb-rail {
    grid-column: 2;
    grid-row: 2;
    display: flex;
    flex-direction: column;
    gap: var(--spacing-4);
  }
}

.lb-bar-line {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
  padding: var(--spacing-2) 0;
  font-family: var(--font-body);
  font-size: var(--text-xs);
  font-weight: 600;
  letter-spacing: 0.12em;
  color: var(--color-cup);
}

.lb-bar-line::before,
.lb-bar-line::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--color-cup-dim);
}

.lb-row.below {
  opacity: 0.55;
}

.lb-cup-toggle {
  align-self: flex-end;
  min-height: 44px;
  margin: calc(-1 * var(--spacing-3)) 0 var(--spacing-1);
  padding: 0;
  border: none;
  background: none;
  font-family: var(--font-body);
  font-size: var(--text-sm);
  color: var(--color-cup);
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}

.lb-list--cup .lb-score {
  color: var(--color-cup);
}

.lb-list--cup .lb-row.me .lb-name {
  color: var(--color-cup);
}

.lb-list--cup .lb-row.me {
  background: color-mix(in srgb, var(--color-cup) 9%, transparent);
  border-color: color-mix(in srgb, var(--color-cup) 35%, transparent);
}
</style>
