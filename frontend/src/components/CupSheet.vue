<template>
  <Teleport to="body">
    <div
      ref="overlayEl"
      class="cs-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cs-title"
      tabindex="-1"
      @click.self="$emit('close')"
    >
      <div class="cs-sheet">
        <span class="cs-grabber" aria-hidden="true"></span>
        <header class="cs-head">
          <h2 id="cs-title" class="cs-title">Play your games. The top 50 play for a medal.</h2>
          <button type="button" class="cs-close" aria-label="Close" @click="$emit('close')">
            <X :size="20" :stroke-width="2" aria-hidden="true" />
          </button>
        </header>

        <div class="cs-body">
          <ol class="cs-steps">
            <li>
              <span class="cs-num">1</span>
              <span class="cs-step">
                <strong>Play any game, Monday to Friday</strong>
                Bot games, public tables, games with friends. Every game you finish counts until {{ closes }}.
              </span>
            </li>
            <li>
              <span class="cs-num">2</span>
              <span class="cs-step">
                <strong>Get above the bar</strong>
                It starts at {{ startBar }}. Once 50 players pass it, it rises every hour to the 50th-best score.
              </span>
            </li>
            <li>
              <span class="cs-num">3</span>
              <span class="cs-step">
                <strong>The top 50 play the knockout</strong>
                Saturday and Sunday evening, tables of 5, 3 games each. You need an account to take your seat.
              </span>
            </li>
            <li>
              <span class="cs-num">4</span>
              <span class="cs-step">
                <strong>The top 3 win a medal and 2x</strong>
                A Mercy Cup medal for your profile, plus 24, 12 or 6 hours of 2x points.
              </span>
            </li>
          </ol>

          <section class="cs-rules" aria-labelledby="cs-rules-title">
            <h3 id="cs-rules-title" class="cs-rules-title">THE RULES</h3>
            <p>Mercy Cup #{{ cup.id }} runs from {{ starts }} to {{ closes }}, your time.</p>
            <p>
              Cup points: a win is 100, a loss 12, each draw card you play 2, each stack you survive 3,
              each Mercy call 4, and 25 for each day you play. Games everyone else left early score nothing for the result.
              2x days and prize boosts don't count in the cup.
            </p>
            <p>Ties go to more points, then fewer games, then whoever got there first.</p>
            <p>
              The top 50 at the close are invited. Players 51 to 60 with an account are reserves and take any seat a
              qualifier leaves empty. Guests in the top 50 keep their seat if they register before check-in closes.
            </p>
            <p>The prizes are the medals and the 2x hours. There is no cash prize.</p>
            <p>We remove accounts that cheat or farm points, and the next player moves up.</p>
            <p>Open Mercy runs the Mercy Cup. Apple is not a sponsor and is not involved in any way.</p>
          </section>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { X } from 'lucide-vue-next'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useInertApp } from '../composables/useInertApp'
import type { CupRow } from '../utils/cup'

const props = defineProps<{ cup: CupRow }>()
const emit = defineEmits<{ close: [] }>()

useInertApp()

const fmt = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })
const starts = computed(() => fmt.format(new Date(props.cup.starts_at)))
const closes = computed(() => fmt.format(new Date(props.cup.closes_at)))
const startBar = computed(() => props.cup.start_bar.toLocaleString('en-US'))

// Same contract as the other sheets: Escape closes, focus goes back.
const overlayEl = ref<HTMLElement | null>(null)
const opener = document.activeElement as HTMLElement | null
function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
}
onMounted(() => {
  document.addEventListener('keydown', onKeydown)
  overlayEl.value?.focus()
})
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
  opener?.focus?.()
})
</script>

<style scoped>
.cs-overlay {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--spacing-4);
  background: rgba(0, 0, 0, 0.82);
  outline: none;
}

.cs-sheet {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 440px;
  max-height: min(720px, calc(100dvh - var(--spacing-8)));
  padding: var(--spacing-6);
  background:
    radial-gradient(90% 40% at 50% 0%, color-mix(in srgb, var(--color-cup) 10%, transparent), transparent 70%),
    var(--surface-metal-dark);
  border: 1px solid color-mix(in srgb, var(--color-cup) 30%, transparent);
  border-radius: var(--radius-lg);
  font-family: var(--font-body);
  color: var(--text-primary);
}

.cs-grabber {
  display: none;
  align-self: center;
  width: 40px;
  height: 4px;
  margin-bottom: var(--spacing-3);
  border-radius: 2px;
  background: rgba(255, 255, 255, 0.18);
}

/* Phones get a bottom sheet, like the dare, photo and socials sheets. */
@media (max-width: 480px) {
  .cs-overlay {
    align-items: flex-end;
    padding: 0;
  }
  .cs-sheet {
    max-width: none;
    max-height: 88dvh;
    padding-top: var(--spacing-3);
    padding-bottom: calc(var(--spacing-6) + env(safe-area-inset-bottom));
    border-radius: 20px 20px 0 0;
    border-bottom: none;
  }
  .cs-grabber {
    display: block;
  }
}

.cs-head {
  display: flex;
  align-items: flex-start;
  gap: var(--spacing-3);
}

.cs-title {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: var(--text-xl);
  font-weight: 600;
  line-height: 1.3;
}

.cs-close {
  flex: none;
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
.cs-close:hover,
.cs-close:focus-visible {
  color: var(--text-primary);
  background: rgba(255, 255, 255, 0.12);
}

.cs-body {
  margin-top: var(--spacing-4);
  overflow-y: auto;
  overscroll-behavior: contain;
}

.cs-steps {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-4);
  margin: 0;
  padding: 0;
  list-style: none;
}

.cs-steps li {
  display: flex;
  gap: var(--spacing-3);
}

.cs-num {
  flex: none;
  width: 24px;
  font-family: var(--font-display);
  font-size: var(--text-xl);
  line-height: 1.2;
  color: var(--color-cup);
}

.cs-step {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-1);
  font-size: var(--text-sm);
  line-height: 1.45;
  color: var(--text-secondary);
}

.cs-step strong {
  font-size: var(--text-base);
  font-weight: 600;
  color: var(--text-primary);
}

.cs-rules {
  margin-top: var(--spacing-6);
  padding-top: var(--spacing-4);
  border-top: 1px solid var(--bg-concrete-light);
}

.cs-rules-title {
  margin: 0 0 var(--spacing-2);
  font-size: var(--text-xs);
  font-weight: 600;
  letter-spacing: 0.12em;
  color: var(--text-muted);
}

.cs-rules p {
  margin: 0 0 var(--spacing-2);
  font-size: var(--text-sm);
  line-height: 1.45;
  color: var(--text-secondary);
}
</style>
