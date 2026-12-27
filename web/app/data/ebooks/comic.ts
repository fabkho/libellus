import type {
  ComicFormat,
  ComicMetadata,
  CopyIdentity,
  LocalBytes,
  ReaderError,
  ReaderErrorCode,
  ReaderReadiness,
} from '@libellus/reader-engine/types'
import { isStorageUnavailableCause, isStorageUnavailableError, type EbookFiles } from './files'

/**
 * Local comic copies (manga V1, D1): format-neutral record shape, versioned
 * member namespace inside the existing `ebooks` store, and OPFS job paths.
 * Framework-free; all storage work goes through `comicDb.ts` / `comicStage.ts`.
 */

/** Comic records live under `<memberId>#comic` in the same `ebooks` store, so old clients never list them. */
export const COMIC_MEMBER_SUFFIX = '#comic'
export const COMIC_RECORD_KIND = 'comic' as const
export const COMIC_RECORD_SCHEMA = 1 as const
export const COMIC_SESSION_KEY = 'libellus.comicSession'

export const comicMemberId = (memberId: string) => `${memberId}${COMIC_MEMBER_SUFFIX}`
export const plainComicMemberId = (namespaced: string) =>
  namespaced.endsWith(COMIC_MEMBER_SUFFIX) ? namespaced.slice(0, -COMIC_MEMBER_SUFFIX.length) : null

/** OPFS layout: `ebooks/<memberId>/comics/objects/<jobId>/{part.bin,job.json,manifest.json,cover.bin}`. */
export const comicRoot = (memberId: string) => `ebooks/${memberId}/comics`
export const comicObjectsRoot = (memberId: string) => `${comicRoot(memberId)}/objects`
export const comicJobDir = (memberId: string, jobId: string) => `${comicObjectsRoot(memberId)}/${comicJobId(jobId)}`
export const comicJobPartPath = (memberId: string, jobId: string) => `${comicJobDir(memberId, jobId)}/part.bin`
export const comicJobMetaPath = (memberId: string, jobId: string) => `${comicJobDir(memberId, jobId)}/job.json`
export const comicJobManifestPath = (memberId: string, jobId: string) => `${comicJobDir(memberId, jobId)}/manifest.json`
export const comicJobCoverPath = (memberId: string, jobId: string) => `${comicJobDir(memberId, jobId)}/cover.bin`

const JOB_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/
/** Job ids are one path segment; anything else is refused (never a path from content). */
export function comicJobId(jobId: string): string {
  if (!JOB_ID.test(jobId)) throw comicError('corrupt', 'invalid job id')
  return jobId
}

/** Stable record id from exact copy identity: full hash prefix, size and page-order version. */
export const comicRecordId = (identity: CopyIdentity) =>
  `${identity.sha256.slice(0, 32)}-${identity.size}-o${identity.orderVersion}`

export type ComicState = 'linked' | 'unlinked' | 'ignored'

export type ComicConflict = {
  readonly kind: 'link_taken'
  readonly bookId: string | null
  readonly entryId: string | null
  readonly other: {
    readonly partition: 'epub' | 'comic'
    readonly id: string
    readonly bookId: string | null
    readonly entryId: string | null
  }
}

export type ComicRecord = {
  readonly id: string
  /** `<memberId>#comic`: invisible to old clients' `memberId` index query. */
  readonly memberId: string
  readonly kind: typeof COMIC_RECORD_KIND
  readonly schema: typeof COMIC_RECORD_SCHEMA
  readonly format: ComicFormat
  /** Full SHA-256 hex of the copy. */
  readonly hash: string
  readonly size: number
  /** Staged immutable object path: `ebooks/<memberId>/comics/objects/<jobId>/part.bin`. */
  readonly path: string
  readonly coverPath: string | null
  readonly indexPath: string | null
  readonly pageCount: number
  readonly orderVersion: number
  readonly metadata: ComicMetadata
  readonly state: ComicState
  readonly bookId: string | null
  readonly entryId: string | null
  readonly candidates: readonly string[]
  readonly conflict?: ComicConflict
  readonly ignoredAs?: 'ignored' | 'replaced'
  readonly linkedAt: string | null
  readonly addedAt: string
}

export type ComicTarget = { readonly bookId: string; readonly entryId: string }

/** C1 `ReaderError` at the comic boundary: stable code only, detail stays internal. */
export function comicError(code: ReaderErrorCode, detail?: string): ReaderError {
  const error = new Error(code) as Error & { code: ReaderErrorCode; detail?: string }
  error.name = 'ReaderError'
  error.code = code
  if (detail !== undefined) Object.defineProperty(error, 'detail', { value: detail, enumerable: false })
  return error as ReaderError
}

export function isComicError(error: unknown, code?: ReaderErrorCode): error is ReaderError {
  const candidate = error as Partial<ReaderError> | null
  return Boolean(candidate) && candidate!.name === 'ReaderError' && typeof candidate!.code === 'string' && (code === undefined || candidate!.code === code)
}

export function isComicRecord(value: unknown): value is ComicRecord {
  const record = value as Partial<ComicRecord> | null
  return Boolean(record) && record!.kind === COMIC_RECORD_KIND && typeof record!.memberId === 'string'
}

/** Unknown record kinds/schemas are left untouched and never interpreted. */
export function isValidComicRecord(value: unknown): value is ComicRecord {
  return isComicRecord(value) && value.schema === COMIC_RECORD_SCHEMA
}

/** Keeps a record's metadata bounded before it reaches IndexedDB or the sync snapshot (C1 limits). */
export function boundComicMetadata(metadata: ComicMetadata, limits?: { maxMetadataStringLength?: number; maxMetadataArrayLength?: number }): ComicMetadata {
  const maxString = limits?.maxMetadataStringLength ?? 512
  const maxArray = limits?.maxMetadataArrayLength ?? 16
  const text = (value: unknown) => (typeof value === 'string' ? value.slice(0, maxString) : undefined)
  const list = (value: unknown) =>
    Array.isArray(value)
      ? value
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.slice(0, maxString))
          .slice(0, maxArray)
      : undefined
  const bounded: ComicMetadata = {}
  const title = text(metadata.title)
  const series = text(metadata.series)
  const number = text(metadata.number)
  const writers = list(metadata.writers)
  const creators = list(metadata.creators)
  const publisher = text(metadata.publisher)
  const language = text(metadata.language)
  const description = text(metadata.description)
  if (title !== undefined) Object.assign(bounded, { title })
  if (series !== undefined) Object.assign(bounded, { series })
  if (number !== undefined) Object.assign(bounded, { number })
  if (writers?.length) Object.assign(bounded, { writers })
  if (creators?.length) Object.assign(bounded, { creators })
  if (publisher !== undefined) Object.assign(bounded, { publisher })
  if (language !== undefined) Object.assign(bounded, { language })
  if (description !== undefined) Object.assign(bounded, { description })
  return bounded
}

/** Typed local error classification: quota, abort and missing storage never leak raw browser messages. */
export function classifyComicError(error: unknown, fallback: ReaderErrorCode = 'unavailable'): ReaderError {
  if (isComicError(error)) return error
  const name = (error as { name?: string } | null)?.name
  if (name === 'QuotaExceededError' || (error as { code?: number } | null)?.code === 22) return comicError('no_storage')
  if (name === 'AbortError') return comicError('canceled')
  if (isStorageUnavailableError(error) || isStorageUnavailableCause(error)) return comicError('storage_unavailable')
  // A picked/stored File whose bytes cannot be read (revoked permission, deleted content URI, cloud placeholder):
  // a safe missing-copy classification, never a raw browser message.
  if (name === 'NotFoundError' || name === 'InvalidStateError' || name === 'NotReadableError') return comicError('unavailable')
  return comicError(fallback)
}

/** Bounded range reads over one stored copy for format adapters (never exposes OPFS paths). */
export function comicLocalBytes(files: Pick<EbookFiles, 'read'>, record: Pick<ComicRecord, 'path' | 'size'>): LocalBytes {
  return {
    size: record.size,
    async slice(start: number, end: number, signal?: AbortSignal): Promise<Uint8Array> {
      if (signal?.aborted) throw comicError('canceled')
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > record.size) throw comicError('bad_range')
      let file: File | null
      try {
        file = await files.read(record.path)
      } catch (failure) {
        throw classifyComicError(failure, 'unavailable')
      }
      if (!file || file.size !== record.size) throw comicError('unavailable')
      let bytes: Uint8Array
      try {
        bytes = new Uint8Array(await file.slice(start, end).arrayBuffer())
      } catch (failure) {
        throw classifyComicError(failure, 'unavailable')
      }
      if (signal?.aborted) throw comicError('canceled')
      if (bytes.byteLength !== end - start) throw comicError('bad_range')
      return bytes
    },
  }
}

/** Whether the linked copy's bytes are on this device (missing copy ≠ unlinked, ≠ missing code). */
export async function comicCopyPresent(record: Pick<ComicRecord, 'state' | 'path' | 'size'>, files: Pick<EbookFiles, 'size'>): Promise<boolean> {
  if (record.state === 'ignored') return false
  return (await files.size(record.path)) === record.size
}

/** Readiness for a comic record: copy presence and offline assets stay separate states. */
export async function comicReadiness(
  record: Pick<ComicRecord, 'state' | 'path' | 'size'>,
  files: Pick<EbookFiles, 'size'>,
  options: { assetsMissing?: readonly string[]; online?: boolean } = {},
): Promise<ReaderReadiness> {
  const copyPresent = await comicCopyPresent(record, files)
  if (!copyPresent) return { state: 'missing_copy', copyPresent: false, offlineReady: false }
  if (options.assetsMissing?.length) {
    return { state: 'missing_assets', copyPresent: true, offlineReady: false, missingAssets: [...options.assetsMissing] }
  }
  if (options.online === false) return { state: 'ready', copyPresent: true, offlineReady: true }
  return { state: 'ready', copyPresent: true, offlineReady: true }
}
