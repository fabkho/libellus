// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createApp, defineComponent, h, nextTick, ref } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { squash } from './support/source'
import { useBookSheetCompact } from '../app/composables/useBookSheetCompact'
import { compactAtGeometry, headerInsetOf, sheetLightOf } from '../app/utils/bookSheetCompact'

/**
 * V1 cover-light (the Book detail sheet on top of N1): the compact sentinel
 * rule and its mocked measurement, plus the structural/functional contracts of
 * the 2D Cover light shell, the reusable tokenized sections, the hero slot,
 * the +/⋯ header actions, all Book states, one scroller, safe areas and the
 * legacy page boundary. No pixel/golden capture is claimed here.
 */
const web = process.cwd()
const read = (path: string) => readFileSync(join(web, 'app', path), 'utf8')

const sheet = read('components/book/DetailSheet.vue')
const body = read('components/book/DetailBody.vue')
const actions = read('components/book/DetailActions.vue')
const about = read('components/book/DetailAbout.vue')
const heroMetadata = read('components/book/HeroMetadata.vue')
const compact = read('composables/useBookSheetCompact.ts')
const page = read('pages/book/[key].vue')

describe('Cover light compact observer geometry', () => {
  it('measures the header inset instead of assuming a pixel threshold', () => {
    expect(headerInsetOf(100, 100)).toBe(0)
    expect(headerInsetOf(100, 40)).toBe(0)
    expect(headerInsetOf(100, 164)).toBe(64)
  })

  it('compacts only once the sentinel at the end of the hero title cleared the bar', () => {
    // A fixed sibling header (inset 0): the body top is the bar.
    expect(compactAtGeometry({ bodyTop: 0, sentinelTop: 120, headerInset: 0 })).toBe(false)
    expect(compactAtGeometry({ bodyTop: 0, sentinelTop: 0.4, headerInset: 0 })).toBe(true)
    expect(compactAtGeometry({ bodyTop: 0, sentinelTop: -20, headerInset: 0 })).toBe(true)
    // An overlay header's measured height moves the bar, not a fixed 315 px.
    expect(compactAtGeometry({ bodyTop: 100, sentinelTop: 180, headerInset: 64 })).toBe(false)
    expect(compactAtGeometry({ bodyTop: 100, sentinelTop: 164, headerInset: 64 })).toBe(true)
    expect(compactAtGeometry({ bodyTop: 0, sentinelTop: 64, headerBottom: 64 })).toBe(true)
    expect(compactAtGeometry({ bodyTop: 0, sentinelTop: 70, headerBottom: 64 })).toBe(false)
    // A sentinel far below the viewport is not compact either.
    expect(compactAtGeometry({ bodyTop: 0, sentinelTop: 2400, headerInset: 48 })).toBe(false)
  })

  it('picks the cover colours, else the Placeholder cloth, else none', () => {
    expect(sheetLightOf({ dominant: '#6b2f24', secondary: '#d48a5e' }, null)).toEqual({
      jacket: '#4d221a',
      light: '#472613',
      jacketQuiet: '#efd4cf',
      lightQuiet: '#f0d5c5',
    })
    expect(sheetLightOf({ dominant: '#6b2f24', secondary: null }, null)).toEqual({
      jacket: '#4d221a',
      light: '#4d221a',
      jacketQuiet: '#efd4cf',
      lightQuiet: '#efd4cf',
    })
    expect(sheetLightOf(null, 'var(--color-cloth2)')).toEqual({
      jacket: 'var(--color-cloth2)',
      light: 'var(--color-cloth2)',
      jacketQuiet: 'color-mix(in srgb, var(--color-cloth2) 20%, var(--color-surface-sheet))',
      lightQuiet: 'color-mix(in srgb, var(--color-cloth2) 20%, var(--color-surface-sheet))',
    })
    expect(sheetLightOf(null, null)).toBeNull()
  })
})

describe('Cover light compact observer against the body sentinel', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  it('observes the sentinel with the body as root and the measured top rootMargin, re-evaluating on changes', async () => {
    const instances: { options: IntersectionObserverInit; observed: Element[]; disconnected: boolean }[] = []
    class FakeIntersectionObserver {
      readonly entry: { options: IntersectionObserverInit; observed: Element[]; disconnected: boolean }
      constructor(_callback: IntersectionObserverCallback, options: IntersectionObserverInit = {}) {
        this.entry = { options, observed: [], disconnected: false }
        instances.push(this.entry)
      }
      observe(target: Element) {
        this.entry.observed.push(target)
      }
      unobserve() { /* noop */ }
      disconnect() {
        this.entry.disconnected = true
      }
      takeRecords() {
        return []
      }
    }
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)

    const bodyEl = document.createElement('div')
    const headerEl = document.createElement('header')
    const sentinelEl = document.createElement('span')
    bodyEl.append(sentinelEl)

    let rects = {
      body: { top: 0, bottom: 800, left: 0, right: 390 },
      header: { top: -64, bottom: 0, left: 0, right: 390 },
      sentinel: { top: 320, bottom: 320, left: 20, right: 20 },
    }
    const asRect = (r: { top: number; bottom: number; left: number; right: number }) =>
      ({ ...r, width: r.right - r.left, height: r.bottom - r.top, x: r.left, y: r.top, toJSON: () => r }) as DOMRect
    bodyEl.getBoundingClientRect = () => asRect(rects.body)
    headerEl.getBoundingClientRect = () => asRect(rects.header)
    sentinelEl.getBoundingClientRect = () => asRect(rects.sentinel)

    const active = ref(true)
    let control!: ReturnType<typeof useBookSheetCompact>
    const App = defineComponent({
      setup() {
        control = useBookSheetCompact({
          body: () => bodyEl,
          header: () => headerEl,
          sentinel: () => sentinelEl,
          active: () => active.value,
        })
        return () => h('div')
      },
    })
    const host = document.createElement('div')
    document.body.append(host)
    const app = createApp(App)
    app.mount(host)
    await nextTick()

    expect(control.compact.value).toBe(false)
    expect(control.headerInset.value).toBe(0)
    expect(instances).toHaveLength(1)
    expect(instances[0]?.options.root).toBe(bodyEl)
    expect(instances[0]?.options.rootMargin).toBe('-0px 0px 0px 0px')
    expect(instances[0]?.observed).toContain(sentinelEl)

    // Scrolled until the title's end passed the body top: compact.
    rects = { ...rects, sentinel: { top: -12, bottom: -12, left: 20, right: 20 } }
    control.evaluate()
    expect(control.compact.value).toBe(true)

    // An overlay header of 64 px: the same sentinel is below the bar, not compact; rootMargin follows it.
    rects = {
      ...rects,
      header: { top: 0, bottom: 64, left: 0, right: 390 },
      sentinel: { top: 70, bottom: 70, left: 20, right: 20 },
    }
    control.evaluate()
    expect(control.headerInset.value).toBe(64)
    expect(control.compact.value).toBe(false)
    expect(instances.at(-1)?.options.rootMargin).toBe('-64px 0px 0px 0px')
    expect(instances[0]?.disconnected).toBe(true)

    rects = { ...rects, sentinel: { top: 60, bottom: 60, left: 20, right: 20 } }
    control.evaluate()
    expect(control.compact.value).toBe(true)

    // Closing resets compact, without touching any value below.
    active.value = false
    control.evaluate()
    expect(control.compact.value).toBe(false)
    expect(control.headerInset.value).toBe(0)

    app.unmount()
  })
})

describe('Cover light sheet source contracts', () => {
  it('builds the shell as the full edge-to-edge sheet with the single body scroller and no peeks', () => {
    expect(sheet).toContain('testid="book.sheet"')
    expect(sheet).toContain('header-mode="fixed"')
    expect(sheet).toContain('size="full"')
    expect(sheet).toContain(':tone="compactHeader ? \'surface\' : \'glass\'"')
    expect(sheet).toContain(':compact="compactHeader"')
    expect(sheet).not.toContain('header-mode="overlay"')
    expect(sheet).toContain('data-testid="book.sheet.addToCollection"')
    expect(sheet).toContain('data-testid="book.options"')
    expect(sheet).toContain('body?.openCollections()')
    expect(sheet).toContain('body?.openOptions()')
    // One scrolling body element: the base UiSheet's; the sheet template adds no second one.
    const sheetTemplate = sheet.slice(sheet.indexOf('<template'), sheet.indexOf('<style'))
    expect(sheetTemplate).not.toContain('data-sheet-body')
    expect(sheet).toContain('[data-sheet-body]')
    expect(sheet).toContain('overscroll-behavior: contain')
    expect(sheet).toContain('overflow-x: hidden')
    // No side gutters/peeks: full panel width, reading measure capped by the app token.
    expect(sheet).toContain('max-width: none')
    expect(sheet).toContain('max-width: var(--size-max-content)')
    // Safe areas, visual viewport pan, keyboard scroll padding and last-item bottom padding.
    expect(sheet).toContain('--safe-area-left')
    expect(sheet).toContain('--safe-area-right')
    expect(sheet).toContain('--safe-area-bottom')
    expect(sheet).toContain('--viewport-pan')
    expect(sheet).toContain('scroll-padding-top')
    expect(sheet).toContain('margin-inline: auto')
  })

  it('keeps the compact title as one header node, hidden at rest and shown only once compact', () => {
    expect(sheet).toContain(':show-title="true"')
    expect(squash(sheet)).toContain(squash('<template #title>{{ title || t(\'common.sheet\') }}</template>'))
    expect(sheet).toContain('useBookSheetCompact(')
    expect(sheet).toContain('[data-sheet-title-sentinel]')
    expect(sheet).toContain(':not([data-compact]) h2')
    expect(sheet).toContain('[data-compact] h2')
    expect(sheet).toContain('opacity: 0')
    expect(sheet).toContain('opacity: 1')
    expect(sheet).toContain('watch([bodyEl, title]')
    expect(sheet).toContain('onAnchorsChanged')
    expect(sheet).toContain('@anchors="onAnchorsChanged"')
    // The veil leaves over the same instant fade as the title, and a fast upward return drops both at once.
    expect(sheet).toContain('transition: opacity var(--duration-instant) var(--ease-standard);')
    expect(sheet).not.toContain('transition: opacity var(--duration-instant) var(--ease-standard) var(--duration-instant);')
    expect(sheet).toContain("[data-compact-exit-fast] .book-sheet-veil > *")
    expect(sheet).toContain("[data-compact-exit-fast] h2")
    expect(compact).toContain('FAST_EXIT_SPEED')
    expect(compact).toContain("setAttribute('data-compact-exit-fast', '')")
  })

  it('lights the sheet from the cover palette and keeps the glass/compact header rules tokenized', () => {
    expect(sheet).toContain('@cover-light="coverLight = $event"')
    expect(sheet).toContain('--book-sheet-jacket')
    expect(sheet).toContain('--book-sheet-light')
    expect(sheet).toContain('color-mix(in srgb')
    expect(sheet).toContain('var(--color-surface-sheet)')
    expect(sheet).toContain('var(--color-glass)')
    expect(sheet).toContain('var(--glass-solid, 0%)')
    expect(sheet).toContain("[data-tone='glass']")
    expect(sheet).toContain('data-cover-light')
    expect(sheet).toMatch(/has-cover-light/)
    expect(sheet).toContain('@media (prefers-color-scheme: light)')
    expect(sheet).toContain(':root:not([data-theme])')
    expect(sheet).toContain("[data-theme='light']")
    expect(sheet).toContain("[data-theme='sepia']")
    // Scroll-driven sheet expansion is the only animation in the sheet; no forced smooth scroll, no gesture listener.
    const morphGuard = sheet.indexOf('@supports (animation-timeline: --book-sheet-scroll)')
    const morphKeyframes = sheet.indexOf('@keyframes book-sheet-expand')
    expect(morphGuard).toBeGreaterThan(-1)
    expect(morphKeyframes).toBeGreaterThan(morphGuard)
    expect(sheet).toContain('animation-timeline: --book-sheet-scroll')
    expect(sheet).toContain('scroll-timeline-name: --book-sheet-scroll')
    expect(sheet).toContain('timeline-scope: --book-sheet-scroll')
    expect(sheet).toContain('@media (width < 48rem) and (prefers-reduced-motion: no-preference)')
    expect(sheet).not.toMatch(/scroll-behavior:\s*smooth/)
    expect(sheet).not.toMatch(/animation-duration:\s*\d|animation-delay/)
    expect(sheet).not.toMatch(/transition:.*(?:transform|translate|top|max-width|border-radius)/)
    for (const source of [sheet, body, compact]) expect(source).not.toMatch(/touchstart|touchmove|pointermove|wheel|scrollLeft/)
    expect(sheet).not.toMatch(/router\.(push|replace)|pushState|replaceState|useBackDismiss/)
    for (const source of [sheet, body, actions, about, heroMetadata, compact]) {
      expect(source, 'no Regal/Three import').not.toMatch(/from ['"][^'"]*(regal|three|tresjs)/i)
    }
  })

  it('keeps the hero slot contract with the body-owned measurement box and sentinel', () => {
    expect(squash(body)).toContain(squash('<slot name="cover" v-bind="coverSlotProps">'))
    expect(body).toContain('data-testid="book.cover"')
    expect(body).toContain('data-testid="book.sheet.heroAnchor"')
    expect(body).toContain('data-sheet-title-sentinel')
    expect(body).toContain('coverLight')
    expect(body).toContain("emit('coverLight', light)")
    for (const binding of ['hero: heroBook.value', 'preview: preview.value', 'book: book.value', 'identity: heroIdentity.value', 'flipped: coverFlipped.value', 'flippable: Boolean(book.value)', 'label: coverLabel.value', 'descriptionId: coverDescriptionId', 'flip: flipCover', 'fallback: coverFallback.value', 'width: coverWidth.value']) {
      expect(body).toContain(binding)
    }
    expect(body).toContain('function flipCover()')
    expect(body).toContain('coverDescriptionId')
    // The sentinel sits right after the hero title and only in the sheet frame.
    const titleAt = squash(body).indexOf('data-testid="book.title"')
    const closeAt = squash(body).indexOf('</component>', titleAt)
    const sentinelAt = squash(body).indexOf('data-sheet-title-sentinel')
    expect(titleAt).toBeGreaterThan(-1)
    expect(closeAt).toBeGreaterThan(titleAt)
    expect(sentinelAt).toBeGreaterThan(closeAt)
    expect(squash(body)).toContain(squash('<span v-if="frame === \'sheet\'" class="sheet-title-sentinel" aria-hidden="true" data-sheet-title-sentinel />'))
    // Long title tokens and wrapping stay; the sheet hero is different only by the sheet class.
    expect(body).toContain('frame === \'sheet\' && \'sheet-hero-title\'')
    expect(body).toContain('text-balance wrap-anywhere')
    expect(body).toContain(':class="[!titleOpen && \'line-clamp-3\', (titleCut || titleOpen) && \'cursor-pointer\', frame === \'sheet\' && \'sheet-hero-title\']"')
    expect(body).toContain('font-size: var(--text-large-title)')
    expect(body).toContain('color: var(--color-ink)')
    expect(body).toContain('var(--book-sheet-cover')
    expect(body).toContain('sheet-cover-box')
    expect(body).toContain('useSheetCoverFit(')
    expect(body).toContain('ref="heroCoverEl"')
    expect(body).toContain('@load.capture="onCoverLoad"')
    expect(body).toContain(':style="coverFitStyle"')
    expect(body).toContain('--book-sheet-cover-ratio')
    expect(body).toContain('--book-page-cover-height: calc(var(--size-cover-xl) * 1.5)')
    expect(body).toContain('width: var(--book-page-cover);')
  })

  it('passes the frame to the owned sections and keeps page/fallback behaviour legacy', () => {
    for (const component of ['<BookDetailActions', '<BookDetailAbout', '<BookHeroMetadata']) {
      const at = squash(body).indexOf(component)
      expect(at, component).toBeGreaterThan(-1)
      expect(squash(body).slice(at, at + 500), component).toContain(':frame="frame"')
    }
    expect(actions).toContain("frame?: 'sheet' | 'page'")
    expect(about).toContain("frame?: 'sheet' | 'page'")
    expect(heroMetadata).toContain("frame?: 'sheet' | 'page'")
    expect(actions).toContain("frame === 'sheet' && 'sheet-card sheet-reading-card'")
    expect(about).toContain("frame === 'sheet' && 'sheet-card sheet-about-card'")
    expect(heroMetadata).toContain("'sheet-metadata': frame === 'sheet'")
    // The standalone Book page still renders the page frame and has no sheet shell.
    expect(page).toContain('frame="page"')
    expect(page).not.toContain('book-sheet-surface')
    expect(page).not.toContain('data-sheet-body')
    // Sheet classes are conditional, never applied in the page frame.
    expect(actions).toMatch(/:class="\[\{ 'fade-in': arriving \}, frame === 'sheet' && 'sheet-card sheet-reading-card'\]"/)
    expect(about).toMatch(/:class="\[\{ arrive: aboutArriving \}, frame === 'sheet' && 'sheet-card sheet-about-card'\]"/)
  })

  it('lays the sheet page flat below the retained reading action card', () => {
    const template = squash(body)
    expect(body).toContain(':class="frame === \'sheet\' ? \'book-sheet-page\' : \'contents\'"')
    const pageAt = template.indexOf('<div :class="frame === \'sheet\' ? \'book-sheet-page\' : \'contents\'">')
    expect(pageAt).toBeGreaterThan(template.indexOf('<BookDetailActions'))
    for (const component of ['<BookDetailAbout', '<BookActionPair', '<BookDetailActivity']) {
      expect(template.indexOf(component), component).toBeGreaterThan(pageAt)
    }
    // The reading action card is the one raised card left on the sheet.
    expect(actions).toMatch(/\.sheet-card\.sheet-reading-card \{[^}]*border-radius: var\(--radius-xl\)/)
    expect(actions).toMatch(/\.sheet-reading-card[\s\S]*--shadow-raised/)
    expect(actions).toContain('color-mix(in srgb, var(--color-accent)')
    expect(about).toContain("[data-testid='book.thisEdition']")
    expect(about).not.toContain('--shadow-raised')
    expect(sheet).not.toContain('.book-sheet-page .sheet-reading-card')
    const flatPage = sheet.slice(sheet.indexOf('.book-sheet-page {'), sheet.indexOf('/* Apple Books-like scroll expansion'))
    expect(flatPage).toContain('background: var(--color-surface)')
    expect(flatPage).toContain('box-shadow: 0 0 0 100vmax var(--color-surface)')
    expect(flatPage).toMatch(/\.book-sheet-page \[data-testid='book\.actionPair'\] > div \{[^}]*border-radius: 0;[^}]*background: none;[^}]*box-shadow: none;/)
    expect(flatPage).toMatch(/\.book-sheet-page \[data-testid='book\.collections'\]\.collections-card \{[^}]*border-top: var\(--stroke-hairline\) solid var\(--color-hairline\);/)
    const flatSections = flatPage.slice(flatPage.indexOf(".book-sheet-page [data-testid='book.readers'] section,"))
    for (const selector of ["[data-testid='book.readers'] section", "[data-testid='book.authorMore']", "[data-testid='book.readingLog'] section", "[data-testid='history']"]) {
      expect(flatSections, selector).toContain(selector)
    }
    expect(flatSections).toContain('border-top: var(--stroke-hairline) solid var(--color-hairline)')
    expect(flatSections).toContain('background: none')
    expect(flatSections).toContain('border-radius: 0')
    expect(flatSections).toContain('box-shadow: none')
    expect(flatPage).not.toContain('--shadow-raised')
    expect(flatPage).not.toContain('background: var(--color-fill)')
    expect(flatPage).not.toContain('--book-card-fill')
  })

  it('keeps all Book states in the owned sections', () => {
    // All Book states stay in the owned sections: no entry, loading, error/missing, reading, finished, DNF, manual/offline.
    for (const id of ['book.actions', 'book.add', 'book.start', 'book.updateProgress', 'book.read', 'book.actionsLoading', 'book.notInLibrary', 'book.state', 'book.readFailed', 'book.readFailedUpdate']) {
      expect(actions, id).toContain(`data-testid="${id}"`)
    }
    expect(actions).toContain(':data-testid="notFinished ? \'book.startAgain\' : \'book.readAgain\'"')
    expect(actions).toContain('isNotFinished(props.entry)')
    expect(actions).toContain('readFailed')
    expect(actions).toContain('addOffline')
    expect(body).toContain('data-testid="book.missing"')
    expect(body).toContain('data-testid="book.retry"')
    expect(body).toContain('data-testid="book.loading"')
    // Every state also keeps one way out: the header close is always there.
    expect(sheet).toContain('@ready="onReady"')
    expect(sheet).toContain('@after-leave="onAfterLeave"')
  })

  it('keeps the header actions + / ⋯ availability and the title fallback', () => {
    expect(sheet).toContain('v-if="body?.collectionsAvailable"')
    expect(sheet).toContain('icon="plus"')
    expect(sheet).toContain('v-if="body?.hasBook"')
    expect(sheet).toContain('icon="more"')
    expect(sheet).toContain("t('collections.addTo')")
    expect(sheet).toContain("t('book.options')")
    expect(sheet).toContain("t('common.sheet')")
  })
})
