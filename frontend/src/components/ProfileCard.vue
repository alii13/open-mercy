<template>
  <Teleport to="body">
    <Transition name="pc">
      <div
        v-if="profileCard"
        ref="cardEl"
        class="pc"
        data-back
        :style="place"
        @pointerenter="keepProfileCard"
        @pointerleave="leave"
        @click.stop
      >
        <ProfileCardBody :key="profileCard.who.code" ref="body" :who="profileCard.who" />
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { nextTick, onUnmounted, ref, watch } from 'vue'
import ProfileCardBody from './ProfileCardBody.vue'
import { closeProfileCard, forgetCardFacts, keepProfileCard, leaveProfileCard, profileCard } from '../composables/useProfileCard'
import { accountStep } from '../composables/useAccountModal'
import { useSocialStore } from '../stores/socialStore'
import { router } from '../utils/routes'

const GAP = 8
const EDGE = 12
/** The card's own padding, so its face lines up with the name it opened from. */
const INSET = 20

const social = useSocialStore()
const cardEl = ref<HTMLElement | null>(null)
const body = ref<InstanceType<typeof ProfileCardBody> | null>(null)
const place = ref<Record<string, string>>({})

/** The unfollow question belongs to the card's button and goes when it goes. */
const asking = () => !!body.value?.asking

function leave(): void {
  if (!asking()) leaveProfileCard()
}
watch(asking, (now, before) => { if (before && !now) leaveProfileCard() })

watch(profileCard, async (card) => {
  if (!card) {
    document.removeEventListener('pointerdown', onPress, true)
    document.removeEventListener('keydown', onKey, true)
    document.removeEventListener('scroll', closeProfileCard, true)
    return
  }
  document.addEventListener('pointerdown', onPress, true)
  document.addEventListener('keydown', onKey, true)
  document.addEventListener('scroll', closeProfileCard, true)
  const r = card.anchor.getBoundingClientRect()
  place.value = { left: '0px', top: '0px', visibility: 'hidden' }
  await nextTick()
  if (!cardEl.value) return
  const width = cardEl.value.offsetWidth
  const room = window.innerHeight - r.bottom - GAP - EDGE
  const left = Math.round(Math.min(Math.max(r.left - INSET, EDGE), window.innerWidth - width - EDGE))
  // Held by the edge nearest the name, so a card that grows never covers it.
  place.value = room >= cardEl.value.offsetHeight || room >= r.top
    ? { left: `${left}px`, top: `${Math.round(r.bottom + GAP)}px` }
    : { left: `${left}px`, bottom: `${Math.round(window.innerHeight - r.top + GAP)}px` }
})

function onPress(e: Event): void {
  if (!asking() && !cardEl.value?.contains(e.target as Node)) closeProfileCard()
}

function onKey(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || asking()) return
  e.stopPropagation()
  closeProfileCard()
}

watch(() => router.currentRoute.value.fullPath, closeProfileCard)
// A guest who presses Follow claims first, on a screen of its own.
watch(accountStep, (step) => { if (step) closeProfileCard() })
watch(() => social.following.length, forgetCardFacts)
onUnmounted(closeProfileCard)
</script>

<style scoped>
.pc {
  position: fixed;
  /* Over the account window, whose Following tab opens it too, and under the
     unfollow question. */
  z-index: calc(var(--z-account) + 1);
  width: 320px;
}

.pc-enter-active { transition: opacity var(--duration-snap) var(--ease-snap), transform var(--duration-snap) var(--ease-snap); }
.pc-leave-active { transition: opacity 120ms var(--ease-snap); }
.pc-enter-from { opacity: 0; transform: translateY(4px); }
.pc-leave-to { opacity: 0; }
@media (prefers-reduced-motion: reduce) {
  .pc-enter-active, .pc-leave-active { transition: none; }
}
</style>
