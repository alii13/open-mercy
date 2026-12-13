<template>
  <Teleport to="body">
    <Transition name="player-sheet">
      <div v-if="seat" class="ps-overlay" :class="{ wide }" @pointerdown.self="$emit('close')">
        <div ref="sheetEl" class="ps-sheet" role="dialog" aria-modal="true" aria-labelledby="player-sheet-name" tabindex="-1">
          <div class="ps-head">
            <span class="ps-grabber" aria-hidden="true"></span>
            <button type="button" class="ps-close" aria-label="Close" @click="$emit('close')">
              <X :size="20" :stroke-width="2" aria-hidden="true" />
            </button>
          </div>

          <div class="ps-top">
            <Avatar :uid="seat.uid" :name="seat.name" :size="72" />
            <div class="ps-who">
              <h2 id="player-sheet-name" class="ps-name">{{ seat.name }}</h2>
              <span v-if="since" class="ps-since">Since {{ since }}</span>
            </div>
            <div v-if="seat.badge" class="ps-rank">
              <Badge :badge="seat.badge" size="mark" :label="false" class="ps-shield" />
              <span class="ps-rank-word" :style="{ color: rankColor }">{{ seat.badge.title }}</span>
            </div>
          </div>

          <div v-if="seat.badgeProgress" class="ps-progress">
            <div class="ps-progress-labels">
              <span :style="{ color: rankColor }">{{ (seat.badgePoints ?? 0).toLocaleString('en-US') }} pts</span>
              <span v-if="seat.badgeProgress.next">{{ toNext.toLocaleString('en-US') }} to {{ seat.badgeProgress.next.title }}</span>
            </div>
            <div class="ps-progress-track">
              <div class="ps-progress-fill" :style="{ width: `${Math.round(seat.badgeProgress.pct * 100)}%`, background: seat.badge?.color }"></div>
            </div>
          </div>

          <dl v-if="profile" class="ps-stats">
            <div><dt>Games</dt><dd>{{ profile.games.toLocaleString('en-US') }}</dd></div>
            <div><dt>Win rate</dt><dd>{{ winRate }}</dd></div>
            <div><dt>Best streak</dt><dd>{{ profile.best_win_streak }}</dd></div>
          </dl>
          <div v-else-if="loading" class="ps-stats ps-stats--loading" aria-hidden="true"></div>

          <button
            v-if="canAdd"
            type="button"
            class="ps-add"
            :disabled="social.pendingIds.has(seat.uid) || FINAL_ADD_STATES.has(addState ?? '')"
            @click="add"
          >{{ addState ?? 'Add friend' }}</button>

          <div v-if="!isMe" class="ps-actions">
            <button v-if="canVoiceMute" type="button" class="ps-action" @click="$emit('voiceMute')">
              <VolumeX v-if="voiceMuted" :size="16" :stroke-width="2" aria-hidden="true" />
              <Volume1 v-else :size="16" :stroke-width="2" aria-hidden="true" />
              {{ voiceMuted ? 'Unmute voice' : 'Mute voice' }}
            </button>
            <button v-if="canKick" type="button" class="ps-action" @click="$emit('kick')">
              <UserX :size="16" :stroke-width="2" aria-hidden="true" />
              Remove
            </button>
            <button type="button" class="ps-action" @click="$emit('report')">
              <Flag :size="16" :stroke-width="2" aria-hidden="true" />
              Report
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { Flag, UserX, Volume1, VolumeX, X } from 'lucide-vue-next'
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import Avatar from '../Avatar.vue'
import Badge from '../Badge.vue'
import { supabase } from '../../lib/supabase'
import { useSocialStore } from '../../stores/socialStore'
import { useInertApp } from '../../composables/useInertApp'
import type { ProfileAggregates } from '../../utils/gameStats'
import { rankInk } from '../../utils/badges'
import { seatEl } from '../../utils/seatEl'
import type { Seat } from './PhoneSeats.vue'

const props = defineProps<{
  seat: Seat | null
  isMe: boolean
  wide: boolean
  canVoiceMute: boolean
  voiceMuted: boolean
  canKick: boolean
}>()

const emit = defineEmits<{ close: []; voiceMute: []; kick: []; report: [] }>()

useInertApp(() => !!props.seat)

const social = useSocialStore()
const sheetEl = ref<HTMLElement | null>(null)
const loading = ref(false)
const profile = ref<(ProfileAggregates & { member_since: string }) | null>(null)
const addState = ref<string | null>(null)

const rankColor = computed(() => props.seat?.badge ? rankInk(props.seat.badge.color) : undefined)
const toNext = computed(() => {
  const p = props.seat?.badgeProgress
  return p ? Math.max(0, p.needed - p.have) : 0
})
const since = computed(() => profile.value?.member_since
  ? new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric' }).format(new Date(profile.value.member_since))
  : '')
const winRate = computed(() => {
  const p = profile.value
  return p && p.games > 0 ? `${Math.round((p.wins / p.games) * 100)}%` : '–'
})
const canAdd = computed(() => !!props.seat && !props.isMe && !social.unavailable
  && (!social.knownIds.has(props.seat.uid) || !!addState.value))

/** Outcomes a second press cannot improve; the same set as the game-over screen. */
const FINAL_ADD_STATES = new Set(['Request sent', 'Friends', 'Already asked', 'Too many today', 'Ask later'])

// Same contract as PhotoSheet: Escape works wherever focus is, and focus goes
// back to the seat that opened the sheet.
let opener: HTMLElement | null = null
function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
}
onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown))

/** Bumped per open, so a slow answer for the last player never lands on this one. */
let seq = 0
watch(() => props.seat?.uid, async (uid, prevUid) => {
  const mine = ++seq
  profile.value = null
  addState.value = null
  if (!uid) {
    document.removeEventListener('keydown', onKeydown)
    await nextTick()
    // Opened from a row in the turn-order list, which has closed since: go to
    // the player's seat instead, or +N when they have none on screen.
    const back = opener?.isConnected ? opener : prevUid ? seatEl(prevUid) : null
    back?.focus?.()
    opener = null
    return
  }
  if (!prevUid) {
    opener = document.activeElement as HTMLElement | null
    document.addEventListener('keydown', onKeydown)
  }
  // Someone may have answered a request since the list was read.
  if (!social.unavailable) void social.catchUp()
  await nextTick()
  sheetEl.value?.focus()
  loading.value = true
  try {
    const { data: row } = await supabase.from('profiles').select('share_code').eq('id', uid).maybeSingle()
    if (mine !== seq || !row?.share_code) return
    const { data } = await supabase.rpc('public_profile', { p_share_code: row.share_code })
    if (mine !== seq) return
    profile.value = (Array.isArray(data) ? data[0] : data) ?? null
  } catch {
    // The sheet still shows the seat's name, shield and actions without stats.
  } finally {
    if (mine === seq) loading.value = false
  }
})

async function add() {
  const uid = props.seat?.uid
  if (!uid) return
  const mine = seq
  const result = await social.sendRequest(uid)
  if (mine !== seq) return
  addState.value = result === 'sent' ? 'Request sent'
    : result === 'accepted' ? 'Friends'
    : result === 'rate_limited' ? 'Too many today'
    : result === 'already' ? 'Already asked'
    : result === 'declined' ? 'Ask later'
    : 'Try again'
}
</script>

<style scoped>
.ps-overlay {
  position: fixed;
  inset: 0;
  /* Above the quick-chat button and panel (2150-2500), which sit over the table. */
  z-index: 2600;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: rgba(0, 0, 0, 0.6);
}

.ps-overlay.wide {
  align-items: center;
  padding: var(--spacing-4);
}

.ps-sheet {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-4);
  width: 100%;
  max-height: 90vh;
  overflow-y: auto;
  padding: var(--spacing-2) var(--spacing-6) calc(var(--spacing-8) + env(safe-area-inset-bottom));
  background: var(--surface-metal-dark);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-bottom: none;
  border-radius: 20px 20px 0 0;
  color: var(--text-primary);
  font-family: var(--font-body);
  outline: none;
}

.wide .ps-sheet {
  max-width: 400px;
  padding-bottom: var(--spacing-6);
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: var(--radius-lg);
}

/* Its own row, so the close button never sits on the shield. */
.ps-head {
  position: relative;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 44px;
}

.ps-close {
  position: absolute;
  top: 0;
  right: calc(-1 * var(--spacing-3));
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border: none;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.06);
  color: var(--text-secondary);
  cursor: pointer;
}

.ps-close:hover,
.ps-close:focus-visible {
  color: var(--text-primary);
  background: rgba(255, 255, 255, 0.12);
}

.ps-grabber {
  width: 40px;
  height: 4px;
  border-radius: 2px;
  background: rgba(255, 255, 255, 0.18);
}

.wide .ps-grabber {
  display: none;
}

.ps-top {
  display: flex;
  align-items: center;
  gap: var(--spacing-4);
  width: 100%;
}

.ps-who {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-1);
  flex: 1;
  min-width: 0;
}

.ps-name {
  margin: 0;
  font-family: var(--font-display);
  font-size: var(--text-2xl);
  font-weight: 400;
  line-height: 1.1;
  overflow-wrap: anywhere;
}

.ps-since {
  font-size: var(--text-xs);
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--text-secondary);
}

.ps-rank {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-1);
  flex-shrink: 0;
}

.ps-rank .ps-shield {
  --emblem-size: 56px;
}

.ps-rank-word {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.16em;
  text-transform: uppercase;
}

.ps-progress {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
  width: 100%;
}

.ps-progress-labels {
  display: flex;
  justify-content: space-between;
  font-size: var(--text-xs);
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--text-secondary);
}

.ps-progress-track {
  height: 6px;
  border-radius: 3px;
  background: rgba(255, 255, 255, 0.08);
  overflow: hidden;
}

.ps-progress-fill {
  height: 100%;
}

.ps-stats {
  display: flex;
  width: 100%;
  min-height: 64px;
  margin: 0;
  padding: var(--spacing-3) 0;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}

.ps-stats > div {
  display: flex;
  flex-direction: column-reverse;
  align-items: center;
  gap: var(--spacing-1);
  flex: 1;
}

.ps-stats dt {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--text-secondary);
}

.ps-stats dd {
  margin: 0;
  font-size: var(--text-xl);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.ps-add {
  width: 100%;
  min-height: 48px;
  border: none;
  border-radius: var(--radius-md);
  background: var(--color-neon-blue);
  color: #06181c;
  font-family: var(--font-body);
  font-size: var(--text-base);
  font-weight: 700;
  cursor: pointer;
}

.ps-add:disabled {
  background: rgba(255, 255, 255, 0.08);
  color: var(--text-secondary);
  cursor: default;
}

.ps-actions {
  display: flex;
  justify-content: center;
  gap: var(--spacing-2);
  width: 100%;
}

.ps-action {
  display: flex;
  align-items: center;
  gap: var(--spacing-2);
  min-height: 44px;
  padding: 0 var(--spacing-3);
  border: none;
  border-radius: var(--radius-md);
  background: none;
  color: var(--text-secondary);
  font-family: var(--font-body);
  font-size: var(--text-sm);
  cursor: pointer;
}

.ps-action:hover,
.ps-action:focus-visible {
  color: var(--text-primary);
  background: rgba(255, 255, 255, 0.06);
}

.player-sheet-enter-active { transition: opacity var(--duration-soft) var(--ease-strut); }
.player-sheet-leave-active { transition: opacity var(--duration-snap) var(--ease-snap); }
.player-sheet-enter-active .ps-sheet { transition: transform var(--duration-soft) var(--ease-strut); }
.player-sheet-leave-active .ps-sheet { transition: transform var(--duration-snap) var(--ease-snap); }
.player-sheet-enter-from,
.player-sheet-leave-to { opacity: 0; }
.player-sheet-enter-from .ps-sheet,
.player-sheet-leave-to .ps-sheet { transform: translateY(40px); }

@media (prefers-reduced-motion: reduce) {
  .player-sheet-enter-active,
  .player-sheet-leave-active,
  .player-sheet-enter-active .ps-sheet,
  .player-sheet-leave-active .ps-sheet { transition: none; }
}
</style>
