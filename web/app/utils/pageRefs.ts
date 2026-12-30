/**
 * Page and line references in what a member writes: `S120`, `S. 120–125`, `P 120`, `S120 L21` (markers, refusals
 * and renderer slices: docs/plans/page-refs.md). Parser only: returns offsets and numbers, never words; wording is
 * i18n's and nothing here is translated. A note's body stays the source of truth, parsed while drawing; knows
 * nothing of the Book and validates no page count. Pure: plain strings in, plain data out (no store, i18n, fetch or
 * component).
 * @see docs/plans/page-refs.md
 */

/** How a reference is written: one page, one line, one range of either, or a page with a line. */
export type PageRefKind = 'page' | 'page-range' | 'line' | 'line-range' | 'page-line'

/**
 * The numbers of one half of a reference (its page, or its line), as written:
 * - `from` — the number (`0120` is 120);
 * - `to` — the upper bound of an explicit range (`S120–125`), else null;
 * - `next` — the academic suffix as written, `f` (this and the next) or `ff` (this and the following ones), else
 *   null. It is kept as written rather than counted out: how many pages `ff` means is the renderer's arithmetic,
 *   and what he wrote is what the chip should say.
 */
export type PageRefNumbers = {
  from: number
  to: number | null
  next: 'f' | 'ff' | null
}

/**
 * One reference. `kind` is `page`/`line` for a single number, `page-range`/`line-range` for a range or an `f`/`ff`
 * suffix, and `page-line` whenever both halves are there (a range inside it is read from `page`/`line`). `raw` is
 * the exact text matched, `start`/`end` are the offsets into the body, `end` exclusive, so `body.slice(start, end)`
 * is `raw` and a renderer can cut the body around it.
 */
export type PageRef = {
  kind: PageRefKind
  page: PageRefNumbers | null
  line: PageRefNumbers | null
  raw: string
  start: number
  end: number
}

/**
 * A body cut into what a chip is and what is text, in order: what a bubble maps over. `text` is always the body's
 * own characters for that stretch (for a reference, its `raw`), so `segments.map((s) => s.text).join('')` is the
 * body, character for character, and a body with no reference is one text segment (an empty body too).
 */
export type Segment =
  | { kind: 'text'; text: string; start: number; end: number }
  | { kind: 'ref'; text: string; ref: PageRef; start: number; end: number }

/** The two markers that carry a page, and the two that carry a line, lower-cased. */
const MARKERS: Record<string, 'page' | 'line'> = { s: 'page', p: 'page', l: 'line', z: 'line' }

/** Every dash a range may be written with: hyphen-minus, en dash, em dash. */
const DASHES = '-–—'

/** What a marker may not be glued to on its left: a letter, a digit or a combining mark. */
const WORD_CHAR = /[\p{L}\p{N}\p{M}]/u

/** A page or line number is at most four digits; a five-digit run is no page of any Book. */
const MAX_DIGITS = 4

/** Between the marker (and its dot) and the number, and between a page and its line: spaces only, never a newline. */
const isSpace = (char: string): boolean => char === ' ' || char === '\t' || char === '\u00A0'

const isDigit = (char: string): boolean => char >= '0' && char <= '9'

/** Whether half a reference carries more than one number: an explicit range, or an `f`/`ff` suffix. */
const ranged = (numbers: PageRefNumbers): boolean => numbers.to !== null || numbers.next !== null

/** One half of a reference as read: which marker it is, its numbers, and where it ends. */
type Part = { marker: 'page' | 'line'; numbers: PageRefNumbers; end: number }

/**
 * Reads one marker and its numbers at `at` (`S. 120–125`, `L21ff`), or null when there is no reference there.
 * The digits of a range are not re-read with a marker of their own: `S120–125` is one range, `S120–S125` is not.
 */
function readPart(text: string, at: number): Part | null {
  const marker = MARKERS[text.charAt(at).toLowerCase()]
  if (!marker) return null
  let i = at + 1
  if (text.charAt(i) === '.') i++
  while (isSpace(text.charAt(i))) i++
  const digitsAt = i
  while (isDigit(text.charAt(i))) i++
  const digits = i - digitsAt
  if (digits === 0 || digits > MAX_DIGITS) return null
  const from = Number(text.slice(digitsAt, i))

  if (DASHES.includes(text.charAt(i))) {
    const upperAt = i + 1
    let upper = upperAt
    while (isDigit(text.charAt(upper))) upper++
    const upperDigits = upper - upperAt
    // A dash with no number after it is prose (or a range still being typed): the reference ends at its number and
    // the dash stays text. A five-digit upper bound is no page, so the whole thing is refused.
    if (upperDigits === 0) return { marker, numbers: { from, to: null, next: null }, end: i }
    if (upperDigits > MAX_DIGITS) return null
    return { marker, numbers: { from, to: Number(text.slice(upperAt, upper)), next: null }, end: upper }
  }

  if (text.startsWith('ff', i)) return { marker, numbers: { from, to: null, next: 'ff' }, end: i + 2 }
  if (text.charAt(i) === 'f') return { marker, numbers: { from, to: null, next: 'f' }, end: i + 1 }

  return { marker, numbers: { from, to: null, next: null }, end: i }
}

/**
 * Whether the text right after a reference at `end` makes it no reference: a glued letter or digit (`S120x`,
 * `S120S121`), a separator and more digits (`S1.200`, `S1,200`), a percent sign (`S12%`), or a space and a
 * three-digit group (`S1 200`, a thousands separator). Read the module comment for why each is refused.
 */
function glued(text: string, end: number): boolean {
  const next = text.charAt(end)
  if (next === '') return false
  if (WORD_CHAR.test(next)) return true
  if ((next === '.' || next === ',') && isDigit(text.charAt(end + 1))) return true
  if (next === '%') return true
  if (!isSpace(next)) return false
  let i = end
  while (isSpace(text.charAt(i))) i++
  let digitRuns = i
  while (isDigit(text.charAt(digitRuns))) digitRuns++
  return digitRuns - i === 3
}

/** A reference at `at`, page with an optional line joined by spaces, or null. */
function readRef(text: string, at: number): PageRef | null {
  const first = readPart(text, at)
  if (!first) return null
  let second: Part | null = null
  if (first.marker === 'page') {
    let i = first.end
    while (isSpace(text.charAt(i))) i++
    if (i > first.end) {
      const line = readPart(text, i)
      if (line?.marker === 'line') second = line
    }
  }
  const end = second?.end ?? first.end
  if (glued(text, end)) return null

  const page = first.marker === 'page' ? first.numbers : null
  const line = first.marker === 'line' ? first.numbers : (second?.numbers ?? null)
  const kind: PageRefKind = first.marker === 'line'
    ? (ranged(first.numbers) ? 'line-range' : 'line')
    : second
      ? 'page-line'
      : (ranged(first.numbers) ? 'page-range' : 'page')

  return { kind, page, line, raw: text.slice(at, end), start: at, end }
}

/**
 * Every reference in a body, in order. Offsets are into `text` as given, `end` exclusive.
 */
export function findPageRefs(text: string): PageRef[] {
  const refs: PageRef[] = []
  const marker = /[SsPpLlZz]/g
  let match: RegExpExecArray | null
  while ((match = marker.exec(text)) !== null) {
    const at = match.index
    if (at > 0 && WORD_CHAR.test(text.charAt(at - 1))) continue
    const ref = readRef(text, at)
    if (!ref) continue
    refs.push(ref)
    // The search resumes after the reference, so the `S` of `S121` inside `S120 S121` is never read twice.
    marker.lastIndex = ref.end
  }
  return refs
}

/**
 * A body as alternating text and references, in order: what the bubble maps over. A body with no reference is one
 * text segment, so a renderer draws the same thing it drew before.
 */
export function pageRefSegments(text: string): Segment[] {
  const segments: Segment[] = []
  let last = 0
  for (const ref of findPageRefs(text)) {
    if (ref.start > last) segments.push({ kind: 'text', text: text.slice(last, ref.start), start: last, end: ref.start })
    segments.push({ kind: 'ref', text: ref.raw, ref, start: ref.start, end: ref.end })
    last = ref.end
  }
  if (last < text.length || segments.length === 0) segments.push({ kind: 'text', text: text.slice(last), start: last, end: text.length })
  return segments
}
