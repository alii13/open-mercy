<template>
  <div class="ci" :class="{ 'ci--mine': mine }">
    <div class="ci-art" aria-hidden="true">
      <span class="ci-tag"><span class="ci-tag-dot" />ROOM INVITE</span>
      <img :src="skipRed" alt="" class="ci-card ci-card--a" />
      <img :src="swapBlue" alt="" class="ci-card ci-card--b" />
      <img :src="tenDraw" alt="" class="ci-card ci-card--c" />
    </div>
    <div class="ci-body">
      <div class="ci-text">
        <span class="ci-title">{{ mine ? `You opened a room for ${name}` : `${name} opened a room for you` }}</span>
        <span class="ci-sub">Room {{ code }}</span>
      </div>
      <template v-if="!mine">
        <Button v-if="open" variant="primary" size="md" block @click="$emit('join')">JOIN</Button>
        <span class="ci-foot">{{ open ? `Open for ${minutesLeft} more ${minutesLeft === 1 ? 'minute' : 'minutes'}` : 'This room has closed' }}</span>
      </template>
      <span v-else class="ci-foot">{{ open ? `Waiting for ${name} to join` : 'This room has closed' }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import Button from '../ui/Button.vue'
import { inviteOpen } from '../../utils/chat'
import skipRed from '../../assets/cards-webp/skip-red.webp'
import swapBlue from '../../assets/cards-webp/seven-swap-blue.webp'
import tenDraw from '../../assets/cards-webp/wild-ten-draw.webp'

const props = defineProps<{ name: string; code: string; createdAt: string; mine: boolean; now: number }>()
defineEmits<{ join: [] }>()

const open = computed(() => inviteOpen(props.createdAt, props.now))
const minutesLeft = computed(() => Math.max(1, Math.ceil((10 * 60_000 - (props.now - Date.parse(props.createdAt))) / 60_000)))
</script>

<style scoped>
.ci {
  align-self: flex-start;
  width: min(82%, 18rem);
  display: flex;
  flex-direction: column;
  border-radius: 18px 18px 18px 6px;
  background: var(--surface-metal);
  border: 1px solid color-mix(in srgb, var(--color-alert) 45%, transparent);
  overflow: hidden;
}

.ci--mine {
  align-self: flex-end;
  border-radius: 18px 18px 6px 18px;
}

.ci-art {
  position: relative;
  height: 96px;
  background: radial-gradient(ellipse at 70% 130%, #4a2418 0%, #1c1210 55%, var(--surface-metal-dark) 100%);
  overflow: hidden;
}

.ci-tag {
  position: absolute;
  top: var(--spacing-3);
  left: var(--spacing-3);
  height: 22px;
  padding: 0 var(--spacing-2);
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border-radius: var(--radius-pill);
  background: rgba(10, 10, 11, 0.8);
  font-size: var(--text-xs);
  letter-spacing: 0.12em;
  color: color-mix(in srgb, var(--color-alert) 35%, white);
}

.ci-tag-dot {
  width: 6px;
  height: 6px;
  border-radius: var(--radius-pill);
  background: var(--color-alert);
}

.ci-card {
  position: absolute;
  width: 50px;
  height: 80px;
  border-radius: var(--radius-sm);
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.6);
  object-fit: cover;
}

.ci-card--a { right: 92px; top: 22px; transform: rotate(-14deg); }
.ci-card--b { right: 54px; top: 12px; }
.ci-card--c { right: 16px; top: 22px; transform: rotate(14deg); }

.ci-body {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-3);
  padding: var(--spacing-3);
}

.ci-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ci-title {
  font-size: var(--text-base);
  font-weight: 700;
  color: var(--text-primary);
}

.ci-sub,
.ci-foot {
  font-size: var(--text-sm);
  color: var(--text-secondary);
}

.ci-foot {
  font-size: var(--text-xs);
  color: var(--text-muted);
}
</style>
