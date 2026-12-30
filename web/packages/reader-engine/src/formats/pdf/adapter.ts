/**
 * PDF document/page source adapter (P1).
 *
 * Contract: C1 `FormatAdapter<LocalBytes>` / `PageDocument` / `PageRenderLease`.
 * PDF.js is loaded lazily only through this subpath; calls to the pinned display API and worker are
 * bounded by the C1 limits (range caps, canvas caps, concurrency) and refuse encrypted/corrupt input
 * with stable ReaderError codes. No viewer chrome, annotations, forms, scripting or external URLs.
 */
import { applyMatrix, intrinsicPageGeometry } from '../../geometry'
import { resolveReaderLimits } from '../../limits'
import type {
  AdapterContext,
  ComicMetadata,
  DocumentManifest,
  DocumentOutlineItem,
  FormatAdapter,
  LocalBytes,
  PageDocument,
  PageGeometry,
  PageRenderLease,
  PageRenderRequest,
  PageTextItem,
  PageTextLayer,
  ReaderError,
  RenderSurface,
  SourceRect,
  ViewportGeometry,
} from '../../types'
import { isReaderError, readerError } from './errors'
import { createPdfRangeTransport, type PdfRangeTransportHandle } from './range'
import { PDF_OPEN_TIMEOUT_MS } from './runtime'
import type {
  PdfCanvasHandle,
  PdfDocumentLike,
  PdfJsModule,
  PdfLoadingTaskLike,
  PdfPageLike,
  PdfRenderTaskLike,
  PdfRuntime,
  PdfWorkerBinding,
  PdfWorkerPort,
} from './runtime'

const BOUNDED_DESTROY_MS = 500
const MAX_HEADER_BYTES = 1024
const MAX_TEXT_ITEMS = 1000
const MAX_TEXT_CHARS = 16_000
export const MAX_PDF_OUTLINE_ITEMS = 200
export const MAX_PDF_OUTLINE_DEPTH = 6
export const MAX_PDF_OUTLINE_LABEL_CHARS = 200

function outlineLabel(value: unknown): string {
  if (typeof value !== 'string') return ''
  const clean = Array.from(value, (char) => ((char.charCodeAt(0) <= 0x1f || char.charCodeAt(0) === 0x7f) ? ' ' : char)).join('').replace(/\s+/g, ' ').trim()
  if (!clean) return ''
  return clean.length > MAX_PDF_OUTLINE_LABEL_CHARS ? `${clean.slice(0, MAX_PDF_OUTLINE_LABEL_CHARS - 1)}…` : clean
}
const RANGE_STATS_DEFAULT = {
  requests: 0,
  bytesRequested: 0,
  bytesReturned: 0,
  inFlightPeak: 0,
  maxRequestBytes: 0,
  aborted: false,
  errors: 0,
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function isLocalBytes(input: unknown): input is LocalBytes {
  if (!input || typeof input !== 'object') return false
  const candidate = input as { size?: unknown; slice?: unknown; kind?: unknown }
  return candidate.kind !== 'image-set' && typeof candidate.size === 'number' && typeof candidate.slice === 'function'
}

function hasPdfHeader(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.length - 5, MAX_HEADER_BYTES - 1)
  for (let i = 0; i <= limit; i += 1) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d // -
    ) {
      const version = bytes[i + 5] ?? 0
      if (version >= 0x30 && version <= 0x39) return true
    }
  }
  return false
}

function validateInputSize(input: LocalBytes): number {
  if (!Number.isFinite(input.size) || input.size < 0 || !Number.isInteger(input.size)) {
    throw readerError('unavailable', 'input-size')
  }
  return input.size
}

async function readHeader(input: LocalBytes, signal: AbortSignal | undefined, strict: boolean): Promise<Uint8Array> {
  if (signal?.aborted) throw readerError('canceled', 'aborted')
  const size = validateInputSize(input)
  if (size === 0) return new Uint8Array(0)
  try {
    const bytes = await input.slice(0, Math.min(size, MAX_HEADER_BYTES), signal)
    if (!(bytes instanceof Uint8Array)) throw readerError('unavailable', 'header-read')
    return bytes
  } catch (error) {
    if (isReaderError(error)) throw error
    if (signal?.aborted || (error as { name?: unknown } | null)?.name === 'AbortError') {
      throw readerError('canceled', 'aborted')
    }
    if (strict) throw readerError('unavailable', 'header-read')
    return new Uint8Array(0)
  }
}

function errorName(error: unknown): string {
  return String((error as { name?: unknown } | null)?.name ?? '')
}

function mapOpenError(error: unknown, passwordReason: number | null): ReaderError {
  if (isReaderError(error)) return error
  if (passwordReason !== null) return readerError('protected', `password-required:reason=${passwordReason}`)
  const name = errorName(error)
  if (name === 'PasswordException') return readerError('protected', 'password-required')
  if (name === 'InvalidPDFException' || name === 'FormatError') return readerError('corrupt', 'parse')
  if (name === 'RenderingCancelledException' || name === 'AbortException') return readerError('canceled', 'aborted')
  if (name === 'MissingPDFException' || name === 'UnexpectedResponseException') return readerError('unavailable', 'load')
  return readerError('unavailable', 'open-failed')
}

function mapPageError(error: unknown): ReaderError {
  if (isReaderError(error)) return error
  const name = errorName(error)
  if (name === 'InvalidPDFException' || name === 'FormatError') return readerError('corrupt', 'page')
  if (name === 'RenderingCancelledException' || name === 'AbortException') return readerError('canceled', 'aborted')
  if (name === 'PasswordException') return readerError('protected', 'password-required')
  return readerError('corrupt', 'page')
}

function mapRenderError(error: unknown, failure: ReaderError | null): ReaderError {
  if (failure) return failure
  if (isReaderError(error)) return error
  const name = errorName(error)
  if (name === 'RenderingCancelledException' || name === 'AbortException') return readerError('canceled', 'aborted')
  if (name === 'InvalidPDFException' || name === 'FormatError') return readerError('corrupt', 'render')
  if (name === 'PasswordException') return readerError('protected', 'password-required')
  return readerError('render_failed', 'render')
}

function mapTextError(error: unknown, failure: ReaderError | null): ReaderError {
  if (failure) return failure
  if (isReaderError(error)) return error
  const name = errorName(error)
  if (name === 'RenderingCancelledException' || name === 'AbortException') return readerError('canceled', 'aborted')
  if (name === 'InvalidPDFException' || name === 'FormatError') return readerError('corrupt', 'text')
  return readerError('render_failed', 'text')
}

/** Bounded LRU of PDF.js page proxies: returning to a page avoids getPage() re-parse and range reads. */
const MAX_PAGE_PROXY_CACHE = 6

function safeCleanup(page: PdfPageLike | null): void {
  if (!page) return
  try {
    const result = page.cleanup()
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      void Promise.resolve(result).catch(() => { /* no-op */ })
    }
  } catch {
    /* cleanup is best effort */
  }
}

function canvasDimensions(canvas: unknown): { width?: number; height?: number } | null {
  if (!canvas || typeof canvas !== 'object') return null
  return canvas as { width?: number; height?: number }
}

function releaseCanvas(canvas: unknown): void {
  const sized = canvasDimensions(canvas)
  if (!sized) return
  try {
    sized.width = 0
    sized.height = 0
  } catch {
    /* canvas already gone */
  }
}

function bounded(promise: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | null = null
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms)
  })
  return Promise.race([promise.then(() => undefined, () => undefined), timeout]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

// ---------------------------------------------------------------------------
// Failure channel (worker error/messageerror, range failure, abort)
// ---------------------------------------------------------------------------

type FailureChannel = {
  readonly signal: Promise<never>
  readonly error: ReaderError | null
  fail(error: ReaderError): void
  throwIfFailed(): void
  onFailure(listener: (error: ReaderError) => void): () => void
}

function createFailureChannel(): FailureChannel {
  let error: ReaderError | null = null
  const listeners = new Set<(error: ReaderError) => void>()
  let rejectSignal!: (reason: unknown) => void
  const signal = new Promise<never>((_, reject) => {
    rejectSignal = reject
  })
  signal.catch(() => { /* no-op */ })
  return {
    signal,
    get error() {
      return error
    },
    fail(next) {
      if (error) return
      error = next
      for (const listener of [...listeners]) listener(next)
      listeners.clear()
      rejectSignal(next)
    },
    throwIfFailed() {
      if (error) throw error
    },
    onFailure(listener) {
      if (error) {
        listener(error)
        return () => { /* no-op */ }
      }
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

function raceWith<T>(
  promise: Promise<T>,
  options: {
    signal?: AbortSignal
    failure: Promise<never>
    abort?: Promise<never>
    mapError: (error: unknown) => ReaderError
    onLateValue?: (value: T) => void
  },
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let done = false
    const cleanups: (() => void)[] = []
    const finish = (fn: () => void) => {
      if (done) return
      done = true
      for (const cleanup of cleanups) cleanup()
      fn()
    }
    const onAbort = () => finish(() => reject(readerError('canceled', 'aborted')))
    promise.then(
      (value) => {
        if (done) {
          try {
            options.onLateValue?.(value)
          } catch {
            /* ignore late cleanup */
          }
          return
        }
        finish(() => resolve(value))
      },
      (error: unknown) => {
        if (!done) finish(() => reject(options.mapError(error)))
      },
    )
    options.failure.catch((error: unknown) => finish(() => reject(isReaderError(error) ? error : readerError('unavailable', 'failure'))))
    options.abort?.catch((error: unknown) => finish(() => reject(isReaderError(error) ? error : readerError('canceled', 'aborted'))))
    if (options.signal) {
      if (options.signal.aborted) {
        onAbort()
        return
      }
      options.signal.addEventListener('abort', onAbort, { once: true })
      cleanups.push(() => options.signal?.removeEventListener('abort', onAbort))
    }
  })
}

// ---------------------------------------------------------------------------
// Open: LocalBytes + bounded range + real module worker + parsed refusal checks
// ---------------------------------------------------------------------------

type OpenedPdf = {
  readonly doc: PdfDocumentLike
  readonly info: Record<string, unknown>
  readonly failure: FailureChannel
  rangeStats(): ReturnType<PdfRangeTransportHandle['stats']>
  close(): Promise<void>
}

async function openPdf(input: LocalBytes, context: AdapterContext, runtime: PdfRuntime): Promise<OpenedPdf> {
  if (!isLocalBytes(input)) throw readerError('unavailable', 'input')
  const limits = context.limits ?? resolveReaderLimits()
  if (context.signal?.aborted) throw readerError('canceled', 'aborted')
  const size = validateInputSize(input)
  if (size === 0) throw readerError('corrupt', 'empty')
  if (size > limits.maxFileBytes) throw readerError('too_large', 'file')
  const header = await readHeader(input, context.signal, true)
  if (!hasPdfHeader(header)) throw readerError('corrupt', 'not-pdf')
  if (context.signal?.aborted) throw readerError('canceled', 'aborted')

  let pdfjs: PdfJsModule
  try {
    pdfjs = await runtime.loadPdfJs()
  } catch {
    throw readerError('unavailable', 'pdfjs-load')
  }
  if (context.signal?.aborted) throw readerError('canceled', 'aborted')

  let port: PdfWorkerPort
  try {
    port = runtime.createWorkerPort()
  } catch (error) {
    throw isReaderError(error) ? error : readerError('unavailable', 'worker-create')
  }

  const failure = createFailureChannel()
  const timeoutMs = Math.max(1, runtime.openTimeoutMs ?? PDF_OPEN_TIMEOUT_MS)
  let portTerminated = false
  const terminatePort = () => {
    if (portTerminated) return
    portTerminated = true
    try {
      port.terminate()
    } catch {
      /* already gone */
    }
  }
  let removePortFailure: (() => void) | null = null
  let binding: PdfWorkerBinding | null = null
  let loadingTask: PdfLoadingTaskLike | null = null
  let range: PdfRangeTransportHandle | null = null
  let rangeFinal: PdfRangeTransportHandle | null = null
  let closing: Promise<void> | null = null
  let timedOut = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let passwordReason: number | null = null
  const signal = context.signal

  const clearTimer = () => {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
  }

  const close = (): Promise<void> => {
    if (closing) return closing
    closing = (async () => {
      clearTimer()
      removePortFailure?.()
      removePortFailure = null
      try {
        range?.cancel()
      } catch {
        /* already aborted */
      }
      range = null
      const task = loadingTask
      loadingTask = null
      const workerDead = failure.error !== null || timedOut
      if (task && !task.destroyed) {
        if (workerDead) {
          // A blocked/dead worker never answers Terminate; do not await task.destroy().
          void task.destroy().catch(() => { /* no-op */ })
        } else {
          await bounded(task.destroy(), BOUNDED_DESTROY_MS)
        }
      }
      try {
        binding?.destroy()
      } catch {
        /* already destroyed */
      }
      binding = null
      terminatePort()
      signal?.removeEventListener('abort', onSignalAbort)
    })()
    return closing
  }

  let rejectCancel!: (reason: unknown) => void
  const cancelPromise = new Promise<never>((_, reject) => {
    rejectCancel = reject
  })
  cancelPromise.catch(() => { /* no-op */ })
  const onSignalAbort = () => {
    rejectCancel(readerError('canceled', 'aborted'))
  }
  signal?.addEventListener('abort', onSignalAbort, { once: true })

  let rejectPassword!: (reason: unknown) => void
  const passwordPromise = new Promise<never>((_, reject) => {
    rejectPassword = reject
  })
  passwordPromise.catch(() => { /* no-op */ })
  let rejectTimeout!: (reason: unknown) => void
  const timeoutPromise = new Promise<never>((_, reject) => {
    rejectTimeout = reject
  })
  timeoutPromise.catch(() => { /* no-op */ })
  timer = setTimeout(() => {
    timedOut = true
    rejectTimeout(readerError('timed_out', 'open-timeout'))
  }, timeoutMs)

  try {
    removePortFailure = port.onFailure((error) => {
      failure.fail(error)
      terminatePort()
    })
    failure.throwIfFailed()

    try {
      range = createPdfRangeTransport(pdfjs.PDFDataRangeTransport, input, {
        limits,
        signal,
        onStats: context.onRange,
        onError: (error) => failure.fail(error),
      })
      rangeFinal = range
    } catch (error) {
      throw isReaderError(error) ? error : readerError('unavailable', 'range-init')
    }

    try {
      binding = runtime.createPdfWorker(pdfjs, port)
    } catch (error) {
      if (isReaderError(error)) throw error
      throw readerError('unavailable', 'worker-init')
    }
    failure.throwIfFailed()

    const chunkSize = Math.max(1, Math.floor(Math.min(limits.pdfRangeChunkBytes, limits.pdfRangeMaxRequestBytes)))
    const assets = context.assets?.pdf
    const params: Record<string, unknown> = {
      range: range.transport,
      disableStream: true,
      disableAutoFetch: true,
      rangeChunkSize: chunkSize,
      verbosity: 0,
      cMapPacked: true,
      enableXfa: false,
    }
    if (binding.worker !== undefined) params.worker = binding.worker
    if (assets?.cMapUrl) params.cMapUrl = assets.cMapUrl
    if (assets?.standardFontDataUrl) {
      params.standardFontDataUrl = assets.standardFontDataUrl
      params.useSystemFonts = false
    }
    if (assets?.iccUrl) params.iccUrl = assets.iccUrl
    if (assets?.wasmUrl) params.wasmUrl = assets.wasmUrl

    let task: PdfLoadingTaskLike
    try {
      task = pdfjs.getDocument(params)
    } catch (error) {
      throw mapOpenError(error, passwordReason)
    }
    loadingTask = task
    task.onPassword = (updatePassword, reason) => {
      passwordReason = typeof reason === 'number' ? reason : 0
      const error = readerError('protected', `password-required:reason=${passwordReason}`)
      // Refuse without submitting any password; reject the loading task capability.
      try {
        updatePassword(error)
      } catch {
        /* task already settled */
      }
      rejectPassword(error)
    }

    const loadedPromise = task.promise
    loadedPromise.catch(() => { /* no-op */ })
    let doc: PdfDocumentLike
    try {
      doc = await Promise.race([loadedPromise, failure.signal, passwordPromise, cancelPromise, timeoutPromise])
    } catch (error) {
      throw mapOpenError(error, passwordReason)
    }

    let info: Record<string, unknown> = {}
    if (passwordReason !== null) {
      throw readerError('protected', `password-required:reason=${passwordReason}`)
    }
    try {
      const metaPromise = doc.getMetadata()
      metaPromise.catch(() => { /* no-op */ })
      const metadata = await Promise.race([metaPromise, failure.signal, cancelPromise, timeoutPromise])
      info = metadata?.info && typeof metadata.info === 'object' ? metadata.info : {}
    } catch (error) {
      throw mapOpenError(error, passwordReason)
    }
    if (passwordReason !== null) {
      throw readerError('protected', `password-required:reason=${passwordReason}`)
    }
    const encryptName = info.EncryptFilterName
    if (typeof encryptName === 'string' && encryptName.length > 0) {
      // Parsed signal only (never a raw /Encrypt scan): empty-user-password encrypted PDFs load
      // without a prompt but still report a filter name here.
      throw readerError('protected', encryptName === 'Standard' ? 'encrypted:Standard' : 'encrypted')
    }
    const pageCount = doc.numPages
    if (!Number.isInteger(pageCount) || pageCount <= 0) {
      throw readerError('corrupt', 'page-count')
    }

    clearTimer()
    signal?.removeEventListener('abort', onSignalAbort)
    const opened: OpenedPdf = {
      doc,
      info,
      failure,
      rangeStats: () => rangeFinal?.stats() ?? { ...RANGE_STATS_DEFAULT },
      close,
    }
    return opened
  } catch (error) {
    await close()
    throw mapOpenError(error, passwordReason)
  }
}

// ---------------------------------------------------------------------------
// Manifest / metadata (bounded, plain text only)
// ---------------------------------------------------------------------------

function boundedString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (trimmed.length === 0) return undefined
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength
}

function buildManifest(info: Record<string, unknown>, pageCount: number, limits: AdapterContext['limits']): DocumentManifest {
  const maxString = Math.max(1, Math.floor(limits.maxMetadataStringLength))
  const maxArray = Math.max(1, Math.floor(limits.maxMetadataArrayLength))
  const title = boundedString(info.Title, maxString)
  const author = boundedString(info.Author, maxString)
  const language = boundedString(info.Language, maxString)
  const metadata: ComicMetadata = {
    ...(title !== undefined ? { title } : {}),
    ...(author !== undefined ? { creators: [author].slice(0, maxArray) } : {}),
    ...(language !== undefined ? { language } : {}),
  }
  const manifest: DocumentManifest = {
    version: 1,
    format: 'pdf',
    orderVersion: 1,
    pageCount,
    hints: { direction: null },
    metadata,
  }
  if (byteLength(JSON.stringify(manifest)) > limits.maxManifestBytes) {
    throw readerError('too_large', 'manifest')
  }
  return manifest
}

// ---------------------------------------------------------------------------
// Page render lease / text layer
// ---------------------------------------------------------------------------

type ActiveOperation = {
  readonly settled: Promise<void>
  cancel(error: ReaderError): void
}

type ActiveOperationHandle = {
  readonly abortPromise: Promise<never>
  end(): void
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

function textItemRect(
  transform: unknown,
  width: unknown,
  height: unknown,
  viewportTransform: readonly number[],
): SourceRect | null {
  if (!Array.isArray(transform) || transform.length < 6) return null
  const [a, b, c, d, e, f] = transform as number[]
  if (
    typeof a !== 'number' ||
    typeof b !== 'number' ||
    typeof c !== 'number' ||
    typeof d !== 'number' ||
    typeof e !== 'number' ||
    typeof f !== 'number' ||
    !Number.isFinite(a) ||
    !Number.isFinite(b) ||
    !Number.isFinite(c) ||
    !Number.isFinite(d) ||
    !Number.isFinite(e) ||
    !Number.isFinite(f) ||
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null
  }
  const lenX = Math.hypot(a, b)
  const lenY = Math.hypot(c, d)
  const ux = lenX > 1e-9 ? a / lenX : 1
  const uy = lenX > 1e-9 ? b / lenX : 0
  const vx = lenY > 1e-9 ? c / lenY : 0
  const vy = lenY > 1e-9 ? d / lenY : 1
  const corners: [number, number][] = [
    [e, f],
    [e + width * ux, f + width * uy],
    [e + height * vx, f + height * vy],
    [e + width * ux + height * vx, f + width * uy + height * vy],
  ]
  const matrix = viewportTransform.length >= 6 ? viewportTransform : [1, 0, 0, 1, 0, 0]
  const [m0 = 1, m1 = 0, m2 = 0, m3 = 1, m4 = 0, m5 = 0] = matrix
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const [x, y] of corners) {
    const [tx, ty] = applyMatrix(
      [m0, m1, m2, m3, m4, m5],
      x,
      y,
    )
    if (!Number.isFinite(tx) || !Number.isFinite(ty)) return null
    minX = Math.min(minX, tx)
    minY = Math.min(minY, ty)
    maxX = Math.max(maxX, tx)
    maxY = Math.max(maxY, ty)
  }
  if (!(maxX > minX) || !(maxY > minY)) return null
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

function intersectRect(a: SourceRect, b: SourceRect): SourceRect | null {
  const left = Math.max(a.x, b.x)
  const top = Math.max(a.y, b.y)
  const right = Math.min(a.x + a.width, b.x + b.width)
  const bottom = Math.min(a.y + a.height, b.y + b.height)
  if (!(right > left) || !(bottom > top)) return null
  return { x: left, y: top, width: right - left, height: bottom - top }
}

function createPageDocument(
  opened: OpenedPdf,
  manifest: DocumentManifest,
  runtime: PdfRuntime,
  limits: AdapterContext['limits'],
): PageDocument {
  const failure = opened.failure
  const pageCount = manifest.pageCount
  let closed = false
  let closePromise: Promise<void> | null = null
  const geometryCache = new Map<number, PageGeometry>()
  type CachedPage = {
    promise: Promise<PdfPageLike>
    page: PdfPageLike | null
    settled: boolean
    evicted: boolean
  }
  const pageCache = new Map<number, CachedPage>()
  const cleanupCachedPage = (entry: CachedPage) => {
    if (entry.page) {
      safeCleanup(entry.page)
      entry.page = null
    }
  }
  const trimPageCache = () => {
    while (pageCache.size > MAX_PAGE_PROXY_CACHE) {
      // Pending proxies are bounded by active work; evict the oldest settled proxy.
      let victim: [number, CachedPage] | null = null
      for (const candidate of pageCache) {
        if (candidate[1].settled) {
          victim = candidate
          break
        }
      }
      if (!victim) break
      const [pageNumber, entry] = victim
      pageCache.delete(pageNumber)
      entry.evicted = true
      cleanupCachedPage(entry)
    }
  }
  const loadCachedPage = (pageNumber: number): Promise<PdfPageLike> => {
    const existing = pageCache.get(pageNumber)
    if (existing) {
      pageCache.delete(pageNumber)
      pageCache.set(pageNumber, existing)
      return existing.promise
    }
    const entry: CachedPage = {
      promise: Promise.resolve(null as unknown as PdfPageLike),
      page: null,
      settled: false,
      evicted: false,
    }
    const promise = opened.doc.getPage(pageNumber).then(
      (page) => {
        entry.settled = true
        entry.page = page
        if (closed || entry.evicted) {
          // Late arrival after close/eviction: never keep or hand out a resource we no longer own.
          entry.page = null
          entry.evicted = true
          safeCleanup(page)
        }
        trimPageCache()
        return page
      },
      (error: unknown) => {
        entry.settled = true
        if (pageCache.get(pageNumber) === entry) pageCache.delete(pageNumber)
        throw error
      },
    )
    entry.promise = promise
    promise.catch(() => { /* no-op */ })
    if (!closed && !entry.evicted) pageCache.set(pageNumber, entry)
    trimPageCache()
    return promise
  }
  const leases = new Set<PageRenderLease>()
  const activeOps = new Set<ActiveOperation>()
  let activeRenders = 0

  const assertUsable = (signal?: AbortSignal) => {
    if (closed || closePromise) throw readerError('canceled', 'closed')
    failure.throwIfFailed()
    if (signal?.aborted) throw readerError('canceled', 'aborted')
  }

  const beginOperation = (): ActiveOperationHandle => {
    let rejectAbort!: (reason: unknown) => void
    const abortPromise = new Promise<never>((_, reject) => {
      rejectAbort = reject
    })
    abortPromise.catch(() => { /* no-op */ })
    let resolveSettled!: () => void
    const settled = new Promise<void>((resolve) => {
      resolveSettled = resolve
    })
    let canceled = false
    const entry: ActiveOperation = {
      settled,
      cancel(error) {
        if (canceled) return
        canceled = true
        rejectAbort(error)
      },
    }
    activeOps.add(entry)
    return {
      abortPromise,
      end() {
        activeOps.delete(entry)
        resolveSettled()
      },
    }
  }

  const getPage = (
    pageNumber: number,
    signal: AbortSignal | undefined,
    abortPromise: Promise<never>,
  ): Promise<PdfPageLike> =>
    raceWith(loadCachedPage(pageNumber), {
      signal,
      failure: failure.signal,
      abort: abortPromise,
      mapError: mapPageError,
    })

  const pageGeometryOf = (ordinal: number, page: PdfPageLike): PageGeometry => {
    const geometry = intrinsicPageGeometry(ordinal, page.view, page.rotate, page.userUnit)
    if (
      !Number.isFinite(geometry.sourceWidth) ||
      !Number.isFinite(geometry.sourceHeight) ||
      geometry.sourceWidth <= 0 ||
      geometry.sourceHeight <= 0
    ) {
      throw readerError('corrupt', 'page-geometry')
    }
    geometryCache.set(ordinal, geometry)
    return geometry
  }

  const describePage = async (ordinal: number, signal?: AbortSignal): Promise<PageGeometry> => {
    assertUsable(signal)
    validateOrdinal(ordinal, pageCount)
    const cached = geometryCache.get(ordinal)
    if (cached) return cached
    const op = beginOperation()
    let page: PdfPageLike | null
    try {
      page = await getPage(ordinal + 1, signal, op.abortPromise)
      failure.throwIfFailed()
      if (signal?.aborted) throw readerError('canceled', 'aborted')
      return pageGeometryOf(ordinal, page)
    } finally {
      op.end()
    }
  }

  const preparePage = async (
    ordinal: number,
    request: PageRenderRequest,
    signal?: AbortSignal,
  ): Promise<PageRenderLease> => {
    assertUsable(signal)
    validateOrdinal(ordinal, pageCount)
    const viewport = validateRenderRequest(request, limits)
    const maxConcurrent = Math.max(1, Math.floor(limits.maxConcurrentRenderTasks))
    if (activeRenders >= maxConcurrent) throw readerError('busy', 'render-tasks')
    const op = beginOperation()
    activeRenders += 1
    let page: PdfPageLike | null
    let canvas: unknown = null
    let context: unknown
    let renderTask: PdfRenderTaskLike | null = null
    let returned = false
    try {
      page = await getPage(ordinal + 1, signal, op.abortPromise)
      failure.throwIfFailed()
      if (signal?.aborted) throw readerError('canceled', 'aborted')
      pageGeometryOf(ordinal, page)
      // Render at backing-store resolution (DPR/caps already applied to pixelWidth/pixelHeight).
      const renderScale = viewport.scale * (viewport.pixelWidth / Math.max(1, viewport.cssWidth))
      const renderViewport = page.getViewport({ scale: renderScale, rotation: viewport.rotation })
      const created: PdfCanvasHandle = runtime.createCanvas(viewport.pixelWidth, viewport.pixelHeight)
      canvas = created.canvas
      context = created.context
      const style = (canvas as { style?: { width?: string; height?: string } } | null)?.style
      if (style) {
        style.width = `${viewport.cssWidth}px`
        style.height = `${viewport.cssHeight}px`
      }
      if (request.visibleSource) {
        // Validated above; P1 renders the bounded requested viewport. Partial tile clipping is
        // intentionally not applied so the returned canvas always matches `viewport.transform`.
        validateSourceRect(request.visibleSource)
      }
      const task = page.render({
        canvas,
        canvasContext: context,
        viewport: renderViewport,
        intent: 'display',
        background: '#ffffff',
      })
      renderTask = task
      const onAbort = () => {
        try {
          task.cancel()
        } catch {
          /* already settled */
        }
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      try {
        await raceWith(task.promise, {
          signal,
          failure: failure.signal,
          abort: op.abortPromise,
          mapError: (error) => mapRenderError(error, failure.error),
        })
      } finally {
        signal?.removeEventListener('abort', onAbort)
      }
      failure.throwIfFailed()
      if (signal?.aborted) throw readerError('canceled', 'aborted')
      renderTask = null
      const surface: RenderSurface = {
        kind: 'canvas',
        width: viewport.cssWidth,
        height: viewport.cssHeight,
        canvas: canvas as HTMLCanvasElement,
      }
      let released = false
      let leaseRef: PageRenderLease | null = null
      const release = () => {
        if (released) return
        released = true
        releaseCanvas(canvas)
        if (leaseRef) leases.delete(leaseRef)
      }
      const cancel = () => {
        try {
          renderTask?.cancel()
        } catch {
          /* already settled */
        }
        release()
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
      throw isReaderError(error) ? error : mapRenderError(error, failure.error)
    } finally {
      if (!returned) {
        try {
          renderTask?.cancel()
        } catch {
          /* already settled */
        }
        releaseCanvas(canvas)
      }
      activeRenders = Math.max(0, activeRenders - 1)
      op.end()
    }
  }

  const prepareText = async (
    ordinal: number,
    visibleSource: SourceRect,
    signal?: AbortSignal,
  ): Promise<PageTextLayer | null> => {
    assertUsable(signal)
    validateOrdinal(ordinal, pageCount)
    const requestedVisible = validateSourceRect(visibleSource)
    const op = beginOperation()
    let page: PdfPageLike | null
    try {
      page = await getPage(ordinal + 1, signal, op.abortPromise)
      failure.throwIfFailed()
      if (signal?.aborted) throw readerError('canceled', 'aborted')
      const geometry = pageGeometryOf(ordinal, page)
      const sourceBounds: SourceRect = { x: 0, y: 0, width: geometry.sourceWidth, height: geometry.sourceHeight }
      const visible = intersectRect(requestedVisible, sourceBounds)
      if (!visible) return null
      const contentPromise = page.getTextContent({ includeMarkedContent: false, disableNormalization: false })
      contentPromise.catch(() => { /* no-op */ })
      const content = await raceWith(contentPromise, {
        signal,
        failure: failure.signal,
        abort: op.abortPromise,
        mapError: (error) => mapTextError(error, failure.error),
      })
      failure.throwIfFailed()
      if (signal?.aborted) throw readerError('canceled', 'aborted')
      if (!content || !Array.isArray(content.items) || content.items.length === 0) return null
      const pageViewport = page.getViewport({ scale: 1, rotation: geometry.intrinsicRotation })
      const items: PageTextItem[] = []
      const parts: string[] = []
      let chars = 0
      for (const raw of content.items) {
        if (items.length >= MAX_TEXT_ITEMS || chars >= MAX_TEXT_CHARS) break
        if (!raw || typeof raw !== 'object') continue
        const item = raw as { str?: unknown; transform?: unknown; width?: unknown; height?: unknown }
        if (typeof item.str !== 'string' || item.str.length === 0) continue
        const rect = textItemRect(item.transform, item.width, item.height, pageViewport.transform)
        if (!rect || !intersectRect(rect, visible)) continue
        const remaining = MAX_TEXT_CHARS - chars
        const text = item.str.length > remaining ? item.str.slice(0, remaining) : item.str
        if (text.length === 0) break
        items.push({ text, x: rect.x, y: rect.y, width: rect.width, height: rect.height })
        parts.push(text)
        chars += text.length
      }
      if (items.length === 0) return null
      let released = false
      return {
        page: ordinal,
        sourceBounds,
        items,
        text: parts.join(' '),
        release() {
          if (released) return
          released = true
          items.length = 0
        },
      }
    } finally {
      op.end()
    }
  }

  const outline = async (signal?: AbortSignal): Promise<readonly DocumentOutlineItem[]> => {
    assertUsable(signal)
    const doc = opened.doc
    if (typeof doc.getOutline !== 'function' || pageCount <= 0) return []
    const op = beginOperation()
    const isAbort = (error: unknown): boolean =>
      isReaderError(error) && error.code === 'canceled' && Boolean(signal?.aborted || closed || closePromise)
    const resolveDestination = async (dest: unknown): Promise<number | null> => {
      if (!dest) return null
      let destination = dest
      if (typeof dest === 'string') {
        const getDestination = doc.getDestination
        if (typeof getDestination !== 'function') return null
        try {
          destination = await raceWith(
            Promise.resolve().then(() => getDestination.call(doc, dest)),
            {
              signal,
              failure: failure.signal,
              abort: op.abortPromise,
              mapError: (error) => (isReaderError(error) ? error : readerError('unavailable', 'outline')),
            },
          )
        } catch (error) {
          if (isAbort(error)) throw error
          return null
        }
      }
      if (!Array.isArray(destination) || destination.length === 0) return null
      const ref = destination[0]
      let index: unknown
      if (typeof ref === 'number') {
        index = ref
      } else if (ref && typeof ref === 'object') {
        const getPageIndex = doc.getPageIndex
        if (typeof getPageIndex !== 'function') return null
        try {
          index = await raceWith(
            Promise.resolve().then(() => getPageIndex.call(doc, ref)),
            {
              signal,
              failure: failure.signal,
              abort: op.abortPromise,
              mapError: (error) => (isReaderError(error) ? error : readerError('unavailable', 'outline')),
            },
          )
        } catch (error) {
          if (isAbort(error)) throw error
          return null
        }
      } else {
        return null
      }
      if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= pageCount) return null
      return index
    }
    try {
      let raw: unknown
      try {
        const getOutline = doc.getOutline
        if (typeof getOutline !== 'function') return []
        raw = await raceWith(
          Promise.resolve().then(() => getOutline.call(doc)),
          {
            signal,
            failure: failure.signal,
            abort: op.abortPromise,
            mapError: (error) => (isReaderError(error) ? error : readerError('unavailable', 'outline')),
          },
        )
      } catch (error) {
        if (isAbort(error)) throw error
        return []
      }
      if (!Array.isArray(raw) || raw.length === 0) return []
      const items: DocumentOutlineItem[] = []
      const walk = async (entries: readonly unknown[], depth: number): Promise<void> => {
        if (depth > MAX_PDF_OUTLINE_DEPTH || items.length >= MAX_PDF_OUTLINE_ITEMS) return
        for (const entry of entries) {
          assertUsable(signal)
          if (items.length >= MAX_PDF_OUTLINE_ITEMS) return
          if (!entry || typeof entry !== 'object') continue
          const node = entry as { title?: unknown; dest?: unknown; items?: unknown }
          const label = outlineLabel(node.title)
          if (label) {
            const page = await resolveDestination(node.dest)
            if (page !== null && items.length < MAX_PDF_OUTLINE_ITEMS) {
              items.push({ label, page, depth })
              if (items.length >= MAX_PDF_OUTLINE_ITEMS) return
            }
          }
          if (Array.isArray(node.items) && node.items.length > 0) await walk(node.items, depth + 1)
        }
      }
      try {
        await walk(raw, 0)
        assertUsable(signal)
        return items
      } catch (error) {
        if (isAbort(error) || signal?.aborted || closed || closePromise) {
          throw isReaderError(error) ? error : readerError('canceled', 'aborted')
        }
        return []
      }
    } finally {
      op.end()
    }
  }

  const close = (): Promise<void> => {
    if (closePromise) return closePromise
    closed = true
    closePromise = (async () => {
      const ops = [...activeOps]
      for (const op of ops) op.cancel(readerError('canceled', 'closed'))
      await Promise.allSettled(ops.map((op) => op.settled))
      for (const lease of [...leases]) {
        try {
          lease.cancel()
        } catch {
          /* ignore */
        }
      }
      leases.clear()
      geometryCache.clear()
      for (const [, entry] of pageCache) {
        entry.evicted = true
        if (entry.settled) cleanupCachedPage(entry)
      }
      pageCache.clear()
      await opened.close()
    })()
    return closePromise
  }

  const document: PageDocument = {
    manifest,
    pageCount: () => pageCount,
    describePage,
    preparePage,
    prepareText,
    outline,
    close,
  }
  return document
}

// ---------------------------------------------------------------------------
// FormatAdapter
// ---------------------------------------------------------------------------

export function createPdfAdapter(runtime: PdfRuntime): FormatAdapter<LocalBytes> {
  return {
    format: 'pdf',
    async detect(input: LocalBytes, context: AdapterContext): Promise<boolean> {
      if (context.signal?.aborted) throw readerError('canceled', 'aborted')
      if (!isLocalBytes(input)) return false
      let size: number
      try {
        size = validateInputSize(input)
      } catch {
        return false
      }
      if (size === 0) return false
      try {
        const header = await readHeader(input, context.signal, false)
        return hasPdfHeader(header)
      } catch (error) {
        if (isReaderError(error) && error.code === 'canceled') throw error
        if (context.signal?.aborted) throw readerError('canceled', 'aborted')
        return false
      }
    },
    async inspect(input: LocalBytes, context: AdapterContext): Promise<DocumentManifest> {
      const limits = context.limits ?? resolveReaderLimits()
      const opened = await openPdf(input, context, runtime)
      try {
        const manifest = buildManifest(opened.info, opened.doc.numPages, limits)
        return manifest
      } finally {
        await opened.close()
      }
    },
    async open(input: LocalBytes, manifest: DocumentManifest, context: AdapterContext): Promise<PageDocument> {
      const limits = context.limits ?? resolveReaderLimits()
      if (!manifest || manifest.format !== 'pdf' || manifest.version !== 1) {
        throw readerError('conflict', 'manifest')
      }
      const opened = await openPdf(input, { ...context, limits }, runtime)
      try {
        if (opened.doc.numPages !== manifest.pageCount) {
          throw readerError('conflict', 'page-count')
        }
        return createPageDocument(opened, manifest, runtime, limits)
      } catch (error) {
        await opened.close()
        throw isReaderError(error) ? error : mapOpenError(error, null)
      }
    },
  }
}

