<template>
  <div class="app-container">
    <!-- Loading state -->
    <div v-if="authStore.loading" class="loading-screen" role="status" aria-label="Loading">
      <h1 class="loading-brand">
        <span class="loading-uno">OPEN</span>
        <span class="loading-nomercy">MERCY</span>
      </h1>
      <div class="loading-dot" aria-hidden="true"></div>
      <p class="loading-text">INITIALIZING</p>
    </div>

    <!-- Password recovery mode -->
    <template v-else-if="showPasswordReset">
      <div class="reset-container">
        <div class="reset-card">
          <h1 class="reset-brand">
            <span class="reset-uno">OPEN</span>
            <span class="reset-nomercy">MERCY</span>
          </h1>
          <p class="reset-tagline">SET A NEW PASSWORD</p>

          <form class="reset-form" @submit.prevent="handlePasswordUpdate">
            <label class="field">
              <span class="field-label">NEW PASSWORD</span>
              <input
                v-model="newPassword"
                v-focus-ring
                type="password"
                placeholder="At least 6 characters"
                required
                minlength="6"
                autocomplete="new-password"
                class="field-input"
              />
            </label>

            <label class="field">
              <span class="field-label">CONFIRM PASSWORD</span>
              <input
                v-model="confirmPassword"
                v-focus-ring
                type="password"
                placeholder="Re-enter password"
                required
                minlength="6"
                autocomplete="new-password"
                class="field-input"
              />
            </label>

            <p v-if="resetError" class="msg msg-error">{{ resetError }}</p>
            <p v-if="resetSuccess" class="msg msg-success">{{ resetSuccess }}</p>

            <Button
              type="submit"
              variant="primary"
              size="lg"
              block
              :disabled="resetLoading"
            >
              {{ resetLoading ? 'UPDATING...' : 'UPDATE PASSWORD' }}
            </Button>
          </form>
        </div>
      </div>
    </template>

    <!-- Playing local game vs bot (works without auth for guest play) -->
    <GameView v-else-if="localGameStore.gameState !== 'LOBBY'" @claim-account="handleClaim('result')" @play-daily="startDailyGame('game_over')" @replay-daily="(date: string) => replayDailyGame('game_over', date)" />

    <!-- Shareable leaderboard page (/leaderboard) — works signed in or out.
         An active multiplayer match always wins over the route. -->
    <LeaderboardPage
      v-else-if="currentRoute.name === 'leaderboard' && !inMpMatch"
      @back="goBack"
    />

    <!-- Badge system explainer (/badges) — how points and tiers work -->
    <BadgesPage
      v-else-if="currentRoute.name === 'badges' && !inMpMatch"
      @back="goBack"
    />

    <!-- Full changelog (/changelog) — works signed in or out -->
    <ChangelogPage
      v-else-if="currentRoute.name === 'changelog' && !inMpMatch"
    />

    <!-- Shareable public profile (/p/<code>) — works signed in or out -->
    <ProfilePage
      v-else-if="currentRoute.name === 'profile' && !inMpMatch"
      :code="currentRoute.code"
      @back="goBack"
      @home="navigate({ name: 'home' })"
    />

    <!-- Every game a player has saved (/p/<code>/games) -->
    <ProfileGamesPage
      v-else-if="currentRoute.name === 'profileGames' && !inMpMatch"
      :code="currentRoute.code"
      @back="goBack"
    />

    <!-- Who a player follows, and who follows them (/p/<code>/followers) -->
    <FollowsPage
      v-else-if="currentRoute.name === 'follows' && !inMpMatch"
      :code="currentRoute.code"
      :tab="currentRoute.tab"
      @back="goBack"
      @home="navigate({ name: 'home' })"
    />

    <!-- Not authenticated -->
    <template v-else-if="!authStore.isAuthenticated">
      <AuthView v-if="showAuthView" @back="showAuthView = false" :initial-mode="authMode" />
      <LandingPage v-else @showAuth="handleShowAuth" @playGuest="playAsGuest" :loading="guestLoading" />
    </template>

    <!-- Playing multiplayer game -->
    <MultiplayerGameView
      v-else-if="mpStore.currentGame && (mpStore.currentGame.status === 'playing' || mpStore.currentGame.status === 'finished') && !mpStore.loungeShow"
      @claim-account="handleClaim('result')"
    />

    <!-- Following: your own list, reachable from the account menu -->
    <FollowsPage
      v-else-if="currentRoute.name === 'friends'"
      tab="following"
      @back="navigate({ name: 'home' })"
      @home="navigate({ name: 'home' })"
    />

    <!-- Authenticated - show lobby -->
    <MultiplayerLobby
      v-else
      :covered="!!testerInvite"
      :android-beta="testersWanted(testerDevice)"
      @playLocal="startLocalGame"
      @playDaily="startDailyGame('lobby')"
      @replayDaily="(date: string) => replayDailyGame('lobby', date)"
      @showAuth="handleClaim"
      @open-android-beta="openAndroidBeta"
    />

    <!-- Opens over any face or name a screen marks with v-profile-card -->
    <ProfileCard />

    <!-- Always-mounted global settings drawer (Teleport'd to body) -->
    <SettingsDrawer />

    <!-- Account: name, photo, following, email, claiming and deleting, in one modal.
         A signed-in guest claims here too, in place: same user id, so their
         stats, badges and profile link stay attached. -->
    <AccountModal v-if="authStore.isAuthenticated && accountStep" />

    <!-- A guest's new rank: the medal on a trophy with a blank plate, engraved once they sign in. -->
    <RankTrophy
      v-if="authStore.isAuthenticated && rankTrophy && trophyOpen"
      :trophy="rankTrophy"
      :busy="trophyBusy"
      :error="trophyError"
      :covered="!!accountStep"
      :in-room="!!mpStore.currentGame"
      @google="signTrophyWithGoogle"
      @email="signTrophyInModal"
      @later="skipTrophy"
      @done="trophyDone"
      @profile="trophyProfile"
    />

    <!-- Profile photo: opened from the profile page and the account menu. -->
    <PhotoSheet v-if="authStore.isAuthenticated && photoSheetOpen" @claim="claimForPhoto" />

    <!-- A friend's dare link: their score on that day's deal, over the lobby. -->
    <DareSheet
      v-if="authStore.isAuthenticated && dare && localGameStore.gameState === 'LOBBY' && !inMpMatch"
      :name="dare.name"
      :uid="dare.uid"
      :run="dare.run"
      :mine="dare.mine"
      :timing="dare.timing"
      :date-label="dealDateLabel(dare.date)"
      :sent="dareReplySent"
      @close="dare = null"
      @play="playDare"
      @send="sendDareReply"
    />

    <!-- Android players in a browser: test the app before it launches (testerInvite.ts). -->
    <TesterInvite v-if="testerInvite" :step="testerInvite" @close="testerInvite = null" />

    <!-- iPhone app: a newer version on the App Store. -->
    <AppUpdateSheet
      v-if="appUpdate && !dare && !rankTrophy && localGameStore.gameState === 'LOBBY' && !inMpMatch"
      :kind="appUpdate.kind"
      :version="appUpdate.version"
      @update="openAppStore"
      @close="closeAppUpdate"
    />


    <!-- Guest sign-in failure toast. Top-center: the landing page owns the
         bottom edge with its sticky mobile CTA. -->
    <Transition name="signin-toast">
      <div v-if="guestError" class="signin-toast" role="alert">
        <div class="signin-toast__text">
          <span class="signin-toast__title">SIGN-IN FAILED</span>
          <span class="signin-toast__sub">{{ guestError }}</span>
        </div>
        <button class="signin-toast__retry" :disabled="guestLoading" @click="retryGuestSignin">
          {{ guestLoading ? 'RETRYING...' : 'RETRY' }}
        </button>
        <button class="signin-toast__dismiss" aria-label="Dismiss" @click="guestError = null"><X :size="16" :stroke-width="2" aria-hidden="true" /></button>
      </div>
    </Transition>

    <!-- Account notices, such as an email change landing. Same spot as the
         sign-in toast; it only ever shows to a signed-in player. -->
    <Transition name="signin-toast">
      <div v-if="authStore.authNotice && !guestError" class="signin-toast signin-toast--info" role="status">
        <div class="signin-toast__text">
          <span class="signin-toast__title">ACCOUNT</span>
          <span class="signin-toast__sub">{{ authStore.authNotice }}</span>
        </div>
        <button class="signin-toast__dismiss" aria-label="Dismiss" @click="authStore.clearAuthNotice()"><X :size="16" :stroke-width="2" aria-hidden="true" /></button>
      </div>
    </Transition>

    <!-- A player on the home screen holds no game socket, so an invite
         arrives over Realtime and lands here, above every screen. -->
    <InviteToast v-if="authStore.isAuthenticated" />

    <!-- New followers, live. Never over a game: the alert waits until the
         player is back. Not on the follow lists either, which show the same
         people. -->
    <FollowToast
      v-if="authStore.isAuthenticated && !inMpMatch && localGameStore.gameState === 'LOBBY' && currentScreen !== 'follows'"
    />

    <!-- Live news from other players, such as a Mercy Cup spot filling. Same
         rule as the follow toast: never over a game, and it waits while that
         one holds the corner. -->
    <LiveToast
      v-if="authStore.isAuthenticated && !inMpMatch && localGameStore.gameState === 'LOBBY'"
      :held="followToastShown"
    />

    <!-- Friend chat: a full screen on phones, a drawer on desktop. Never over a game. -->
    <ChatPanel v-if="authStore.isAuthenticated && chat.available && !inMpMatch && localGameStore.gameState === 'LOBBY'" />

    <!-- One-time release card. Signed in only: someone who has not played has
         no stake in what changed, and a guest who plays is signed in, so this
         is the same line the landing page is drawn on. Never over a game.
         It waits for the announcement check, and a visit that showed an
         announcement leaves the card for the next visit. -->
    <ReleaseCard
      v-if="authStore.isAuthenticated && !inMpMatch && localGameStore.gameState === 'LOBBY' && arrivalSettled && announcementChecked && !announcementOffered && !announcementTookVisit && upcomingProbed && !cupAnnounceTookVisit && !testerInviteTookVisit && !rankTrophy"
    />

    <!-- The live announcement (supabase/announcements.sql), same rules as the card. -->
    <AnnouncementModal
      v-if="authStore.isAuthenticated && !inMpMatch && localGameStore.gameState === 'LOBBY' && announcementOffered && !cupAnnounceOpen && !testerInvite && !rankTrophy"
    />

    <!-- The next Mercy Cup, until its race closes: twice per device, on two different days. -->
    <CupAnnouncement
      v-if="authStore.isAuthenticated && !inMpMatch && localGameStore.gameState === 'LOBBY' && cupAnnounceOpen && upcoming && !rankTrophy"
      :cup="upcoming"
      @close="cupAnnounceOpen = false"
    />
  </div>
</template>

<script setup lang="ts">
import { X } from 'lucide-vue-next'
import { ref, computed, watch, nextTick, onMounted, onUnmounted, defineAsyncComponent, type AsyncComponentLoader } from 'vue'
import { track, trackScreen } from './utils/analytics'
import { Capacitor } from '@capacitor/core'
import { APP_STORE_URL, checkForUpdate, dismissUpdate, type UpdateNeed } from './utils/appUpdate'
import { syncReminders } from './composables/useReminders'
import { inApp, startAppReminders } from './composables/useAppReminders'
import { localDateString } from './utils/seededRng'
import { deviceStore } from './utils/appStoreAsks'
import { TESTER_GROUP_URL, inviteStep, linkStep, testersWanted, type InviteStep } from './utils/testerInvite'
import { cupAnnouncedKey } from './utils/cup'
import { fetchDareSender, fetchServerDailyRecord, getDailyRecord } from './utils/dailyChallenge'
import { dareLink, dareTiming, dealDateLabel, replyMessage, runOf, saveTakenDare, sendText, type DareRun } from './utils/dailyDare'
import { nextBot } from './utils/botLadder'
import { WARM_UP_GAMES } from '@engine/bot'
import { adoptProfileEquip, applyEquipped } from './utils/cosmetics'
import { currentRoute, goBack, navigate, router } from './utils/routes'
import { takeReturnPath } from './utils/oauthRedirect'
import { useRoomUrl } from './composables/useRoomUrl'
import { useLocalGameUrl } from './composables/useLocalGameUrl'
import { syncCountryToProfile } from './utils/country'
import LandingPage from './components/LandingPage.vue'
import ProfileCard from './components/ProfileCard.vue'
import SettingsDrawer from './components/SettingsDrawer.vue'
import Button from './components/ui/Button.vue'
import GameLoadState from './components/game/GameLoadState.vue'
// The gameplay surfaces are code-split: a first-time visitor who only sees the
// landing page shouldn't download the whole game engine + dashboard. They load
// on demand when the view is first shown.
// Loaded when first shown, so a first visit downloads the landing page and little else.
const AuthView = defineAsyncComponent(() => import('./components/AuthView.vue'))
const InviteToast = defineAsyncComponent(() => import('./components/InviteToast.vue'))
const FollowToast = defineAsyncComponent(() => import('./components/FollowToast.vue'))
const LiveToast = defineAsyncComponent(() => import('./components/LiveToast.vue'))
const ChatPanel = defineAsyncComponent(() => import('./components/chat/ChatPanel.vue'))
const ReleaseCard = defineAsyncComponent(() => import('./components/ReleaseCard.vue'))
const AnnouncementModal = defineAsyncComponent(() => import('./components/AnnouncementModal.vue'))
const CupAnnouncement = defineAsyncComponent(() => import('./components/CupAnnouncement.vue'))
const MultiplayerLobby = defineAsyncComponent(() => import('./components/MultiplayerLobby.vue'))
const FollowsPage = defineAsyncComponent(() => import('./components/FollowsPage.vue'))
const LeaderboardPage = defineAsyncComponent(() => import('./components/LeaderboardPage.vue'))
const BadgesPage = defineAsyncComponent(() => import('./components/BadgesPage.vue'))
const ProfilePage = defineAsyncComponent(() => import('./components/ProfilePage.vue'))
const ProfileGamesPage = defineAsyncComponent(() => import('./components/ProfileGamesPage.vue'))
const ChangelogPage = defineAsyncComponent(() => import('./components/ChangelogPage.vue'))
const PhotoSheet = defineAsyncComponent(() => import('./components/PhotoSheet.vue'))
const DareSheet = defineAsyncComponent(() => import('./components/DareSheet.vue'))
// A trophy that cannot load gives way to the result screen it was standing in front of.
const RankTrophy = defineAsyncComponent(() => Promise.race([
  import('./components/trophy/RankTrophy.vue'),
  new Promise<never>((_, fail) => setTimeout(() => fail(new Error('trophy timed out')), 8000)),
]).catch((err) => { closeRankTrophy(); throw err }))
const TesterInvite = defineAsyncComponent(() => import('./components/TesterInvite.vue'))
const AppUpdateSheet = defineAsyncComponent(() => import('./components/AppUpdateSheet.vue'))
const AccountModal = defineAsyncComponent(() => import('./components/account/AccountModal.vue'))
// A game screen that fails to download must never leave a blank page: in a
// multiplayer room the turns keep running and time the player out. The
// fallback screen is bundled here, since a lazy one would fail the same way.
function gameScreen(loader: AsyncComponentLoader, failEvent: string) {
  return defineAsyncComponent({
    loader,
    loadingComponent: GameLoadState,
    errorComponent: GameLoadState,
    timeout: 15000,
    onError: (err, retry, fail, attempts) => {
      // Vite never requests a stylesheet a second time, so a retry after one
      // failed would draw the game unstyled: that case goes straight to Reload.
      if (attempts <= 3 && !err.message.includes('preload CSS')) { setTimeout(retry, attempts * 1000); return }
      track(failEvent)
      fail()
    },
  })
}
const GameView = gameScreen(() => import('./components/game/GameView.vue'), 'sp_game_load_failed')
const MultiplayerGameView = gameScreen(() => import('./components/game/MultiplayerGameView.vue'), 'mp_game_load_failed')
import { vFocusRing } from './directives/focusRing'
import { useAuthStore } from './stores/authStore'
import { useSocialStore } from './stores/socialStore'
import { useChatStore } from './stores/chatStore'
import { loadAnnouncement, refreshAnnouncement, useAnnouncement } from './composables/useAnnouncement'
import { loadUpcomingCup, useCup } from './composables/useCup'
import { supabase } from './lib/supabase'
import { useMultiplayerStore } from './stores/multiplayerStore'
import { useGameStore } from './stores/gameStore'
import { useRetentionStore } from './stores/retentionStore'
import { usePresenceHeartbeat } from './composables/usePresenceHeartbeat'
import {
  closePhotoSheet,
  openPhotoSheet,
  photoSheetOpen,
  rememberPhotoAfterClaim,
  takePhotoAfterClaim,
} from './composables/usePhotoSheet'
import { followWish, setFollowWish, useFollow } from './composables/useFollow'
import { accountStep, claimingFrom, closeAccountModal, openAccountModal, openClaim, type ClaimFrom } from './composables/useAccountModal'
import { closeRankTrophy, rankTrophy, useRankTrophy } from './composables/useRankTrophy'

const authStore = useAuthStore()
const {
  checked: announcementChecked,
  offered: announcementOffered,
  tookVisit: announcementTookVisit,
} = useAnnouncement()
watch(() => authStore.user?.id, (id) => { if (id) void loadAnnouncement(id) }, { immediate: true })
// An announcement can start while the tab is open: look again on the way back
// to the lobby and when the tab comes back into view.
const onAnnouncementVisible = () => { if (document.visibilityState === 'visible') void refreshAnnouncement() }
onMounted(() => document.addEventListener('visibilitychange', onAnnouncementVisible))
onUnmounted(() => document.removeEventListener('visibilitychange', onAnnouncementVisible))

// The Mercy Cup announcement goes after a live announcement and before the
// release card. It announces the next cup from before it opens until its race
// closes, once per cup on each device: closing it any way retires it.
const { upcoming, upcomingProbed, announceOpen: cupAnnounceOpen, followSheetOwed } = useCup()
watch(() => authStore.user?.id, (id) => { if (id) void loadUpcomingCup() }, { immediate: true })
const cupAnnounceTookVisit = ref(false)
watch(
  () => announcementChecked.value && upcomingProbed.value && !announcementOffered.value && !announcementTookVisit.value,
  (ready) => {
    const c = upcoming.value
    if (!ready || cupAnnounceTookVisit.value || !c || Date.now() >= Date.parse(c.closes_at)) return
    // Keyed by cup, so each new cup is announced once. The old cupAnnounceSeen
    // count is ignored on purpose: everyone sees cup #1's reworded popup once more.
    const key = cupAnnouncedKey(c.id)
    try { if (localStorage.getItem(key)) return } catch { /* Blocked storage: show it. */ }
    try { localStorage.setItem(key, '1') } catch { /* It shows again next visit. */ }
    cupAnnounceTookVisit.value = true
    cupAnnounceOpen.value = true
  },
  { immediate: true },
)
const mpStore = useMultiplayerStore()
const localGameStore = useGameStore()
const retention = useRetentionStore()

// Stamps this player's last-seen while the tab is visible. App-level, so it
// covers every screen and outlives any single one of them.
usePresenceHeartbeat()
useRoomUrl(mpStore)
// A daily cut short by a reload reopens where it was, never dealt again from
// the top, which would let the player replay a deal they have already seen.
useLocalGameUrl(localGameStore, startLocalGame, () => !authStore.loading)

const showAuthView = ref(false)
const authMode = ref<'login' | 'signup' | 'claim'>('signup')

// A signed-out → signed-in transition means an auth flow just finished, so the
// auth view has no reason to stay up. AuthView's own back-emit can't be trusted
// for this: login flips isAuthenticated, which unmounts the signed-out branch
// hosting the view, and an emit from an unmounted component never reaches this
// parent — the stale flag would reopen the auth view at the next sign-out.
// Guest claims are untouched: a guest is already signed in, so claiming never
// transitions here (they claim in the account modal).
watch(() => authStore.isAuthenticated, (is, was) => {
  if (is && !was) showAuthView.value = false
  // Signing out or deleting the account ends the modal, or it would reopen
  // on whichever step it was on at the next sign-in.
  if (!is) closeAccountModal()
})
const showPasswordReset = ref(false)
const newPassword = ref('')
const confirmPassword = ref('')
const resetError = ref('')
const resetSuccess = ref('')
const resetLoading = ref(false)

// Virtual page views: most screens share the / URL, so GA otherwise sees one
// eternal page. One page_view per screen gives time-per-screen for free
// in GA's standard engagement reports. Mirrors the template's v-if chain.
const inMpMatch = computed(() => {
  const s = mpStore.currentGame?.status
  return s === 'playing' || s === 'finished'
})
// A match starting under the account modal (a private room's host pressed
// START) takes the screen, as the old full-screen claim page used to give way.
watch(inMpMatch, (m) => { if (m) closeAccountModal() })
watch(
  () => !inMpMatch.value && localGameStore.gameState === 'LOBBY',
  (inLobby) => { if (inLobby) void refreshAnnouncement() },
)

const currentScreen = computed(() => {
  if (authStore.loading) return null
  if (showPasswordReset.value) return 'password_reset'
  if (localGameStore.gameState !== 'LOBBY') return 'sp_game'
  // The account modal floats over any screen, so its claim step outranks the route.
  if (accountStep.value === 'claim') return 'claim_account'
  if (currentRoute.value.name === 'leaderboard' && !inMpMatch.value) return 'leaderboard'
  if (currentRoute.value.name === 'profile' && !inMpMatch.value) return 'profile'
  if (currentRoute.value.name === 'profileGames' && !inMpMatch.value) return 'profile_games'
  if (currentRoute.value.name === 'follows' && !inMpMatch.value) return 'follows'
  if (currentRoute.value.name === 'changelog' && !inMpMatch.value) return 'changelog'
  if (!authStore.isAuthenticated) return showAuthView.value ? 'auth' : 'landing'
  if (inMpMatch.value) return 'mp_game'
  if (mpStore.currentGame?.status === 'waiting') return 'waiting_room'
  if (currentRoute.value.name === 'friends') return 'follows'
  return 'lobby'
})
watch(currentScreen, (screen) => {
  if (screen) trackScreen(screen)
})

const social = useSocialStore()
// Created here so its channels follow sign-in and your follows from the start.
const chat = useChatStore()
// A game takes the screen: the chat steps aside and its live channels for one conversation close.
watch(() => inMpMatch.value || localGameStore.gameState !== 'LOBBY', playing => { if (playing) chat.close() })
/** The follow toast is on screen (its own v-if, plus a notice to show), so the live toast waits. */
const followToastShown = computed(() => !!social.notice && currentScreen.value !== 'follows')

// The signed-in profile's equip wins over whatever this device had.
watch(() => authStore.profile, (p) => {
  if (p) {
    adoptProfileEquip(p.equipped_card_back)
    // Mirror the CDN-detected country onto the profile (once per session).
    void syncCountryToProfile(p.country)
  }
})

const booted = ref(false)
// Later than booted: a daily reminder's link has opened its game too.
const arrivalSettled = ref(false)
let authSubscription: { unsubscribe: () => void } | null = null

onMounted(async () => {
  // Equipped card back applies via root CSS vars before any card renders.
  applyEquipped()

  const { data } = supabase.auth.onAuthStateChange((event) => {
    if (event === 'PASSWORD_RECOVERY') {
      showPasswordReset.value = true
    }
  })
  authSubscription = data.subscription

  await authStore.initialize()

  // Google returns to /. Go back to the page it was opened from, such as a
  // waiting room, which the lobby then rejoins as it does on a reload.
  const back = takeReturnPath()
  if (back && currentRoute.value.name === 'home') await router.replace(back)
  booted.value = true

  // A failed Google link redirects back to the home path, where nothing would
  // explain why. Reopen the claim screen so the reason is visible and the
  // sign-in-instead route is one tap away.
  if (authStore.oauthError) {
    if (authStore.isAuthenticated) openAccountModal('claim')
    else {
      // Signed out, nobody is claiming: a guest's claim fails with the guest
      // still signed in, above. The claim panel would read ACCOUNT CLAIMED.
      authMode.value = 'login'
      showAuthView.value = true
    }
  }

  // A reload back into a room happens in the lobby, which enters the room the
  // URL names (useRoomUrl). An invite link shouldn't demand a PLAY NOW click:
  // sign the guest in on arrival and let the lobby take over. No play_clicked
  // here — it counts real CTA clicks. Failure falls back to the landing page,
  // where the invite banner and the retry toast still apply.
  if (!authStore.isAuthenticated && ['room', 'table', 'dare'].includes(currentRoute.value.name)) await attemptGuestSignin()

  // A tap on a daily reminder arrives as ?src=push&v=<wording> (public/sw.js, game-server/src/nudge.ts).
  const { src, v, ...query } = router.currentRoute.value.query
  if (src === 'push') {
    await router.replace({ query })
    openFromReminder(typeof v === 'string' ? v : null)
  }
  arrivalSettled.value = true
  // ...or, with the game already open, as a message: the tab is focused, not reloaded.
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data?.type !== 'reminder-open' || typeof e.data.url !== 'string') return
      openFromReminder(new URL(e.data.url, location.origin).searchParams.get('v'))
    })
    navigator.serviceWorker.startMessages()
  }
  if (inApp) startAppReminders(openFromReminder)
  else void syncReminders({ checkKey: true })
})

// App remounts (HMR) would otherwise stack PASSWORD_RECOVERY listeners.
onUnmounted(() => {
  authSubscription?.unsubscribe()
  authSubscription = null
})

async function handlePasswordUpdate() {
  resetError.value = ''
  resetSuccess.value = ''

  if (newPassword.value !== confirmPassword.value) {
    resetError.value = 'Passwords do not match'
    return
  }
  if (newPassword.value.length < 6) {
    resetError.value = 'Password must be at least 6 characters'
    return
  }

  resetLoading.value = true
  try {
    const result = await authStore.updatePassword(newPassword.value)
    if (result.success) {
      resetSuccess.value = 'Password updated. Redirecting...'
      setTimeout(() => {
        showPasswordReset.value = false
        newPassword.value = ''
        confirmPassword.value = ''
      }, 1500)
    } else {
      resetError.value = result.error || 'Failed to update password'
    }
  } finally {
    resetLoading.value = false
  }
}

function handleShowAuth(mode: 'login' | 'signup' | 'claim') {
  authMode.value = mode
  showAuthView.value = true
}

// A signed-in guest claims inside the account modal, over whatever screen asked.
function handleClaim(from: ClaimFrom) {
  if (authStore.isAuthenticated) openClaim(from)
  else handleShowAuth('claim')
}

// A guest tapped "add a photo": claim first, then the sheet comes back by
// itself. Google claims leave the page and email claims finish on a link
// click, so the wish rides localStorage rather than this component's state.
function claimForPhoto() {
  rememberPhotoAfterClaim()
  closePhotoSheet()
  handleClaim('photo')
}

watch(
  () => authStore.isAuthenticated && !authStore.isAnonymous,
  (claimed) => {
    if (!claimed || !takePhotoAfterClaim()) return
    // Claimed inside the account modal: the photo step opens in the same frame.
    if (accountStep.value) openAccountModal('photo')
    else openPhotoSheet()
  },
  { immediate: true },
)

// A guest pressed Follow or Message: once they are claimed, it finishes by itself.
// After the page they left for Google is back: moving to it closes a chat.
const { finishWish } = useFollow()
watch(
  () => booted.value && authStore.isAuthenticated && !authStore.isAnonymous,
  async (claimed) => {
    if (!claimed || !followWish.value) return
    closeAccountModal()
    const name = await finishWish()
    if (name) authStore.authNotice = `You're following ${name}.`
  },
  { immediate: true },
)
// Closed the claim without starting one: they changed their mind, so a claim
// made later for another reason does not follow anyone.
watch(accountStep, (step, was) => {
  if (was === 'claim' && step !== 'claim' && authStore.isAnonymous && !authStore.claimPending) setFollowWish(null)
})

// ---- The rank trophy (useRankTrophy, RankTrophy.vue).
const { remember: rememberTrophy, settle: settleTrophy } = useRankTrophy()
const trophyBusy = ref(false)
const trophyError = ref('')
const trophyOpen = ref(false)

// Never over a hand being played, or behind an account step that is already open. One that waits
// for the player to leave its table opens a beat after they have, so moving straight to another
// table does not flash it.
const trophyClear = computed(() => {
  const t = rankTrophy.value
  if (!t || !booted.value || localGameStore.gameState === 'PLAYING') return false
  if (accountStep.value && !trophyOpen.value) return false
  const room = mpStore.currentGame
  return room ? !t.hold && room.status !== 'playing' : !(t.hold && mpStore.loading)
})
let trophyTimer: ReturnType<typeof setTimeout> | undefined
watch(trophyClear, (clear) => {
  clearTimeout(trophyTimer)
  if (clear && rankTrophy.value?.hold) trophyTimer = setTimeout(() => { trophyOpen.value = true }, 600)
  else trophyOpen.value = clear
  trophyBusy.value = false
  trophyError.value = ''
}, { immediate: true })
onUnmounted(() => clearTimeout(trophyTimer))

// Signing in engraves it, whether that happened here, on Google's page or from an email link.
watch(
  () => [booted.value, authStore.user?.id, authStore.isAnonymous] as const,
  ([ready]) => {
    if (!ready) return
    settleTrophy()
    if (rankTrophy.value?.signed && trophyOpen.value && accountStep.value === 'claim') closeAccountModal()
  },
  { immediate: true },
)

// useLocalGameUrl also goes home when a game closes, and the later navigation wins, so wait
// for it to start before going anywhere.
async function leaveLocalGame() {
  if (localGameStore.gameState === 'LOBBY') return
  localGameStore.returnToLobby()
  await nextTick()
  await router.replace('/')
}

async function signTrophyWithGoogle() {
  trophyBusy.value = true
  trophyError.value = ''
  rememberTrophy()
  claimingFrom('rank')
  const result = await authStore.linkGoogleIdentity()
  if (result.success) return
  trophyBusy.value = false
  trophyError.value = 'Google sign-in is unavailable right now. Use an email instead.'
}
// The browser's back button can bring this page back from memory, still waiting for Google.
const onPageShow = (e: PageTransitionEvent) => { if (e.persisted) trophyBusy.value = false }
onMounted(() => window.addEventListener('pageshow', onPageShow))
onUnmounted(() => window.removeEventListener('pageshow', onPageShow))

function signTrophyInModal() {
  rememberTrophy()
  openClaim('rank')
}

function skipTrophy() {
  if (!rankTrophy.value?.signed) track('rank_trophy_skipped', { tier: rankTrophy.value?.tier })
  closeRankTrophy({ keepSignIn: authStore.claimPending })
}

function trophyDone() {
  const solo = rankTrophy.value?.mode === 'sp'
  closeRankTrophy()
  if (solo) startLocalGame()
}

async function trophyProfile() {
  closeRankTrophy()
  await leaveLocalGame()
  const code = authStore.profile?.share_code
  if (code) void navigate({ name: 'profile', code })
}

const guestLoading = ref(false)
const guestError = ref<string | null>(null)
let lastGuestNickname: string | undefined

async function attemptGuestSignin(nickname?: string) {
  guestLoading.value = true
  guestError.value = null
  lastGuestNickname = nickname
  try {
    const result = await authStore.signInAnonymously(nickname)
    if (!result.success) {
      console.error('Guest sign-in failed:', result.error)
      track('signin_failed', { message: result.error ?? 'unknown' })
      guestError.value = "Couldn't reach the server. Check your connection."
    }
  } finally {
    guestLoading.value = false
  }
}

async function playAsGuest(nickname?: string) {
  track('play_clicked', { method: 'guest' })
  await attemptGuestSignin(nickname)
}

function retryGuestSignin() {
  track('signin_retry')
  void attemptGuestSignin(lastGuestNickname)
}

function startLocalGame(mode?: 'official' | 'house' | 'casual') {
  // Solo faces the next unbeaten rung, so the practice mode has somewhere to go.
  const opponent = nextBot()
  localGameStore.initializeGame(['You', opponent.name], mode, {
    botIds: [opponent.id],
    warmUp: retention.gamesPlayed < WARM_UP_GAMES,
  })
}

// The daily challenge: official rules, date-seeded so the whole world gets
// the same deal today. `entry_point` says which surface converted — the lobby
// card or the game-over nudge — so adoption per surface is measurable. It is
// NOT called `source`: GA4 reads a parameter of that name as a traffic source
// and rewrites the session's attribution with it.
/**
 * A reminder was tapped: open today's deal, unless the player is mid-game
 * (never pull them out), signed out, or already played it today.
 */
function openFromReminder(variant: string | null) {
  track('reminder_opened', { variant: variant?.slice(0, 32) ?? 'unknown' })
  if (!authStore.isAuthenticated || inMpMatch.value || localGameStore.gameState !== 'LOBBY' || getDailyRecord()) return
  startDailyGame('reminder')
}

function startDailyGame(entry_point: 'lobby' | 'game_over' | 'reminder' | 'dare') {
  if (localGameStore.resumeDaily()) return
  track('daily_started', { entry_point })
  localGameStore.initializeGame(['You', 'Terminator'], 'official', { dailySeed: localDateString() })
}

/** That day's deal again after the daily itself, for practice: it saves nothing. */
function replayDailyGame(entry_point: 'lobby' | 'game_over', date: string) {
  track('daily_replay_started', { entry_point })
  localGameStore.initializeGame(['You', 'Terminator'], 'official', { practiceSeed: date })
}

// --- App Store updates (iPhone app only) ---
// The app carries the web code it shipped with, so it says when the store
// has a newer one. Checked once per launch.
const appUpdate = ref<UpdateNeed>(null)
if (Capacitor.getPlatform() === 'ios') {
  void checkForUpdate(__APP_VERSION__).then((need) => {
    appUpdate.value = need
    if (need) track('app_update_found', { kind: need.kind })
  })
}

function openAppStore() {
  track('app_update_opened', { kind: appUpdate.value?.kind ?? 'available' })
  window.open(APP_STORE_URL, '_blank')
  // A required update stays up: the app cannot join games until it is installed.
  if (appUpdate.value?.kind === 'available') appUpdate.value = null
}

function closeAppUpdate() {
  if (appUpdate.value) dismissUpdate(appUpdate.value.version)
  appUpdate.value = null
}

// --- Dares (/d/<share code>/<date>) ---
// The link names the sender and the day's deal. It opens a sheet over the
// lobby; the URL goes back to / at once, so a reload does not reopen it.
const dare = ref<{
  code: string
  date: string
  name: string
  uid: string | null
  run: DareRun | null
  mine?: DareRun
  timing: 'today' | 'ended' | 'ahead'
} | null>(null)

// True while a dare link is being looked up: its sheet is about to open.
const dareOpening = ref(false)

const testerDevice = {
  open: TESTER_GROUP_URL !== '',
  store: deviceStore(navigator, window.matchMedia('(pointer: coarse)').matches),
  native: Capacitor.isNativePlatform(),
}

// The Android test invite, once per visit, guests included. Only on the plain lobby:
// never on top of another sheet or page, nor while a room is still joining.
const testerInvite = ref<InviteStep | null>(null)
const testerInviteTookVisit = ref(false)
let androidBetaOpened = false
const lobbyClear = computed(() =>
  arrivalSettled.value && !!authStore.user && currentRoute.value.name === 'home' && currentScreen.value === 'lobby'
  && !mpStore.loading && !dareOpening.value && !dare.value && !cupAnnounceOpen.value
  && !rankTrophy.value && !accountStep.value && !photoSheetOpen.value)
// It goes after the live announcement and the cup popup, and a visit that showed either skips it.
const testerInviteTurn = computed(() =>
  announcementChecked.value && upcomingProbed.value
  && !announcementOffered.value && !announcementTookVisit.value && !cupAnnounceTookVisit.value
  && !followSheetOwed.value)
watch([lobbyClear, testerInviteTurn], ([clear, turn]) => {
  if (!clear) testerInvite.value = null
  if (!clear || !turn || testerInviteTookVisit.value || androidBetaOpened) return
  testerInvite.value = inviteStep(testerDevice, localDateString())
  if (testerInvite.value) testerInviteTookVisit.value = true
}, { immediate: true })

/** The lobby's Android beta row: the steps again, whenever the player wants them. */
function openAndroidBeta() {
  if (!lobbyClear.value || androidBetaWaiting.value) return
  track('tester_link_tapped')
  androidBetaOpened = true
  androidBetaWaiting.value = true
}
// Until both have answered, news could still open on top of the steps, so a tap waits for them.
const androidBetaWaiting = ref(false)
watch([androidBetaWaiting, announcementChecked, upcomingProbed], ([waiting, checked, probed]) => {
  if (!waiting || !checked || !probed) return
  androidBetaWaiting.value = false
  if (lobbyClear.value) testerInvite.value = linkStep()
})

const dareReplySent = ref<'shared' | 'copied' | null>(null)

watch(() => (authStore.isAuthenticated ? currentRoute.value : null), (r) => {
  if (r?.name !== 'dare') return
  void router.replace({ path: '/', query: router.currentRoute.value.query })
  dareOpening.value = true
  void openDare(r.code, r.date).finally(() => { dareOpening.value = false })
}, { immediate: true })

async function openDare(code: string, date: string) {
  const me = authStore.user?.id
  const sender = await fetchDareSender(code, date)
  // An unknown code, a failed lookup, or your own link: the plain lobby.
  if (!sender || sender.uid === me) return
  const today = localDateString()
  const timing = dareTiming(date, today)
  const own = getDailyRecord() ?? (me ? await fetchServerDailyRecord(me, today) : null)
  // The lookups take a moment, and a game may have started meanwhile.
  if (localGameStore.gameState !== 'LOBBY' || inMpMatch.value) return
  const run = sender.result ? runOf({ result: sender.result, turns: sender.moves }) : null
  // Played already, and the sender's score has not saved: nothing to compare yet.
  if (own && timing === 'today' && run === null) return
  track('dare_opened', { timing, played: !!own })
  dareReplySent.value = null
  dare.value = { code, date, name: sender.name, uid: sender.uid, run, mine: own ? runOf(own) : undefined, timing }
}

// A sheet never outlives the lobby it opened over: what it knew about today's
// deal may be out of date once a game has been played.
watch(() => localGameStore.gameState, (state) => {
  if (state !== 'LOBBY') dare.value = null
})

function playDare() {
  const d = dare.value
  if (!d) return
  dare.value = null
  // Today's daily is dealt once, whatever the sheet thought when it opened.
  if (getDailyRecord()) return
  // Only a dare for today is the same deal; the other states start today's.
  if (d.timing === 'today') {
    saveTakenDare({ date: d.date, code: d.code, name: d.name, uid: d.uid, run: d.run })
    track('dare_played', { sender_cleared: typeof d.run === 'number' })
  }
  startDailyGame('dare')
}

async function sendDareReply() {
  const d = dare.value
  if (!d || d.run === null || d.mine === undefined) return
  const code = authStore.profile?.share_code
  const text = replyMessage(d.run, d.mine) + (code ? `\n${dareLink(code, localDateString())}` : '')
  dareReplySent.value = await sendText(text)
  if (dareReplySent.value) track('dare_sent', { from: 'reply', method: dareReplySent.value })
}
</script>

<style scoped>
.app-container {
  min-height: 100vh;
  min-height: 100dvh;
  width: 100vw;
  overflow-y: auto;
  overflow-x: hidden;
  position: relative;
  background: var(--bg-concrete);
  color: var(--text-primary);
}

@media (max-width: 480px) {
  .app-container {
    -webkit-overflow-scrolling: touch;
  }
}

/* Account notices reuse the toast's place and shape in neutral colours, with
   the sentence in sentence case so an email address reads as typed. */
.signin-toast.signin-toast--info {
  align-items: flex-start;
  background: var(--surface-metal-dark);
  border-color: rgba(255, 255, 255, 0.18);
  box-shadow: var(--shadow-md);
}
.signin-toast--info .signin-toast__title {
  color: var(--text-primary);
}
/* Only a dismiss button here, so it stays beside the text on narrow screens
   instead of wrapping under it like RETRY does. */
.signin-toast.signin-toast--info {
  flex-wrap: nowrap;
}
.signin-toast--info .signin-toast__text {
  flex: 1 1 auto;
  min-width: 0;
}
.signin-toast--info .signin-toast__sub {
  font-size: var(--text-sm);
  letter-spacing: 0;
  text-transform: none;
  color: var(--text-secondary);
}

/* Guest sign-in failure toast — mirrors the in-game eliminated banner,
   pinned top-center like the reconnect pill. */
.signin-toast {
  position: fixed;
  top: max(1.25rem, env(safe-area-inset-top));
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 1rem;
  padding: 0.7rem 0.85rem 0.7rem 1.25rem;
  background: rgba(20, 0, 0, 0.92);
  border: 1px solid rgba(255, 42, 42, 0.65);
  border-radius: 12px;
  box-shadow: 0 8px 28px rgba(255, 42, 42, 0.35);
  z-index: var(--z-toast);
  max-width: calc(100vw - 2rem);
}

.signin-toast__text {
  display: flex;
  flex-direction: column;
  line-height: 1.15;
}

.signin-toast__title {
  font-family: 'Black Ops One', 'Impact', sans-serif;
  font-size: 1.1rem;
  letter-spacing: 0.14em;
  color: #ff2a2a;
  text-transform: uppercase;
  white-space: nowrap;
}

.signin-toast__sub {
  font-family: 'Chakra Petch', sans-serif;
  font-size: 0.7rem;
  letter-spacing: 0.1em;
  color: rgba(255, 255, 255, 0.72);
  text-transform: uppercase;
}

.signin-toast__retry {
  font-family: 'Chakra Petch', sans-serif;
  font-size: 0.8rem;
  letter-spacing: 0.18em;
  color: #fff;
  background: rgba(255, 42, 42, 0.9);
  border: none;
  border-radius: 8px;
  padding: 0.55rem 1.1rem;
  cursor: pointer;
  transition: background 0.15s;
}

.signin-toast__retry:hover {
  background: #ff2a2a;
}

.signin-toast__retry:disabled {
  opacity: 0.6;
  cursor: default;
}

.signin-toast__dismiss {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-1);
  font-size: 1.1rem;
  line-height: 1;
  color: rgba(255, 255, 255, 0.55);
  background: none;
  border: none;
  padding: 0.25rem;
  cursor: pointer;
}

.signin-toast__dismiss:hover {
  color: #fff;
}

.signin-toast-enter-active,
.signin-toast-leave-active {
  transition: opacity 0.2s, transform 0.2s;
}

.signin-toast-enter-from,
.signin-toast-leave-to {
  opacity: 0;
  transform: translate(-50%, -8px);
}

/* Narrow screens: pin edge-to-edge and let the actions wrap below the text
   instead of squeezing the message into a sliver. */
@media (max-width: 480px) {
  .signin-toast {
    left: 1rem;
    right: 1rem;
    transform: none;
    flex-wrap: wrap;
    justify-content: flex-end;
  }

  .signin-toast__text {
    flex: 1 1 100%;
  }

  .signin-toast-enter-from,
  .signin-toast-leave-to {
    transform: translateY(-8px);
  }
}

/* LOADING SCREEN — brand-led, single pulsing dot, no spinner */
.loading-screen {
  position: fixed;
  inset: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: var(--spacing-6);
  z-index: var(--z-toast);
  background: var(--bg-concrete);
}

.loading-brand {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-1);
  margin: 0;
}

.loading-uno {
  font-family: var(--font-display);
  font-size: clamp(2.5rem, 8vw, 3.5rem);
  letter-spacing: 0.05em;
  color: var(--text-primary);
}

.loading-nomercy {
  font-family: var(--font-display);
  font-size: clamp(0.875rem, 3vw, 1.25rem);
  letter-spacing: 0.3em;
  color: var(--color-alert);
  text-shadow: 0 0 12px rgba(255, 42, 42, 0.5);
}

.loading-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--color-alert);
  box-shadow: 0 0 16px var(--color-alert);
  animation: loading-pulse 1.4s ease-in-out infinite;
}

@keyframes loading-pulse {
  0%, 100% {
    transform: scale(1);
    opacity: 0.5;
  }
  50% {
    transform: scale(1.6);
    opacity: 1;
  }
}

.loading-text {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--text-muted);
  letter-spacing: 0.4em;
  margin: 0;
}

@media (prefers-reduced-motion: reduce) {
  .loading-dot {
    animation: none;
    opacity: 0.8;
  }
}

/* PASSWORD RESET CARD — matches auth card styling */
.reset-container {
  position: fixed;
  inset: 0;
  display: flex;
  justify-content: center;
  align-items: center;
  z-index: var(--z-modal);
  padding: var(--spacing-4);
  background: var(--bg-concrete);
}

.reset-card {
  width: 100%;
  max-width: 440px;
  background: linear-gradient(180deg, #18191b 0%, #0a0a0b 100%);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: var(--radius-md);
  padding: var(--spacing-8) var(--spacing-6);
  display: flex;
  flex-direction: column;
  gap: var(--spacing-6);
}

.reset-brand {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-1);
  margin: 0;
}

.reset-uno {
  font-family: var(--font-display);
  font-size: clamp(2.5rem, 8vw, 3.5rem);
  letter-spacing: 0.05em;
  color: var(--text-primary);
}

.reset-nomercy {
  font-family: var(--font-display);
  font-size: clamp(0.875rem, 3vw, 1.25rem);
  letter-spacing: 0.3em;
  color: var(--color-alert);
  text-shadow: 0 0 12px rgba(255, 42, 42, 0.5);
}

.reset-tagline {
  margin: 0;
  font-family: var(--font-body);
  font-size: var(--text-sm);
  letter-spacing: 0.2em;
  color: var(--text-secondary);
  text-transform: uppercase;
  text-align: center;
}

.reset-form {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-4);
}

.field {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
}

.field-label {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--text-muted);
  letter-spacing: 0.18em;
}

.field-input {
  width: 100%;
  padding: var(--spacing-3) var(--spacing-4);
  background: rgba(0, 0, 0, 0.4);
  border: 1px solid rgba(255, 255, 255, 0.1);
  color: var(--text-primary);
  font-family: var(--font-body);
  font-size: var(--text-base);
  border-radius: var(--radius-sm);
  transition: border-color var(--duration-snap) var(--ease-snap);
  min-height: 44px;
}

.field-input:focus {
  outline: none;
  border-color: var(--color-neon-blue);
}

.msg {
  margin: 0;
  padding: var(--spacing-3);
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  border-radius: var(--radius-sm);
  border: 1px solid;
  text-align: center;
}

.msg-error {
  background: rgba(255, 42, 42, 0.08);
  border-color: var(--color-alert);
  color: var(--color-alert);
}

.msg-success {
  background: rgba(0, 255, 102, 0.08);
  border-color: var(--color-neon-green);
  color: var(--color-neon-green);
}
</style>
