/**
 * Pure, framework-free page geometry and spread layout for the reader engine.
 * One zero-based logical ordinal per source page; PageGeometry is the upright source basis
 * (after intrinsic rotation, userUnit applied, scale 1) and is independent of DPR, fit, zoom,
 * spread grouping and reading direction. No PDF.js or app runtime imports.
 */
import { MAX_CANVAS_PIXELS, MAX_CANVAS_SIDE, MAX_DPR } from './limits'

export type Rotation = 0 | 90 | 180 | 270
export type ReadingDirection = 'ltr' | 'rtl'
export type FitMode = 'page' | 'width' | 'none' | 'zoom'
export type Matrix = [number, number, number, number, number, number]

/** Page bounds after intrinsic rotation, in CSS px at scale 1 (1 PDF pt = 1 CSS px, userUnit applied). */
export type PageGeometry = {
  /** Zero-based logical page ordinal in source order. */
  ordinal: number
  /** Source view box as reported by the page: [xMin, yMin, xMax, yMax] in source user space. */
  viewBox: [number, number, number, number]
  userUnit: number
  /** Intrinsic page rotation from the document. */
  intrinsicRotation: Rotation
  /** Width/height of the upright page after intrinsic rotation, at scale 1. */
  sourceWidth: number
  sourceHeight: number
  aspect: number
}

export type ViewportRequest = {
  viewportWidth: number
  viewportHeight: number
  fit: FitMode
  /** Multiplier over the fit scale (default 1); for 'none' it is the source-to-CSS scale. */
  zoom?: number
  /** User rotation applied on top of the upright source basis. */
  rotation?: Rotation
  padding?: number
  /** Explicit device pixel ratio for deterministic callers/tests; defaults to window.devicePixelRatio or 1. */
  dpr?: number
  maxDpr?: number
  maxCanvasSide?: number
  maxCanvasPixels?: number
}

export type ViewportGeometry = {
  /** CSS box of the displayed page. */
  cssWidth: number
  cssHeight: number
  /** CSS px per upright source px. */
  scale: number
  /** Effective pixel ratio after DPR and canvas caps. */
  dpr: number
  /** Backing canvas size after DPR and canvas caps. */
  pixelWidth: number
  pixelHeight: number
  /** Total rotation applied (intrinsic + user) in 90-degree steps. */
  rotation: Rotation
  /** Affine transform from upright source coordinates (top-left origin, y down, scale 1) to CSS px. */
  transform: Matrix
  /** Exact inverse of `transform` (CSS px -> upright source coordinates). */
  inverse: Matrix
}

export function rotationOf(value: number): Rotation {
  const normalized = ((Math.round(value / 90) * 90) % 360 + 360) % 360
  return normalized as Rotation
}

export function intrinsicPageGeometry(
  ordinal: number,
  view: readonly number[],
  intrinsicRotation: number,
  userUnit = 1,
): PageGeometry {
  const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = view
  const viewBox: [number, number, number, number] = [x0, y0, x1, y1]
  const width = Math.abs(x1 - x0) * userUnit
  const height = Math.abs(y1 - y0) * userUnit
  const rotation = rotationOf(intrinsicRotation)
  const swap = rotation === 90 || rotation === 270
  const sourceWidth = swap ? height : width
  const sourceHeight = swap ? width : height
  return {
    ordinal,
    viewBox,
    userUnit,
    intrinsicRotation: rotation,
    sourceWidth,
    sourceHeight,
    aspect: sourceHeight > 0 ? sourceWidth / sourceHeight : 1,
  }
}

export function fitScale(
  geometry: PageGeometry,
  request: ViewportRequest,
): { width: number; height: number; scale: number } {
  const userRotation = rotationOf(request.rotation ?? 0)
  const swap = userRotation === 90 || userRotation === 270
  const baseWidth = swap ? geometry.sourceHeight : geometry.sourceWidth
  const baseHeight = swap ? geometry.sourceWidth : geometry.sourceHeight
  const padding = Math.max(0, request.padding ?? 0)
  const availableWidth = Math.max(1, request.viewportWidth - 2 * padding)
  const availableHeight = Math.max(1, request.viewportHeight - 2 * padding)
  const zoom = request.zoom !== undefined && Number.isFinite(request.zoom) && request.zoom > 0 ? request.zoom : 1
  let scale: number
  switch (request.fit) {
    case 'page':
      scale = Math.min(availableWidth / baseWidth, availableHeight / baseHeight) * zoom
      break
    case 'width':
      scale = (availableWidth / baseWidth) * zoom
      break
    case 'zoom':
      scale = Math.min(availableWidth / baseWidth, availableHeight / baseHeight) * zoom
      break
    case 'none':
    default:
      scale = zoom
      break
  }
  return { width: baseWidth * scale, height: baseHeight * scale, scale }
}

export function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ]
}

/** Inverse of an invertible 2D affine matrix; throws when singular. */
export function invert(m: Matrix): Matrix {
  const det = m[0] * m[3] - m[1] * m[2]
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) throw new Error('singular transform')
  const a = m[3] / det
  const b = -m[1] / det
  const c = -m[2] / det
  const d = m[0] / det
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])]
}

export function applyMatrix(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
}

/**
 * Transform from the upright source basis (width = geometry.sourceWidth, height = geometry.sourceHeight,
 * top-left origin, y down) to CSS px for the requested user rotation, then scale into the box.
 */
export function rotationTransform(geometry: PageGeometry, userRotation: Rotation, scale: number): Matrix {
  const W = geometry.sourceWidth
  const H = geometry.sourceHeight
  let r: Matrix
  switch (userRotation) {
    case 90:
      r = [0, 1, -1, 0, H, 0]
      break
    case 180:
      r = [-1, 0, 0, -1, W, H]
      break
    case 270:
      r = [0, -1, 1, 0, 0, W]
      break
    default:
      r = [1, 0, 0, 1, 0, 0]
      break
  }
  return multiply([scale, 0, 0, scale, 0, 0], r)
}

export function computeViewport(geometry: PageGeometry, request: ViewportRequest): ViewportGeometry {
  const userRotation = rotationOf(request.rotation ?? 0)
  const totalRotation = rotationOf(geometry.intrinsicRotation + userRotation)
  const { width, height, scale } = fitScale(geometry, request)
  const transform = rotationTransform(geometry, userRotation, scale)
  const inverse = invert(transform)
  const windowDpr =
    typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio) ? window.devicePixelRatio : 1
  const requestedDpr = request.dpr !== undefined && Number.isFinite(request.dpr) ? request.dpr : windowDpr
  const maxDpr = Math.max(1, request.maxDpr ?? MAX_DPR)
  const dpr = Math.max(1, Math.min(requestedDpr, maxDpr))
  let pixelWidth = Math.max(1, Math.round(width * dpr))
  let pixelHeight = Math.max(1, Math.round(height * dpr))
  const maxSide = Math.max(1, request.maxCanvasSide ?? MAX_CANVAS_SIDE)
  const maxPixels = Math.max(1, request.maxCanvasPixels ?? MAX_CANVAS_PIXELS)
  const sideRatio = Math.min(1, maxSide / Math.max(pixelWidth, pixelHeight))
  const pixelRatio = Math.sqrt(maxPixels / (pixelWidth * pixelHeight))
  const ratio = Math.min(1, sideRatio, pixelRatio)
  pixelWidth = Math.max(1, Math.floor(pixelWidth * ratio))
  pixelHeight = Math.max(1, Math.floor(pixelHeight * ratio))
  const effectiveDpr = dpr * ratio
  return {
    cssWidth: width,
    cssHeight: height,
    scale,
    dpr: effectiveDpr,
    pixelWidth,
    pixelHeight,
    rotation: totalRotation,
    transform,
    inverse,
  }
}

export type SpreadOptions = {
  pageCount: number
  direction: ReadingDirection
  /** 'cover' leaves page 0 alone (default); 'offset' pairs from the offset parity. */
  pairing?: 'cover' | 'offset'
  /** 0: first page alone; 1: pair from page 0 (coverless). Overrides `pairing` when given. */
  coverOffset?: 0 | 1
  /** Zero-based logical ordinals that must stay whole on their own spread. */
  wide?: readonly number[]
}

export type Spread = {
  index: number
  /** Logical reading order within the spread (first page read first). */
  pages: number[]
  /** Physical left/right placement for display; null on the empty half of a single-page spread. */
  placement: { left: number | null; right: number | null }
}

export type SpreadLayout = {
  spreads: Spread[]
  /** Logical ordinal -> spread index. */
  spreadOfPage: number[]
  direction: ReadingDirection
}

export function buildSpreads(options: SpreadOptions): SpreadLayout {
  const { direction } = options
  const pageCount = Number.isFinite(options.pageCount) ? Math.max(0, Math.trunc(options.pageCount)) : 0
  const wide = new Set((options.wide ?? []).filter((page) => Number.isInteger(page) && page >= 0 && page < pageCount))
  const coverOffset = options.coverOffset ?? (options.pairing === 'offset' ? 1 : 0)
  const spreads: Spread[] = []
  const spreadOfPage = new Array<number>(pageCount).fill(-1)
  let page = 0
  while (page < pageCount) {
    const pages: number[] = []
    if (spreads.length === 0 && coverOffset === 0 && !wide.has(page)) {
      pages.push(page)
      page += 1
    } else if (wide.has(page)) {
      pages.push(page)
      page += 1
    } else if (page + 1 < pageCount && !wide.has(page + 1)) {
      pages.push(page, page + 1)
      page += 2
    } else {
      pages.push(page)
      page += 1
    }
    const index = spreads.length
    for (const spreadPage of pages) spreadOfPage[spreadPage] = index
    const first = pages[0]
    if (first === undefined) throw new Error('empty spread')
    let placement
    if (pages.length === 1) {
      placement = direction === 'rtl' ? { left: null, right: first } : { left: first, right: null }
    } else {
      const second = pages[1]
      if (second === undefined) throw new Error('incomplete spread')
      placement = direction === 'rtl' ? { left: second, right: first } : { left: first, right: second }
    }
    spreads.push({ index, pages, placement })
  }
  return { spreads, spreadOfPage, direction }
}

export type SpreadHalf = {
  page: number
  x: number
  width: number
  height: number
  transform: Matrix
}

/** Combined CSS geometry of a spread (left/right half boxes); a single page is centered in the spread box. */
export function spreadGeometry(
  pages: readonly PageGeometry[],
  spread: Spread,
  direction: ReadingDirection,
  request: ViewportRequest,
): { width: number; height: number; halves: SpreadHalf[] } {
  const halfWidth = request.viewportWidth / (spread.pages.length === 2 ? 2 : 1)
  const halves: SpreadHalf[] = []
  for (let i = 0; i < spread.pages.length; i += 1) {
    const page = spread.pages[i]
    if (page === undefined) throw new Error('missing page geometry')
    const geometry = pages[page]
    if (!geometry) throw new Error('missing page geometry')
    const viewport = computeViewport(geometry, {
      ...request,
      viewportWidth: halfWidth,
      viewportHeight: request.viewportHeight,
    })
    const slot = spread.pages.length === 1 ? 0 : direction === 'rtl' ? (i === 0 ? 1 : 0) : i
    const x = slot * halfWidth + (halfWidth - viewport.cssWidth) / 2
    const y = (request.viewportHeight - viewport.cssHeight) / 2
    const transform = multiply([1, 0, 0, 1, x, y], viewport.transform) as Matrix
    halves.push({ page, x, width: viewport.cssWidth, height: viewport.cssHeight, transform })
  }
  return { width: request.viewportWidth, height: request.viewportHeight, halves }
}
