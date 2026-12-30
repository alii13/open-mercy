<template>
  <Teleport to="body">
    <div
      ref="root"
      class="rt"
      :class="{ 'is-lit': lit, 'is-told': told }"
      :style="{ '--wall': look.wall, '--size': `${Math.min(72, 480 / rank.title.length) / 3.9}cqw` }"
      role="dialog"
      aria-modal="true"
      aria-labelledby="rt-rank"
      tabindex="-1"
      :inert="covered"
    >
      <div class="rt-room" aria-hidden="true"></div>
      <canvas v-if="!flat" ref="canvas" class="rt-canvas" aria-hidden="true"></canvas>
      <div class="rt-col">
        <!-- No WebGL, or it did not load: the same trophy as a picture. -->
        <div v-if="flat" class="rt-flat" :style="{ top: `${flatBox.top}px`, width: `${flatBox.width}px` }" aria-hidden="true">
          <img :src="baseArt" class="rt-flat-base" alt="" />
          <span class="rt-flat-medal" :style="{ backgroundImage: artUrl(trophy.tier) }"></span>
          <span class="rt-flat-name" :class="{ 'is-blank': !trophy.signed }">{{ trophy.signed ? plateName : 'YOUR NAME' }}</span>
        </div>

        <div ref="topEl" class="rt-top">
          <div class="rt-in">
            <h1 id="rt-rank" class="rt-rank">{{ rank.title.toUpperCase() }}</h1>
            <p class="rt-how">Your {{ ORDINALS[trophy.tier - 2] }} rank, after {{ count(games, 'game') }}</p>
          </div>
        </div>

        <!-- Both sets of words hold their place, so the trophy never changes size when they swap. -->
        <div ref="footEl" class="rt-foot" aria-live="polite">
          <div class="rt-in rt-in--b" :class="{ 'is-out': signedWords }">
            <template v-if="claimPending">
              <h2 class="rt-ask">Check your inbox</h2>
              <p class="rt-why">Tap the link we sent and your name goes on the plate.</p>
              <button type="button" class="rt-go" @click="$emit('later')">Got it</button>
              <div class="rt-quiet"><button type="button" @click="$emit('email')">Send it again</button></div>
            </template>
            <template v-else>
              <h2 class="rt-ask">Put your name on it</h2>
              <p class="rt-why">{{ error || `Until you sign in, it lives only ${isNativeApp ? 'on this phone' : 'in this browser'}.` }}</p>
              <!-- The apps have to offer Apple next to Google, so their button opens the sign-in step with both. -->
              <button v-if="isNativeApp" type="button" class="rt-go" @click="$emit('email')">Sign in</button>
              <button v-else type="button" class="rt-go" :disabled="busy" @click="$emit('google')">
                <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" /><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" /><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" /><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" /></svg>
                {{ busy ? 'Opening Google' : 'Continue with Google' }}
              </button>
              <div class="rt-quiet">
                <button v-if="!isNativeApp" type="button" @click="$emit('email')">Use email</button>
                <button type="button" @click="$emit('later')">Not now</button>
              </div>
            </template>
          </div>
          <div class="rt-in rt-in--b" :class="{ 'is-out': !signedWords }">
            <h2 class="rt-ask rt-ask--name">It's yours, {{ authStore.username }}</h2>
            <p class="rt-why">{{ kept }}</p>
            <button type="button" class="rt-go rt-go--play" @click="$emit('done')">{{ trophy.mode === 'sp' ? 'PLAY AGAIN' : inRoom ? 'BACK TO THE TABLE' : 'BACK TO THE LOBBY' }}</button>
            <div class="rt-quiet"><button v-if="!inRoom" type="button" @click="$emit('profile')">See your profile</button></div>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { TrophyScene } from '../../badges3d/trophyScene'
import baseArt from '../../assets/trophy-base.webp'
import { artUrl } from '../../utils/badgeArt'
import { BADGES } from '../../utils/badges'
import { isNativeApp } from '../../utils/nativeSignIn'
import { track } from '../../utils/analytics'
import { markRankTrophyShown, type RankTrophy } from '../../composables/useRankTrophy'
import { useInertApp } from '../../composables/useInertApp'
import { useMotion } from '../../composables/useMotion'
import { useAuthStore } from '../../stores/authStore'
import { useRetentionStore } from '../../stores/retentionStore'

const props = defineProps<{
  trophy: RankTrophy
  /** Google is opening. */
  busy: boolean
  /** Why the last sign-in did not work. */
  error: string
  /** The sign-in step is open on top. */
  covered: boolean
  /** Closing this shows a room the player is still in. */
  inRoom: boolean
}>()
const emit = defineEmits<{ google: []; email: []; later: []; done: []; profile: [] }>()

const opener = document.activeElement as HTMLElement | null
useInertApp()
const authStore = useAuthStore()
const retention = useRetentionStore()
const claimPending = computed(() => authStore.claimPending)

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth',
  'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth']
// The light on the wall behind each medal, and how far its flat faces are deepened (trophyScene).
const LOOKS: Record<number, { wall: string; deep: number }> = {
  2: { wall: '#4a2a14', deep: 0.62 },
  3: { wall: '#173740', deep: 0.3 },
  4: { wall: '#4d2c0c', deep: 0.42 },
  5: { wall: '#3d2618', deep: 0.42 },
  6: { wall: '#4d1612', deep: 0.42 },
  7: { wall: '#40330f', deep: 0.42 },
  8: { wall: '#2e1d49', deep: 0.42 },
  9: { wall: '#312843', deep: 0.42 },
  10: { wall: '#4b3a0e', deep: 0.42 },
}
const look = computed(() => LOOKS[props.trophy.tier] ?? { wall: '#33261f', deep: 0.42 })
const rank = computed(() => BADGES[props.trophy.tier - 1]!)
const plateName = computed(() => authStore.username.toUpperCase())

const count = (n: number, thing: string) => `${n}\u00a0${thing}${n === 1 ? '' : 's'}`
const games = computed(() => Math.max(1, retention.gamesPlayed))
const kept = computed(() => {
  const list = ['Your rank', count(games.value, 'game'), ...(retention.gamesWon ? [count(retention.gamesWon, 'win')] : [])]
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]} are on your account now.`
})

const root = ref<HTMLElement | null>(null)
const canvas = ref<HTMLCanvasElement | null>(null)
const topEl = ref<HTMLElement | null>(null)
const footEl = ref<HTMLElement | null>(null)
const lit = ref(false)
const told = ref(false)
const signedWords = ref(false)
const flat = ref(false)
const flatBox = ref({ top: 0, width: 0 })
const scene = shallowRef<TrophyScene | null>(null)
let gone = false

/** The space the words leave for the trophy. On a phone held sideways the words sit beside it. */
function area() {
  const box = root.value!.getBoundingClientRect()
  const top = topEl.value!.getBoundingClientRect()
  const foot = footEl.value!.getBoundingClientRect()
  const stage = canvas.value?.getBoundingClientRect()
  if (stage && foot.left >= stage.right - 1) return { top: 0, bottom: stage.height, width: stage.width }
  return { top: top.bottom - box.top, bottom: foot.top - box.top, width: foot.width + 48 }
}

const LOAD_MS = 6000
const wait = (ms: number) => new Promise(done => setTimeout(done, ms))

async function build() {
  const { createTrophyScene } = await import('../../badges3d/trophyScene.js')
  if (gone || flat.value) return null
  const made = await createTrophyScene({
    canvas: canvas.value!, tier: props.trophy.tier, deep: look.value.deep, area,
    reducedMotion: useMotion().reduced,
    onLand: () => { lit.value = true },
    onLost: usePicture,
  })
  // Too late: the screen has closed, or the picture took over.
  if (gone || flat.value) { made.dispose(); return null }
  return made
}

function usePicture() {
  if (gone) return
  scene.value?.dispose()
  scene.value = null
  flat.value = true
  const { top, bottom, width } = area()
  const unit = Math.max(24, Math.min(width / 3.48, (bottom - top - 27) / 4))
  flatBox.value = { width: unit * 3.48, top: (top + bottom) / 2 - 2.19 * unit - (topEl.value!.offsetParent as HTMLElement).offsetTop }
  lit.value = true
}

let opening: Promise<void> | null = null
async function open() {
  try {
    scene.value = await Promise.race([build(), wait(LOAD_MS).then(() => { throw new Error('trophy timed out') })])
  } catch {
    if (gone) return
    usePicture()
  }
  if (gone) return
  track('rank_trophy_shown', { tier: props.trophy.tier, mode: props.trophy.mode, view: flat.value ? 'picture' : '3d' })
  await scene.value?.land()
}

/** Cuts the name in, then says so. */
async function sign() {
  await opening
  if (gone) return
  if (told.value) { told.value = false; await wait(260) }
  await scene.value?.engrave(plateName.value)
  if (gone) return
  track('rank_trophy_signed', { tier: props.trophy.tier })
  signedWords.value = true
  // The button that had the focus is hidden now.
  if (!props.covered) root.value?.focus({ preventScroll: true })
  await wait(useMotion().reduced ? 0 : 300)
  told.value = true
}

function onKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape' || props.covered) return
  if (!props.trophy.signed || told.value) emit('later')
}
// The sign-in step gives the focus back to a button that may be hidden by now.
watch(() => props.covered, (covered) => { if (!covered) void nextTick(() => root.value?.focus({ preventScroll: true })) })

onMounted(async () => {
  window.addEventListener('keydown', onKeydown)
  markRankTrophyShown()
  root.value?.focus({ preventScroll: true })
  await nextTick()
  opening = open()
  if (props.trophy.signed) return void sign()
  await opening
  if (!props.trophy.signed) told.value = true
})
watch(() => props.trophy.signed, (signed) => { if (signed && opening) void sign() })

onBeforeUnmount(() => {
  gone = true
  window.removeEventListener('keydown', onKeydown)
  scene.value?.dispose()
  if (opener?.isConnected) opener.focus({ preventScroll: true })
})
</script>

<style scoped>
.rt {
  position: fixed;
  inset: 0;
  /* Over the result screen's own layers, under the account modal it opens. */
  z-index: calc(var(--z-account) - 10);
  overflow: hidden;
  background: #070607;
  color: var(--text-primary);
  font-family: var(--font-body);
  outline: none;
}
.rt-room {
  position: absolute;
  inset: 0;
  opacity: 0;
  background: radial-gradient(ellipse var(--spread, 78%) 46% at 50% 40%, var(--wall) 0%, transparent 72%);
  transition: opacity var(--duration-strut) var(--ease-snap);
}
.is-lit .rt-room { opacity: 1; }
.rt-canvas { position: absolute; inset: 0; width: 100%; height: 100%; touch-action: pan-y; cursor: grab; }
.rt-canvas:active { cursor: grabbing; }

.rt-col {
  position: absolute;
  inset: 0;
  margin: auto;
  width: 100%;
  max-width: 440px;
  max-height: 900px;
  container-type: size;
  pointer-events: none;
  text-align: center;
}
.rt-top { position: absolute; inset: max(min(66px, 7.8cqh), env(safe-area-inset-top) + 12px) 0 auto; }
.rt-foot {
  position: absolute;
  inset: auto var(--spacing-6) max(30px, env(safe-area-inset-bottom) + 12px);
  display: grid;
}
.rt-foot > * { grid-area: 1 / 1; align-self: end; }

.rt-in { opacity: 0; transform: translateY(12px); }
.is-told .rt-in {
  opacity: 1;
  transform: none;
  pointer-events: auto;
  transition: opacity var(--duration-soft) var(--ease-snap), transform var(--duration-soft) var(--ease-snap);
}
.is-told .rt-in--b { transition-delay: var(--duration-snap); }
.rt .rt-in.is-out { visibility: hidden; }

.rt-rank { font-family: var(--font-display); font-weight: 400; font-size: min(var(--size), 72px); line-height: 1; }
.rt-how { margin-top: var(--spacing-2); font-size: var(--text-base); line-height: 22px; color: var(--text-secondary); }
.rt-ask { font-size: var(--text-xl); line-height: 28px; font-weight: 600; }
.rt-ask--name { overflow-wrap: anywhere; }
.rt-why { margin-top: var(--spacing-1); font-size: var(--text-base); line-height: 22px; color: var(--text-secondary); text-wrap: balance; }
.rt-go {
  margin-top: var(--spacing-4);
  width: 100%;
  min-height: 56px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-3);
  border: 0;
  border-radius: var(--radius-md);
  background: #fff;
  color: #111;
  font: 600 var(--text-base)/1 var(--font-body);
  cursor: pointer;
  transition: transform var(--duration-snap) var(--ease-snap);
}
.rt-go--play { background: var(--color-hazard); font: 400 var(--text-lg)/1 var(--font-display); letter-spacing: 0.06em; }
.rt-go:disabled { opacity: 0.7; cursor: default; }
.rt-quiet { margin-top: var(--spacing-2); min-height: 44px; display: flex; justify-content: center; gap: var(--spacing-6); }
.rt-quiet button {
  min-height: 44px;
  padding: 0 var(--spacing-2);
  border: 0;
  background: none;
  color: var(--text-secondary);
  font: 500 var(--text-base)/1 var(--font-body);
  cursor: pointer;
}
.rt button:focus-visible { outline: 2px solid var(--focus-ring-color); outline-offset: 2px; }
@media (hover: hover) { .rt-quiet button:hover { color: var(--text-primary); } }

/* The picture is 3.48 by 4 world units, the same frame the 3D trophy fills. */
.rt-flat { position: absolute; left: 50%; transform: translateX(-50%); aspect-ratio: 3.48 / 4; container-type: inline-size; }
/* The floor light runs to the picture's edge, so the edge is faded. */
.rt-flat-base {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  -webkit-mask: linear-gradient(to right, transparent, #000 6%, #000 94%, transparent), linear-gradient(#000 93%, transparent);
  -webkit-mask-composite: source-in;
  mask: linear-gradient(to right, transparent, #000 6%, #000 94%, transparent), linear-gradient(#000 93%, transparent);
  mask-composite: intersect;
}
.rt-flat-medal { position: absolute; left: 17%; top: 9%; width: 66%; height: 59%; background: center bottom / contain no-repeat; }
.rt-flat-name {
  position: absolute;
  left: 24%;
  right: 24%;
  top: 74.3%;
  height: 9.6%;
  display: grid;
  place-items: center;
  overflow: hidden;
  white-space: nowrap;
  color: #2a1705;
  font: 400 6cqw/1 var(--font-display);
}
.rt-flat-name.is-blank { color: transparent; -webkit-text-stroke: 1px rgba(38, 18, 2, 0.8); }

@media (min-width: 500px) { .rt-room { --spread: 420px; } }

/* A phone held sideways: the trophy on the left, the words on the right. */
@media (orientation: landscape) and (max-height: 520px) {
  .rt-room { background: radial-gradient(ellipse 34% 70% at 25% 45%, var(--wall) 0%, transparent 72%); }
  .rt-canvas { width: 50%; -webkit-mask-image: linear-gradient(to right, #000 85%, transparent); mask-image: linear-gradient(to right, #000 85%, transparent); }
  .rt-col { margin: 0 0 0 50%; width: 50%; max-width: none; overflow-y: auto; display: flex; flex-direction: column; justify-content: center; }
  .rt-top, .rt-foot { position: static; }
  .rt-top { margin-bottom: var(--spacing-4); }
  .rt-foot { padding: 0 max(var(--spacing-6), env(safe-area-inset-right)) 0 var(--spacing-6); }
  .rt-rank { font-size: min(var(--size), 44px); }
  .rt-go { margin-top: var(--spacing-3); min-height: 48px; }
  .rt-flat { display: none; }
}
@media (prefers-reduced-motion: no-preference) {
  .rt-go:active:not(:disabled) { transform: scale(0.96); }
}
@media (prefers-reduced-motion: reduce) {
  .rt-in { transform: none; }
  .rt-room, .is-told .rt-in { transition: none; }
}
</style>
