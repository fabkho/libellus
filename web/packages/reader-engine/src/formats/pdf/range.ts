/**
 * Bounded PDFDataRangeTransport over LocalBytes.
 *
 * Every PDF.js range request reads exactly one bounded slice of the local file:
 * - single request <= limits.pdfRangeMaxRequestBytes
 * - in-flight reads <= limits.pdfRangeMaxInFlight (extra requests queue)
 * - cumulative requested bytes <= limits.pdfRangeTotalBytesCap
 * - offsets validated; invalid ranges, read errors and caps abort with typed ReaderError
 * - abort/cancel clears the queue and suppresses late responses
 */
import type { ReaderLimits } from '../../limits'
import type { LocalBytes, RangeStats, ReaderError } from '../../types'
import { isReaderError, readerError } from './errors'

export type PdfRangeBase = {
  onDataRange(begin: number, chunk: Uint8Array | null): void
  abort(): void
}

export type PdfRangeBaseCtor = new (
  length: number,
  initialData: Uint8Array | null,
  progressiveDone?: boolean,
) => PdfRangeBase

export type PdfRangeTransportOptions = {
  limits: ReaderLimits
  signal?: AbortSignal
  onStats?: (stats: RangeStats) => void
  onError?: (error: ReaderError) => void
}

export type PdfRangeTransportHandle = {
  readonly transport: PdfRangeBase
  stats(): RangeStats
  isAborted(): boolean
  cancel(): void
}

function mapReadError(error: unknown): ReaderError {
  if (isReaderError(error)) return error
  const name = (error as { name?: unknown } | null)?.name
  if (name === 'AbortError') return readerError('canceled', 'range-aborted')
  return readerError('unavailable', 'range-read')
}

export function createPdfRangeTransport(
  Base: PdfRangeBaseCtor,
  input: LocalBytes,
  options: PdfRangeTransportOptions,
): PdfRangeTransportHandle {
  const { limits } = options
  const maxRequestBytes = Math.max(1, Math.floor(limits.pdfRangeMaxRequestBytes))
  const maxInFlight = Math.max(1, Math.floor(limits.pdfRangeMaxInFlight))
  const totalCap = Math.max(1, Math.floor(limits.pdfRangeTotalBytesCap))
  const size = Math.max(0, Math.floor(input.size))
  const baseAbort = (Base.prototype as { abort?: () => void }).abort

  const stats: RangeStats = {
    requests: 0,
    bytesRequested: 0,
    bytesReturned: 0,
    inFlightPeak: 0,
    maxRequestBytes: 0,
    aborted: false,
    errors: 0,
  }

  const queue: (() => void)[] = []
  const abortController = new AbortController()
  let active = 0
  let aborted = false
  let closed = false

  const snapshot = (): RangeStats => ({ ...stats })
  const notify = () => {
    options.onStats?.(snapshot())
  }


  const abortWith = (error: ReaderError | null) => {
    if (aborted) return
    aborted = true
    stats.aborted = true
    queue.length = 0
    if (error) stats.errors += 1
    notify()
    try {
      abortController.abort()
    } catch {
      /* already aborted */
    }
    try {
      baseAbort?.call(base)
    } catch {
      /* base abort is best effort */
    }
    options.signal?.removeEventListener('abort', onSignalAbort)
    if (error) options.onError?.(error)
  }

  const onSignalAbort = () => {
    abortWith(readerError('canceled', 'aborted'))
  }

  const pump = () => {
    while (!aborted && !closed && active < maxInFlight && queue.length > 0) {
      const start = queue.shift()
      if (!start) break
      active += 1
      stats.inFlightPeak = Math.max(stats.inFlightPeak, active)
      start()
    }
  }

  class LocalBytesRangeTransport extends Base {
    requestDataRange(begin: number, end: number): void {
      if (aborted || closed) return
      if (!Number.isSafeInteger(begin) || !Number.isSafeInteger(end) || begin < 0 || end <= begin || begin >= size) {
        abortWith(readerError('bad_range', 'range-offset'))
        return
      }
      const requestedLength = end - begin
      if (requestedLength > maxRequestBytes) {
        abortWith(readerError('too_large', 'range-request-cap'))
        return
      }
      const sliceEnd = Math.min(end, size)
      const length = sliceEnd - begin
      if (length <= 0) {
        abortWith(readerError('bad_range', 'range-offset'))
        return
      }
      if (stats.bytesRequested + length > totalCap) {
        abortWith(readerError('too_large', 'range-total-cap'))
        return
      }
      stats.requests += 1
      stats.bytesRequested += length
      stats.maxRequestBytes = Math.max(stats.maxRequestBytes, length)
      notify()

      const read = () => {
        if (aborted || closed) return
        Promise.resolve()
          .then(() => input.slice(begin, sliceEnd, abortController.signal))
          .then((chunk) => {
            if (aborted || closed) return
            if (!(chunk instanceof Uint8Array) || chunk.byteLength !== length) {
              abortWith(readerError('bad_range', 'range-length'))
              return
            }
            stats.bytesReturned += chunk.byteLength
            notify()
            this.onDataRange(begin, chunk)
          })
          .catch((error: unknown) => {
            if (aborted || closed) return
            abortWith(mapReadError(error))
          })
          .finally(() => {
            active = Math.max(0, active - 1)
            pump()
          })
      }
      queue.push(read)
      pump()
    }

    abort(): void {
      abortWith(null)
    }
  }

  const base: PdfRangeBase = new LocalBytesRangeTransport(size, null, true)

  if (options.signal) {
    if (options.signal.aborted) onSignalAbort()
    else options.signal.addEventListener('abort', onSignalAbort, { once: true })
  }

  return {
    transport: base,
    stats: snapshot,
    isAborted: () => aborted,
    cancel() {
      closed = true
      abortWith(null)
    },
  }
}
