/**
 * Safe comic-format helpers at the app boundary (I2): local format dispatch
 * (unencrypted PDF; EPUB stays on its own path), stable error/readiness
 * message keys and the approximate-progress helpers.
 * Framework-free; never carries parser messages, file names, hashes or bytes.
 */
import type { OfflineState, ReaderErrorCode, ReaderReadiness } from '@libellus/reader-engine/types'
import type { ProgressValue } from '~/data/progress'

export type ComicReadinessState = ReaderReadiness['state']
export type ComicLocalFormat = 'pdf'
export type LocalFormat = 'epub' | ComicLocalFormat

export function isComicLocalFormat(value: unknown): value is ComicLocalFormat {
  return value === 'pdf'
}

/** Locale keys for a copy's display name, untitled label, on-device line and missing line. */
export function comicFormatKeys(format: ComicLocalFormat): { name: string; untitled: string; line: string; missing: string } {
  void format
  return { name: 'ebooks.pdfName', untitled: 'ebooks.pdfUntitled', line: 'bookEbook.pdfLine', missing: 'bookEbook.pdfMissing' }
}

/** Safe message key for a comic boundary error/refusal (never a raw parser string). */
export function comicErrorKey(code: string): string {
  return `comics.error.${code}`
}

/** Stable error codes that may be shown for a failed comic open/read (locale `comics.error.*` keys). */
const COMIC_FAILURE_CODES = new Set<string>([
  'unsupported',
  'protected',
  'corrupt',
  'too_large',
  'no_storage',
  'canceled',
  'unavailable',
  'busy',
  'lease_lost',
  'incomplete_copy',
  'render_failed',
  'bad_range',
  'timed_out',
  'conflict',
  'storage_unavailable',
  'cold_offline',
  'missing_assets',
  'missing_copy',
  'update_required',
] satisfies readonly (ReaderErrorCode | Exclude<OfflineState, 'ready'>)[])

/**
 * Safe failure code for the Book page: only a whitelisted `ReaderError`/`ComicAssetsError` code or
 * readiness state ever reaches `comicErrorKey`; anything else (raw browser/parser error names, `ready`)
 * falls back to `unavailable`.
 */
export function comicFailureCode(failure: unknown): Exclude<OfflineState, 'ready'> {
  const candidate = failure as { name?: string; state?: string; code?: string } | null
  if (candidate?.name === 'ComicAssetsError' && typeof candidate.state === 'string' && COMIC_FAILURE_CODES.has(candidate.state)) {
    return candidate.state as Exclude<OfflineState, 'ready'>
  }
  if (typeof candidate?.code === 'string' && COMIC_FAILURE_CODES.has(candidate.code)) {
    return candidate.code as Exclude<OfflineState, 'ready'>
  }
  return 'unavailable'
}

/** Safe message key for a comic readiness state. */
export function comicReadinessKey(state: ComicReadinessState): string {
  return `comics.readiness.${state}`
}

/** Whether the linked copy can open offline from this device right now. */
export function comicOfflineReady(readiness: ReaderReadiness | null | undefined): boolean {
  return Boolean(readiness?.offlineReady)
}

/** Detect a supported local file format from its first bytes/mime/name, without importing a format adapter. */
export function detectLocalFormat(input: { header?: Uint8Array; name?: string; mime?: string }): LocalFormat | null {
  const mime = (input.mime ?? '').toLowerCase()
  const name = (input.name ?? '').toLowerCase()
  const header = input.header
  if (header && header.length >= 2) {
    const start = new TextDecoder('latin1').decode(header.subarray(0, 1024))
    if (start.startsWith('%PDF-')) return 'pdf'
    if (start.startsWith('PK')) return 'epub'
  }
  if (mime === 'application/pdf') return 'pdf'
  if (mime === 'application/epub+zip') return 'epub'
  if (name.endsWith('.pdf')) return 'pdf'
  if (name.endsWith('.epub')) return 'epub'
  return null
}

/** Whether the file page count differs from the Library's own page count (progress is labelled approximate). */
export function comicProgressApproximate(filePageCount: number, libraryPageCount: number | null): boolean {
  return libraryPageCount !== null && libraryPageCount > 0 && libraryPageCount !== filePageCount
}

const clampPage = (page: number, count: number) => Math.min(Math.max(0, count - 1), Math.max(0, Math.round(page)))

/** The page ordinal a Library fraction points at (marked approximate, never applied automatically). */
export function approximateComicPage(fraction: number, pageCount: number): number | null {
  if (!Number.isFinite(fraction) || fraction <= 0 || fraction >= 1 || !Number.isFinite(pageCount) || pageCount <= 1) return null
  return clampPage(Math.round(fraction * pageCount) - 1, pageCount)
}

/** Library fraction of an existing progress value and page count. */
export function comicLibraryFraction(progress: ProgressValue | null, libraryPageCount: number | null): number {
  if (!progress) return 0
  if ('page' in progress) {
    if (!libraryPageCount || libraryPageCount <= 0) return 0
    return Math.min(1, Math.max(0, progress.page / libraryPageCount))
  }
  return Math.min(1, Math.max(0, progress.percent / 100))
}
