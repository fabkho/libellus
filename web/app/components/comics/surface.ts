/**
 * Pure layout, navigation, input and error helpers for the full-page comic reader surface (U1).
 *
 * Framework-free (no Vue, Nuxt, i18n, stores or format adapters). It consumes only the
 * `@libellus/reader-engine` contracts (types/geometry/limits): PageDocument geometry is the upright
 * source basis; spreads, fit/zoom/pan, vertical virtualization, keyboard/touch alternatives and
 * settled events are derived here so the Vue surface stays a thin binding.
 *
 * V1 is full-page reading only: no panel maps, crops, detection or player types exist here.
 */
import {
  applyMatrix,
  buildSpreads,
  computeViewport,
  intrinsicPageGeometry,
  rotationOf,
  spreadGeometry,
  type FitMode,
  type Matrix,
  type PageGeometry,
  type ReadingDirection,
  type Rotation,
  type Spread,
  type SpreadLayout,
  type ViewportGeometry,
  type ViewportRequest,
} from '@libellus/reader-engine/geometry'
import { MAX_CANVAS_PIXELS, MAX_CANVAS_SIDE } from '@libellus/reader-engine/limits'
import type { DocumentManifest, DocumentPage, ReaderErrorCode, SourceRect } from '@libellus/reader-engine/types'

// ---------------------------------------------------------------------------
// Constants and simple value types
// ---------------------------------------------------------------------------

export type ComicMode = 'paged' | 'vertical'
export type ComicFit = 'page' | 'width'
export type ComicSpreadMode = 'auto' | 'single' | 'spread'
export type ComicSettledReason =
  | 'open'
  | 'restore'
  | 'turn'
  | 'jump'
  | 'mode'
  | 'direction'
  | 'pairing'
  | 'fit'
  | 'zoom'
  | 'rotation'
  | 'resize'
  | 'scroll'
  | 'close'

export interface ComicPageRange {
  /** Zero-based first logical ordinal in the range (inclusive). */
  readonly start: number
  /** Zero-based last logical ordinal in the range (inclusive). */
  readonly end: number
}

export interface ComicSpreadView {
  readonly index: number
  readonly pages: readonly number[]
  readonly range: ComicPageRange
}

export interface ComicSettled {
  readonly type: 'comic-settled'
  readonly reason: ComicSettledReason
  readonly mode: ComicMode
  readonly direction: ReadingDirection
  /** Zero-based logical anchor ordinal. */
  readonly ordinal: number
  /** One-based display page derived from ordinal (no label parsing). */
  readonly page: number
  readonly pageCount: number
  readonly label?: string
  /** Paged spread grouping of the current page; single in vertical mode. */
  readonly spread: ComicSpreadView
  /** Inclusive logical range on screen: spread range in paged, settled reading window in vertical. */
  readonly range: ComicPageRange
  readonly visible: readonly number[]
  /** Highest logical ordinal of the settled range (progress candidates use this). */
  readonly furthestVisible: number
  readonly atStart: boolean
  readonly atEnd: boolean
  readonly fit: ComicFit
  readonly zoom: number
  readonly rotation: Rotation
  /** Within-page vertical anchor fraction (0–1) when mode is vertical. */
  readonly offsetFraction: number
  /** Effective cover-offset setting (0 = cover alone, 1 = pair from first page). */
  readonly coverOffset?: 0 | 1 | null
  /** Explicit pairing override, null when none (the effective coverOffset still reflects hints/overrides). */
  readonly pairing?: 'cover' | 'offset' | null
}

export interface ComicSurfaceError {
  readonly code: ReaderErrorCode
  readonly page: number
  readonly key: string
}

export interface ComicSettingsInput {
  direction?: ReadingDirection | null
  spread?: ComicSpreadMode
  coverOffset?: 0 | 1 | null
  pairing?: 'cover' | 'offset' | null
}

export interface ComicSettings {
  readonly direction: ReadingDirection
  readonly spreadMode: ComicSpreadMode
  readonly coverOffset: 0 | 1
  readonly widePages: readonly number[]
}

export const SPREAD_MIN_WIDTH = 720
export const WIDE_PAGE_ASPECT = 1.2
export const MIN_ZOOM = 1
export const MAX_ZOOM = 4
export const ZOOM_STEP = 1.25
export const PAN_KEY_STEP = 48
export const VERTICAL_OVERSCAN_PX = 600
export const VERTICAL_SETTLE_RATIO = 0.5
export const SWIPE_MIN_DISTANCE = 48
export const SWIPE_MAX_DURATION_MS = 1000
export const TAP_SLOP_PX = 12
export const EDGE_TAP_FRACTION = 0.25
const FALLBACK_ASPECT = 1 / 1.4142

export interface Pan {
  readonly x: number
  readonly y: number
}

export interface PanBounds {
  readonly minX: number
  readonly maxX: number
  readonly minY: number
  readonly maxY: number
}

// ---------------------------------------------------------------------------
// Manifest / settings / geometry fallbacks
// ---------------------------------------------------------------------------

export function finitePageCount(manifest: Pick<DocumentManifest, 'pageCount'>): number {
  return Number.isFinite(manifest.pageCount) ? Math.max(0, Math.trunc(manifest.pageCount)) : 0
}

export function clampOrdinal(ordinal: number, pageCount: number): number {
  if (!Number.isFinite(ordinal)) return 0
  return Math.min(Math.max(0, Math.trunc(ordinal)), Math.max(0, pageCount - 1))
}

/** Build an upright geometry from a bounded manifest page descriptor when dimensions are known. */
export function geometryFromDescriptor(page: DocumentPage): PageGeometry | null {
  const width = page.width
  const height = page.height
  if (!Number.isFinite(width) || !Number.isFinite(height) || !width || !height || width <= 0 || height <= 0) return null
  return intrinsicPageGeometry(page.ordinal, [0, 0, width, height], page.intrinsicRotation ?? 0, 1)
}

export function fallbackPageGeometry(ordinal: number, aspect = FALLBACK_ASPECT): PageGeometry {
  const width = 1000
  const height = Math.max(1, Math.round(width / (Number.isFinite(aspect) && aspect > 0 ? aspect : FALLBACK_ASPECT)))
  return intrinsicPageGeometry(ordinal, [0, 0, width, height], 0, 1)
}

export function geometryForOrdinal(
  ordinal: number,
  manifest: DocumentManifest,
  geometries?: ReadonlyMap<number, PageGeometry> | readonly PageGeometry[],
): PageGeometry {
  const fromMap =
    geometries instanceof Map
      ? geometries.get(ordinal)
      : Array.isArray(geometries)
        ? geometries.find((geometry) => geometry.ordinal === ordinal)
        : undefined
  if (fromMap) return fromMap
  const descriptor = manifest.pages?.[ordinal]
  if (descriptor) {
    const fromDescriptor = geometryFromDescriptor(descriptor)
    if (fromDescriptor) return fromDescriptor
  }
  return fallbackPageGeometry(ordinal)
}

export function resolveComicSettings(
  manifest: DocumentManifest,
  input: ComicSettingsInput = {},
  knownGeometries: readonly PageGeometry[] = [],
): ComicSettings {
  const hints = manifest.hints
  const direction: ReadingDirection =
    input.direction === 'ltr' || input.direction === 'rtl'
      ? input.direction
      : hints.direction === 'ltr' || hints.direction === 'rtl'
        ? hints.direction
        : 'ltr'
  const spreadMode: ComicSpreadMode = input.spread ?? 'auto'
  let coverOffset: 0 | 1
  if (input.coverOffset === 0 || input.coverOffset === 1) coverOffset = input.coverOffset
  else if (input.pairing === 'offset') coverOffset = 1
  else if (input.pairing === 'cover') coverOffset = 0
  else if (hints.coverOffset === 0 || hints.coverOffset === 1) coverOffset = hints.coverOffset
  else if (hints.pairing === 'offset') coverOffset = 1
  else coverOffset = 0

  const wide = new Set<number>()
  const pageCount = finitePageCount(manifest)
  for (const ordinal of hints.widePages ?? []) if (Number.isInteger(ordinal) && ordinal >= 0 && ordinal < pageCount) wide.add(ordinal)
  for (const geometry of knownGeometries) {
    if (geometry.ordinal >= 0 && geometry.ordinal < pageCount && geometry.aspect > WIDE_PAGE_ASPECT) wide.add(geometry.ordinal)
  }
  return { direction, spreadMode, coverOffset, widePages: [...wide].sort((a, b) => a - b) }
}

// ---------------------------------------------------------------------------
// Spreads
// ---------------------------------------------------------------------------

export function spreadEnabledAt(viewportWidth: number, viewportHeight: number, mode: ComicMode, spreadMode: ComicSpreadMode): boolean {
  if (mode !== 'paged') return false
  if (spreadMode === 'single') return false
  if (spreadMode === 'spread') return true
  return viewportWidth >= SPREAD_MIN_WIDTH && viewportWidth > viewportHeight
}

export interface ComicSurfaceSpreadLayout extends SpreadLayout {
  readonly spreadEnabled: boolean
  readonly direction: ReadingDirection
  readonly widePages: readonly number[]
}

export function buildSurfaceSpreads(input: {
  manifest: DocumentManifest
  settings: ComicSettings
  mode: ComicMode
  viewportWidth: number
  viewportHeight: number
}): ComicSurfaceSpreadLayout {
  const pageCount = finitePageCount(input.manifest)
  const length = pageCount
  const enabled = spreadEnabledAt(input.viewportWidth, input.viewportHeight, input.mode, input.settings.spreadMode)
  const allWide = enabled ? input.settings.widePages : Array.from({ length }, (_, ordinal) => ordinal)
  const layout = buildSpreads({
    pageCount,
    direction: input.settings.direction,
    coverOffset: enabled ? input.settings.coverOffset : 0,
    wide: allWide,
  })
  return { ...layout, spreadEnabled: enabled, direction: input.settings.direction, widePages: input.settings.widePages }
}

export function spreadRange(spread: Pick<Spread, 'pages'>): ComicPageRange {
  if (!spread.pages.length) return { start: 0, end: 0 }
  let start = Number.POSITIVE_INFINITY
  let end = Number.NEGATIVE_INFINITY
  for (const page of spread.pages) {
    if (page < start) start = page
    if (page > end) end = page
  }
  return { start, end }
}

export function spreadIndexOfOrdinal(layout: SpreadLayout, ordinal: number): number {
  if (!layout.spreads.length) return 0
  const mapped = layout.spreadOfPage[ordinal]
  const index = typeof mapped === 'number' && mapped >= 0 ? mapped : 0
  return Math.min(layout.spreads.length - 1, Math.max(0, index))
}

export function spreadViewOf(layout: SpreadLayout, index: number): ComicSpreadView {
  const spread = layout.spreads[index] ?? layout.spreads[0]
  if (!spread) return { index: 0, pages: [], range: { start: 0, end: 0 } }
  return { index: spread.index, pages: spread.pages.slice(), range: spreadRange(spread) }
}

export function targetOrdinalForSpread(layout: SpreadLayout, spreadIndex: number): number | null {
  const spread = layout.spreads[spreadIndex]
  if (!spread || !spread.pages.length) return null
  return Math.min(...spread.pages)
}

// ---------------------------------------------------------------------------
// Viewport, fit, zoom, pan, rotation and visible source
// ---------------------------------------------------------------------------

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return MIN_ZOOM
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))
}

export function zoomBy(zoom: number, direction: 'in' | 'out', step = ZOOM_STEP): number {
  const factor = Number.isFinite(step) && step > 1 ? step : ZOOM_STEP
  return clampZoom(direction === 'in' ? zoom * factor : zoom / factor)
}

export function rotateBy(rotation: Rotation, delta = 90): Rotation {
  return rotationOf(rotation + delta)
}

export function panBounds(contentWidth: number, contentHeight: number, viewportWidth: number, viewportHeight: number): PanBounds {
  const maxX = Math.max(0, (Math.max(0, contentWidth) - Math.max(0, viewportWidth)) / 2)
  const maxY = Math.max(0, (Math.max(0, contentHeight) - Math.max(0, viewportHeight)) / 2)
  return { minX: -maxX, maxX, minY: -maxY, maxY }
}

export function clampPan(pan: Pan, bounds: PanBounds): Pan {
  return {
    x: Math.min(bounds.maxX, Math.max(bounds.minX, Number.isFinite(pan.x) ? pan.x : 0)),
    y: Math.min(bounds.maxY, Math.max(bounds.minY, Number.isFinite(pan.y) ? pan.y : 0)),
  }
}

export interface ComicViewportInput {
  readonly viewportWidth: number
  readonly viewportHeight: number
  readonly fit: ComicFit
  readonly zoom: number
  readonly rotation: Rotation
  readonly padding?: number
  readonly dpr?: number
}

export function viewportRequestFor(geometry: PageGeometry, input: ComicViewportInput, overrides: Partial<ViewportRequest> = {}): ViewportRequest {
  return {
    viewportWidth: Math.max(1, input.viewportWidth),
    viewportHeight: Math.max(1, input.viewportHeight),
    fit: input.fit satisfies FitMode,
    zoom: clampZoom(input.zoom),
    rotation: input.rotation,
    padding: Math.max(0, input.padding ?? 0),
    dpr: input.dpr,
    maxCanvasSide: MAX_CANVAS_SIDE,
    maxCanvasPixels: MAX_CANVAS_PIXELS,
    ...overrides,
  }
}

export function pageViewport(geometry: PageGeometry, input: ComicViewportInput, overrides: Partial<ViewportRequest> = {}): ViewportGeometry {
  return computeViewport(geometry, viewportRequestFor(geometry, input, overrides))
}

/**
 * Zoom keeping the content point under `point` (viewport-centred coordinates) in place.
 * `current` and `next` are content sizes at the old and new zoom.
 */
export function zoomPanAround(
  current: { pan: Pan; contentWidth: number; contentHeight: number },
  next: { contentWidth: number; contentHeight: number },
  point: { x: number; y: number },
  viewport: { width: number; height: number },
  bounds: PanBounds,
): Pan {
  const oldWidth = Math.max(1, current.contentWidth)
  const oldHeight = Math.max(1, current.contentHeight)
  const nextWidth = Math.max(1, next.contentWidth)
  const nextHeight = Math.max(1, next.contentHeight)
  const ux = (point.x + oldWidth / 2 - current.pan.x) / oldWidth
  const uy = (point.y + oldHeight / 2 - current.pan.y) / oldHeight
  const nextPanX = point.x - ux * nextWidth + nextWidth / 2
  const nextPanY = point.y - uy * nextHeight + nextHeight / 2
  return clampPan({ x: nextPanX, y: nextPanY }, bounds)
}

export interface ComicFramePage {
  readonly ordinal: number
  readonly geometry: PageGeometry
  readonly viewport: ViewportGeometry
  readonly box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
}

export interface ComicPagedFrame {
  readonly pages: readonly ComicFramePage[]
  readonly contentWidth: number
  readonly contentHeight: number
  readonly bounds: PanBounds
}

/**
 * Frame for the current spread: each page's rounded CSS box (with pan applied) and render viewport.
 * A single page is centred; two pages occupy halves; RTL puts the first logical page on the right.
 */
export function computePagedFrame(input: {
  spread: Spread
  direction: ReadingDirection
  geometries: readonly PageGeometry[]
  request: ViewportRequest
  pan: Pan
}): ComicPagedFrame {
  const { spread, direction, geometries, request, pan } = input
  if (!spread.pages.length) {
    return { pages: [], contentWidth: 0, contentHeight: 0, bounds: { minX: 0, maxX: 0, minY: 0, maxY: 0 } }
  }
  const halfWidth = request.viewportWidth / (spread.pages.length === 2 ? 2 : 1)
  const byOrdinal = new Map(geometries.map((geometry) => [geometry.ordinal, geometry]))
  const indexedLength = Math.max(...spread.pages) + 1
  const indexed: PageGeometry[] = Array.from({ length: indexedLength }, (_, ordinal) => byOrdinal.get(ordinal) ?? fallbackPageGeometry(ordinal))
  const combined = spreadGeometry(indexed, spread, direction, request)
  const pages: ComicFramePage[] = []
  let left = Number.POSITIVE_INFINITY
  let top = Number.POSITIVE_INFINITY
  let right = Number.NEGATIVE_INFINITY
  let bottom = Number.NEGATIVE_INFINITY
  for (const half of combined.halves) {
    const geometry = byOrdinal.get(half.page) ?? fallbackPageGeometry(half.page)
    const viewport = computeViewport(geometry, { ...request, viewportWidth: halfWidth })
    const y = (request.viewportHeight - half.height) / 2
    left = Math.min(left, half.x)
    top = Math.min(top, y)
    right = Math.max(right, half.x + half.width)
    bottom = Math.max(bottom, y + half.height)
    pages.push({
      ordinal: half.page,
      geometry,
      viewport,
      box: { x: half.x + pan.x, y: y + pan.y, width: half.width, height: half.height },
    })
  }
  const contentWidth = Math.max(0, right - left)
  const contentHeight = Math.max(0, bottom - top)
  return {
    pages,
    contentWidth,
    contentHeight,
    bounds: panBounds(contentWidth, contentHeight, request.viewportWidth, request.viewportHeight),
  }
}

export function isPageZoomed(frame: Pick<ComicPagedFrame, 'contentWidth' | 'contentHeight' | 'bounds'>, viewportWidth: number, viewportHeight: number): boolean {
  return frame.contentWidth > viewportWidth + 1 || frame.contentHeight > viewportHeight + 1 || frame.bounds.maxX > 0.5 || frame.bounds.maxY > 0.5
}

/**
 * Upright source rectangle visible inside the stage after fit/zoom/rotation and pan. Returns undefined
 * when the whole page is visible (callers omit `visibleSource` then).
 */
export function visibleSourceFor(
  geometry: PageGeometry,
  viewport: ViewportGeometry,
  box: { x: number; y: number; width: number; height: number },
  stageWidth: number,
  stageHeight: number,
): SourceRect | undefined {
  const left = Math.max(0, -box.x)
  const top = Math.max(0, -box.y)
  const right = Math.min(box.width, stageWidth - box.x)
  const bottom = Math.min(box.height, stageHeight - box.y)
  if (!(right > left) || !(bottom > top)) return { x: 0, y: 0, width: geometry.sourceWidth, height: geometry.sourceHeight }
  if (left <= 0.5 && top <= 0.5 && right >= box.width - 0.5 && bottom >= box.height - 0.5) return undefined
  const corners: Array<[number, number]> = [
    applyMatrix(viewport.inverse, left, top),
    applyMatrix(viewport.inverse, right, top),
    applyMatrix(viewport.inverse, right, bottom),
    applyMatrix(viewport.inverse, left, bottom),
  ]
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const [x, y] of corners) {
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x)
    maxY = Math.max(maxY, y)
  }
  const x = Math.min(geometry.sourceWidth, Math.max(0, minX))
  const y = Math.min(geometry.sourceHeight, Math.max(0, minY))
  const width = Math.min(geometry.sourceWidth - x, Math.max(0, maxX - minX))
  const height = Math.min(geometry.sourceHeight - y, Math.max(0, maxY - minY))
  if (width <= 0 || height <= 0) return { x: 0, y: 0, width: geometry.sourceWidth, height: geometry.sourceHeight }
  return { x, y, width, height }
}

// ---------------------------------------------------------------------------
// Vertical (width-fit, virtualized) layout and anchor mapping
// ---------------------------------------------------------------------------

export interface VerticalLayoutInput {
  readonly ordinal: number
  readonly geometry: PageGeometry
}

export interface VerticalPageBox {
  readonly ordinal: number
  readonly top: number
  readonly height: number
  readonly cssWidth: number
  readonly cssHeight: number
  readonly scale: number
  readonly geometry: PageGeometry
}

export interface VerticalLayout {
  readonly viewportWidth: number
  readonly padding: number
  readonly gap: number
  readonly rotation: Rotation
  readonly items: readonly VerticalPageBox[]
  readonly totalHeight: number
}

export function layoutVertical(
  pages: readonly VerticalLayoutInput[],
  options: { viewportWidth: number; padding?: number; gap?: number; rotation?: Rotation },
): VerticalLayout {
  const viewportWidth = Math.max(1, options.viewportWidth)
  const padding = Math.max(0, options.padding ?? 0)
  const gap = Math.max(0, options.gap ?? 0)
  const rotation = options.rotation ?? 0
  const availableWidth = Math.max(1, viewportWidth - 2 * padding)
  const items: VerticalPageBox[] = []
  let top = 0
  for (const page of pages) {
    const swap = rotation === 90 || rotation === 270
    const baseWidth = Math.max(1, swap ? page.geometry.sourceHeight : page.geometry.sourceWidth)
    const baseHeight = Math.max(1, swap ? page.geometry.sourceWidth : page.geometry.sourceHeight)
    const scale = availableWidth / baseWidth
    const cssWidth = baseWidth * scale
    const cssHeight = baseHeight * scale
    items.push({ ordinal: page.ordinal, top, height: cssHeight, cssWidth, cssHeight, scale, geometry: page.geometry })
    top += cssHeight + gap
  }
  const totalHeight = items.length ? Math.max(0, top - gap) : 0
  return { viewportWidth, padding, gap, rotation, items, totalHeight }
}

export interface VerticalWindow {
  readonly visible: readonly number[]
  readonly mounted: readonly number[]
}

export function verticalWindow(
  layout: VerticalLayout,
  scrollTop: number,
  viewportHeight: number,
  overscanPx = VERTICAL_OVERSCAN_PX,
): VerticalWindow {
  const top = Math.max(0, Number.isFinite(scrollTop) ? scrollTop : 0)
  const height = Math.max(1, viewportHeight)
  const bottom = top + height
  const overscan = Math.max(0, overscanPx)
  const visible: number[] = []
  const mounted: number[] = []
  for (const item of layout.items) {
    const itemBottom = item.top + item.height
    if (item.top < bottom && itemBottom > top) visible.push(item.ordinal)
    if (item.top < bottom + overscan && itemBottom > top - overscan) mounted.push(item.ordinal)
  }
  return { visible, mounted }
}

export interface VerticalAnchor {
  readonly ordinal: number
  readonly fraction: number
}

export function verticalAnchorAt(layout: VerticalLayout, scrollTop: number): VerticalAnchor {
  if (!layout.items.length) return { ordinal: 0, fraction: 0 }
  const y = Math.max(0, Number.isFinite(scrollTop) ? scrollTop : 0)
  const first = layout.items[0]!
  if (y <= first.top) return { ordinal: first.ordinal, fraction: 0 }
  for (const item of layout.items) {
    if (y >= item.top && y < item.top + item.height) {
      return { ordinal: item.ordinal, fraction: item.height > 0 ? Math.min(1, Math.max(0, (y - item.top) / item.height)) : 0 }
    }
  }
  const last = layout.items.at(-1)!
  return { ordinal: last.ordinal, fraction: 1 }
}

export function verticalScrollTopForAnchor(layout: VerticalLayout, anchor: VerticalAnchor): number {
  if (!layout.items.length) return 0
  const ordinal = clampOrdinal(anchor.ordinal, layout.items.length)
  const item = layout.items.find((candidate) => candidate.ordinal === ordinal) ?? layout.items[0]!
  const fraction = Math.min(1, Math.max(0, Number.isFinite(anchor.fraction) ? anchor.fraction : 0))
  return item.top + fraction * item.height
}

export interface VerticalSettled {
  readonly visible: readonly number[]
  readonly range: ComicPageRange
  readonly furthestVisible: number
  readonly anchor: VerticalAnchor
}

/**
 * Settled reading window: pages covering at least half of the smaller of themselves and the
 * viewport. A prefetched/peeked sliver does not count; if nothing crosses the threshold the page
 * with the largest overlap wins.
 */
export function settledVerticalRange(layout: VerticalLayout, scrollTop: number, viewportHeight: number): VerticalSettled {
  const y = Math.max(0, Number.isFinite(scrollTop) ? scrollTop : 0)
  const height = Math.max(1, viewportHeight)
  const bottom = y + height
  const anchor = verticalAnchorAt(layout, y)
  if (!layout.items.length) return { visible: [], range: { start: 0, end: 0 }, furthestVisible: 0, anchor }
  const scored: Array<{ ordinal: number; overlap: number; quota: number }> = []
  for (const item of layout.items) {
    const overlap = Math.min(item.top + item.height, bottom) - Math.max(item.top, y)
    if (overlap <= 0) continue
    scored.push({ ordinal: item.ordinal, overlap, quota: Math.min(item.height, height) * VERTICAL_SETTLE_RATIO })
  }
  let chosen = scored.filter((entry) => entry.overlap >= entry.quota).map((entry) => entry.ordinal)
  if (!chosen.length) {
    const best = scored.reduce<{ ordinal: number; overlap: number } | null>(
      (current, entry) => (!current || entry.overlap > current.overlap ? entry : current),
      null,
    )
    chosen = best ? [best.ordinal] : []
  }
  if (!chosen.length) chosen = [anchor.ordinal]
  const sorted = [...new Set(chosen)].sort((a, b) => a - b)
  const first = sorted[0] ?? 0
  const last = sorted.at(-1) ?? first
  return {
    visible: sorted,
    range: { start: first, end: last },
    furthestVisible: last,
    anchor,
  }
}

// ---------------------------------------------------------------------------
// Keyboard, tap, swipe and pinch mappings (gestures always have single-tap/keyboard alternatives)
// ---------------------------------------------------------------------------

export type ComicKeyAction =
  | { readonly type: 'next' }
  | { readonly type: 'prev' }
  | { readonly type: 'pan'; readonly dx: number; readonly dy: number }
  | { readonly type: 'scroll'; readonly delta: number }
  | { readonly type: 'zoom'; readonly direction: 'in' | 'out' }
  | { readonly type: 'resetZoom' }
  | { readonly type: 'escape'; readonly target: 'jump' | 'controls' | 'reader' }
  | { readonly type: 'none' }

export interface ComicKeyTargetLike {
  readonly tagName?: string
  readonly type?: string
  readonly isContentEditable?: boolean
  readonly role?: string | null
  closest?: (selector: string) => unknown
  getAttribute?: (name: string) => string | null
}

export interface ComicKeyEventLike {
  readonly key: string
  readonly ctrlKey?: boolean
  readonly metaKey?: boolean
  readonly altKey?: boolean
  readonly shiftKey?: boolean
  readonly target?: unknown
}

export interface ComicKeyContext {
  readonly mode: ComicMode
  readonly direction: ReadingDirection
  readonly zoomed: boolean
  readonly jumpOpen: boolean
  readonly controlsOpen: boolean
  readonly viewportHeight?: number
}

const FORM_SELECTOR = 'input, textarea, select, [contenteditable], [contenteditable="true"], [role="textbox"], [role="combobox"], [role="searchbox"], [role="spinbutton"]'
const ACTIVATABLE_SELECTOR = 'button, a[href], summary, [role="button"], [role="link"], [role="menuitem"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"]'

function closestMatch(target: unknown, selector: string): boolean {
  const el = target as ComicKeyTargetLike | null
  if (!el) return false
  try {
    if (typeof el.closest === 'function' && el.closest(selector)) return true
  } catch {
    // Duck-typed test objects have no usable closest; fall through to tag checks.
  }
  return false
}

export function isFormControlTarget(target: unknown): boolean {
  const el = target as ComicKeyTargetLike | null
  if (!el) return false
  if (el.isContentEditable) return true
  if (closestMatch(el, FORM_SELECTOR)) return true
  const tag = (el.tagName ?? '').toUpperCase()
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  const role = (el.role ?? (typeof el.getAttribute === 'function' ? el.getAttribute('role') : '') ?? '').toLowerCase()
  return ['textbox', 'combobox', 'searchbox', 'spinbutton', 'slider'].includes(role)
}

export function isActivatableTarget(target: unknown): boolean {
  if (closestMatch(target, ACTIVATABLE_SELECTOR)) return true
  const el = target as ComicKeyTargetLike | null
  if (!el) return false
  const tag = (el.tagName ?? '').toUpperCase()
  if (tag === 'BUTTON' || tag === 'SUMMARY' || (tag === 'A' && (el as { href?: unknown }).href !== undefined)) return true
  const role = (el.role ?? (typeof el.getAttribute === 'function' ? el.getAttribute('role') : '') ?? '').toLowerCase()
  return ['button', 'link', 'menuitem', 'checkbox', 'radio', 'switch', 'tab'].includes(role)
}

export function escapeTarget(context: Pick<ComicKeyContext, 'jumpOpen' | 'controlsOpen'>): 'jump' | 'controls' | 'reader' {
  if (context.jumpOpen) return 'jump'
  if (context.controlsOpen) return 'controls'
  return 'reader'
}

export function resolveKey(event: ComicKeyEventLike, context: ComicKeyContext): ComicKeyAction {
  if (!event || typeof event.key !== 'string') return { type: 'none' }
  const formControl = isFormControlTarget(event.target)
  if (event.key === 'Escape') return { type: 'escape', target: escapeTarget(context) }
  if (formControl) return { type: 'none' }
  if (event.ctrlKey || event.metaKey || event.altKey) return { type: 'none' }
  const key = event.key
  const step = Math.max(120, Math.round((context.viewportHeight ?? 600) * 0.8))
  const vertical = context.mode === 'vertical'

  if (key === ' ' || key === 'Spacebar') {
    if (isActivatableTarget(event.target)) return { type: 'none' }
    const backward = Boolean(event.shiftKey)
    if (vertical) return { type: 'scroll', delta: backward ? -step : step }
    return backward ? { type: 'prev' } : { type: 'next' }
  }
  if (key === 'PageDown') return vertical ? { type: 'scroll', delta: step } : { type: 'next' }
  if (key === 'PageUp') return vertical ? { type: 'scroll', delta: -step } : { type: 'prev' }
  if (key === '+' || key === '=') return { type: 'zoom', direction: 'in' }
  if (key === '-' || key === '_') return { type: 'zoom', direction: 'out' }
  if (key === '0') return { type: 'resetZoom' }

  if (key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown') {
    if (vertical) {
      if (key === 'ArrowDown') return { type: 'scroll', delta: Math.round(step / 2) }
      if (key === 'ArrowUp') return { type: 'scroll', delta: -Math.round(step / 2) }
      return { type: 'none' }
    }
    if (context.zoomed) {
      if (key === 'ArrowLeft') return { type: 'pan', dx: -PAN_KEY_STEP, dy: 0 }
      if (key === 'ArrowRight') return { type: 'pan', dx: PAN_KEY_STEP, dy: 0 }
      if (key === 'ArrowUp') return { type: 'pan', dx: 0, dy: -PAN_KEY_STEP }
      return { type: 'pan', dx: 0, dy: PAN_KEY_STEP }
    }
    if (key === 'ArrowUp' || key === 'ArrowDown') return { type: 'none' }
    const nextKey = context.direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight'
    return key === nextKey ? { type: 'next' } : { type: 'prev' }
  }
  return { type: 'none' }
}

export interface ComicTapResult {
  readonly action: 'toggleControls' | 'next' | 'prev' | 'none'
  readonly zone: 'left' | 'center' | 'right'
}

export function resolveTap(input: {
  x: number
  y: number
  width: number
  height: number
  direction: ReadingDirection
  mode: ComicMode
  zoomed: boolean
}): ComicTapResult {
  const width = Math.max(1, input.width)
  const edge = width * EDGE_TAP_FRACTION
  const zone: ComicTapResult['zone'] = input.x < edge ? 'left' : input.x > width - edge ? 'right' : 'center'
  if (zone === 'center') return { action: 'toggleControls', zone }
  if (input.mode !== 'paged' || input.zoomed) return { action: 'none', zone }
  const nextZone = input.direction === 'rtl' ? 'left' : 'right'
  return { action: zone === nextZone ? 'next' : 'prev', zone }
}

export interface ComicSwipeResult {
  readonly action: 'next' | 'prev' | 'none'
}

export function resolveSwipe(input: {
  dx: number
  dy: number
  durationMs: number
  width: number
  direction: ReadingDirection
  mode: ComicMode
  zoomed: boolean
}): ComicSwipeResult {
  if (input.mode !== 'paged' || input.zoomed) return { action: 'none' }
  if (Number.isFinite(input.durationMs) && input.durationMs > SWIPE_MAX_DURATION_MS) return { action: 'none' }
  const threshold = Math.max(SWIPE_MIN_DISTANCE, Math.max(1, input.width) * 0.12)
  if (Math.abs(input.dx) < threshold || Math.abs(input.dx) <= Math.abs(input.dy) * 1.5) return { action: 'none' }
  const nextSign = input.direction === 'rtl' ? 1 : -1
  return { action: input.dx * nextSign > 0 ? 'next' : 'prev' }
}

export function pinchZoom(startZoom: number, startDistance: number, distance: number): number {
  if (!Number.isFinite(startDistance) || startDistance <= 0 || !Number.isFinite(distance)) return clampZoom(startZoom)
  return clampZoom(startZoom * (distance / startDistance))
}

export function panDrag(startPan: Pan, dx: number, dy: number, bounds: PanBounds): Pan {
  return clampPan({ x: startPan.x + (Number.isFinite(dx) ? dx : 0), y: startPan.y + (Number.isFinite(dy) ? dy : 0) }, bounds)
}

/** Tab wrap inside a modal layer (focus trap); returns the index that receives focus. */
export function nextFocusIndex(current: number, count: number, backwards: boolean): number {
  if (!Number.isFinite(count) || count <= 0) return -1
  const total = Math.trunc(count)
  const normalized = Number.isFinite(current) ? Math.trunc(current) : -1
  if (normalized < 0 || normalized >= total) return backwards ? total - 1 : 0
  return (normalized + (backwards ? -1 : 1) + total) % total
}

// ---------------------------------------------------------------------------
// Settled events and safe error mapping
// ---------------------------------------------------------------------------

export function settledEvent(input: {
  reason: ComicSettledReason
  mode: ComicMode
  direction: ReadingDirection
  ordinal: number
  pageCount: number
  label?: string
  spread: ComicSpreadView
  range: ComicPageRange
  visible: readonly number[]
  furthestVisible: number
  atStart: boolean
  atEnd: boolean
  fit: ComicFit
  zoom: number
  rotation: Rotation
  offsetFraction?: number
  coverOffset?: 0 | 1 | null
  pairing?: 'cover' | 'offset' | null
}): ComicSettled {
  const ordinal = clampOrdinal(input.ordinal, input.pageCount)
  return {
    type: 'comic-settled',
    reason: input.reason,
    mode: input.mode,
    direction: input.direction,
    ordinal,
    page: ordinal + 1,
    pageCount: input.pageCount,
    label: input.label,
    spread: input.spread,
    range: input.range,
    visible: input.visible.slice(),
    furthestVisible: input.furthestVisible,
    atStart: input.atStart,
    atEnd: input.atEnd,
    fit: input.fit,
    zoom: input.zoom,
    rotation: input.rotation,
    offsetFraction: input.offsetFraction ?? 0,
    ...(input.coverOffset !== undefined ? { coverOffset: input.coverOffset } : {}),
    ...(input.pairing !== undefined ? { pairing: input.pairing } : {}),
  }
}

export function settledKey(event: ComicSettled): string {
  return JSON.stringify([
    event.mode,
    event.direction,
    event.ordinal,
    event.range.start,
    event.range.end,
    event.visible,
    event.fit,
    event.zoom,
    event.rotation,
    Math.round(event.offsetFraction * 1000),
    event.coverOffset ?? null,
    event.pairing ?? null,
  ])
}

const READER_ERROR_CODES: ReadonlySet<string> = new Set<ReaderErrorCode>([
  'unsupported',
  'protected',
  'corrupt',
  'too_large',
  'no_storage',
  'canceled',
  'unavailable',
  'busy',
  'lease_lost',
  'incomplete_copy',
  'render_failed',
  'bad_range',
  'timed_out',
  'conflict',
])

/** Map any thrown value to a stable boundary code without reading parser messages or details. */
export function comicErrorCodeOf(error: unknown): ReaderErrorCode {
  const candidate = error as { name?: unknown; code?: unknown } | null
  if (candidate && candidate.name === 'ReaderError' && typeof candidate.code === 'string' && READER_ERROR_CODES.has(candidate.code)) {
    return candidate.code as ReaderErrorCode
  }
  if (candidate && typeof candidate.code === 'string' && READER_ERROR_CODES.has(candidate.code)) return candidate.code as ReaderErrorCode
  return 'render_failed'
}

export function comicErrorMessageKey(code: ReaderErrorCode): string {
  return `comics.error.${code}`
}

export function safeComicError(error: unknown, page: number): ComicSurfaceError {
  const code = comicErrorCodeOf(error)
  return { code, page: Math.max(0, Math.trunc(Number.isFinite(page) ? page : 0)), key: comicErrorMessageKey(code) }
}

export function isCanceledError(error: unknown): boolean {
  if (comicErrorCodeOf(error) === 'canceled') return true
  const name = (error as { name?: unknown } | null)?.name
  return name === 'AbortError'
}

export function pageLabelOf(manifest: DocumentManifest, ordinal: number): string | undefined {
  const label = manifest.pages?.[ordinal]?.label
  return typeof label === 'string' && label.trim() ? label.trim() : undefined
}

export function intrinsicRotationOf(geometry: PageGeometry): Matrix {
  return rotationTransformFor(geometry, geometry.intrinsicRotation)
}

function rotationTransformFor(geometry: PageGeometry, rotation: Rotation): Matrix {
  const W = geometry.sourceWidth
  const H = geometry.sourceHeight
  switch (rotation) {
    case 90:
      return [0, 1, -1, 0, H, 0]
    case 180:
      return [-1, 0, 0, -1, W, H]
    case 270:
      return [0, -1, 1, 0, 0, W]
    default:
      return [1, 0, 0, 1, 0, 0]
  }
}

/** Whether every visible initial page/spread surface has painted and no error is showing. */
export function initialSurfaceReady(
  visibleOrdinals: readonly number[],
  paintedOrdinals: readonly number[],
  hasError: boolean,
): boolean {
  if (hasError || visibleOrdinals.length === 0) return false
  return visibleOrdinals.every((ordinal) => paintedOrdinals.includes(ordinal))
}
