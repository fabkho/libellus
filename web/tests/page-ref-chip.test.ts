import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { squash } from './support/source'
import { pageRefSegments, type Segment } from '@/utils/pageRefs'

const defined = <T>(value: T | null | undefined, what = 'expected a value'): T => {
  if (value == null) throw new Error(what)
  return value
}

/**
 * A page reference drawn as a chip inside a note (components/notes/PageRef.vue and the `#body` slot of
 * pages/notes/[book]/[chapter].vue; docs/plans/page-refs.md, slice 1, the owner's direction A of
 * docs/prototypes/page-refs/chips.html).
 *
 * `web/` mounts no component (nothing here has `@vue/test-utils`, and `vitest.config.ts` is plain Node), so this file does not pretend
 * to render one. It proves the two places a drawing of a note can go wrong instead:
 *
 * - **the characters.** What the thread draws for a body is that body's own text, cut and never rewritten: a chip's visible words are
 *   the reference's `raw`, and the text runs and the chips rejoin to the stored body character for character — no character lost, no
 *   space invented. The fields are asserted against the body itself (`body.slice(start, end)`), never against numbers typed here.
 * - **which bodies are drawn this way at all.** The body slot is taken only for a text note that holds a reference; a voice note
 *   (whose words are none, `kind: 'media'`), a removed note (a system line, drawn above a bubble that is never made) and a text without
 *   one keep the base's own body (`UiBubble`'s `#body` fallback). Read from the page's source, the way
 *   `tests/thread-screen-voice-parity.test.ts` reads its two pages: the wiring, the guard and the words are what no unit test of the
 *   parser can see, and what mounting would check is the browser's (`e2e/notes-page-ref.spec.ts`: the rendered text against the body
 *   the database holds, the join, the line height and the chip's `aria-label`).
 */

const source = (path: string) => readFileSync(new URL(`../app/${path}`, import.meta.url), 'utf8')
const CHIP = source('components/notes/PageRef.vue')
const THREAD = source('pages/notes/[book]/[chapter].vue')

/** What the thread draws for a body: a text run as it was typed, a reference as one chip, whose visible words are its `raw`. */
const drawn = (segments: readonly Segment[]) => segments.map((segment) => (segment.kind === 'ref' ? segment.ref.raw : segment.text)).join('')

// ------------------------------------------------------------------ the characters

/**
 * The four notes the owner writes, and a body with no reference at all (drawn as the plain string it is today). A voice note's body is
 * empty (`roomItems`: `body: voice ? '' : bubble.body`), so it is here too: there is nothing in it to chip.
 */
const BODIES: { name: string; body: string; refs: number }[] = [
  { name: 'a page and the note about it', body: 'S120: the sentence that struck me', refs: 1 },
  { name: 'a range', body: 'S. 120–125: the whole passage, and what it means', refs: 1 },
  { name: 'a page and a line', body: 'S120 L21 changed it for me', refs: 1 },
  { name: 'no reference', body: 'No page here, only the sentence', refs: 0 },
  { name: 'a voice note (no words at all)', body: '', refs: 0 },
]

describe('a note drawn as its own text plus chips', () => {
  for (const { name, body, refs } of BODIES) {
    it(`draws ${name} as the body’s own characters, character for character`, () => {
      const segments = pageRefSegments(body)

      // The whole render: the text runs and the chips' own words, joined back. This is the assertion the bubble's text rests on.
      expect(drawn(segments)).toBe(body)
      expect(segments.filter((segment) => segment.kind === 'ref')).toHaveLength(refs)

      for (const segment of segments) {
        if (segment.kind === 'ref') {
          // A chip shows `raw`, and `raw` is the body's own slice: nothing is re-worded, re-cased or re-spaced.
          expect(segment.text).toBe(segment.ref.raw)
          expect(body.slice(segment.ref.start, segment.ref.end)).toBe(segment.ref.raw)
        } else {
          // A text run is the body's characters for its stretch, and the page draws it as it is.
          expect(body.slice(segment.start, segment.end)).toBe(segment.text)
        }
      }
    })
  }

  it('keeps the space the member typed between `S.` and the number inside the body, where the chip’s 2.6 px gap is not', () => {
    const body = 'S. 120: the sentence'
    const [first] = pageRefSegments(body)
    // The space is a character of the reference (and of the drawn text); the join the chip draws is the component's own gap.
    expect(defined(first).kind).toBe('ref')
    expect(defined(first).text).toBe('S. 120')
    expect(drawn(pageRefSegments(body))).toBe(body)
  })

  it('draws a body without a reference as the plain string it is today, and an empty one as nothing', () => {
    const plain = 'No page here, only the sentence'
    // One text segment over the whole body: the page's guard answers null and the base draws `{{ item.body }}` as it always did.
    expect(pageRefSegments(plain)).toEqual([{ kind: 'text', text: plain, start: 0, end: plain.length }])
    expect(pageRefSegments('')).toEqual([{ kind: 'text', text: '', start: 0, end: 0 }])
  })
})

// ------------------------------------------------------------------ the chip's words, and its ring

describe('the chip', () => {
  const template = /<template>([\s\S]*)<\/template>/.exec(CHIP)?.[1] ?? ''

  it('shows the member’s own characters, cut in two faces, and never words them from i18n', () => {
    expect(template).toContain('{{ run.text }}')
    expect(template).toMatch(/v-for="\(run, index\) in runs"/)
    // The chip draws `raw`, cut where a figure starts; the runs joined are `raw` again (the parser test's round trip, one level down).
    expect(CHIP).toMatch(/const runs = computed\(\(\) => cut\(props\.pageRef\.raw\)\)/)
    // No translation inside the chip: a chip that reworded what someone typed would be a lie.
    expect(template.includes('t(')).toBe(false)
  })

  it('names itself in the reader’s language instead', () => {
    expect(template).toMatch(/:aria-label="label"/)
    // A bare span's role is generic, and ARIA does not let a generic element be named: the chip is a note (a footnote's reference).
    expect(squash(template)).toMatch(/<span class="page-ref"[^>]*role="note"/)
    // The drawn runs are the name's fallback, not a second reading of it.
    expect(squash(template)).toMatch(/aria-hidden="true">\{\{ run\.text \}\}/)
  })

  it('is a label in this slice: no link, no button, no promise of a jump', () => {
    expect(template).not.toMatch(/<a\b|<button\b|tabindex|href/)
    // The ring is the one thing `confirmed` draws, and the thread never passes it: every chip is unconfirmed until the EPUB arrives.
    expect(CHIP).toMatch(/confirmed\?: boolean/)
    expect(CHIP).toMatch(/\.page-ref\.is-confirmed \{\n {2}padding-inline: 5px;\n {2}box-shadow: inset 0 0 0 var\(--stroke-hairline\)/)
    expect(THREAD).not.toMatch(/:confirmed=/)
  })

  it('keeps the line height: a 16 px box and 3 px of padding taken back by a negative block margin, under the body’s 20 px', () => {
    const rule = /\.page-ref \{([\s\S]*?)\}/.exec(CHIP)?.[1] ?? ''
    expect(rule).toMatch(/line-height: 1rem;/)
    expect(rule).toMatch(/padding: 1\.5px 0;/)
    expect(rule).toMatch(/margin-block: -1\.5px;/)
    // The join is the chip's own gap, never a space of any face.
    expect(rule).toMatch(/gap: 2\.6px;/)
    expect(rule).toMatch(/white-space: nowrap;/)
  })

  it('takes the ring’s 5 px of room only when the ring is drawn, so an unconfirmed chip leaves no hole beside its figures', () => {
    // Direction A's 5 px exists for the ring: unconfirmed (this slice always), nothing sideways, so `S. 120: the sentence` has no gap
    // between the figure and the colon; confirmed, exactly the room the ring's hairline needs, and nothing else changes.
    const style = (block: string) => block.replace(/\/\*[\s\S]*?\*\//g, '')
    const rule = style(/\.page-ref \{([\s\S]*?)\}/.exec(CHIP)?.[1] ?? '')
    expect(rule).not.toMatch(/padding-inline/)
    // No sideways padding at all: the shorthand is `1.5px 0` (the 5 px of `1.5px` is the vertical room, not the ring's).
    expect(rule).toMatch(/padding: 1\.5px 0;/)
    const confirmed = style(/\.page-ref\.is-confirmed \{([\s\S]*?)\}/.exec(CHIP)?.[1] ?? '')
    expect(confirmed).toMatch(/padding-inline: 5px;/)
    expect(
      confirmed
        .replace('padding-inline: 5px;', '')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
    ).toEqual(['box-shadow: inset 0 0 0 var(--stroke-hairline) var(--color-hairline-strong);'])
  })

  it('finds every one of its accessible names in both locales, with the names it fills', () => {
    const keys = new Set([...CHIP.matchAll(/'notes\.pageRef\.(\w+)'/g)].map((match) => defined(match[1])))
    expect([...keys].sort()).toEqual(['line', 'lineNext', 'lineNextMany', 'lines', 'page', 'pageAndLine', 'pageNext', 'pageNextMany', 'pages'])
    for (const locale of ['en', 'de']) {
      const messages = JSON.parse(readFileSync(new URL(`../i18n/locales/${locale}.json`, import.meta.url), 'utf8')) as {
        notes: { pageRef: Record<string, string> }
      }
      expect(Object.keys(messages.notes.pageRef).sort()).toEqual([...keys].sort())
      for (const [key, message] of Object.entries(messages.notes.pageRef)) {
        expect(message.length, `${locale} notes.pageRef.${key}`).toBeGreaterThan(0)
        // Only the names the chip fills: its own numbers, and the two halves of a page and a line.
        for (const [, name] of message.matchAll(/\{(\w+)\}/g)) expect(['n', 'from', 'to', 'page', 'line']).toContain(name)
      }
    }
  })
})

// ------------------------------------------------------------------ which bodies the thread hands over

describe('the thread’s body slot', () => {
  it('is taken only for a text note that holds a reference', () => {
    // The slot's condition, on the template: a voice note, a system line and a text without a reference never take it. The condition is
    // the parent's (a slot's `v-if` cannot see the slot's own scope) and asks for the message's key only; what is drawn inside is the
    // slot's own `bodyItem`, cut once per note by `chipsOf`.
    expect(THREAD).toMatch(/const chipsOf = computed\(\(\) => new Map\(items\.value\.map\(\(note\) => \[note\.key, bodyChips\(note\)\]\)\)\)/)
    expect(squash(THREAD)).toMatch(/<template v-if="chipsOf\.get\(item\.key\) && !veiledOf\(item\)" #body=/)
    // While a spoiler is veiled the base's own body draws it (with its invisible/inert wrapper and veil button), never this custom card.
    expect(THREAD).toContain('data-testid="notesThread.bubble"')
    expect(THREAD).toContain('v-for="segment in chipsOf.get(bodyItem.key) ?? []"')
    const guard = /function bodyChips[\s\S]*?\n\}/.exec(THREAD)?.[0] ?? ''
    expect(guard).toContain("if (item.kind !== 'text' || !item.body) return null")
    expect(guard).toContain('const segments = pageRefSegments(item.body)')
    // A body with no reference is one text segment, so it is drawn as the plain string it was: the guard answers null.
    expect(guard).toContain("return segments.some((segment) => segment.kind === 'ref') ? segments : null")
  })

  it('draws a text run as text and a reference as the chip, inside the bubble the base draws', () => {
    expect(squash(THREAD)).toContain(squash('<NotesPageRef v-if="segment.kind === \'ref\'" :page-ref="segment.ref" data-testid="notesThread.pageRef" />'))
    expect(squash(THREAD)).toContain(squash('<template v-else>{{ segment.text }}</template>'))
    // The slot is the base's whole body, so the bubble keeps its test id and its ground (hers is ink), copied from `@fabkho/ui`
    // `Bubble.vue`'s default body — and the comment says so, which is what a UI bump has to check against.
    expect(THREAD).toContain('data-testid="notesThread.bubble"')
    expect(THREAD).toContain("bodyItem.mine ? 'bg-ink text-on-ink' : 'edge bg-surface-raised text-ink shadow-raised'")
    expect(THREAD).toContain('`@fabkho/ui` `app/components/ui/Bubble.vue`')
    // Her own note inverts the chip's words (on-ink at 74 %), so the chip is not ink on ink.
    expect(THREAD).toContain('color: color-mix(in srgb, var(--color-on-ink) 74%, transparent);')
  })
})

// ------------------------------------------------------------------ the quote, in one place

describe('the quote over a note', () => {
  const QUOTE = source('components/notes/Quote.vue')

  it('is drawn once, by components/notes/Quote.vue, for both slots and for both of its branches', () => {
    // The thread names the component in the two places a quote is drawn, and holds neither branch itself.
    expect(squash(THREAD)).toContain(squash('<NotesQuote v-if="quote" :quote="quote" :mine="mine" testid="notesThread" @tap="tap" />'))
    expect(squash(THREAD)).toContain(squash('<NotesQuote v-if="bodyQuote" :quote="bodyQuote" :mine="bodyItem.mine" testid="notesThread" @tap="tapQuote" />'))
    expect(THREAD).not.toContain('<UiQuote')
    expect(THREAD).not.toContain('data-testid="notesThread.quote"')
    // The base's quote for a message that is still there, and the app's own block for one that is gone.
    expect(squash(QUOTE)).toMatch(/<UiQuote v-if="quote\.id"/)
    expect(squash(QUOTE)).toMatch(/<span v-else\b/)
    expect(QUOTE).toContain('data-deleted="true"')
    expect(QUOTE).toContain('min-height: calc(var(--text-caption--line-height) * 2);')
    // The one thing a tap on a live quote still means: the thread jumps to the message.
    expect(QUOTE).toMatch(/emit\('tap', id, event\)/)
  })
})
