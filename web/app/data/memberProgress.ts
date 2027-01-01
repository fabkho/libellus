import type { MemberProgress, MemberReadingLogRow, SocialBook } from './socialShapes'
import { MEMBER_LOG_DAYS } from './socialShapes'
import { progressFraction, progressPercentOf, progressReachedEnd, type ProgressMode, type ProgressValue } from './progress'
import { amountOf, dayFromRow, progressStarted, unitOf, valueIn, type ProgressDay } from './progressDays'
import { addDays, daysBetween } from '../utils/dates'

/**
 * A friend's read-only progress and recent reading log (docs/plans/friends-social-progress-follows.md §3.1–3.2, §4):
 * pure helpers shared by the profile's read-only Accordion preview and the Days week-strip log, so the screens
 * only draw. The rules for a day's movement, its unit and where a read ended are `data/progressDays.ts`'s and
 * `data/progress.ts`'s, reused here rather than forked; `today` is always the caller's (`isoDay()`).
 */

/** How an open read's `{page, percent, total}` stands, in the shape Home's progress pieces take. */
export type MemberProgressView = {
  value: ProgressValue | null
  pageCount: number | null
  /** 0–1, for the bar. */
  fraction: number
  /** Whole percent when it can be known, else null. */
  percent: number | null
  atEnd: boolean
  started: boolean
}

export function memberProgressValue(progress: MemberProgress | null | undefined): ProgressValue | null {
  if (!progress) return null
  if (progress.page !== null) return { page: progress.page }
  if (progress.percent !== null) return { percent: progress.percent }
  return null
}

export function memberProgressPageCount(progress: MemberProgress | null | undefined): number | null {
  return progress?.total ?? null
}

/**
 * A profile reading entry's `progress` as Home's presentational pieces read a read: the stored value (or none
 * when untracked / her switch is off / an older server sent none) and the effective page count (`total`).
 */
export function memberProgressOf(progress: MemberProgress | null | undefined): MemberProgressView {
  const value = memberProgressValue(progress)
  const pageCount = memberProgressPageCount(progress)
  return {
    value,
    pageCount,
    fraction: progressFraction(value, pageCount),
    percent: progressPercentOf(value, pageCount),
    atEnd: progressReachedEnd(value, pageCount),
    started: progressStarted(value),
  }
}

// ------------------------------------------------------------- the reading log's Days week strip

/** A log row as the screen draws it: its Book, movement and end position in the read's unit. */
export type MemberLogEntry = {
  day: string
  book: SocialBook
  amount: number
  /** The amount without its sign, for the copy ("−6" is `back` with size 6). */
  size: number
  /** The day went back (a correction or re-read): shown as a quiet negative. */
  back: boolean
  /** Where the read ended that day, in `unit`; null when it cannot be told or there is no progress value. */
  end: number | null
  unit: ProgressMode
  /** True for a finished read: a progress day of it or its finish-day event (which may have no movement). */
  finished: boolean
}

/** Today, yesterday, or an earlier date in the seven-place strip. */
export type MemberLogDayRole = 'today' | 'yesterday' | 'past'

/** One date of the strip: every date of the window, with its Books that moved (empty on a quiet day). */
export type MemberLogDay = {
  day: string
  role: MemberLogDayRole
  entries: MemberLogEntry[]
}

export type MemberLogView = {
  /** The last `count` dates up to `today`, oldest first (left to right). */
  days: MemberLogDay[]
  /** The date whose detail shows: `selected` when it is in the window, else the newest busy day (or today). */
  selected: string
  /** That date's entries. */
  entries: MemberLogEntry[]
  hasActivity: boolean
  busyDays: number
}

/** A `member_reading_log` row as `progressDays` reads a day: the snake_case row `dayFromRow` takes. */
export function memberProgressDayOf(row: MemberReadingLogRow): ProgressDay {
  return dayFromRow({
    session_id: '',
    day: row.day,
    start_page: row.startPage,
    start_percent: row.startPercent,
    end_page: row.endPage,
    end_percent: row.endPercent,
  })
}

/**
 * One log row as the Days strip's line, with the existing day rules (`amountOf`, `valueIn`): pages when the
 * read has a `total`, else percent; a row that moved nothing (0, or a page with no total it cannot convert)
 * is left out, as the owner's own log leaves it out — except a finished row, which is kept even at 0 so a
 * finish-day event shows in the log. A finish-day event without a progress value has no end (never `p. 0`).
 * Null when there is nothing to draw.
 */
export function memberLogEntryOf(row: MemberReadingLogRow): MemberLogEntry | null {
  const day = memberProgressDayOf(row)
  const unit = unitOf(row.total)
  const amount = amountOf(day, row.total)
  const finished = row.finished === true
  if (amount === 0 && !finished) return null
  const hasEnd = row.endPage != null || row.endPercent != null
  return {
    day: row.day,
    book: row.book,
    amount,
    size: Math.abs(amount),
    back: amount < 0,
    end: hasEnd ? valueIn(day.end, unit, row.total) : null,
    unit,
    finished,
  }
}

export function memberLogRole(day: string, today: string): MemberLogDayRole {
  const ago = daysBetween(day, today)
  if (ago === 0) return 'today'
  if (ago === 1) return 'yesterday'
  return 'past'
}

/**
 * The seven calendar dates ending on `today`, oldest first, each with the Books that moved on it (`[]` on a
 * quiet day). Rows outside the window are ignored; within a day the server's order is kept.
 */
export function memberLogDays(rows: readonly MemberReadingLogRow[], today: string, count = MEMBER_LOG_DAYS): MemberLogDay[] {
  const length = Math.max(0, count)
  const dates = Array.from({ length }, (_, index) => addDays(today, index - (length - 1)))
  const inWindow = new Set(dates)
  const grouped = new Map<string, MemberLogEntry[]>()
  for (const row of rows) {
    if (!inWindow.has(row.day)) continue
    const entry = memberLogEntryOf(row)
    if (!entry) continue
    const held = grouped.get(row.day)
    if (held) held.push(entry)
    else grouped.set(row.day, [entry])
  }
  return dates.map((day) => ({ day, role: memberLogRole(day, today), entries: grouped.get(day) ?? [] }))
}

/** The date the detail opens on: the newest day with activity, else today (the strip's newest date). */
export function defaultMemberLogDay(days: readonly MemberLogDay[]): string {
  for (let index = days.length - 1; index >= 0; index -= 1) {
    const day = days[index]
    if (day && day.entries.length > 0) return day.day
  }
  const last = days.at(-1)
  return last?.day ?? ''
}

/** The week and one selected date's detail: tapping a quiet date keeps it selected with no entries. */
export function memberLogView(
  rows: readonly MemberReadingLogRow[],
  today: string,
  selected: string | null = null,
  count = MEMBER_LOG_DAYS,
): MemberLogView {
  const days = memberLogDays(rows, today, count)
  const fallback = defaultMemberLogDay(days)
  const chosen = selected && days.some((day) => day.day === selected) ? selected : fallback
  const entries = days.find((day) => day.day === chosen)?.entries ?? []
  const busyDays = days.filter((day) => day.entries.length > 0).length
  return { days, selected: chosen, entries, hasActivity: busyDays > 0, busyDays }
}

/** The titles on a strip date, for its accessible name (empty on a quiet day). */
export function memberLogDayTitles(day: MemberLogDay): string[] {
  return day.entries.map((entry) => entry.book.title).filter((title) => title.length > 0)
}

export type MemberLogAmountKey =
  | 'book.progress.gainPages'
  | 'book.progress.gainPercent'
  | 'book.progress.lossPages'
  | 'book.progress.lossPercent'

/** The copy key for a line's movement (`book.progress.*`, as the owner's reading log words it). */
export function memberLogAmountKey(entry: Pick<MemberLogEntry, 'back' | 'unit'>): MemberLogAmountKey {
  if (entry.unit === 'page') return entry.back ? 'book.progress.lossPages' : 'book.progress.gainPages'
  return entry.back ? 'book.progress.lossPercent' : 'book.progress.gainPercent'
}

/** Where a line ends, as the copy key and value (`p. 212` or `44 %`); null without an end. */
export function memberLogEndOf(
  entry: Pick<MemberLogEntry, 'end' | 'unit'>,
): { key: 'book.progress.logEnd' | 'book.progress.percent'; field: 'page' | 'percent'; value: number } | null {
  if (entry.end === null) return null
  return entry.unit === 'page'
    ? { key: 'book.progress.logEnd', field: 'page', value: entry.end }
    : { key: 'book.progress.percent', field: 'percent', value: entry.end }
}
