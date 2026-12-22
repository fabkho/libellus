<script setup lang="ts">
import {
  dailyGoalOf,
  DAILY_GOAL_MAX,
  NO_GOALS,
  sameGoals,
  weeklyGoalOf,
  WEEKLY_GOAL_MAX,
  yearlyBooksGoalOf,
  YEARLY_BOOKS_MAX,
  type ReadingGoals,
} from '~/data/homeReadingStats'
import { useHomeReadingStatsStore } from '~/stores/homeReadingStats'
import { numberFormat } from '~/utils/intl'
import { useRowHighlight } from '~/composables/useRowHighlight'

const { t, locale } = useI18n()
const store = useHomeReadingStatsStore()
// Landing highlight from the Home feature intro's action (`?highlight=profile.readingGoal`).
const { active: highlighted } = useRowHighlight('profile.readingGoal')
const online = useOnline()
const open = ref(false)
const edited = ref<{ daily: string; weekly: string; yearly: string } | null>(null)
const initial = computed(() => ({
  daily: store.goal?.dailyPages == null ? '' : String(store.goal.dailyPages),
  weekly: store.goal?.weeklyPages == null ? '' : String(store.goal.weeklyPages),
  yearly: store.goal?.yearlyBooks == null ? '' : String(store.goal.yearlyBooks),
}))
function fieldDraft(key: 'daily' | 'weekly' | 'yearly') {
  return computed({
    get: () => edited.value?.[key] ?? initial.value[key],
    set: (value: string) => { edited.value = { ...(edited.value ?? initial.value), [key]: value } },
  })
}
const dailyDraft = fieldDraft('daily')
const weeklyDraft = fieldDraft('weekly')
const yearlyDraft = fieldDraft('yearly')
const saveFailed = ref(false)
const retry = ref(0)
const baseId = useId()
const dailyId = `${baseId}-daily`
const weeklyId = `${baseId}-weekly`
const yearlyId = `${baseId}-yearly`
const dailyParsed = computed(() => dailyGoalOf(dailyDraft.value))
const weeklyParsed = computed(() => weeklyGoalOf(weeklyDraft.value))
const yearlyParsed = computed(() => yearlyBooksGoalOf(yearlyDraft.value))
const invalid = (text: string, parsed: number | null) => text.trim() !== '' && parsed === null
const dailyError = computed(() => invalid(dailyDraft.value, dailyParsed.value) ? t('readingGoal.invalid', { max: numberFormat(locale).format(DAILY_GOAL_MAX) }) : null)
const weeklyError = computed(() => invalid(weeklyDraft.value, weeklyParsed.value) ? t('readingGoal.invalid', { max: numberFormat(locale).format(WEEKLY_GOAL_MAX) }) : null)
const yearlyError = computed(() => invalid(yearlyDraft.value, yearlyParsed.value) ? t('readingGoal.invalid', { max: numberFormat(locale).format(YEARLY_BOOKS_MAX) }) : null)
const valid = computed(() => !invalid(dailyDraft.value, dailyParsed.value) && !invalid(weeklyDraft.value, weeklyParsed.value) && !invalid(yearlyDraft.value, yearlyParsed.value))
const nextGoals = computed<ReadingGoals>(() => ({
  dailyPages: dailyParsed.value,
  weeklyPages: weeklyParsed.value,
  yearlyBooks: yearlyParsed.value,
}))
const currentGoals = computed<ReadingGoals>(() => store.goal ?? NO_GOALS)
const validChange = computed(() => valid.value && store.goal !== undefined && !sameGoals(currentGoals.value, nextGoals.value))
const canSave = computed(() => online.value && !store.loadingGoal && !store.goalLoadFailed && !store.savingGoal)
const summary = computed(() => {
  const goal = store.goal
  if (!goal) return []
  const parts: string[] = []
  if (goal.dailyPages !== null) parts.push(t('readingGoal.value', { number: numberFormat(locale).format(goal.dailyPages) }, goal.dailyPages))
  if (goal.weeklyPages !== null) parts.push(t('readingGoal.weeklyValue', { number: numberFormat(locale).format(goal.weeklyPages) }, goal.weeklyPages))
  if (goal.yearlyBooks !== null) parts.push(t('readingGoal.yearlyValue', { number: numberFormat(locale).format(goal.yearlyBooks) }, goal.yearlyBooks))
  return parts
})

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

async function save(goals: ReadingGoals) {
  if (!canSave.value) return
  saveFailed.value = false
  const member = store.member
  const saved = await store.saveGoal(goals)
  if (member !== store.member) return
  if (saved) open.value = false
  else saveFailed.value = true
}

function submit() {
  if (validChange.value) void save(nextGoals.value)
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
    <span v-if="summary.length" class="min-w-0 text-caption whitespace-normal text-ink-muted" data-testid="readingGoal.value">
      {{ summary.join(' · ') }}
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
          :id="dailyId"
          v-model="dailyDraft"
          :label="t('readingGoal.label')"
          :error="dailyError"
          inputmode="numeric"
          autocomplete="off"
          enterkeyhint="next"
          :disabled="store.savingGoal"
          data-testid="readingGoal.input"
          error-testid="readingGoal.dailyError"
        />
        <UiField
          :id="weeklyId"
          v-model="weeklyDraft"
          :label="t('readingGoal.weeklyLabel')"
          :error="weeklyError"
          inputmode="numeric"
          autocomplete="off"
          enterkeyhint="next"
          :disabled="store.savingGoal"
          data-testid="readingGoal.weeklyInput"
          error-testid="readingGoal.weeklyError"
        />
        <UiField
          :id="yearlyId"
          v-model="yearlyDraft"
          :label="t('readingGoal.yearlyLabel')"
          :error="yearlyError"
          inputmode="numeric"
          autocomplete="off"
          enterkeyhint="done"
          :disabled="store.savingGoal"
          data-testid="readingGoal.yearlyInput"
          error-testid="readingGoal.yearlyError"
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
          @click="save(NO_GOALS)"
        >
          {{ t('readingGoal.clear') }}
        </UiButton>
      </template>
    </form>
  </UiSheet>
</template>

<style scoped>
/* A short pulse on the Reading goals row when the Home intro's action lands on Settings: the lamp's wash and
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
