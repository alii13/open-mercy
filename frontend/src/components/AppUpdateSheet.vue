<template>
  <Teleport to="body">
    <div
      ref="overlayEl"
      class="us-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="us-title"
      tabindex="-1"
      @click.self="close"
    >
      <div class="us-sheet">
        <span class="us-grabber" aria-hidden="true"></span>
        <header class="us-head">
          <h2 id="us-title" class="us-title">{{ kind === 'required' ? 'UPDATE TO KEEP PLAYING' : 'UPDATE READY' }}</h2>
          <button v-if="kind === 'available'" type="button" class="us-close" aria-label="Close" @click="close">
            <X :size="20" :stroke-width="2" aria-hidden="true" />
          </button>
        </header>
        <p class="us-copy">
          {{ kind === 'required'
            ? `This version can no longer join games. Version ${version} is on the App Store.`
            : `Version ${version} is on the App Store. Update to get the newest changes.` }}
        </p>
        <Button variant="primary" size="lg" block @click="$emit('update')">UPDATE</Button>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { X } from 'lucide-vue-next'
import { onBeforeUnmount, onMounted, ref } from 'vue'
import Button from './ui/Button.vue'
import { useInertApp } from '../composables/useInertApp'

const props = defineProps<{
  /** `required` cannot be closed: the app is too old to join games. */
  kind: 'available' | 'required'
  version: string
}>()
const emit = defineEmits<{ close: []; update: [] }>()

useInertApp()

function close() {
  if (props.kind === 'available') emit('close')
}

// Same contract as the dare and photo sheets: Escape closes, focus goes back.
const overlayEl = ref<HTMLElement | null>(null)
const opener = document.activeElement as HTMLElement | null
function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') close()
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
.us-overlay {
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

.us-sheet {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 400px;
  padding: var(--spacing-6);
  background: var(--surface-metal-dark);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: var(--radius-lg);
  font-family: var(--font-body);
  color: var(--text-primary);
}

.us-grabber {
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
  .us-overlay {
    align-items: flex-end;
    padding: 0;
  }
  .us-sheet {
    max-width: none;
    padding-top: var(--spacing-3);
    padding-bottom: calc(var(--spacing-8) + env(safe-area-inset-bottom));
    border-radius: 20px 20px 0 0;
    border-bottom: none;
  }
  .us-grabber {
    display: block;
  }
}

.us-head {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  min-height: 44px;
}

.us-title {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-family: var(--font-display);
  font-size: var(--text-xl);
  font-weight: 400;
  letter-spacing: 0.06em;
}

.us-close {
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
.us-close:hover,
.us-close:focus-visible {
  color: var(--text-primary);
  background: rgba(255, 255, 255, 0.12);
}

.us-copy {
  margin: var(--spacing-3) 0 var(--spacing-6);
  font-size: var(--text-base);
  line-height: 1.5;
  color: var(--text-secondary);
}
</style>
