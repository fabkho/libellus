import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  defaultMemberLogDay,
  memberLogAmountKey,
  memberLogDayTitles,
  memberLogDays,
  memberLogEndOf,
  memberLogEntryOf,
  memberLogRole,
  memberLogView,
} from '../app/data/memberProgress'
import type { MemberReadingLogRow, SocialBook } from '../app/data/socialShapes'
import { squash } from './support/source'

const COMPONENT = fileURLToPath(new URL('../app/components/friends/MemberReadingDays.vue', import.meta.url))
const source = readFileSync(COMPONENT, 'utf8')
const template = source.slice(source.indexOf('<template>'), source.lastIndexOf('</template>') + '</template>'.length)
const stripHtmlComments = (text: string) => {
  let out = ''
  let rest = text
  for (;;) {
    const start = rest.indexOf('<!--')
    if (start < 0) return out + rest
    const end = rest.indexOf('-->', start + 4)
    if (end < 0) return out + rest
    out += rest.slice(0, start)
    rest = rest.slice(end + 3)
  }
}
const noComments = (text: string) => stripHtmlComments(text).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
const code = noComments(source)
const templateCode = noComments(template)
const must = <T,>(value: T | null | undefined): T => {
  if (value == null) throw new Error('missing')
  return value
}

const book = (id: string, title = id): SocialBook => ({
  id,
  title,
  authors: [],
  year: null,
  coverUrl: null,
  coverThumbhash: null,
  coverColors: null,
  coverKey: null,
  coverWidths: null,
  manual: false,
  unverified: false,
})

const row = (day: string, over: Partial<MemberReadingLogRow> = {}, id = 'b1'): MemberReadingLogRow => ({
  day,
  book: book(id),
  startPage: 10,
  startPercent: null,
  endPage: 24,
  endPercent: null,
  total: 300,
  finished: false,
  ...over,
})

describe('the Days strip view: seven places, quiet days and selection', () => {
  const today = '2026-12-31'
  const rows = [
    row('2026-12-31', { startPage: 104, endPage: 128, total: 304 }, 'tide'),
    row('2026-12-31', { startPage: null, startPercent: 26, endPage: null, endPercent: 31, total: null }, 'night'),
    row('2026-12-30', { startPage: 164, endPage: 128 + 37, total: 304 }, 'wed'),
    row('2026-12-29', { startPage: 206, endPage: 200, total: 304 }, 'loss'),
    row('2026-12-27', { startPage: 63, endPage: 80, total: 340 }, 'sun'),
    row('2026-12-25', { startPage: 1, endPage: 4, total: 304 }, 'fri'),
    row('2026-12-24', { startPage: 1, endPage: 9, total: 304 }, 'too-old'),
    row('2027-01-02', { startPage: 1, endPage: 9, total: 304 }, 'future'),
  ]

  it('lists the last seven calendar dates ending today, oldest first, with quiet days empty', () => {
    const days = memberLogDays(rows, today)
    expect(days.map((day) => day.day)).toEqual([
      '2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31',
    ])
    expect(days.map((day) => day.role)).toEqual(['past', 'past', 'past', 'past', 'past', 'yesterday', 'today'])
    expect(days.map((day) => day.entries.length)).toEqual([1, 0, 1, 0, 1, 1, 2])
    expect(days.map((day) => day.day)).not.toContain('2026-12-24')
    expect(days.map((day) => day.day)).not.toContain('2027-01-02')
  })

  it('defaults to the newest busy day and opens its entries, newest day on the right', () => {
    const view = memberLogView(rows, today)
    expect(view.selected).toBe('2026-12-31')
    expect(view.entries.map((entry) => entry.book.id)).toEqual(['tide', 'night'])
    expect(view.hasActivity).toBe(true)
    expect(view.busyDays).toBe(5)
    expect(defaultMemberLogDay(memberLogDays(rows, today))).toBe('2026-12-31')
  })

  it('keeps a tapped earlier busy or quiet day selected, and falls back when it leaves the window', () => {
    expect(memberLogView(rows, today, '2026-12-27').entries.map((entry) => entry.book.id)).toEqual(['sun'])
    const quiet = memberLogView(rows, today, '2026-12-28')
    expect(quiet.selected).toBe('2026-12-28')
    expect(quiet.entries).toEqual([])
    expect(quiet.hasActivity).toBe(true)
    expect(memberLogView(rows, today, '2026-12-24').selected).toBe('2026-12-31')
    expect(memberLogView(rows, today, '2027-01-02').selected).toBe('2026-12-31')
    const onlyEarlier = memberLogView([row('2026-12-27')], today)
    expect(onlyEarlier.selected).toBe('2026-12-27')
  })

  it('has no activity when nothing moved in the window, so the component stays absent', () => {
    const quiet = memberLogView([row('2026-12-31', { startPage: 50, endPage: 50 }), row('2026-12-01')], today)
    expect(quiet.hasActivity).toBe(false)
    expect(quiet.busyDays).toBe(0)
    expect(quiet.entries).toEqual([])
    expect(quiet.selected).toBe('2026-12-31')
    expect(quiet.days).toHaveLength(7)
  })

  it('names days and lists the titles for accessible names, quiet days having none', () => {
    expect(memberLogRole('2026-12-31', today)).toBe('today')
    expect(memberLogRole('2026-12-30', today)).toBe('yesterday')
    expect(memberLogRole('2026-12-29', today)).toBe('past')
    const days = memberLogDays(rows, today)
    expect(memberLogDayTitles(must(days[6]))).toEqual(['tide', 'night'])
    expect(memberLogDayTitles(must(days[1]))).toEqual([])
    expect(memberLogDayTitles(must(memberLogDays([row('2026-12-31', {}, 'untitled')], today)[6]))).toEqual(['untitled'])
  })
})

describe('the Days strip rows: amounts, end positions and units', () => {
  it('uses pages with a total and percent without one, with the own log copy keys', () => {
    const pages = memberLogEntryOf(row('2026-12-31', { startPage: 104, endPage: 128, total: 304 }))
    const percent = memberLogEntryOf(row('2026-12-31', { startPage: null, startPercent: 26, endPage: null, endPercent: 31, total: null }))
    const loss = memberLogEntryOf(row('2026-12-31', { startPage: 206, endPage: 200, total: 304 }))
    const lossPercent = memberLogEntryOf(row('2026-12-31', { startPage: null, startPercent: 31, endPage: null, endPercent: 26, total: null }))
    if (!pages || !percent || !loss || !lossPercent) throw new Error('expected entries')
    expect(pages).toMatchObject({ amount: 24, size: 24, back: false, end: 128, unit: 'page' })
    expect(memberLogAmountKey(pages)).toBe('book.progress.gainPages')
    expect(memberLogEndOf(pages)).toEqual({ key: 'book.progress.logEnd', field: 'page', value: 128 })
    expect(percent).toMatchObject({ amount: 5, size: 5, back: false, end: 31, unit: 'percent' })
    expect(memberLogAmountKey(percent)).toBe('book.progress.gainPercent')
    expect(memberLogEndOf(percent)).toEqual({ key: 'book.progress.percent', field: 'percent', value: 31 })
    expect(loss).toMatchObject({ amount: -6, size: 6, back: true, end: 200, unit: 'page' })
    expect(memberLogAmountKey(loss)).toBe('book.progress.lossPages')
    expect(memberLogEndOf(loss)).toEqual({ key: 'book.progress.logEnd', field: 'page', value: 200 })
    expect(lossPercent).toMatchObject({ amount: -5, size: 5, back: true, end: 26, unit: 'percent' })
    expect(memberLogAmountKey(lossPercent)).toBe('book.progress.lossPercent')
  })

  it('keeps a finished finish-event row with no movement, marks it finished, and never invents an end', () => {
    const view = memberLogView([
      row('2026-12-31', { startPage: 135, endPage: 135, total: 300, finished: true }, 'done'),
      row('2026-12-31', { startPage: 10, endPage: 24, total: 300, finished: true }, 'moved'),
      row('2026-12-31', { startPage: null, startPercent: null, endPage: null, endPercent: null, total: 300, finished: true }, 'bare'),
      row('2026-12-31', { startPage: 50, endPage: 50, total: 300 }, 'quiet'),
    ], '2026-12-31')
    expect(view.entries.map((entry) => [entry.book.id, entry.amount, entry.end, entry.finished])).toEqual([
      ['done', 0, 135, true],
      ['moved', 14, 24, true],
      ['bare', 0, null, true],
    ])
    expect(view.busyDays).toBe(1)
    expect(view.hasActivity).toBe(true)
  })

  it('never mixes units per book, drops a row that moved nothing, and handles a missing end', () => {
    const rows = [
      row('2026-12-31', { startPage: 10, endPage: 34, total: 300 }, 'pages'),
      row('2026-12-31', { startPage: null, startPercent: 40, endPage: null, endPercent: 45, total: null }, 'percent'),
      row('2026-12-31', { startPage: 10, endPage: 10, total: 300 }, 'still'),
      row('2026-12-31', { startPercent: 10, endPercent: 20, startPage: null, endPage: null, total: 300 }, 'converted'),
    ]
    const view = memberLogView(rows, '2026-12-31')
    expect(view.entries.map((entry) => [entry.book.id, entry.unit, entry.amount])).toEqual([
      ['pages', 'page', 24],
      ['percent', 'percent', 5],
      ['converted', 'page', 30],
    ])
    const percent = must(view.entries.find((entry) => entry.book.id === 'percent'))
    expect(memberLogEndOf({ ...percent, end: null })).toBeNull()
  })
})

describe('MemberReadingDays source contract', () => {
  it('is presentational: rows and today in, no data loading, no page wiring, no writes', () => {
    expect(source).toMatch(/defineProps<\{[\s\S]*?rows:\s*readonly MemberReadingLogRow\[\][\s\S]*?today\?: string/)
    expect(code).not.toMatch(/\brpc\(|useBackend|createSocial|useReadingStore|ProgressSheet/)
    expect(code).not.toMatch(/update_progress|set_progress_day|delete_progress_day/)
    expect(code).not.toMatch(/logAdd|member\.logAll|member\.logTitle/)
    expect(templateCode).not.toMatch(/<h[12]\b/)
    expect(templateCode).not.toMatch(/<input\b|<textarea\b|contenteditable/)
    expect(templateCode).not.toMatch(/<NuxtLink\b|<BookLink\b|<a\s/)
    expect(templateCode.match(/<button\b/g) ?? []).toHaveLength(1)
  })

  it('draws the week shelf, leaf, rows, amounts and ends under the member.log test ids', () => {
    for (const id of ['member.log', 'member.logDay', 'member.logLeaf', 'member.logHeading', 'member.logBook', 'member.logAmount', 'member.logEnd', 'member.logOutcome']) {
      expect(source, id).toContain(`data-testid="${id}"`)
    }
    expect(templateCode).toMatch(/aria-controls="leafId"|:aria-controls="leafId"/)
    expect(templateCode).toContain(':aria-pressed="day.day === view.selected"')
    expect(templateCode).toContain('aria-live="polite"')
    expect(templateCode).toContain('aria-atomic="true"')
    expect(templateCode).toContain('role="group"')
    expect(templateCode).toContain(':aria-label="t(\'member.logDays\')"')
  })

  it('uses the F1 helpers and stays read-only: links only through FriendsMemberBookLink', () => {
    for (const helper of ['memberLogView(', 'memberLogRole(', 'memberLogDayTitles(', 'memberLogAmountKey(', 'memberLogEndOf(']) {
      expect(code, helper).toContain(helper)
    }
    expect(templateCode).toContain('<FriendsMemberBookLink')
    expect(templateCode).toContain(':book=')
    expect(code).toContain('shownBook(')
    expect(code).not.toMatch(/outcome|abandonReason|updatedAt|sessionId/)
  })

  it('renders the intended copy keys and no Show all / editing controls', () => {
    for (const key of ['member.logDays', 'member.logDay', 'member.logNoReading', 'member.logQuiet', 'member.logCount', 'status.finished']) {
      expect(code).toContain(key)
    }
    expect(templateCode).toContain('v-if="entry.finished"')
    expect(templateCode).toContain('v-if="entry.amountText"')
    expect(code).toContain("book.progress.dayLong")
    expect(code).toContain("common.today")
    expect(code).toContain("common.yesterday")
    expect(code).not.toContain('member.logAll')
  })

  it('handles keyboard arrows, uses a unique leaf id and is reduce-motion safe', () => {
    expect(code).toMatch(/ArrowLeft|ArrowRight|keydown\.left|keydown\.right/)
    expect(code).toContain('useId()')
    if (/\b(?:animation|transition)\s*:/.test(source)) expect(source).toContain('prefers-reduced-motion')
  })

  it('animates selection, the rolling date reel and only changed rows with reduced-motion fallbacks', () => {
    // Selected day: accent wash/ring ease in over quick, outgoing clears over instant, press scales.
    expect(source).toContain('.day[aria-pressed=\'true\']')
    expect(source).toContain('background-color var(--duration-quick) var(--ease-standard)')
    expect(source).toContain('box-shadow var(--duration-quick) var(--ease-standard)')
    expect(source).toContain('background-color var(--duration-instant) var(--ease-standard)')
    expect(source).toContain('transform: scale(0.97)')
    // Date heading: a clipped vertical reel of the seven week dates (Counter-style odometer), decorative under a static sr-only heading.
    expect(templateCode).toContain('class="date-reel')
    expect(templateCode).toContain('class="date-stop"')
    expect(templateCode).toContain(':style="{ \'--offset\': index - selectedIndex }"')
    expect(templateCode).toContain(':data-label="day.heading"')
    expect(templateCode).toContain('aria-hidden="true"')
    expect(templateCode).toContain('<span class="sr-only">{{ heading }}</span>')
    expect(source).toContain('transform: translateY(calc(var(--offset) * 100%))')
    expect(source).toContain('transition: transform var(--duration-standard) var(--ease-standard)')
    expect(source).toContain('.date-stop:empty::before')
    expect(source).not.toMatch(/rotateX|date-flip|flip-face/)
    // Detail rows: no TransitionGroup; keyed by Book id, departures fade/scale out before the keyed patch,
    // arrivals fade/scale in and the leaf height eases with them; a kept Book keeps its row element.
    expect(templateCode).not.toMatch(/<TransitionGroup|<Transition\b/)
    expect(templateCode).toContain(':key="entry.book.id"')
    expect(source).not.toContain('`${entry.book.id}-${index}`')
    expect(code).toContain('prefersReducedMotion')
    expect(code).toContain("id: 'log-row-leave'")
    expect(code).toContain("id: 'log-row-enter'")
    expect(code).toContain("durationToken('instant')")
    expect(code).toContain("easingToken('exit')")
    expect(code).toContain("durationToken('quick')")
    expect(code).toContain('scale(0.96)')
    expect(code).toContain('row.inert = true')
    expect(code).toContain('displayed.value = next')
    expect(source).not.toContain('log-row-move')
    // Motion only under no-preference; Reduce Motion has no transitions or press transform.
    expect(source).toContain('@media (prefers-reduced-motion: no-preference)')
    expect(source).toContain('@media (prefers-reduced-motion: reduce)')
    expect(source).toMatch(/\.day,\s*\n\s*\.date-stop,\s*\n\s*\.entry\s*\{\s*\n\s*transition: none !important/)
    expect(source).toMatch(/\.day:active\s*\{\s*\n\s*transform: none/)
  })

  it('gates on activity and keeps the leaf anchored to the day buttons', () => {
    expect(code).toMatch(/hasActivity/)
    expect(squash(templateCode)).toMatch(/v-if="view\.hasActivity"|v-show="view\.hasActivity"/)
  })
})
