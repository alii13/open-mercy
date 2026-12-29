<template>
  <Teleport to="body">
    <div class="game-over-overlay" :class="{ 'is-win': isWinner, 'is-loss': !isWinner, 'has-below': tableOf }" @click.capture="swallowEarlyTap" @click.self="atTable || tableOf ? $emit('rematch') : $emit('back-to-lobby')">
      <!-- Confetti only on win, rendered as CSS particles -->
      <div v-if="isWinner" class="confetti-layer" aria-hidden="true">
        <span v-for="i in 30" :key="i" class="confetti-piece" :style="confettiStyle(i)"></span>
      </div>

      <div class="modal-card" ref="modalRef">
        <!-- Stamp title -->
        <div class="stamp" :class="{ 'stamp-win': isWinner, 'stamp-loss': !isWinner }">
          <h1>{{ isWinner ? 'VICTORY' : isSpectator ? 'ELIMINATED' : 'DEFEATED' }}</h1>
          <div class="stamp-sub">{{ stampSub }}</div>
        </div>

        <p class="tagline">
          <template v-if="isWinner">You showed no mercy.</template>
          <template v-else-if="isSpectator">{{ winnerName }} took the table.</template>
          <template v-else>{{ villainQuote }}</template>
        </p>

        <!-- Stats grid -->
        <div class="stats-grid" v-if="hasStats">
          <div v-if="stats?.moves !== undefined" class="stat-cell">
            <div class="stat-value">{{ animated.moves }}</div>
            <div class="stat-label">MOVES</div>
          </div>
          <div v-else class="stat-cell">
            <div class="stat-value">{{ animated.cardsPlayed }}</div>
            <div class="stat-label">CARDS PLAYED</div>
          </div>
          <div class="stat-cell">
            <div class="stat-value">{{ animated.biggestStack }}</div>
            <div class="stat-label">STACK EATEN</div>
          </div>
          <div class="stat-cell">
            <div class="stat-value">{{ animated.unosCalled }}</div>
            <div class="stat-label">MERCY CALLS</div>
          </div>
          <div class="stat-cell">
            <div class="stat-value">{{ animated.peakHand }}</div>
            <div class="stat-label">PEAK HAND</div>
          </div>
        </div>

        <!-- A friend came to my table during this game: that comes before anything here. -->
        <div v-if="waitingFriend" class="waiting">
          <p class="waiting-line" role="status">{{ waitingFriend }} is waiting at your table</p>
          <button class="cta-primary cta-loss" type="button" @click="$emit('go-to-table')">GO TO YOUR TABLE</button>
          <button class="waiting-stay" type="button" @click="$emit('stay')">Stay for a rematch</button>
        </div>

        <template v-else>
        <!-- Primary CTA: dominant, color-matched to state -->
        <button v-if="replayDeal" class="cta-primary" :class="isWinner ? 'cta-win' : 'cta-loss'" @click="$emit('replay-deal')">
          REPLAY THIS DEAL
        </button>
        <button v-else class="cta-primary" :class="[isWinner ? 'cta-win' : 'cta-loss', { 'cta-named': tableOf }]" @click="$emit('rematch')">
          {{ tableOf ? `BACK TO ${shoutName(tableOf)}'S TABLE` : atTable ? 'BACK TO THE TABLE' : mode === 'sp' || canRematch ? 'REMATCH' : 'BACK TO LOBBY' }}
        </button>
        <p v-if="replayDeal" class="rematch-hint">Practice run. Only your first try counts.</p>
        <p v-else-if="notice" class="rematch-hint rematch-notice">{{ notice }}</p>
        <p v-else-if="atTable" class="rematch-hint">The next hand deals at this table in a few seconds.</p>
        <p v-else-if="mode === 'mp' && !canRematch && !tableOf" class="rematch-hint">The host can start a rematch — stay put.</p>

        <!-- The highest-intent moment in the app: you have just played these
             people, so the ask needs no search and no share code. -->
        <div v-if="followable.length" class="add-row">
          <span class="add-label">FOLLOW</span>
          <button
            v-for="o in followable"
            :key="o.userId"
            type="button"
            class="add-chip"
            :aria-label="followState[o.userId] ? undefined : `Follow ${o.name}`"
            :disabled="social.pendingIds.has(o.userId) || FINAL_FOLLOW_STATES.has(followState[o.userId] ?? '')"
            @click="followOpponent(o)"
          >
            <Avatar :uid="o.userId" :name="o.name" :size="20" />
            {{ followState[o.userId] ?? o.name }}
            <Check v-if="followState[o.userId] === 'FOLLOWING'" :size="14" :stroke-width="2" aria-hidden="true" />
            <UserPlus v-else :size="14" :stroke-width="2" aria-hidden="true" />
          </button>
        </div>

        <!-- Share row (win only — sharing a loss is tone-deaf, and a practice
             win is not a win anyone else can check) -->
        <div v-if="isWinner && !practice && !dare" class="share-row">
          <button
            class="share-btn share-x"
            type="button"
            aria-label="Share on X"
            title="Share on X"
            :disabled="sharingX"
            @click="onShareX"
          >
            <svg class="share-icon-svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path :d="siX.path" />
            </svg>
          </button>
          <button
            class="share-btn share-wa"
            type="button"
            :disabled="sharingWhatsapp"
            @click="onShareWhatsApp"
          >
            <svg class="share-icon-svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path :d="siWhatsapp.path" />
            </svg>
            WhatsApp
          </button>
          <button
            class="share-btn share-image"
            type="button"
            :disabled="generatingImage"
            @click="onShareImage"
          >
            <ImageDown class="share-icon-svg" :stroke-width="2" aria-hidden="true" />
            {{ generatingImage ? '…' : 'Image' }}
          </button>
        </div>


        <!-- Daily nudge — the game-over screen is the one surface every
             player reads, so today's deal earns its comeback pitch here.
             The parent decides eligibility (solo game, deal not yet played,
             and never after the daily itself); this just renders. -->
        <!-- Today's deal, finished: dare a friend with the same cards, or, after
             taking a friend's dare, the head-to-head. -->
        <div v-if="dare && !reminderLeads" class="daily-nudge" :class="{ 'daily-nudge--stack': dare.rival }">
          <Avatar v-if="dare.rival" :uid="dare.rival.uid" :name="dare.rival.name" :size="40" />
          <div class="daily-nudge-text">
            <span v-if="dare.rival" class="daily-nudge-title">{{ dare.rival.title }}</span>
            <span v-else class="daily-nudge-title">
              <Send :size="14" :stroke-width="2" aria-hidden="true" />
              DARE A FRIEND
            </span>
            <span class="daily-nudge-sub">{{ dare.rival ? dare.rival.line : dare.invite }}</span>
          </div>
          <button class="daily-nudge-btn" type="button" @click="sendDare">
            {{ dareSent === 'copied' ? 'COPIED' : dareSent === 'shared' ? 'SENT' : dare.rival ? 'SEND YOUR SCORE' : 'SEND DARE' }}
          </button>
        </div>

        <div v-if="daily && !dare && !claimSpotlight && !reminderAsk && !appAsk && !rateAsk" class="daily-nudge">
          <div class="daily-nudge-text">
            <span class="daily-nudge-title">
              <Flame :size="14" :stroke-width="2" aria-hidden="true" />
              <span class="daily-nudge-name">TODAY'S DEAL</span>
              <span v-if="daily.streak > 0" class="daily-nudge-streak">{{ daily.streak }}-day streak</span>
            </span>
            <span class="daily-nudge-sub">The same shuffle for the whole world. One scored attempt.</span>
          </div>
          <button class="daily-nudge-btn" type="button" @click="$emit('play-daily')">PLAY</button>
        </div>

        <!-- The daily reminder, asked on a game-over and never on a first
             visit. Takes the daily strip's slot: one hazard-yellow ask at a time. -->
        <!-- iPhone and Android browsers only: the same game as an app. Takes the
             reminder's slot, since on an iPhone tab that ask is "add to home screen". -->
        <div v-if="appAsk" class="claim-nudge">
          <div class="claim-nudge-text">
            <span class="claim-nudge-title">
              <Smartphone :size="14" :stroke-width="2" aria-hidden="true" />
              {{ store === 'google' ? 'ANDROID APP' : 'IPHONE APP' }}
            </span>
            <span class="claim-nudge-sub">Same game, full screen, no browser bar. {{ isAnonymous ? 'Save your stats first to keep them.' : 'Sign in there to keep your stats.' }}</span>
          </div>
          <a class="claim-nudge-btn" :href="store === 'google' ? GOOGLE_PLAY_URL : APP_STORE_URL" target="_blank" rel="noopener" @click="onAppAskTap">GET THE APP</a>
        </div>

        <!-- In the app, on a win Apple's rating sheet skipped: a plain link to
             the App Store review page. Takes the same slot as the app card. -->
        <div v-if="rateAsk" class="claim-nudge">
          <div class="claim-nudge-text">
            <span class="claim-nudge-title">
              <Star :size="14" :stroke-width="2" aria-hidden="true" />
              RATE OPEN MERCY
            </span>
            <span class="claim-nudge-sub">A rating helps new players find the game on the App Store.</span>
          </div>
          <button class="claim-nudge-btn" type="button" @click="onRateAskTap">RATE IT</button>
        </div>

        <div v-if="reminderAsk && !claimSpotlight && (!dare || reminderLeads)" class="daily-nudge">
          <div class="daily-nudge-text">
            <span class="daily-nudge-title">
              <Bell :size="14" :stroke-width="2" aria-hidden="true" />
              {{ reminderCopy.title }}
            </span>
            <span v-if="reminderAsk === 'on'" class="daily-nudge-sub" role="status">{{ reminderCopy.on }}</span>
            <!-- iPhone tab: push exists only in the home-screen app, which starts
                 with empty storage (no session, no day streak), so the player
                 signs in there; a guest has to save their stats first to have
                 an account to sign in to. -->
            <span v-else-if="reminderAsk === 'ios'" class="daily-nudge-sub">
              On iPhone, reminders work from the home-screen app: tap Share, then Add to Home Screen. It starts fresh, so <template v-if="isAnonymous">save your stats first and </template>sign in there to keep your account.
            </span>
            <template v-else>
              <span class="daily-nudge-sub">{{ reminderCopy.ask }}</span>
              <button v-if="reminderAsk === 'ask'" class="link-btn reminder-skip" type="button" @click="skipReminder">No thanks</button>
            </template>
          </div>
          <button v-if="reminderAsk === 'ios'" class="daily-nudge-btn" type="button" @click="iosNoted">GOT IT</button>
          <button v-else-if="reminderAsk !== 'on'" class="daily-nudge-btn" type="button" :disabled="reminderAsk === 'busy'" @click="remindMe">
            {{ reminderAsk === 'busy' ? 'ONE MOMENT' : 'REMIND ME' }}
          </button>
        </div>

        <!-- First win on this device: the claim pitch earns one prominent
             moment - stats, streak and share card die with the guest session,
             and right after a first win is when that costs something. Every
             later game-over falls back to the quiet footer link. -->
        <div v-if="claimSpotlight" class="claim-nudge">
          <div class="claim-nudge-text">
            <span class="claim-nudge-title">
              <UserPlus :size="14" :stroke-width="2" aria-hidden="true" />
              FIRST WIN LOGGED
            </span>
            <span class="claim-nudge-sub">It lives on this guest session only. Sign in to keep your stats, streak and share card.</span>
          </div>
          <button class="claim-nudge-btn" type="button" @click="$emit('upgrade-account')">SAVE MY STATS</button>
        </div>

        <!-- Footer: small dismissible links, not heavy CTAs -->
        <div class="footer-links">
          <button v-if="atTable || tableOf" class="link-btn" @click="$emit('back-to-lobby')">Leave table</button>
          <button v-else-if="mode === 'sp' || canRematch" class="link-btn" @click="$emit('back-to-lobby')">Back to menu</button>
          <button v-if="isAnonymous && !claimSpotlight" class="link-btn upgrade-link" @click="$emit('upgrade-account')">Save your stats <ArrowRight :size="14" :stroke-width="2" aria-hidden="true" /></button>
        </div>
        <a v-if="supportAsk" v-focus-ring class="support-badge" :href="SUPPORT_URL" target="_blank" rel="noopener" @click="track('support_tapped', { surface: 'game_over' })">
          <img src="/bmc/button-black.png" width="157" height="44" alt="Buy me a coffee to keep Open Mercy free (opens in a new tab)" />
        </a>
        </template>
      </div>

      <!-- A guest's own link, at the moment they have just seen what one is for. -->
      <section v-if="tableOf && ownSlug && !waitingFriend" class="own-table">
        <h2 class="own-table-title">You have a table too, {{ myName }}</h2>
        <p class="own-table-sub">Send this link and your friends sit down with you.</p>
        <div class="own-table-row">
          <span class="own-table-link"><span>open-mercy.com/</span><wbr><b>t/{{ ownSlug }}</b></span>
          <button class="own-table-send" type="button" @click="sendOwnTable">
            {{ ownSent === 'copied' ? 'Copied' : ownSent === 'shared' ? 'Sent' : 'Send' }}
          </button>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import gsap from 'gsap'
import { ArrowRight, Bell, Check, Flame, ImageDown, Send, Smartphone, Star, UserPlus } from 'lucide-vue-next'
import { Capacitor } from '@capacitor/core'
import { siX, siWhatsapp } from 'simple-icons'
import { useSocialStore } from '../../stores/socialStore'
import { followProblem, useFollow } from '../../composables/useFollow'
import Avatar from '../Avatar.vue'
import { sendText, shoutName } from '../../utils/dailyDare'
import { tableUrl } from '../../utils/tableLink'
import { generateShareImage, shareOrDownload } from '../../utils/shareImage'
import { shouldSpotlightClaim, markClaimSpotlightShown } from '../../utils/claimSpotlight'
import { track } from '../../utils/analytics'
import { askedToday, markReminderAnswered, markReminderAsked, reminderAskKind } from '../../utils/reminderAsk'
import { APP_STORE_URL } from '../../utils/appUpdate'
import { APP_REVIEW_URL, GOOGLE_PLAY_LIVE, GOOGLE_PLAY_URL, cardStore, deviceStore, markAppAskShown, markAppAskTapped, markRateAskShown, markRateAskTapped, noteAppWin, shouldAskForApp, shouldAskToRate } from '../../utils/appStoreAsks'
import { hourLabel, inApp, usualReminderHour } from '../../composables/useAppReminders'
import { useRetentionStore } from '../../stores/retentionStore'
import { enableReminders, reminderKey, reminderNeedsHomeScreen, reminderPermission } from '../../composables/useReminders'
import { SUPPORT_URL, markSupportShown, shouldShowSupportAfterWin } from '../../utils/support'

interface Stats {
  cardsPlayed: number
  biggestStack: number
  unosCalled: number
  peakHand: number
  /** Today's deal is scored in moves: cards played plus draws. */
  moves?: number
}

const props = defineProps<{
  isWinner: boolean
  winnerName: string
  opponentName: string
  stats?: Stats
  isAnonymous: boolean
  mode: 'sp' | 'mp'
  /** Multiplayer: the host can restart the same room; guests wait. */
  canRematch?: boolean
  /** A public table: everyone stays seated and the room deals the next hand itself. */
  atTable?: boolean
  /** Whose table this was, when it was a friend's: guests go back to it between games. */
  tableOf?: string
  /** The viewer's own link name, once known. */
  ownSlug?: string | null
  myName?: string
  /** Someone sat down at the viewer's own table during this game. */
  waitingFriend?: string | null
  /** One-line status under the CTA (e.g. "need 2 players"). */
  notice?: string | null
  /** The viewer was knocked out and watched the round end. */
  isSpectator?: boolean
  /** Knock-out placement, e.g. 3 of totalPlayers = "OUT 3RD OF 5". */
  placement?: number | null
  totalPlayers?: number
  /**
   * Today's-deal nudge. The parent decides eligibility (solo game, deal not
   * yet played today, never after the daily itself); null hides the strip.
   */
  daily?: { streak: number } | null
  /** Multiplayer: the humans you just played, for one-tap friend requests. */
  opponents?: { userId: string; name: string }[]
  /** Today's deal is done: the main button replays it for practice instead of a rematch. */
  replayDeal?: boolean
  /** This game was that practice replay. */
  practice?: boolean
  /**
   * Today's deal just finished. `text` is the message with its link; `rival`
   * is set when this run answered a friend's dare.
   */
  dare?: {
    text: string
    invite: string
    rival: { name: string; uid: string | null; title: string; line: string } | null
  } | null
}>()

defineEmits<{
  (e: 'rematch'): void
  (e: 'replay-deal'): void
  (e: 'play-daily'): void
  (e: 'back-to-lobby'): void
  (e: 'upgrade-account'): void
  (e: 'go-to-table'): void
  (e: 'stay'): void
}>()

// On a phone the last card sits where BACK TO MENU and the backdrop open, so a
// double tap on it would leave the result screen before it is seen. Taps in
// the first moment are swallowed here, not passed to the board beneath.
const EARLY_TAP_MS = 600
const shownAt = performance.now()
function swallowEarlyTap(e: MouseEvent) {
  if (performance.now() - shownAt >= EARLY_TAP_MS) return
  e.stopImmediatePropagation()
  e.preventDefault()
}

// Follows straight from the result screen. The store is read once on mount so
// someone you already follow never shows a chip.
const social = useSocialStore()
const { follow } = useFollow()
const followState = ref<Record<string, string>>({})
onMounted(() => { if (props.mode === 'mp' && props.opponents?.length && !social.unavailable) void social.catchUp() })

// At a friend's table the ask is the player's own link, and a friend waiting at
// theirs comes before any ask. Those wait for another game, unmarked.
const noAsks = !!props.tableOf || !!props.waitingFriend

// First win on this device: one game-over where the claim CTA is loud.
// Marked shown immediately - seen and ignored means quiet from then on.
const claimSpotlight = ref(false)
onMounted(() => {
    // The dare card is this screen's one ask, and a practice win is not a win
    // to save: either way the spotlight waits for the next win, unmarked.
    claimSpotlight.value = !appReminderFirst && !noAsks && !props.dare && !props.practice && shouldSpotlightClaim(props.isAnonymous, props.isWinner)
    if (claimSpotlight.value) {
        markClaimSpotlightShown()
        track('claim_spotlight_shown', {})
    }
})

const today = new Date().toISOString().slice(0, 10)

// In the apps the reminder goes ahead of every other ask, starting with
// the first finished game: most new players never open the app a second day, so
// a later moment misses them. The claim and rating asks wait for another game,
// and the daily's dare card comes back on "No thanks". Only a friend's dare
// result stays in front.
const appReminderFirst = inApp && !noAsks && !props.practice && !props.dare?.rival
    && reminderAskKind(reminderPermission.value, false) === 'ask' && !askedToday(today)

// The app card waits behind the claim spotlight and the dare.
const appAsk = ref(false)
const store = cardStore(deviceStore(navigator, window.matchMedia('(pointer: coarse)').matches), {
    userAgent: navigator.userAgent,
    native: Capacitor.isNativePlatform(),
    homeScreen: (navigator as Navigator & { standalone?: boolean }).standalone === true
        || window.matchMedia('(display-mode: standalone)').matches,
    googleLive: GOOGLE_PLAY_LIVE,
})
onMounted(() => {
    appAsk.value = !claimSpotlight.value && !noAsks && !props.dare && shouldAskForApp(!!store, today)
    if (!appAsk.value) return
    markAppAskShown(today)
    track('app_ask_shown', { mode: props.mode })
})

// The coffee link, quiet in the footer row, on one real win a day. The first
// win belongs to the claim spotlight, and a public table deals on regardless.
const supportAsk = ref(false)
onMounted(() => {
    supportAsk.value = props.isWinner && !props.practice && !props.atTable && !noAsks && !claimSpotlight.value
        && shouldShowSupportAfterWin(Capacitor.isNativePlatform(), today)
    if (!supportAsk.value) return
    markSupportShown(today)
    track('support_shown', { surface: 'game_over' })
})

function onAppAskTap() {
    markAppAskTapped()
    track('app_ask_tapped', { mode: props.mode })
}

// Apple's rating sheet, a moment after a win in the app, once the stamp has
// landed. On the wins the sheet skips, including every public-table win, the
// rate card links to the App Store's review page instead.
let reviewTimer: ReturnType<typeof setTimeout> | undefined
const rateAsk = ref(false)
onMounted(() => {
    if (!props.isWinner || props.practice) return
    const askForReview = props.atTable ? null : noteAppWin(__APP_VERSION__)
    if (appReminderFirst || noAsks) return // the win is counted, the asking waits
    if (askForReview) {
        reviewTimer = setTimeout(askForReview, 2000)
        return
    }
    rateAsk.value = !claimSpotlight.value && !props.dare && shouldAskToRate(Capacitor.getPlatform() === 'ios', today)
    if (!rateAsk.value) return
    markRateAskShown(today)
    track('rate_ask_shown', { mode: props.mode })
})
onUnmounted(() => clearTimeout(reviewTimer))

function onRateAskTap() {
    markRateAskTapped()
    track('rate_ask_tapped', { mode: props.mode })
    window.open(APP_REVIEW_URL, '_blank')
}

// The reminder ask waits behind the claim spotlight, and only shows on a
// deploy whose game server has reminders on.
// 'busy': subscribing can take several seconds on a slow link. 'ios': an
// iPhone tab, where the only route to reminders is the home-screen app.
const reminderAsk = ref<'ask' | 'ios' | 'busy' | 'on' | null>(null)
const reminderLeads = computed(() => appReminderFirst && !!reminderAsk.value && !props.dare?.rival)
onMounted(async () => {
    if (inApp) {
        if (!appReminderFirst) return
        reminderAsk.value = 'ask'
        markReminderAsked(today)
        track('reminder_ask_shown', { mode: props.mode })
        return
    }
    const kind = reminderAskKind(reminderPermission.value, reminderNeedsHomeScreen)
    // An iPhone tab is pointed at the App Store app, never at Add to Home Screen.
    if (claimSpotlight.value || appAsk.value || rateAsk.value || noAsks || props.dare || !kind || (kind === 'ios' && !!store)) return
    if (!(await reminderKey())) return
    reminderAsk.value = kind
    markReminderAsked()
    // Separate events, so the opt-in rate's denominator holds only real asks.
    track(kind === 'ios' ? 'reminder_ios_shown' : 'reminder_ask_shown', { mode: props.mode })
})

const retention = useRetentionStore()
const reminderCopy = computed(() => {
    if (!inApp) {
        return {
            title: "DON'T BREAK THE STREAK",
            ask: 'One ping a day when the new deal is ready, at the hour you usually play. Off anytime in settings.',
            on: "You're set. One reminder a day, only if you haven't played yet.",
        }
    }
    const hour = hourLabel(usualReminderHour.value)
    const streak = retention.effectiveStreak
    return streak >= 2
        ? {
            title: `${streak}-DAY STREAK`,
            ask: `Want a nudge around ${hour} so it doesn't slip? Only on days you haven't played.`,
            on: `You're set. We'll nudge you around ${hour} on days you haven't played.`,
        }
        : {
            title: 'DAILY DEAL',
            ask: `A new one lands tomorrow. Want a nudge around ${hour}? Only on days you haven't played.`,
            on: `You're set. See you tomorrow around ${hour}.`,
        }
})

const ownSent = ref<'shared' | 'copied' | null>(null)
async function sendOwnTable() {
    if (!props.ownSlug) return
    ownSent.value = await sendText(`Come and play cards at my table. ${tableUrl(props.ownSlug)}`)
    if (ownSent.value) track('table_link_sent', { from: 'result' })
}

const dareSent = ref<'shared' | 'copied' | null>(null)
async function sendDare() {
    if (!props.dare) return
    dareSent.value = await sendText(props.dare.text)
    if (dareSent.value) track('dare_sent', { from: props.dare.rival ? 'reply' : 'result', method: dareSent.value })
}

function iosNoted() {
    markReminderAnswered()
    reminderAsk.value = null
    track('reminder_ios_noted', {})
}

async function remindMe() {
    markReminderAnswered()
    reminderAsk.value = 'busy'
    reminderAsk.value = (await enableReminders()) === 'on' ? 'on' : null
}

function skipReminder() {
    markReminderAnswered()
    reminderAsk.value = null
    track('reminder_skipped', {})
}

// Guests see the chips too: pressing one opens the claim screen, and the follow
// finishes by itself once they are claimed.
const followable = computed(() => {
    if (props.mode !== 'mp' || social.unavailable) return []
    // Someone you follow or blocked gets no chip - but one you just pressed
    // keeps its place, or the chip would vanish on success and the tap would
    // read as nothing happening.
    return (props.opponents ?? []).filter(o => {
        const r = social.relation(o.userId)
        return (!r.iFollow && !r.blocked) || social.pendingIds.has(o.userId) || followState.value[o.userId]
    })
})

/** Outcomes a second press cannot improve. TRY AGAIN is deliberately absent:
 *  it is an instruction, and a disabled instruction is a dead end. */
const FINAL_FOLLOW_STATES = new Set(['FOLLOWING', 'LIMIT TODAY', "CAN'T FOLLOW"])

async function followOpponent(o: { userId: string, name: string }) {
    const result = await follow({ id: o.userId, name: o.name }, 'result')
    const label = result === 'followed' || result === 'already' ? 'FOLLOWING' : followProblem(result)?.toUpperCase()
    if (label) followState.value = { ...followState.value, [o.userId]: label }
}

const modalRef = ref<HTMLElement | null>(null)
const generatingImage = ref(false)
const sharingWhatsapp = ref(false)
const sharingX = ref(false)

// Rotating villain quotes on loss. Builds character without voice acting and
// stops the "{winner} walks away. You don't." line from grinding through
// every session. Picked once per mount so refreshing the loss screen doesn't
// shuffle the line mid-read.
const LOSS_QUOTES = [
  'Mercy is for cowards.',
  'You played. You lost. That’s the entire story.',
  'The bot does not forgive.',
  'Run it back. Or don’t. The deck doesn’t care.',
  'Some hands you fold. This was one of them.',
  'You came for a card game. You got a beatdown.',
  'Defeat tastes like every other day.',
  'The house always wins. Today the house was a bot.',
] as const

const villainQuote = LOSS_QUOTES[Math.floor(Math.random() * LOSS_QUOTES.length)]

function ordinal(n: number): string {
  const rem100 = n % 100
  if (rem100 >= 11 && rem100 <= 13) return `${n}TH`
  const suffix = { 1: 'ST', 2: 'ND', 3: 'RD' }[n % 10] ?? 'TH'
  return `${n}${suffix}`
}

const stampSub = computed(() => {
  if (props.isWinner) return 'NO MERCY DEALT'
  if (props.isSpectator && props.placement && props.totalPlayers) {
    return `OUT ${ordinal(props.placement)} OF ${props.totalPlayers}`
  }
  return 'NO MERCY SHOWN'
})

function sharePayload() {
  return {
    isWinner: props.isWinner,
    opponentName: props.opponentName,
    cardsPlayed: props.stats?.cardsPlayed ?? 0,
    biggestStack: props.stats?.biggestStack ?? 0,
    unosCalled: props.stats?.unosCalled ?? 0,
    peakHand: props.stats?.peakHand ?? 0,
    siteUrl: 'open-mercy.com',
  }
}

async function onShareImage() {
  if (generatingImage.value) return
  generatingImage.value = true
  try {
    const blob = await generateShareImage(sharePayload())
    if (blob) await shareOrDownload(blob)
  } finally {
    generatingImage.value = false
  }
}

// Touch devices (phones/tablets) are where the native Web Share sheet is the
// good UX — it hands the image straight to WhatsApp / X / iMessage. On
// desktop, navigator.share opens the clunky OS share sheet (e.g. macOS), which
// is NOT what someone clicking the X or WhatsApp button expects — they want
// the web composer. So we only take the native path on touch devices and open
// the platform web intent everywhere else.
function preferNativeShare(): boolean {
  if (typeof navigator === 'undefined') return false
  const coarsePointer = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches
  const hasTouch = (navigator.maxTouchPoints || 0) > 0
  return coarsePointer || hasTouch
}

// Shared share-with-image flow for X and WhatsApp. On touch devices, bundle the
// generated image with the text via the Web Share API so the target app picks
// it up natively. On desktop, X's twitter.com/intent and WhatsApp's wa.me don't
// accept image uploads via URL, so we open the platform-specific web composer
// (text + link). The image stays available via the dedicated IMAGE button.
async function shareWithImage(opts: { text: string; url: string; fallbackUrl: string }) {
  const navAny = navigator as Navigator & {
    canShare?: (data: { files?: File[] }) => boolean
    share?: (data: ShareData & { files?: File[] }) => Promise<void>
  }
  if (preferNativeShare() && navAny.canShare && navAny.share) {
    const blob = await generateShareImage(sharePayload())
    if (blob) {
      const file = new File([blob], 'open-mercy-win.png', { type: 'image/png' })
      if (navAny.canShare({ files: [file] })) {
        try {
          await navAny.share({
            files: [file],
            title: 'Open Mercy',
            text: `${opts.text}\n\n${opts.url}`,
          })
          return
        } catch {
          // User cancelled the share sheet — deliberate dismiss, don't
          // fall back to the URL or they'd get a second window.
          return
        }
      }
    }
  }
  // Desktop or unsupported browsers: open platform-specific web composer.
  window.open(opts.fallbackUrl, '_blank')
}

const SITE_URL = 'https://open-mercy.com'
const shareText = () => props.mode === 'mp'
  ? 'Just destroyed my friends in Open Mercy. No mercy given. Play me if you dare.'
  : 'Just destroyed the bot in Open Mercy. No mercy given. Play me if you dare.'

async function onShareWhatsApp() {
  if (sharingWhatsapp.value) return
  sharingWhatsapp.value = true
  track('share', { method: 'whatsapp', content_type: props.mode === 'mp' ? 'mp_win' : 'sp_win' })
  try {
    await shareWithImage({
      text: shareText(),
      url: SITE_URL,
      fallbackUrl: `https://wa.me/?text=${encodeURIComponent(`${shareText()}\n\n${SITE_URL}`)}`,
    })
  } finally {
    sharingWhatsapp.value = false
  }
}

async function onShareX() {
  if (sharingX.value) return
  sharingX.value = true
  track('share', { method: 'x', content_type: props.mode === 'mp' ? 'mp_win' : 'sp_win' })
  try {
    await shareWithImage({
      text: shareText(),
      url: SITE_URL,
      fallbackUrl: `https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText())}&url=${encodeURIComponent(SITE_URL)}`,
    })
  } finally {
    sharingX.value = false
  }
}

// Animated stat values — tick up from 0 to target over ~900ms.
const animated = ref<Required<Stats>>({ cardsPlayed: 0, biggestStack: 0, unosCalled: 0, peakHand: 0, moves: 0 })
const hasStats = computed(() => !!props.stats)

function tickUpStats() {
  if (!props.stats) return
  const target = props.stats
  gsap.to(animated.value, {
    cardsPlayed: target.cardsPlayed,
    biggestStack: target.biggestStack,
    unosCalled: target.unosCalled,
    peakHand: target.peakHand,
    moves: target.moves ?? 0,
    duration: 0.9,
    delay: 0.3,
    ease: 'power2.out',
    snap: { cardsPlayed: 1, biggestStack: 1, unosCalled: 1, peakHand: 1, moves: 1 }
  })
}

onMounted(() => {
  // Entrance animation — stamp scales/rotates in, modal fades.
  if (modalRef.value) {
    gsap.from(modalRef.value, { opacity: 0, y: 30, duration: 0.35, ease: 'power3.out' })
  }
  tickUpStats()
})

watch(() => props.stats, tickUpStats, { deep: true })

// Deterministic confetti positioning so it doesn't reshuffle on re-render.
function confettiStyle(i: number) {
  const colors = ['#ffcc00', '#ff2a2a', '#00f3ff', '#00ff66', '#ffffff']
  const seed = i * 37
  return {
    left: `${(seed % 100)}%`,
    background: colors[i % colors.length],
    animationDelay: `${(seed % 1000) / 1000}s`,
    animationDuration: `${2.2 + ((seed % 800) / 1000)}s`,
  }
}
</script>

<style scoped>
.game-over-overlay {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--spacing-4);
  background: rgba(0, 0, 0, 0.75);
  animation: overlay-in 0.25s ease-out;
}

.game-over-overlay.is-win {
  background: radial-gradient(ellipse at center, rgba(255, 204, 0, 0.18) 0%, rgba(0, 0, 0, 0.85) 60%);
}
.game-over-overlay.is-loss {
  background: radial-gradient(ellipse at center, rgba(255, 42, 42, 0.18) 0%, rgba(0, 0, 0, 0.88) 60%);
}

/* The card and what sits under it, centred together, and scrolling when they do not fit. */
.game-over-overlay.has-below {
  flex-direction: column;
  justify-content: flex-start;
  gap: var(--spacing-12);
  overflow-y: auto;
  overscroll-behavior: contain;
}
.has-below > .modal-card { flex: none; }
.has-below > .modal-card,
.has-below > .own-table { margin-block-end: 0; }
.has-below > .modal-card { margin-block-start: auto; }
.has-below > :last-child { margin-block-end: auto; }

.own-table {
  flex: none;
  width: 100%;
  max-width: 440px;
  padding-inline: clamp(0px, 10vw - 16px, var(--spacing-6));
  font-family: var(--font-body);
  text-align: start;
}

.own-table-title {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
  line-height: 26px;
  color: var(--text-primary);
  overflow-wrap: anywhere;
}

.own-table-sub {
  margin: var(--spacing-2) 0 var(--spacing-4);
  font-size: 16px;
  line-height: 22px;
  color: var(--text-secondary);
}

.own-table-row {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  min-height: 56px;
  padding: 6px;
  padding-inline-start: var(--spacing-4);
  background: var(--surface-metal-dark);
  border: 1px solid #2a2d31;
  border-radius: var(--radius-md);
}

.own-table-link {
  flex: 1;
  min-width: 0;
  font-size: 16px;
  color: var(--text-secondary);
  overflow-wrap: anywhere;
}

.own-table-link span {
  white-space: nowrap;
}

.own-table-link b {
  font-weight: 600;
  color: var(--text-primary);
}

.own-table-send {
  flex: none;
  min-height: 44px;
  padding: 0 var(--spacing-4);
  border: 0;
  border-radius: var(--radius-sm);
  background: #2a2d31;
  font-family: var(--font-body);
  font-size: 16px;
  font-weight: 600;
  color: var(--text-primary);
  cursor: pointer;
}

.waiting-line {
  margin: 0 0 var(--spacing-4);
  font-size: 18px;
  font-weight: 600;
  line-height: 24px;
  color: var(--text-primary);
  overflow-wrap: anywhere;
}

.waiting-stay {
  min-height: 44px;
  margin-top: var(--spacing-2);
  padding: 0 var(--spacing-4);
  border: 0;
  background: none;
  font-family: var(--font-body);
  font-size: 16px;
  color: var(--text-primary);
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}

@keyframes overlay-in { from { opacity: 0 } to { opacity: 1 } }

.modal-card {
  width: 100%;
  max-width: 440px;
  background: linear-gradient(180deg, #18191b 0%, #0a0a0b 100%);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 4px;
  padding: 2rem 1.75rem 1.5rem;
  text-align: center;
  position: relative;
  font-family: 'Chakra Petch', sans-serif;
}

.is-win .modal-card {
  box-shadow: 0 0 50px rgba(255, 204, 0, 0.18), inset 0 0 1px rgba(255, 204, 0, 0.25);
}
.is-loss .modal-card {
  box-shadow: 0 0 50px rgba(255, 42, 42, 0.18), inset 0 0 1px rgba(255, 42, 42, 0.25);
}

/* Stamp title — the emotional anchor of the screen */
.stamp {
  position: relative;
  margin: 0.5rem 0 0.75rem;
  display: inline-block;
  padding: 0.5rem 1.5rem;
  animation: stamp-in 0.5s cubic-bezier(0.34, 1.56, 0.64, 1) both;
}
@keyframes stamp-in {
  0%   { opacity: 0; transform: scale(2.5) rotate(-8deg); }
  60%  { opacity: 1; transform: scale(0.92) rotate(-3deg); }
  100% { opacity: 1; transform: scale(1) rotate(-4deg); }
}

.stamp h1 {
  font-family: 'Black Ops One', 'Impact', sans-serif;
  font-size: clamp(2.4rem, 8vw, 3.6rem);
  letter-spacing: 0.06em;
  line-height: 0.95;
  margin: 0;
}
.stamp-win h1 {
  color: #ffcc00;
  text-shadow: 0 0 25px rgba(255, 204, 0, 0.6), 0 0 4px rgba(255, 204, 0, 0.9);
}
.stamp-loss h1 {
  color: #ff2a2a;
  text-shadow: 0 0 25px rgba(255, 42, 42, 0.6), 0 0 4px rgba(255, 42, 42, 0.9);
}

.stamp-sub {
  font-size: 0.72rem;
  letter-spacing: 0.4em;
  text-transform: uppercase;
  color: rgba(255, 255, 255, 0.4);
  margin-top: 0.25rem;
}

.tagline {
  color: #a1a1aa;
  margin: 0.75rem 0 1.5rem;
  font-size: 0.95rem;
}
.tagline strong { color: #e6e6e6; }

/* Stats grid — 4 cells, 2x2 on mobile and a single row on wider modals */
.stats-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 0.25rem;
  margin: 0 -0.25rem 1.5rem;
  border-top: 1px solid rgba(255, 255, 255, 0.07);
  border-bottom: 1px solid rgba(255, 255, 255, 0.07);
  padding: 0.85rem 0;
}
.stat-cell {
  padding: 0.25rem 0.4rem;
}
.stat-value {
  font-family: 'Black Ops One', 'Impact', sans-serif;
  font-size: 1.6rem;
  color: #e6e6e6;
  line-height: 1;
}
.is-win .stat-value { color: #ffcc00; }
.stat-label {
  font-size: 0.6rem;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: #52525b;
  margin-top: 0.35rem;
}

/* Primary CTA — the obvious next action, dominant and glowing */
.cta-primary {
  width: 100%;
  font-family: 'Black Ops One', 'Impact', sans-serif;
  font-size: 1.1rem;
  letter-spacing: 0.15em;
  padding: 1rem 1rem;
  border: 2px solid;
  background: transparent;
  cursor: pointer;
  transition: transform 0.15s, box-shadow 0.2s, background 0.2s;
}
.cta-primary:hover { transform: translateY(-1px); }
.cta-primary:active { transform: translateY(0); }

.cta-named { letter-spacing: 0.06em; text-wrap: balance; }

.cta-win {
  color: #0a0a0b;
  background: #ffcc00;
  border-color: #ffcc00;
  box-shadow: 0 0 30px rgba(255, 204, 0, 0.45);
}
.cta-win:hover {
  box-shadow: 0 0 40px rgba(255, 204, 0, 0.7);
}

.cta-loss {
  color: #ffffff;
  background: #ff2a2a;
  border-color: #ff2a2a;
  box-shadow: 0 0 30px rgba(255, 42, 42, 0.45);
}
.cta-loss:hover {
  box-shadow: 0 0 40px rgba(255, 42, 42, 0.7);
}

/* Share row — win only */
.share-row {
  display: flex;
  gap: 0.5rem;
  margin-top: 0.85rem;
}
.share-btn {
  flex: 1;
  font-family: 'Chakra Petch', sans-serif;
  font-size: 0.8rem;
  font-weight: 500;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  padding: 0.65rem 0.5rem;
  background: transparent;
  color: rgba(255, 255, 255, 0.7);
  border: 1px solid rgba(255, 255, 255, 0.12);
  cursor: pointer;
  transition: border-color 0.15s, color 0.15s;
}
.share-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.4rem;
}
.share-btn:hover { border-color: rgba(255, 255, 255, 0.3); color: #ffffff; }
.share-icon-svg {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
}
.share-x:hover { border-color: #ffffff; color: #ffffff; }
.share-wa:hover { border-color: #25d366; color: #25d366; }
.share-image:hover { border-color: #ffcc00; color: #ffcc00; }
.share-image:disabled { opacity: 0.5; cursor: wait; }

/* Footer links — minimal, doesn't compete with the primary */
/* Daily nudge — hazard yellow, the daily/streak color zone */
.daily-nudge {
  margin-top: 0.85rem;
  padding: 0.65rem 0.75rem;
  display: flex;
  align-items: center;
  gap: 0.75rem;
  background: linear-gradient(180deg, rgba(255, 204, 0, 0.05), rgba(255, 255, 255, 0.02));
  border: 1px solid rgba(255, 204, 0, 0.14);
  border-radius: var(--radius-md);
  text-align: left;
}
.daily-nudge-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}
.daily-nudge-title {
  font-family: var(--font-display);
  font-size: 0.8rem;
  letter-spacing: 0.12em;
  color: #ffcc00;
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--spacing-1) var(--spacing-1);
}
/* On a phone the streak pill drops under the name instead of breaking
   either one across two lines. */
.daily-nudge-name { white-space: nowrap; }
.daily-nudge-streak {
  font-family: 'Chakra Petch', sans-serif;
  font-size: 0.65rem;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: rgba(255, 204, 0, 0.75);
  border: 1px solid rgba(255, 204, 0, 0.25);
  border-radius: 999px;
  padding: 0.05rem 0.45rem;
  white-space: nowrap;
}
.daily-nudge-sub {
  font-size: 0.75rem;
  color: rgba(255, 255, 255, 0.55);
}
.daily-nudge-btn {
  font-family: 'Chakra Petch', sans-serif;
  font-size: 0.8rem;
  font-weight: 600;
  letter-spacing: 0.12em;
  padding: 0.55rem 1rem;
  background: transparent;
  color: #ffcc00;
  border: 1px solid rgba(255, 204, 0, 0.4);
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: border-color 0.15s, color 0.15s;
  flex-shrink: 0;
}
/* The head-to-head: the button drops under the result so a long name never squeezes the text. */
.daily-nudge--stack {
  flex-wrap: wrap;
}
.daily-nudge--stack .daily-nudge-btn {
  flex: 1 1 100%;
  min-height: 44px;
}
.daily-nudge-btn:disabled {
  opacity: 0.6;
  cursor: wait;
}
.daily-nudge-btn:hover {
  border-color: rgba(255, 204, 0, 0.8);
  color: #ffe066;
}

.link-btn.reminder-skip {
  align-self: flex-start;
  padding: 0.15rem 0 0;
  font-size: 0.68rem;
}

.claim-nudge {
  margin-top: 0.85rem;
  padding: 0.65rem 0.75rem;
  display: flex;
  align-items: center;
  gap: 0.75rem;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.07), rgba(255, 255, 255, 0.02));
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: var(--radius-md);
  text-align: left;
}
.claim-nudge-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}
.claim-nudge-title {
  font-family: var(--font-display);
  font-size: 0.8rem;
  letter-spacing: 0.12em;
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
}
.claim-nudge-sub {
  font-size: 0.75rem;
  color: rgba(255, 255, 255, 0.55);
}
.claim-nudge-btn {
  font-family: 'Chakra Petch', sans-serif;
  text-decoration: none;
  font-size: 0.8rem;
  font-weight: 600;
  letter-spacing: 0.12em;
  padding: 0.55rem 1rem;
  background: transparent;
  color: #ffffff;
  border: 1px solid rgba(255, 255, 255, 0.4);
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: border-color 0.15s, color 0.15s;
  flex-shrink: 0;
}
a.claim-nudge-btn {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
}
.claim-nudge-btn:hover {
  border-color: rgba(255, 255, 255, 0.85);
}

.footer-links {
  margin-top: 1.5rem;
  padding-top: 0.85rem;
  border-top: 1px solid rgba(255, 255, 255, 0.05);
  display: flex;
  justify-content: center;
  gap: 1.5rem;
  flex-wrap: wrap;
}
.rematch-hint {
  margin: 0.6rem 0 0;
  font-family: 'Chakra Petch', sans-serif;
  font-size: 0.72rem;
  letter-spacing: 0.06em;
  color: rgba(255, 255, 255, 0.45);
  text-align: center;
}

.add-row {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 0.4rem;
  margin-top: 0.75rem;
}

.add-label {
  font-family: 'Chakra Petch', sans-serif;
  font-size: 0.58rem;
  letter-spacing: 0.22em;
  color: rgba(255, 255, 255, 0.35);
}

.add-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  max-width: 12rem;
  padding: 0.2rem 0.6rem 0.2rem 0.2rem;
  background: transparent;
  border: 1px solid rgba(0, 243, 255, 0.3);
  border-radius: 999px;
  color: rgba(0, 243, 255, 0.9);
  font-family: 'Chakra Petch', sans-serif;
  font-size: 0.68rem;
  letter-spacing: 0.04em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s;
}

.add-chip:hover:not(:disabled) {
  background: rgba(0, 243, 255, 0.1);
  border-color: rgba(0, 243, 255, 0.55);
}

.add-chip:disabled {
  opacity: 0.55;
  cursor: default;
}

.rematch-notice {
  color: var(--color-alert, #ff4d4d);
}

.link-btn {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  background: none;
  border: none;
  cursor: pointer;
  font-family: 'Chakra Petch', sans-serif;
  font-size: 0.78rem;
  letter-spacing: 0.08em;
  color: #52525b;
  text-transform: uppercase;
  padding: 0.25rem 0;
  transition: color 0.15s;
}
.link-btn:hover { color: #a1a1aa; }
/* Buy Me a Coffee's own badge, so players know what it opens. The black one:
   a yellow one would be a second REMATCH. */
.support-badge {
  display: block;
  width: fit-content;
  margin: var(--spacing-2) auto 0;
  border-radius: var(--radius-md);
  transition: opacity var(--duration-snap) var(--ease-snap);
}
.support-badge:hover { opacity: 0.88; }
.support-badge img {
  display: block;
  border-radius: var(--radius-md);
  outline: 1px solid rgba(255, 255, 255, 0.12);
}
.upgrade-link:hover { color: #00f3ff; }

/* Confetti — pure CSS particles, no library */
.confetti-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
}
.confetti-piece {
  position: absolute;
  top: -10px;
  width: 8px;
  height: 14px;
  opacity: 0;
  animation: confetti-fall linear forwards;
}
@keyframes confetti-fall {
  0%   { opacity: 0; transform: translateY(0) rotate(0deg); }
  10%  { opacity: 1; }
  100% { opacity: 0; transform: translateY(110vh) rotate(720deg); }
}

@media (prefers-reduced-motion: reduce) {
  .game-over-overlay { animation: none; }
  .stamp { animation: none; }
  .confetti-piece { animation: none; opacity: 0; }
}
</style>
