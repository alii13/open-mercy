<template>
  <!-- Folded to one line once you've picked or voting has closed, so the table stays in view. -->
  <button v-if="!expanded" type="button" class="cv cv--folded" :aria-label="`Crowd vote for table ${table}. Show the vote`" @click="unfolded = true">
    <span class="cv-summary">
      Crowd backs <strong>{{ rows[0]?.name ?? 'nobody yet' }}</strong><template v-if="rows[0]"> · {{ rows[0].pct }}%</template>
      <template v-if="pickName"> · you backed {{ pickName }}</template>
    </span>
    <ChevronUp :size="16" :stroke-width="2" aria-hidden="true" />
  </button>

  <section v-else ref="sheetEl" class="cv" aria-labelledby="cv-title">
    <button type="button" class="cv-grabber-btn" aria-label="Fold the vote" @click="fold"><span class="cv-grabber" aria-hidden="true"></span></button>
    <header class="cv-head">
      <h2 id="cv-title" class="cv-title">Who wins table {{ table }}?</h2>
      <span class="cv-count">{{ total.toLocaleString('en-US') }} {{ total === 1 ? 'vote' : 'votes' }} · {{ open ? 'open' : 'closed' }}</span>
    </header>

    <ol class="cv-rows">
      <li v-for="row in rows" :key="row.userId">
        <button
          type="button"
          class="cv-row"
          :class="{ mine: row.userId === pick }"
          :disabled="!open"
          :aria-pressed="row.userId === pick"
          @click="$emit('vote', row.userId)"
        >
          <span class="cv-line">
            <span class="cv-name">{{ row.name }}</span>
            <span v-if="row.userId === pick" class="cv-pick">YOUR PICK</span>
            <span class="cv-pct">{{ row.pct }}%</span>
          </span>
          <span class="cv-track"><span class="cv-fill" :style="{ width: `${row.pct}%` }"></span></span>
        </button>
      </li>
    </ol>

    <p class="cv-note">{{ open ? 'Tap a player to back them. Voting closes after everyone’s first turn of game 1.' : 'Voting is closed for this table.' }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { ChevronUp } from 'lucide-vue-next'

const props = defineProps<{
  table: number
  votes: Record<string, number>
  names: Record<string, string>
  open: boolean
  pick: string | null
}>()
defineEmits<{ vote: [userId: string] }>()

const unfolded = ref(false)
/** The player folded it: voting being open no longer holds it up. */
const folded = ref(false)
const expanded = computed(() => unfolded.value || (props.open && !props.pick && !folded.value))
const sheetEl = ref<HTMLElement | null>(null)

function fold() {
  unfolded.value = false
  folded.value = true
}

// A tap anywhere off the sheet folds it, so the table is back in view.
function onPointerDown(e: PointerEvent) {
  if (sheetEl.value && !sheetEl.value.contains(e.target as Node)) fold()
}
watch(expanded, (on) => {
  if (on) document.addEventListener('pointerdown', onPointerDown, true)
  else document.removeEventListener('pointerdown', onPointerDown, true)
}, { immediate: true })
onUnmounted(() => document.removeEventListener('pointerdown', onPointerDown, true))
const pickName = computed(() => (props.pick ? props.names[props.pick] ?? null : null))

const total = computed(() => Object.values(props.votes).reduce((a, b) => a + b, 0))
const rows = computed(() => Object.entries(props.votes)
  .map(([userId, n]) => ({ userId, name: props.names[userId] ?? 'Player', pct: total.value ? Math.round((n / total.value) * 100) : 0, n }))
  .sort((a, b) => b.n - a.n))
</script>

<style scoped>
.cv {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  /* Under the result screen and the menus, over the empty seat where a hand would be. */
  z-index: 2100;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-2);
  max-width: 480px;
  margin: 0 auto;
  padding: var(--spacing-2) var(--spacing-4) calc(var(--spacing-4) + env(safe-area-inset-bottom));
  background: var(--surface-metal-dark);
  border: 1px solid color-mix(in srgb, var(--color-cup) 25%, transparent);
  border-bottom: none;
  border-radius: 20px 20px 0 0;
  font-family: var(--font-body);
  color: var(--text-primary);
}

.cv--folded {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: var(--spacing-3);
  width: 100%;
  min-height: 52px;
  padding-top: var(--spacing-3);
  text-align: left;
  color: var(--text-secondary);
  cursor: pointer;
}

.cv-summary {
  min-width: 0;
  font-size: var(--text-sm);
}

.cv-summary strong {
  font-weight: 600;
  color: var(--text-primary);
}

.cv-grabber-btn {
  align-self: center;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 64px;
  height: 44px;
  padding: 0;
  border: none;
  background: none;
  cursor: pointer;
}

.cv-grabber {
  align-self: center;
  width: 36px;
  height: 4px;
  border-radius: 2px;
  background: rgba(255, 255, 255, 0.18);
}

.cv-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--spacing-3);
}

.cv-title {
  margin: 0;
  font-size: var(--text-base);
  font-weight: 600;
}

.cv-count {
  font-size: var(--text-xs);
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.cv-rows {
  margin: 0;
  padding: 0;
  list-style: none;
}

.cv-row {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-1);
  width: 100%;
  min-height: 44px;
  padding: var(--spacing-1) 0;
  border: none;
  background: none;
  font-family: var(--font-body);
  text-align: left;
  color: var(--text-secondary);
  cursor: pointer;
}

.cv-row:disabled {
  cursor: default;
}

.cv-row.mine {
  color: var(--text-primary);
}

.cv-line {
  display: flex;
  align-items: baseline;
  gap: var(--spacing-2);
  font-size: var(--text-sm);
}

.cv-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cv-pick {
  font-size: var(--text-xs);
  font-weight: 600;
  letter-spacing: 0.12em;
  color: var(--color-cup);
}

.cv-pct {
  margin-left: auto;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.cv-row.mine .cv-pct {
  color: var(--color-cup);
}

.cv-track {
  display: block;
  height: 4px;
  border-radius: var(--radius-pill);
  background: var(--bg-concrete-light);
  overflow: hidden;
}

.cv-fill {
  display: block;
  height: 100%;
  border-radius: var(--radius-pill);
  background: var(--text-muted);
  transition: width var(--duration-soft) var(--ease-snap);
}

.cv-row.mine .cv-fill {
  background: linear-gradient(90deg, var(--color-cup-dim), var(--color-cup));
}

.cv-row:focus-visible {
  outline: 2px solid var(--color-cup);
  outline-offset: 2px;
}

.cv-note {
  margin: 0;
  font-size: var(--text-xs);
  line-height: 1.4;
  color: var(--text-muted);
}

@media (prefers-reduced-motion: reduce) {
  .cv-fill {
    transition: none;
  }
}
</style>
