import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { squash } from './support/source'

/**
 * The book page's hero flip and synthesized back cover: source-level checks for the parts
 * that live in Vue SFCs and build config (the repo mounts no component in Vitest), plus the
 * pure rules in `utils/back-face.test.ts`/`utils/back-quotes.test.ts`. What is asserted:
 * the Regal face renderer is a lazy small chunk, never fetched on page mount; no Regal or a
 * failed chunk shows the DOM fallback; loading/no book disables the flip; no nested details.
 */
const web = fileURLToPath(new URL('../', import.meta.url))
const read = (path: string) => readFileSync(`${web}${path}`, 'utf8')

describe('BackCover: lazy renderer and DOM fallback', () => {
  const source = read('app/components/book/BackCover.vue')

  it('never imports the Regal face renderer statically; it imports it lazily on flip inside try/catch', () => {
    expect(source).not.toMatch(/^import\s+.*#layers\/regal/m)
    expect(source).toMatch(/try\s*\{[\s\S]*?await import\('#layers\/regal\/app\/utils\/covers\/bookFaces'\)[\s\S]*?\}\s*catch/)
    expect(source).toMatch(/if \(!loaded && !props\.flipped\) return/)
    expect(source).toMatch(/if \(!loaded && appConfig\.regal !== true\) return/)
  })

  it('renders the DOM fallback with title, author, praise quotes, blurb, genre, imprint and ISBN on the shelf colour', () => {
    expect(source).toMatch(/data-testid="book\.backFallback"/)
    expect(source).toMatch(/aria-hidden="true"/)
    expect(source).toMatch(/\{\{ fields\.title \}\}/)
    expect(source).toMatch(/\{\{ fields\.author \}\}/)
    expect(source).toMatch(/v-for="quote in fields\.quotes"/)
    expect(source).toMatch(/t\('book\.backQuote'/)
    expect(source).toMatch(/\{\{ fields\.description \}\}/)
    expect(source).toMatch(/fields\.isbn13/)
    expect(source).toMatch(/bookColour/)
    expect(source).toMatch(/backgroundColor: colour\.value\.colour/)
  })

  it('does not repaint when unflipping an already painted back', () => {
    expect(source).toMatch(/if \(!props\.flipped && painted\.value\) return/)
    expect(source).toMatch(
      /watch\(\s*\[inputKey, \(\) => Boolean\(props\.flipped\), \(\) => props\.book\?\.id\],\s*\(\) => \{[\s\S]*?if \(!props\.flipped && painted\.value\) return[\s\S]*?void paint\(\)/,
    )
  })

  it('uses the shared pure input helper and watches every input key', () => {
    expect(source).toMatch(/import \{ backFaceFields \} from '~\/utils\/backFace'/)
    const key = source.match(/const inputKey = computed\(\(\) =>\s*JSON\.stringify\(\[([\s\S]*?)\]\)/)
    expect(key, 'inputKey computed missing').not.toBeNull()
    for (const field of [
      'props.book?.title',
      'props.book?.authors?.[0]',
      'props.book?.coverUrl',
      'props.book?.coverColors?.dominant',
      'props.book?.coverColors?.secondary',
      'props.book?.coverThumbhash',
      'props.book?.publisher',
      'props.book?.isbn13',
      'props.book?.isbn10',
      'props.description',
      'genre.value',
    ]) {
      expect(key?.[1]).toContain(field)
    }
    expect(source).not.toMatch(/PROTOTYPE/)
  })

  it('passes a pixel-ratio resolution capped at 2 to drawBack', () => {
    expect(source).toMatch(/Math\.min\(2, Math\.max\(1, window\.devicePixelRatio/)
    expect(source).toMatch(/resolution: resolution\(\)/)
  })

  it('renders the sr-only summary outside the flip control and describes the button with it while flipped', () => {
    const card = read('app/components/ui/FlipCover.vue')
    const page = read('app/components/book/DetailBody.vue')
    const setup = read('app/composables/useBookDetailContent.ts')
    expect(source).not.toMatch(/data-testid="book\.backSummary"/)
    expect(source).not.toMatch(/aria-hidden="true"[^>]*class="back-cover/)
    expect(page).toMatch(/data-testid="book\.backSummary"/)
    expect(setup).toMatch(/t\('book\.backSummary'/)
    expect(setup).toMatch(/t\('book\.backSummaryAuthor'/)
    expect(setup).toMatch(/t\('book\.backSummaryIsbn'/)
    expect(page).toMatch(/#description="\{ id \}"/)
    expect(page).toMatch(/role="status"/)
    expect(squash(card)).toContain(squash('<slot :id="descriptionId" name="description" />'))
    expect(card).toMatch(/<button[\s\S]*?type="button"[\s\S]*?:aria-describedby="describedBy"/)
    expect(card).toMatch(/aria-hidden="true"/)
    expect(card).toMatch(/:aria-hidden="!isFlipped\(\)"/)
    expect(card).not.toMatch(/aria-pressed/)
  })
})

describe('book page hero flip: loading and book-ready gate', () => {
  const page = read('app/components/book/DetailBody.vue')
  const setup = read('app/composables/useBookDetailContent.ts')

  it('provides the back slot and enables flipping only once the Book is ready', () => {
    expect(page).toMatch(/<UiFlipCover/)
    expect(squash(page)).toContain('<template v-if="book" #back>')
    expect(page).toMatch(/:flippable="Boolean\(book\)"/)
    expect(page).toMatch(/:label="coverFlipped \? t\('book\.coverFront'\) : t\('book\.coverBack'\)"/)
    expect(page).toMatch(/<BookBackCover[^>]*:book="book"[^>]*:description="description"[^>]*:flipped="coverFlipped"/)
    expect(page).toMatch(/<UiCover[\s\S]*?\btilt\b/)
    expect(setup).toMatch(/watch\(key, \(\) => \(coverFlipped\.value = false\)\)/)
    expect(setup).toMatch(/watch\(book, \(now\) => \{\s*if \(!now\) coverFlipped\.value = false\s*\}\)/)
    expect(page).toMatch(/t\('book\.coverBack'\)/)
    expect(page).toMatch(/t\('book\.coverFront'\)/)
    expect(page).not.toMatch(/PROTOTYPE/)
  })

  it('has both back-summary copy strings and its punctuation in English and German', () => {
    for (const file of ['en', 'de']) {
      const messages = JSON.parse(read(`i18n/locales/${file}.json`)) as { book: Record<string, string> }
      expect(messages.book.coverBack).toBeTruthy()
      expect(messages.book.coverFront).toBeTruthy()
      expect(messages.book.backSummary).toMatch(/\{title\}/)
      expect(messages.book.backSummaryAuthor).toMatch(/\{author\}/)
      expect(messages.book.backSummaryIsbn).toMatch(/\{isbn\}/)
      expect(messages.book.backQuote).toMatch(/\{text\}/)
    }
  })

  it('keeps keyboard, focus, long-press and Reduce Motion behaviour in FlipCover', () => {
    const card = read('app/components/ui/FlipCover.vue')
    expect(card).toMatch(/defineOptions\(\{ inheritAttrs: false \}\)/)
    expect(card).toMatch(/<button[\s\S]*?type="button"[\s\S]*?v-bind="\$attrs"/)
    expect(card).toMatch(/:aria-label="label"/)
    expect(card).toMatch(/pointer-events: none/)
    expect(card).not.toMatch(/@keydown|event\.key/)
    expect(card).toMatch(/prefers-reduced-motion: reduce/)
    expect(card).toMatch(/:focus-visible/)
    expect(card).toMatch(/outline: var\(--stroke-focus\) solid var\(--color-accent-ink\)/)
    expect(card).not.toMatch(/aria-pressed/)
    expect(card).toMatch(/-webkit-touch-callout: none/)
    expect(card).toMatch(/@contextmenu\.prevent/)
    expect(card).toMatch(/@dragstart\.prevent/)
  })
})

describe('Regal face renderer chunk', () => {
  const config = read('regal.config.ts')
  const nuxt = read('nuxt.config.ts')

  it('puts bookFaces, palette and ean13 into their own regal-face group before the reel group', () => {
    expect(config).toMatch(/const FACE_FILES = \['app\/utils\/covers\/bookFaces\.ts', 'app\/utils\/covers\/palette\.ts', 'app\/utils\/covers\/ean13\.ts'\]/)
    expect(config).toMatch(/export function isRegalFaceModule/)
    expect(nuxt).toMatch(/import \{[^}]*isRegalFaceModule[^}]*\} from '\.\/regal\.config'/)
    const face = nuxt.indexOf("name: 'regal-face'")
    const preload = nuxt.indexOf("name: 'regal-preload'")
    const reel = nuxt.indexOf("name: 'regal-reel'")
    expect(face).toBeGreaterThan(-1)
    expect(preload).toBeGreaterThan(face)
    expect(reel).toBeGreaterThan(face)
    expect(nuxt).toMatch(/chunk\.name === 'regal-face'/)
  })

  it('keeps the no-Regal stub mapping and the entry containment guard for regal-face', () => {
    expect(config).toMatch(/regal', 'backFace\.ts'/)
    expect(config).toMatch(/covers\\\/bookFaces/)
    expect(config).toContain('regal(?:-[a-z]+)?')
    expect(read('app/regal/backFace.ts')).toMatch(/return null/)
  })
})
