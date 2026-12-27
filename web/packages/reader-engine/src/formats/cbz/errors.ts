/**
 * Typed reader errors and cancellation helpers for the CBZ adapter.
 * Details are internal diagnostics only; never include archive names, entry paths, raw bytes or
 * parser output in details or user-facing messages.
 */
import type { ReaderError, ReaderErrorCode } from '../../types'

export function readerError(code: ReaderErrorCode, detail?: string): ReaderError {
  const error = new Error(code) as Error & { code: ReaderErrorCode; detail?: string }
  error.name = 'ReaderError'
  error.code = code
  if (detail !== undefined) error.detail = detail
  return error as ReaderError
}

export function isReaderError(error: unknown): error is ReaderError {
  if (!(error instanceof Error)) return false
  const candidate = error as { name?: unknown; code?: unknown }
  return candidate.name === 'ReaderError' && typeof candidate.code === 'string'
}

export function isAbortError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  return error.name === 'AbortError'
}

/** Normalize any failure into a stable C1 ReaderError without forwarding the cause. */
export function mapCbzError(error: unknown, signal?: AbortSignal, fallback: ReaderErrorCode = 'corrupt'): ReaderError {
  if (signal?.aborted) return readerError('canceled', 'aborted')
  if (isReaderError(error)) return error
  if (isAbortError(error)) return readerError('canceled', 'aborted')
  return readerError(fallback)
}

/**
 * Race an async op against an AbortSignal so cancellation is prompt even when the underlying
 * source ignores the signal. Late values/rejections are discarded (and handled).
 */
export function raceWithSignal<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return promise
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      promise.then(
        () => undefined,
        () => undefined,
      )
      reject(readerError('canceled', 'aborted'))
      return
    }
    let settled = false
    const onAbort = () => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', onAbort)
      reject(readerError('canceled', 'aborted'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        if (settled) return
        settled = true
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error) => {
        if (settled) return
        settled = true
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

/** Internal sentinel thrown from an entry stream sink once enough header bytes were collected. */
export class PrefixStopError extends Error {
  constructor() {
    super('prefix-stop')
    this.name = 'PrefixStopError'
  }
}

export function isPrefixStopError(error: unknown): boolean {
  return error instanceof Error && error.name === 'PrefixStopError'
}
