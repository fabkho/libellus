<script setup lang="ts">
// Finish reading (D's finish-sheet; issue #7): opened from a Currently reading
// Book's page or its card in the Library. The Book; the day it was finished
// (today unless picked, never in the future, never before the read started);
// the quarter-star Rating, optional; a review, optional; the one action. While
// it runs the button says so; a failure stays in the sheet with its reason and
// the button tries again. Cancelling keeps what was chosen for the next time
// the same Book's sheet opens. Under the Book, how the read went (issue #68):
// "Read in 12 days · 51 pages a day", from its start to the day it is finished on.
// When the write lands, a burst of lamp sparks at the tap answers it (UiSparkBurst; docs/MOTION.md,
// "Finish spark"), over the sheet as it falls away; a refused finish gets none.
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
const label = computed(() =>
  reading.finishBusy ? t('finish.busy') : reading.finishError ? t('finish.retry') : t('finish.action'),
)
const reviewId = useId()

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

const spark = useTemplateRef<{ spark: (x?: number, y?: number) => void }>('spark')
// UiSparkBurst's default duration is twice `standard`, read from the token when the burst is drawn.

/**
 * The Finish action: the spark is placed where the finger was when the tap came down (the button's
 * middle for a keyboard's Enter or Space, which carries no point), but it is drawn only once the
 * write has landed — a refused finish leaves only the error, nothing to celebrate.
 */
async function finish(event: MouseEvent) {
  const rect = (event.currentTarget as HTMLElement | null)?.getBoundingClientRect()
  const point = !rect
    ? null
    : event.detail === 0
      ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      : { x: event.clientX, y: event.clientY }
  const done = await reading.confirmFinish()
  if (done && point) spark.value?.spark(point.x, point.y)
}
</script>

<template>
  <UiSheet
    v-model:open="open"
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
        <UiButton
          block
          :disabled="reading.finishBusy"
          :aria-busy="reading.finishBusy"
          data-testid="finish.submit"
          @click="finish"
        >
          <UiIcon
            name="check"
            :size="18"
            bold
          />{{ label }}
        </UiButton>
      </div>
    </template>
  </UiSheet>
  <UiSparkBurst
    ref="spark"
    :count="12"
    :radius="26"
    :length="12"
    :stroke="2"
    :glow="0.35"
  />
</template>
