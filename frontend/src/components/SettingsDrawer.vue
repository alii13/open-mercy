<template>
  <Teleport to="body">
    <Transition name="drawer">
      <div
        v-if="settings.isOpen"
        class="settings-overlay"
        data-back
        @click.self="settings.close()"
        @keydown.esc="settings.close()"
      >
        <aside class="settings-panel" role="dialog" aria-label="Settings">
          <header class="settings-header">
            <h2>SETTINGS</h2>
            <button
              class="close-btn"
              type="button"
              @click="settings.close()"
              aria-label="Close settings"
            ><X :size="16" :stroke-width="2" aria-hidden="true" /></button>
          </header>

          <div class="settings-body">
            <!-- Audio -->
            <section class="settings-section">
              <h3 class="section-title">AUDIO</h3>

              <div class="row">
                <label class="row-label">SFX</label>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  :value="sfx.volume.value"
                  @input="onSfxVolume"
                  :disabled="sfx.isMuted.value"
                  aria-label="SFX volume"
                />
                <button
                  class="mute-btn"
                  type="button"
                  :class="{ muted: sfx.isMuted.value }"
                  @click="settings.toggleSfxMute()"
                  :aria-pressed="sfx.isMuted.value"
                  aria-label="Mute SFX"
                >
                  {{ sfx.isMuted.value ? 'OFF' : 'ON' }}
                </button>
              </div>

              <div class="row">
                <label class="row-label">MUSIC</label>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  :value="music.volume.value"
                  @input="onMusicVolume"
                  :disabled="music.isMuted.value"
                  aria-label="Music volume"
                />
                <button
                  class="mute-btn"
                  type="button"
                  :class="{ muted: music.isMuted.value }"
                  @click="settings.toggleMusicMute()"
                  :aria-pressed="music.isMuted.value"
                  aria-label="Mute music"
                >
                  {{ music.isMuted.value ? 'OFF' : 'ON' }}
                </button>
              </div>
            </section>

            <!-- Motion -->
            <section class="settings-section">
              <h3 class="section-title">MOTION</h3>
              <div class="segmented" role="radiogroup" aria-label="Motion preference">
                <button
                  type="button"
                  class="seg"
                  :class="{ active: settings.motionOverride === 'auto' }"
                  @click="settings.setMotionOverride('auto')"
                  role="radio"
                  :aria-checked="settings.motionOverride === 'auto'"
                >Auto</button>
                <button
                  type="button"
                  class="seg"
                  :class="{ active: settings.motionOverride === 'reduce' }"
                  @click="settings.setMotionOverride('reduce')"
                  role="radio"
                  :aria-checked="settings.motionOverride === 'reduce'"
                >Reduced</button>
              </div>
              <p class="hint">
                {{ settings.motionOverride === 'auto'
                  ? settings.osPrefersReduced
                    ? 'Following your system setting (currently: reduced).'
                    : 'Following your system setting.'
                  : 'Forced — animations and screen effects disabled.' }}
              </p>
            </section>

            <!-- iPhone tab: no push here, only in the home-screen app -->
            <section v-if="reminderPermission === null && reminderNeedsHomeScreen && reminderAvailable" class="settings-section">
              <h3 class="section-title">NOTIFICATIONS</h3>
              <p class="hint">
                On iPhone, reminders work from the home-screen app: tap Share, then Add to Home Screen. It starts fresh, so
                {{ auth.isAnonymous ? 'save your stats first and sign in there' : 'sign in there' }} to keep your account.
              </p>
            </section>

            <!-- Reminders: hidden where the browser cannot take push, or the game server has it off -->
            <section v-if="reminderPermission !== null && (inApp || reminderAvailable)" class="settings-section">
              <h3 class="section-title">NOTIFICATIONS</h3>
              <div class="row">
                <p class="hint hint--wide">
                  {{ reminderPermission === 'denied'
                    ? inApp ? 'Notifications are off for Open Mercy. Turn them on in your phone\'s settings.' : 'Notifications are blocked for this site in your browser settings.'
                    : reminderFailed
                      ? 'Could not turn notifications on. Try again in a moment.'
                      : inApp ? 'Only on days you haven\'t played, around your usual hour. If a streak is about to end, you get one more late in the evening.' : 'One reminder a day, at the hour you usually play.' }}
                </p>
                <button
                  class="mute-btn"
                  type="button"
                  :class="{ muted: !remindersOn }"
                  :disabled="reminderPermission === 'denied' || reminderBusy"
                  :aria-pressed="remindersOn"
                  aria-label="Notifications"
                  @click="toggleReminders"
                >
                  {{ remindersOn ? 'ON' : 'OFF' }}
                </button>
              </div>
            </section>

            <!-- Help -->
            <section class="settings-section">
              <h3 class="section-title">HELP</h3>
              <button class="help-btn" type="button" @click="showRules = true">
                HOW TO PLAY
              </button>
            </section>

            <!-- Website only: Apple wants tips in the app to go through in-app purchase -->
            <section v-if="showSupport" class="settings-section">
              <h3 class="section-title">KEEP IT FREE</h3>
              <p class="support-line">I made Open Mercy on my own and pay the server bill myself every month. If it's given you a few good games, a coffee really helps.</p>
              <a v-focus-ring class="support-badge" :href="SUPPORT_URL" target="_blank" rel="noopener" @click="track('support_tapped', { surface: 'settings' })">
                <img src="/bmc/button-yellow.png" width="157" height="44" alt="Buy me a coffee (opens in a new tab)" />
              </a>
            </section>

            <!-- About -->
            <section class="settings-section">
              <h3 class="section-title">ABOUT</h3>
              <p class="about-line">
                Built by
                <a href="https://github.com/alii13" target="_blank" rel="noopener noreferrer">alii13</a>
              </p>

              <p class="about-line subtle">
                Music: <a href="https://incompetech.com/" target="_blank" rel="noopener noreferrer">Kevin MacLeod</a>
                · SFX: <a href="https://kenney.nl/assets/casino-audio" target="_blank" rel="noopener noreferrer">Kenney</a>
              </p>
              <p class="about-line subtle">
                <a href="/rules/" target="_blank">Rules guide</a>
                · <a href="https://github.com/alii13/Uno-no-mercy" target="_blank" rel="noopener noreferrer">Source</a>
              </p>
            </section>
          </div>
        </aside>
      </div>
    </Transition>
  </Teleport>

  <RulesModal v-if="showRules" @close="showRules = false" />
</template>

<script setup lang="ts">
import { X } from 'lucide-vue-next'
import { defineAsyncComponent, ref, watch } from 'vue'
import { useSettingsStore } from '../stores/settingsStore'
import { useAuthStore } from '../stores/authStore'
import { soundEffects } from '../composables/useSoundEffects'
import { music as musicComposable } from '../composables/useMusic'
import { inApp } from '../composables/useAppReminders'
import { disableReminders, enableReminders, reminderKey, reminderNeedsHomeScreen, reminderPermission, remindersOn } from '../composables/useReminders'
import { markReminderAnswered } from '../utils/reminderAsk'
import { SUPPORT_URL, showSupport } from '../utils/support'
import { track } from '../utils/analytics'

const RulesModal = defineAsyncComponent(() => import('./RulesModal.vue'))

const settings = useSettingsStore()
const auth = useAuthStore()
const showRules = ref(false)

const reminderAvailable = ref(false)
// The drawer is always mounted and almost never opened, so the key is asked
// for on the first open, not on every page load. reminderKey() remembers it.
watch(() => settings.isOpen, async (open) => {
  if (open && !inApp && !reminderAvailable.value) reminderAvailable.value = !!(await reminderKey())
})

const reminderBusy = ref(false)
const reminderFailed = ref(false)
async function toggleReminders() {
  reminderBusy.value = true
  reminderFailed.value = false
  // A choice made here answers the game-over ask too.
  markReminderAnswered()
  if (remindersOn.value) await disableReminders()
  else reminderFailed.value = (await enableReminders()) === 'failed'
  reminderBusy.value = false
}
const sfx = soundEffects
const music = musicComposable

function onSfxVolume(e: Event) {
    const v = parseFloat((e.target as HTMLInputElement).value)
    settings.setSfxVolume(v)
}

function onMusicVolume(e: Event) {
    const v = parseFloat((e.target as HTMLInputElement).value)
    settings.setMusicVolume(v)
}
</script>

<style scoped>
.settings-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.55);
  z-index: 200;
  display: flex;
  justify-content: flex-end;
}

.settings-panel {
  width: 100%;
  max-width: 360px;
  height: 100%;
  background: linear-gradient(180deg, #18191b 0%, #0a0a0b 100%);
  border-left: 1px solid rgba(255, 204, 0, 0.15);
  display: flex;
  flex-direction: column;
  font-family: 'Chakra Petch', sans-serif;
  color: #e6e6e6;
}

.settings-header {
  padding: 1.25rem 1.5rem;
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 1px solid rgba(255, 255, 255, 0.06);
}

.settings-header h2 {
  font-family: 'Black Ops One', 'Impact', sans-serif;
  font-size: 1.5rem;
  letter-spacing: 0.18em;
  margin: 0;
  color: #ffcc00;
}

.close-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  gap: var(--spacing-1);
  background: none;
  border: 1px solid rgba(255, 255, 255, 0.15);
  color: #e6e6e6;
  width: 32px;
  height: 32px;
  border-radius: 4px;
  font-size: 1.4rem;
  line-height: 1;
  cursor: pointer;
  transition: border-color 0.15s, color 0.15s;
}
.close-btn:hover { border-color: #ff2a2a; color: #ff2a2a; }

.settings-body {
  padding: 1rem 1.5rem 2rem;
  overflow-y: auto;
  flex: 1;
}

.settings-section + .settings-section {
  margin-top: 2rem;
}

.section-title {
  font-size: 0.72rem;
  letter-spacing: 0.35em;
  color: rgba(255, 204, 0, 0.7);
  margin: 0 0 0.75rem;
  text-transform: uppercase;
  font-weight: 500;
  border-bottom: 1px dashed rgba(255, 204, 0, 0.18);
  padding-bottom: 0.4rem;
}

.row {
  display: grid;
  grid-template-columns: 64px 1fr 60px;
  align-items: center;
  gap: 0.75rem;
  margin-bottom: 0.85rem;
}

.row .hint--wide {
  grid-column: 1 / 3;
  margin: 0;
  font-size: var(--text-xs);
  letter-spacing: 0;
  color: var(--text-secondary);
}

.row-label {
  font-size: 0.72rem;
  letter-spacing: 0.22em;
  color: #a1a1aa;
  text-transform: uppercase;
}

input[type="range"] {
  width: 100%;
  accent-color: #ffcc00;
}
input[type="range"]:disabled { opacity: 0.4; }

.mute-btn {
  background: transparent;
  border: 1px solid rgba(255, 255, 255, 0.18);
  color: #e6e6e6;
  font-family: 'Chakra Petch', sans-serif;
  font-size: 0.7rem;
  letter-spacing: 0.18em;
  padding: 0.4rem 0;
  cursor: pointer;
  border-radius: 3px;
  transition: border-color 0.15s, color 0.15s, background 0.15s;
}
.mute-btn:hover { border-color: #ffcc00; color: #ffcc00; }

.help-btn {
  width: 100%;
  background: transparent;
  border: 1px solid rgba(255, 255, 255, 0.18);
  color: #e6e6e6;
  font-family: 'Chakra Petch', sans-serif;
  font-size: 0.75rem;
  letter-spacing: 0.18em;
  padding: 0.65rem 0;
  cursor: pointer;
  border-radius: 3px;
  transition: border-color 0.15s, color 0.15s;
}
.help-btn:hover { border-color: #ffcc00; color: #ffcc00; }
.support-line {
  font-size: var(--text-sm);
  color: var(--text-secondary);
  line-height: 1.5;
  margin: 0 0 var(--spacing-3);
}
.support-badge {
  display: inline-block;
  border-radius: var(--radius-md);
  transition: opacity var(--duration-snap) var(--ease-snap);
}
.support-badge:hover { opacity: 0.88; }
.support-badge img { display: block; border-radius: var(--radius-md); }
.mute-btn.muted {
  border-color: #ff2a2a;
  color: #ff2a2a;
  background: rgba(255, 42, 42, 0.08);
}

.segmented {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.4rem;
}

.seg {
  background: transparent;
  border: 1px solid rgba(255, 255, 255, 0.15);
  color: #a1a1aa;
  padding: 0.55rem 0;
  cursor: pointer;
  font-family: 'Chakra Petch', sans-serif;
  font-size: 0.78rem;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  border-radius: 3px;
  transition: all 0.15s;
}
.seg:hover { border-color: rgba(255, 204, 0, 0.4); color: #e6e6e6; }
.seg.active {
  border-color: #ffcc00;
  color: #0a0a0b;
  background: #ffcc00;
  font-weight: 600;
}

.hint {
  margin-top: 0.6rem;
  font-size: 0.74rem;
  color: #52525b;
  letter-spacing: 0.04em;
  line-height: 1.5;
}

.about-line {
  font-size: 0.78rem;
  color: #a1a1aa;
  margin: 0 0 0.35rem;
}
.about-line.subtle {
  color: #52525b;
  font-size: 0.72rem;
}
.about-line a {
  color: #00f3ff;
  text-decoration: none;
  border-bottom: 1px dashed rgba(0, 243, 255, 0.4);
}
.about-line a:hover { border-bottom-style: solid; }

/* --- enter / leave --- */
.drawer-enter-active, .drawer-leave-active {
  transition: opacity 0.2s ease;
}
.drawer-enter-active .settings-panel,
.drawer-leave-active .settings-panel {
  transition: transform 0.28s cubic-bezier(0.16, 1, 0.3, 1);
}
.drawer-enter-from, .drawer-leave-to {
  opacity: 0;
}
.drawer-enter-from .settings-panel,
.drawer-leave-to .settings-panel {
  transform: translateX(100%);
}

@media (prefers-reduced-motion: reduce) {
  .drawer-enter-active, .drawer-leave-active,
  .drawer-enter-active .settings-panel,
  .drawer-leave-active .settings-panel {
    transition-duration: 0.01s;
  }
}

@media (max-width: 480px) {
  .settings-panel { max-width: 100%; }
}
</style>
