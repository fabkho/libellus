<script setup lang="ts">
// The summary half of the Book's reading progress (components/book/Progress.vue; issues #39, #68; design round #65, direction D): the hairline bar in the lamp colour, the line of words under it ("p. 212 of 480", "45 %", or the not-started line) and the four figures — the page "of 608" (the page count that counts, a tap away from her own total, #60) or, without a page count, the percent read with "Add page
// s"; how much is done (or left); the pace a day; the days to go. Nothing here edits by itself except the total's own tap, which opens the progress sheet for that total.  The bar and the line of words under it are always there, so a read never tracked has the tracked layout's skeleton (issue #81, after #79): its line says "Not started · 224 pages". The figures open in below the line with a fade (UiReveal,
// the rule is `progressShownOf`), so the first save moves nothing but the fill and the words.  Cover light (sheet frame) splits the two halves at the same source: the reading card draws the compact meter (bar, words, and the lamp-coloured percent beside them), and the lower reading log draws the figures (`show-meter=false`), still off the body's one useReadingDays view and with every edit and test id kept.
import type { LibraryEntry } from '~/data/library'
import { progressFraction, progressOf } from '~/data/progress'
import { progressStarted } from '~/data/progressDays'
import { useReadingStore } from '~/stores/reading'
import type { ReadingDays } from '~/composables/useReadingDays'

const props = withDefaults(
  defineProps<{
    /** Her Library entry being read. */
    entry: LibraryEntry
    /** The body's one reading-days view of this active read. */
    view: ReadingDays
    /** Page draws the meter and figures together; sheet draws each half in its own card. */
    frame?: 'sheet' | 'page'
    /** Whether the bar and its words show (the sheet's reading card, or the page's summary). */
    showMeter?: boolean
    /** Whether the four figures show (the page's summary, or the sheet's lower reading log). */
    showFigures?: boolean
  }>(),
  { frame: 'page', showMeter: true, showFigures: true },
)

const { t, n } = useI18n()
const reading = useReadingStore()
const text = useProgressText()
const { pageCount, unit, position, end, shown, pace, daysLeft } = props.view

const progress = computed(() => progressOf(props.entry.latestSession))
const words = computed(() => text(progress.value, pageCount.value))
const pages = computed(() => unit.value === 'page')
const done = computed(() => Math.round((Math.min(position.value, end.value) / end.value) * 100))
const own = computed(() => props.entry.pageCountOverride != null)
const started = computed(() => progressStarted(progress.value))
/** A read recorded in percent already says its percent on the left; the compact meter then has no second one. */
const percentStored = computed(() => Boolean(progress.value && 'percent' in progress.value))
// What the row says before anything is tracked (#81): where the read stands and how long the book is.
const notStarted = computed(() => {
  if (progress.value && 'percent' in progress.value) return t('book.progress.notStartedPercent')
  return pageCount.value ? t('book.progress.notStarted', { count: n(pageCount.value) }, pageCount.value) : t('book.progress.notStartedNoCount')
})
</script>

<template>
  <template v-if="showMeter">
    <div
      v-if="frame === 'sheet'"
      class="sheet-meter"
    >
      <UiProgress
        :fraction="progressFraction(progress, pageCount)"
        :label="t('book.progress.label')"
        :value-text="words.value"
        class="sheet-meter-bar"
        data-testid="book.progressBar"
      />
      <div class="sheet-meter-line">
        <p
          class="sheet-meter-text figures truncate text-meta"
          :class="started ? 'text-ink-muted' : 'text-ink-faint'"
          data-testid="book.progressText"
        >
          {{ started ? words.value : notStarted }}
        </p>
        <span
          v-if="started && pages && !percentStored"
          class="figures shrink-0 text-meta text-accent-ink"
          data-testid="book.progressMeterPercent"
        >
          {{ t('book.progress.percent', { percent: done }) }}
        </span>
      </div>
    </div>
    <template v-else>
      <UiProgress
        :fraction="progressFraction(progress, pageCount)"
        :label="t('book.progress.label')"
        :value-text="words.value"
        data-testid="book.progressBar"
      />
      <p
        class="figures truncate pt-sm text-meta"
        :class="started ? 'text-ink-muted' : 'text-ink-faint'"
        data-testid="book.progressText"
      >
        {{ started ? words.value : notStarted }}
      </p>
    </template>
  </template>

  <UiReveal
    v-if="showFigures"
    :show="shown !== 'none'"
    data-testid="book.progressStats"
  >
    <div :class="frame === 'sheet' ? 'sheet-figures-wrap' : 'pt-md'">
      <dl
        :class="frame === 'sheet' ? 'sheet-figures' : 'flex justify-between gap-sm'"
        data-testid="book.progressFigures"
      >
        <div class="flex flex-col gap-xs">
          <dt class="eyebrow">
            {{ pages ? t('book.progress.figurePage') : t('book.progress.figureRead') }}
          </dt>
          <dd
            class="figures text-callout"
            data-testid="book.progressValue"
          >
            {{ pages ? n(position) : t('book.progress.percent', { percent: position }) }}
          </dd>
          <dd>
            <button
              type="button"
              class="total figures text-meta text-ink-faint enabled:hover:text-ink"
              :aria-label="pages ? t('book.progress.totalEdit', { count: n(pageCount ?? 0) }) : undefined"
              data-testid="book.progressTotal"
              @click="reading.openProgress(entry, { total: true })"
            >
              {{ pages ? t('book.progress.totalOf', { count: n(pageCount ?? 0) }) : t('book.progress.figureAddPages') }}
            </button>
          </dd>
        </div>
        <div class="flex flex-col gap-xs">
          <dt class="eyebrow">
            {{ pages ? t('book.progress.figureDone') : t('book.progress.figureLeft') }}
          </dt>
          <dd
            class="figures text-callout"
            data-testid="book.progressPercent"
          >
            {{ t('book.progress.percent', { percent: pages ? done : 100 - done }) }}
          </dd>
          <dd
            v-if="own"
            class="figures text-meta text-ink-faint"
          >
            {{ t('book.progress.figureOwn') }}
          </dd>
        </div>
        <div class="flex flex-col gap-xs">
          <dt class="eyebrow">
            {{ t('book.progress.figureDay') }}
          </dt>
          <dd
            class="figures text-callout"
            data-testid="book.progressPace"
          >
            {{ pace ? (pages ? n(pace) : t('book.progress.percent', { percent: pace })) : t('book.progress.figureNone') }}
          </dd>
          <dd
            v-if="pages"
            class="figures text-meta text-ink-faint"
          >
            {{ t('book.progress.figurePages') }}
          </dd>
        </div>
        <div class="flex flex-col gap-xs">
          <dt class="eyebrow">
            {{ t('book.progress.figureToGo') }}
          </dt>
          <dd
            class="figures text-callout"
            data-testid="book.progressToGo"
          >
            {{ daysLeft !== null ? n(daysLeft) : t('book.progress.figureNone') }}
          </dd>
          <dd class="figures text-meta text-ink-faint">
            {{ t('book.progress.figureDaysUnit') }}
          </dd>
        </div>
      </dl>
    </div>
  </UiReveal>
</template>

<style scoped>
/* "of 608": a dotted underline says it can be changed; 44 pt tall to tap. */
.total {
  min-height: var(--size-touch);
  margin-block: calc((var(--size-touch) - 1lh) / -2);
  text-align: left;
  text-decoration: underline dotted var(--color-ink-ghost);
  text-underline-offset: var(--spacing-xs);
}
/* Cover light's compact meter in the reading card: the thicker lamp track, the words
   left and the percent right (it is already on the left when the read counts in percent). */
.sheet-meter {
  display: flex;
  flex-direction: column;
}
.sheet-meter .sheet-meter-bar {
  height: var(--spacing-xs);
  background-color: var(--color-fill-strong);
}
.sheet-meter-line {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--spacing-sm);
  padding-top: var(--spacing-sm);
}
.sheet-meter-text {
  min-width: 0;
}
/* Cover light's lower reading log: the same four figures as a readable two-by-two grid
   inside the card, sharing the About facts grid's wider second column so both second
   columns align on the sheet. */
.sheet-figures {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.18fr);
  gap: var(--spacing-md) var(--spacing-sm);
}
</style>
