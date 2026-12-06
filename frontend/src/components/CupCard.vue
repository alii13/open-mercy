<template>
  <button
    v-if="cup && card"
    type="button"
    class="cup-card"
    :aria-label="`Mercy Cup #${cup.id}. ${card.hero} ${card.heroLabel}. Open the cup standings`"
    @click="open"
  >
    <span class="cup-head">
      <img v-if="medal" :src="medal" alt="" class="cup-medal" width="48" height="48" />
      <Trophy v-else :size="20" :stroke-width="2" class="cup-medal-icon" aria-hidden="true" />
      <span class="cup-titles">
        <span class="cup-title">Mercy Cup #{{ cup.id }}</span>
        <span class="cup-sub">{{ card.closed ? 'Qualifier closed' : `Qualifier closes ${cupTime(cup.closes_at)}` }}</span>
      </span>
    </span>

    <span class="cup-hero">
      <span class="cup-hero-value">{{ card.hero }}</span>
      <span class="cup-hero-label">{{ card.heroLabel }}</span>
    </span>

    <span v-if="card.progress" class="cup-progress">
      <span class="cup-track"><span class="cup-fill" :style="{ width: fill }"></span></span>
      <span class="cup-progress-row">
        <span>You · {{ card.progress.mine.toLocaleString('en-US') }}</span>
        <span>{{ card.progress.label }}</span>
      </span>
    </span>

    <span class="cup-foot">
      <span class="cup-footnote">{{ card.footnote }}</span>
      <span class="cup-link">Standings <ChevronRight :size="14" :stroke-width="2" aria-hidden="true" /></span>
    </span>
  </button>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { ChevronRight, Trophy } from 'lucide-vue-next'
import { loadCup, useCup } from '../composables/useCup'
import { cupCard, cupMedal, cupTime } from '../utils/cup'
import { useAuthStore } from '../stores/authStore'
import { navigate } from '../utils/routes'
import { track } from '../utils/analytics'

const { cup } = useCup()
const authStore = useAuthStore()

const now = ref(Date.now())
let ticker: number | undefined

const card = computed(() => (cup.value ? cupCard(cup.value, now.value) : null))
const medal = computed(() => (cup.value ? cupMedal(cup.value.id) : null))
const fill = computed(() => {
    const p = card.value?.progress
    return p ? `${Math.min(100, Math.round((p.mine / p.target) * 100))}%` : '0%'
})

function open() {
    const c = cup.value
    if (!c || !card.value) return
    const state = card.value.closed
        ? 'closed'
        : !c.bar_live ? 'open' : (c.my_points ?? 0) >= c.bar ? 'in' : 'chasing'
    track('cup_card_opened', { cup: c.id, state })
    void navigate({ name: 'leaderboard', tab: 'cup' })
}

onMounted(() => {
    void loadCup(authStore.user?.id ?? null)
    // The bar countdown is shown to the second.
    ticker = window.setInterval(() => { now.value = Date.now() }, 1000)
})
onUnmounted(() => { if (ticker) clearInterval(ticker) })
</script>

<style scoped>
.cup-card {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-3);
  width: 100%;
  padding: var(--spacing-4);
  text-align: left;
  font-family: var(--font-body);
  color: var(--text-primary);
  background:
    radial-gradient(120% 90% at 0% 0%, color-mix(in srgb, var(--color-cup) 12%, transparent), transparent 60%),
    var(--surface-metal-dark);
  border: 1px solid color-mix(in srgb, var(--color-cup) 28%, transparent);
  border-radius: var(--radius-lg);
  cursor: pointer;
  transition: border-color var(--duration-snap) var(--ease-snap), transform var(--duration-snap) var(--ease-snap);
}

@media (hover: hover) {
  .cup-card:hover {
    border-color: color-mix(in srgb, var(--color-cup) 50%, transparent);
  }
}

.cup-card:focus-visible {
  outline: 2px solid var(--color-cup);
  outline-offset: 2px;
}

@media (prefers-reduced-motion: no-preference) {
  .cup-card:active {
    transform: scale(0.98);
  }
}

.cup-head {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
}

.cup-medal {
  flex: none;
  width: 48px;
  height: 48px;
}

.cup-medal-icon {
  flex: none;
  color: var(--color-cup);
}

.cup-titles {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-1);
  min-width: 0;
}

.cup-title {
  font-size: var(--text-lg);
  font-weight: 600;
}

.cup-sub {
  font-size: var(--text-sm);
  color: var(--text-secondary);
}

.cup-hero {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--spacing-2) var(--spacing-3);
}

.cup-hero-value {
  font-size: var(--text-3xl);
  font-weight: 700;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  color: var(--color-cup);
}

.cup-hero-label {
  font-size: var(--text-base);
  color: var(--text-primary);
}

.cup-progress {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
}

.cup-track {
  display: block;
  height: 6px;
  border-radius: var(--radius-pill);
  background: var(--bg-concrete-light);
  overflow: hidden;
}

.cup-fill {
  display: block;
  height: 100%;
  border-radius: var(--radius-pill);
  background: linear-gradient(90deg, var(--color-cup-dim), var(--color-cup));
}

.cup-progress-row {
  display: flex;
  justify-content: space-between;
  gap: var(--spacing-3);
  font-size: var(--text-sm);
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary);
}

.cup-foot {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: var(--spacing-3);
  padding-top: var(--spacing-3);
  border-top: 1px solid var(--bg-concrete-light);
}

.cup-footnote {
  font-size: var(--text-sm);
  line-height: 1.4;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.cup-link {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-1);
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-cup);
}
</style>
