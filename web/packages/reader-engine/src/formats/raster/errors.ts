/**
 * Typed reader errors for the shared raster pipeline.
 * Details are internal diagnostics only; never include filenames, raw bytes or parser output.
 */
import type { ReaderError, ReaderErrorCode } from '../../types'

export function rasterError(code: ReaderErrorCode, detail?: string): ReaderError {
  const error = new Error(code) as Error & { code: ReaderErrorCode; detail?: string }
  error.name = 'ReaderError'
  error.code = code
  if (detail !== undefined) error.detail = detail
  return error as ReaderError
}

export function isRasterError(error: unknown): error is ReaderError {
  if (!(error instanceof Error)) return false
  const candidate = error as { name?: unknown; code?: unknown }
  return candidate.name === 'ReaderError' && typeof candidate.code === 'string'
}

/** Normalize an abort/unknown failure into a stable C1 error without leaking the cause. */
export function mapRasterFailure(error: unknown, signal?: AbortSignal): ReaderError {
  if (signal?.aborted) return rasterError('canceled')
  if (isRasterError(error)) return error
  if (error instanceof Error && error.name === 'AbortError') return rasterError('canceled')
  return rasterError('unavailable')
}


/**
 * Race an async operation (e.g. a LocalBytes slice) against an AbortSignal so cancellation is
 * prompt even when the underlying reader does not reject on abort. A late value can be discarded.
 */
export function awaitRasterAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
  discard?: (value: T) => void,
): Promise<T> {
  if (!signal) return promise
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      promise.then(
        (value) => discard?.(value),
        () => undefined,
      )
      reject(rasterError('canceled', 'aborted'))
      return
    }
    let settled = false
    const onAbort = () => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', onAbort)
      reject(rasterError('canceled', 'aborted'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        if (settled) {
          discard?.(value)
          return
        }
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
