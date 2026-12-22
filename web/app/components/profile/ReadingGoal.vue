<script setup lang="ts">
import { dailyGoalOf, DAILY_GOAL_MAX } from '~/data/homeReadingStats'
import { useHomeReadingStatsStore } from '~/stores/homeReadingStats'
import { numberFormat } from '~/utils/intl'
import { useRowHighlight } from '~/composables/useRowHighlight'

const { t, locale } = useI18n()
const store = useHomeReadingStatsStore()
// Landing highlight from the Home feature intro's action (`?highlight=profile.readingGoal`).
const { active: highlighted } = useRowHighlight('profile.readingGoal')
const online = useOnline()
const open = ref(false)
const edited = ref<string | null>(null)
const draft = computed({
  get: () => edited.value ?? (store.goal == null ? '' : String(store.goal)),
  set: (value: string) => { edited.value = value },
})
const saveFailed = ref(false)
const retry = ref(0)
const inputId = useId()
const parsed = computed(() => dailyGoalOf(draft.value))
const validChange = computed(() => parsed.value !== null && store.goal !== undefined && parsed.value !== store.goal)
const canSave = computed(() => online.value && !store.loadingGoal && !store.goalLoadFailed && !store.savingGoal)

watch(() => store.member, () => { open.value = false })

// Read once for the row, and retry after a load failure or a lost connection.
watch([() => store.member, online, retry], (_, __, onCleanup) => {
  const request = new AbortController()
  onCleanup(() => request.abort())
  void store.loadGoal(request.signal)
}, { immediate: true })

function edit() {
  edited.value = null
  saveFailed.value = false
  open.value = true
}

async function save(pages: number | null) {
  if (!canSave.value) return
  saveFailed.value = false
  const member = store.member
  const saved = await store.saveGoal(pages)
  if (member !== store.member) return
  if (saved) open.value = false
  else saveFailed.value = true
}

function submit() {
  if (validChange.value) void save(parsed.value)
}
</script>

<template>
  <UiRow
    as="button"
    icon="book"
    :label="t('readingGoal.title')"
    chevron
    :class="highlighted && 'goal-highlight'"
    :data-highlighted="highlighted ? 'true' : undefined"
    data-testid="profile.readingGoal"
    @click="edit"
  >
    <span v-if="store.goal" class="min-w-0 text-caption whitespace-normal text-ink-muted" data-testid="readingGoal.value">
      {{ t('readingGoal.value', { number: numberFormat(locale).format(store.goal) }, store.goal) }}
    </span>
    <span v-else-if="store.goal === null" class="text-ink-faint">{{ t('readingGoal.off') }}</span>
  </UiRow>
  <UiSheet
    v-model:open="open"
    :title="t('readingGoal.title')"
    testid="readingGoal"
    :action="online ? t('account.save') : t('common.offline')"
    :action-disabled="!canSave || !validChange"
    @action="submit"
  >
    <form class="flex flex-col gap-md pt-xs pb-lg" novalidate @submit.prevent="submit">
      <p class="text-subhead text-ink-muted">{{ t('readingGoal.hint') }}</p>
      <p v-if="store.loadingGoal" class="text-footnote text-ink-muted" role="status">{{ t('readingGoal.loading') }}</p>
      <template v-else-if="store.goal === undefined || store.goalLoadFailed">
        <p v-if="!online" class="text-footnote text-ink-muted" role="status">{{ t('common.offline') }}</p>
        <template v-else-if="store.goalLoadFailed">
          <p class="text-footnote text-error" role="alert">{{ t('readingGoal.loadError') }}</p>
          <UiButton tone="secondary" size="md" class="self-start" data-testid="readingGoal.retry" @click="retry++">
            {{ t('home.retry') }}
          </UiButton>
        </template>
      </template>
      <template v-else>
        <UiField
          :id="inputId"
          v-model="draft"
          :label="t('readingGoal.label')"
          :error="draft.trim() && parsed === null ? t('readingGoal.invalid', { max: numberFormat(locale).format(DAILY_GOAL_MAX) }) : null"
          inputmode="numeric"
          autocomplete="off"
          enterkeyhint="done"
          :disabled="store.savingGoal"
          data-testid="readingGoal.input"
        />
        <p v-if="saveFailed" class="text-footnote text-error" role="alert">{{ t('readingGoal.saveError') }}</p>
        <UiButton
          v-if="store.goal !== null"
          tone="secondary"
          size="md"
          class="self-start"
          :disabled="!canSave"
          :offline="!online"
          data-testid="readingGoal.clear"
          @click="save(null)"
        >
          {{ t('readingGoal.clear') }}
        </UiButton>
      </template>
    </form>
  </UiSheet>
</template>

<style scoped>
/* A short pulse on the Daily reading goal row when the Home intro's action lands on Settings: the lamp's wash and
   ring, on for 2.5 s and gone (Reduce Motion: the same wash and ring, held still, then gone). */
.goal-highlight {
  animation: goal-highlight calc(10 * var(--duration-standard)) var(--ease-standard) both;
}
@keyframes goal-highlight {
  0% {
    background-color: transparent;
    box-shadow: inset 0 0 0 0 transparent;
  }
  8%,
  70% {
    background-color: var(--color-accent-soft);
    box-shadow: inset 0 0 0 var(--stroke-focus) var(--color-accent-ink);
  }
  100% {
    background-color: transparent;
    box-shadow: inset 0 0 0 0 transparent;
  }
}
@media (prefers-reduced-motion: reduce) {
  .goal-highlight {
    animation: none;
    background-color: var(--color-accent-soft);
    box-shadow: inset 0 0 0 var(--stroke-focus) var(--color-accent-ink);
  }
}
</style>
