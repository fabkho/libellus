import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  BOOK_SETTLE_DEFAULT,
  BOOK_SETTLE_DURATION,
  BOOK_SETTLE_MODES,
  BOOK_SETTLE_STORAGE_KEY,
  BOOK_SHEET_EXPAND_PX,
  isBookSettleMode,
} from '../app/utils/bookSheetSettle'

const web = process.cwd()
const read = (path: string) => readFileSync(join(web, 'app', path), 'utf8')

describe('Book sheet settle choices', () => {
  it('offers slam, double and whip with token-backed durations', () => {
    expect(BOOK_SETTLE_MODES).toEqual(['slam', 'double', 'whip'])
    expect(BOOK_SETTLE_DEFAULT).toBe('double')
    expect(BOOK_SETTLE_STORAGE_KEY).toBe('libellus.dev-book-settle')
    expect(BOOK_SHEET_EXPAND_PX).toBe(64)
    expect(BOOK_SETTLE_DURATION).toEqual({ slam: 'sheet', double: 'gentle', whip: 'unfold' })
  })

  it('only accepts known stored modes', () => {
    expect(isBookSettleMode('slam')).toBe(true)
    expect(isBookSettleMode('double')).toBe(true)
    expect(isBookSettleMode('whip')).toBe(true)
    expect(isBookSettleMode('soft')).toBe(false)
    expect(isBookSettleMode('calm')).toBe(false)
    expect(isBookSettleMode('spring')).toBe(false)
    expect(isBookSettleMode(null)).toBe(false)
    expect(isBookSettleMode(3)).toBe(false)
  })
})

describe('Book sheet settle bounce source contracts', () => {
  const sheet = read('components/book/DetailSheet.vue')
  const main = read('assets/css/main.css')
  const settle = read('composables/useBookSheetSettle.ts')
  const toggle = read('components/shell/DevBookSheetSettleToggle.vue')
  const home = read('pages/index.vue')

  it('keeps the previous rounded sheet corners instead of corner-shape', () => {
    expect(main).not.toContain('corner-shape')
    expect(sheet).not.toContain('corner-shape')
    expect(sheet).not.toContain('mask-composite')
    expect(sheet).toContain('clip-path: inset(var(--book-sheet-rest-top) var(--book-sheet-rest-side) 0 round var(--radius-book-sheet) var(--radius-book-sheet) 0 0);')
  })

  it('drops the sheet far past its rest top and springs with three new choices', () => {
    expect(sheet).toContain('useBookSheetSettle({')
    expect(sheet).toContain('panelEl.value = elements.panel')
    expect(sheet).toContain('panel: () => panelEl.value')
    expect(sheet).toContain('body: () => bodyEl.value')
    expect(sheet).toContain('mode: () => settleMode.value')
    expect(sheet).toContain('animation-name: book-sheet-expand, book-sheet-settle-double;')
    expect(sheet).toContain('animation-name: book-sheet-expand, book-sheet-settle-slam;')
    expect(sheet).toContain('animation-name: book-sheet-expand, book-sheet-settle-whip;')
    expect(sheet).toContain('animation-timeline: --book-sheet-scroll, auto;')
    expect(sheet).toContain('animation-duration: auto, var(--book-sheet-settle-duration);')
    for (const mode of BOOK_SETTLE_MODES) expect(sheet).toContain(`data-book-sheet-settle='${mode}'`)
    for (const token of Object.values(BOOK_SETTLE_DURATION)) expect(sheet).toContain(`var(--duration-${token})`)
    const keyframes = sheet.slice(sheet.indexOf('@keyframes book-sheet-settle-slam'), sheet.indexOf('@keyframes book-sheet-atmosphere'))
    for (const mode of BOOK_SETTLE_MODES) expect(keyframes).toContain(`@keyframes book-sheet-settle-${mode}`)
    expect(keyframes).toContain('translateY(48px)')
    expect(keyframes).toContain('translateY(-16px)')
    expect(keyframes).toContain('translateY(58px)')
    expect(keyframes).toContain('translateY(-24px)')
    expect(keyframes).not.toMatch(/\b(?:top|left|right|bottom|width|height|margin|padding|border-radius)\s*:/)
    expect(keyframes).not.toMatch(/\d+(?:ms|s)\b/)
  })

  it('triggers the settle once per return to the top, from the expanded range, and cancels it on interaction', () => {
    expect(settle).toContain("panel.setAttribute('data-book-sheet-settle', chosen)")
    expect(settle).toContain("panel.removeAttribute('data-book-sheet-settle')")
    expect(settle).toContain("body.addEventListener('scroll', onScroll, { passive: true })")
    expect(settle).toContain('BOOK_SHEET_EXPAND_PX')
    expect(settle).toContain('prefersReducedMotion()')
    expect(settle).toContain('pointerdown')
    expect(settle).toContain('touchstart')
    expect(settle).toContain('wheel')
    expect(settle).toContain('localStorage.setItem(BOOK_SETTLE_STORAGE_KEY, next)')
  })

  it('adds a dev-only three-way settle control on Home next to the Book open switch', () => {
    expect(toggle).toContain('const dev = import.meta.dev')
    expect(toggle).toContain('v-if="dev"')
    expect(toggle).toContain('role="radiogroup"')
    expect(toggle).toContain('role="radio"')
    expect(toggle).toContain('data-testid="dev.bookSettle"')
    expect(toggle).toContain(':data-testid="`dev.bookSettle.option.${option}`"')
    expect(toggle).toContain('@click="setMode(option)"')
    expect(toggle).toContain('Slam')
    expect(toggle).toContain('Double')
    expect(toggle).toContain('Whip')
    expect(home).toContain("import DevBookSheetSettleToggle from '~/components/shell/DevBookSheetSettleToggle.vue'")
    expect(home.match(/<DevBookSheetSettleToggle \/>/g)).toHaveLength(2)
  })
})
