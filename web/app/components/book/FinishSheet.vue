<script setup lang="ts">
// Finish reading (#7) from a Currently reading Book: finish day (today unless picked; never future or before start), optional quarter-star Rating and review, one slide-to-confirm action.
// The slider stays in its spinner while saving; a refusal sets the error state and springs back with the reason below and a retry, and cancel keeps the choice for this Book's next open. Under the Book, "Read in N days · N pages a day" (#68).
import { REVIEW_MAX_LENGTH } from '~/data/library'
import { pageCountOf } from '~/data/progress'
import { readSummaryOf } from '~/data/progressDays'
import { useReadingStore } from '~/stores/reading'

// Direct, as this screen asked before own covers: only the Library's row and the reel go through `/cover` (docs/plans/owned-covers.md §5).
const coverHosts = { ...useCoverHosts(), proxy: false }

const { t, n } = useI18n()
const { relativeDay } = useDays()
const reading = useReadingStore()
// Starting, finishing and DNF work offline too: they wait to sync (#93).

const open = useOpenOnMount(
  () => reading.finishing !== null,
  () => reading.closeFinish(),
)

// Kept while the sheet slides away, so it does not empty mid-exit.
const entry = ref(reading.finishing)
watch(
  () => reading.finishing,
  (value) => {
    if (value) entry.value = value
  },
)

const today = computed(() => (open.value ? isoDay() : ''))
const dateError = computed(() =>
  ['date_invalid', 'date_in_future', 'ended_before_started'].includes(reading.finishError ?? ''),
)
const reviewId = useId()

// Done hold: the sheet falls away over --duration-sheet-exit (260 ms); 600 ms keeps the done pill
// through the fall and returns the slider to idle before the sheet can open again.
const doneHoldMs = 600

const summary = computed(() => {
  const startedOn = entry.value?.latestSession?.startedOn
  if (!entry.value || !startedOn || !/^\d{4}-\d{2}-\d{2}$/.test(reading.endedOn)) return null
  const read = readSummaryOf(startedOn, reading.endedOn, pageCountOf(entry.value))
  return t('book.progress.readIn', {
    days: t('book.progress.days', { count: read.days }, read.days),
    perDay:
      read.unit === 'page'
        ? t('book.progress.readPerDayPages', { count: n(read.perDay) }, read.perDay)
        : t('book.progress.perDayPercent', { count: read.perDay }),
  })
})

/**
 * The Finish action: the store's one call, its promise handed to UiSlideCommit. A null result is a refusal
 * (day check or repository error; `reading.finishError` holds the reason), rejected so the slider shows its
 * error state; the alert below keeps the specific reason and the next slide retries.
 */
async function confirmFinish() {
  const done = await reading.confirmFinish()
  if (!done) throw new Error(reading.finishError ?? 'finish_failed')
  return done
}
</script>

<template>
  <UiSheet
    v-model:open="open"
    header-mode="fixed"
    header-layout="title"
    :title="t('finish.title')"
    testid="finish"
  >
    <template v-if="entry">
      <UiBookLine
        :title="entry.book.title"
        :authors="entry.book.authors"
        v-bind="coverImage(entry.book, 'xs', coverHosts)"
        :thumbhash="entry.book.coverThumbhash"
        :colors="entry.book.coverColors"
      />
      <p
        v-if="summary"
        class="figures mb-md text-meta text-ink-faint"
        data-testid="finish.summary"
      >
        {{ summary }}
      </p>

      <UiRowGroup>
        <UiDateRow
          v-model="reading.endedOn"
          :text="reading.endedOn ? relativeDay(reading.endedOn) : undefined"
          :placeholder="t('common.chooseDay')"
          :label="t('finish.endedOn')"
          :min="entry.latestSession?.startedOn ?? undefined"
          :max="today"
          :invalid="dateError"
          testid="finish.date"
        />
      </UiRowGroup>

      <UiRatingInput
        v-model="reading.rating"
        class="mt-md"
        :disabled="reading.finishBusy"
        testid="finish.rating"
      />

      <div class="mt-lg">
        <UiTextArea
          :id="reviewId"
          v-model="reading.review"
          :label="t('finish.review')"
          :hint="t('finish.optional')"
          :placeholder="t('finish.reviewPlaceholder')"
          :maxlength="REVIEW_MAX_LENGTH"
          :disabled="reading.finishBusy"
          data-testid="finish.review"
        >
          <template #footer>
            <BookSpoilerSwitch
              v-model="reading.reviewSpoilers"
              :disabled="reading.finishBusy"
              testid="finish.spoilers"
            />
          </template>
        </UiTextArea>
      </div>

      <p
        v-if="reading.finishError"
        class="mt-ms px-xs text-caption text-error"
        role="alert"
        data-testid="finish.error"
      >
        {{ t(`library.error.${reading.finishError}`) }}
      </p>

      <div class="mt-lg mb-sm">
        <UiSlideCommit
          block
          :height="52"
          :radius="26"
          :hold-ms="doneHoldMs"
          :label="t('finish.slide')"
          :done-label="t('finish.done')"
          :error-label="t('finish.failed')"
          :working-label="t('finish.busy')"
          :on-confirm="confirmFinish"
          testid="finish.submit"
        />
      </div>
    </template>
  </UiSheet>
</template>
