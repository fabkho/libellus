/**
 * Typed reader errors for the PDF adapter.
 * Details are internal diagnostics only and never contain raw document text or parser output.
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
