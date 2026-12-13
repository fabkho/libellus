import { describe, expect, it } from 'vitest'
import { findPageRefs, pageRefSegments, type PageRef, type PageRefKind, type PageRefNumbers } from '@/utils/pageRefs'

/**
 * Page and line references (utils/pageRefs.ts): what the parser reads out of a body, and what it refuses to read.
 *
 * Two tables drive every assertion. `MATCHES` holds a body and the references it must yield; `REFUSALS` holds bodies
 * that must yield none — the false positives, which are the point of the module. Both are written as the member
 * writes: `S120: the sentence that struck me` is the owner's own example.
 *
 * Offsets are asserted against an independent search for each `raw` (`expectedOf`), never against numbers typed by
 * hand, and `RAW` and every reference must be exactly the body's own slice: that is what lets a renderer cut the
 * bubble's body around a chip. The round trip (`segments.map((s) => s.text).join('')` is the body, character for
 * character) runs over every body in both tables.
 */

type Numbers = { from: number; to?: number; next?: 'f' | 'ff' }
type Expected = { raw: string; kind: PageRefKind; page?: Numbers; line?: Numbers }

const numbers = (value: Numbers | undefined): PageRefNumbers | null => (value ? { from: value.from, to: value.to ?? null, next: value.next ?? null } : null)

/**
 * The refs a body is expected to hold, offsets included. Each `raw` is searched for after the previous one ended, so
 * the expected offsets are independent of the parser's own arithmetic.
 */
function expectedOf(input: string, refs: Expected[] = []): PageRef[] {
  let from = 0
  return refs.map((expected) => {
    const start = input.indexOf(expected.raw, from)
    if (start < 0) throw new Error(`the table's ${JSON.stringify(expected.raw)} is not in ${JSON.stringify(input)}`)
    from = start + expected.raw.length
    return { kind: expected.kind, page: numbers(expected.page), line: numbers(expected.line), raw: expected.raw, start, end: from }
  })
}

// ------------------------------------------------------------------ what is a reference

const MATCHES: { input: string; refs: Expected[] }[] = [
  // pages: S/P, either case, an optional dot after the marker
  { input: 'S120', refs: [{ raw: 'S120', kind: 'page', page: { from: 120 } }] },
  { input: 'S.120', refs: [{ raw: 'S.120', kind: 'page', page: { from: 120 } }] },
  { input: 's. 120', refs: [{ raw: 's. 120', kind: 'page', page: { from: 120 } }] },
  { input: 's120', refs: [{ raw: 's120', kind: 'page', page: { from: 120 } }] },
  { input: 'S 120', refs: [{ raw: 'S 120', kind: 'page', page: { from: 120 } }] },
  { input: 'P 120', refs: [{ raw: 'P 120', kind: 'page', page: { from: 120 } }] },
  { input: 'p.120', refs: [{ raw: 'p.120', kind: 'page', page: { from: 120 } }] },
  // ranges: any of the three dashes, and the academic f/ff
  { input: 'S120-125', refs: [{ raw: 'S120-125', kind: 'page-range', page: { from: 120, to: 125 } }] },
  { input: 'S120–125', refs: [{ raw: 'S120–125', kind: 'page-range', page: { from: 120, to: 125 } }] },
  { input: 'S120—125', refs: [{ raw: 'S120—125', kind: 'page-range', page: { from: 120, to: 125 } }] },
  { input: 'S. 120–125', refs: [{ raw: 'S. 120–125', kind: 'page-range', page: { from: 120, to: 125 } }] },
  { input: 'S120f', refs: [{ raw: 'S120f', kind: 'page-range', page: { from: 120, next: 'f' } }] },
  { input: 'S120ff', refs: [{ raw: 'S120ff', kind: 'page-range', page: { from: 120, next: 'ff' } }] },
  { input: 'S120ff.', refs: [{ raw: 'S120ff', kind: 'page-range', page: { from: 120, next: 'ff' } }] },
  // lines: L/Z, the same way
  { input: 'L21', refs: [{ raw: 'L21', kind: 'line', line: { from: 21 } }] },
  { input: 'l21', refs: [{ raw: 'l21', kind: 'line', line: { from: 21 } }] },
  { input: 'Z21', refs: [{ raw: 'Z21', kind: 'line', line: { from: 21 } }] },
  { input: 'z. 21', refs: [{ raw: 'z. 21', kind: 'line', line: { from: 21 } }] },
  { input: 'L. 21–25', refs: [{ raw: 'L. 21–25', kind: 'line-range', line: { from: 21, to: 25 } }] },
  { input: 'Z21ff', refs: [{ raw: 'Z21ff', kind: 'line-range', line: { from: 21, next: 'ff' } }] },
  // a page and a line, page first and no other order
  { input: 'S120 L21', refs: [{ raw: 'S120 L21', kind: 'page-line', page: { from: 120 }, line: { from: 21 } }] },
  { input: 'S. 120 Z. 21', refs: [{ raw: 'S. 120 Z. 21', kind: 'page-line', page: { from: 120 }, line: { from: 21 } }] },
  { input: 'S120 L21-25', refs: [{ raw: 'S120 L21-25', kind: 'page-line', page: { from: 120 }, line: { from: 21, to: 25 } }] },
  { input: 'S120ff L21', refs: [{ raw: 'S120ff L21', kind: 'page-line', page: { from: 120, next: 'ff' }, line: { from: 21 } }] },
  { input: 'S120 L21.', refs: [{ raw: 'S120 L21', kind: 'page-line', page: { from: 120 }, line: { from: 21 } }] },
  // in a sentence, where it actually happens
  { input: 'S120: the sentence that struck me', refs: [{ raw: 'S120', kind: 'page', page: { from: 120 } }] },
  { input: 'Auf S. 120 steht: „nein“.', refs: [{ raw: 'S. 120', kind: 'page', page: { from: 120 } }] },
  { input: '(S120)', refs: [{ raw: 'S120', kind: 'page', page: { from: 120 } }] },
  { input: 'Text\nS120', refs: [{ raw: 'S120', kind: 'page', page: { from: 120 } }] },
  { input: 'S120.', refs: [{ raw: 'S120', kind: 'page', page: { from: 120 } }] },
  { input: 'S120 f', refs: [{ raw: 'S120', kind: 'page', page: { from: 120 } }] },
  { input: 'S120 21 days later', refs: [{ raw: 'S120', kind: 'page', page: { from: 120 } }] },
  { input: 'S120 2024 war das', refs: [{ raw: 'S120', kind: 'page', page: { from: 120 } }] },
  { input: 'S120, S121 im selben Kapitel', refs: [
    { raw: 'S120', kind: 'page', page: { from: 120 } },
    { raw: 'S121', kind: 'page', page: { from: 121 } },
  ] },
  { input: 'S. 120 und S. 124', refs: [
    { raw: 'S. 120', kind: 'page', page: { from: 120 } },
    { raw: 'S. 124', kind: 'page', page: { from: 124 } },
  ] },
  // line then page is two references, never one page-line (that order does not exist)
  { input: 'L21 S120', refs: [
    { raw: 'L21', kind: 'line', line: { from: 21 } },
    { raw: 'S120', kind: 'page', page: { from: 120 } },
  ] },
  // no validation against the Book: he wrote it, the parser reads it
  { input: 'S0', refs: [{ raw: 'S0', kind: 'page', page: { from: 0 } }] },
  { input: 'S9999', refs: [{ raw: 'S9999', kind: 'page', page: { from: 9999 } }] },
  { input: 'S0120', refs: [{ raw: 'S0120', kind: 'page', page: { from: 120 } }] },
  // a dash with no second number is prose: the reference ends at its number
  { input: 'S120- the sentence', refs: [{ raw: 'S120', kind: 'page', page: { from: 120 } }] },
  { input: 'S120—the sentence', refs: [{ raw: 'S120', kind: 'page', page: { from: 120 } }] },
  // a body that starts with a reference has no text segment before it
  { input: 'S120 - S121', refs: [
    { raw: 'S120', kind: 'page', page: { from: 120 } },
    { raw: 'S121', kind: 'page', page: { from: 121 } },
  ] },
]

// ------------------------------------------------------------------ what is not a reference

const REFUSALS: string[] = [
  // a reference starts at a word boundary
  'BAS120',
  'as120',
  'PS120',
  // glued to a following letter: one unknown token, not a page and a letter
  'S120x',
  'S120F',
  'S120fff',
  // two references with nothing between them
  'S120S121',
  // thousands separators: S1 would be the wrong page of two
  'S1.200',
  'S1,200',
  'S1 200',
  // a five-digit run is no page of any Book
  'S12345',
  'S120-12345',
  // a marker with no number, and a number with no marker
  'S',
  'S.',
  'Vgl. S.',
  '120',
  // a dash instead of the first number
  'S-120',
  'S - 120',
  // percent is a progress mark, not a page
  'S12%',
  // markers the owner refused
  'Pos. 120',
  'Loc. 120',
  'Kap. 120',
  'K 120',
  'chapter 120',
  'Seite 120',
  // an initial in front of a number is the case the markers accept (below); an initial followed by a name is not
  'P. Smith schreibt',
]

const ALL = [...MATCHES.map(({ input }) => input), ...REFUSALS]

// ------------------------------------------------------------------ tests

describe('findPageRefs', () => {
  for (const { input, refs } of MATCHES) {
    it(`reads ${refs.map((ref) => ref.raw).join(', ')} out of ${JSON.stringify(input)}`, () => {
      const found = findPageRefs(input)
      expect(found).toEqual(expectedOf(input, refs))
      for (const ref of found) {
        expect(input.slice(ref.start, ref.end)).toBe(ref.raw)
        expect(ref.end - ref.start).toBe(ref.raw.length)
      }
    })
  }

  for (const input of REFUSALS) {
    it(`reads nothing out of ${JSON.stringify(input)}`, () => {
      expect(findPageRefs(input)).toEqual([])
    })
  }

  it('holds no translated words: a reference carries numbers and its own text, nothing else', () => {
    const [ref] = findPageRefs('S. 120 Z. 21')
    expect(Object.keys(ref ?? {}).sort()).toEqual(['end', 'kind', 'line', 'page', 'raw', 'start'])
  })

  it('finds the same references when the body is repeated around them', () => {
    const body = 'Notiz: S120 L21, dann S. 300–305 und zuletzt L7.'
    expect(findPageRefs(body).map((ref) => ref.raw)).toEqual(['S120 L21', 'S. 300–305', 'L7'])
  })
})

describe('pageRefSegments', () => {
  for (const input of ALL) {
    it(`round-trips ${JSON.stringify(input)} into text and references`, () => {
      const segments = pageRefSegments(input)
      expect(segments.map((segment) => segment.text).join('')).toBe(input)
      let at = 0
      segments.forEach((segment, index) => {
        expect(segment.start).toBe(at)
        expect(segment.text).toBe(input.slice(segment.start, segment.end))
        // Alternating: no two references and no two texts side by side.
        if (index > 0) expect(segment.kind).not.toBe(segments[index - 1]?.kind)
        at = segment.end
      })
      expect(at).toBe(input.length)
      if (findPageRefs(input).length === 0) expect(segments).toEqual([{ kind: 'text', text: input, start: 0, end: input.length }])
    })
  }

  it("leaves the owner's sentence untouched after the reference", () => {
    const body = 'S120: the sentence that struck me'
    expect(pageRefSegments(body)).toEqual([
      { kind: 'ref', text: 'S120', start: 0, end: 4, ref: { kind: 'page', page: { from: 120, to: null, next: null }, line: null, raw: 'S120', start: 0, end: 4 } },
      { kind: 'text', text: ': the sentence that struck me', start: 4, end: 33 },
    ])
  })

  it('is one text segment for an empty body', () => {
    expect(pageRefSegments('')).toEqual([{ kind: 'text', text: '', start: 0, end: 0 }])
  })

  it('is one segment for a body that is only a reference', () => {
    expect(pageRefSegments('S. 120–125')).toEqual([
      { kind: 'ref', text: 'S. 120–125', start: 0, end: 10, ref: { kind: 'page-range', page: { from: 120, to: 125, next: null }, line: null, raw: 'S. 120–125', start: 0, end: 10 } },
    ])
  })
})
