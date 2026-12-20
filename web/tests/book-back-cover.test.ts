import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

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

  it('renders the DOM fallback with title, author, blurb, genre, imprint and ISBN on the shelf colour', () => {
    expect(source).toMatch(/data-testid="book\.backFallback"/)
    expect(source).toMatch(/\{\{ fields\.title \}\}/)
    expect(source).toMatch(/\{\{ fields\.author \}\}/)
    expect(source).toMatch(/\{\{ fields\.description \}\}/)
    expect(source).toMatch(/\{\{ fields\.isbn13 \}\}/)
    expect(source).toMatch(/bookColour/)
    expect(source).toMatch(/backgroundColor: colour\.value\.colour/)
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
      expect(key![1]).toContain(field)
    }
    expect(source).not.toMatch(/PROTOTYPE/)
  })

  it('passes a pixel-ratio resolution capped at 2 to drawBack', () => {
    expect(source).toMatch(/Math\.min\(2, Math\.max\(1, window\.devicePixelRatio/)
    expect(source).toMatch(/resolution: resolution\(\)/)
  })

  it('leaves the accessibility summary to the flipped back (sr-only) and not to aria-hidden on the root', () => {
    expect(source).toMatch(/data-testid="book\.backSummary"/)
    expect(source).toMatch(/t\('book\.backSummary'/)
    expect(source).not.toMatch(/aria-hidden="true"[^>]*class="back-cover/)
    expect(read('app/components/ui/FlipCover.vue')).toMatch(/:aria-hidden="!isFlipped\(\)"/)
  })
})

describe('book page hero flip: loading and book-ready gate', () => {
  const page = read('app/pages/book/[key].vue')

  it('provides the back slot and enables flipping only once the Book is ready', () => {
    expect(page).toMatch(/<UiFlipCover/)
    expect(page).toMatch(/<template v-if="book" #back>/)
    expect(page).toMatch(/:flippable="Boolean\(book\)"/)
    expect(page).toMatch(/:label="coverFlipped \? t\('book\.coverFront'\) : t\('book\.coverBack'\)"/)
    expect(page).toMatch(/<BookBackCover[^>]*:book="book"[^>]*:description="description"[^>]*:flipped="coverFlipped"/)
    expect(page).toMatch(/watch\(key, \(\) => \(coverFlipped\.value = false\)\)/)
    expect(page).toMatch(/watch\(book, \(now\) => \{\s*if \(!now\) coverFlipped\.value = false\s*\}\)/)
    expect(page).toMatch(/t\('book\.coverBack'\)/)
    expect(page).toMatch(/t\('book\.coverFront'\)/)
    expect(page).not.toMatch(/PROTOTYPE/)
  })

  it('has both back-summary copy strings in English and German', () => {
    for (const file of ['en', 'de']) {
      const messages = JSON.parse(read(`i18n/locales/${file}.json`)) as { book: Record<string, string> }
      expect(messages.book.coverBack).toBeTruthy()
      expect(messages.book.coverFront).toBeTruthy()
      expect(messages.book.backSummary).toMatch(/\{title\}/)
    }
  })

  it('keeps keyboard, focus and Reduce Motion behaviour in FlipCover', () => {
    const card = read('app/components/ui/FlipCover.vue')
    expect(card).toMatch(/event\.key !== 'Enter' && event\.key !== ' '/)
    expect(card).toMatch(/prefers-reduced-motion: reduce/)
    expect(card).toMatch(/:focus-visible/)
    expect(card).toMatch(/:aria-pressed="flippable\(\) \? isFlipped\(\) : undefined"/)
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
