import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import * as root from '@libellus/reader-engine'
import { computeViewport, intrinsicPageGeometry } from '@libellus/reader-engine/geometry'
import { resolveReaderLimits } from '@libellus/reader-engine/limits'
import type {
  AdapterContext,
  LocalBytes,
  LocalImageSet,
  PageRenderRequest,
  RangeStats,
  ReaderError,
  ReaderErrorCode,
  SourceRect,
} from '@libellus/reader-engine/types'
import {
  MAX_PDF_OUTLINE_DEPTH,
  MAX_PDF_OUTLINE_ITEMS,
  MAX_PDF_OUTLINE_LABEL_CHARS,
  createPdfAdapter,
} from '../src/formats/pdf/adapter'
import { readerError } from '../src/formats/pdf/errors'
import { createPdfRangeTransport, type PdfRangeBase } from '../src/formats/pdf/range'
import { createBrowserPdfRuntime, PDF_OPEN_TIMEOUT_MS } from '../src/formats/pdf/runtime'
import type {
  PdfDocumentLike,
  PdfJsModule,
  PdfLoadingTaskLike,
  PdfPageLike,
  PdfRuntime,
  PdfWorkerPort,
} from '../src/formats/pdf/runtime'

function need<T>(value: T | null | undefined, label = 'value'): NonNullable<T> {
  if (value == null) throw new Error(`${label} is missing`)
  return value as NonNullable<T>
}

const FIXTURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/pdf')

function fixture(name: string): Uint8Array {
  return new Uint8Array(fs.readFileSync(path.join(FIXTURES, name)))
}

function memoryLocalBytes(
  bytes: Uint8Array,
  options: { failOn?: (start: number, end: number) => unknown; shortOn?: (start: number, end: number) => boolean; calls?: [number, number][] } = {},
): LocalBytes {
  return {
    size: bytes.length,
    async slice(start, end, signal) {
      options.calls?.push([start, end])
      if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' })
      if (options.failOn) {
        const error = options.failOn(start, end)
        if (error) throw error
      }
      if (start < 0 || end > bytes.length || end < start) throw readerError('bad_range', 'slice')
      if (options.shortOn?.(start, end)) return bytes.slice(start, Math.max(start, end - 1))
      return bytes.slice(start, end)
    },
  }
}

function context(overrides: Partial<AdapterContext> & { limits?: AdapterContext['limits'] } = {}): AdapterContext {
  return {
    limits: overrides.limits ?? resolveReaderLimits(),
    ...overrides,
  }
}

async function expectReaderError(promise: Promise<unknown>, code: ReaderErrorCode): Promise<ReaderError> {
  try {
    await promise
  } catch (error) {
    expect((error as ReaderError).name).toBe('ReaderError')
    expect((error as ReaderError).code).toBe(code)
    return error as ReaderError
  }
  throw new Error(`expected ReaderError(${code}) but promise resolved`)
}

type NodeRuntimeOptions = {
  onGetDocumentParams?: (params: Record<string, unknown>) => void
  openTimeoutMs?: number
  createWorkerPort?: () => PdfWorkerPort
  legacyGetDocument?: (params: Record<string, unknown>) => PdfLoadingTaskLike
}

type NodeRuntime = {
  runtime: PdfRuntime
  portStats: { created: number; terminated: number }
}

async function createNodeRuntime(options: NodeRuntimeOptions = {}): Promise<NodeRuntime> {
  const require = createRequire(import.meta.url)
  const legacyPath = require.resolve('pdfjs-dist/legacy/build/pdf.mjs')
  const legacy = (await import(/* @vite-ignore */ pathToFileURL(legacyPath).href)) as unknown as PdfJsModule
  const pdfPackagePath = require.resolve('pdfjs-dist/package.json')
  const canvasPath = createRequire(pdfPackagePath).resolve('@napi-rs/canvas')
  const canvasModule = (await import(/* @vite-ignore */ pathToFileURL(canvasPath).href)) as {
    createCanvas(width: number, height: number): {
      width: number
      height: number
      getContext(type: string): unknown
    }
  }
  const portStats = { created: 0, terminated: 0 }
  const pdfjs: PdfJsModule = {
    PDFDataRangeTransport: legacy.PDFDataRangeTransport,
    PDFWorker: legacy.PDFWorker,
    getDocument(params) {
      options.onGetDocumentParams?.(params)
      if (options.legacyGetDocument) return options.legacyGetDocument(params)
      const { worker: _worker, ...rest } = params
      void _worker
      // Node's legacy build runs the pinned PDF.js worker in-process; the browser runtime always
      // passes a real module Worker port.
      return legacy.getDocument(rest)
    },
  }
  const runtime: PdfRuntime = {
    openTimeoutMs: options.openTimeoutMs,
    async loadPdfJs() {
      return pdfjs
    },
    createWorkerPort() {
      portStats.created += 1
      if (options.createWorkerPort) return options.createWorkerPort()
      let terminated = false
      return {
        raw: undefined,
        onFailure: () => () => undefined,
        terminate: () => {
          if (terminated) return
          terminated = true
          portStats.terminated += 1
        },
      }
    },
    createPdfWorker() {
      // Deliberately no worker binding for the Node legacy build.
      return { worker: undefined, destroy() { return undefined } }
    },
    createCanvas(width, height) {
      const canvas = canvasModule.createCanvas(width, height)
      const ctx = canvas.getContext('2d')
      return { canvas, context: ctx }
    },
  }
  return { runtime, portStats }
}

function rgbaAt(canvas: unknown, x: number, y: number): number[] {
  const ctx = (canvas as { getContext(type: string): { getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray } } }).getContext('2d')
  return Array.from(ctx.getImageData(x, y, 1, 1).data)
}

class FakeRangeBase implements PdfRangeBase {
  chunks: { begin: number; chunk: Uint8Array | null }[] = []
  aborted = false
  constructor(
    public length: number,
    public initialData: Uint8Array | null,
    public progressiveDone?: boolean,
  ) {}
  onDataRange(begin: number, chunk: Uint8Array | null): void {
    this.chunks.push({ begin, chunk })
  }
  abort(): void {
    this.aborted = true
  }
}

async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
  await Promise.resolve()
}

// ---------------------------------------------------------------------------
// Fixture manifest (base PDF: page 0 600x900, page 1 600x900 /Rotate 90, page 2 1200x900)
// ---------------------------------------------------------------------------

describe('PDF adapter contract and detection', () => {
  it('keeps PDF.js out of the package root and exposes ./pdf lazily', async () => {
    expect('pdfAdapter' in root).toBe(false)
    expect('createPdfAdapter' in root).toBe(false)
    const lazy = await import('@libellus/reader-engine/pdf')
    expect(lazy.pdfAdapter.format).toBe('pdf')
    expect(typeof lazy.pdfAdapter.detect).toBe('function')
    expect(typeof lazy.pdfAdapter.inspect).toBe('function')
    expect(typeof lazy.pdfAdapter.open).toBe('function')
  })

  it('detects structurally from bounded LocalBytes headers only', async () => {
    const { runtime } = await createNodeRuntime()
    const adapter = createPdfAdapter(runtime)
    const ctx = context()
    const linearized = fixture('linearized.pdf')
    expect(await adapter.detect(memoryLocalBytes(linearized), ctx)).toBe(true)
    expect(await adapter.detect(memoryLocalBytes(fixture('nonlinearized.pdf')), ctx)).toBe(true)
    // has a PDF header but is malformed: detection is structural, inspect classifies it as corrupt
    expect(await adapter.detect(memoryLocalBytes(fixture('corrupt.pdf')), ctx)).toBe(true)
    expect(await adapter.detect(memoryLocalBytes(fixture('not-pdf.pdf')), ctx)).toBe(false)
    expect(await adapter.detect(memoryLocalBytes(new Uint8Array(0)), ctx)).toBe(false)
    const imageSet: LocalImageSet = { kind: 'image-set', images: [] }
    expect(await adapter.detect(imageSet as unknown as LocalBytes, ctx)).toBe(false)
    const calls: [number, number][] = []
    await adapter.detect(memoryLocalBytes(linearized, { calls }), ctx)
    expect(calls).toHaveLength(1)
    expect(need(calls[0])[1]).toBeLessThanOrEqual(1024)
    const controller = new AbortController()
    controller.abort()
    await expectReaderError(adapter.detect(memoryLocalBytes(linearized), context({ signal: controller.signal })), 'canceled')
  })
})

describe('bounded range transport', () => {
  it('validates offsets, enforces single-request and cumulative caps with typed errors', async () => {
    const input = memoryLocalBytes(new Uint8Array(10_000).fill(7))
    const limits = resolveReaderLimits({
      pdfRangeMaxRequestBytes: 100,
      pdfRangeMaxInFlight: 2,
      pdfRangeTotalBytesCap: 150,
    })

    const invalidBase: FakeRangeBase[] = []
    const errors: ReaderError[] = []
    const transport = createPdfRangeTransport(FakeRangeBase, input, {
      limits,
      onError: (error) => errors.push(error),
    })
    invalidBase.push(transport.transport as unknown as FakeRangeBase)
    transport.transport.requestDataRange(-1, 10)
    expect(errors[0]?.code).toBe('bad_range')
    expect(need(invalidBase[0]).aborted).toBe(true)
    expect(transport.isAborted()).toBe(true)
    expect(transport.stats().errors).toBe(1)

    const validate = async (begin: number, end: number, code: ReaderErrorCode, detail?: string) => {
      const seen: ReaderError[] = []
      const handle = createPdfRangeTransport(FakeRangeBase, input, {
        limits,
        onError: (error) => seen.push(error),
      })
      handle.transport.requestDataRange(begin, end)
      expect(seen[0]?.code).toBe(code)
      if (detail) expect(seen[0]?.detail).toBe(detail)
      expect(handle.isAborted()).toBe(true)
      expect((handle.transport as unknown as FakeRangeBase).aborted).toBe(true)
    }
    await validate(10, 5, 'bad_range')
    await validate(1.5, 10, 'bad_range')
    await validate(10_000, 10_001, 'bad_range')
    await validate(0, 101, 'too_large', 'range-request-cap')

    // cumulative cap: first 100 bytes fit, second 100 bytes exceed the 150-byte total
    const seen: ReaderError[] = []
    const cumulative = createPdfRangeTransport(FakeRangeBase, input, {
      limits,
      onError: (error) => seen.push(error),
    })
    cumulative.transport.requestDataRange(0, 100)
    cumulative.transport.requestDataRange(100, 200)
    expect(seen[0]?.code).toBe('too_large')
    expect(seen[0]?.detail).toBe('range-total-cap')
    expect(cumulative.stats().aborted).toBe(true)
    expect(cumulative.stats().bytesRequested).toBe(100)
  })

  it('queues to the in-flight cap, returns exact slices, aborts the queue and suppresses late data', async () => {
    const bytes = new Uint8Array(10_000).map((_, index) => index % 251)
    let active = 0
    let peak = 0
    const pending: (() => void)[] = []
    const controlled: LocalBytes = {
      size: bytes.length,
      slice(start, end, signal) {
        active += 1
        peak = Math.max(peak, active)
        return new Promise<Uint8Array>((resolve, reject) => {
          let settled = false
          const done = () => {
            if (settled) return
            settled = true
            active -= 1
            resolve(bytes.slice(start, end))
          }
          pending.push(done)
          signal?.addEventListener(
            'abort',
            () => {
              if (settled) return
              settled = true
              active -= 1
              reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
            },
            { once: true },
          )
        })
      },
    }
    const limits = resolveReaderLimits({
      pdfRangeMaxRequestBytes: 1000,
      pdfRangeMaxInFlight: 4,
      pdfRangeTotalBytesCap: 100_000,
    })
    const snapshots: RangeStats[] = []
    const handle = createPdfRangeTransport(FakeRangeBase, controlled, {
      limits,
      onStats: (stats) => snapshots.push(stats),
    })
    for (let i = 0; i < 6; i += 1) handle.transport.requestDataRange(i * 1000, i * 1000 + 1000)
    await flush()
    expect(pending.length).toBe(4)
    expect(peak).toBe(4)
    pending.splice(0).forEach((resolve) => resolve())
    await flush()
    await flush()
    expect(pending.length).toBe(2)
    pending.splice(0).forEach((resolve) => resolve())
    await flush()
    await flush()
    const base = handle.transport as unknown as FakeRangeBase
    expect(base.chunks).toHaveLength(6)
    base.chunks.forEach((entry, index) => {
      expect(entry.begin).toBe(index * 1000)
      expect(entry.chunk?.byteLength).toBe(1000)
      expect(entry.chunk?.[0]).toBe((index * 1000) % 251)
    })
    const stats = handle.stats()
    expect(stats.requests).toBe(6)
    expect(stats.bytesReturned).toBe(6000)
    expect(stats.inFlightPeak).toBe(4)
    expect(stats.maxRequestBytes).toBe(1000)
    expect(stats.aborted).toBe(false)
    expect(snapshots.length).toBeGreaterThan(0)

    // abort clears the queue and late reads do not call onDataRange
    const latePending: (() => void)[] = []
    let lateActive = 0
    const lateInput: LocalBytes = {
      size: bytes.length,
      slice(start, end) {
        lateActive += 1
        return new Promise<Uint8Array>((resolve) => {
          latePending.push(() => {
            lateActive -= 1
            resolve(bytes.slice(start, end))
          })
        })
      },
    }
    const abortHandle = createPdfRangeTransport(FakeRangeBase, lateInput, { limits })
    abortHandle.transport.requestDataRange(0, 100)
    abortHandle.transport.requestDataRange(100, 200)
    abortHandle.transport.requestDataRange(200, 300)
    await flush()
    expect(latePending).toHaveLength(3)
    abortHandle.cancel()
    expect(abortHandle.stats().aborted).toBe(true)
    expect(abortHandle.stats().bytesReturned).toBe(0)
    latePending.splice(0).forEach((resolve) => resolve())
    await flush()
    expect((abortHandle.transport as unknown as FakeRangeBase).chunks).toHaveLength(0)
    expect(lateActive).toBe(0)
  })

  it('maps read errors, short reads and signal aborts to typed errors', async () => {
    const limits = resolveReaderLimits({ pdfRangeMaxRequestBytes: 500, pdfRangeMaxInFlight: 2 })
    const readError = readerError('canceled', 'source-canceled')
    const errors: ReaderError[] = []
    const handle = createPdfRangeTransport(FakeRangeBase, memoryLocalBytes(new Uint8Array(1000), { failOn: () => readError }), {
      limits,
      onError: (error) => errors.push(error),
    })
    handle.transport.requestDataRange(0, 100)
    await flush()
    expect(errors[0]?.code).toBe('canceled')
    expect(handle.stats().errors).toBe(1)
    expect(handle.stats().aborted).toBe(true)

    const shortErrors: ReaderError[] = []
    const short = createPdfRangeTransport(FakeRangeBase, memoryLocalBytes(new Uint8Array(1000), { shortOn: () => true }), {
      limits,
      onError: (error) => shortErrors.push(error),
    })
    short.transport.requestDataRange(0, 100)
    await flush()
    expect(shortErrors[0]?.code).toBe('bad_range')
    expect(shortErrors[0]?.detail).toBe('range-length')

    const controller = new AbortController()
    const abortErrors: ReaderError[] = []
    const abort = createPdfRangeTransport(FakeRangeBase, memoryLocalBytes(new Uint8Array(1000)), {
      limits,
      signal: controller.signal,
      onError: (error) => abortErrors.push(error),
    })
    controller.abort()
    expect(abort.isAborted()).toBe(true)
    expect(abortErrors[0]?.code).toBe('canceled')
  })
})

// ---------------------------------------------------------------------------
// Real pinned PDF.js parsing/rendering via the Node legacy build + napi canvas
// ---------------------------------------------------------------------------

describe('open/inspect with real PDF.js parsing', () => {
  it('opens linearized and nonlinearized PDFs through bounded LocalBytes range reads', async () => {
    for (const name of ['linearized.pdf', 'nonlinearized.pdf']) {
      const { runtime, portStats } = await createNodeRuntime()
      const adapter = createPdfAdapter(runtime)
      const stats: RangeStats[] = []
      const bytes = fixture(name)
      const manifest = await adapter.inspect(
        memoryLocalBytes(bytes),
        context({ onRange: (snapshot) => stats.push(snapshot) }),
      )
      expect(manifest).toEqual({
        version: 1,
        format: 'pdf',
        orderVersion: 1,
        pageCount: 3,
        hints: { direction: null },
        metadata: {},
      })
      expect(portStats).toEqual({ created: 1, terminated: 1 })
      expect(stats.length).toBeGreaterThan(0)
      const last = [...stats].reverse().find((snapshot) => !snapshot.aborted)
      expect(last).toBeDefined()
      expect(need(last).requests).toBeGreaterThanOrEqual(1)
      expect(need(last).bytesReturned).toBeGreaterThan(0)
      expect(need(last).bytesReturned).toBeLessThanOrEqual(need(last).bytesRequested)
      expect(need(last).maxRequestBytes).toBeLessThanOrEqual(65_536)
      expect(need(last).errors).toBe(0)
      expect(need(stats[stats.length - 1]).errors).toBe(0)

      const doc = await adapter.open(memoryLocalBytes(bytes), manifest, context())
      expect(portStats).toEqual({ created: 2, terminated: 1 })
      expect(doc.pageCount()).toBe(3)
      expect(doc.manifest).toBe(manifest)
      const page0 = await doc.describePage(0)
      expect(page0).toEqual({
        ordinal: 0,
        viewBox: [0, 0, 600, 900],
        userUnit: 1,
        intrinsicRotation: 0,
        sourceWidth: 600,
        sourceHeight: 900,
        aspect: 600 / 900,
      })
      const page1 = await doc.describePage(1)
      expect(page1.intrinsicRotation).toBe(90)
      expect(page1.sourceWidth).toBe(900)
      expect(page1.sourceHeight).toBe(600)
      const page2 = await doc.describePage(2)
      expect(page2.sourceWidth).toBe(1200)
      expect(page2.sourceHeight).toBe(900)
      await expectReaderError(doc.describePage(3), 'unavailable')
      await expectReaderError(doc.describePage(-1), 'unavailable')
      await doc.close()
      expect(portStats).toEqual({ created: 2, terminated: 2 })
      await doc.close()
      expect(portStats).toEqual({ created: 2, terminated: 2 })
      await expectReaderError(doc.describePage(0), 'canceled')
    }
  })

  it('passes app-supplied asset locations and never hardcodes paths', async () => {
    let captured: Record<string, unknown> | null = null
    const { runtime } = await createNodeRuntime({ onGetDocumentParams: (params) => (captured = params) })
    const adapter = createPdfAdapter(runtime)
    const bytes = fixture('linearized.pdf')
    const manifest = await adapter.inspect(
      memoryLocalBytes(bytes),
      context({
        assets: {
          pdf: {
            cMapUrl: '/comic-assets/pdfjs/cmaps/',
            standardFontDataUrl: '/comic-assets/pdfjs/standard_fonts/',
            iccUrl: '/comic-assets/pdfjs/iccs/',
            wasmUrl: '/comic-assets/pdfjs/wasm/',
          },
        },
      }),
    )
    expect(manifest.pageCount).toBe(3)
    expect(captured).not.toBeNull()
    const params = need(captured) as Record<string, unknown>
    expect(params.disableStream).toBe(true)
    expect(params.disableAutoFetch).toBe(true)
    expect(params.rangeChunkSize).toBe(resolveReaderLimits().pdfRangeChunkBytes)
    expect(params.cMapPacked).toBe(true)
    expect(params.enableXfa).toBe(false)
    expect(params.cMapUrl).toBe('/comic-assets/pdfjs/cmaps/')
    expect(params.standardFontDataUrl).toBe('/comic-assets/pdfjs/standard_fonts/')
    expect(params.useSystemFonts).toBe(false)
    expect(params.iccUrl).toBe('/comic-assets/pdfjs/iccs/')
    expect(params.wasmUrl).toBe('/comic-assets/pdfjs/wasm/')
    expect(typeof (params.range as { requestDataRange?: unknown }).requestDataRange).toBe('function')

    captured = null
    await adapter.inspect(memoryLocalBytes(bytes), context())
    const bare = need(captured) as Record<string, unknown>
    expect('cMapUrl' in bare).toBe(false)
    expect('standardFontDataUrl' in bare).toBe(false)
    expect('iccUrl' in bare).toBe(false)
    expect('wasmUrl' in bare).toBe(false)
    expect(JSON.stringify(bare)).not.toContain('/pdfjs')

    captured = null
    await adapter.inspect(
      memoryLocalBytes(bytes),
      context({ limits: resolveReaderLimits({ pdfRangeChunkBytes: 2048, pdfRangeMaxRequestBytes: 1024 }) }),
    )
    expect((need(captured) as Record<string, unknown>).rangeChunkSize).toBe(1024)
  })

  it('refuses parsed encryption, password prompts, corrupt, empty and non-PDF inputs with typed errors', async () => {
    const { runtime, portStats } = await createNodeRuntime()
    const adapter = createPdfAdapter(runtime)

    const emptyUser = await expectReaderError(adapter.inspect(memoryLocalBytes(fixture('encrypted-empty-user.pdf')), context()), 'protected')
    expect(emptyUser.detail).toBe('encrypted:Standard')
    expect(portStats).toEqual({ created: 1, terminated: 1 })

    const prompted = await expectReaderError(adapter.inspect(memoryLocalBytes(fixture('encrypted-user-pass.pdf')), context()), 'protected')
    expect(prompted.detail).toBe('password-required:reason=1')
    expect(portStats).toEqual({ created: 2, terminated: 2 })

    const corrupt = await expectReaderError(adapter.inspect(memoryLocalBytes(fixture('corrupt.pdf')), context()), 'corrupt')
    expect(corrupt.detail).toBe('parse')
    expect(portStats).toEqual({ created: 3, terminated: 3 })

    const notPdf = await expectReaderError(adapter.inspect(memoryLocalBytes(fixture('not-pdf.pdf')), context()), 'corrupt')
    expect(notPdf.detail).toBe('not-pdf')
    expect(portStats).toEqual({ created: 3, terminated: 3 })

    const empty = await expectReaderError(adapter.inspect(memoryLocalBytes(new Uint8Array(0)), context()), 'corrupt')
    expect(empty.detail).toBe('empty')
    expect(portStats.created).toBe(3)

    await expectReaderError(
      adapter.inspect(memoryLocalBytes(fixture('linearized.pdf')), context({ limits: resolveReaderLimits({ maxFileBytes: 100 }) })),
      'too_large',
    )
    expect(portStats.created).toBe(3)
    expect(portStats.terminated).toBe(3)

    const manifest = await adapter.inspect(memoryLocalBytes(fixture('linearized.pdf')), context())
    const bytes = fixture('linearized.pdf')
    await expectReaderError(adapter.open(memoryLocalBytes(bytes), { ...manifest, format: 'cbz' }, context()), 'conflict')
    await expectReaderError(adapter.open(memoryLocalBytes(bytes), { ...manifest, pageCount: 4 }, context()), 'conflict')
    expect(portStats.created).toBe(portStats.terminated)
  })
})

describe('rendering, geometry and leases', () => {
  it('renders fit, zoom, rotation, wide page and DPR/canvas caps to leased canvases', async () => {
    const { runtime, portStats } = await createNodeRuntime()
    const adapter = createPdfAdapter(runtime)
    const bytes = fixture('nonlinearized.pdf')
    const manifest = await adapter.inspect(memoryLocalBytes(bytes), context())
    const doc = await adapter.open(memoryLocalBytes(bytes), manifest, context())

    const render = async (ordinal: number, request: Parameters<typeof computeViewport>[1], extra: Partial<PageRenderRequest> = {}) => {
      const geometry = await doc.describePage(ordinal)
      const viewport = computeViewport(geometry, request)
      const lease = await doc.preparePage(ordinal, { viewport, ...extra })
      return { geometry, viewport, lease }
    }

    const fit = await render(0, { viewportWidth: 360, viewportHeight: 640, fit: 'page', rotation: 0, dpr: 1 }, { generation: 4 })
    expect(fit.viewport.cssWidth).toBe(360)
    expect(fit.viewport.cssHeight).toBe(540)
    expect(fit.viewport.pixelWidth).toBe(360)
    expect(fit.viewport.pixelHeight).toBe(540)
    expect(fit.lease.page).toBe(0)
    expect(fit.lease.width).toBe(360)
    expect(fit.lease.height).toBe(540)
    expect(fit.lease.pixelWidth).toBe(360)
    expect(fit.lease.pixelHeight).toBe(540)
    expect(fit.lease.transform).toEqual(fit.viewport.transform)
    expect(fit.lease.generation).toBe(4)
    expect(fit.lease.surface.kind).toBe('canvas')
    expect(fit.lease.surface.width).toBe(360)
    expect(fit.lease.surface.height).toBe(540)
    expect(fit.lease.surface.canvas).toBeDefined()
    const canvas = fit.lease.surface.canvas as unknown as { width: number; height: number }
    expect(canvas.width).toBe(360)
    expect(canvas.height).toBe(540)
    const bg = rgbaAt(canvas, 2, 2)
    expect(bg[3]).toBe(255)
    expect(bg[0]).toBeGreaterThan(230)
    expect(bg[1]).toBeGreaterThan(230)
    expect(bg[2]).toBeGreaterThan(180)
    const red = rgbaAt(canvas, 30, 450)
    expect(red[0]).toBeGreaterThan(180)
    expect(red[1]).toBeLessThan(100)
    fit.lease.release()
    expect(canvas.width).toBe(0)
    expect(canvas.height).toBe(0)
    fit.lease.release()
    fit.lease.cancel()
    expect(canvas.width).toBe(0)

    const zoom = await render(0, { viewportWidth: 360, viewportHeight: 640, fit: 'page', zoom: 1.75, rotation: 0, dpr: 1 })
    expect(zoom.lease.width).toBe(630)
    expect(zoom.lease.height).toBe(945)
    expect(zoom.lease.pixelWidth).toBe(630)
    expect(zoom.lease.pixelHeight).toBe(945)
    const zoomCanvas = zoom.lease.surface.canvas as unknown as { width: number; height: number }
    expect(zoomCanvas.width).toBe(630)
    expect(zoomCanvas.height).toBe(945)
    zoom.lease.release()

    const rotated = await render(1, { viewportWidth: 360, viewportHeight: 640, fit: 'page', rotation: 0, dpr: 1 })
    expect(rotated.geometry.intrinsicRotation).toBe(90)
    expect(rotated.viewport.rotation).toBe(90)
    expect(rotated.viewport.cssWidth).toBe(360)
    expect(rotated.viewport.cssHeight).toBe(240)
    expect(rotated.lease.width).toBe(360)
    expect(rotated.lease.height).toBe(240)
    expect(rotated.lease.pixelWidth).toBe(360)
    expect(rotated.lease.pixelHeight).toBe(240)
    expect(rotated.lease.transform).toEqual(rotated.viewport.transform)
    rotated.lease.release()

    const unrotated = await render(1, { viewportWidth: 360, viewportHeight: 640, fit: 'page', rotation: 270, dpr: 1 })
    expect(unrotated.viewport.rotation).toBe(0)
    expect(unrotated.lease.width).toBe(360)
    expect(unrotated.lease.height).toBe(540)
    expect(unrotated.lease.pixelWidth).toBe(360)
    expect(unrotated.lease.pixelHeight).toBe(540)
    unrotated.lease.release()

    const wide = await render(2, { viewportWidth: 360, viewportHeight: 640, fit: 'page', rotation: 0, dpr: 1 })
    expect(wide.geometry.sourceWidth).toBe(1200)
    expect(wide.lease.width).toBe(360)
    expect(wide.lease.height).toBe(270)
    expect(wide.lease.pixelWidth).toBe(360)
    expect(wide.lease.pixelHeight).toBe(270)
    wide.lease.release()

    const capped = await render(0, { viewportWidth: 360, viewportHeight: 640, fit: 'page', rotation: 0, dpr: 2, maxCanvasSide: 400 })
    expect(capped.lease.pixelHeight).toBe(400)
    expect(capped.lease.pixelWidth).toBe(capped.viewport.pixelWidth)
    expect(capped.lease.pixelWidth).toBeLessThan(720)
    const cappedCanvas = capped.lease.surface.canvas as unknown as { width: number; height: number }
    expect(cappedCanvas.width).toBe(capped.viewport.pixelWidth)
    expect(cappedCanvas.height).toBe(400)
    capped.lease.release()

    // Request cap enforcement (adapter refuses viewports over C1 limits/caps)
    const geometry = await doc.describePage(0)
    const baseViewport = computeViewport(geometry, { viewportWidth: 360, viewportHeight: 640, fit: 'page', rotation: 0, dpr: 1 })
    await expectReaderError(doc.preparePage(0, { viewport: { ...baseViewport, pixelWidth: 5000 } }), 'render_failed')
    await expectReaderError(doc.preparePage(0, { viewport: baseViewport, maxSurfaceBytes: 100 }), 'render_failed')
    await expectReaderError(doc.preparePage(0, { viewport: { ...baseViewport, dpr: 5 } }), 'render_failed')
    await expectReaderError(doc.preparePage(0, { viewport: { ...baseViewport, scale: 0 } }), 'render_failed')
    const preAborted = new AbortController()
    preAborted.abort()
    await expectReaderError(doc.preparePage(0, { viewport: baseViewport }, preAborted.signal), 'canceled')

    await doc.close()
    expect(portStats.created).toBe(portStats.terminated)
  })

  it('extracts bounded plain-text runs in upright source coordinates', async () => {
    const { runtime } = await createNodeRuntime()
    const adapter = createPdfAdapter(runtime)
    const bytes = fixture('nonlinearized.pdf')
    const manifest = await adapter.inspect(memoryLocalBytes(bytes), context())
    const doc = await adapter.open(memoryLocalBytes(bytes), manifest, context())
    const prepareText = need(doc.prepareText)
    const full: SourceRect = { x: 0, y: 0, width: 600, height: 900 }
    const layer = await prepareText.call(doc, 0, full)
    expect(layer).not.toBeNull()
    expect(need(layer).page).toBe(0)
    expect(need(layer).sourceBounds).toEqual(full)
    expect(need(layer).text).toContain('Fixture page 1')
    expect(need(layer).items).toHaveLength(1)
    const item = need(need(layer).items[0])
    expect(item.text).toContain('Fixture page 1')
    expect(item.x).toBeGreaterThan(50)
    expect(item.x).toBeLessThan(70)
    expect(item.y).toBeGreaterThan(110)
    expect(item.y).toBeLessThan(140)
    expect(item.width).toBeGreaterThan(0)
    expect(item.height).toBeGreaterThan(0)
    expect(item.x + item.width).toBeLessThanOrEqual(600)
    expect(item.y + item.height).toBeLessThanOrEqual(900)
    expect(need(layer).text.length).toBeLessThanOrEqual(16_000)
    need(layer).release()
    expect(need(layer).items).toHaveLength(0)
    need(layer).release()

    const away = await prepareText.call(doc, 0, { x: 0, y: 0, width: 10, height: 10 })
    expect(away).toBeNull()

    const rotated = await prepareText.call(doc, 1, { x: 0, y: 0, width: 900, height: 600 })
    expect(rotated).not.toBeNull()
    const rotatedItem = need(need(rotated).items[0])
    expect(rotatedItem.x).toBeGreaterThanOrEqual(0)
    expect(rotatedItem.y).toBeGreaterThanOrEqual(0)
    expect(rotatedItem.x + rotatedItem.width).toBeLessThanOrEqual(901)
    expect(rotatedItem.y + rotatedItem.height).toBeLessThanOrEqual(601)
    need(rotated).release()

    await expectReaderError(prepareText.call(doc, 0, { x: 0, y: 0, width: 0, height: 10 }), 'bad_range')
    await expectReaderError(prepareText.call(doc, 5, full), 'unavailable')
    await doc.close()
    await expectReaderError(prepareText.call(doc, 0, full), 'canceled')
  })
})

// ---------------------------------------------------------------------------
// Worker lifecycle, failure race, timeout and in-flight cancellation
// ---------------------------------------------------------------------------

class FakeWorker {
  static instances: FakeWorker[] = []
  readonly listeners = new Map<string, Set<(event: unknown) => void>>()
  terminated = 0
  constructor(
    public url: URL | string,
    public options?: unknown,
  ) {
    FakeWorker.instances.push(this)
  }
  addEventListener(type: string, listener: (event: unknown) => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set())
    need(this.listeners.get(type)).add(listener)
  }
  removeEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.get(type)?.delete(listener)
  }
  postMessage(): void { return undefined }
  terminate(): void {
    this.terminated += 1
  }
  emit(type: string): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener({ type })
  }
}

describe('worker failure handling and open timeout', () => {
  it('constructs the package module worker and surfaces error/messageerror once, terminating on failure', async () => {
    const originalWorker = (globalThis as { Worker?: unknown }).Worker
    FakeWorker.instances = []
    ;(globalThis as { Worker?: unknown }).Worker = FakeWorker
    try {
      const runtime = createBrowserPdfRuntime()
      expect(runtime.openTimeoutMs).toBe(PDF_OPEN_TIMEOUT_MS)
      const port = runtime.createWorkerPort()
      expect(FakeWorker.instances).toHaveLength(1)
      const instance = need(FakeWorker.instances[0])
      expect(String(instance.url)).toContain('comic-pdf-worker')
      expect(instance.options).toEqual({ type: 'module', name: 'pdfjs-worker' })
      const failures: ReaderError[] = []
      port.onFailure((error) => failures.push(error))
      instance.emit('messageerror')
      expect(failures).toHaveLength(1)
      expect(need(failures[0]).code).toBe('unavailable')
      expect(need(failures[0]).detail).toBe('worker-messageerror')
      port.terminate()
      expect(instance.terminated).toBe(1)
      expect(instance.listeners.get('error')?.size ?? 0).toBe(0)
      expect(instance.listeners.get('messageerror')?.size ?? 0).toBe(0)
      port.terminate()
      expect(instance.terminated).toBe(1)
      instance.emit('error')
      expect(failures).toHaveLength(1)

      const second = runtime.createWorkerPort()
      const secondFailures: ReaderError[] = []
      second.onFailure((error) => secondFailures.push(error))
      need(FakeWorker.instances[1]).emit('error')
      expect(secondFailures[0]?.detail).toBe('worker-error')
      second.terminate()
      expect(need(FakeWorker.instances[1]).terminated).toBe(1)
    } finally {
      if (originalWorker === undefined) delete (globalThis as { Worker?: unknown }).Worker
      else (globalThis as { Worker?: unknown }).Worker = originalWorker
    }
  })

  function fakePdfJsModule(handlers: {
    getDocument: (params: Record<string, unknown>) => PdfLoadingTaskLike
  }): PdfJsModule {
    return {
      PDFDataRangeTransport: FakeRangeBase,
      PDFWorker: class {
        destroy(): void { return undefined }
      },
      getDocument: handlers.getDocument,
    }
  }

  async function makeAdapter(overrides: {
    timeoutMs?: number
    getDocument?: (params: Record<string, unknown>) => PdfLoadingTaskLike
    portFailure?: boolean
    portThrows?: boolean
    createWorkerPort?: () => PdfWorkerPort
  }) {
    const calls = {
      getDocument: 0,
      taskDestroy: 0,
      workerDestroy: 0,
      portTerminate: 0,
    }
    let emitFailure: ((error: ReaderError) => void) | null = null
    const pdfjs = fakePdfJsModule({
      getDocument: (params) => {
        calls.getDocument += 1
        if (overrides.getDocument) return overrides.getDocument(params)
        const promise = new Promise<PdfDocumentLike>(() => undefined)
        return { promise, destroy: async () => undefined }
      },
    })
    const runtime: PdfRuntime = {
      openTimeoutMs: overrides.timeoutMs ?? 50,
      async loadPdfJs() {
        return pdfjs
      },
      createWorkerPort() {
        if (overrides.portThrows) throw readerError('unavailable', 'worker-unavailable')
        if (overrides.createWorkerPort) return overrides.createWorkerPort()
        return {
          raw: { fake: true },
          onFailure(listener) {
            emitFailure = listener
            return () => {
              if (emitFailure === listener) emitFailure = null
            }
          },
          terminate() {
            calls.portTerminate += 1
          },
        }
      },
      createPdfWorker() {
        return {
          worker: { fake: true },
          destroy() {
            calls.workerDestroy += 1
          },
        }
      },
      createCanvas: () => {
        throw new Error('not used')
      },
    }
    const adapter = createPdfAdapter(runtime)
    return { adapter, calls, emit: (error: ReaderError) => emitFailure?.(error) }
  }

  it('times out a blocked worker with timed_out, terminates it and destroys the task without hanging', async () => {
    let taskDestroyed = false
    const { adapter, calls } = await makeAdapter({
      timeoutMs: 30,
      getDocument: () => {
        let onPassword: PdfLoadingTaskLike['onPassword']
        const promise = new Promise<PdfDocumentLike>(() => undefined)
        return {
          promise,
          get onPassword() {
            return onPassword
          },
          set onPassword(value) {
            onPassword = value
          },
          destroy: () => {
            taskDestroyed = true
            // A dead worker never answers Terminate.
            return new Promise<void>(() => undefined)
          },
        }
      },
    })
    const started = Date.now()
    const error = await expectReaderError(
      adapter.inspect(memoryLocalBytes(fixture('linearized.pdf')), context()),
      'timed_out',
    )
    expect(error.detail).toBe('open-timeout')
    expect(Date.now() - started).toBeLessThan(2000)
    expect(calls.getDocument).toBe(1)
    expect(taskDestroyed).toBe(true)
    expect(calls.portTerminate).toBe(1)
    expect(calls.workerDestroy).toBe(1)
  })

  it('surfaces worker error/messageerror during open as unavailable and terminates the port', async () => {
    const { adapter, calls, emit } = await makeAdapter({
      timeoutMs: 500,
      getDocument: () => {
        queueMicrotask(() => emit(readerError('unavailable', 'worker-messageerror')))
        return {
          promise: new Promise<PdfDocumentLike>(() => undefined),
          destroy: async () => undefined,
        }
      },
    })
    const error = await expectReaderError(
      adapter.inspect(memoryLocalBytes(fixture('linearized.pdf')), context()),
      'unavailable',
    )
    expect(error.detail).toBe('worker-messageerror')
    expect(calls.getDocument).toBe(1)
    expect(calls.portTerminate).toBe(1)
    expect(calls.workerDestroy).toBe(1)

    // Worker construction failure (no fallback) refuses before getDocument
    const noWorker = await makeAdapter({ portThrows: true })
    const refused = await expectReaderError(
      noWorker.adapter.inspect(memoryLocalBytes(fixture('linearized.pdf')), context()),
      'unavailable',
    )
    expect(refused.detail).toBe('worker-unavailable')
    expect(noWorker.calls.getDocument).toBe(0)
    expect(noWorker.calls.portTerminate).toBe(0)
  })

  it('integrates range cap failures into typed open refusals and terminates the worker', async () => {
    let taskDestroyed = false
    let requestCalls = 0
    const { adapter, calls } = await makeAdapter({
      timeoutMs: 500,
      getDocument: (params) => {
        const range = params.range as { requestDataRange(begin: number, end: number): void }
        requestCalls += 1
        range.requestDataRange(0, 100)
        range.requestDataRange(100, 200)
        return {
          promise: new Promise<PdfDocumentLike>(() => undefined),
          destroy: async () => {
            taskDestroyed = true
          },
        }
      },
    })
    const error = await expectReaderError(
      adapter.inspect(
        memoryLocalBytes(fixture('linearized.pdf')),
        context({ limits: resolveReaderLimits({ pdfRangeMaxRequestBytes: 200, pdfRangeTotalBytesCap: 150 }) }),
      ),
      'too_large',
    )
    expect(error.detail).toBe('range-total-cap')
    expect(requestCalls).toBe(1)
    expect(taskDestroyed).toBe(true)
    expect(calls.portTerminate).toBe(1)
    expect(calls.workerDestroy).toBe(1)
  })

  it('cancels an open on context.signal abort and terminates the worker', async () => {
    const { adapter, calls } = await makeAdapter({ timeoutMs: 5000 })
    const controller = new AbortController()
    const pending = adapter.inspect(memoryLocalBytes(fixture('linearized.pdf')), context({ signal: controller.signal }))
    await flush()
    controller.abort()
    await expectReaderError(pending, 'canceled')
    expect(calls.getDocument).toBe(1)
    expect(calls.portTerminate).toBe(1)
    expect(calls.workerDestroy).toBe(1)
  })

  it('refuses password prompts without submitting a password', async () => {
    let submitted: unknown = null
    const hidden = readerError('protected', 'password-required:reason=1')
    const { adapter } = await makeAdapter({
      timeoutMs: 500,
      getDocument: () => {
        let onPassword: PdfLoadingTaskLike['onPassword']
        const task: PdfLoadingTaskLike = {
          promise: new Promise<PdfDocumentLike>((_, reject) => {
            setTimeout(() => {
              onPassword?.((password) => {
                submitted = password
                reject(hidden)
              }, 1)
            }, 0)
          }),
          destroy: async () => undefined,
        }
        Object.defineProperty(task, 'onPassword', {
          get: () => onPassword,
          set: (value) => {
            onPassword = value
          },
        })
        return task
      },
    })
    const error = await expectReaderError(
      adapter.inspect(memoryLocalBytes(fixture('nonlinearized.pdf')), context()),
      'protected',
    )
    expect(error.detail).toBe('password-required:reason=1')
    expect(submitted).toBeInstanceOf(Error)
    expect(typeof submitted).not.toBe('string')
  })
})

describe('in-flight cancellation, close and lease disposal', () => {
  type ControlledRender = {
    canvas: { width: number; height: number }
    task: { promise: Promise<void>; cancel: () => void }
    cancelled: boolean
    pageCleanups: number
  }

  async function makeControlledHarness() {
    const state = {
      portCreated: 0,
      portTerminated: 0,
      bindingDestroyed: 0,
      taskDestroyed: 0,
      renderCount: 0,
      renders: [] as ControlledRender[],
      pageCleanups: 0,
      pendingText: null as null | { resolve: (value: { items: unknown[] }) => void },
    }
    const page: PdfPageLike = {
      view: [0, 0, 600, 900],
      rotate: 0,
      userUnit: 1,
      getViewport({ scale }) {
        return { width: 600 * scale, height: 900 * scale, transform: [scale, 0, 0, -scale, 0, 900 * scale] }
      },
      render(params) {
        state.renderCount += 1
        let rejectTask!: (error: unknown) => void
        const render: ControlledRender = {
          canvas: params.canvas as { width: number; height: number },
          cancelled: false,
          pageCleanups: 0,
          task: {
            promise: new Promise<void>((_, reject) => {
              rejectTask = reject
            }),
            cancel() {
              render.cancelled = true
              rejectTask(Object.assign(new Error('cancelled'), { name: 'RenderingCancelledException' }))
            },
          },
        }
        state.renders.push(render)
        return render.task
      },
      async getTextContent() {
        return new Promise((resolve) => {
          state.pendingText = { resolve }
        })
      },
      cleanup() {
        state.pageCleanups += 1
      },
    }
    const doc: PdfDocumentLike = {
      numPages: 3,
      async getPage() {
        return page
      },
      async getMetadata() {
        return { info: {} }
      },
    }
    const pdfjs: PdfJsModule = {
      PDFDataRangeTransport: FakeRangeBase,
      PDFWorker: class {
        destroy(): void { return undefined }
      },
      getDocument() {
        return {
          promise: Promise.resolve(doc),
          destroy: async () => {
            state.taskDestroyed += 1
          },
        }
      },
    }
    const runtime: PdfRuntime = {
      openTimeoutMs: 500,
      async loadPdfJs() {
        return pdfjs
      },
      createWorkerPort() {
        state.portCreated += 1
        let terminated = false
        return {
          raw: {},
          onFailure: () => () => undefined,
          terminate: () => {
            if (terminated) return
            terminated = true
            state.portTerminated += 1
          },
        }
      },
      createPdfWorker() {
        return {
          worker: {},
          destroy: () => {
            state.bindingDestroyed += 1
          },
        }
      },
      createCanvas(width, height) {
        const canvas = { width, height }
        // Match the render task canvas object identity after render creation.
        return { canvas, context: {} }
      },
    }
    const adapter = createPdfAdapter(runtime)
    return { adapter, runtime, state, page, doc, pdfjs }
  }

  it('cancels in-flight renders on abort and close, releases canvases and destroys the worker', async () => {
    const { adapter, state } = await makeControlledHarness()
    const bytes = fixture('linearized.pdf')
    const manifest = await adapter.inspect(memoryLocalBytes(bytes), context())
    expect(manifest.pageCount).toBe(3)
    const doc = await adapter.open(memoryLocalBytes(bytes), manifest, context())
    const geometry = intrinsicPageGeometry(0, [0, 0, 600, 900], 0, 1)
    const viewport = computeViewport(geometry, { viewportWidth: 360, viewportHeight: 640, fit: 'page', rotation: 0, dpr: 1 })
    const request: PageRenderRequest = { viewport }

    // In-flight abort via signal
    const controller = new AbortController()
    const aborted = doc.preparePage(0, request, controller.signal)
    await flush()
    await flush()
    expect(state.renders).toHaveLength(1)
    controller.abort()
    await expectReaderError(aborted, 'canceled')
    expect(need(state.renders[0]).cancelled).toBe(true)
    const canvas0 = need(state.renders[0]).canvas
    expect(canvas0.width).toBe(0)
    expect(canvas0.height).toBe(0)
    // The page proxy stays warm in the small LRU (no per-lease cleanup) and is cleaned up on close.
    expect(state.pageCleanups).toBe(0)

    // Two concurrent renders are allowed; the third is refused busy
    const first = doc.preparePage(0, request, undefined)
    const second = doc.preparePage(0, request, undefined)
    await flush()
    await flush()
    await expectReaderError(doc.preparePage(0, request), 'busy')
    expect(state.renders).toHaveLength(3)

    // Close cancels both in-flight renders, releases canvases and terminates the worker
    const closing = doc.close()
    await expectReaderError(first, 'canceled')
    await expectReaderError(second, 'canceled')
    await closing
    expect(need(state.renders[1]).cancelled).toBe(true)
    expect(need(state.renders[2]).cancelled).toBe(true)
    expect(need(state.renders[1]).canvas.width).toBe(0)
    expect(need(state.renders[2]).canvas.width).toBe(0)
    expect(state.portTerminated).toBe(2)
    expect(state.bindingDestroyed).toBeGreaterThanOrEqual(1)
    expect(state.taskDestroyed).toBe(2)
    expect(state.pageCleanups).toBeGreaterThanOrEqual(1)
    await doc.close()
    expect(state.portTerminated).toBe(2)
    expect(state.taskDestroyed).toBe(2)
    await expectReaderError(doc.describePage(0), 'canceled')
  })

  it('releases lease canvases and cancels pending text work on close', async () => {
    const { adapter, state } = await makeControlledHarness()
    const bytes = fixture('linearized.pdf')
    const manifest = await adapter.inspect(memoryLocalBytes(bytes), context())
    const doc = await adapter.open(memoryLocalBytes(bytes), manifest, context())
    const geometry = await doc.describePage(0)
    const viewport = computeViewport(geometry, { viewportWidth: 360, viewportHeight: 640, fit: 'page', rotation: 0, dpr: 1 })

    const textPromise = need(doc.prepareText)(0, { x: 0, y: 0, width: 600, height: 900 })
    await flush()
    await flush()
    expect(state.pendingText).not.toBeNull()

    const renderPromise = doc.preparePage(0, { viewport, generation: 9 })
    await flush()
    await flush()
    expect(state.renders).toHaveLength(1)
    expect(need(state.renders[0]).task.promise).toBeInstanceOf(Promise)

    // Simulate a completed render by creating a second doc whose render resolves immediately
    await doc.close()
    await expectReaderError(textPromise, 'canceled')
    await expectReaderError(renderPromise, 'canceled')
    expect(state.portTerminated).toBe(2)

    // Resolving late text data after close is harmless
    state.pendingText?.resolve({ items: [{ str: 'late', transform: [12, 0, 0, 12, 10, 10], width: 20, height: 12 }] })
    await flush()
  })

  it('returns a lease whose cancel()/release() are idempotent and zero the canvas', async () => {
    const state = {
      portTerminated: 0,
      canvases: [] as { width: number; height: number }[],
    }
    const page: PdfPageLike = {
      view: [0, 0, 600, 900],
      rotate: 0,
      userUnit: 1,
      getViewport({ scale }) {
        return { width: 600 * scale, height: 900 * scale, transform: [scale, 0, 0, -scale, 0, 900 * scale] }
      },
      render() {
        return { promise: Promise.resolve(), cancel() { return undefined } }
      },
      async getTextContent() {
        return { items: [] }
      },
      cleanup() { return undefined },
    }
    const fakeDoc: PdfDocumentLike = {
      numPages: 1,
      async getPage() {
        return page
      },
      async getMetadata() {
        return { info: {} }
      },
    }
    const runtime: PdfRuntime = {
      openTimeoutMs: 500,
      async loadPdfJs() {
        return {
          PDFDataRangeTransport: FakeRangeBase,
          PDFWorker: class {
            destroy(): void { return undefined }
          },
          getDocument() {
            return { promise: Promise.resolve(fakeDoc), destroy: async () => undefined }
          },
        }
      },
      createWorkerPort() {
        let terminated = false
        return {
          raw: {},
          onFailure: () => () => undefined,
          terminate: () => {
            if (terminated) return
            terminated = true
            state.portTerminated += 1
          },
        }
      },
      createPdfWorker: () => ({ worker: {}, destroy() { return undefined } }),
      createCanvas(width, height) {
        const canvas = { width, height }
        state.canvases.push(canvas)
        return { canvas, context: {} }
      },
    }
    const adapter = createPdfAdapter(runtime)
    const bytes = fixture('linearized.pdf')
    const manifest = await adapter.inspect(memoryLocalBytes(bytes), context())
    // Fake doc has one page but inspect saw one page too; use its manifest
    const doc = await adapter.open(memoryLocalBytes(bytes), { ...manifest, pageCount: 1 }, context())
    const geometry = await doc.describePage(0)
    const viewport = computeViewport(geometry, { viewportWidth: 360, viewportHeight: 640, fit: 'page', rotation: 0, dpr: 1 })
    const lease = await doc.preparePage(0, { viewport, generation: 2 })
    expect(lease.generation).toBe(2)
    expect(state.canvases).toHaveLength(1)
    expect(need(state.canvases[0]).width).toBe(360)
    expect(need(state.canvases[0]).height).toBe(540)
    lease.cancel()
    expect(need(state.canvases[0]).width).toBe(0)
    expect(need(state.canvases[0]).height).toBe(0)
    lease.cancel()
    lease.release()
    expect(need(state.canvases[0]).width).toBe(0)
    await doc.close()
    expect(state.portTerminated).toBe(2)
  })

  it('keeps a bounded LRU of page proxies: reuse within the limit, cleanup only on eviction and close', async () => {
    const getPageCalls: number[] = []
    const cleanupCount = { value: 0 }
    const makePage = (_pageNumber: number): PdfPageLike => ({
      view: [0, 0, 600, 900],
      rotate: 0,
      userUnit: 1,
      getViewport({ scale }) {
        return { width: 600 * scale, height: 900 * scale, transform: [scale, 0, 0, -scale, 0, 900 * scale] }
      },
      render() {
        return { promise: Promise.resolve(), cancel() { return undefined } }
      },
      cleanup() {
        cleanupCount.value += 1
      },
    })
    const fakeDoc: PdfDocumentLike = {
      numPages: 8,
      async getPage(pageNumber) {
        getPageCalls.push(pageNumber)
        return makePage(pageNumber)
      },
      async getMetadata() {
        return { info: {} }
      },
    }
    const runtime: PdfRuntime = {
      openTimeoutMs: 500,
      async loadPdfJs() {
        return {
          PDFDataRangeTransport: FakeRangeBase,
          PDFWorker: class {
            destroy(): void { return undefined }
          },
          getDocument() {
            return { promise: Promise.resolve(fakeDoc), destroy: async () => undefined }
          },
        }
      },
      createWorkerPort() {
        let terminated = false
        return {
          raw: {},
          onFailure: () => () => undefined,
          terminate: () => {
            if (terminated) return
            terminated = true
          },
        }
      },
      createPdfWorker: () => ({ worker: {}, destroy() { return undefined } }),
      createCanvas(width, height) {
        return { canvas: { width, height }, context: {} }
      },
    }
    const adapter = createPdfAdapter(runtime)
    const bytes = fixture('linearized.pdf')
    const manifest = await adapter.inspect(memoryLocalBytes(bytes), context())
    const doc = await adapter.open(memoryLocalBytes(bytes), { ...manifest, pageCount: 8 }, context())
    for (let ordinal = 0; ordinal < 8; ordinal += 1) await doc.describePage(ordinal)
    expect(getPageCalls).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    // The two oldest proxies over the six-entry LRU were cleaned up.
    expect(cleanupCount.value).toBe(2)
    // A recent page reuses the warm proxy: no new getPage and no extra cleanup.
    await doc.describePage(7)
    await doc.describePage(2)
    expect(getPageCalls).toHaveLength(8)
    expect(cleanupCount.value).toBe(2)
    await doc.close()
    expect(cleanupCount.value).toBe(8)
  })
})


describe('bounded PDF outline resolver', () => {
  const stubPage = (): PdfPageLike => ({
    view: [0, 0, 600, 900],
    rotate: 0,
    userUnit: 1,
    getViewport({ scale }) {
      return { width: 600 * scale, height: 900 * scale, transform: [scale, 0, 0, -scale, 0, 900 * scale] }
    },
    render() {
      return { promise: Promise.resolve(), cancel() { return undefined } }
    },
    getTextContent: async () => ({ items: [] }),
    cleanup() { return undefined },
  })

  const openWith = async (doc: PdfDocumentLike) => {
    const runtime: PdfRuntime = {
      openTimeoutMs: 500,
      async loadPdfJs() {
        const pdfjs: PdfJsModule = {
          PDFDataRangeTransport: FakeRangeBase,
          PDFWorker: class {
            destroy(): void { return undefined }
          },
          getDocument() {
            return { promise: Promise.resolve(doc), destroy: async () => undefined }
          },
        }
        return pdfjs
      },
      createWorkerPort() {
        return { raw: {}, onFailure: () => () => undefined, terminate: () => undefined }
      },
      createPdfWorker: () => ({ worker: {}, destroy() { return undefined } }),
      createCanvas(width, height) {
        return { canvas: { width, height }, context: {} }
      },
    }
    const adapter = createPdfAdapter(runtime)
    const bytes = fixture('linearized.pdf')
    const manifest = await adapter.inspect(memoryLocalBytes(bytes), context())
    const opened = await adapter.open(memoryLocalBytes(bytes), { ...manifest, pageCount: doc.numPages }, context())
    return opened
  }

  it('flattens nested entries, resolves string and array destinations, and skips unresolved or blank entries', async () => {
    const ref1 = { num: 1 }
    const ref2 = { num: 2 }
    const refBad = { num: 99 }
    const doc: PdfDocumentLike = {
      numPages: 4,
      async getPage() {
        return stubPage()
      },
      async getMetadata() {
        return { info: {} }
      },
      async getOutline() {
        return [
          {
            title: '  Chapter\n  One  ',
            dest: 'ch1',
            items: [
              { title: 'Section A', dest: [ref2, { name: 'Fit' }] },
              { title: 'Unresolved string', dest: 'missing' },
              { title: 'Unresolved ref', dest: [refBad] },
              { title: '   ', dest: [0] },
              { title: 'Out of range', dest: [99] },
              {
                title: 'Orphan',
                items: [{ title: 'Child of orphan', dest: [0] }],
              },
            ],
          },
          { title: 'Chapter Two', dest: [2] },
          { title: 'Named numeric', dest: 'numeric' },
          { title: 'Missing string method', dest: 123 },
          null,
        ]
      },
      async getDestination(id) {
        if (id === 'ch1') return [ref1, { name: 'XYZ' }]
        if (id === 'numeric') return [3]
        return null
      },
      async getPageIndex(ref) {
        if (ref === ref1) return 1
        if (ref === ref2) return 2
        if (ref === refBad) throw new Error('bad page ref')
        return -1
      },
    }
    const opened = await openWith(doc)
    const outline = await need(opened.outline)()
    expect(outline).toEqual([
      { label: 'Chapter One', page: 1, depth: 0 },
      { label: 'Section A', page: 2, depth: 1 },
      { label: 'Child of orphan', page: 0, depth: 2 },
      { label: 'Chapter Two', page: 2, depth: 0 },
      { label: 'Named numeric', page: 3, depth: 0 },
    ])
    await opened.close()
  })

  it('bounds items, depth and label text; missing or failing outline helpers resolve to []', async () => {
    const deep = (depth: number): unknown => ({
      title: `depth ${depth}`,
      dest: [0],
      items: depth >= 12 ? [] : [deep(depth + 1)],
    })
    const doc: PdfDocumentLike = {
      numPages: 2,
      async getPage() {
        return stubPage()
      },
      async getMetadata() {
        return { info: {} }
      },
      async getOutline() {
        return [{ title: `  ${'x'.repeat(500)}\nnext  `, dest: [0], items: [deep(1)] }]
      },
    }
    const opened = await openWith(doc)
    const bounded = await need(opened.outline)()
    expect(bounded.length).toBeGreaterThan(1)
    for (const item of bounded) {
      expect(item.depth).toBeLessThanOrEqual(MAX_PDF_OUTLINE_DEPTH)
      expect(item.label.length).toBeLessThanOrEqual(MAX_PDF_OUTLINE_LABEL_CHARS)
      expect(item.label).not.toMatch(/[\n\r]/)
    }
    expect(need(bounded[0]).label.endsWith('…')).toBe(true)
    await opened.close()

    const manyDoc: PdfDocumentLike = {
      numPages: 2,
      async getPage() {
        return stubPage()
      },
      async getMetadata() {
        return { info: {} }
      },
      async getOutline() {
        return Array.from({ length: MAX_PDF_OUTLINE_ITEMS + 50 }, (_, i) => ({ title: `Entry ${i}`, dest: [0] }))
      },
    }
    const manyOpened = await openWith(manyDoc)
    expect(await need(manyOpened.outline)()).toHaveLength(MAX_PDF_OUTLINE_ITEMS)
    await manyOpened.close()

    const noOutlineDoc: PdfDocumentLike = {
      numPages: 1,
      async getPage() {
        return stubPage()
      },
      async getMetadata() {
        return { info: {} }
      },
    }
    const noOutline = await openWith(noOutlineDoc)
    expect(await need(noOutline.outline)()).toEqual([])
    await noOutline.close()

    const failingDoc: PdfDocumentLike = {
      numPages: 1,
      async getPage() {
        return stubPage()
      },
      async getMetadata() {
        return { info: {} }
      },
      async getOutline() {
        throw new Error('outline failed')
      },
    }
    const failing = await openWith(failingDoc)
    expect(await need(failing.outline)()).toEqual([])
    await failing.close()

    const partialDoc: PdfDocumentLike = {
      numPages: 1,
      async getPage() {
        return stubPage()
      },
      async getMetadata() {
        return { info: {} }
      },
      async getOutline() {
        return [
          { title: 'Named without helper', dest: 'name' },
          { title: 'Numeric array only', dest: [0] },
        ]
      },
    }
    const partial = await openWith(partialDoc)
    expect(await need(partial.outline)()).toEqual([{ label: 'Numeric array only', page: 0, depth: 0 }])
    await partial.close()
  })

  it('honours abort and close while resolving the outline', async () => {
    let resolveOutline: ((value: unknown) => void) | null = null
    const doc: PdfDocumentLike = {
      numPages: 1,
      async getPage() {
        return stubPage()
      },
      async getMetadata() {
        return { info: {} }
      },
      getOutline() {
        return new Promise((resolve) => {
          resolveOutline = resolve
        })
      },
    }
    const opened = await openWith(doc)
    const controller = new AbortController()
    const pending = need(opened.outline)(controller.signal)
    await flush()
    controller.abort()
    await expectReaderError(pending, 'canceled')
    resolveOutline?.([{ title: 'Late', dest: [0] }])
    await flush()
    await opened.close()

    const closedDoc: PdfDocumentLike = {
      numPages: 1,
      async getPage() {
        return stubPage()
      },
      async getMetadata() {
        return { info: {} }
      },
      async getOutline() {
        return [{ title: 'Never read after close', dest: [0] }]
      },
    }
    const closedOpened = await openWith(closedDoc)
    await closedOpened.close()
    await expectReaderError(need(closedOpened.outline)(), 'canceled')
  })
})
