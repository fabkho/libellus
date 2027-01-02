// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { squash } from './support/source'
import { computeViewport, intrinsicPageGeometry, type PageGeometry } from '@libellus/reader-engine/geometry'
import type { DocumentManifest, PageRenderRequest } from '@libellus/reader-engine/types'
import {
  buildSurfaceSpreads,
  clampPan,
  clampZoom,
  computePagedFrame,
  isPageZoomed,
  layoutVertical,
  nextFocusIndex,
  panBounds,
  panDrag,
  pinchZoom,
  resolveComicSettings,
  resolveKey,
  resolveSwipe,
  resolveTap,
  rotateBy,
  safeComicError,
  settledKey,
  settledVerticalRange,
  initialSurfaceReady,
  spreadIndexOfOrdinal,
  verticalAnchorAt,
  verticalScrollTopForAnchor,
  verticalWindow,
  visibleSourceFor,
  zoomBy,
  zoomPanAround,
  pageViewport,
} from '@/components/comics/surface'
import { createComicReader } from '@/components/comics/reader'
import { createComicSession } from '@/composables/useComicSession'
import { createComicRenderCoordinator } from '@/components/comics/render'
import { COMIC_MESSAGE_KEYS, DEFAULT_COMIC_WORDS, errorWords, formatComicWords, resolveComicWords } from '@/components/comics/words'
import { createFakeComicSource, type FakeComicSource, type FakePageSpec } from './support/comicSource'

const defined = <T>(value: T | null | undefined, what = 'expected a value'): T => {
  if (value == null) throw new Error(what)
  return value
}

const PORTRAIT: FakePageSpec[] = Array.from({ length: 8 }, (_, ordinal) => ({
  width: 1000,
  height: 1414,
  label: ordinal === 0 ? 'Cover' : `p${ordinal + 1}`,
}))

function manifestOf(pages = PORTRAIT, hints: DocumentManifest['hints'] = {}): DocumentManifest {
  return {
    version: 1,
    format: 'pdf',
    orderVersion: 1,
    pageCount: pages.length,
    pages: pages.map((page, ordinal) => ({ ordinal, width: page.width, height: page.height, intrinsicRotation: page.rotation ?? 0 })),
    hints,
    metadata: { title: 'Synthetic' },
  }
}

function geometryOf(page: FakePageSpec, ordinal = 0): PageGeometry {
  return intrinsicPageGeometry(ordinal, [0, 0, page.width, page.height], page.rotation ?? 0, 1)
}

function requestFor(geometry: PageGeometry, generation: number, width = 390, height = 844): PageRenderRequest {
  const viewport = computeViewport(geometry, {
    viewportWidth: width,
    viewportHeight: height,
    fit: 'page',
    zoom: 1,
    rotation: 0,
    dpr: 1,
  })
  return {
    viewport,
    generation,
    maxCanvasSide: 4096,
    maxCanvasPixels: 16_000_000,
    maxSurfaceBytes: Math.max(1, viewport.pixelWidth * viewport.pixelHeight * 4),
  }
}

function fake(pages = PORTRAIT, options: Partial<Parameters<typeof createFakeComicSource>[0]> = {}): FakeComicSource {
  return createFakeComicSource({ pages, ...options })
}

// ---------------------------------------------------------------------------

describe('paged spread grouping, direction, cover/offset and wide pages', () => {
  it('is single on a phone and spread on a wide viewport, keeping logical order under RTL placement', () => {
    const manifest = manifestOf(PORTRAIT, { direction: 'rtl' })
    const settings = resolveComicSettings(manifest)
    expect(settings.direction).toBe('rtl')
    expect(settings.coverOffset).toBe(0)

    const phone = buildSurfaceSpreads({ manifest, settings, mode: 'paged', viewportWidth: 390, viewportHeight: 844 })
    expect(phone.spreadEnabled).toBe(false)
    expect(phone.spreads.every((spread) => spread.pages.length === 1)).toBe(true)
    expect(defined(phone.spreads[0]).placement).toEqual({ left: null, right: 0 })

    const wide = buildSurfaceSpreads({ manifest, settings, mode: 'paged', viewportWidth: 1024, viewportHeight: 768 })
    expect(wide.spreadEnabled).toBe(true)
    expect(wide.spreads.map((spread) => spread.pages)).toEqual([[0], [1, 2], [3, 4], [5, 6], [7]])
    // RTL: first logical page of a spread is on the right; archive order is not reversed.
    expect(defined(wide.spreads[1]).pages).toEqual([1, 2])
    expect(defined(wide.spreads[1]).placement).toEqual({ left: 2, right: 1 })
    expect(spreadIndexOfOrdinal(wide, 2)).toBe(1)
  })

  it('honours cover/offset overrides over hints (cover alone vs pair from first)', () => {
    const manifest = manifestOf(PORTRAIT, { coverOffset: 0 })
    const cover = resolveComicSettings(manifest, { coverOffset: 1 })
    expect(cover.coverOffset).toBe(1)
    const coverless = buildSurfaceSpreads({ manifest, settings: cover, mode: 'paged', viewportWidth: 1024, viewportHeight: 768 })
    expect(coverless.spreads.map((spread) => spread.pages)).toEqual([[0, 1], [2, 3], [4, 5], [6, 7]])

    const pairedHint = resolveComicSettings(manifestOf(PORTRAIT, { pairing: 'offset' }))
    expect(pairedHint.coverOffset).toBe(1)
    const overridden = resolveComicSettings(manifestOf(PORTRAIT, { pairing: 'offset' }), { coverOffset: 0 })
    expect(overridden.coverOffset).toBe(0)
    const directionOverride = resolveComicSettings(manifest, { direction: 'ltr' })
    expect(directionOverride.direction).toBe('ltr')
  })

  it('keeps a wide page whole on its own spread and does not pair it with a neighbour', () => {
    const pages: FakePageSpec[] = [
      { width: 1000, height: 1414 },
      { width: 1000, height: 1414 },
      { width: 1800, height: 1000 }, // wide spread page
      { width: 1000, height: 1414 },
      { width: 1000, height: 1414 },
      { width: 1000, height: 1414 },
    ]
    const manifest = manifestOf(pages)
    const geometries = pages.map((page, ordinal) => geometryOf(page, ordinal))
    const settings = resolveComicSettings(manifest, {}, geometries)
    expect(settings.widePages).toEqual([2])
    const wide = buildSurfaceSpreads({ manifest, settings, mode: 'paged', viewportWidth: 1024, viewportHeight: 768 })
    expect(wide.spreads.map((spread) => spread.pages)).toEqual([[0], [1], [2], [3, 4], [5]])
    // A single wide page is centred in the viewport, never hard-split.
    const frame = computePagedFrame({
      spread: defined(wide.spreads[2]),
      direction: 'ltr',
      geometries,
      request: { viewportWidth: 1024, viewportHeight: 768, fit: 'page', zoom: 1, rotation: 0, dpr: 1 },
      pan: { x: 0, y: 0 },
    })
    expect(frame.pages).toHaveLength(1)
    expect(defined(frame.pages[0]).box.width).toBeCloseTo(1024, 0)
    expect(defined(frame.pages[0]).box.height).toBeCloseTo((1000 / 1800) * 1024, 0)
    expect(defined(frame.pages[0]).box.x).toBeCloseTo(0, 0)
    expect(defined(frame.pages[0]).box.y).toBeCloseTo((768 - defined(frame.pages[0]).box.height) / 2, 0)
  })
})

describe('fit, zoom, bounded pan and rotation', () => {
  const geometry = geometryOf({ width: 1000, height: 1414 })

  it('fits page and width, clamps zoom, and computes bounds that keep content inside', () => {
    const tall = geometryOf({ width: 1000, height: 2400 })
    const page = pageViewport(tall, { viewportWidth: 390, viewportHeight: 844, fit: 'page', zoom: 1, rotation: 0, dpr: 1 })
    const width = pageViewport(tall, { viewportWidth: 390, viewportHeight: 844, fit: 'width', zoom: 1, rotation: 0, dpr: 1 })
    expect(page.cssHeight).toBeCloseTo(844, 1)
    expect(page.cssWidth).toBeLessThanOrEqual(390)
    expect(width.cssWidth).toBeCloseTo(390, 1)
    expect(width.cssHeight).toBeGreaterThan(844)
    expect(clampZoom(0.2)).toBe(1)
    expect(clampZoom(99)).toBe(4)
    expect(zoomBy(1, 'in')).toBe(1.25)
    expect(zoomBy(4, 'in')).toBe(4)
    expect(zoomBy(1, 'out')).toBe(1)

    const bounds = panBounds(780, 1688, 390, 844)
    expect(bounds).toEqual({ minX: -195, maxX: 195, minY: -422, maxY: 422 })
    expect(clampPan({ x: 999, y: -999 }, bounds)).toEqual({ x: 195, y: -422 })
    expect(panDrag({ x: 0, y: 0 }, 40, 10, bounds)).toEqual({ x: 40, y: 10 })
  })

  it('zooms around a point without moving the content under it', () => {
    const point = { x: 80, y: -120 }
    const current = { pan: { x: 10, y: -20 }, contentWidth: 390, contentHeight: 844 }
    const next = { contentWidth: 780, contentHeight: 1688 }
    const viewport = { width: 390, height: 844 }
    const bounds = panBounds(next.contentWidth, next.contentHeight, viewport.width, viewport.height)
    const nextPan = zoomPanAround(current, next, point, viewport, bounds)
    const uxBefore = (point.x + current.contentWidth / 2 - current.pan.x) / current.contentWidth
    const uyBefore = (point.y + current.contentHeight / 2 - current.pan.y) / current.contentHeight
    const uxAfter = (point.x + next.contentWidth / 2 - nextPan.x) / next.contentWidth
    const uyAfter = (point.y + next.contentHeight / 2 - nextPan.y) / next.contentHeight
    expect(uxAfter).toBeCloseTo(uxBefore, 6)
    expect(uyAfter).toBeCloseTo(uyBefore, 6)
  })

  it('labels a page zoomed when content overflows and keeps wide source bounds invertible after rotation', () => {
    const frame = computePagedFrame({
      spread: { index: 0, pages: [0], placement: { left: 0, right: null } },
      direction: 'ltr',
      geometries: [geometry],
      request: { viewportWidth: 390, viewportHeight: 844, fit: 'page', zoom: 2, rotation: 0, dpr: 1 },
      pan: { x: 0, y: 0 },
    })
    expect(isPageZoomed(frame, 390, 844)).toBe(true)
    expect(visibleSourceFor(geometry, defined(frame.pages[0]).viewport, defined(frame.pages[0]).box, 390, 844)?.width).toBeLessThan(geometry.sourceWidth)
    expect(visibleSourceFor(geometry, { ...defined(frame.pages[0]).viewport, scale: 1 }, { x: 0, y: 0, width: 390, height: 844 }, 390, 844)).toBeUndefined()

    expect(rotateBy(0, 90)).toBe(90)
    expect(rotateBy(270, 90)).toBe(0)
    const rotated = pageViewport(geometry, { viewportWidth: 390, viewportHeight: 844, fit: 'page', zoom: 1, rotation: 90, dpr: 1 })
    expect(rotated.cssWidth).toBeGreaterThan(rotated.cssHeight)
    expect(rotated.rotation).toBe(90)
  })
})

describe('vertical width-fit layout, virtualization, anchors and settled window', () => {
  const pages: FakePageSpec[] = [
    { width: 1000, height: 1500 },
    { width: 1000, height: 2000 },
    { width: 1000, height: 1000 },
  ]
  const layout = () =>
    layoutVertical(
      pages.map((page, ordinal) => ({ ordinal, geometry: geometryOf(page, ordinal) })),
      { viewportWidth: 390, padding: 0, gap: 0 },
    )

  it('lays width-fit pages out with no artificial gap and a stable total height', () => {
    const result = layout()
    expect(result.items.map((item) => item.cssWidth)).toEqual([390, 390, 390])
    expect(result.items.map((item) => Math.round(item.height))).toEqual([585, 780, 390])
    expect(result.items.map((item) => item.top)).toEqual([0, 585, 1365])
    expect(result.totalHeight).toBe(1755)
  })

  it('maps scroll position to page + local fraction and back, and preserves it across width changes', () => {
    const narrow = layout()
    const anchor = verticalAnchorAt(narrow, 500)
    expect(anchor.ordinal).toBe(0)
    expect(anchor.fraction).toBeCloseTo(500 / 585, 6)
    expect(verticalScrollTopForAnchor(narrow, anchor)).toBeCloseTo(500, 6)

    const wide = layoutVertical(
      pages.map((page, ordinal) => ({ ordinal, geometry: geometryOf(page, ordinal) })),
      { viewportWidth: 780, padding: 0, gap: 0 },
    )
    const restored = verticalScrollTopForAnchor(wide, anchor)
    const restoredAnchor = verticalAnchorAt(wide, restored)
    expect(restoredAnchor.ordinal).toBe(anchor.ordinal)
    expect(restoredAnchor.fraction).toBeCloseTo(anchor.fraction, 6)
  })

  it('virtualizes the mounted window to the viewport plus overscan', () => {
    const narrow = layout()
    const window = verticalWindow(narrow, 500, 844, 300)
    expect(window.visible).toEqual([0, 1])
    expect(window.mounted).toEqual([0, 1, 2])
    expect(verticalWindow(narrow, 0, 844, 0).visible).toEqual([0, 1])
  })

  it('settles on the substantially visible page and ignores a peeked sliver', () => {
    const narrow = layout()
    const settled = settledVerticalRange(narrow, 400, 844)
    expect(settled.visible).toEqual([1])
    expect(settled.range).toEqual({ start: 1, end: 1 })
    expect(settled.furthestVisible).toBe(1)

    const both = settledVerticalRange(narrow, 200, 844)
    expect(both.range).toEqual({ start: 0, end: 1 })
    expect(both.furthestVisible).toBe(1)
  })
})

describe('keyboard, tap, swipe, pinch and focus alternatives', () => {
  const base = { mode: 'paged' as const, direction: 'ltr' as const, zoomed: false, jumpOpen: false, controlsOpen: false, viewportHeight: 800 }

  it('follows visible direction with arrows, Space/PageDown/PageUp, and leaves form/button keys alone', () => {
    expect(resolveKey({ key: 'ArrowRight' }, base)).toEqual({ type: 'next' })
    expect(resolveKey({ key: 'ArrowLeft' }, base)).toEqual({ type: 'prev' })
    expect(resolveKey({ key: 'ArrowLeft' }, { ...base, direction: 'rtl' })).toEqual({ type: 'next' })
    expect(resolveKey({ key: 'ArrowRight' }, { ...base, direction: 'rtl' })).toEqual({ type: 'prev' })
    expect(resolveKey({ key: ' ' }, base)).toEqual({ type: 'next' })
    expect(resolveKey({ key: ' ', shiftKey: true }, base)).toEqual({ type: 'prev' })
    expect(resolveKey({ key: 'PageDown' }, base)).toEqual({ type: 'next' })
    expect(resolveKey({ key: 'PageUp' }, base)).toEqual({ type: 'prev' })

    const input = { tagName: 'INPUT' }
    const button = { tagName: 'BUTTON' }
    expect(resolveKey({ key: 'ArrowRight', target: input }, base)).toEqual({ type: 'none' })
    expect(resolveKey({ key: ' ', target: button }, base)).toEqual({ type: 'none' })
    expect(resolveKey({ key: 'PageDown', target: { tagName: 'DIV', isContentEditable: true } }, base)).toEqual({ type: 'none' })
    expect(resolveKey({ key: 'ArrowRight', ctrlKey: true }, base)).toEqual({ type: 'none' })
  })

  it('pans instead of turning while zoomed and scrolls in vertical mode', () => {
    expect(resolveKey({ key: 'ArrowRight' }, { ...base, zoomed: true })).toEqual({ type: 'pan', dx: 48, dy: 0 })
    expect(resolveKey({ key: 'ArrowDown' }, { ...base, mode: 'vertical', viewportHeight: 800 })).toEqual({ type: 'scroll', delta: 320 })
    expect(resolveKey({ key: 'PageDown' }, { ...base, mode: 'vertical', viewportHeight: 800 })).toEqual({ type: 'scroll', delta: 640 })
    expect(resolveKey({ key: ' ' }, { ...base, mode: 'vertical', viewportHeight: 800 })).toEqual({ type: 'scroll', delta: 640 })
    expect(resolveKey({ key: '-' }, base)).toEqual({ type: 'zoom', direction: 'out' })
    expect(resolveKey({ key: '0' }, base)).toEqual({ type: 'resetZoom' })
  })

  it('closes jump, then controls, then reader on Escape (also from a form control)', () => {
    expect(resolveKey({ key: 'Escape' }, { ...base, jumpOpen: true, controlsOpen: true })).toEqual({ type: 'escape', target: 'jump' })
    expect(resolveKey({ key: 'Escape', target: { tagName: 'INPUT' } }, { ...base, controlsOpen: true })).toEqual({ type: 'escape', target: 'controls' })
    expect(resolveKey({ key: 'Escape' }, base)).toEqual({ type: 'escape', target: 'reader' })
  })

  it('maps tap edges by direction, center to controls, and disables turning while zoomed or in vertical', () => {
    const geometry = { x: 10, y: 100, width: 390, height: 844, mode: 'paged' as const, zoomed: false }
    expect(resolveTap({ ...geometry, direction: 'ltr' }).action).toBe('prev')
    expect(resolveTap({ ...geometry, x: 370, direction: 'ltr' }).action).toBe('next')
    expect(resolveTap({ ...geometry, x: 195, direction: 'ltr' }).action).toBe('toggleControls')
    expect(resolveTap({ ...geometry, x: 10, direction: 'rtl' }).action).toBe('next')
    expect(resolveTap({ ...geometry, x: 370, direction: 'rtl' }).action).toBe('prev')
    expect(resolveTap({ ...geometry, x: 370, zoomed: true }).action).toBe('none')
    expect(resolveTap({ ...geometry, x: 370, mode: 'vertical' }).action).toBe('none')
  })

  it('maps swipes by direction and ignores slivers, zoomed and vertical gestures', () => {
    const swipe = { dy: 5, durationMs: 200, width: 390, direction: 'ltr' as const, mode: 'paged' as const, zoomed: false }
    expect(resolveSwipe({ ...swipe, dx: -120 }).action).toBe('next')
    expect(resolveSwipe({ ...swipe, dx: 120 }).action).toBe('prev')
    expect(resolveSwipe({ ...swipe, dx: 120, direction: 'rtl' }).action).toBe('next')
    expect(resolveSwipe({ ...swipe, dx: -120, direction: 'rtl' }).action).toBe('prev')
    expect(resolveSwipe({ ...swipe, dx: -120, zoomed: true }).action).toBe('none')
    expect(resolveSwipe({ ...swipe, dx: -120, mode: 'vertical' }).action).toBe('none')
    expect(resolveSwipe({ ...swipe, dx: -20 }).action).toBe('none')
    expect(resolveSwipe({ ...swipe, dx: -120, durationMs: 1500 }).action).toBe('none')
  })

  it('clamps pinch zoom and wraps focus order inside the modal layer', () => {
    expect(pinchZoom(1, 100, 200)).toBe(2)
    expect(pinchZoom(3, 100, 500)).toBe(4)
    expect(pinchZoom(2, 100, 10)).toBe(1)
    expect(nextFocusIndex(-1, 4, false)).toBe(0)
    expect(nextFocusIndex(3, 4, false)).toBe(0)
    expect(nextFocusIndex(0, 4, true)).toBe(3)
    expect(nextFocusIndex(1, 4, true)).toBe(0)
    expect(nextFocusIndex(0, 0, false)).toBe(-1)
  })
})

describe('settled events and safe error mapping', () => {
  it('maps reader errors to stable codes/keys without carrying parser messages or details', () => {
    const protectedError = Object.assign(new Error('raw encryption parser message'), {
      name: 'ReaderError',
      code: 'protected',
      detail: 'secret parser detail',
    })
    const safe = safeComicError(protectedError, 3)
    expect(safe).toEqual({ code: 'protected', page: 3, key: 'comics.error.protected' })
    expect(JSON.stringify(safe)).not.toContain('raw encryption')
    expect(JSON.stringify(safe)).not.toContain('secret')

    const unknown = safeComicError(new Error('raw PDF.js stack trace'), 1)
    expect(unknown.code).toBe('render_failed')
    expect(unknown.key).toBe('comics.error.render_failed')
    expect(JSON.stringify(unknown)).not.toContain('stack trace')
  })

  it('declares the message keys and defaults I1 wires into locales', () => {
    expect(COMIC_MESSAGE_KEYS.readerLabel).toBe('comics.reader.label')
    expect(COMIC_MESSAGE_KEYS.announceRange).toBe('comics.announce.range')
    expect(COMIC_MESSAGE_KEYS.pageRange).toBe('comics.page.range')
    expect(COMIC_MESSAGE_KEYS.pageSlider).toBe('comics.page.slider')
    expect(COMIC_MESSAGE_KEYS.contents).toBe('comics.contents.label')
    expect(COMIC_MESSAGE_KEYS.search).toBe('comics.search.label')
    expect(COMIC_MESSAGE_KEYS.searchNoText).toBe('comics.search.noText')
    expect(COMIC_MESSAGE_KEYS.room).toBe('comics.room.label')
    expect(COMIC_MESSAGE_KEYS.roomBlack).toBe('comics.room.black')
    expect(COMIC_MESSAGE_KEYS.roomSepia).toBe('comics.room.sepia')
    expect(COMIC_MESSAGE_KEYS.roomLight).toBe('comics.room.light')
    expect(Object.values(COMIC_MESSAGE_KEYS).every((key) => key.startsWith('comics.'))).toBe(true)
    expect(COMIC_MESSAGE_KEYS.keepAwake).toBe('comics.awake')
    expect(COMIC_MESSAGE_KEYS.keepAwakeOn).toBe('comics.awakeOn')
    expect(COMIC_MESSAGE_KEYS.keepAwakeOff).toBe('comics.awakeOff')
    expect(Object.keys(COMIC_MESSAGE_KEYS)).not.toContain('fitPage')
    expect(Object.keys(COMIC_MESSAGE_KEYS)).not.toContain('fitWidth')
    expect(DEFAULT_COMIC_WORDS.errorByCode.protected).toBeTruthy()
    expect(errorWords(resolveComicWords(), 'render_failed')).toBe(DEFAULT_COMIC_WORDS.errorByCode.render_failed)
    expect(errorWords(resolveComicWords({ errorByCode: { protected: 'Geschützt' } }), 'protected')).toBe('Geschützt')
    expect(formatComicWords(DEFAULT_COMIC_WORDS.pageRange, { start: 2, end: 3, count: 10 })).toBe('Pages 2–3 of 10')
    expect(DEFAULT_COMIC_WORDS.keepAwake).toBe('Keep the screen on')
    expect(DEFAULT_COMIC_WORDS.keepAwakeOn).toContain('screen stays on')
    expect(DEFAULT_COMIC_WORDS.keepAwakeOff).toContain('screen turns off')
    expect(Object.keys(DEFAULT_COMIC_WORDS)).not.toContain('fitPage')
    expect(Object.keys(DEFAULT_COMIC_WORDS)).not.toContain('fitWidth')
  })

  it('emits effective coverOffset and pairing overrides from settled events and a session restores them per copy', async () => {
    const source = fake(PORTRAIT)
    const reader = createComicReader({ document: source.document, viewportWidth: 1024, viewportHeight: 768, controlsOpen: true })
    await reader.start()
    expect(reader.lastSettled.value).toMatchObject({ reason: 'open', coverOffset: 0, pairing: null })
    const open = defined(reader.lastSettled.value)
    expect(settledKey({ ...open, coverOffset: 0, pairing: null })).not.toBe(settledKey({ ...open, coverOffset: 1, pairing: null }))
    expect(settledKey({ ...open, coverOffset: 0, pairing: 'cover' })).not.toBe(settledKey({ ...open, coverOffset: 0, pairing: 'offset' }))

    const items = new Map<string, string>()
    const storage = {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key),
      get length() {
        return items.size
      },
      key: (index: number) => [...items.keys()][index] ?? null,
    }
    const memberId = 'member-1'
    const entryId = 'entry-1'
    const record = { id: 'copy-1', hash: 'a'.repeat(64), size: 2075, orderVersion: 1, pageCount: 8, format: 'pdf' }
    const progress = { current: () => null, pageCount: () => null, enabled: () => true, save: () => undefined }
    const session = createComicSession({ memberId, entryId, record, storage, progress })

    await reader.setCoverOffset(1)
    expect(reader.lastSettled.value).toMatchObject({ reason: 'pairing', coverOffset: 1, pairing: null })
    session.settled(defined(reader.lastSettled.value))
    expect(session.place()?.layout).toMatchObject({ coverOffset: 1, pairing: null })

    await reader.setPairing('cover')
    expect(reader.lastSettled.value).toMatchObject({ reason: 'pairing', coverOffset: 0, pairing: 'cover' })
    session.settled(defined(reader.lastSettled.value))
    expect(session.place()?.layout).toMatchObject({ coverOffset: 0, pairing: 'cover' })

    await reader.setPairing('offset')
    expect(reader.lastSettled.value).toMatchObject({ reason: 'pairing', coverOffset: 1, pairing: 'offset' })
    session.settled(defined(reader.lastSettled.value))
    expect(session.place()?.layout).toMatchObject({ coverOffset: 1, pairing: 'offset' })

    const restored = createComicSession({ memberId, entryId, record, storage, progress })
    expect(restored.resume.exact).toBe(true)
    expect(restored.resume.layout).toMatchObject({ coverOffset: 1, pairing: 'offset' })

    const other = createComicSession({ memberId, entryId, record: { ...record, hash: 'b'.repeat(64) }, storage, progress })
    expect(other.resume.exact).toBe(false)
    expect(other.resume.layout).toBeUndefined()
    await reader.close()
  })
})

describe('initial ready state for the opening overlay', () => {
  it('requires every visible opening surface painted, ignores prefetch, and yields to the error UI', () => {
    expect(initialSurfaceReady([], [0], false)).toBe(false)
    expect(initialSurfaceReady([0], [], false)).toBe(false)
    expect(initialSurfaceReady([1, 2], [1], false)).toBe(false)
    expect(initialSurfaceReady([1, 2], [0, 1, 3], false)).toBe(false)
    expect(initialSurfaceReady([1, 2], [1, 2, 5], false)).toBe(true)
    expect(initialSurfaceReady([0], [0], false)).toBe(true)
    // A page error shows the real error/retry UI instead of the spinner.
    expect(initialSurfaceReady([0], [0], true)).toBe(false)
  })
})

describe('render coordinator lifecycle: generation cancellation, eviction, errors and concurrency', () => {
  it('evicts and releases leases, then closes the document and leaves zero active leases', async () => {
    const source = fake(PORTRAIT)
    const coordinator = createComicRenderCoordinator({ document: source.document, maxConcurrent: 2 })
    const geometry0 = geometryOf(defined(PORTRAIT[0]))
    const geometry2 = geometryOf(defined(PORTRAIT[2]), 2)
    coordinator.setWindow([
      { ordinal: 0, request: requestFor(geometry0, 1) },
      { ordinal: 1, request: requestFor(geometryOf(defined(PORTRAIT[1]), 1), 1) },
    ])
    await coordinator.flush()
    expect(coordinator.stats().leases).toEqual([0, 1])
    expect(source.stats.activeLeases).toBe(2)
    expect(source.stats.decodedBytes).toBeGreaterThan(0)

    coordinator.setWindow([
      { ordinal: 1, request: requestFor(geometryOf(defined(PORTRAIT[1]), 1), 1) },
      { ordinal: 2, request: requestFor(geometry2, 1) },
    ])
    await coordinator.flush()
    expect(coordinator.stats().leases).toEqual([1, 2])
    expect(coordinator.leaseOf(0)).toBeNull()
    expect(source.stats.activeLeases).toBe(2)
    expect(source.stats.releasedLeases).toBe(1)
    expect(source.stats.decodedLeases).toBe(3) // page 1 kept its existing lease

    await coordinator.close()
    expect(source.stats.activeLeases).toBe(0)
    expect(source.stats.closed).toBe(true)
    expect(source.stats.closeCalls).toBe(1)
    expect(coordinator.stats().leases).toEqual([])
  })

  it('cancels and discards a late render from an older generation (generation-coded stale cancellation)', async () => {
    const source = fake(PORTRAIT, { prepareDelayMs: 15, ignoreAbort: true })
    const errors: unknown[] = []
    const coordinator = createComicRenderCoordinator({ document: source.document, maxConcurrent: 2, onError: (error) => errors.push(error) })
    const geometry = geometryOf(defined(PORTRAIT[0]))
    coordinator.setWindow([{ ordinal: 0, request: requestFor(geometry, 1) }])
    coordinator.setWindow([{ ordinal: 0, request: requestFor(geometry, 2) }])
    await coordinator.flush()
    expect(errors).toEqual([])
    expect(coordinator.leaseOf(0)?.generation).toBe(2)
    expect(coordinator.stats().staleDiscarded).toBeGreaterThanOrEqual(1)
    expect(source.stats.canceledLeases).toBeGreaterThanOrEqual(1)
    expect(source.stats.activeLeases).toBe(1)
    expect(source.stats.releasedLeases).toBe(1)
    await coordinator.close()
  })

  it('retains the displayed leases on a turn window until released, without evicting pinned pages', async () => {
    const source = fake(PORTRAIT)
    const coordinator = createComicRenderCoordinator({ document: source.document, maxConcurrent: 2 })
    coordinator.setWindow([
      { ordinal: 0, request: requestFor(geometryOf(defined(PORTRAIT[0])), 1) },
      { ordinal: 1, request: requestFor(geometryOf(defined(PORTRAIT[1]), 1), 1), visible: false },
    ])
    await coordinator.flush()
    expect(coordinator.stats().leases).toEqual([0, 1])
    // Turn: new visible page 2 arrives while old page 0 is retained until commit.
    coordinator.setWindow([{ ordinal: 2, request: requestFor(geometryOf(defined(PORTRAIT[2]), 2), 1) }], { retain: [0] })
    await coordinator.flush()
    expect(coordinator.stats().leases).toEqual([0, 2])
    expect(coordinator.isReady(2)).toBe(true)
    expect(source.stats.activeLeases).toBe(2)
    expect(source.stats.releasedLeases).toBe(1) // page 1 was outside the new window
    // Commit releases the retained old lease promptly.
    coordinator.setWindow([{ ordinal: 2, request: requestFor(geometryOf(defined(PORTRAIT[2]), 2), 1) }], { retain: [] })
    await coordinator.flush()
    expect(coordinator.stats().leases).toEqual([2])
    expect(coordinator.leaseOf(0)).toBeNull()
    expect(source.stats.releasedLeases).toBe(2)
    await coordinator.close()
    expect(source.stats.activeLeases).toBe(0)
  })

  it('evicts prefetched leases over the decoded-byte budget and never pinned visible pages', async () => {
    const tiny: FakePageSpec[] = Array.from({ length: 4 }, () => ({ width: 100, height: 100 }))
    const source = fake(tiny)
    const geometry = (ordinal: number) => geometryOf(defined(tiny[ordinal]), ordinal)
    const request = (ordinal: number, generation: number) => requestFor(geometry(ordinal), generation, 100, 100)
    const pageBytes = request(0, 1).viewport.pixelWidth * request(0, 1).viewport.pixelHeight * 4
    const coordinator = createComicRenderCoordinator({ document: source.document, maxConcurrent: 2, maxDecodedBytes: pageBytes + 1 })
    coordinator.setWindow([
      { ordinal: 0, request: request(0, 1), visible: true },
      { ordinal: 1, request: request(1, 1), visible: false },
    ])
    await coordinator.flush()
    expect(coordinator.stats().leases).toEqual([0])
    expect(coordinator.isReady(0)).toBe(true)
    expect(coordinator.leaseOf(1)).toBeNull()
    expect(coordinator.stats().decodedBytes).toBeLessThanOrEqual(pageBytes + 1)
    expect(coordinator.stats().released).toBeGreaterThanOrEqual(1)

    // A budget smaller than a pinned page cannot evict the visible page.
    coordinator.setWindow([{ ordinal: 2, request: request(2, 1), visible: true }])
    await coordinator.flush()
    expect(coordinator.stats().leases).toEqual([2])
    expect(source.stats.activeLeases).toBe(1)
    await coordinator.close()
  })

  it('bounds concurrent prepare tasks to the configured limit and reports safe errors only', async () => {
    const source = fake(PORTRAIT, {
      prepareDelayMs: 8,
      failPages: { 1: { code: 'corrupt', message: 'raw parser text', detail: 'raw detail' } },
    })
    const errors: { code: string; page: number; key: string }[] = []
    const coordinator = createComicRenderCoordinator({ document: source.document, maxConcurrent: 2, onError: (error) => errors.push(error) })
    const targets = [0, 1, 2, 3, 4].map((ordinal) => ({
      ordinal,
      request: requestFor(geometryOf(defined(PORTRAIT[ordinal]), ordinal), 1),
    }))
    coordinator.setWindow(targets)
    await coordinator.flush()
    expect(source.stats.peakInFlight).toBeLessThanOrEqual(2)
    expect(source.stats.peakInFlight).toBeGreaterThanOrEqual(2)
    expect(errors).toEqual([{ code: 'corrupt', page: 1, key: 'comics.error.corrupt' }])
    expect(JSON.stringify(errors)).not.toContain('raw parser')
    expect(coordinator.stats().errors).toBe(1)
    expect(coordinator.stats().leases).toEqual([0, 2, 3, 4])
    expect(source.stats.activeLeases).toBe(4)
    await coordinator.close()
    expect(source.stats.activeLeases).toBe(0)
  })
})

describe('reader surface with a fake source on phone and wide viewports', () => {
  it('phone paged: opens page 0, turns, jumps, rotates/zooms without losing the logical page, and releases on close', async () => {
    const source = fake(PORTRAIT)
    const settled: ReturnType<typeof createComicReader>['lastSettled']['value'][] = []
    const reader = createComicReader({
      document: source.document,
      viewportWidth: 390,
      viewportHeight: 844,
      controlsOpen: true,
      onSettled: (event) => settled.push(event),
    })
    await reader.start()
    // Visible spread first, then the bounded next-spread prefetch (no previous spread at page 0).
    expect(source.stats.prepareCalls.map((call) => call.ordinal)).toEqual([0, 1])
    expect(reader.pagedViews.value.map((view) => view.ordinal)).toEqual([0])
    expect(source.stats.activeLeases).toBeGreaterThanOrEqual(1)
    expect(reader.lastSettled.value).toMatchObject({
      reason: 'open',
      mode: 'paged',
      direction: 'ltr',
      ordinal: 0,
      page: 1,
      pageCount: 8,
      spread: { index: 0, pages: [0], range: { start: 0, end: 0 } },
      range: { start: 0, end: 0 },
      visible: [0],
      furthestVisible: 0,
      zoom: 1,
      rotation: 0,
    })
    await reader.flush()
    expect(reader.renderState.value.leases).toEqual([0, 1])

    expect(reader.next()).toBe(true)
    await reader.flush()
    expect(reader.lastSettled.value).toMatchObject({ reason: 'turn', ordinal: 1, range: { start: 1, end: 1 } })
    expect(reader.pagedViews.value.map((view) => view.ordinal)).toEqual([1])
    // The bounded window keeps previous, visible and next spread leases; nothing unbounded.
    expect(reader.renderState.value.leases).toEqual([0, 1, 2])
    expect(source.stats.activeLeases).toBe(3)

    expect(reader.prev()).toBe(true)
    await reader.flush()
    expect(reader.currentOrdinal.value).toBe(0)
    expect(reader.pagedViews.value.map((view) => view.ordinal)).toEqual([0])
    expect(reader.renderState.value.leases).toEqual([0, 1])
    expect(source.stats.activeLeases).toBe(2)

    expect(reader.jumpTo(5)).toBe(true)
    await reader.flush()
    expect(reader.lastSettled.value).toMatchObject({ reason: 'jump', ordinal: 5, page: 6 })
    expect(reader.labelOf(5)).toBe('p6')

    // Rotation, zoom/fit keep the logical page and emit their own reason.
    await reader.rotate(90)
    expect(reader.lastSettled.value).toMatchObject({ reason: 'rotation', ordinal: 5, rotation: 90 })
    await reader.zoomIn()
    expect(reader.zoom.value).toBe(1.25)
    expect(reader.lastSettled.value).toMatchObject({ reason: 'zoom', ordinal: 5, zoom: 1.25 })
    await reader.setFit('width')
    expect(reader.fit.value).toBe('width')
    expect(reader.lastSettled.value).toMatchObject({ reason: 'fit', ordinal: 5, fit: 'width' })
    await reader.resetZoom()
    expect(reader.zoom.value).toBe(1)
    expect(reader.currentOrdinal.value).toBe(5)

    // Direction toggle keeps the logical page.
    await reader.setDirection('rtl')
    expect(reader.direction.value).toBe('rtl')
    expect(reader.lastSettled.value).toMatchObject({ reason: 'direction', ordinal: 5, direction: 'rtl' })

  })

  it('keeps the old spread displayed and leased until the new visible spread is ready, then swaps and releases', async () => {
    const source = fake(PORTRAIT)
    const originalPrepare = source.document.preparePage.bind(source.document)
    let releasePage5!: () => void
    const page5Gate = new Promise<void>((resolve) => {
      releasePage5 = resolve
    })
    source.document.preparePage = async (ordinal, request, signal) => {
      if (ordinal === 5) await page5Gate
      return originalPrepare(ordinal, request, signal)
    }
    const reader = createComicReader({ document: source.document, viewportWidth: 390, viewportHeight: 844 })
    await reader.start()
    expect(reader.pagedViews.value.map((view) => view.ordinal)).toEqual([0])
    expect(reader.jumpTo(5)).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 0))
    // The new spread's lease is not ready: page 0 stays displayed and its lease is retained.
    expect(reader.pagedViews.value.map((view) => view.ordinal)).toEqual([0])
    expect(reader.coordinator.leaseOf(0)).not.toBeNull()
    expect(reader.renderState.value.leases).toContain(0)
    releasePage5()
    await reader.flush()
    expect(reader.pagedViews.value.map((view) => view.ordinal)).toEqual([5])
    expect(reader.coordinator.leaseOf(5)).not.toBeNull()
    // Retained old leases outside the new window are released after commit.
    expect(reader.coordinator.leaseOf(0)).toBeNull()
    expect(reader.renderState.value.leases).toEqual([4, 5, 6])
    await reader.close()
    expect(source.stats.activeLeases).toBe(0)
  })

  it('keeps a prefetched neighbour failure quiet until that page becomes visible', async () => {
    const source = fake(PORTRAIT, { failPages: { 1: { code: 'corrupt', message: 'raw neighbour failure' } } })
    const errors: unknown[] = []
    const reader = createComicReader({
      document: source.document,
      viewportWidth: 390,
      viewportHeight: 844,
      onError: (error) => errors.push(error),
    })
    await reader.start()
    await reader.flush()
    expect(reader.error.value).toBeNull()
    expect(errors).toEqual([])
    expect(reader.pagedViews.value.map((view) => view.ordinal)).toEqual([0])
    expect(reader.next()).toBe(true)
    await reader.flush()
    expect(reader.error.value).toEqual({ code: 'corrupt', page: 1, key: 'comics.error.corrupt' })
    expect(errors).toEqual([{ code: 'corrupt', page: 1, key: 'comics.error.corrupt' }])
    // The old page remains displayed (never a blank flash) while the error UI offers retry.
    expect(reader.pagedViews.value.map((view) => view.ordinal)).toEqual([0])
    await reader.close()
  })

  it('phone gestures: center tap toggles controls; edge tap/swipe turn; keys follow direction', async () => {
    const source = fake(PORTRAIT)
    const reader = createComicReader({ document: source.document, viewportWidth: 390, viewportHeight: 844, controlsOpen: false })
    await reader.start()
    expect(reader.handleTap(195, 400)).toBe('toggleControls')
    expect(reader.controlsOpen.value).toBe(true)
    expect(reader.handleTap(380, 400)).toBe('next')
    expect(reader.currentOrdinal.value).toBe(1)
    expect(reader.handleTap(10, 400)).toBe('prev')
    expect(reader.currentOrdinal.value).toBe(0)
    expect(reader.handleSwipe({ dx: -120, dy: 4, durationMs: 150 })).toBe('next')
    expect(reader.currentOrdinal.value).toBe(1)
    expect(reader.handleKey({ key: 'ArrowLeft' })).toEqual({ type: 'prev' })
    expect(reader.currentOrdinal.value).toBe(0)

    await reader.setDirection('rtl')
    expect(reader.handleTap(10, 400)).toBe('next') // RTL left edge = Next
    expect(reader.currentOrdinal.value).toBe(1)
    expect(reader.handleTap(380, 400)).toBe('prev')
    expect(reader.currentOrdinal.value).toBe(0)
    expect(reader.handleSwipe({ dx: 120, dy: 4, durationMs: 150 })).toBe('next')
    expect(reader.currentOrdinal.value).toBe(1)
    expect(reader.handleKey({ key: 'ArrowLeft' })).toEqual({ type: 'next' })
    expect(reader.currentOrdinal.value).toBe(2)

    // Jump validation.
    reader.toggleControls(false)
    reader.openJump()
    expect(reader.controlsOpen.value).toBe(false)
    expect(reader.jumpOpen.value).toBe(true)
    expect(reader.submitJump('0')).toBe(false)
    expect(reader.jumpInvalid.value).toBe(true)
    expect(reader.submitJump('999')).toBe(false)
    expect(reader.submitJump('3')).toBe(true)
    expect(reader.jumpInvalid.value).toBe(false)
    expect(reader.jumpOpen.value).toBe(false)
    expect(reader.currentOrdinal.value).toBe(2)
    await reader.close()
    expect(source.stats.activeLeases).toBe(0)
    expect(source.stats.closed).toBe(true)
  })

  it('wide viewport: spreads pair pages, cover/offset override works, and both pages own leases', async () => {
    const source = fake(PORTRAIT)
    const reader = createComicReader({
      document: source.document,
      viewportWidth: 1024,
      viewportHeight: 768,
      controlsOpen: true,
    })
    await reader.start()
    expect(reader.lastSettled.value).toMatchObject({
      reason: 'open',
      spread: { index: 0, pages: [0], range: { start: 0, end: 0 } },
      visible: [0],
    })
    expect(reader.spreads.value.spreadEnabled).toBe(true)
    await reader.flush()
    // Page 0 visible plus the next spread (pages 1 and 2) prefetched, bounded to one spread.
    expect(source.stats.activeLeases).toBe(3)
    expect([...new Set(source.stats.prepareCalls.map((call) => call.ordinal))].sort((a, b) => a - b)).toEqual([0, 1, 2])
    expect(reader.next()).toBe(true)
    await reader.flush()
    expect(reader.lastSettled.value).toMatchObject({
      reason: 'turn',
      ordinal: 1,
      spread: { index: 1, pages: [1, 2], range: { start: 1, end: 2 } },
      range: { start: 1, end: 2 },
      visible: [1, 2],
      furthestVisible: 2,
    })
    // Visible spread [1, 2], next spread [3, 4], previous spread [0]: three spreads at most.
    expect(source.stats.activeLeases).toBe(5)
    expect([...new Set(source.stats.prepareCalls.map((call) => call.ordinal))].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4])

    await reader.setCoverOffset(1)
    expect(reader.settings.value.coverOffset).toBe(1)
    expect(reader.lastSettled.value).toMatchObject({
      reason: 'pairing',
      ordinal: 1,
      spread: { pages: [0, 1], range: { start: 0, end: 1 } },
    })
    expect(reader.currentOrdinal.value).toBe(1) // logical page kept

    const frame = defined(reader.pagedFrame.value)
    expect(frame.pages).toHaveLength(2)
    // RTL/LTR placement: two halves side by side, no split within a page.
    expect(defined(frame.pages[0]).box.width).toBeLessThanOrEqual(512)
    expect(defined(frame.pages[1]).box.width).toBeLessThanOrEqual(512)
    await reader.close()
  })

  it('keeps a wide page whole in the viewport and does not pair it with a neighbour', async () => {
    const pages: FakePageSpec[] = [
      { width: 1000, height: 1414 },
      { width: 1000, height: 1414 },
      { width: 1800, height: 1000 },
      { width: 1000, height: 1414 },
      { width: 1000, height: 1414 },
    ]
    const source = fake(pages)
    const reader = createComicReader({ document: source.document, viewportWidth: 1024, viewportHeight: 768 })
    await reader.start()
    expect(reader.currentSpread.value.pages).toEqual([0])
    expect(reader.next()).toBe(true)
    await reader.flush()
    expect(reader.currentSpread.value.pages).toEqual([1])
    expect(reader.next()).toBe(true)
    await reader.flush()
    expect(reader.currentSpread.value.pages).toEqual([2])
    expect(reader.pagedViews.value).toHaveLength(1)
    expect(reader.next()).toBe(true)
    await reader.flush()
    expect(reader.currentSpread.value.pages).toEqual([3, 4])
    await reader.close()
  })

  it('vertical mode: virtualizes visible pages, anchors scroll by page+fraction, settles without slivers, and restores the same page', async () => {
    const pages: FakePageSpec[] = Array.from({ length: 12 }, (_, ordinal) => ({
      width: 1000,
      height: ordinal % 2 === 0 ? 1500 : 2000,
    }))
    const source = fake(pages, { omitManifestPages: true, describeDelayMs: 0 })
    const reader = createComicReader({
      document: source.document,
      viewportWidth: 390,
      viewportHeight: 844,
      mode: 'vertical',
      overscanPx: 200,
      controlsOpen: true,
    })
    await reader.start()
    // Geometry is lazy: only the initial mounted window was described/prepared.
    expect(source.stats.describeCalls.sort((a, b) => a - b)).toEqual([0, 1])
    expect(source.stats.prepareCalls.map((call) => call.ordinal).sort((a, b) => a - b)).toEqual([0, 1])
    expect(reader.lastSettled.value).toMatchObject({ reason: 'open', mode: 'vertical', ordinal: 0, range: { start: 0, end: 0 } })

    const layout = reader.verticalLayout.value
    const page2Top = defined(layout.items[2]).top
    reader.setScrollTop(page2Top + 100)
    await reader.flush()
    expect(reader.offsetFraction.value).toBeGreaterThan(0)
    expect(reader.currentOrdinal.value).toBe(2)
    const settledBefore = reader.lastSettled.value
    reader.settleScroll()
    expect(reader.lastSettled.value).not.toBe(settledBefore)
    expect(reader.lastSettled.value).toMatchObject({ reason: 'scroll', mode: 'vertical', ordinal: 2 })
    // Repeating the same scroll position does not announce another settled event.
    const settledAfter = reader.lastSettled.value
    reader.settleScroll()
    expect(reader.lastSettled.value).toBe(settledAfter)

    // Width change preserves the page + local fraction anchor.
    expect(reader.currentOrdinal.value).toBe(2)
    const beforeFraction = reader.offsetFraction.value
    await reader.setViewport(780, 844)
    expect(reader.currentOrdinal.value).toBe(2)
    expect(reader.offsetFraction.value).toBeCloseTo(beforeFraction, 3)
    expect(reader.scrollTopTarget.value).toBeGreaterThan(page2Top)

    // Mode switch back to paged keeps the same logical page, then mode back to vertical.
    await reader.setMode('paged')
    expect(reader.mode.value).toBe('paged')
    expect(reader.currentOrdinal.value).toBe(2)
    expect(reader.lastSettled.value).toMatchObject({ reason: 'mode', mode: 'paged', ordinal: 2 })
    await reader.setMode('vertical')
    expect(reader.currentOrdinal.value).toBe(2)
    expect(reader.lastSettled.value).toMatchObject({ reason: 'mode', mode: 'vertical', ordinal: 2 })
    await reader.close()
    expect(source.stats.activeLeases).toBe(0)
  })

  it('vertical controls Prev/Next move by page and clamp, and keyboard scroll settles', async () => {
    const pages: FakePageSpec[] = Array.from({ length: 5 }, () => ({ width: 1000, height: 2000 }))
    const source = fake(pages)
    const reader = createComicReader({ document: source.document, viewportWidth: 390, viewportHeight: 844, mode: 'vertical' })
    await reader.start()
    expect(reader.next()).toBe(true)
    expect(reader.currentOrdinal.value).toBe(1)
    expect(reader.lastSettled.value).toMatchObject({ reason: 'turn', ordinal: 1 })
    expect(reader.prev()).toBe(true)
    expect(reader.currentOrdinal.value).toBe(0)
    expect(reader.prev()).toBe(false)
    expect(reader.handleKey({ key: 'PageDown' })).toEqual({ type: 'scroll', delta: 675 })
    expect(reader.scrollTop.value).toBeGreaterThan(0)
    expect(reader.lastSettled.value).toMatchObject({ reason: 'scroll', mode: 'vertical' })
    await reader.close()
  })

  it('cancels stale renders after rapid zoom/rotation and reports a safe error without advancing past a failed page', async () => {
    const source = fake(PORTRAIT, { prepareDelayMs: 12, ignoreAbort: true })
    const reader = createComicReader({ document: source.document, viewportWidth: 390, viewportHeight: 844 })
    await reader.start()
    const zoomPromise = reader.zoomIn()
    await Promise.resolve()
    const rotatePromise = reader.rotate(90)
    await Promise.all([zoomPromise, rotatePromise])
    await reader.flush()
    expect(reader.renderState.value.staleDiscarded).toBeGreaterThanOrEqual(1)
    expect(source.stats.canceledLeases).toBeGreaterThanOrEqual(1)
    // Visible page plus the bounded neighbour prefetch.
    expect(source.stats.activeLeases).toBe(2)
    expect(reader.coordinator.leaseOf(0)?.generation).toBeGreaterThan(0)
    expect(source.stats.prepareCalls.at(-1)?.rotation).toBe(90)
    await reader.close()

    const failing = fake(PORTRAIT, {
      failPages: { 0: { code: 'corrupt', message: 'raw parse failure', detail: 'internal detail' } },
    })
    const errors: unknown[] = []
    const failingReader = createComicReader({
      document: failing.document,
      viewportWidth: 390,
      viewportHeight: 844,
      onError: (error) => errors.push(error),
    })
    await failingReader.start()
    expect(failingReader.error.value).toEqual({ code: 'corrupt', page: 0, key: 'comics.error.corrupt' })
    expect(JSON.stringify(failingReader.error.value)).not.toContain('raw parse')
    expect(errors).toEqual([{ code: 'corrupt', page: 0, key: 'comics.error.corrupt' }])
    expect(failingReader.currentOrdinal.value).toBe(0)
    expect(failingReader.coordinator.leaseOf(0)).toBeNull()
    await failingReader.close()
  })

  it('Escape closes jump, then controls, then the reader; close emits a settled close event and releases everything', async () => {
    const source = fake(PORTRAIT)
    const events: string[] = []
    const reader = createComicReader({
      document: source.document,
      viewportWidth: 390,
      viewportHeight: 844,
      controlsOpen: true,
      onSettled: (event) => events.push(event.reason),
      onClose: () => events.push('closed'),
    })
    await reader.start()
    reader.openJump()
    expect(reader.handleKey({ key: 'Escape' })).toEqual({ type: 'escape', target: 'jump' })
    expect(reader.jumpOpen.value).toBe(false)
    expect(reader.handleKey({ key: 'Escape' })).toEqual({ type: 'escape', target: 'controls' })
    expect(reader.controlsOpen.value).toBe(false)
    expect(reader.handleKey({ key: 'Escape' })).toEqual({ type: 'escape', target: 'reader' })
    await new Promise((resolve) => setTimeout(resolve, 0))
    await reader.stop()
    expect(events).toContain('close')
    expect(events).toContain('closed')
    expect(source.stats.activeLeases).toBe(0)
    expect(source.stats.closed).toBe(true)
  })
})

describe('demo measurements with synthetic pages (phone, wide, vertical)', () => {
  it('records visible windows and decoded leases/bytes per viewport mode', async () => {
    const measurements: Record<string, number | string | number[]>[] = []
    for (const scenario of [
      { name: 'phone-paged', width: 390, height: 844, mode: 'paged' as const },
      { name: 'wide-spread', width: 1024, height: 768, mode: 'paged' as const },
      { name: 'phone-vertical', width: 390, height: 844, mode: 'vertical' as const },
    ]) {
      const pages: FakePageSpec[] = Array.from({ length: 30 }, (_, ordinal) => ({
        width: 1000,
        height: ordinal % 3 === 0 ? 1500 : 1414,
      }))
      const source = fake(pages)
      const reader = createComicReader({
        document: source.document,
        viewportWidth: scenario.width,
        viewportHeight: scenario.height,
        mode: scenario.mode,
        overscanPx: 600,
      })
      await reader.start()
      const leases = reader.renderState.value.leases
      measurements.push({
        scenario: scenario.name,
        pageCount: reader.pageCount.value,
        visible: [...reader.visiblePages.value],
        mountedOrLeased: leases.length,
        leases: [...leases],
        decodedLeases: source.stats.decodedLeases,
        decodedBytes: source.stats.decodedBytes,
        peakInFlight: source.stats.peakInFlight,
        prepareCalls: source.stats.prepareCalls.length,
      })
      expect(leases.length).toBeGreaterThan(0)
      expect(leases.length).toBeLessThan(reader.pageCount.value)
      expect(source.stats.decodedBytes).toBeGreaterThan(0)
      expect(source.stats.peakInFlight).toBeLessThanOrEqual(2)
      await reader.close()
      expect(source.stats.activeLeases).toBe(0)
    }
    // Keep the demo table visible in the targeted test output for the U1 report.
    console.info('comic reader surface demo measurements', JSON.stringify(measurements))
    expect(measurements).toHaveLength(3)
    expect(defined(measurements[0]).scenario).toBe('phone-paged')
  })
})

describe('surface source boundaries and UI invariants', () => {
  const componentDir = resolve(process.cwd(), 'app/components/comics')
  const files = readdirSync(componentDir).filter((name) => /\.(ts|vue)$/.test(name))
  const read = (name: string) => readFileSync(resolve(componentDir, name), 'utf8')
  const readApp = (path: string) => readFileSync(resolve(process.cwd(), 'app', path), 'utf8')

  it('imports only reader-engine contracts/helpers and Vue, with no PDF/CBZ/ZIP/Folio heavy modules or app stores', () => {
    expect(files.length).toBeGreaterThanOrEqual(5)
    for (const name of files) {
      const source = read(name)
      const importLines = source.split('\n').filter((line) => /^\s*(import|export)\b.*\bfrom\b/.test(line) || /^\s*import\s*\(/.test(line))
      for (const line of importLines) {
        expect(line, `${name}: ${line}`).not.toMatch(/pdfjs|formats\/|reader\/|folio|fflate|zip\.js|\.zip|\.cbz|cbz|cbt|cbr|cb7/i)
        expect(line, `${name}: ${line}`).not.toMatch(/~\/stores|~\/data|~\/pages|~\/composables|useI18n|useRoute|useRouter|plugins\/|comicAssets|readerChunks/)
      }
      expect(source, name).not.toMatch(/\bnew Worker\b|import\.meta\.url.*worker/i)
      expect(source, name).not.toMatch(/panelMap|panel-map|detectPanels|guidedView/i)
    }
  })

  it('keeps the full-page surface accessible, touch-sized, safe-area aware, Reduce-Motion aware and free of raw errors', () => {
    const readerVue = read('ComicReader.vue')
    expect(readerVue).toContain('role="dialog"')
    expect(readerVue).toContain('aria-modal="true"')
    expect(readerVue).toContain('aria-live="polite"')
    expect(readerVue).toContain('data-testid="comic.pageIndicator"')
    expect(readerVue).toContain('data-testid="comic.controls"')
    expect(readerVue).toContain('data-testid="comic.jump"')
    expect(readerVue).toContain('data-testid="comic.error"')
    expect(readerVue).toContain('--size-touch, 44px')
    expect(readerVue).toContain('--safe-area-top')
    expect(readerVue).toContain('--safe-area-bottom')
    expect(readerVue).toContain('prefers-reduced-motion')
    expect(readerVue).toContain('useModalLayer')
    expect(readerVue).toContain('useBackDismiss')
    expect(readerVue).toContain('@pointerdown')
    expect(readerVue).toContain('@keydown')
    expect(readerVue).toContain('verticalViews')
    expect(readerVue).not.toMatch(/filter:\s*invert|mix-blend|hue-rotate/)
    expect(readerVue).not.toContain('error.message')
    expect(readerVue).not.toContain('error.detail')
    const pageVue = read('ComicPage.vue')
    expect(pageVue).toContain('role="img"')
    expect(pageVue).toContain(':aria-label="alt"')
    expect(pageVue).toContain('filter: none')
    expect(pageVue).not.toMatch(/filter:\s*invert/)
    // A canvas lease mounts its own canvas node directly: no template canvas or duplicate copy.
    expect(pageVue).not.toContain('<canvas')
    expect(pageVue).toContain('appendChild(canvas)')
    expect(pageVue).toContain("data-testid', 'comic.pageCanvas'")
    // One initial centered spinner/label, hidden from the turn path; error/retry stays real UI.
    expect(readerVue).toContain('data-testid="comic.preparing"')
    expect(readerVue).toContain('role="status"')
    expect(readerVue).toContain('aria-busy="true"')
    expect(readerVue).toContain('initialLoading')
    expect(readerVue).toContain('<UiSpinner')
    expect(readerVue).toContain('@ready="onPageReady(view.ordinal)"')
    expect(readerVue).not.toContain('Loading page')
    expect(readerVue).toContain('data-testid="comic.error"')
    expect(readerVue).toContain('data-testid="comic.retry"')
    expect(readerVue).toContain('data-testid="comic.search"')
    expect(readerVue).toContain('data-testid="comic.contents"')
    // The PDF room defaults to pure black OLED with dark chrome/sheet tokens, independent of the prose theme.
    expect(readerVue).toContain("{ open: true, theme: 'black', keepAwake: true }")
    // The PDF reader is always the printed style: no classic chrome or style switch.
    expect(readerVue).not.toContain('chromeStyle')
    expect(readerVue).not.toContain('data-style')
    expect(readerVue).not.toContain('data-testid="comic.top"')
    expect(readerVue).not.toContain('data-testid="comic.bottom"')
    expect(readerVue).not.toContain('data-testid="comic.scrub"')
    expect(readerVue).not.toContain('classicScrub')
    expect(readerVue).toContain('data-testid="comic.scrubber"')
    expect(readerVue).toContain('data-testid="comic.scrubTrack"')
    expect(readerVue).toContain('data-testid="comic.assist.previous"')
    expect(readerVue).toContain('data-testid="comic.assist.next"')
    // The screen stays on while the PDF reader is open (Screen Wake Lock API, shared keepAwake setting).
    expect(readerVue).toContain('wakeLock')
    expect(readerVue).toContain("request('screen')")
    expect(readerVue).toContain('visibilitychange')
    expect(readerVue).toContain('applyWakeLock')
    expect(readerVue).toContain('releaseWake')
    expect(readerVue).toContain('keepAwakeChange')
    expect(readerVue).toContain('themeChange:')
    expect(readerVue).toContain('const roomNow = computed')
    expect(readerVue).toContain(':data-room="roomNow"')
    expect(readerVue).toContain(':data-theme="themeNow"')
    expect(readerVue).toContain(".comic-reader[data-room='black']")
    expect(readerVue).toContain('--color-surface: #000')
    expect(readerVue).toContain('data-testid="comic.room"')
    expect(readerVue).toContain("testid: 'comic.room.black'")
    expect(readerVue).toContain("testid: 'comic.room.sepia'")
    expect(readerVue).toContain("testid: 'comic.room.light'")
    expect(readerVue).toContain("emit('themeChange'")
    expect(readerVue).toContain('role="radiogroup"')
    expect(readerVue).toContain('testid="comic.jumpSheet"')
    expect(readerVue).not.toContain('comic.type')
    // Controls sheet has no jump input and no autofocus; jump lives in its own sheet.
    const controlsPanel = readerVue.slice(readerVue.indexOf('testid="comic.controlsPanel"'), readerVue.indexOf('testid="comic.jumpSheet"'))
    expect(controlsPanel).toContain('data-testid="comic.jump"')
    expect(controlsPanel).not.toContain('comic.jumpInput')
    expect(controlsPanel).not.toContain('comic.jumpForm')
    expect(controlsPanel).not.toContain('data-autofocus')
    // The PDF controls sheet follows the standard Aa sheet: Layout, Room swatches, Direction, Zoom, rows, Keep the screen on.
    expect(controlsPanel).not.toContain('comic.fit')
    expect(controlsPanel).not.toContain('comic.fitPage')
    expect(controlsPanel).not.toContain('comic.fitWidth')
    expect(controlsPanel).not.toContain('data-testid="comic.previous"')
    expect(controlsPanel).not.toContain('data-testid="comic.next"')
    for (const id of ['comic.mode', 'comic.room', 'comic.direction', 'comic.zoomLevelRow', 'comic.rotate', 'comic.jump', 'comic.keepAwake']) {
      expect(controlsPanel).toContain(id)
    }
    const order = ['comic.mode', 'comic.room', 'comic.direction', 'comic.zoomLevelRow', 'comic.rotate', 'comic.jump', 'comic.keepAwake']
    const positions = order.map((id) => controlsPanel.indexOf(id))
    expect(positions.every((position) => position >= 0)).toBe(true)
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)
    // Reset zoom is integrated in the zoom row alongside the minus/percentage/plus controls.
    const zoomRowStart = controlsPanel.indexOf('data-testid="comic.zoomLevelRow"')
    const zoomRow = controlsPanel.slice(zoomRowStart, controlsPanel.indexOf('</UiRow>', zoomRowStart))
    expect(zoomRow).toContain('data-testid="comic.zoomReset"')
    expect(zoomRow).toContain('data-testid="comic.zoomOut"')
    expect(zoomRow).toContain('data-testid="comic.zoomLevel"')
    expect(zoomRow).toContain('data-testid="comic.zoomIn"')
    // Keep the screen on is a switch row with a quiet hint under it, like the standard Aa sheet.
    expect(controlsPanel).toContain('UiSwitchRow')
    expect(controlsPanel).toContain('testid="comic.keepAwake"')
    expect(controlsPanel).toContain('data-testid="comic.keepAwakeHint"')
    expect(controlsPanel).toContain('keepAwakeOn')
    expect(controlsPanel).toContain('keepAwakeOff')
    const jumpSheet = readerVue.slice(readerVue.indexOf('testid="comic.jumpSheet"'), readerVue.indexOf('<ComicContents'))
    expect(jumpSheet).toContain('data-testid="comic.jumpForm"')
    expect(jumpSheet).toContain('data-testid="comic.jumpInput"')
    expect(jumpSheet).not.toContain('data-autofocus')
    // Pressing Contents opens the contents sheet, never controls or jump.
    const openContentsBody = readerVue.slice(readerVue.indexOf('function openContents()'), readerVue.indexOf('async function loadOutline()'))
    expect(openContentsBody).not.toContain('reader.openJump')
    expect(openContentsBody).not.toContain('toggleControls(true)')
    const contentsVue = read('ComicContents.vue')
    expect(contentsVue).toContain('testid="comic.contentsSheet"')
    expect(contentsVue).toContain('comic.contentsSheet.item.')
    expect(contentsVue).toContain('comic.contentsSheet.none')
    expect(contentsVue).toContain('scrollIntoView')
    const searchVue = read('ComicSearch.vue')
    for (const testid of [
      'comic.searchPalette',
      'comic.search.query',
      'comic.search.clear',
      'comic.search.cancel',
      'comic.searchBackdrop',
      'comic.search.hit',
      'comic.search.none',
      'comic.search.noText',
      'comic.search.count',
    ]) {
      expect(searchVue).toContain(testid)
    }
    expect(searchVue).toContain('input.value?.focus')
  })

  it('shows the initial loading spinner on import/open waits and stays reduced-motion friendly', () => {
    const ebookVue = readApp('components/book/Ebook.vue')
    expect(ebookVue).toContain('data-testid="book.ebookAdding"')
    expect(ebookVue).toContain('<UiSpinner')
    expect(ebookVue).toContain("comics.preparing")
    expect(ebookVue).toContain('bookEbook.adding')
    expect(ebookVue).toContain('role="status"')
    const bookPage = readApp('pages/book/[key].vue')
    const bookSheet = readApp('components/book/DetailSheet.vue')
    const bookReader = readApp('components/book/DetailReader.vue')
    const bookSources = `${bookPage}\n${readApp('components/book/DetailBody.vue')}\n${bookReader}`
    expect(bookReader).toContain('data-testid="book.comicOpening"')
    expect(bookReader).toContain(':data-room="reader.settings.comicTheme"')
    expect(bookReader).toContain(':data-theme="comicLoaderTheme"')
    expect(bookReader).toContain(':theme="reader.settings.comicTheme"')
    expect(bookReader).toContain('@theme-change="reader.settings.comicTheme = $event"')
    expect(bookReader).toContain(':keep-awake="reader.settings.keepAwake"')
    expect(bookReader).toContain('@keep-awake-change="reader.settings.keepAwake = $event"')
    expect(bookSources).not.toContain('chromeStyle')
    expect(bookSources).not.toContain(':chrome-style')
    expect(bookSources).not.toContain(':fit="openComicState.layout?.fit"')
    expect(bookReader).toContain(".comic-opening[data-room='black']")
    expect(bookSources).not.toContain('comicAppTheme')
    expect(bookSources).not.toContain('const comicTheme')
    expect(bookSources).not.toMatch(/reader\.settings\.theme\s*=/)
    expect(bookReader).toContain('role="status"')
    expect(bookReader).toContain('aria-busy="true"')
    expect(bookReader).toContain('<UiSpinner')
    expect(bookSheet).toContain(':inert="body?.comicOpening || undefined"')
    expect(bookPage).not.toContain('comicOpening')
    expect(bookReader).toContain("t('comics.preparing')")
    const spinner = readFileSync(resolve(process.cwd(), 'app/components/ui/Spinner.vue'), 'utf8')
    expect(spinner).toContain('aria-hidden="true"')
    expect(spinner).toContain('prefers-reduced-motion: reduce')
    expect(spinner).toContain('animation: none')
  })

  it('guards delayed wake-lock requests and announces zoom changes politely', () => {
    const readerVue = read('ComicReader.vue')
    expect(readerVue).toContain('wakeDisposed')
    expect(readerVue).toContain('wakeEpoch')
    expect(readerVue).toContain('epoch !== wakeEpoch')
    expect(readerVue).toContain("document.visibilityState === 'hidden'")
    expect(readerVue).toContain('await sentinel.release()')
    expect(readerVue).toContain('controlsButton')
    const flatReader = squash(readerVue)
    const zoomStart = flatReader.indexOf('data-testid="comic.zoomLevelRow"')
    const zoom = flatReader.slice(zoomStart, flatReader.indexOf('data-testid="comic.rotate"', zoomStart))
    expect(zoom).toMatch(/data-testid="comic\.zoomLevel"[^>]*aria-hidden="true"/)
    expect(zoom).toContain(squash('<span class="sr-only" role="status" aria-live="polite">{{ zoomText }}</span>'))
    expect(zoom).toContain(':aria-label="words.zoomReset"')
    expect(zoom).not.toContain('<UiButton')
    expect(readerVue).not.toContain('directionModel ===')
    expect(readerVue).toContain('disabled:text-ink-ghost')
    expect(readerVue).toContain(':value="pairingLabel"')
  })
})
