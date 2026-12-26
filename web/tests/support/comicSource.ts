/**
 * Synthetic PageDocument for comic reader surface tests (U1). No PDF/CBZ/ZIP/folio module is
 * imported: geometry uses @libellus/reader-engine/geometry, and each lease is a tiny blob surface
 * with deterministic pixel dimensions. Tracks decoded leases/bytes and release/cancel calls so
 * tests can assert eviction and teardown.
 */
import { intrinsicPageGeometry } from '@libellus/reader-engine/geometry'
import type {
  DocumentHints,
  DocumentManifest,
  DocumentPage,
  PageDocument,
  PageGeometry,
  PageRenderLease,
  PageRenderRequest,
  ReadingDirection,
  Rotation,
} from '@libellus/reader-engine/types'

export interface FakePageSpec {
  width: number
  height: number
  rotation?: Rotation
  label?: string
}

export interface FakePrepareCall {
  ordinal: number
  generation: number | undefined
  pixelWidth: number
  pixelHeight: number
  cssWidth: number
  cssHeight: number
  scale: number
  rotation: number
  visibleSource: PageRenderRequest['visibleSource']
}

export interface FakeSourceStats {
  describeCalls: number[]
  prepareCalls: FakePrepareCall[]
  decodedLeases: number
  releasedLeases: number
  canceledLeases: number
  activeLeases: number
  peakActiveLeases: number
  decodedBytes: number
  heldBytes: number
  closed: boolean
  closeCalls: number
  aborted: number
  inFlight: number
  peakInFlight: number
}

export interface FakeSourceOptions {
  pages: FakePageSpec[]
  hints?: DocumentHints
  direction?: ReadingDirection | null
  metadataTitle?: string
  omitManifestPages?: boolean
  prepareDelayMs?: number
  describeDelayMs?: number
  failPages?: Record<number, { code: string; message?: string; detail?: string }>
  ignoreAbort?: boolean
}

export interface FakeComicSource {
  document: PageDocument
  stats: FakeSourceStats
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function createFakeComicSource(options: FakeSourceOptions): FakeComicSource {
  const pages = options.pages
  const pageCount = pages.length
  const stats: FakeSourceStats = {
    describeCalls: [],
    prepareCalls: [],
    decodedLeases: 0,
    releasedLeases: 0,
    canceledLeases: 0,
    activeLeases: 0,
    peakActiveLeases: 0,
    decodedBytes: 0,
    heldBytes: 0,
    closed: false,
    closeCalls: 0,
    aborted: 0,
    inFlight: 0,
    peakInFlight: 0,
  }
  const manifestPages: DocumentPage[] | undefined = options.omitManifestPages
    ? undefined
    : pages.map((page, ordinal) => ({
        ordinal,
        label: page.label,
        width: page.width,
        height: page.height,
        intrinsicRotation: page.rotation ?? 0,
      }))
  const manifest: DocumentManifest = {
    version: 1,
    format: 'pdf',
    orderVersion: 1,
    pageCount,
    ...(manifestPages ? { pages: manifestPages } : {}),
    hints: { ...(options.hints ?? {}) },
    metadata: { title: options.metadataTitle ?? 'Synthetic Comic' },
  }

  const document: PageDocument = {
    manifest,
    pageCount: () => pageCount,
    async describePage(ordinal, signal): Promise<PageGeometry> {
      stats.describeCalls.push(ordinal)
      if (options.describeDelayMs) await sleep(options.describeDelayMs)
      if (signal?.aborted) {
        stats.aborted += 1
        const error = new Error('aborted')
        error.name = 'AbortError'
        throw error
      }
      const page = pages[ordinal]
      if (!page) throw Object.assign(new Error('missing page'), { name: 'ReaderError', code: 'bad_range' })
      return intrinsicPageGeometry(ordinal, [0, 0, page.width, page.height], page.rotation ?? 0, 1)
    },
    async preparePage(ordinal, request, signal): Promise<PageRenderLease> {
      stats.inFlight += 1
      stats.peakInFlight = Math.max(stats.peakInFlight, stats.inFlight)
      try {
        stats.prepareCalls.push({
          ordinal,
          generation: request.generation,
          pixelWidth: request.viewport.pixelWidth,
          pixelHeight: request.viewport.pixelHeight,
          cssWidth: request.viewport.cssWidth,
          cssHeight: request.viewport.cssHeight,
          scale: request.viewport.scale,
          rotation: request.viewport.rotation,
          visibleSource: request.visibleSource,
        })
        if (signal) {
          if (signal.aborted) {
            stats.aborted += 1
            if (!options.ignoreAbort) {
              const error = new Error('aborted')
              error.name = 'AbortError'
              throw error
            }
          } else {
            signal.addEventListener(
              'abort',
              () => {
                stats.aborted += 1
              },
              { once: true },
            )
          }
        }
        if (options.prepareDelayMs) await sleep(options.prepareDelayMs)
        if (signal?.aborted && !options.ignoreAbort) {
          const error = new Error('aborted')
          error.name = 'AbortError'
          throw error
        }
        const failure = options.failPages?.[ordinal]
        if (failure) {
          const error = new Error(failure.message ?? 'raw parser failure that must not surface')
          error.name = failure.code ? 'ReaderError' : 'Error'
          Object.assign(error, { code: failure.code, detail: failure.detail ?? 'internal parser detail' })
          throw error
        }
        const pixelWidth = Math.max(1, request.viewport.pixelWidth)
        const pixelHeight = Math.max(1, request.viewport.pixelHeight)
        const bytes = pixelWidth * pixelHeight * 4
        stats.decodedLeases += 1
        stats.activeLeases += 1
        stats.peakActiveLeases = Math.max(stats.peakActiveLeases, stats.activeLeases)
        stats.decodedBytes += bytes
        stats.heldBytes += bytes
        let released = false
        let canceled = false
        const lease: PageRenderLease = {
          page: ordinal,
          width: request.viewport.cssWidth,
          height: request.viewport.cssHeight,
          pixelWidth,
          pixelHeight,
          transform: request.viewport.transform,
          surface: {
            kind: 'blob',
            width: pixelWidth,
            height: pixelHeight,
            blob: new Blob([new Uint8Array([ordinal % 256, 1, 2, 3])], { type: 'image/png' }),
          },
          generation: request.generation ?? 0,
          cancel() {
            if (canceled) return
            canceled = true
            stats.canceledLeases += 1
          },
          release() {
            if (released) return
            released = true
            stats.activeLeases -= 1
            stats.releasedLeases += 1
            stats.heldBytes -= bytes
          },
        }
        return lease
      } finally {
        stats.inFlight -= 1
      }
    },
    async close(): Promise<void> {
      stats.closed = true
      stats.closeCalls += 1
    },
  }
  return { document, stats }
}
