<template>
  <button
    type="button"
    class="hud-exit tcb"
    :class="{ on: open }"
    :aria-label="label"
    :title="label"
    aria-haspopup="dialog"
    :aria-expanded="open"
    @click="open = !open"
  >
    <MessageCircle :size="16" :stroke-width="2" aria-hidden="true" />
    <span v-if="!open && unread" class="tcb-mark tcb-mark--new" aria-hidden="true"></span>
    <span v-else-if="!open && draft.trim()" class="tcb-mark tcb-mark--draft" aria-hidden="true"></span>
  </button>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { MessageCircle } from 'lucide-vue-next'
import { useTableChat } from '../../composables/useTableChat'

const { open, unread, draft } = useTableChat()

const label = computed(() => {
  if (unread.value) return 'Table chat, new messages'
  if (draft.value.trim()) return 'Table chat, unsent message'
  return 'Table chat'
})
</script>

<style scoped>
.tcb {
  position: relative;
}

.tcb:hover,
.tcb.on {
  border-color: var(--color-neon-blue);
  color: var(--color-neon-blue);
}

.tcb-mark {
  position: absolute;
  top: -4px;
  right: -4px;
  width: 12px;
  height: 12px;
  border-radius: var(--radius-pill);
  border: 2px solid var(--bg-concrete);
}

.tcb-mark--new {
  background: var(--color-alert);
}

.tcb-mark--draft {
  background: var(--color-neon-blue);
}
</style>
