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
  it('offers calm, soft and spring with token-backed durations', () => {
    expect(BOOK_SETTLE_MODES).toEqual(['calm', 'soft', 'spring'])
    expect(BOOK_SETTLE_DEFAULT).toBe('soft')
    expect(BOOK_SETTLE_STORAGE_KEY).toBe('libellus.dev-book-settle')
    expect(BOOK_SHEET_EXPAND_PX).toBe(64)
    expect(BOOK_SETTLE_DURATION).toEqual({ calm: 'sheet', soft: 'gentle', spring: 'unfold' })
  })

  it('only accepts known stored modes', () => {
    expect(isBookSettleMode('calm')).toBe(true)
    expect(isBookSettleMode('soft')).toBe(true)
    expect(isBookSettleMode('spring')).toBe(true)
    expect(isBookSettleMode('bounce')).toBe(false)
    expect(isBookSettleMode(null)).toBe(false)
    expect(isBookSettleMode(3)).toBe(false)
  })
})

describe('squircle corners and settle bounce source contracts', () => {
  const sheet = read('components/book/DetailSheet.vue')
  const main = read('assets/css/main.css')
  const settle = read('composables/useBookSheetSettle.ts')
  const toggle = read('components/shell/DevBookSheetSettleToggle.vue')
  const home = read('pages/index.vue')

  it('gives every UiSheet panel continuous corners, with the scroll morph matching the same superellipse', () => {
    expect(main).toMatch(/@supports \(corner-shape: squircle\)\s*\{\s*section\.sheet\s*\{\s*corner-shape: squircle;/)
    expect(sheet).toContain('@supports (mask-composite: subtract) and (corner-shape: squircle)')
    expect(sheet).toContain('mask-composite: subtract, add, add;')
    expect(sheet.match(/data:image\/svg\+xml;base64,/g)).toHaveLength(2)
    expect(sheet).toContain('animation-name: book-sheet-expand-squircle;')
    expect(sheet).toContain('--book-sheet-morph-animation: book-sheet-expand-squircle;')
    expect(sheet).toContain('@keyframes book-sheet-expand-squircle')
    expect(sheet).toContain('clip-path: inset(var(--book-sheet-rest-top) var(--book-sheet-rest-side) 0 round 0);')
    expect(sheet).toContain('mask-size: 100% 100%, 0px 0px, 0px 0px;')
    expect(sheet).toContain('mask-position: 0 0, left 0 top 0, right 0 top 0;')
  })

  it('drops the sheet past its rest top and settles with three tokenized choices', () => {
    expect(sheet).toContain('useBookSheetSettle({')
    expect(sheet).toContain('panelEl.value = elements.panel')
    expect(sheet).toContain('panel: () => panelEl.value')
    expect(sheet).toContain('body: () => bodyEl.value')
    expect(sheet).toContain('mode: () => settleMode.value')
    expect(sheet).toContain('animation-name: var(--book-sheet-morph-animation), book-sheet-settle;')
    expect(sheet).toContain('animation-timeline: --book-sheet-scroll, auto;')
    expect(sheet).toContain('animation-duration: auto, var(--book-sheet-settle-duration);')
    for (const mode of BOOK_SETTLE_MODES) expect(sheet).toContain(`data-book-sheet-settle='${mode}'`)
    for (const token of Object.values(BOOK_SETTLE_DURATION)) expect(sheet).toContain(`var(--duration-${token})`)
    const keyframes = sheet.slice(sheet.indexOf('@keyframes book-sheet-settle'), sheet.indexOf('@media (prefers-reduced-transparency'))
    expect(keyframes).toContain('@keyframes book-sheet-settle')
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
    expect(toggle).toContain('Calm')
    expect(toggle).toContain('Soft bounce')
    expect(toggle).toContain('Springy')
    expect(home).toContain("import DevBookSheetSettleToggle from '~/components/shell/DevBookSheetSettleToggle.vue'")
    expect(home.match(/<DevBookSheetSettleToggle \/>/g)).toHaveLength(2)
  })
})
