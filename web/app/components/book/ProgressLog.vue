<script setup lang="ts">
// The reading log of a Book being read (issue #68, D): each day that read something, newest first, with day, change in lamp colour (negative in quiet ink) and ending place; last 14 days show, *See all* opens the rest, and a read with no day of progress shows no log. It opens once the first save books a day (#79).
// A row opens Update progress on that day (edit/remove); *Add day* opens the newest empty day. Both call the store's `openProgress(entry, { day })`; focus returns to the row or Add day on close (docs/plans/backdated-progress.md §3.3).
import type { LibraryEntry } from '~/data/library'
import type { ReadingDays } from '~/composables/useReadingDays'
import { addDayOf, logRowsOf, type LogRow } from '~/data/progressDayView'
import { useReadingStore } from '~/stores/reading'
import { isoDay } from '~/utils/dates'

const props = defineProps<{
  /** Her Library entry being read. */
  entry: LibraryEntry
  /** The body's one reading-days view of this active read (composables/useBookDetailContent.ts). */
  view: ReadingDays
}>()

const { t, n } = useI18n()
const reading = useReadingStore()
const { days, log, unit, shown, dayWords } = props.view

const all = ref(false)
const logView = computed(() => logRowsOf(log.value, all.value))
/** The day Add day opens on; null where the read has no earlier day (it began today). */
const addDay = computed(() => (days.value ? addDayOf(days.value, props.entry.latestSession?.startedOn, isoDay()) : null))

const percent = computed(() => unit.value === 'percent')
/** "+24", "+5 %", "−6": what the row shows (no "+-6"). */
function amountText(row: LogRow) {
  const key = row.back ? (percent.value ? 'lossPercent' : 'lossPages') : percent.value ? 'gainPercent' : 'gainPages'
  return t(`book.progress.${key}`, { count: n(row.size) })
}
/** "p. 212", "44 %". */
const endText = (end: number) => (percent.value ? t('book.progress.percent', { percent: end }) : t('book.progress.logEnd', { page: n(end) }))
/**
 * "Sat +18 p. 188. Edit": what the row shows, word for word (a name must contain the visible text, WCAG 2.5.3), then
 * what it does.
 */
function rowLabel(row: LogRow) {
  const day = dayWords(row.day)
  const amount = amountText(row)
  return row.end === null ? t('book.progress.logRowLabelNoEnd', { day, amount }) : t('book.progress.logRowLabel', { day, amount, end: endText(row.end) })
}

// ------------------------------------------------------------------ the sheet and focus

/** The day of the row the sheet was opened from (null: from Add day). A row that is gone by the time it closes takes its button, and focus, with it. */
let from: string | null = null
const add = useTemplateRef<HTMLElement>('add')
const rowEls = useTemplateRef<{ $el: HTMLElement }[]>('rows')

/** The pointer's tap does not focus a button in every browser; focus it so the sheet gives it back on close. */
function openOn(event: Event, day: string, row = false) {
  ;(event.currentTarget as HTMLElement | null)?.focus({ preventScroll: true })
  from = row ? day : null
  // Today's row opens Today's sheet (the free wheel, Undo on the card); only an earlier day is bounded by its neighbours.
  reading.openProgress(props.entry, day < isoDay() ? { day } : {})
}

/** The sheet gave focus back to a row that a Remove has taken away: Add day has it (or the first row), not the page. */
function keepFocus() {
  if (!from || reading.progressing || logView.value.rows.some((row) => row.day === from)) return
  const active = document.activeElement
  if (active && active !== document.body) return
  from = null
  ;(add.value ?? rowEls.value?.[0]?.$el)?.focus({ preventScroll: true })
}
// The sheet has closed, or the row it came from has gone (the days change after the close, too).
watch([() => reading.progressing, () => logView.value.rows.map((row) => row.day).join()], () => nextTick(keepFocus))

/** *See all*: the older days open in place; focus goes to the first of them (the pill is gone). */
async function seeAll() {
  const first = logView.value.rows.length
  all.value = true
  await nextTick()
  rowEls.value?.[first]?.$el.focus({ preventScroll: true })
}
</script>

<template>
  <UiReveal
    :show="shown === 'days' && logView.rows.length > 0"
    data-testid="book.readingLog"
  >
    <section class="relative px-ml pt-xl">
      <div class="mb-ms flex flex-wrap items-center justify-between gap-x-sm gap-y-xs">
        <h2 class="eyebrow">
          {{ t('book.progress.logTitle') }}
        </h2>
        <button
          v-if="addDay"
          ref="add"
          type="button"
          class="add-day relative inline-flex min-h-(--size-button-sm) shrink-0 items-center gap-xs rounded-pill py-xs pr-md pl-sm text-footnote whitespace-nowrap text-ink-muted edge hover:bg-fill"
          aria-haspopup="dialog"
          :aria-label="t('book.progress.logAddLabel')"
          data-testid="book.logAdd"
          @click="openOn($event, addDay)"
        >
          <UiIcon
            name="plus"
            :size="14"
            bold
          />{{ t('book.progress.logAdd') }}
        </button>
      </div>
      <UiRowGroup>
        <UiRow
          v-for="row in logView.rows"
          :key="row.day"
          ref="rows"
          as="button"
          :label="dayWords(row.day)"
          mono
          chevron
          :aria-label="rowLabel(row)"
          :data-day="row.day"
          data-testid="book.logDay"
          @click="openOn($event, row.day, true)"
        >
          <span
            :class="row.back ? 'text-ink-faint' : 'text-accent-ink'"
            data-testid="book.logAmount"
          >{{ amountText(row) }}</span>
          <!-- A space between the two, not drawn in a flex row, but in the row's text: the name says what the row shows ("Sat +18 p. 188"). -->
          {{ ' ' }}
          <span
            v-if="row.end !== null"
            class="text-ink-faint"
            data-testid="book.logEnd"
          >{{ endText(row.end) }}</span>
        </UiRow>
      </UiRowGroup>
      <div
        v-if="logView.more > 0"
        class="mt-sm flex justify-end"
      >
        <UiSeeAll
          :aria-label="t('book.progress.logSeeAllLabel', { count: logView.rows.length + logView.more })"
          data-testid="book.logAll"
          @click="seeAll"
        >
          {{ t('book.progress.logSeeAll', { count: logView.rows.length + logView.more }) }}
        </UiSeeAll>
      </div>
    </section>
  </UiReveal>
</template>

<style scoped>
/* The 44 px target: an invisible box as wide and tall as --size-touch at least, centred on the pill (as UiSeeAll). */
.add-day::after {
  position: absolute;
  top: 50%;
  left: 50%;
  width: max(100%, var(--size-touch));
  height: var(--size-touch);
  content: '';
  transform: translate(-50%, -50%);
}
</style>
