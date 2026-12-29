import type { LibraryEntry } from '~/data/library'
import { pageCountOf, progressOf } from '~/data/progress'
import {
  dailyAmounts,
  daysLeftOf,
  lastTimeOf,
  paceOf,
  progressShownOf,
  readingLogOf,
  unitOf,
  valueIn,
  type DayAmount,
  type ProgressShown,
} from '~/data/progressDays'
import { useProgressDaysStore } from '~/stores/progressDays'
import { daysBetween, isoDay, parseDay } from '~/utils/dates'
import { dateFormat } from '~/utils/intl'

/**
 * A read's progress by day for a screen (issue #68): asks for the days of the
 * entry's read (stores/progressDays.ts) and works out what Home's card and the
 * book page show from them (data/progressDays.ts): the last days' amounts, the
 * pace, the days to go, "Last time", the reading log and the read so far, in
 * the read's unit, with the words for them. `loaded` is false until the days
 * are in (offline, possibly never): the screens then show what they did before.
 */
export function useReadingDays(entry: () => LibraryEntry | null) {
  const { t, n, locale } = useI18n()
  const { formatDay } = useDays()
  const store = useProgressDaysStore()

  const sessionId = computed(() => entry()?.latestSession?.id ?? null)
  watchEffect(() => store.want(sessionId.value))

  const days = computed(() => (sessionId.value ? (store.shown[sessionId.value] ?? null) : null))
  const loaded = computed(() => days.value !== null)
  const loading = computed(() => !!sessionId.value && store.loading.has(sessionId.value))
  /** The read's days are being asked for again after a save or Undo. */
  const refreshing = computed(() => (sessionId.value ? store.refreshing[sessionId.value] === true : false))
  const pageCount = computed(() => {
    const now = entry()
    return now ? pageCountOf(now) : null
  })
  const unit = computed(() => unitOf(pageCount.value))
  /** Where the read is and where it ends, in its unit. */
  const position = computed(() => valueIn(progressOf(entry()?.latestSession), unit.value, pageCount.value) ?? 0)
  const end = computed(() => pageCount.value ?? 100)
  const atEnd = computed(() => position.value >= end.value)

  /**
   * What the book page shows of this read (`progressShownOf`). While a save's
   * answer is on its way it keeps what it showed, so the first save brings the
   * figures and the chart in one go, not the figures and then the chart.
   */
  const shown = ref<ProgressShown>(progressShownOf(progressOf(entry()?.latestSession), days.value))
  watchEffect(() => {
    const now = progressShownOf(progressOf(entry()?.latestSession), days.value)
    if (!refreshing.value) shown.value = now
  })

  const today = () => isoDay()
  const amounts = (count: number): DayAmount[] => dailyAmounts(days.value ?? [], today(), count, pageCount.value)
  /** Whether the read has any day that read something. */
  const hasHistory = computed(() => (days.value ?? []).length > 0)
  const pace = computed(() => paceOf(days.value ?? [], today(), pageCount.value))
  const daysLeft = computed(() => daysLeftOf(pace.value, position.value, end.value))
  const lastTime = computed(() => lastTimeOf(days.value ?? [], today(), pageCount.value))
  const log = computed(() => readingLogOf(days.value ?? [], pageCount.value))
  // ------------------------------------------------------------------ words

  /** "Today", "Yesterday", "Fri" within the week, else "3 Oct". */
  function dayWords(day: string): string {
    const ago = daysBetween(day, today())
    if (ago === 0) return t('book.progress.dayToday')
    if (ago === 1) return t('book.progress.dayYesterday')
    if (ago > 1 && ago < 7) return dateFormat(locale.value, { weekday: 'short' }).format(parseDay(day))
    return formatDay(day)
  }
  /** `dayWords` inside a sentence: "today" and "yesterday" in lower case, the rest as it is. */
  function dayWordsInline(day: string): string {
    const ago = daysBetween(day, today())
    if (ago === 0) return t('book.progress.dayTodayInline')
    if (ago === 1) return t('book.progress.dayYesterdayInline')
    return dayWords(day)
  }
  /** "24 pages", "5 %". */
  const amountWords = (amount: number) =>
    unit.value === 'page' ? t('book.progress.amountPages', { count: n(amount) }, amount) : t('book.progress.amountPercent', { count: amount })
  return {
    days,
    loaded,
    loading,
    shown,
    hasHistory,
    pageCount,
    unit,
    position,
    end,
    atEnd,
    amounts,
    pace,
    daysLeft,
    lastTime,
    log,
    dayWords,
    dayWordsInline,
    amountWords,
  }
}

/** The view a screen reads for one active read (one per detail body, shared by its progress pieces). */
export type ReadingDays = ReturnType<typeof useReadingDays>
