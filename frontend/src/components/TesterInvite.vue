<template>
  <Teleport to="body">
    <div ref="root" class="ti" :class="{ 'ti--steps': view !== 'invite' }" role="dialog" aria-modal="true" aria-labelledby="ti-title" tabindex="-1">
      <div class="ti-col">
        <header v-if="view === 'invite'" class="ti-top">
          <h2 id="ti-title" class="ti-title">FIRST ON ANDROID</h2>
          <p class="ti-text">Get the app weeks before everyone else</p>
        </header>

        <div class="ti-art" aria-hidden="true">
          <div class="ti-pic">
            <img :src="phoneArt" alt="" width="1080" height="1329" decoding="async" />
            <span class="ti-name" :style="{ fontSize: `${nameSize}cqw` }">{{ plateName }}</span>
          </div>
        </div>

        <div v-if="view === 'invite'" class="ti-foot">
          <h3 class="ti-ask">This one has your name on it</h3>
          <p class="ti-text">Google wants <strong>12 players testing for 14 days</strong>. Without them, we can't launch on Android.</p>
          <button type="button" class="ti-go" @click="start">GET THE APP</button>
          <button type="button" class="ti-later" @click="later">Not now</button>
        </div>

        <div v-else class="ti-foot ti-foot--steps">
          <h2 id="ti-title" class="ti-title ti-title--steps">THREE STEPS AND YOU'RE IN</h2>
          <ol class="ti-steps">
            <li>
              <span class="ti-num" aria-hidden="true"><Check v-if="view !== 'join'" :size="28" :stroke-width="2.5" /><template v-else>1</template></span>
              <div>
                <h3 class="ti-step">Join the testers</h3>
                <p v-if="view === 'join'" class="ti-text">Tap Join group on the page that opens. Use the same Google account as your Play Store.</p>
                <a v-else class="ti-again" :href="TESTER_GROUP_URL" target="_blank" rel="noopener noreferrer" aria-label="Open the group again">Open again</a>
              </div>
            </li>
            <li>
              <span class="ti-num" aria-hidden="true"><Check v-if="view === 'download'" :size="28" :stroke-width="2.5" /><template v-else>2</template></span>
              <div>
                <h3 class="ti-step">Become a tester</h3>
                <p v-if="view === 'install'" class="ti-text">Tap the button on Google's page, then come back here. Stay in for 14 days, or it won't count.</p>
                <a v-else-if="view === 'download'" class="ti-again" :href="TESTER_INSTALL_URL" target="_blank" rel="noopener noreferrer" aria-label="Open Google's page again">Open again</a>
              </div>
            </li>
            <li>
              <span class="ti-num" aria-hidden="true">3</span>
              <div>
                <h3 class="ti-step">Install the app</h3>
                <p v-if="view === 'download'" class="ti-text">Not found? Wait a few minutes and try again. {{ authStore.isAnonymous ? 'Save your account first to keep your rank.' : 'Sign in and your rank comes with you.' }}</p>
              </div>
            </li>
          </ol>
          <a v-if="view === 'join'" class="ti-go" :href="TESTER_GROUP_URL" target="_blank" rel="noopener noreferrer" @click="openedGroup">JOIN THE TESTERS</a>
          <a v-else-if="view === 'install'" class="ti-go" :href="TESTER_INSTALL_URL" target="_blank" rel="noopener noreferrer" @click="openedInstall">BECOME A TESTER</a>
          <a v-else class="ti-go" :href="GOOGLE_PLAY_URL" target="_blank" rel="noopener noreferrer" @click="openedDownload">INSTALL THE APP</a>
          <button type="button" class="ti-later" @click="later">{{ view === 'download' ? 'Close' : "I'll do it later" }}</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { Check } from 'lucide-vue-next'
import phoneArt from '../assets/tester-phone.webp'
import { useInertApp } from '../composables/useInertApp'
import { useAuthStore } from '../stores/authStore'
import { track } from '../utils/analytics'
import { GOOGLE_PLAY_URL } from '../utils/appStoreAsks'
import { localDateString } from '../utils/seededRng'
import {
  TESTER_GROUP_URL, TESTER_INSTALL_URL, markGroupOpened, markInstallLater, markInstallOpened, markInviteDone, markInviteShown, type InviteStep,
} from '../utils/testerInvite'

const props = defineProps<{ step: InviteStep }>()
const emit = defineEmits<{ close: [] }>()

const opener = document.activeElement as HTMLElement | null
useInertApp()
const authStore = useAuthStore()

const root = ref<HTMLElement | null>(null)
const view = ref<InviteStep>(props.step)
const plateName = computed(() => authStore.username.toUpperCase())
// The plate has 43% of the picture's width between its screws; a long name shrinks to fit.
const nameSize = computed(() => Math.min(5.9, 43 / (Math.max(1, plateName.value.length) * 0.86)))

function show(next: InviteStep) {
  view.value = next
  void nextTick(() => root.value?.focus({ preventScroll: true }))
}

function start() {
  show('join')
}

function openedGroup() {
  track('tester_group_opened')
  markGroupOpened()
  // After the browser has followed the link: this swaps the link for the next one.
  setTimeout(() => show('install'), 0)
}

function openedInstall() {
  track('tester_install_opened')
  markInstallOpened()
  setTimeout(() => show('download'), 0)
}

function openedDownload() {
  track('tester_download_opened')
  markInviteDone()
}

function later() {
  if (view.value === 'download') markInviteDone()
  else track('tester_invite_skipped', { phase: view.value })
  if (view.value === 'install') markInstallLater(localDateString())
  emit('close')
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') later()
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  track('tester_invite_shown', { phase: props.step })
  if (props.step === 'invite') markInviteShown(localDateString())
  root.value?.focus({ preventScroll: true })
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  if (opener?.isConnected) opener.focus({ preventScroll: true })
})
</script>

<style scoped>
.ti {
  position: fixed;
  inset: 0;
  z-index: calc(var(--z-account) - 10);
  overflow-y: auto;
  overscroll-behavior: contain;
  background: #0a0a0b;
  color: var(--text-primary);
  font-family: var(--font-body);
  text-align: center;
  outline: none;
}
.ti-col {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 440px;
  min-height: 100%;
  margin: 0 auto;
}
.ti-top {
  position: relative;
  z-index: 1;
  padding: max(var(--spacing-8), calc(env(safe-area-inset-top) + var(--spacing-3))) var(--spacing-6) 0;
}
.ti-title {
  max-width: 7em;
  margin: 0 auto;
  font-family: var(--font-display);
  font-size: 44px;
  font-weight: 400;
  line-height: 1;
  text-wrap: balance;
}
.ti-title--steps { max-width: none; font-size: var(--text-3xl); line-height: 1.125; }
.ti-text { margin: 0; font-size: var(--text-base); line-height: 1.375; color: var(--text-secondary); text-wrap: pretty; }
.ti-text strong { font-weight: 600; color: var(--text-primary); }
.ti-top .ti-text { margin-top: var(--spacing-2); text-wrap: balance; }

/* The picture fills what the words leave, and its dark top slides under the headline. */
.ti-art {
  flex: 1 1 0;
  min-height: 240px;
  container-type: size;
  position: relative;
}
.ti-pic {
  position: absolute;
  left: 50%;
  bottom: 0;
  height: min(105cqh, 123cqw);
  aspect-ratio: 1080 / 1329;
  container-type: inline-size;
  transform: translateX(-50%);
  -webkit-mask: linear-gradient(to right, transparent, #000 8%, #000 92%, transparent), linear-gradient(transparent, #000 8%, #000 94%, transparent);
  -webkit-mask-composite: source-in;
  mask: linear-gradient(to right, transparent, #000 8%, #000 92%, transparent), linear-gradient(transparent, #000 8%, #000 94%, transparent);
  mask-composite: intersect;
}
.ti-pic img { display: block; width: 100%; height: 100%; }
.ti-name {
  position: absolute;
  left: 28%;
  right: 28%;
  top: 79.2%;
  height: 8.2%;
  display: grid;
  place-items: center;
  overflow: hidden;
  white-space: nowrap;
  color: #2a1705;
  font-family: var(--font-display);
  line-height: 1;
}
.ti--steps .ti-art { flex: 0 0 min(300px, 34dvh); min-height: 0; overflow: hidden; }
.ti--steps .ti-pic { height: 123cqw; }

.ti-foot {
  position: relative;
  padding: 0 var(--spacing-6) max(var(--spacing-4), calc(env(safe-area-inset-bottom) + var(--spacing-2)));
  display: flex;
  flex-direction: column;
}
.ti-foot--steps { flex: 1; padding-top: var(--spacing-4); }
.ti-ask { margin: 0 0 var(--spacing-1); font-size: var(--text-xl); font-weight: 600; line-height: 1.4; }
.ti-steps {
  list-style: none;
  margin: var(--spacing-6) 0 auto;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-3);
  text-align: start;
}
.ti-steps li { display: flex; gap: var(--spacing-4); }
.ti-steps li > div { flex: 1; }
/* A finished step is one line: its name, and the way back to its page. */
.ti-steps li > div:has(.ti-again) { display: flex; align-items: center; justify-content: space-between; margin-block: calc(-1 * var(--spacing-1)); }
.ti-steps li > div:has(.ti-again) .ti-step { margin: 0; }
.ti-num { flex: 0 0 0.9em; font-family: var(--font-display); font-size: var(--text-3xl); line-height: 1; color: #f2cf7e; }
.ti-step { margin: 0 0 var(--spacing-1); font-size: var(--text-lg); font-weight: 600; line-height: 1.45; }
.ti-again {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  color: var(--text-primary);
  text-underline-offset: 4px;
}

.ti-go {
  flex-shrink: 0;
  margin-top: var(--spacing-4);
  min-height: 56px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--spacing-2) var(--spacing-4);
  border: 0;
  border-radius: var(--radius-lg);
  background: var(--color-hazard);
  color: #0a0a0b;
  font: 400 var(--text-lg)/1 var(--font-display);
  letter-spacing: 0.04em;
  text-decoration: none;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}
.ti-later {
  align-self: center;
  margin-top: var(--spacing-2);
  min-height: 44px;
  padding: 0 var(--spacing-4);
  border: 0;
  background: none;
  color: var(--text-secondary);
  font: 500 var(--text-base)/1 var(--font-body);
  cursor: pointer;
}
.ti-go:focus-visible, .ti-later:focus-visible, .ti-again:focus-visible { outline: 2px solid var(--focus-ring-color); outline-offset: 2px; }
@media (hover: hover) { .ti-later:hover { color: var(--text-primary); } }

@media (prefers-reduced-motion: no-preference) {
  .ti { animation: ti-in var(--duration-soft) var(--ease-snap) backwards; }
  .ti-go { transition: scale var(--duration-snap) var(--ease-snap); }
  .ti-go:active { scale: 0.96; }
}
@keyframes ti-in { from { opacity: 0; } }

/* A short phone: smaller words and a smaller trophy, so the button stays on screen. */
@media (max-height: 640px) {
  .ti-title, .ti-title--steps { max-width: none; font-size: 28px; }
  .ti-top { padding-top: max(var(--spacing-4), calc(env(safe-area-inset-top) + var(--spacing-2))); }
  .ti-art { min-height: 180px; }
  .ti--steps .ti-art { flex-basis: 96px; }
  .ti-steps { margin-top: var(--spacing-4); gap: var(--spacing-2); }
  .ti-go { min-height: 48px; margin-top: var(--spacing-3); }
}

/* A phone held sideways: the trophy on the left, the words on the right. */
@media (orientation: landscape) and (max-height: 520px) {
  .ti { padding: 0 env(safe-area-inset-right) 0 env(safe-area-inset-left); }
  .ti-col { display: grid; grid-template-columns: 1fr 1fr; max-width: 860px; align-content: center; }
  .ti-art, .ti--steps .ti-art { grid-column: 1; grid-row: 1 / 3; height: 100dvh; }
  .ti-pic, .ti--steps .ti-pic { height: min(100cqh, 123cqw); }
  .ti-top, .ti-foot { grid-column: 2; }
  .ti-top { align-self: end; padding-bottom: var(--spacing-4); }
  .ti-foot--steps { grid-row: 1 / 3; align-self: center; padding-top: 0; }
  .ti-steps { margin-top: var(--spacing-2); }
  .ti-step { margin-bottom: 0; }
}
</style>
