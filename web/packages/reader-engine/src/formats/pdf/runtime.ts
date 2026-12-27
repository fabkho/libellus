/**
 * PDF.js runtime boundary.
 *
 * Production always uses the package-owned module worker (`comic-pdf-worker.ts` importing the pinned
 * `pdfjs-dist/build/pdf.worker.mjs`). There is no main-thread/fake-worker fallback: when `Worker`
 * cannot be created the open refuses with `unavailable`.
 *
 * The runtime interface is also the test seam for Node: package-local tests supply a Node runtime
 * that runs the pinned PDF.js legacy build in-process and a canvas backed by the already-pinned
 * optional `@napi-rs/canvas`. Shipped code only constructs `createBrowserPdfRuntime()`.
 */
import type { ReaderError } from '../../types'
import { readerError } from './errors'
import type { PdfRangeBaseCtor } from './range'

/** Bounded open/metadata timeout (provisional P1 value; S0 asked for an explicit one). */
export const PDF_OPEN_TIMEOUT_MS = 15_000

export interface PdfRenderTaskLike {
  promise: Promise<void>
  cancel(): void
}

export interface PdfViewportLike {
  readonly width: number
  readonly height: number
  readonly transform: readonly number[]
}

export interface PdfPageLike {
  readonly view: readonly number[]
  readonly rotate: number
  readonly userUnit: number
  getViewport(params: { scale: number; rotation?: number; offsetX?: number; offsetY?: number }): PdfViewportLike
  render(params: {
    canvas: unknown
    canvasContext: unknown
    viewport: unknown
    intent?: string
    background?: string
  }): PdfRenderTaskLike
  getTextContent(params?: { includeMarkedContent?: boolean; disableNormalization?: boolean }): Promise<{
    readonly items: readonly unknown[]
  }>
  cleanup(resetStats?: boolean): unknown
}

export interface PdfDocumentLike {
  readonly numPages: number
  getPage(pageNumber: number): Promise<PdfPageLike>
  getMetadata(): Promise<{ readonly info: Record<string, unknown> }>
  /** Optional PDF.js outline/destination helpers; absent in minimal test doubles. */
  getOutline?(): Promise<unknown> | unknown
  getDestination?(id: string): Promise<unknown> | unknown
  getPageIndex?(ref: unknown): Promise<number> | number
}

export interface PdfLoadingTaskLike {
  readonly promise: Promise<PdfDocumentLike>
  onPassword?: (updatePassword: (password: string | Error) => void, reason: number) => void
  destroy(): Promise<void>
  readonly destroyed?: boolean
}

export interface PdfWorkerLike {
  destroy(): void
}

export interface PdfJsModule {
  readonly PDFDataRangeTransport: PdfRangeBaseCtor
  readonly PDFWorker: new (params: { port: unknown; verbosity?: number }) => PdfWorkerLike
  getDocument(params: Record<string, unknown>): PdfLoadingTaskLike
}

export interface PdfWorkerPort {
  /** Value passed to `new PDFWorker({ port })` (the real `Worker` in the browser runtime). */
  readonly raw: unknown
  onFailure(listener: (error: ReaderError) => void): () => void
  terminate(): void
}

export interface PdfWorkerBinding {
  readonly worker?: unknown
  destroy(): void
}

export interface PdfCanvasHandle {
  readonly canvas: unknown
  readonly context: unknown
}

export interface PdfRuntime {
  loadPdfJs(): Promise<PdfJsModule>
  createWorkerPort(): PdfWorkerPort
  createPdfWorker(pdfjs: PdfJsModule, port: PdfWorkerPort): PdfWorkerBinding
  createCanvas(pixelWidth: number, pixelHeight: number): PdfCanvasHandle
  /** Used by tests to keep the bounded open timeout short; production uses PDF_OPEN_TIMEOUT_MS. */
  readonly openTimeoutMs?: number
}

export function createBrowserPdfRuntime(): PdfRuntime {
  return {
    openTimeoutMs: PDF_OPEN_TIMEOUT_MS,
    async loadPdfJs(): Promise<PdfJsModule> {
      return (await import('pdfjs-dist')) as unknown as PdfJsModule
    },
    createWorkerPort(): PdfWorkerPort {
      if (typeof Worker === 'undefined') {
        throw readerError('unavailable', 'worker-unavailable')
      }
      // Package-owned module worker: Vite emits comic-pdf-worker-<hash>.js from this entry basename.
      // Never override global Vite worker filenames (S0: it renames the existing OPFS worker).
      const worker = new Worker(new URL('./comic-pdf-worker.ts', import.meta.url), {
        type: 'module',
        name: 'pdfjs-worker',
      })
      let failed = false
      let terminated = false
      const listeners = new Set<(error: ReaderError) => void>()
      const fail = (error: ReaderError) => {
        if (failed || terminated) return
        failed = true
        for (const listener of [...listeners]) listener(error)
      }
      const onError = () => fail(readerError('unavailable', 'worker-error'))
      const onMessageError = () => fail(readerError('unavailable', 'worker-messageerror'))
      worker.addEventListener('error', onError)
      worker.addEventListener('messageerror', onMessageError)
      return {
        raw: worker,
        onFailure(listener) {
          if (failed) {
            listener(readerError('unavailable', 'worker-error'))
            return () => {}
          }
          if (terminated) return () => {}
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        terminate() {
          if (terminated) return
          terminated = true
          failed = true
          listeners.clear()
          worker.removeEventListener('error', onError)
          worker.removeEventListener('messageerror', onMessageError)
          worker.terminate()
        },
      }
    },
    createPdfWorker(pdfjs: PdfJsModule, port: PdfWorkerPort): PdfWorkerBinding {
      const worker = new pdfjs.PDFWorker({ port: port.raw, verbosity: 0 })
      return {
        worker,
        destroy() {
          try {
            worker.destroy()
          } catch {
            /* already destroyed */
          }
        },
      }
    },
    createCanvas(pixelWidth: number, pixelHeight: number): PdfCanvasHandle {
      if (typeof document === 'undefined') {
        throw readerError('unavailable', 'no-document')
      }
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.floor(pixelWidth))
      canvas.height = Math.max(1, Math.floor(pixelHeight))
      const context = canvas.getContext('2d', { alpha: false })
      if (!context) throw readerError('render_failed', 'no-2d-context')
      return { canvas, context }
    },
  }
}
