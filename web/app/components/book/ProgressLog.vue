<script setup lang="ts">
// The reading log of a Book being read, on its page under the actions (issue #68, direction D): every day that read something, newest first, as a row: the day ("Yesterday", "Fri", "3 Oct"), how much in the lamp colour ("+24", "+5 %"; a day that went back, "−6", in the quiet ink) and where it ended ("p. 212", "44 %"). The last 14 days show, *See all* opens the rest in place; history starts with #68, so a read without any day of p
// rogress shows no log. It opens in with the figures once the first save has booked a day (issue #79).  Cover light (sheet frame): the lower card also carries what the page's reading card had of the read — the four figures with the editable total, the 21-day chart and last time/end — above the log, from the same useReadingDays view. A value with no day yet still shows those figures and the chart, while the log rows and Add day w
// ait for their first day as before.  Progress on an earlier day (docs/plans/backdated-progress.md §3.3): a row is a button that opens the Update progress sheet on that day (edit it, or remove it), and *Add day* in the head opens it on the newest day without an entry. Both leave the sheet to the store (`openProgress(entry, { day })`); focus goes back to the row or to Add day when the sheet closes (the row is gone after a Remove).
import type { LibraryEntry } from '~/data/library'
import type { ReadingDays } from '~/composables/useReadingDays'
import { addDayOf, logRowsOf, type LogRow } from '~/data/progressDayView'
import { useReadingStore } from '~/stores/reading'
import { isoDay } from '~/utils/dates'

const props = withDefaults(
  defineProps<{
    /** Her Library entry being read. */
    entry: LibraryEntry
    /** The body's one reading-days view of this active read (composables/useBookDetailContent.ts). */
    view: ReadingDays
    /** Page keeps the log alone under the actions; sheet draws the figures and chart with it in the lower card. */
    frame?: 'sheet' | 'page'
  }>(),
  { frame: 'page' },
)

const { t, n } = useI18n()
const reading = useReadingStore()
const { days, log, unit, shown, dayWords } = props.view

const all = ref(false)
const logView = computed(() => logRowsOf(log.value, all.value))
/** Page only opens the log for its days; the sheet's lower card also carries the figures and chart while a value has no day yet. */
const logShow = computed(() => (props.frame === 'sheet' ? shown.value !== 'none' : shown.value === 'days' && logView.value.rows.length > 0))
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
/** Modal layers on screen before the row's sheet opens (the Book sheet in the sheet frame, none on the page). */
let fromDepth = 0
const modalDepth = useModalDepth()
const add = useTemplateRef<HTMLElement>('add')
const rowEls = useTemplateRef<{ $el: HTMLElement }[]>('rows')

/** The pointer's tap does not focus a button in every browser; focus it so the sheet gives it back on close. */
function openOn(event: Event, day: string, row = false) {
  ;(event.currentTarget as HTMLElement | null)?.focus({ preventScroll: true })
  from = row ? day : null
  fromDepth = modalDepth.value
  // Today's row opens Today's sheet (the free wheel, Undo on the card); only an earlier day is bounded by its neighbours.
  reading.openProgress(props.entry, day < isoDay() ? { day } : {})
}

/**
 * The sheet gave focus back to a row that a Remove has taken away: Add day has it (or the first row), not the page.
 * Wait until the sheet over this screen (and its confirm, if any) has released: while it still holds the page
 * inert, focusing Add day does nothing, and clearing `from` here would lose the row's fallback for good.
 */
function keepFocus() {
  if (!from || reading.progressing || logView.value.rows.some((row) => row.day === from)) return
  if (modalDepth.value > fromDepth) return
  const active = document.activeElement
  const neutral =
    !active ||
    active === document.body ||
    !active.isConnected ||
    active.getAttribute('role') === 'dialog' ||
    active.getAttribute('role') === 'alertdialog'
  if (!neutral) return
  const target = add.value ?? rowEls.value?.[0]?.$el
  target?.focus({ preventScroll: true })
  if (target && document.activeElement === target) from = null
}
// The sheet has closed, or the row it came from has gone (the days change after the close, too); the modal
// layers release focus only after their leave, so wait for their count to drop back as well.
watch([() => reading.progressing, () => logView.value.rows.map((row) => row.day).join(), modalDepth], () => nextTick(keepFocus))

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
    :show="logShow"
    data-testid="book.readingLog"
  >
    <section :class="frame === 'sheet' ? 'sheet-log relative' : 'relative px-ml pt-xl'">
      <div class="relative mb-ms flex flex-wrap items-center justify-between gap-x-sm gap-y-xs">
        <h2 class="eyebrow">
          {{ frame === 'sheet' ? t('book.progress.label') : t('book.progress.logTitle') }}
        </h2>
        <button
          v-if="addDay && (frame === 'page' || logView.rows.length > 0)"
          ref="add"
          type="button"
          class="add-day inline-flex shrink-0 items-center whitespace-nowrap text-footnote text-ink-muted focus-visible:outline-(length:--stroke-focus) focus-visible:outline-offset-2 focus-visible:outline-accent-ink"
          :class="frame === 'sheet' ? 'sheet-add-day justify-center rounded-pill p-0 hover:text-ink active:opacity-60' : 'relative min-h-(--size-button-sm) gap-xs rounded-pill py-xs pr-md pl-sm edge hover:bg-fill'"
          aria-haspopup="dialog"
          :aria-label="t('book.progress.logAddLabel')"
          data-testid="book.logAdd"
          @click="openOn($event, addDay)"
        >
          <UiIcon
            name="plus"
            :size="frame === 'sheet' ? 16 : 14"
            bold
          />
          <span
            v-if="frame === 'sheet'"
            class="sr-only"
          >{{ t('book.progress.logAdd') }}</span>
          <template v-else>
            {{ t('book.progress.logAdd') }}
          </template>
        </button>
      </div>
      <template v-if="frame === 'sheet'">
        <div class="sheet-log-stats">
          <BookProgressSummary
            :entry="entry"
            :view="view"
            frame="sheet"
            :show-meter="false"
          />
          <BookProgressDetail
            :entry="entry"
            :view="view"
          />
        </div>
      </template>
      <template v-if="logView.rows.length > 0">
        <UiRowGroup :class="frame === 'sheet' && 'sheet-log-rows'">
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
            class="log-row"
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
      </template>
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
/* Sheet frame: quiet icon-only Add day floating on the heading's centre line,
   not a taller pill stretching the header row. */
.sheet-add-day {
  position: absolute;
  top: 50%;
  right: calc(-1 * var(--spacing-inset));
  width: var(--size-touch);
  height: var(--size-touch);
  padding: 0;
  transform: translateY(-50%);
}
/* Cover light's lower card (DetailSheet owns its shell): the figures and chart sit above
   the log rows; the row group is flat inside that card, only its hairlines between rows. */
.sheet-log-stats {
  margin-bottom: var(--spacing-md);
}
.sheet-log-stats:last-child {
  margin-bottom: 0;
}
.sheet-log .sheet-log-rows {
  border-radius: 0;
  background-color: transparent;
  box-shadow: none;
}
/* Already inside the card's 18 px inset: the base row inset would double it. */
.sheet-log .sheet-log-rows .ui-row {
  padding-inline: 0;
}
.sheet-log .sheet-log-rows .ui-row + .ui-row::before {
  left: 0;
}
/* At 200 % text a row's date can carry its year ("25 Dec 2026") beside the amount and end: let the
   label wrap and the value flow on its own line instead of clipping the end page off the screen. */
.log-row {
  flex-wrap: wrap;
}
.log-row :deep(span.shrink-0) {
  min-width: 0;
  overflow-wrap: anywhere;
}
.log-row :deep(span.truncate) {
  display: block;
  flex: 1 1 auto;
  overflow: visible;
  white-space: normal;
  overflow-wrap: anywhere;
}
</style>
