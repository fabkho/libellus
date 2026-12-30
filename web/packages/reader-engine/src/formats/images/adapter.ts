/**
 * `@libellus/reader-engine/images` — loose image-set / ordered folder-volume adapter (F2).
 *
 * A `LocalImageSet` is an explicit multi-file or directory batch of opaque per-image handles; the
 * adapter validates static JPEG/PNG/WebP headers through R1, applies deterministic natural order by
 * default (or an explicit incoming/reverse/handle order), and presents a C1 `PageDocument` that
 * decodes one page on demand through the R1 bounded decode manager. No OPFS, UI, Book, locale or
 * persistence code lives here: D1/I2 own device copy commit, hashing and route wiring.
 */
import {
  computeViewport,
  intrinsicPageGeometry,
  rotationOf,
  type PageGeometry,
  type Rotation,
  type ViewportGeometry,
} from '../../geometry'
import { resolveReaderLimits } from '../../limits'
import type {
  AdapterContext,
  DocumentHints,
  DocumentManifest,
  DocumentPage,
  FormatAdapter,
  LocalImageSet,
  LocalSourceImage,
  PageDocument,
  PageRenderLease,
  PageRenderRequest,
  ReaderError,
  ReaderErrorCode,
  RenderSurface,
  SourceRect,
} from '../../types'
import { isRasterError, mapRasterFailure, rasterError } from '../raster/errors'
import { createRasterDecodeManager, type RasterDecodeLease, type RasterDecodeRuntime } from '../raster/decode'
import { createRasterCover, type RasterCover, type RasterCoverMimeType, type RasterCoverRuntime } from '../raster/cover'
import { DEFAULT_RASTER_LIMITS, resolveRasterLimits, type RasterLimits } from '../raster/limits'
import { rasterOrientationMatrix } from '../raster/cover'
import { probeRasterImage, type RasterProbe } from '../raster/probe'
import { IMAGE_SET_ORDER_VERSION, resolveImageSetLimits, type ImageSetLimits } from './limits'
import {
  orderImageSetEntries,
  validateImageSetEntries,
  type ImageSetOrderSpec,
  type ValidatedImageSetEntry,
} from './order'

export type ImageSetAdapterOptions = {
  /** Default natural order; `'incoming'` preserves caller order; handles explicit corrections. */
  readonly ordering?: ImageSetOrderSpec
  /** Per-image R1 raster limit overrides. */
  readonly rasterLimits?: Partial<RasterLimits>
  /** Batch page-count / aggregate byte overrides. */
  readonly imageSetLimits?: Partial<ImageSetLimits>
  /** Decoder seam for tests/workers (browser `createImageBitmap` by default). */
  readonly decodeRuntime?: RasterDecodeRuntime
  /** Optional canvas factory seam used when EXIF orientation must be applied to a surface. */
  readonly createCanvas?: ImageSetCanvasFactory
}

export type ImageSetCanvas = {
  readonly canvas: OffscreenCanvas | HTMLCanvasElement
  readonly context: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D
}

export type ImageSetCanvasFactory = (width: number, height: number) => ImageSetCanvas | null

function imageSetError(code: ReaderErrorCode, detail?: string): ReaderError {
  return rasterError(code, detail)
}

function validateOrdinal(ordinal: number, pageCount: number): void {
  if (!Number.isInteger(ordinal) || ordinal < 0 || ordinal >= pageCount) {
    throw imageSetError('bad_range', 'page-ordinal')
  }
}

function validateSourceRect(rect: SourceRect): SourceRect {
  if (
    !rect ||
    typeof rect !== 'object' ||
    !Number.isFinite(rect.x) ||
    !Number.isFinite(rect.y) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height) ||
    rect.width <= 0 ||
    rect.height <= 0
  ) {
    throw imageSetError('bad_range', 'visible-source')
  }
  return rect
}

/** Same bounded viewport/canvas checks as P1, over C1 limits and the request's own caps. */
function validateRenderRequest(request: PageRenderRequest, limits: AdapterContext['limits']): ViewportGeometry {
  if (!request || typeof request !== 'object') throw imageSetError('render_failed', 'request')
  const viewport = request.viewport
  if (!viewport || typeof viewport !== 'object') throw imageSetError('render_failed', 'viewport')
  const { cssWidth, cssHeight, pixelWidth, pixelHeight, scale, dpr, rotation, transform } = viewport
  if (
    !Number.isFinite(cssWidth) ||
    !Number.isFinite(cssHeight) ||
    cssWidth <= 0 ||
    cssHeight <= 0 ||
    !Number.isInteger(pixelWidth) ||
    !Number.isInteger(pixelHeight) ||
    pixelWidth <= 0 ||
    pixelHeight <= 0 ||
    !Number.isFinite(scale) ||
    scale <= 0 ||
    !Number.isFinite(dpr) ||
    dpr <= 0 ||
    (rotation !== 0 && rotation !== 90 && rotation !== 180 && rotation !== 270) ||
    !Array.isArray(transform) ||
    transform.length !== 6 ||
    !transform.every((value) => Number.isFinite(value))
  ) {
    throw imageSetError('render_failed', 'viewport')
  }
  if (dpr > limits.maxDpr + 1e-9) throw imageSetError('render_failed', 'canvas-dpr')
  const maxSide = Math.max(1, Math.floor(Math.min(limits.maxCanvasSide, request.maxCanvasSide ?? limits.maxCanvasSide)))
  if (pixelWidth > maxSide || pixelHeight > maxSide) throw imageSetError('render_failed', 'canvas-side')
  const maxPixels = Math.max(1, Math.floor(Math.min(limits.maxCanvasPixels, request.maxCanvasPixels ?? limits.maxCanvasPixels)))
  if (pixelWidth * pixelHeight > maxPixels) throw imageSetError('render_failed', 'canvas-pixels')
  if (request.maxSurfaceBytes !== undefined) {
    if (!Number.isFinite(request.maxSurfaceBytes) || request.maxSurfaceBytes <= 0) {
      throw imageSetError('render_failed', 'surface-bytes')
    }
    if (pixelWidth * pixelHeight * 4 > request.maxSurfaceBytes) {
      throw imageSetError('render_failed', 'surface-bytes')
    }
  }
  if (request.visibleSource !== undefined) validateSourceRect(request.visibleSource)
  return viewport
}

function descriptorGeometry(ordinal: number, descriptor: DocumentPage | undefined): PageGeometry | null {
  const width = descriptor?.width
  const height = descriptor?.height
  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null
  }
  return intrinsicPageGeometry(ordinal, [0, 0, width, height], descriptor?.intrinsicRotation ?? 0, 1)
}

function toNumberSize(image: LocalSourceImage, entries: string): number {
  const size = image.bytes?.size
  if (typeof size !== 'number' || !Number.isFinite(size) || !Number.isInteger(size) || size < 0) {
    throw imageSetError('unavailable', entries)
  }
  return size
}

type ResolvedImageSet = {
  readonly entries: ValidatedImageSetEntry[]
  readonly ordered: ValidatedImageSetEntry[]
}

function resolveOrderedEntries(input: LocalImageSet, spec: ImageSetOrderSpec, limits: ImageSetLimits): ResolvedImageSet {
  const entries = validateImageSetEntries(input)
  if (entries.length > limits.maxImages) throw imageSetError('too_large', 'image-count')
  const ordered = orderImageSetEntries(entries, spec)
  if (ordered.length !== entries.length) throw imageSetError('conflict', 'order-mismatch')
  return { entries, ordered }
}

function defaultCreateCanvas(width: number, height: number): ImageSetCanvas | null {
  if (typeof OffscreenCanvas !== 'undefined') {
    try {
      const canvas = new OffscreenCanvas(width, height)
      const context = canvas.getContext('2d')
      if (context) return { canvas, context: context as OffscreenCanvasRenderingContext2D }
    } catch {
      /* fall through to HTML canvas */
    }
  }
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    try {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')
      if (context) return { canvas, context }
    } catch {
      /* unavailable */
    }
  }
  return null
}

function releaseCanvasSurface(canvas: OffscreenCanvas | HTMLCanvasElement): void {
  try {
    canvas.width = 0
    canvas.height = 0
  } catch {
    /* release best effort; the bitmap/decoder lease is the owned resource */
  }
}

type DecodedPageContext = {
  readonly ordinal: number
  readonly viewport: ViewportGeometry
  readonly generation?: number
}

function buildBitmapSurface(
  decoded: RasterDecodeLease,
  viewport: ViewportGeometry,
  createCanvas: ImageSetCanvasFactory,
): { readonly surface: RenderSurface; readonly releaseSurface: () => void } {
  if (decoded.orientation === 1) {
    return {
      surface: {
        kind: 'bitmap',
        width: viewport.cssWidth,
        height: viewport.cssHeight,
        bitmap: decoded.bitmap,
      },
      releaseSurface: () => undefined,
    }
  }
  // The decoder returned coded pixels (some engines do not apply EXIF); rotate the bounded bitmap
  // into an upright backing canvas at the requested viewport pixel size.
  const created = createCanvas(viewport.pixelWidth, viewport.pixelHeight)
  if (!created) throw imageSetError('unavailable', 'orientation-surface')
  const [a, b, c, d, e, f] = rasterOrientationMatrix(
    decoded.orientation,
    decoded.bitmap.width,
    decoded.bitmap.height,
    viewport.pixelWidth,
    viewport.pixelHeight,
  )
  try {
    created.context.setTransform(a, b, c, d, e, f)
    created.context.drawImage(decoded.bitmap, 0, 0, decoded.bitmap.width, decoded.bitmap.height)
  } catch {
    releaseCanvasSurface(created.canvas)
    throw imageSetError('render_failed', 'orientation-draw')
  }
  return {
    surface: {
      kind: 'canvas',
      width: viewport.cssWidth,
      height: viewport.cssHeight,
      canvas: created.canvas,
    },
    releaseSurface: () => releaseCanvasSurface(created.canvas),
  }
}

function makeDocument(
  input: LocalImageSet,
  manifest: DocumentManifest,
  context: AdapterContext,
  options: ImageSetAdapterOptions,
  rasterLimits: RasterLimits,
  imageSetLimits: ImageSetLimits,
): PageDocument {
  if (!manifest || manifest.format !== 'images') throw imageSetError('unsupported', 'not-image-set')
  if (manifest.version !== 1) throw imageSetError('unsupported', 'manifest-version')
  if (manifest.orderVersion !== IMAGE_SET_ORDER_VERSION) throw imageSetError('unsupported', 'order-version')
  const pageCount = manifest.pageCount
  if (!Number.isInteger(pageCount) || pageCount <= 0 || pageCount > imageSetLimits.maxImages) {
    throw imageSetError(pageCount > imageSetLimits.maxImages ? 'too_large' : 'corrupt', 'page-count')
  }

  // Resolve the page sources by opaque handle when the manifest has page descriptors. Extra or
  // missing handles are refused (no silent page loss or reorder).
  const inputs = Array.isArray(input?.images) ? input.images : []
  const inputByHandle = new Map<string, LocalSourceImage>()
  for (const image of inputs) {
    if (!image || typeof image !== 'object' || typeof image.handle !== 'string' || image.handle.length === 0) {
      throw imageSetError('unsupported', 'opaque-handle')
    }
    if (inputByHandle.has(image.handle)) throw imageSetError('conflict', 'duplicate-handle')
    inputByHandle.set(image.handle, image)
  }

  let sources: LocalSourceImage[]
  let descriptors: (DocumentPage | undefined)[]
  if (Array.isArray(manifest.pages)) {
    if (manifest.pages.length !== pageCount) throw imageSetError('conflict', 'manifest-pages')
    sources = []
    descriptors = []
    const seen = new Set<string>()
    for (let ordinal = 0; ordinal < pageCount; ordinal += 1) {
      const page = manifest.pages[ordinal]
      if (!page || page.ordinal !== ordinal) throw imageSetError('conflict', 'page-order')
      const handle = page.handle
      if (typeof handle !== 'string' || handle.length === 0) throw imageSetError('unsupported', 'opaque-handle')
      if (seen.has(handle)) throw imageSetError('conflict', 'duplicate-handle')
      const image = inputByHandle.get(handle)
      if (!image) throw imageSetError('conflict', 'manifest-mismatch')
      seen.add(handle)
      sources.push(image)
      descriptors.push(page)
    }
    if (seen.size !== inputByHandle.size) throw imageSetError('conflict', 'manifest-mismatch')
  } else {
    if (inputs.length !== pageCount) throw imageSetError('conflict', 'manifest-mismatch')
    sources = inputs.map((image) => {
      if (!image || typeof image !== 'object' || typeof image.handle !== 'string' || image.handle.length === 0) {
        throw imageSetError('unsupported', 'opaque-handle')
      }
      return image
    })
    descriptors = Array.from({ length: pageCount }, () => undefined)
    for (const [ordinal, source] of sources.entries()) {
      descriptors[ordinal] = { ordinal, handle: source.handle }
    }
  }

  const sourceOf = (ordinal: number): ValidatedImageSetEntry => {
    const source = sources[ordinal]
    if (!source) throw imageSetError('bad_range', 'visible-source')
    return source
  }

  const decodeManager = createRasterDecodeManager({ limits: rasterLimits, runtime: options.decodeRuntime })
  const probeCache = new Map<number, RasterProbe>()
  const createCanvas = options.createCanvas ?? defaultCreateCanvas
  let closed = false
  let closePromise: Promise<void> | null = null
  const activeLeases = new Set<PageRenderLease>()

  const assertUsable = (signal?: AbortSignal): void => {
    if (closed) throw imageSetError('canceled', 'document-closed')
    if (signal?.aborted) throw imageSetError('canceled', 'aborted')
  }

  const geometryOf = (ordinal: number, probe: RasterProbe): PageGeometry =>
    intrinsicPageGeometry(ordinal, [0, 0, probe.uprightWidth, probe.uprightHeight], 0, 1)

  const describePage = async (ordinal: number, signal?: AbortSignal): Promise<PageGeometry> => {
    assertUsable(signal)
    validateOrdinal(ordinal, pageCount)
    const fromDescriptor = descriptorGeometry(ordinal, descriptors[ordinal])
    if (fromDescriptor) return fromDescriptor
    try {
      const probe = await probeRasterImage(sourceOf(ordinal).bytes, { limits: rasterLimits, signal })
      probeCache.set(ordinal, probe)
      assertUsable(signal)
      return geometryOf(ordinal, probe)
    } catch (error) {
      throw mapRasterFailure(error, signal)
    }
  }

  const preparePage = async (
    ordinal: number,
    request: PageRenderRequest,
    signal?: AbortSignal,
  ): Promise<PageRenderLease> => {
    assertUsable(signal)
    validateOrdinal(ordinal, pageCount)
    const viewport = validateRenderRequest(request, context.limits)
    const source = sourceOf(ordinal)
    const pageContext: DecodedPageContext = {
      ordinal,
      viewport,
      ...(request.generation !== undefined ? { generation: request.generation } : {}),
    }
    let decoded: RasterDecodeLease
    try {
      const cachedProbe = probeCache.get(ordinal)
      decoded = await decodeManager.decode(source.bytes, {
        signal,
        ...(cachedProbe ? { probe: cachedProbe } : {}),
      })
    } catch (error) {
      throw mapRasterFailure(error, signal)
    }
    if (closed || signal?.aborted) {
      decoded.release()
      throw imageSetError('canceled', closed ? 'document-closed' : 'aborted')
    }
    probeCache.set(ordinal, decoded.probe)
    let built: { readonly surface: RenderSurface; readonly releaseSurface: () => void }
    try {
      built = buildBitmapSurface(decoded, pageContext.viewport, createCanvas)
    } catch (error) {
      decoded.release()
      throw isRasterError(error) ? error : imageSetError('render_failed', 'surface')
    }
    let released = false
    const release = () => {
      if (released) return
      released = true
      try {
        built.releaseSurface()
      } finally {
        decoded.release()
        activeLeases.delete(leaseRef)
      }
    }
    const cancel = () => release()
    const leaseRef: PageRenderLease = {
      page: ordinal,
      width: pageContext.viewport.cssWidth,
      height: pageContext.viewport.cssHeight,
      pixelWidth: pageContext.viewport.pixelWidth,
      pixelHeight: pageContext.viewport.pixelHeight,
      transform: pageContext.viewport.transform,
      surface: built.surface,
      ...(pageContext.generation !== undefined ? { generation: pageContext.generation } : {}),
      release,
      cancel,
    }
    activeLeases.add(leaseRef)
    return leaseRef
  }

  const close = (): Promise<void> => {
    if (closePromise) return closePromise
    closed = true
    const leases = [...activeLeases]
    activeLeases.clear()
    for (const lease of leases) {
      try {
        const result = lease.release()
        if (result && typeof (result as Promise<void>).catch === 'function') {
          void (result as Promise<void>).catch(() => undefined)
        }
      } catch {
        /* close must still release the manager */
      }
    }
    decodeManager.close()
    closePromise = Promise.resolve()
    return closePromise
  }

  return {
    manifest,
    pageCount: () => pageCount,
    describePage,
    preparePage,
    close,
  }
}

/** Build a C1 `FormatAdapter<LocalImageSet>` with an optional ordering/limits/test seams. */
export function createImageSetAdapter(options: ImageSetAdapterOptions = {}): FormatAdapter<LocalImageSet> {
  const ordering = options.ordering ?? 'natural'
  const rasterLimits = resolveRasterLimits({ ...DEFAULT_RASTER_LIMITS, ...(options.rasterLimits ?? {}) })
  const imageSetLimits = resolveImageSetLimits(options.imageSetLimits)
  const c1Limits = resolveReaderLimits()
  const effectiveTotalCap = Math.min(imageSetLimits.maxTotalBytes, c1Limits.maxFileBytes)

  return {
    format: 'images',
    detect(input: LocalImageSet): boolean {
      if (!input || typeof input !== 'object' || input.kind !== 'image-set') return false
      return Array.isArray(input.images) && input.images.length > 0
    },
    async inspect(input: LocalImageSet, context: AdapterContext): Promise<DocumentManifest> {
      if (context?.signal?.aborted) throw imageSetError('canceled', 'aborted')
      const { ordered } = resolveOrderedEntries(input, ordering, imageSetLimits)
      const totalCap = Math.min(effectiveTotalCap, resolveReaderLimits(context?.limits).maxFileBytes)
      let totalBytes = 0
      for (const entry of ordered) {
        totalBytes += toNumberSize(entry.image, 'source-size')
        if (totalBytes > totalCap) throw imageSetError('too_large', 'total-bytes')
      }
      const pages: DocumentPage[] = []
      const widePages: number[] = []
      for (const [ordinal, entry] of ordered.entries()) {
        if (context?.signal?.aborted) throw imageSetError('canceled', 'aborted')
        let probe: RasterProbe
        try {
          probe = await probeRasterImage(entry.image.bytes, { limits: rasterLimits, signal: context?.signal })
        } catch (error) {
          throw mapRasterFailure(error, context?.signal)
        }
        pages.push({
          ordinal,
          handle: entry.handle,
          width: probe.uprightWidth,
          height: probe.uprightHeight,
          intrinsicRotation: 0,
        })
        if (probe.uprightWidth / probe.uprightHeight > 1.2) widePages.push(ordinal)
      }
      const hints: DocumentHints = {
        coverPage: 0,
        pairing: 'cover',
        widePages,
      }
      return {
        version: 1,
        format: 'images',
        orderVersion: IMAGE_SET_ORDER_VERSION,
        pageCount: pages.length,
        pages,
        hints,
        metadata: {},
      }
    },
    async open(input: LocalImageSet, manifest: DocumentManifest, context: AdapterContext): Promise<PageDocument> {
      if (context?.signal?.aborted) throw imageSetError('canceled', 'aborted')
      return makeDocument(input, manifest, context, options, rasterLimits, imageSetLimits)
    },
  }
}

/** Default adapter: natural ordering by validated local name hints. */
export const imageSetAdapter: FormatAdapter<LocalImageSet> = createImageSetAdapter()

export type ImageSetCoverOptions = {
  /** Ordering used to pick the first logical page when no explicit handle is supplied. */
  readonly ordering?: ImageSetOrderSpec
  /** Generate a cover from this opaque handle instead of the first ordered page. */
  readonly handle?: string
  readonly rasterLimits?: Partial<RasterLimits>
  readonly decodeRuntime?: RasterDecodeRuntime
  readonly coverRuntime?: RasterCoverRuntime
  readonly mimeType?: RasterCoverMimeType
  readonly quality?: number
  readonly signal?: AbortSignal
}

/**
 * Bounded local cover hook (D1/I2): decode the first ordered page (or an explicit handle) through
 * R1 and return a re-encoded cover; the image lease is always released. No bytes leave the device.
 */
export async function createImageSetCover(input: LocalImageSet, options: ImageSetCoverOptions = {}): Promise<RasterCover> {
  if (options.signal?.aborted) throw imageSetError('canceled', 'aborted')
  const entries = validateImageSetEntries(input)
  let chosen: ValidatedImageSetEntry
  if (options.handle !== undefined) {
    const match = entries.find((entry) => entry.handle === options.handle)
    if (!match) throw imageSetError('bad_range', 'cover-handle')
    chosen = match
  } else {
    const ordered = orderImageSetEntries(entries, options.ordering ?? 'natural')
    const first = ordered[0]
    if (!first) throw imageSetError('bad_range', 'cover-handle')
    chosen = first
  }
  const rasterLimits = resolveRasterLimits({ ...DEFAULT_RASTER_LIMITS, ...(options.rasterLimits ?? {}) })
  const manager = createRasterDecodeManager({ limits: rasterLimits, runtime: options.decodeRuntime })
  try {
    const lease = await manager.decode(chosen.image.bytes, { signal: options.signal })
    try {
      const cover = await createRasterCover(lease, {
        mimeType: options.mimeType,
        quality: options.quality,
        runtime: options.coverRuntime,
        signal: options.signal,
        limits: rasterLimits,
      })
      return cover
    } finally {
      lease.release()
    }
  } catch (error) {
    throw mapRasterFailure(error, options.signal)
  } finally {
    manager.close()
  }
}

// Re-export pure geometry helpers used by adapter consumers/tests without a runtime barrel change.
export { computeViewport, intrinsicPageGeometry, rotationOf }
export type { PageGeometry, Rotation }
