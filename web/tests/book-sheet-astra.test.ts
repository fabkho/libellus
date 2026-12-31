// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { useBookSheetScrollReset, resetBookSheetScroll } from '../app/composables/useBookSheetScroll'
import { abortBookFlightOnNavigation } from '../app/utils/bookSheet'
import { sheetLightOf } from '../app/utils/bookSheetCompact'

const must = <T>(value: T | null | undefined): T => { if (value == null) throw new Error('expected a value'); return value }

const read = (path: string) => readFileSync(join(process.cwd(), 'app', path), 'utf8')
const sheet = read('components/book/DetailSheet.vue')
const body = read('components/book/DetailBody.vue')
const compact = read('utils/bookSheetCompact.ts')
const actions = read('components/book/DetailActions.vue')
const about = read('components/book/DetailAbout.vue')
const goodreads = read('components/book/Goodreads.vue')
const meta = read('components/book/Meta.vue')
const progressSummary = read('components/book/ProgressSummary.vue')
const tokens = read('assets/css/tokens.generated.css')

type Rgb = [number, number, number]

function rgbOf(hex: string): Rgb {
  const value = Number.parseInt(hex.replace('#', ''), 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

function mix(a: Rgb, b: Rgb, amount: number): Rgb {
  return [a[0] * (1 - amount) + b[0] * amount, a[1] * (1 - amount) + b[1] * amount, a[2] * (1 - amount) + b[2] * amount]
}

function luminance([r, g, b]: Rgb): number {
  const channel = (value: number) => {
    const c = value / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

function contrast(a: Rgb, b: Rgb): number {
  const first = luminance(a)
  const second = luminance(b)
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

describe('Book sheet navigation abort', () => {
  it('aborts before a real router navigation moves the page and unregisters cleanly', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/book/:key', component: { render: () => null } },
        { path: '/author/:id', component: { render: () => null } },
      ],
    })
    await router.push('/book/a')
    const reasons: string[] = []
    const routeAtAbort: string[] = []
    const stop = abortBookFlightOnNavigation(router, (reason) => {
      reasons.push(reason)
      routeAtAbort.push(router.currentRoute.value.fullPath)
    })
    await router.push('/author/1')
    expect(reasons).toEqual(['navigation'])
    expect(routeAtAbort).toEqual(['/book/a'])
    stop()
    await router.push('/book/b')
    expect(reasons).toHaveLength(1)
  })
})

describe('Book sheet body scroll reset', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('resets a nonzero scrolled body to top on a different Book, after aborting the flight', async () => {
    const id = ref('req-A')
    const root = ref<HTMLElement | null>(null)
    const events: string[] = []
    const App = defineComponent({
      setup() {
        useBookSheetScrollReset({
          id: () => id.value,
          root: () => root.value,
          onTargetChanged: () => events.push('abort'),
        })
        return () => h('div', { ref: root, 'data-sheet-body': '' })
      },
    })
    const host = document.createElement('div')
    document.body.append(host)
    const app = createApp(App)
    app.mount(host)
    const el = must(root.value)
    const scrollTo = vi.fn((options?: ScrollToOptions) => {
      events.push('scroll')
      el.scrollTop = options?.top ?? 0
    })
    Object.defineProperty(el, 'scrollTo', { configurable: true, value: scrollTo })
    el.scrollTop = 320

    id.value = 'req-B'
    await nextTick()
    await nextTick()
    expect(events).toEqual(['abort', 'scroll'])
    expect(scrollTo).toHaveBeenCalledWith({ top: 0 })
    expect(el.scrollTop).toBe(0)

    el.scrollTop = 280
    id.value = 'req-B'
    await nextTick()
    await nextTick()
    expect(scrollTo).toHaveBeenCalledTimes(1)
    expect(el.scrollTop).toBe(280)

    app.unmount()
  })

  it('falls back to scrollTop when scrollTo is absent and tolerates a detached root', () => {
    const fallback = { scrollTop: 20 } as unknown as HTMLElement
    resetBookSheetScroll(fallback)
    expect(fallback.scrollTop).toBe(0)
    expect(() => resetBookSheetScroll(null)).not.toThrow()
  })

  it('DetailSheet resets the single body scroll root after target-changed and keeps same-book return', () => {
    const at = sheet.indexOf('useBookSheetScrollReset({')
    expect(at).toBeGreaterThan(-1)
    expect(sheet.slice(at, at + 220)).toContain("id: () => current.value?.id")
    expect(sheet.slice(at, at + 220)).toContain('root: () => bodyEl.value')
    expect(sheet.slice(at, at + 220)).toContain("onTargetChanged: () => abortFlight('target-changed')")
    expect(sheet).toContain(':scroll-root="bodyEl"')
  })
})

describe('Cover light contrast, fallback and single atmosphere layer', () => {
  const palette = {
    dark: { surface: '#1b1815', ink: '#eee7dc', muted: 0.74, faint: 0.56, jacket: 0.72, light: 0.56 },
    light: { surface: '#fbf9f5', ink: '#1c1915', muted: 0.74, faint: 0.62, jacket: 0.26, light: 0.26 },
    sepia: { surface: '#f8efde', ink: '#3b2b1c', muted: 0.82, faint: 0.71, jacket: 0.26, light: 0.26 },
  } as const

  const covers = [
    { dominant: '#0b1020', secondary: '#203050' },
    { dominant: '#000000', secondary: '#ffffff' },
    { dominant: '#6b2f24', secondary: '#d48a5e' },
    { dominant: '#ffffff', secondary: '#fef9c3' },
    { dominant: '#ffd400', secondary: '#cfe8ff' },
    { dominant: '#00ff00', secondary: '#ff00ff' },
    { dominant: '#ff0000', secondary: '#0000ff' },
    { dominant: '#e8dcc8', secondary: null },
  ]

  it('keeps ink, ink-muted and ink-faint at >= 4.5 contrast over the sheet atmosphere in every theme', () => {
    for (const cover of covers) {
      const derived = sheetLightOf(cover, null)
      const tones = must(derived)
      for (const [themeName, theme] of Object.entries(palette)) {
        const surface = rgbOf(theme.surface)
        const jacketTone = themeName === 'dark' ? tones.jacket : tones.jacketQuiet
        const lightTone = themeName === 'dark' ? tones.light : tones.lightQuiet
        const jacketBg = mix(surface, rgbOf(jacketTone), theme.jacket)
        const glowBg = mix(jacketBg, rgbOf(lightTone), theme.light)
        const ink = rgbOf(theme.ink)
        for (const alpha of [1, theme.muted, theme.faint]) {
          const text = mix(glowBg, ink, alpha)
          expect(contrast(text, glowBg), `${themeName} ${cover.dominant} alpha ${alpha}`).toBeGreaterThanOrEqual(4.5)
        }
      }
    }
  })

  it('clamps extreme pale/dark covers into a bounded ink-safe tone instead of passing raw cover colours', () => {
    for (const cover of covers) {
      const derived = must(sheetLightOf(cover, null))
      for (const tone of [derived.jacket, derived.light]) {
        const lum = luminance(rgbOf(tone))
        expect(lum, `${cover.dominant} -> ${tone}`).toBeGreaterThan(0.015)
        expect(lum, `${cover.dominant} -> ${tone}`).toBeLessThan(0.045)
      }
      for (const tone of [derived.jacketQuiet, derived.lightQuiet]) {
        const lum = luminance(rgbOf(tone))
        expect(lum, `${cover.dominant} quiet -> ${tone}`).toBeGreaterThan(0.55)
        expect(lum, `${cover.dominant} quiet -> ${tone}`).toBeLessThan(0.85)
      }
    }
  })

  it('uses the Placeholder cloth light, not hidden cover colours, when the cover falls back', () => {
    expect(body).toContain('const sheetColors = computed(() => (coverFallback.value ? null : (heroBook.value?.coverColors ?? null)))')
    expect(body).toContain('sheetLightOf(sheetColors.value, heroBook.value ? clothColor.value : null)')
    expect(sheetLightOf(null, 'var(--color-cloth2)')).toMatchObject({ jacket: 'var(--color-cloth2)', light: 'var(--color-cloth2)' })
  })

  it('renders UiAmbient only on the page frame so the sheet has one light layer', () => {
    expect(body).toContain('<UiAmbient')
    expect(body).toContain('v-if="frame === \'page\'"')
    expect(body).toContain(':colors="sheetColors"')
    expect(sheet).toContain('data-cover-light')
    expect(sheet).toContain('.book-sheet-surface.has-cover-light')
  })

  it('mirrors the theme token cascade for Cover light ratios and tokens only', () => {
    const media = sheet.indexOf('@media (prefers-color-scheme: light)')
    const scoped = sheet.indexOf(':root:not([data-theme])')
    const explicitLight = sheet.indexOf("[data-theme='light']")
    expect(media).toBeGreaterThan(-1)
    expect(scoped).toBeGreaterThan(media)
    expect(explicitLight).toBeGreaterThan(scoped)
    expect(sheet).not.toMatch(/@media \(prefers-color-scheme: light\)\s*\{\s*\.book-sheet-surface/)
    expect(sheet).toContain('var(--size-sheet-glow-width)')
    expect(sheet).toContain('var(--size-sheet-glow-height)')
    expect(sheet).toContain('var(--size-sheet-glow-top)')
    expect(sheet).toContain('var(--size-sheet-tint-fade)')
    expect(sheet).toContain('var(--size-sheet-tint-clear)')
    expect(sheet).toContain('var(--size-sheet-tint-end)')
    expect(sheet).not.toMatch(/\b(?:290|305|144|355|627|950)px\b/)
    expect(about).not.toContain('18px')
    expect(about).toMatch(/\.sheet-card\.sheet-about-card \{[^}]*padding: 0;/)
    expect(about).toContain('padding-top: var(--spacing-ml)')
    expect(actions).not.toContain('17px 16px 14px')
    expect(actions).toContain('var(--spacing-sheet-card-top) var(--spacing-md) var(--spacing-inset)')
    expect(tokens).toContain('--size-sheet-glow-width: 290px')
    expect(tokens).toContain('--spacing-sheet-card: 18px')
    expect(tokens).toContain('--spacing-sheet-card-top: 17px')
    expect(sheet).toContain('--book-sheet-jacket-quiet')
    expect(sheet).toContain('--book-sheet-light-quiet')
    expect(sheet).toContain('section.sheet[data-testid=\'book.sheet\']')
    expect(sheet).toContain('--book-sheet-active-jacket')
  })

  it('keeps the header glass solid mix, tokenized compact title and centred serif title', () => {
    expect(sheet).toContain(
      'background-color: color-mix(in srgb, var(--book-sheet-active-jacket, var(--book-sheet-jacket, var(--color-surface-sheet))) 72%, color-mix(in srgb, var(--color-surface-sheet) var(--glass-solid, 0%), var(--color-glass)));',
    )
    expect(sheet).toContain('font-family: var(--book-title-font, var(--font-serif));')
    expect(sheet).toContain('justify-content: space-between;')
    expect(sheet).toContain('max-width: calc(100% - (var(--size-touch) * 3 + var(--spacing-sm) * 2));')
  })

  it('has no fixed 55 z index in the sheet layer and uses the ordered layer helper', () => {
    expect(sheet).not.toContain('z-index: 55')
    expect(sheet).toContain('flightZ: () => layerFlightZ(Math.max(0, ownDepth.value - 1))')
    expect(compact).toContain('SHEET_TONE_LUMINANCE')
  })
})

describe('Astra review regressions', () => {
  it('scopes the sheet Goodreads chip touch target to the pill, not the hero', () => {
    const chipStart = goodreads.indexOf('.sheet-goodreads-chip {')
    const chipEnd = goodreads.indexOf('.sheet-goodreads-star {', chipStart)
    expect(chipStart).toBeGreaterThan(-1)
    const chip = goodreads.slice(chipStart, chipEnd)
    expect(chip).toContain('position: relative;')
    expect(chip).toContain('display: inline-flex;')
    const afterAt = goodreads.indexOf('.sheet-goodreads-chip::after {')
    expect(afterAt).toBeGreaterThan(-1)
    const after = goodreads.slice(afterAt, goodreads.indexOf('}', afterAt) + 1)
    expect(after).toContain('position: absolute;')
    expect(after).toContain('inset: 50% 0 auto;')
    expect(after).toContain('height: var(--size-touch);')
  })

  it('uses the capture second-column ratio in both sheet facts and reading-log grids', () => {
    const ratio = 'grid-template-columns: minmax(0, 1fr) minmax(0, 1.18fr);'
    for (const source of [meta, progressSummary]) {
      expect(source).toContain(ratio)
      expect(source).not.toContain('minmax(0, 1.18fr) minmax(0, 1fr)')
    }
  })

  it('removes the compact header hairline and keeps only the blurred veil', () => {
    expect(sheet).toContain("[data-testid='book.sheet.header'][data-compact] .rule.on")
    expect(sheet).toMatch(/\[data-testid='book\.sheet\.header'\]\[data-compact\] \.rule\.on \{[^}]*opacity:\s*0/)
  })
})
