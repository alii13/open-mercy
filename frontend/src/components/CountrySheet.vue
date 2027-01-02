<template>
  <Teleport to="body">
    <div
      ref="overlayEl"
      class="cy-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cy-title"
      tabindex="-1"
      @click.self="close"
    >
      <div class="cy-sheet" :class="{ 'cy-sheet--list': !picked }">
        <span class="cy-grabber" aria-hidden="true"></span>
        <header class="cy-head">
          <h2 id="cy-title" class="cy-title">{{ picked ? 'Change country' : 'Your country' }}</h2>
          <button type="button" class="cy-close" aria-label="Close" @click="close">
            <X :size="20" :stroke-width="2" aria-hidden="true" />
          </button>
        </header>

        <template v-if="!picked">
          <p class="cy-copy">It shows next to your name. You can change it once.</p>
          <form class="cy-search" role="search" @submit.prevent="pickFirst">
            <Search :size="16" :stroke-width="2" aria-hidden="true" />
            <input
              ref="searchEl"
              v-model="query"
              type="text"
              placeholder="Search country"
              aria-label="Search country"
              autocomplete="off"
              autocorrect="off"
              spellcheck="false"
              enterkeyhint="search"
            />
          </form>
          <div ref="listEl" class="cy-list">
            <p v-if="mineShown" class="cy-row cy-row--mine">
              <span class="cy-flag" aria-hidden="true">{{ flagEmoji(current) }}</span>
              {{ countryName(current) }}
              <span class="cy-mine"><Check :size="14" :stroke-width="2" aria-hidden="true" />Yours now</span>
            </p>
            <button v-for="c in matches" :key="c.code" type="button" class="cy-row" @click="pick(c)">
              <span class="cy-flag" aria-hidden="true">{{ flagEmoji(c.code) }}</span>
              {{ c.name }}
            </button>
            <p v-if="!found.length" class="cy-none" role="status">No country matches that.</p>
          </div>
        </template>

        <template v-else>
          <div ref="pickedEl" class="cy-picked" tabindex="-1">
            <span class="cy-picked-flag" aria-hidden="true">{{ flagEmoji(picked.code) }}</span>
            <strong class="cy-picked-name">{{ picked.name }}</strong>
            <p v-if="!spent" class="cy-picked-note">Your one change. After this it stays {{ picked.name }}.</p>
          </div>
          <p v-if="error" class="cy-error" role="alert">{{ error }}</p>
          <template v-if="!spent">
            <button type="button" class="cy-save" :disabled="busy" @click="save">
              {{ busy ? 'SAVING…' : `CHANGE TO ${picked.name.toUpperCase()}` }}
            </button>
            <button type="button" class="cy-again" :disabled="busy" @click="pickAnother">Pick another</button>
          </template>
        </template>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { Check, Search, X } from 'lucide-vue-next'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { supabase } from '../lib/supabase'
import { useAuthStore } from '../stores/authStore'
import { flagEmoji } from '../utils/country'
import { countryName } from '../utils/countryName'
import { searchCountries, type Country } from '../utils/countries'
import { track } from '../utils/analytics'
import { useInertApp } from '../composables/useInertApp'

const props = defineProps<{ current: string }>()
const emit = defineEmits<{
  close: []
  saved: [country: string]
  /** The change was already used on another device; `country` is the one stored. */
  spent: [country: string]
}>()

// Before the unmount hook below, so the page is awake when focus returns.
useInertApp()

const authStore = useAuthStore()
const query = ref('')
const picked = ref<Country | null>(null)
const error = ref('')
const busy = ref(false)
const spent = ref(false)
const overlayEl = ref<HTMLElement | null>(null)
const searchEl = ref<HTMLInputElement | null>(null)
const listEl = ref<HTMLElement | null>(null)
const pickedEl = ref<HTMLElement | null>(null)

const found = computed(() => searchCountries(query.value))
const matches = computed(() => found.value.filter(c => c.code !== props.current))
const mineShown = computed(() => found.value.some(c => c.code === props.current))
watch(query, () => listEl.value?.scrollTo({ top: 0 }))

/** A phone keyboard would cover the list, so only a mouse user starts in the search field. */
function focusList() {
  if (window.matchMedia('(pointer: fine)').matches) searchEl.value?.focus()
  else overlayEl.value?.focus()
}

// Same contract as SocialsSheet: Escape works wherever focus is, and focus goes
// back to whatever opened the sheet.
const opener = document.activeElement as HTMLElement | null
function onKeydown(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  if (picked.value && !spent.value) pickAnother()
  else close()
}
onMounted(() => {
  document.addEventListener('keydown', onKeydown)
  focusList()
})
let gone = false
onBeforeUnmount(() => {
  gone = true
  document.removeEventListener('keydown', onKeydown)
  opener?.focus?.()
})

function close() {
  if (!busy.value) emit('close')
}

/** The save button lands where a row was, so the second tap of a double tap must not spend the change. */
const DOUBLE_TAP_MS = 500
let pickedAt = 0

function pick(country: Country) {
  picked.value = country
  pickedAt = performance.now()
  error.value = ''
  void nextTick(() => pickedEl.value?.focus())
}

function pickFirst() {
  const best = found.value[0]
  if (query.value.trim() && best && best.code !== props.current) pick(best)
}

function pickAnother() {
  if (busy.value) return
  picked.value = null
  void nextTick(focusList)
}

/** The account keeps this even when the sheet has closed, which is what hides the pencil. */
function keepOnAccount(country: string) {
  if (!authStore.profile) return
  authStore.profile.country = country
  authStore.profile.country_changed_at = new Date().toISOString()
}

async function save() {
  const to = picked.value?.code
  const uid = authStore.profile?.id
  if (!to || !uid || busy.value || performance.now() - pickedAt < DOUBLE_TAP_MS) return
  busy.value = true
  error.value = ''
  const { data, error: failed } = await supabase.rpc('change_country', { p_country: to })
  if (data === 'used') {
    const { data: row } = await supabase.from('profiles').select('country').eq('id', uid).maybeSingle()
    const stored = (row as { country: string | null } | null)?.country ?? props.current
    busy.value = false
    spent.value = true
    picked.value = { code: stored, name: countryName(stored) }
    error.value = `You already used your one change, so it stays ${countryName(stored)}.`
    keepOnAccount(stored)
    // The button just pressed is gone; keep the keyboard inside the sheet.
    void nextTick(() => pickedEl.value?.focus())
    if (!gone) emit('spent', stored)
    return
  }
  busy.value = false
  // 'same' means another device already made this change.
  if (failed || (data !== 'changed' && data !== 'same')) {
    error.value = "Couldn't save. Check your connection and try again."
    return
  }
  if (data === 'changed') track('profile_country_changed', { from: props.current, to })
  keepOnAccount(to)
  // The page may show another player by now, and this is not their country.
  if (!gone) emit('saved', to)
}
</script>

<style scoped>
.cy-overlay {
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

.cy-sheet {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-4);
  width: 100%;
  max-width: 400px;
  max-height: 100%;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: var(--spacing-6);
  background: var(--surface-metal-dark);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: var(--radius-lg);
  font-family: var(--font-body);
  color: var(--text-primary);
}

/* A fixed height, so the sheet does not shrink and jump as the search narrows. */
.cy-sheet--list {
  height: 640px;
  overflow: hidden;
  padding-bottom: 0;
}

.cy-grabber {
  display: none;
  flex: none;
  align-self: center;
  width: 40px;
  height: 4px;
  border-radius: 2px;
  background: rgba(255, 255, 255, 0.18);
}

/* Phones get a bottom sheet, like the socials sheet. */
@media (max-width: 480px) {
  .cy-overlay {
    align-items: flex-end;
    padding: 0;
  }
  .cy-sheet {
    max-width: none;
    padding-top: var(--spacing-3);
    padding-bottom: calc(var(--spacing-8) + env(safe-area-inset-bottom));
    border-radius: 20px 20px 0 0;
    border-bottom: none;
  }
  .cy-sheet--list {
    height: 76dvh;
    padding-bottom: 0;
  }
  .cy-grabber {
    display: block;
  }
}

.cy-head {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
}

.cy-title {
  margin: 0;
  font-family: var(--font-display);
  font-size: var(--text-xl);
  font-weight: 400;
}

.cy-close {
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
.cy-close:hover,
.cy-close:focus-visible {
  color: var(--text-primary);
  background: rgba(255, 255, 255, 0.12);
}

.cy-copy {
  margin: calc(-1 * var(--spacing-2)) 0 0;
  font-size: var(--text-sm);
  color: var(--text-secondary);
}

.cy-search {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--spacing-2);
  height: 52px;
  padding: 0 var(--spacing-4);
  border: 1px solid #2a2d31;
  border-radius: var(--radius-md);
  background: var(--bg-concrete);
  color: var(--text-muted);
  transition: border-color var(--duration-snap) var(--ease-snap);
}
.cy-search:focus-within {
  border-color: var(--focus-ring-color);
}
.cy-search input {
  flex: 1;
  min-width: 0;
  height: 100%;
  border: none;
  outline: none;
  background: none;
  font-family: var(--font-body);
  font-size: var(--text-base);
  color: var(--text-primary);
}
.cy-search input::placeholder {
  color: var(--text-muted);
}

/* Runs to the sheet's edges, so a hovered row and the scrollbar are not cut short. */
.cy-list {
  flex: 1;
  min-height: 0;
  margin: calc(-1 * var(--spacing-2)) calc(-1 * var(--spacing-6)) 0;
  padding-bottom: calc(var(--spacing-4) + env(safe-area-inset-bottom));
  overflow-y: auto;
  overscroll-behavior: contain;
}

.cy-row {
  display: flex;
  align-items: center;
  gap: var(--spacing-3);
  width: 100%;
  min-height: 52px;
  margin: 0;
  padding: var(--spacing-2) var(--spacing-6);
  border: none;
  background: none;
  font-family: var(--font-body);
  font-size: var(--text-base);
  text-align: left;
  color: var(--text-primary);
  cursor: pointer;
}
.cy-row:focus-visible {
  outline-offset: -2px;
}
@media (hover: hover) {
  button.cy-row:hover {
    background: rgba(255, 255, 255, 0.06);
  }
}

.cy-row--mine {
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  font-weight: 600;
  cursor: default;
}

.cy-mine {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: var(--spacing-1);
  margin-left: auto;
  font-size: var(--text-sm);
  font-weight: 400;
  color: var(--text-secondary);
}

.cy-flag {
  flex: none;
  font-size: var(--text-xl);
  line-height: 1;
}

.cy-none {
  margin: 0;
  padding: var(--spacing-4) var(--spacing-6);
  font-size: var(--text-sm);
  color: var(--text-secondary);
}

.cy-picked {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-2);
  padding: var(--spacing-6) 0 var(--spacing-4);
  outline: none;
  text-align: center;
}

.cy-picked-flag {
  font-size: var(--text-hero);
  line-height: 1;
}

.cy-picked-name {
  font-size: var(--text-2xl);
  font-weight: 700;
}

.cy-picked-note {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--text-secondary);
  text-wrap: balance;
}

.cy-error {
  margin: 0;
  font-size: var(--text-sm);
  text-align: center;
  color: color-mix(in srgb, var(--color-alert) 70%, white);
}

.cy-save {
  flex: none;
  min-height: 52px;
  padding: var(--spacing-2) var(--spacing-4);
  border: none;
  border-radius: var(--radius-sm);
  background: var(--text-primary);
  color: var(--bg-concrete);
  font-family: var(--font-display);
  font-size: var(--text-base);
  letter-spacing: 0.06em;
  cursor: pointer;
  transition: background var(--duration-snap) var(--ease-snap), opacity var(--duration-snap) var(--ease-snap);
}
.cy-save:hover:not(:disabled),
.cy-save:focus-visible {
  background: #fff;
}
.cy-save:disabled {
  opacity: 0.6;
  cursor: wait;
}

.cy-again {
  flex: none;
  min-height: 44px;
  margin-top: calc(-1 * var(--spacing-2));
  border: none;
  background: none;
  font-family: var(--font-body);
  font-size: var(--text-base);
  color: var(--text-secondary);
  cursor: pointer;
}
.cy-again:hover:not(:disabled),
.cy-again:focus-visible {
  color: var(--text-primary);
}
</style>
