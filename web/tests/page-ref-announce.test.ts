import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { findPageRefs } from '@/utils/pageRefs'
import { pageRefNames, pageRefSetChanged, type PageRefWords } from '@/utils/pageRefAnnounce'

/**
 * The preview strip's announcement (utils/pageRefAnnounce.ts; components/notes/PageRefStrip.vue; docs/plans/page-refs.md, slice 2): the
 * "did the set of references change" decision that keeps a screen reader from being spoken to per keystroke, and the words it is spoken
 * in.
 *
 * The decision is pure (`findPageRefs` in, a boolean out), so it is tested here in plain Node — no browser, no component, no timer. The
 * debounce that calls it lives in the strip and is the browser's business (`e2e/notes-page-ref-strip.spec.ts` sees one announcement for
 * a whole typed reference); what is pinned here is that the decision answers **no** for anything but the set of references itself
 * changing, and **yes** for one arriving, one leaving, or one turning into other words.
 *
 * The names are checked against both locales' own `notes.pageRef.*` strings, filled here, so the announcement says exactly what the chip's
 * `aria-label` says (PageRef.vue words them from the same keys): the two can never drift apart without this file noticing.
 */

const refs = (text: string) => findPageRefs(text)

// ------------------------------------------------------------------ did the set change

describe('whether the set of references changed', () => {
  it('says nothing for the same set in a different order', () => {
    expect(pageRefSetChanged(refs('S. 120 and S. 50'), refs('S. 50 and S. 120'))).toBe(false)
    expect(pageRefSetChanged(refs('S. 120, S. 50 and L3'), refs('L3, S. 50 and S. 120'))).toBe(false)
  })

  it('says nothing when only the surrounding text moved the references about', () => {
    // Same words, new offsets: the draft changed, the references did not.
    expect(pageRefSetChanged(refs('S. 120: the sentence'), refs('a far longer sentence before it S. 120'))).toBe(false)
    expect(pageRefSetChanged(refs('S. 120'), refs('S. 120 and then the rest of the note'))).toBe(false)
  })

  it('says nothing when the same page is re-spelled the way it is said', () => {
    // `S. 120`, `S120` and `s. 120` all say "page 120": the member re-typing the marker is nothing new to hear.
    expect(pageRefSetChanged(refs('S. 120'), refs('S120'))).toBe(false)
    expect(pageRefSetChanged(refs('S. 120'), refs('s. 120'))).toBe(false)
    expect(pageRefSetChanged(refs('S. 120–125'), refs('S120-125'))).toBe(false)
  })

  it('says nothing for a second copy of a reference already said', () => {
    // A set is a set: what is said of `S120 S120` is one "page 120", so the second copy adds nothing to hear.
    expect(pageRefSetChanged(refs('S120'), refs('S120 S120'))).toBe(false)
  })

  it('announces once for a new reference', () => {
    expect(pageRefSetChanged(refs('S. 120'), refs('S. 120 and S. 50'))).toBe(true)
    expect(pageRefSetChanged(refs('S. 120'), refs('S. 120 Z. 21'))).toBe(true)
  })

  it('announces once when a reference is removed', () => {
    expect(pageRefSetChanged(refs('S. 120 and S. 50'), refs('S. 120'))).toBe(true)
  })

  it('announces once when the last reference is removed', () => {
    expect(pageRefSetChanged(refs('S. 120'), refs('nothing left'))).toBe(true)
    expect(pageRefSetChanged(refs('S. 120'), [])).toBe(true)
  })

  it('announces when the words of a reference change', () => {
    // Completing `S. 1` to `S. 120` is a different page said; the strip's debounce is what keeps it to one announcement.
    expect(pageRefSetChanged(refs('S. 1'), refs('S. 120'))).toBe(true)
    // "page 120 and the next" is not "page 120", and "page 120, line 21" is not "page 120".
    expect(pageRefSetChanged(refs('S. 120'), refs('S. 120f'))).toBe(true)
    expect(pageRefSetChanged(refs('S. 120'), refs('S. 120 Z. 21'))).toBe(true)
    expect(pageRefSetChanged(refs('S. 120–125'), refs('S. 120–130'))).toBe(true)
  })

  it('says nothing while there is nothing to say', () => {
    expect(pageRefSetChanged([], [])).toBe(false)
    expect(pageRefSetChanged(refs('no reference here'), refs('nor here either'))).toBe(false)
  })
})

// ------------------------------------------------------------------ the words

const KEY = /^notes\.pageRef\.(\w+)$/

/** A `t` that reads one locale's `notes.pageRef.*` and fills its placeholders, the way vue-i18n words a name. */
function wordsOf(locale: string): PageRefWords {
  const messages = JSON.parse(readFileSync(new URL(`../i18n/locales/${locale}.json`, import.meta.url), 'utf8')) as {
    notes: { pageRef: Record<string, string> }
  }
  return (key, params) => {
    const found = messages.notes.pageRef[KEY.exec(key)?.[1] ?? '']
    if (found === undefined) throw new Error(`no such name: ${key}`)
    return found.replace(/\{(\w+)\}/g, (whole, name: string) => String(params?.[name] ?? whole))
  }
}

/**
 * The references of every name there is: one reference per `notes.pageRef.*` key, written as the owner writes them. The names a test
 * expects are the locale's own strings filled here — never a sentence typed in this file.
 */
const NAMED: { body: string; params: Record<string, number>; key: string }[] = [
  { body: 'S120', params: { n: 120 }, key: 'page' },
  { body: 'S. 120–125', params: { from: 120, to: 125 }, key: 'pages' },
  { body: 'S120f', params: { n: 120 }, key: 'pageNext' },
  { body: 'S120ff', params: { n: 120 }, key: 'pageNextMany' },
  { body: 'L21', params: { n: 21 }, key: 'line' },
  { body: 'L21–25', params: { from: 21, to: 25 }, key: 'lines' },
  { body: 'L21f', params: { n: 21 }, key: 'lineNext' },
  { body: 'L21ff', params: { n: 21 }, key: 'lineNextMany' },
]

describe('the names of the set', () => {
  for (const locale of ['en', 'de']) {
    it(`are the chip’s own aria-label words in ${locale}, key for key`, () => {
      const words = wordsOf(locale)
      for (const { body, params, key } of NAMED) {
        expect(pageRefNames(refs(body), words), `${locale} ${body}`).toEqual([words(`notes.pageRef.${key}`, params)])
      }
      // A page and a line is one reference named from both halves ("page 120, line 21"), the combination's key its own.
      const both = refs('S. 120 Z. 21')
      const half = (key: string, params: Record<string, number>) => words(`notes.pageRef.${key}`, params)
      expect(pageRefNames(both, words)).toEqual([
        words('notes.pageRef.pageAndLine', { page: half('page', { n: 120 }), line: half('line', { n: 21 }) }),
      ])
    })
  }

  it('say one name per identity, in the draft’s order', () => {
    const words = wordsOf('en')
    // `S120` and `S. 120` are the same page said twice: one name. What stands first is said first.
    expect(pageRefNames(refs('S. 50 S120 S. 120'), words)).toEqual([words('notes.pageRef.page', { n: 50 }), words('notes.pageRef.page', { n: 120 })])
    expect(pageRefNames([], words)).toEqual([])
  })

  it('use the same nine keys the chip’s aria-label uses, and no others', () => {
    // PageRef.vue words its label from exactly these; the util says the announcement's names from the same ones. If one side grows a
    // key the other must too, or the strip starts calling a reference by a name the chip does not use.
    const source = (path: string) => readFileSync(new URL(`../app/${path}`, import.meta.url), 'utf8')
    const keysOf = (code: string) => [...new Set([...code.matchAll(/'notes\.pageRef\.(\w+)'/g)].map((match) => match[1] ?? ''))].sort()
    const chip = keysOf(source('components/notes/PageRef.vue'))
    const announce = keysOf(source('utils/pageRefAnnounce.ts'))
    expect(announce).toEqual(chip)
    expect(chip).toEqual(['line', 'lineNext', 'lineNextMany', 'lines', 'page', 'pageAndLine', 'pageNext', 'pageNextMany', 'pages'])
    // Every key is pinned by a body above (pageAndLine by the page-and-line case).
    expect([...new Set([...NAMED.map(({ key }) => key), 'pageAndLine'])].sort()).toEqual(chip)
  })
})
