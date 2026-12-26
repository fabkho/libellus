/**
 * Provisional bounded ZIP limits.
 *
 * These are conservative G0/R2 policy constants, not measured product caps. F1/F3 pass
 * `readerLimits` (C1 `ReaderLimits.maxFileBytes`) and optional ZIP overrides per task; never
 * mutate `DEFAULT_ZIP_LIMITS`.
 */
import { MAX_FILE_BYTES, type ReaderLimits } from '../../limits'

const KiB = 1024
const MiB = 1024 * KiB

/** Central-directory entries admitted per archive. */
export const ZIP_MAX_ENTRIES = 4096
/** Central directory bytes admitted per archive. */
export const ZIP_MAX_CENTRAL_DIRECTORY_BYTES = 4 * MiB
/** One entry's declared and actual uncompressed output cap. */
export const ZIP_MAX_ENTRY_BYTES = 64 * MiB
/** Sum of declared uncompressed sizes for all entries. */
export const ZIP_MAX_TOTAL_UNCOMPRESSED_BYTES = 512 * MiB
/** Maximum declared uncompressed/compressed ratio (applied above 4096 uncompressed bytes). */
export const ZIP_MAX_COMPRESSION_RATIO = 100
/** Maximum raw and NFC-normalized path size. */
export const ZIP_MAX_PATH_BYTES = 1024
/** Compressed-data slice read size while streaming an entry. */
export const ZIP_READ_CHUNK_BYTES = 64 * KiB
/** Cumulative bytes requested from LocalBytes per opened resource (file cap plus directory/header headroom). */
export const ZIP_MAX_TOTAL_READ_BYTES = MAX_FILE_BYTES + 128 * MiB
/** EPUB `mimetype` byte cap used by classification. */
export const ZIP_EPUB_MIMETYPE_MAX_BYTES = 64

export interface ZipLimits {
  maxFileBytes: number
  maxEntries: number
  maxCentralDirectoryBytes: number
  maxEntryBytes: number
  maxTotalUncompressedBytes: number
  maxCompressionRatio: number
  maxPathBytes: number
  readChunkBytes: number
  maxTotalReadBytes: number
}

export const DEFAULT_ZIP_LIMITS: Readonly<ZipLimits> = Object.freeze({
  maxFileBytes: MAX_FILE_BYTES,
  maxEntries: ZIP_MAX_ENTRIES,
  maxCentralDirectoryBytes: ZIP_MAX_CENTRAL_DIRECTORY_BYTES,
  maxEntryBytes: ZIP_MAX_ENTRY_BYTES,
  maxTotalUncompressedBytes: ZIP_MAX_TOTAL_UNCOMPRESSED_BYTES,
  maxCompressionRatio: ZIP_MAX_COMPRESSION_RATIO,
  maxPathBytes: ZIP_MAX_PATH_BYTES,
  readChunkBytes: ZIP_READ_CHUNK_BYTES,
  maxTotalReadBytes: ZIP_MAX_TOTAL_READ_BYTES,
})

/** Merge ZIP overrides over defaults (and optionally a resolved C1 reader limit set). */
export function resolveZipLimits(overrides: Partial<ZipLimits> = {}, readerLimits?: ReaderLimits): ZipLimits {
  const resolved: ZipLimits = {
    ...DEFAULT_ZIP_LIMITS,
    maxFileBytes: readerLimits?.maxFileBytes ?? DEFAULT_ZIP_LIMITS.maxFileBytes,
  }
  for (const key of Object.keys(resolved) as Array<keyof ZipLimits>) {
    const value = overrides[key]
    if (value === undefined) continue
    if (!Number.isFinite(value) || value <= 0) throw new RangeError(`invalid zip limit: ${key}`)
    if (key !== 'maxCompressionRatio' && !Number.isInteger(value)) throw new RangeError(`invalid zip limit: ${key}`)
    resolved[key] = value
  }
  return resolved
}
