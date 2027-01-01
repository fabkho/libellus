<script setup lang="ts">
import { durationToken, easingToken, prefersReducedMotion } from '#layers/ui/app/utils/motion'
import type { MemberReadingLogRow } from '~/data/social'
import {
  memberLogAmountKey,
  memberLogDayTitles,
  memberLogEndOf,
  memberLogRole,
  memberLogView,
  type MemberLogDay,
  type MemberLogEntry,
  type MemberLogView,
} from '~/data/memberProgress'
import { isoDay, parseDay } from '~/utils/dates'
import { dateFormat } from '~/utils/intl'

const props = defineProps<{
  rows: readonly MemberReadingLogRow[]
  today?: string
}>()

const { t, n, locale } = useI18n()
const coverHosts = { ...useCoverHosts(), proxy: false }
const leafId = useId()
const almanac = useTemplateRef<HTMLElement>('almanac')
const today = computed(() => props.today ?? isoDay())
const selected = ref<string | null>(null)
const view = computed<MemberLogView>(() => memberLogView(props.rows, today.value, selected.value))
const leaf = useTemplateRef<HTMLElement>('leaf')

function shownEntry(entry: MemberLogEntry) {
  return { ...entry, book: shownBook(entry.book, t('book.outsideCatalogue')) }
}

// Like useDays().weekdayDay, but the window's last date also decides which year is current.
function calendarDate(day: string) {
  const date = parseDay(day)
  const parts = {
    weekday: dateFormat(locale.value, { weekday: 'short' }).format(date),
    day: dateFormat(locale.value, { day: 'numeric' }).format(date),
    month: dateFormat(locale.value, { month: 'short' }).format(date),
    year: day.slice(0, 4),
  }
  const key = parts.year === today.value.slice(0, 4) ? 'book.progress.dayLong' : 'book.progress.dayLongYear'
  return { weekday: parts.weekday, number: parts.day, date: t(key, parts) }
}

function stripDay(day: MemberLogDay) {
  const entries = day.entries.map(shownEntry)
  const books = memberLogDayTitles({ ...day, entries }).join(', ') || t('member.logNoReading')
  const { weekday, number, date } = calendarDate(day.day)
  const role = memberLogRole(day.day, today.value)
  const heading = role === 'today' ? t('common.today', { date })
    : role === 'yesterday' ? t('common.yesterday', { date }) : date
  return { day: day.day, entries, weekday, number, heading, label: t('member.logDay', { day: date, books }) }
}

const days = computed(() => view.value.days.map(stripDay))
const selectedIndex = computed(() => days.value.findIndex(day => day.day === view.value.selected))
const heading = computed(() => days.value[selectedIndex.value]?.heading)

const entries = computed(() =>
  view.value.entries.map((entry) => {
    const end = memberLogEndOf(entry)
    return {
      ...shownEntry(entry),
      amountText: entry.size === 0 ? null : t(memberLogAmountKey(entry), { count: n(entry.size) }),
      endText: end ? t(end.key, { [end.field]: n(end.value) }) : null,
    }
  }),
)

// Fade departures before patching the keyed list: a vacated slot never paints two titles at once.
const displayed = shallowRef(entries.value)
const collapsed = { opacity: 0, transform: 'scale(0.96)' }
let resize: Animation | undefined
watch(entries, async (next, _, onCleanup) => {
  const panel = leaf.value
  if (!panel || prefersReducedMotion()) {
    resize?.cancel()
    displayed.value = next
    return
  }

  const before = new Set(displayed.value.map(entry => entry.book.id))
  const after = new Set(next.map(entry => entry.book.id))
  const changedRows = (other: Set<string>) => [...panel.querySelectorAll<HTMLElement>('.entry, .quiet')]
    .filter(row => row.dataset.book ? !other.has(row.dataset.book) : other.size > 0)
  const leaving = changedRows(after)
  const exit = { id: 'log-row-leave', duration: durationToken('instant'), easing: easingToken('exit'), fill: 'forwards' as const }
  const exits = leaving.map(row => {
    row.inert = true
    return row.animate([collapsed], exit)
  })
  let stale = false
  onCleanup(() => {
    stale = true
    exits.forEach(animation => animation.cancel())
    leaving.forEach(row => { row.inert = false })
  })
  if (exits.length) await Promise.allSettled(exits.map(animation => animation.finished))
  if (stale) return

  resize?.cancel()
  const height = panel.offsetHeight
  displayed.value = next
  await nextTick()
  if (stale) return
  const timing = { duration: durationToken('quick'), easing: easingToken('standard') }
  for (const row of changedRows(before)) {
    row.animate([collapsed, { opacity: 1, transform: 'none' }], { ...timing, id: 'log-row-enter' })
  }
  const target = panel.offsetHeight
  if (height !== target) resize = panel.animate([{ height: `${height}px` }, { height: `${target}px` }], timing)
})

function focusDay(index: number) {
  const day = days.value[index]
  if (!day) return
  selected.value = day.day
  almanac.value?.querySelectorAll('button')[index]?.focus()
}
</script>

<template>
  <div
    v-if="view.hasActivity"
    class="reading-days"
    data-testid="member.log"
  >
    <div
      ref="almanac"
      role="group"
      :aria-label="t('member.logDays')"
      class="almanac mt-bar mb-md grid -mx-xxs"
    >
      <button
        v-for="(day, index) in days"
        :key="day.day"
        type="button"
        class="day figures grid min-h-(--size-touch) min-w-0 cursor-pointer touch-manipulation place-items-center gap-xs py-bar text-meta"
        :class="day.day === view.selected ? 'bg-accent-soft text-accent-ink' : 'text-ink-faint'"
        data-testid="member.logDay"
        :data-day="day.day"
        :aria-controls="leafId"
        :aria-pressed="day.day === view.selected"
        :aria-label="day.label"
        @click="selected = day.day"
        @keydown.left.prevent="focusDay(index - 1)"
        @keydown.right.prevent="focusDay(index + 1)"
        @keydown.home.prevent="focusDay(0)"
        @keydown.end.prevent="focusDay(days.length - 1)"
      >
        <span>{{ day.weekday }}</span>
        {{ ' ' }}
        <span
          class="date font-sans font-medium"
          :class="day.day !== view.selected && 'text-ink'"
        >{{ day.number }}</span>
        <span
          class="mini-shelf flex items-center justify-center"
          :style="{ '--gaps': day.entries.length - 1 }"
          aria-hidden="true"
        >
          <UiBookCover
            v-for="({ book }, at) in day.entries"
            :key="`${book.id}-${at}`"
            class="mini-cover"
            decorative
            :title="book.title"
            :authors="book.authors"
            v-bind="coverImage(book, 'xs', coverHosts)"
            :thumbhash="book.coverThumbhash"
            :colors="book.coverColors"
            size="xs"
          />
        </span>
      </button>
    </div>
    <div
      :id="leafId"
      ref="leaf"
      data-testid="member.logLeaf"
      aria-live="polite"
      aria-atomic="true"
      :aria-busy="displayed !== entries"
      class="day-leaf rounded-lg px-inset pb-bar"
      :style="{ '--tint': entries[0]?.book.coverColors?.dominant ?? 'transparent' }"
    >
      <div class="leaf-label mb-xs flex items-baseline justify-between gap-sm border-b border-hairline">
        <h3 class="min-w-0 flex-1 text-body font-medium text-ink">
          <span class="sr-only">{{ heading }}</span>
          <span
            class="date-reel grid overflow-clip tabular-nums"
            aria-hidden="true"
            data-testid="member.logHeading"
            :data-day="view.selected"
          >
            <span
              v-for="(day, index) in days"
              :key="day.day"
              class="date-stop"
              :style="{ '--offset': index - selectedIndex }"
              :data-label="day.heading"
            >{{ day.day === view.selected ? heading : '' }}</span>
          </span>
        </h3>
        <span class="count figures shrink-0 text-meta text-ink-faint">
          {{ t('member.logCount', { count: entries.length }, entries.length) }}
        </span>
      </div>
      <div>
        <FriendsMemberBookLink
          v-for="entry in displayed"
          :key="entry.book.id"
          :data-book="entry.book.id"
          :book="entry.book"
          class="entry flex items-center gap-ms"
          data-testid="member.logBook"
        >
          <UiBookCover
            class="leaf-cover"
            decorative
            :title="entry.book.title"
            :authors="entry.book.authors"
            v-bind="coverImage(entry.book, 'sm', coverHosts)"
            :thumbhash="entry.book.coverThumbhash"
            :colors="entry.book.coverColors"
            size="sm"
          />
          <span class="name book-title text-ink">
            <span class="title truncate">{{ entry.book.title }}</span>
            <span
              v-if="entry.finished"
              class="finished-label"
              data-testid="member.logOutcome"
            >{{ t('status.finished') }}</span>
          </span>
          <span class="delta figures ml-auto shrink-0 text-right text-footnote">
            <span
              v-if="entry.amountText"
              data-testid="member.logAmount"
              :class="entry.back ? 'text-ink-faint' : 'text-accent-ink'"
            >{{ entry.amountText }}</span>
            <span
              v-if="entry.endText"
              data-testid="member.logEnd"
              :class="['end block text-meta text-ink-faint', entry.amountText && 'mt-xxs']"
            >{{ entry.endText }}</span>
          </span>
        </FriendsMemberBookLink>
        <p
          v-if="!displayed.length"
          class="quiet py-sheet-card text-ink-muted"
        >
          {{ t('member.logQuiet') }}
        </p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.reading-days {
  overflow-anchor: none;
}

.almanac {
  grid-template-columns: repeat(7, minmax(var(--size-touch), 1fr));
}

.day {
  border-radius: calc(var(--radius-md) - var(--stroke-rule));
  box-shadow: inset 0 0 0 var(--stroke-rule) transparent;
}

.day[aria-pressed='true'] {
  box-shadow: inset 0 0 0 var(--stroke-rule) color-mix(in srgb, var(--color-accent) 49%, transparent);
}

/* All seven stops size one cell, even when a translated date wraps. Only the selected one is DOM text. */
.date-stop {
  grid-area: 1 / 1;
  display: flex;
  align-items: center;
  transform: translateY(calc(var(--offset) * 100%));
}

.date-stop:empty::before {
  content: attr(data-label);
}

@media (prefers-reduced-motion: no-preference) {
  /* Same selected-state motion as Customization's tiles and swatches: the wash and ring ease in over
     `quick`, an outgoing day clears over `instant`, and a press scales the whole button. */
  .day {
    transition:
      background-color var(--duration-instant) var(--ease-standard),
      box-shadow var(--duration-instant) var(--ease-standard),
      transform var(--duration-instant) var(--ease-standard);
  }
  .day[aria-pressed='true'] {
    transition:
      background-color var(--duration-quick) var(--ease-standard),
      box-shadow var(--duration-quick) var(--ease-standard),
      transform var(--duration-instant) var(--ease-standard);
  }
  .day:active {
    transform: scale(0.97);
  }
  .date-stop {
    transition: transform var(--duration-standard) var(--ease-standard);
  }
}

.date {
  font-size: var(--text-body-large);
  line-height: var(--text-subhead--line-height);
}

.mini-shelf {
  --mini-width: calc(var(--size-cover-xxs) * 7 / 8);
  height: calc(var(--size-cover-sm) - var(--spacing-xxs));
  margin-top: calc(var(--spacing-xs) - var(--stroke-rule));
}

.mini-shelf:empty::after {
  content: '';
  width: var(--spacing-sm);
  height: var(--stroke-rule);
  background: var(--color-ink-ghost);
}

.mini-cover {
  /* UiBookCover sizes its frame from these slot vars; the shelf's cover is narrower than xs. */
  --book-cover-w: var(--mini-width) !important;
  --book-cover-h: calc(var(--mini-width) * 1.5) !important;
}

.mini-cover :deep([data-cover]) {
  border-radius: var(--spacing-xxs);
  box-shadow:
    0 var(--spacing-xxs) var(--spacing-grabber) color-mix(in srgb, var(--color-surface-stage) 60%, transparent),
    0 0 0 var(--stroke-rule) color-mix(in srgb, var(--color-surface-stage) 33%, transparent);
}

.mini-cover:first-child:not(:only-child) {
  transform: translateY(calc(-1 * var(--spacing-xxs))) rotate(-9deg);
}

/* Keep the two-cover footprint even on days with more books. */
.mini-cover + .mini-cover {
  margin-inline-start: calc((var(--mini-width) - var(--spacing-bar)) / var(--gaps) - var(--mini-width));
  transform: translateY(var(--spacing-xxs)) rotate(7deg);
}

.day-leaf {
  min-height: 197px;
  overflow: clip;
  padding-top: calc(var(--spacing-md) - var(--stroke-rule));
  background:
    radial-gradient(ellipse 180px 160px at 0 100%, color-mix(in srgb, var(--tint) 14%, transparent), transparent),
    var(--color-surface-raised);
  box-shadow: inset 0 var(--stroke-rule) var(--color-hairline), var(--shadow-float);
}

.leaf-label {
  padding-bottom: calc(var(--spacing-ms) - var(--stroke-rule));
}

.count {
  min-width: 9ch;
  text-align: end;
  line-height: var(--text-footnote--line-height);
}

.entry {
  min-height: calc(var(--spacing-xxxl) + var(--spacing-xs));
}

.entry + .entry {
  border-top: var(--stroke-rule) solid var(--color-hairline);
}

.leaf-cover {
  --leaf-width: calc(var(--size-cover-sm) - var(--spacing-xs));
  --book-cover-w: var(--leaf-width) !important;
  --book-cover-h: calc(var(--leaf-width) * 1.5) !important;
}

.name {
  flex: 1 1 auto;
  min-width: 0;
  padding-top: calc(var(--spacing-xs) - var(--stroke-rule));
  font-size: 1.125rem;
  line-height: var(--text-subhead--line-height);
}

.title {
  display: block;
  min-width: 0;
}

.finished-label {
  display: block;
  margin-top: 2px;
  font-family: var(--font-sans);
  font-size: 12px;
  font-weight: 400;
  line-height: 17px;
  color: var(--color-ink-muted);
}

.delta {
  line-height: var(--text-caption--line-height);
}

.end {
  line-height: var(--text-body);
}

.quiet {
  font-size: 0.875rem;
}

@media (prefers-reduced-motion: reduce) {
  .day,
  .date-stop,
  .entry {
    transition: none !important;
  }
  .day:active {
    transform: none;
  }
}

@media (max-width: 365px) {
  .reading-days {
    margin-inline: calc(-1 * var(--spacing-xs));
  }
}

@media (max-width: 344px) {
  .almanac {
    margin-inline: calc(-1 * (var(--spacing-bar) + var(--stroke-rule)));
  }

  .entry {
    gap: var(--spacing-sm);
  }
}
</style>
