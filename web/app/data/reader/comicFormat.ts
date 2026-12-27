/**
 * Safe comic-format helpers at the app boundary (I2): local format dispatch
 * (PDF, CBZ and loose images; EPUB stays on its own path), stable error/readiness
 * message keys, image-set notice keys and the approximate-progress helpers.
 * Framework-free; never carries parser messages, file names, hashes or bytes.
 */
import type { OfflineState, ReaderErrorCode, ReaderReadiness } from '@libellus/reader-engine/types'
import type { ProgressValue } from '~/data/progress'

export type ComicReadinessState = ReaderReadiness['state']
export type ComicLocalFormat = 'pdf' | 'cbz' | 'images'
export type LocalFormat = 'epub' | ComicLocalFormat

export const COMIC_LOCAL_FORMATS: readonly ComicLocalFormat[] = ['pdf', 'cbz', 'images']

export function isComicLocalFormat(value: unknown): value is ComicLocalFormat {
  return value === 'pdf' || value === 'cbz' || value === 'images'
}

/** Locale keys for a copy's display name, untitled label, on-device line and missing line. */
export function comicFormatKeys(format: ComicLocalFormat): { name: string; untitled: string; line: string; missing: string } {
  if (format === 'cbz') return { name: 'ebooks.cbzName', untitled: 'ebooks.cbzUntitled', line: 'bookEbook.cbzLine', missing: 'bookEbook.cbzMissing' }
  if (format === 'images') return { name: 'ebooks.imagesName', untitled: 'ebooks.imagesUntitled', line: 'bookEbook.imagesLine', missing: 'bookEbook.imagesMissing' }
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

/** Image-set notice keys mirroring F2's `IMAGE_SET_ORDER_MESSAGE_KEYS` (no parser import in the app shell). */
export const IMAGE_SET_NOTICE_KEYS = {
  unsupported: 'comics.imageSet.error.unsupported',
  corrupt: 'comics.imageSet.error.corrupt',
  tooLarge: 'comics.imageSet.error.tooLarge',
  stripTooLarge: 'comics.imageSet.error.stripTooLarge',
  tooMany: 'comics.imageSet.error.tooMany',
  totalTooLarge: 'comics.imageSet.error.totalTooLarge',
  duplicate: 'comics.imageSet.error.duplicate',
  empty: 'comics.imageSet.error.empty',
  unsafeName: 'comics.imageSet.error.unsafeName',
  unavailable: 'comics.imageSet.error.unavailable',
  canceled: 'comics.imageSet.error.canceled',
} as const

/** Stable error code -> image-set notice key, with the single-strip / total / too-many split. */
export function imageSetNoticeKey(
  code: string,
  context: { count?: number; totalBytes?: number; maxImages?: number; maxTotalBytes?: number } = {},
): string {
  if (code === 'too_large') {
    const count = context.count ?? 0
    const totalBytes = context.totalBytes ?? 0
    if (context.maxImages && count > context.maxImages) return IMAGE_SET_NOTICE_KEYS.tooMany
    if (context.maxTotalBytes && totalBytes > context.maxTotalBytes) return IMAGE_SET_NOTICE_KEYS.totalTooLarge
    return IMAGE_SET_NOTICE_KEYS.stripTooLarge
  }
  if (code === 'conflict') return IMAGE_SET_NOTICE_KEYS.duplicate
  if (code === 'unsupported') return IMAGE_SET_NOTICE_KEYS.unsupported
  if (code === 'corrupt') return IMAGE_SET_NOTICE_KEYS.corrupt
  if (code === 'canceled') return IMAGE_SET_NOTICE_KEYS.canceled
  if (code === 'unavailable') return IMAGE_SET_NOTICE_KEYS.unavailable
  return comicErrorKey(code)
}

const CBZ_MIMES = new Set(['application/vnd.comicbook+zip', 'application/x-cbz', 'application/zip', 'application/x-zip-compressed'])
const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp'])

function looksLikeImageHeader(header: Uint8Array): boolean {
  // JPEG (FF D8 FF), PNG (89 50 4E 47), WEBP (RIFF....WEBP)
  if (header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) return true
  if (header.length >= 4 && header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4e && header[3] === 0x47) return true
  if (header.length >= 12) {
    const text = new TextDecoder('latin1').decode(header.subarray(0, 12))
    if (text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP') return true
  }
  return false
}

/** Detect a supported local file format from its first bytes/mime/name, without importing a format adapter. */
export function detectLocalFormat(input: {
  header?: Uint8Array
  name?: string
  mime?: string
  /** Structural ZIP classification when known (`epub`/`cbz`), never guessed from the name. */
  zipKind?: 'epub' | 'cbz' | 'unknown' | null
}): LocalFormat | null {
  const mime = (input.mime ?? '').toLowerCase()
  const name = (input.name ?? '').toLowerCase()
  const header = input.header
  if (header && header.length >= 2) {
    const start = new TextDecoder('latin1').decode(header.subarray(0, 1024))
    if (start.startsWith('%PDF-')) return 'pdf'
    if (start.startsWith('PK')) {
      if (input.zipKind === 'epub') return 'epub'
      if (input.zipKind === 'cbz') return 'cbz'
      if (mime === 'application/epub+zip' || name.endsWith('.epub')) return 'epub'
      if (CBZ_MIMES.has(mime) || name.endsWith('.cbz') || name.endsWith('.zip')) return 'cbz'
      // An unrecognized ZIP keeps the historical EPUB attempt (the EPUB reader validates it).
      return 'epub'
    }
    if (looksLikeImageHeader(header)) return 'images'
  }
  if (mime === 'application/pdf') return 'pdf'
  if (mime === 'application/epub+zip') return 'epub'
  if (CBZ_MIMES.has(mime)) return 'cbz'
  if (IMAGE_MIMES.has(mime)) return 'images'
  if (name.endsWith('.pdf')) return 'pdf'
  if (name.endsWith('.epub')) return 'epub'
  if (name.endsWith('.cbz') || name.endsWith('.zip')) return 'cbz'
  if (/\.(?:jpe?g|png|webp)$/.test(name)) return 'images'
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
