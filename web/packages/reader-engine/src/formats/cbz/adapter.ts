/**
 * CBZ format adapter (F1).
 *
 * Contract: C1 `FormatAdapter<LocalBytes>` / `DocumentManifest` / `PageDocument` /
 * `PageRenderLease`. ZIP probing and entry reads go through R2; image header validation, ordering,
 * decode leases and orientation are R1; rendering composes only the selected page into a bounded
 * canvas matching the C1 viewport transform. No full-archive extraction, no HTML/DOM/markup parser,
 * no network access and no raw parser strings in errors.
 */
import { intrinsicPageGeometry, multiply, type Matrix } from '../../geometry'
import { resolveReaderLimits } from '../../limits'
import type {
  AdapterContext,
  DocumentHints,
  DocumentManifest,
  DocumentPage,
  FormatAdapter,
  LocalBytes,
  PageDocument,
  PageGeometry,
  PageRenderLease,
  PageRenderRequest,
  ReaderError,
  RenderSurface,
  SourceRect,
  ViewportGeometry,
} from '../../types'
import { rasterOrientationMatrix } from '../raster/cover'
import {
  createRasterDecodeManager,
  type RasterDecodeLease,
} from '../raster/decode'
import type { RasterProbe } from '../raster/probe'
import { probeRasterBytes, probeRasterImage } from '../raster/probe'
import type { ZipEntry } from '../zip/archive'
import { classifyZipContainer } from '../zip/classify'
import { createZipResource, type ZipResource } from '../zip/resource'
import { readComicInfo, type ComicInfoOptions, type ComicInfoResult } from './comicinfo'
import {
  isPrefixStopError,
  isReaderError,
  mapCbzError,
  PrefixStopError,
  raceWithSignal,
  readerError,
} from './errors'
import { resolveCbzLimits, type CbzLimitOverrides, type CbzLimits } from './limits'
import { collectStoryEntries, isStoryCandidatePath, prefixSource, type CollectedStoryEntries } from './paths'
import { createBrowserCbzRuntime, type CbzCanvasHandle, type CbzRuntime } from './runtime'

export interface CbzAdapterOptions {
  /** Runtime seam (browser default; Node tests inject fake bitmap/canvas). */
  readonly runtime?: CbzRuntime
  /** Optional per-adapter provisional limit overrides (tests). */
  readonly limits?: CbzLimitOverrides
}

interface ActiveOperation {
  readonly settled: Promise<void>
  readonly abort: () => void
}

function isLocalBytes(input: unknown): input is LocalBytes {
  if (!input || typeof input !== 'object') return false
  const candidate = input as { size?: unknown; slice?: unknown; kind?: unknown }
  return candidate.kind !== 'image-set' && typeof candidate.size === 'number' && typeof candidate.slice === 'function'
}

function inputSize(input: unknown): number | null {
  if (!isLocalBytes(input)) return null
  const size = input.size
  if (!Number.isSafeInteger(size) || size < 0) return null
  return size
}

async function openResource(
  input: LocalBytes,
  context: AdapterContext,
  readerLimits: AdapterContext['limits'],
): Promise<ZipResource> {
  if (!isLocalBytes(input)) throw readerError('bad_range', 'input')
  if (context.signal?.aborted) throw readerError('canceled', 'aborted')
  try {
    return await raceWithSignal(
      createZipResource(input, { readerLimits, signal: context.signal }),
      context.signal,
    )
  } catch (error) {
    throw mapCbzError(error, context.signal, 'unavailable')
  }
}

async function analyzeArchive(
  resource: ZipResource,
  limits: CbzLimits,
  signal?: AbortSignal,
): Promise<CollectedStoryEntries> {
  try {
    const classification = await raceWithSignal(
      classifyZipContainer(resource, {
        signal,
        isImagePath: (path, entry) => isStoryCandidatePath(path, entry),
      }),
      signal,
    )
    if (classification.kind === 'epub') throw readerError('unsupported', 'epub')
  } catch (error) {
    throw mapCbzError(error, signal, 'corrupt')
  }
  return collectStoryEntries(resource, limits)
}

/**
 * Read only a bounded header prefix of one entry and validate static JPEG/PNG/WebP via R1.
 * Entries larger than the header cap stop the entry stream after the prefix (no full extraction);
 * smaller entries complete so R2 verifies size/CRC.
 */
async function probeEntryHeader(
  resource: ZipResource,
  entry: ZipEntry,
  limits: CbzLimits,
  signal?: AbortSignal,
): Promise<RasterProbe> {
  const rasterLimits = limits.raster
  if (signal?.aborted) throw readerError('canceled', 'aborted')
  if (!Number.isInteger(entry.uncompressedSize) || entry.uncompressedSize <= 0) {
    throw readerError('corrupt', 'empty-page')
  }
  if (entry.uncompressedSize > rasterLimits.maxImageBytes) throw readerError('too_large', 'encoded-bytes')
  if (entry.uncompressedSize > resource.limits.maxEntryBytes) throw readerError('too_large', 'entry-bytes')
  const headerLength = Math.min(entry.uncompressedSize, rasterLimits.maxHeaderBytes)
  const prefix = new Uint8Array(headerLength)
  let written = 0
  const stop = new PrefixStopError()
  const maxBytes = Math.min(rasterLimits.maxImageBytes, resource.limits.maxEntryBytes)
  const stream = resource.streamEntry(
    entry.path,
    (chunk) => {
      if (written >= headerLength) throw stop
      const take = Math.min(chunk.length, headerLength - written)
      if (take > 0) {
        prefix.set(chunk.subarray(0, take), written)
        written += take
      }
      if (entry.uncompressedSize > headerLength && written >= headerLength) throw stop
    },
    { signal, maxBytes },
  )
  try {
    await raceWithSignal(stream, signal)
  } catch (error) {
    if (!isPrefixStopError(error)) throw mapCbzError(error, signal, 'corrupt')
  }
  if (written !== headerLength) throw readerError('corrupt', 'short-header')
  try {
    return await probeRasterImage(prefixSource(entry.uncompressedSize, prefix, signal), {
      limits: rasterLimits,
      signal,
    })
  } catch (error) {
    throw mapCbzError(error, signal, 'corrupt')
  }
}

function geometryFromProbe(ordinal: number, probe: RasterProbe): PageGeometry {
  const geometry = intrinsicPageGeometry(
    ordinal,
    [0, 0, probe.uprightWidth, probe.uprightHeight],
    0,
    1,
  )
  if (
    !Number.isFinite(geometry.sourceWidth) ||
    !Number.isFinite(geometry.sourceHeight) ||
    geometry.sourceWidth <= 0 ||
    geometry.sourceHeight <= 0
  ) {
    throw readerError('corrupt', 'page-geometry')
  }
  return geometry
}

function geometryFromDimensions(ordinal: number, width: number, height: number): PageGeometry {
  return intrinsicPageGeometry(ordinal, [0, 0, width, height], 0, 1)
}

function buildHints(comicHints: ComicInfoResult['hints'] | undefined, pageCount: number): DocumentHints {
  const direction = comicHints?.direction ?? null
  const cover = comicHints?.coverPage
  const coverPage =
    typeof cover === 'number' && Number.isInteger(cover) && cover >= 0 && cover < pageCount ? cover : undefined
  const wideSet = new Set<number>()
  for (const ordinal of comicHints?.widePages ?? []) {
    if (Number.isInteger(ordinal) && ordinal >= 0 && ordinal < pageCount) wideSet.add(ordinal)
  }
  const widePages = [...wideSet].sort((a, b) => a - b)
  return {
    direction,
    ...(coverPage !== undefined ? { coverPage } : {}),
    ...(widePages.length > 0 ? { widePages } : {}),
  }
}

function manifestByteLength(manifest: DocumentManifest): number {
  return new TextEncoder().encode(JSON.stringify(manifest)).length
}

async function buildManifest(
  resource: ZipResource,
  limits: CbzLimits,
  signal?: AbortSignal,
): Promise<DocumentManifest> {
  const structure = await analyzeArchive(resource, limits, signal)
  const descriptors: DocumentPage[] = []
  for (let ordinal = 0; ordinal < structure.pages.length; ordinal += 1) {
    if (signal?.aborted) throw readerError('canceled', 'aborted')
    const entry = structure.pages[ordinal]!
    const probe = await probeEntryHeader(resource, entry, limits, signal)
    descriptors.push({
      ordinal,
      width: probe.uprightWidth,
      height: probe.uprightHeight,
      intrinsicRotation: 0,
    })
  }
  const comicOptions: ComicInfoOptions = {
    pageCount: descriptors.length,
    maxStringLength: limits.maxMetadataStringLength,
    maxArrayLength: limits.maxMetadataArrayLength,
    maxComicInfoBytes: limits.maxComicInfoBytes,
  }
  const comic = await readComicInfo(resource, structure.comicInfoPaths, comicOptions, signal)
  const manifest: DocumentManifest = {
    version: 1,
    format: 'cbz',
    orderVersion: limits.orderVersion,
    pageCount: descriptors.length,
    pages: descriptors,
    hints: buildHints(comic?.hints, descriptors.length),
    metadata: comic?.metadata ?? {},
  }
  if (manifestByteLength(manifest) > limits.maxManifestBytes) {
    throw readerError('too_large', 'manifest-bytes')
  }
  return manifest
}

function releaseCanvas(handle: CbzCanvasHandle | null): void {
  if (!handle) return
  try {
    const canvas = handle.canvas as unknown as { width?: unknown; height?: unknown }
    if (typeof canvas.width === 'number') canvas.width = 0
    if (typeof canvas.height === 'number') canvas.height = 0
  } catch {
    /* canvas already gone */
  }
}

function validateOrdinal(ordinal: number, pageCount: number): void {
  if (!Number.isInteger(ordinal) || ordinal < 0 || ordinal >= pageCount) {
    throw readerError('unavailable', 'page-out-of-range')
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
    throw readerError('bad_range', 'visible-source')
  }
  return rect
}

function validateRenderRequest(request: PageRenderRequest, limits: AdapterContext['limits']): ViewportGeometry {
  const viewport = request?.viewport
  if (!viewport || typeof viewport !== 'object') throw readerError('render_failed', 'viewport')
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
    throw readerError('render_failed', 'viewport')
  }
  if (dpr > limits.maxDpr + 1e-9) throw readerError('render_failed', 'canvas-dpr')
  const maxSide = Math.max(1, Math.floor(Math.min(limits.maxCanvasSide, request.maxCanvasSide ?? limits.maxCanvasSide)))
  if (pixelWidth > maxSide || pixelHeight > maxSide) throw readerError('render_failed', 'canvas-side')
  const maxPixels = Math.max(1, Math.floor(Math.min(limits.maxCanvasPixels, request.maxCanvasPixels ?? limits.maxCanvasPixels)))
  if (pixelWidth * pixelHeight > maxPixels) throw readerError('render_failed', 'canvas-pixels')
  if (request.maxSurfaceBytes !== undefined) {
    if (!Number.isFinite(request.maxSurfaceBytes) || request.maxSurfaceBytes <= 0) {
      throw readerError('render_failed', 'surface-bytes')
    }
    if (pixelWidth * pixelHeight * 4 > request.maxSurfaceBytes) {
      throw readerError('render_failed', 'surface-bytes')
    }
  }
  if (request.visibleSource !== undefined) validateSourceRect(request.visibleSource)
  return viewport
}

function createPageDocument(
  resource: ZipResource,
  entries: readonly ZipEntry[],
  manifest: DocumentManifest,
  limits: CbzLimits,
  readerLimits: AdapterContext['limits'],
  runtime: CbzRuntime,
): PageDocument {
  const pageCount = manifest.pageCount
  const decodeManager = createRasterDecodeManager({ limits: limits.raster, runtime })
  const geometryCache = new Map<number, PageGeometry>()
  const descriptorMap = new Map<number, { width: number; height: number }>()
  if (Array.isArray(manifest.pages)) {
    for (const page of manifest.pages) {
      if (!page || !Number.isInteger(page.ordinal) || page.ordinal < 0 || page.ordinal >= pageCount) continue
      if (
        typeof page.width === 'number' &&
        typeof page.height === 'number' &&
        Number.isInteger(page.width) &&
        Number.isInteger(page.height) &&
        page.width > 0 &&
        page.height > 0
      ) {
        descriptorMap.set(page.ordinal, { width: page.width, height: page.height })
      }
    }
  }
  const leases = new Set<PageRenderLease>()
  const activeOperations = new Set<ActiveOperation>()
  const documentController = new AbortController()
  let closed = false
  let closePromise: Promise<void> | null = null
  let activeRenders = 0

  const assertUsable = (signal?: AbortSignal): void => {
    if (closed || closePromise || documentController.signal.aborted) throw readerError('canceled', 'closed')
    if (signal?.aborted) throw readerError('canceled', 'aborted')
  }

  const beginOperation = (
    external?: AbortSignal,
  ): { readonly signal: AbortSignal; dispose(): void } => {
    const controller = new AbortController()
    const onAbort = () => controller.abort()
    if (closed || documentController.signal.aborted || external?.aborted) {
      controller.abort()
    } else {
      documentController.signal.addEventListener('abort', onAbort, { once: true })
      external?.addEventListener('abort', onAbort, { once: true })
    }
    let resolveSettled!: () => void
    const settled = new Promise<void>((resolve) => {
      resolveSettled = resolve
    })
    const operation: ActiveOperation = { settled, abort: () => controller.abort() }
    activeOperations.add(operation)
    return {
      signal: controller.signal,
      dispose() {
        documentController.signal.removeEventListener('abort', onAbort)
        external?.removeEventListener('abort', onAbort)
        activeOperations.delete(operation)
        resolveSettled()
      },
    }
  }

  const describePage = async (ordinal: number, signal?: AbortSignal): Promise<PageGeometry> => {
    assertUsable(signal)
    validateOrdinal(ordinal, pageCount)
    const cached = geometryCache.get(ordinal)
    if (cached) return cached
    const descriptor = descriptorMap.get(ordinal)
    if (descriptor) {
      const geometry = geometryFromDimensions(ordinal, descriptor.width, descriptor.height)
      geometryCache.set(ordinal, geometry)
      return geometry
    }
    const op = beginOperation(signal)
    try {
      const entry = entries[ordinal]
      if (!entry) throw readerError('corrupt', 'story-entry')
      const probe = await probeEntryHeader(resource, entry, limits, op.signal)
      if (op.signal.aborted) throw readerError('canceled', 'aborted')
      const geometry = geometryFromProbe(ordinal, probe)
      geometryCache.set(ordinal, geometry)
      return geometry
    } catch (error) {
      throw mapCbzError(error, op.signal, 'corrupt')
    } finally {
      op.dispose()
    }
  }

  const preparePage = async (
    ordinal: number,
    request: PageRenderRequest,
    signal?: AbortSignal,
  ): Promise<PageRenderLease> => {
    assertUsable(signal)
    validateOrdinal(ordinal, pageCount)
    const viewport = validateRenderRequest(request, readerLimits)
    const maxConcurrent = Math.max(1, Math.floor(readerLimits.maxConcurrentRenderTasks))
    if (activeRenders >= maxConcurrent) throw readerError('busy', 'render-tasks')
    const entry = entries[ordinal]
    if (!entry) throw readerError('corrupt', 'story-entry')
    const op = beginOperation(signal)
    activeRenders += 1
    let decoded: RasterDecodeLease | null = null
    let canvasHandle: CbzCanvasHandle | null = null
    let returned = false
    let released = false
    let leaseRef: PageRenderLease | null = null

    const release = (): void => {
      if (released) return
      released = true
      if (decoded) {
        try {
          decoded.release()
        } catch {
          /* bitmap cleanup is best effort */
        }
        decoded = null
      }
      releaseCanvas(canvasHandle)
      canvasHandle = null
      if (leaseRef) leases.delete(leaseRef)
      leaseRef = null
    }
    const cancel = (): void => release()

    try {
      const rasterLimits = limits.raster
      const maxBytes = Math.min(rasterLimits.maxImageBytes, resource.limits.maxEntryBytes)
      if (!Number.isInteger(entry.uncompressedSize) || entry.uncompressedSize <= 0) {
        throw readerError('corrupt', 'empty-page')
      }
      if (entry.uncompressedSize > maxBytes) throw readerError('too_large', 'encoded-bytes')
      if (op.signal.aborted) throw readerError('canceled', 'aborted')
      let bytes: Uint8Array | null
      try {
        bytes = await raceWithSignal(
          Promise.resolve().then(() => resource.readBytes(entry.path, { signal: op.signal, maxBytes })),
          op.signal,
        )
      } catch (error) {
        throw mapCbzError(error, op.signal, 'corrupt')
      }
      if (op.signal.aborted) throw readerError('canceled', 'aborted')
      if (!bytes) throw readerError('corrupt', 'missing-page-entry')
      if (bytes.length !== entry.uncompressedSize) throw readerError('corrupt', 'page-size')
      let probe: RasterProbe
      try {
        probe = probeRasterBytes(bytes, { limits: rasterLimits, signal: op.signal })
      } catch (error) {
        throw mapCbzError(error, op.signal, 'corrupt')
      }
      const geometry = geometryFromProbe(ordinal, probe)
      geometryCache.set(ordinal, geometry)
      try {
        decoded = await raceWithSignal(
          decodeManager.decode(bytes, { probe, signal: op.signal, runtime }),
          op.signal,
        )
      } catch (error) {
        throw mapCbzError(error, op.signal, 'corrupt')
      }
      if (op.signal.aborted) throw readerError('canceled', 'aborted')
      if (decoded.released) throw readerError('canceled', 'lease-released')
      let created: CbzCanvasHandle
      try {
        created = runtime.createCanvas(viewport.pixelWidth, viewport.pixelHeight)
      } catch (error) {
        throw mapCbzError(error, op.signal, 'render_failed')
      }
      canvasHandle = created
      if (!created || !created.canvas || !created.context) throw readerError('render_failed', 'canvas')
      const orientation = rasterOrientationMatrix(
        decoded.orientation,
        decoded.intrinsicWidth,
        decoded.intrinsicHeight,
        decoded.width,
        decoded.height,
      ) as Matrix
      const backing: Matrix = [
        viewport.pixelWidth / viewport.cssWidth,
        0,
        0,
        viewport.pixelHeight / viewport.cssHeight,
        0,
        0,
      ]
      const matrix = multiply(multiply(backing, viewport.transform), orientation)
      try {
        created.context.setTransform(matrix[0], matrix[1], matrix[2], matrix[3], matrix[4], matrix[5])
        created.context.drawImage(
          decoded.bitmap,
          0,
          0,
          decoded.intrinsicWidth,
          decoded.intrinsicHeight,
        )
      } catch (error) {
        if (isReaderError(error)) throw error
        throw readerError('render_failed', 'draw')
      }
      if (op.signal.aborted) throw readerError('canceled', 'aborted')
      const surface: RenderSurface = {
        kind: 'canvas',
        width: viewport.cssWidth,
        height: viewport.cssHeight,
        canvas: created.canvas,
      }
      const lease: PageRenderLease = {
        page: ordinal,
        width: viewport.cssWidth,
        height: viewport.cssHeight,
        pixelWidth: viewport.pixelWidth,
        pixelHeight: viewport.pixelHeight,
        transform: viewport.transform,
        surface,
        ...(request.generation !== undefined ? { generation: request.generation } : {}),
        release,
        cancel,
      }
      leaseRef = lease
      leases.add(lease)
      returned = true
      return lease
    } catch (error) {
      release()
      throw mapCbzError(error, op.signal, 'render_failed')
    } finally {
      if (!returned) release()
      activeRenders = Math.max(0, activeRenders - 1)
      op.dispose()
    }
  }

  const close = (): Promise<void> => {
    if (closePromise) return closePromise
    closed = true
    documentController.abort()
    closePromise = (async () => {
      const operations = [...activeOperations]
      for (const operation of operations) operation.abort()
      await Promise.allSettled(operations.map((operation) => operation.settled))
      for (const lease of [...leases]) {
        try {
          lease.cancel()
        } catch {
          /* teardown is best effort */
        }
      }
      leases.clear()
      geometryCache.clear()
      descriptorMap.clear()
      decodeManager.close()
      try {
        await resource.close()
      } catch {
        /* close is idempotent; never reject teardown for a closing resource */
      }
    })()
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

export function createCbzAdapter(options: CbzAdapterOptions = {}): FormatAdapter<LocalBytes> {
  const runtime = options.runtime ?? createBrowserCbzRuntime()
  return {
    format: 'cbz',
    async detect(input: LocalBytes, context: AdapterContext): Promise<boolean> {
      if (context.signal?.aborted) throw readerError('canceled', 'aborted')
      const size = inputSize(input)
      if (size === null) return false
      const readerLimits = context.limits ?? resolveReaderLimits()
      if (size === 0 || size > readerLimits.maxFileBytes) return false
      let resource: ZipResource | null = null
      try {
        resource = await openResource(input, { ...context, limits: readerLimits }, readerLimits)
        const classification = await raceWithSignal(
          classifyZipContainer(resource, {
            signal: context.signal,
            isImagePath: (path, entry) => isStoryCandidatePath(path, entry),
          }),
          context.signal,
        )
        return classification.kind === 'cbz'
      } catch (error) {
        if (isReaderError(error) && error.code === 'canceled') throw error
        if (context.signal?.aborted) throw readerError('canceled', 'aborted')
        return false
      } finally {
        if (resource) await resource.close()
      }
    },
    async inspect(input: LocalBytes, context: AdapterContext): Promise<DocumentManifest> {
      if (context.signal?.aborted) throw readerError('canceled', 'aborted')
      const readerLimits = context.limits ?? resolveReaderLimits()
      const cbzLimits = resolveCbzLimits(readerLimits, options.limits)
      if (!isLocalBytes(input)) throw readerError('bad_range', 'input')
      const resource = await openResource(input, { ...context, limits: readerLimits }, readerLimits)
      try {
        return await buildManifest(resource, cbzLimits, context.signal)
      } catch (error) {
        throw mapCbzError(error, context.signal, 'corrupt')
      } finally {
        await resource.close()
      }
    },
    async open(input: LocalBytes, manifest: DocumentManifest, context: AdapterContext): Promise<PageDocument> {
      if (context.signal?.aborted) throw readerError('canceled', 'aborted')
      if (!manifest || manifest.format !== 'cbz' || manifest.version !== 1) {
        throw readerError('conflict', 'manifest')
      }
      if (!Number.isInteger(manifest.pageCount) || manifest.pageCount <= 0) {
        throw readerError('conflict', 'manifest-pages')
      }
      const readerLimits = context.limits ?? resolveReaderLimits()
      const cbzLimits = resolveCbzLimits(readerLimits, options.limits)
      if (!isLocalBytes(input)) throw readerError('bad_range', 'input')
      const resource = await openResource(input, { ...context, limits: readerLimits }, readerLimits)
      try {
        const structure = await analyzeArchive(resource, cbzLimits, context.signal)
        if (structure.pages.length !== manifest.pageCount) {
          throw readerError('conflict', 'page-count')
        }
        return createPageDocument(resource, structure.pages, manifest, cbzLimits, readerLimits, runtime)
      } catch (error) {
        await resource.close()
        throw mapCbzError(error, context.signal, 'corrupt')
      }
    },
  }
}

export type { ReaderError }
