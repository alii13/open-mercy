<template>
  <!-- Single root carrying `opponent-card` + `data-uid`: single-player captures
       its $el into a ref-map by id, multiplayer finds it via
       document.querySelector('.opponent-card[data-uid=...]') for fly-to-chip
       animations. Both contracts must hold — don't rename the class or drop the
       attribute. `data-seat` is the newer contract (utils/seatEl.ts) shared with
       the phone seats. -->
  <div
    class="opponent-card"
    :data-uid="uid"
    :data-seat="uid"
    :class="{ active: isActive, aimed: !!aim, hostile: aim?.hostile, selectable: isSelectable, reportable: reportable && !isSelectable, eliminated: isEliminated, disconnected: isDisconnected, danger: !isEliminated && cardCount >= 20 }"
    :role="isSelectable || reportable ? 'button' : undefined"
    :tabindex="isSelectable || reportable ? 0 : undefined"
    :aria-label="`${name}, ${cardCount} cards${isActive ? ', current turn' : ''}${reportable && !isSelectable ? '. Report or block' : ''}`"
    @click="$emit('click')"
    @keydown.enter.prevent="(isSelectable || reportable) && $emit('click')"
    @keydown.space.prevent="(isSelectable || reportable) && $emit('click')"
  >
    <Avatar
      :uid="uid"
      :name="avatarName ?? name"
      :badge="badge"
      :points="badgePoints"
      :progress="badgeProgress"
      :state="avatarState"
      class="seat-avatar"
    />
    <div class="opponent-info">
      <span class="name">{{ name }}
        <span v-if="inVoice" class="voice-dot" :class="{ speaking: isSpeaking }" title="In voice"></span>
      </span>
      <!-- Tier colours are picked for the shield art; text needs them lifted toward white. -->
      <span v-if="badge" class="rank" :style="{ color: `color-mix(in srgb, ${badge.color} 85%, white)` }">{{ badge.title }}</span>
      <span v-if="isDisconnected && !isEliminated" class="card-count dc-text">DISCONNECTED</span>
      <span v-else-if="isEliminated" class="card-count eliminated-text">{{ timedOut ? 'TIMED OUT' : 'OUT' }}</span>
      <span v-else-if="aim" class="card-count aim-text">{{ aim.label }}</span>
      <span v-else class="card-count">{{ cardCount }} {{ displayLabel }}</span>
      <span
        v-if="timeouts && !isEliminated"
        class="timeout-pip"
        :title="`Ran out of time ${timeouts} of ${MAX_TURN_TIMEOUTS} turns in a row`"
      >TIMED OUT {{ timeouts }}/{{ MAX_TURN_TIMEOUTS }}</span>
    </div>
    <button
      v-if="canVoiceMute"
      class="opp-voice-btn"
      :class="{ 'is-muted': voiceMuted }"
      :title="voiceMuteTitle"
      :aria-label="voiceMuteTitle"
      @click.stop="$emit('voiceMute')"
    >
      <VolumeX v-if="voiceMuted" :size="14" :stroke-width="2" aria-hidden="true" />
      <Volume1 v-else :size="14" :stroke-width="2" aria-hidden="true" />
    </button>
    <button
      v-if="canKick"
      class="opp-kick-btn"
      title="Remove player"
      aria-label="Remove player"
      @click.stop="$emit('kick')"
    ><X :size="14" :stroke-width="2" aria-hidden="true" /></button>
    <span class="status-indicator" :class="{ active: isActive }"></span>
  </div>
</template>

<script setup lang="ts">
import { Volume1, VolumeX, X } from 'lucide-vue-next'
import { computed } from 'vue'
import { MAX_TURN_TIMEOUTS } from '@protocol'
import Avatar from '../Avatar.vue'
import type { Badge as BadgeType, Progress } from '../../utils/badges'

const props = defineProps<{
  name: string
  /** Your seat is labelled YOU; the avatar's initial still comes from your name. */
  avatarName?: string
  cardCount: number
  uid?: string
  badge?: BadgeType
  badgePoints?: number
  badgeProgress?: Progress
  isActive?: boolean
  isEliminated?: boolean
  isDisconnected?: boolean
  isSelectable?: boolean
  canKick?: boolean
  countLabel?: string
  inVoice?: boolean
  isSpeaking?: boolean
  canVoiceMute?: boolean
  /** Tapping the seat opens the report dialog (multiplayer, where players are real people). */
  reportable?: boolean
  voiceMuted?: boolean
  voiceMuteTitle?: string
  /** Multiplayer turn clock: turns in a row this seat ran out the clock. */
  timeouts?: number
  /** Out for running out the clock rather than by the mercy rule. */
  timedOut?: boolean
  /** Set while you aim a card at this seat: what it does to them. */
  aim?: { label: string; hostile: boolean } | null
}>()

defineEmits<{ click: []; kick: []; voiceMute: [] }>()

// Explicit label (e.g. multiplayer's "INTEL") wins; otherwise pluralize.
const displayLabel = computed(() => props.countLabel ?? (props.cardCount === 1 ? 'card' : 'cards'))

// One ring at a time, most final first: out beats gone beats talking beats turn.
const avatarState = computed(() => {
  if (props.isEliminated) return 'out'
  if (props.isDisconnected) return 'disconnected'
  if (props.isSpeaking) return 'speaking'
  if (props.isActive) return 'turn'
  return null
})
</script>
