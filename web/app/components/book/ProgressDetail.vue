<script setup lang="ts">
// The detail half of the Book's reading progress (components/book/Progress.vue;
// issues #39, #68; design round #65, direction D): the last three weeks as bars
// (ProgressSpark, 21 days, today lit) and "Last time · Yesterday · 24 pages" or
// the at-end line. Both open in below the summary with a fade (UiReveal, the
// rule is `progressShownOf`); a value without a day yet shows the figures but no
// chart. A cold open with a bookmark reserves the chart's and last-time room
// while the days are asked for (online, not a save/Undo, never offline or failed),
// as the page did.
//
// The one useReadingDays view is made once by the body (composables/useBookDetailContent.ts)
// and handed down: the chart uses its `amounts` without asking a second source.
import type { LibraryEntry } from '~/data/library'
import { isoDay } from '~/utils/dates'
import type { ReadingDays } from '~/composables/useReadingDays'

const props = defineProps<{
  /** Her Library entry being read. */
  entry: LibraryEntry
  /** The body's one reading-days view of this active read. */
  view: ReadingDays
}>()

const { t } = useI18n()
const { atEnd, shown, loading, loaded, amounts, lastTime, dayWords, amountWords } = props.view

// A cold open with a bookmark usually has days. Reserve their room only for that first read,
// not a save/Undo (shown holds the previous state), and never for an offline or failed ask.
const online = useOnline()
const awaitingDays = computed(() => shown.value === 'value' && !loaded.value && loading.value && online.value)
const awaitingLastTime = computed(() => awaitingDays.value && !atEnd.value && props.entry.latestSession?.startedOn !== isoDay())
const arriving = useArrival(() => awaitingDays.value)
const chart = computed(() => amounts(21))
const chartLabel = computed(() =>
  t('book.progress.chartLabel', { count: 21, amount: amountWords(chart.value.reduce((sum, d) => sum + d.amount, 0)) }),
)
</script>

<template>
  <UiReveal :show="shown === 'days' || awaitingDays">
    <div class="pt-md">
      <div
        v-if="awaitingDays"
        class="chart-space skeleton wave"
        aria-hidden="true"
      />
      <ProgressSpark
        v-else
        :class="{ arrive: arriving }"
        :amounts="chart"
        size="lg"
        :label="chartLabel"
        data-testid="book.progressChart"
      />
    </div>
  </UiReveal>

  <UiReveal :show="atEnd || !!lastTime || awaitingLastTime">
    <div
      v-if="awaitingLastTime"
      class="pt-sm text-meta"
      aria-hidden="true"
    >
      <span class="skeleton wave block h-lh w-1/2" />
    </div>
    <p
      v-else
      :class="{ arrive: arriving && !atEnd }"
      class="figures pt-sm text-meta text-ink-faint"
      data-testid="book.lastTime"
    >
      <span
        v-if="atEnd"
        class="text-body text-ink"
      >{{ t('book.progress.atEndLine') }}</span>
      <template v-else-if="lastTime">
        <span class="eyebrow mr-sm">{{ t('book.progress.lastTime') }}</span>{{ t('book.progress.lastTimeLine', { day: dayWords(lastTime.day), amount: amountWords(lastTime.amount) }) }}
      </template>
    </p>
  </UiReveal>
</template>

<style scoped>
/* ProgressSpark lg: a bar, the gap, then the day letter. */
.chart-space {
  height: calc(var(--spacing-xxl) + var(--spacing-xs) + var(--text-eyebrow--line-height));
}
</style>
