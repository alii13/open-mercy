<template>
  <Teleport to="body">
    <div class="ca-overlay" @click.self="close(slideOf(), 'backdrop')">
      <div
        class="ca"
        :class="wide ? 'ca--wide' : 'ca--sheet'"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ca-title"
      >
        <span v-if="!wide" class="ca-grabber" aria-hidden="true" />

        <!-- Swipe between the slides, or tap the gold button. Each slide carries its own button. -->
        <div ref="trackEl" class="ca-track">
          <section class="ca-slide" aria-label="Slide 1 of 3">
            <div class="ca-visual ca-visual--lit">
              <img v-if="gold" :src="gold" alt="" class="ca-medal" width="512" height="512" decoding="async" />
            </div>
            <div class="ca-copy">
              <p class="ca-eyebrow">{{ countdown.label }} <span class="ca-clock">{{ countdown.clock }}</span></p>
              <h2 id="ca-title" class="ca-headline">
                <span class="ca-hero">#{{ cup.id }}</span>
                <span class="ca-hero-side">
                  <span class="ca-hero-title">MERCY CUP</span>
                  <span class="ca-hero-note">{{ week }}</span>
                </span>
              </h2>
              <p class="ca-body">{{ cup.id === 1 ? 'Our first tournament. ' : '' }}Every game you finish from Monday to Friday earns cup points. The top 50 play live for the cup on the weekend.</p>
              <div class="ca-actions">
                <span class="ca-dots" aria-hidden="true"><i class="on" /><i /><i /></span>
                <button :ref="el => (goEls[0] = el as HTMLButtonElement)" type="button" class="ca-go" @click="go(1)">HOW IT WORKS</button>
                <button type="button" class="ca-skip" @click="close(0, 'not_now')">Not now</button>
              </div>
            </div>
          </section>

          <section class="ca-slide" aria-label="Slide 2 of 3">
            <div class="ca-visual">
              <div class="ca-path">
                <p class="ca-path-race">MON TO {{ closeLabel }} · EVERYONE PLAYS</p>
                <ol class="ca-stops">
                  <li v-for="r in rounds" :key="r.name">
                    <span class="ca-stop-n">{{ r.n }}</span>
                    <span class="ca-stop-day">{{ r.day }}<span class="ca-stop-time">{{ r.time }}</span></span>
                    <span class="ca-stop-name">{{ r.name }}</span>
                  </li>
                  <li class="ca-stop-win">
                    <img v-if="goldSmall" :src="goldSmall" alt="" width="56" height="56" />
                    <span class="ca-stop-day">#1</span>
                    <span class="ca-stop-name">Champion</span>
                  </li>
                </ol>
              </div>
            </div>
            <div class="ca-copy">
              <p class="ca-eyebrow">HOW IT WORKS</p>
              <h3 class="ca-title">MAKE THE TOP 50 BY FRIDAY</h3>
              <p class="ca-body">To get in you need {{ cup.start_bar.toLocaleString('en-US') }} points. Once 50 players pass that, the bar rises every hour. On the weekend every table plays 3 games, and the players with the most points go through.</p>
              <div class="ca-actions">
                <span class="ca-dots" aria-hidden="true"><i /><i class="on" /><i /></span>
                <button :ref="el => (goEls[1] = el as HTMLButtonElement)" type="button" class="ca-go" @click="go(2)">WHAT YOU WIN</button>
                <button type="button" class="ca-skip" @click="close(1, 'not_now')">Not now</button>
              </div>
            </div>
          </section>

          <section class="ca-slide" aria-label="Slide 3 of 3">
            <div class="ca-visual">
              <div class="ca-perk">
                <span class="ca-perk-x">2X</span>
                <span class="ca-perk-title">POINTS ON EVERYTHING</span>
                <span class="ca-perk-note">24 HOURS FOR THE CHAMPION</span>
              </div>
            </div>
            <div class="ca-copy">
              <h3 class="ca-eyebrow">WHAT YOU WIN</h3>
              <p class="ca-body ca-body--tight">Win the cup and every game you play counts double. It's your shot at the top of the leaderboard.</p>
              <ul class="ca-doubles">
                <li><span class="ca-x">2x</span>Online tables, bots and today's deal</li>
                <li><span class="ca-x">2x</span>Wins, Mercy calls and every stack you survive</li>
                <li><span class="ca-x">2x</span>Your daily play bonus</li>
              </ul>
              <ul class="ca-prizes">
                <li><img v-if="goldSmall" :src="goldSmall" alt="" width="24" height="24" /><span class="ca-place ca-place--first">1ST</span>Gold medal and 24 hours of 2x</li>
                <li><img v-if="silver" :src="silver" alt="" width="24" height="24" /><span class="ca-place">2ND</span>Silver medal and 12 hours of 2x</li>
                <li><img v-if="bronze" :src="bronze" alt="" width="24" height="24" /><span class="ca-place">3RD</span>Bronze medal and 6 hours of 2x</li>
              </ul>
              <div class="ca-actions">
                <span class="ca-dots" aria-hidden="true"><i /><i /><i class="on" /></span>
                <template v-if="started">
                  <button :ref="el => (goEls[2] = el as HTMLButtonElement)" type="button" class="ca-go" @click="play">PLAY NOW</button>
                  <p class="ca-fine">Start your 2x whenever you like within 14 days of the final. Knockout seats need an account.{{ ios ? ' Apple is not a sponsor.' : '' }}</p>
                  <button type="button" class="ca-skip" @click="close(2, 'not_now')">Not now</button>
                </template>
                <!-- Before the start a game earns no cup points yet, so there is nothing to play for. -->
                <template v-else>
                  <button :ref="el => (goEls[2] = el as HTMLButtonElement)" type="button" class="ca-go" @click="close(2, 'got_it')">GOT IT</button>
                  <p class="ca-fine">Cup points count from {{ startDayLower }}. Knockout seats need an account.{{ ios ? ' Apple is not a sponsor.' : '' }}</p>
                </template>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { Capacitor } from '@capacitor/core'
import { cupClock, cupCountdown, cupMedal, cupWeekLabel, type MedalTier, type UpcomingCup } from '../utils/cup'
import { useInertApp } from '../composables/useInertApp'
import { useMultiplayerStore } from '../stores/multiplayerStore'
import { PUBLIC_TABLE_RULES } from '../utils/publicTable'
import { navigate } from '../utils/routes'
import { track } from '../utils/analytics'

const props = defineProps<{ cup: UpcomingCup }>()
const emit = defineEmits<{ close: [] }>()

// First, so the page behind is awake before focus goes back to the opener.
useInertApp()

// Same split as the announcement modal: a side column needs width and height.
const WIDE_QUERY = '(min-width: 760px) and (min-height: 600px)'
const wideMedia = window.matchMedia(WIDE_QUERY)
const wide = ref(wideMedia.matches)
const onWideChange = (e: MediaQueryListEvent) => { wide.value = e.matches }

const ios = Capacitor.getPlatform() === 'ios'
const week = computed(() => cupWeekLabel(props.cup.starts_at))
const started = Date.now() >= Date.parse(props.cup.starts_at)
// "Mon 14 Dec", in UTC like the cup itself.
const startDayLower = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
  .format(new Date(props.cup.starts_at)).replace(',', '')

// A live clock: to the start before the race, then to the close, then to each round.
const now = ref(Date.now())
let tick: ReturnType<typeof setInterval> | null = null
const countdown = computed(() => {
  const before = now.value < Date.parse(props.cup.starts_at)
  const next = before ? { label: 'STARTS IN', at: Date.parse(props.cup.starts_at) } : cupCountdown(props.cup.closes_at, now.value)
  return next
    ? { label: before ? 'STARTS IN' : next.label.toUpperCase(), clock: cupClock(next.at - now.value).toUpperCase() }
    : { label: 'EVERY WEEK', clock: '' }
})

// The close and each round, in the player's own time zone.
const dayFmt = new Intl.DateTimeFormat('en-US', { weekday: 'short' })
const timeFmt = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' })
const at = (hours: number) => new Date(Date.parse(props.cup.closes_at) + hours * 3_600_000)
const closeLabel = `${dayFmt.format(at(0)).toUpperCase()} ${timeFmt.format(at(0))}`
const rounds = [
  { n: 50, name: 'Round 1', hours: 23 },
  { n: 20, name: 'Semi-final', hours: 47 },
  { n: 4, name: 'Final', hours: 48 },
].map(r => ({ ...r, day: dayFmt.format(at(r.hours)).toUpperCase(), time: timeFmt.format(at(r.hours)) }))
// A cup whose medal is not rendered yet borrows cup #1's.
const medal = (tier: MedalTier, big = false) => cupMedal(props.cup.id, tier, big) ?? cupMedal(1, tier, big)
const gold = medal('gold', true)
const goldSmall = medal('gold')
const silver = medal('silver')
const bronze = medal('bronze')

const trackEl = ref<HTMLElement | null>(null)
const goEls: HTMLButtonElement[] = []
const opener = document.activeElement as HTMLElement | null
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** The slide in view, for the close event. */
function slideOf(): number {
  const t = trackEl.value
  return t && t.clientWidth ? Math.round(t.scrollLeft / t.clientWidth) : 0
}

function go(slide: number) {
  const t = trackEl.value
  if (!t) return
  t.scrollTo({ left: slide * t.clientWidth, behavior: reduceMotion ? 'auto' : 'smooth' })
  void nextTick(() => goEls[slide]?.focus({ preventScroll: true }))
}

function close(slide: number, how: 'not_now' | 'got_it' | 'backdrop' | 'escape') {
  track('cup_announce_closed', { cup: props.cup.id, slide: slide + 1, how })
  emit('close')
}

function play() {
  track('cup_announce_play', { cup: props.cup.id })
  emit('close')
  navigate({ name: 'home' })
  void useMultiplayerStore().quickMatch(PUBLIC_TABLE_RULES)
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') close(slideOf(), 'escape')
}

onMounted(() => {
  tick = setInterval(() => { now.value = Date.now() }, 1000)
  track('cup_announce_shown', { cup: props.cup.id })
  wideMedia.addEventListener('change', onWideChange)
  window.addEventListener('keydown', onKeydown)
  void nextTick(() => goEls[0]?.focus({ preventScroll: true }))
})

onUnmounted(() => {
  if (tick) clearInterval(tick)
  wideMedia.removeEventListener('change', onWideChange)
  window.removeEventListener('keydown', onKeydown)
  if (opener?.isConnected) opener.focus()
})
</script>

<style scoped>
.ca-overlay {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal);
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: rgba(0, 0, 0, 0.72);
}

.ca {
  display: flex;
  flex-direction: column;
  color: var(--text-primary);
  font-family: var(--font-body);
  background:
    radial-gradient(ellipse 90% 45% at 50% 0%, color-mix(in srgb, var(--color-cup) 16%, transparent), transparent 70%),
    var(--bg-concrete-light);
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
}

/* Phone: a bottom sheet, the picture on top of each slide. */
.ca--sheet {
  width: 100%;
  max-height: 92dvh;
  padding-top: var(--spacing-3);
  border-top: 1px solid color-mix(in srgb, var(--color-cup) 35%, transparent);
  border-radius: var(--radius-lg) var(--radius-lg) 0 0;
}

/* Desktop: one dialog, the picture in a darker side column. */
.ca--wide {
  align-self: center;
  width: min(960px, calc(100vw - 48px));
  max-height: calc(100dvh - 48px);
  border: 1px solid color-mix(in srgb, var(--color-cup) 25%, transparent);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-lg);
}

.ca-grabber {
  align-self: center;
  flex-shrink: 0;
  width: 36px;
  height: 4px;
  border-radius: var(--radius-pill);
  background: var(--surface-metal);
}

.ca-track {
  display: flex;
  overflow-x: auto;
  overflow-y: hidden;
  scroll-snap-type: x mandatory;
  overscroll-behavior: contain;
  scrollbar-width: none;
}

.ca-track::-webkit-scrollbar {
  display: none;
}

.ca-slide {
  flex: 0 0 100%;
  display: flex;
  flex-direction: column;
  min-width: 0;
  scroll-snap-align: start;
  scroll-snap-stop: always;
}

.ca--wide .ca-slide {
  flex-direction: row;
}

.ca-visual {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  height: 212px;
  padding: var(--spacing-3) var(--spacing-6) 0;
}

.ca--wide .ca-visual {
  flex: 0 0 420px;
  height: auto;
  padding: var(--spacing-12) var(--spacing-8);
  background:
    radial-gradient(ellipse 80% 60% at 50% 45%, color-mix(in srgb, var(--color-cup) 14%, transparent), transparent 70%),
    var(--surface-metal-dark);
}

/* The warm light the medals stand in. */
.ca-visual--lit::after {
  content: '';
  position: absolute;
  left: 50%;
  bottom: var(--spacing-4);
  width: 220px;
  height: 26px;
  translate: -50% 0;
  border-radius: 50%;
  background: radial-gradient(ellipse 50% 50% at 50% 50%, color-mix(in srgb, var(--color-cup-dim) 35%, transparent), transparent);
  pointer-events: none;
}

.ca--wide .ca-visual--lit::after {
  bottom: 22%;
}

.ca-medal {
  position: relative;
  width: 184px;
  height: 184px;
}

.ca--wide .ca-medal {
  width: 300px;
  height: 300px;
}

.ca-copy {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  padding: var(--spacing-2) var(--spacing-6) calc(var(--spacing-8) + env(safe-area-inset-bottom));
}

.ca--wide .ca-copy {
  justify-content: center;
  padding: var(--spacing-12);
}

.ca-eyebrow {
  margin: 0 0 var(--spacing-1);
  font-size: var(--text-xs);
  font-weight: 600;
  letter-spacing: 0.14em;
  color: var(--color-cup-dim);
}

.ca-headline {
  margin: 0;
  display: flex;
  align-items: center;
  gap: var(--spacing-4);
  font-weight: 400;
}

.ca-hero {
  font-family: var(--font-display);
  font-size: var(--text-hero);
  line-height: 1;
  color: var(--color-cup);
}

.ca-hero-side {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-1);
}

.ca-hero-title,
.ca-title {
  font-family: var(--font-display);
  font-size: var(--text-3xl);
  font-weight: 400;
  line-height: 1.1;
}

.ca-title {
  margin: 0;
}

.ca-hero-note {
  font-size: var(--text-base);
  font-weight: 600;
  letter-spacing: 0.06em;
}

.ca-body {
  margin: var(--spacing-3) 0 0;
  font-size: var(--text-base);
  line-height: 1.5;
  color: var(--text-secondary);
}

.ca-path {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-6);
  width: 100%;
  max-width: 356px;
}

.ca-path-race {
  margin: 0;
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  font-size: var(--text-xs);
  font-weight: 600;
  letter-spacing: 0.14em;
  color: var(--text-muted);
  white-space: nowrap;
}

.ca-path-race::before,
.ca-path-race::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--surface-metal);
}

.ca-stops {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  justify-content: space-between;
}

.ca-stops li {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-1);
  width: 72px;
}

.ca-stop-n {
  height: 56px;
  display: flex;
  align-items: center;
  font-family: var(--font-display);
  font-size: var(--text-display);
  line-height: 1;
}

.ca-stop-day {
  font-size: var(--text-xs);
  font-weight: 600;
  letter-spacing: 0.14em;
  color: var(--color-cup-dim);
}

.ca-stop-name {
  font-size: var(--text-sm);
  white-space: nowrap;
  color: var(--text-secondary);
}

.ca-stop-win .ca-stop-day,
.ca-stop-win .ca-stop-name {
  color: var(--color-cup);
  font-weight: 600;
}

.ca-clock {
  color: var(--text-primary);
  font-variant-numeric: tabular-nums;
}

.ca-stop-time {
  display: block;
  white-space: nowrap;
  letter-spacing: 0.06em;
  color: var(--text-primary);
}

/* The prize, shown as the perk it is. */
.ca-perk {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-2);
  text-align: center;
}

.ca-perk-x {
  font-family: var(--font-display);
  font-size: 96px;
  line-height: 0.9;
  color: var(--color-cup);
  text-shadow: 0 0 32px color-mix(in srgb, var(--color-cup) 35%, transparent);
}

.ca-perk-title {
  font-family: var(--font-display);
  font-size: var(--text-2xl);
  letter-spacing: 0.04em;
}

.ca-perk-note {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.16em;
  color: var(--text-secondary);
}

.ca-body--tight {
  margin-top: var(--spacing-1);
}

.ca-doubles {
  margin: var(--spacing-4) 0 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
  font-size: var(--text-base);
}

.ca-doubles li {
  display: flex;
  align-items: baseline;
  gap: var(--spacing-3);
}

.ca-x {
  flex: 0 0 20px;
  font-weight: 700;
  color: var(--color-cup);
}

.ca-prizes {
  margin: var(--spacing-4) 0 0;
  padding: var(--spacing-3) 0 0;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
  font-size: var(--text-sm);
  color: var(--text-secondary);
}

.ca-prizes li {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
}

.ca-prizes img {
  flex-shrink: 0;
}

.ca-place {
  flex: 0 0 36px;
  font-size: var(--text-xs);
  font-weight: 600;
  letter-spacing: 0.14em;
  color: var(--text-secondary);
}

.ca-place--first {
  color: var(--color-cup);
}

.ca-actions {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: var(--spacing-3);
  margin-top: auto;
  padding-top: var(--spacing-6);
}

.ca-dots {
  align-self: center;
  display: flex;
  gap: 6px;
}

.ca-dots i {
  width: 6px;
  height: 6px;
  border-radius: var(--radius-pill);
  background: var(--surface-metal);
}

.ca-dots i.on {
  width: 18px;
  background: var(--color-cup);
}

.ca-go {
  height: 56px;
  border: none;
  border-radius: var(--radius-lg);
  background: linear-gradient(180deg, var(--color-cup), var(--color-cup-dim));
  font-family: var(--font-display);
  font-size: var(--text-lg);
  letter-spacing: 0.06em;
  color: var(--bg-concrete);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

.ca-go:focus-visible,
.ca-skip:focus-visible {
  outline: 2px solid var(--color-cup);
  outline-offset: 3px;
}

.ca-fine {
  margin: 0;
  font-size: var(--text-sm);
  line-height: 1.4;
  text-align: center;
  color: var(--text-muted);
}

.ca-skip {
  align-self: center;
  min-height: 44px;
  padding: 0 var(--spacing-4);
  border: none;
  background: none;
  font-family: var(--font-body);
  font-size: var(--text-base);
  font-weight: 500;
  color: var(--text-secondary);
  text-decoration: underline;
  text-underline-offset: 4px;
  cursor: pointer;
}

@media (prefers-reduced-motion: no-preference) {
  .ca-go {
    transition: scale var(--duration-snap) var(--ease-snap);
  }

  .ca-go:active {
    scale: 0.96;
  }

  .ca--sheet {
    animation: ca-rise var(--duration-soft) var(--ease-strut) backwards;
  }

  .ca--wide {
    animation: ca-fade var(--duration-soft) var(--ease-strut) backwards;
  }
}

@media (prefers-reduced-motion: reduce) {
  .ca {
    animation: ca-fade var(--duration-snap) ease-out backwards;
  }
}

@keyframes ca-rise {
  from { transform: translateY(24px); opacity: 0; }
}

@keyframes ca-fade {
  from { opacity: 0; }
}
</style>
