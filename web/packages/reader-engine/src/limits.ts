/**
 * Reader engine limits.
 *
 * All numbers here are PROVISIONAL G0/S0/S1 policy constants, not measured product caps.
 * 20/100/300 MiB files are S0 probe points; the 512 MiB file cap and every budget below
 * still need device/Q2 measurement before release. Callers resolve overrides through
 * `resolveReaderLimits()` so policy stays testable and one adapter never mutates another's limits.
 */

const MiB = 1024 * 1024
const GiB = 1024 * MiB

/** S1 worker staging/hash slice size (bounded peak chunk). */
export const WORKER_SLICE_BYTES = 4 * MiB

/** Provisional initial per-file cap pending real device numbers; 20/100/300 MiB are probes, not caps. */
export const MAX_FILE_BYTES = 512 * MiB

/** S1 staging headroom floor; see `stagingHeadroomBytes()`. */
export const STAGING_HEADROOM_BYTES = 256 * MiB
/** Below this quota, headroom is at least 10% of quota (and never below the 256 MiB floor). */
export const STAGING_HEADROOM_LOW_QUOTA_FRACTION = 0.1
export const STAGING_HEADROOM_LOW_QUOTA_THRESHOLD_BYTES = Math.floor(2.5 * GiB)
/** S1 admission factor over staged bytes (including a replaced old copy until retire commits). */
export const ADMISSION_FACTOR = 1.25

/** One in-flight comic composition per member (S1 lease enforces it). */
export const MAX_IN_FLIGHT_COMPOSITIONS = 1
/** Lease heartbeat cadence (S1: 2-3 s; chunk checks also apply). */
export const LEASE_HEARTBEAT_MS = 2_500
/** Another owner's lease is busy while its heartbeat is fresher than this (S1: 10 s). */
export const LEASE_STALE_MS = 10_000
/** Unreferenced job dirs are GC-eligible only after this staleness (S1: >= 30 s). */
export const GC_STALE_TTL_MS = 30_000

/** S0 PDF range transport caps. */
export const PDF_RANGE_MAX_REQUEST_BYTES = 4 * MiB
export const PDF_RANGE_MAX_IN_FLIGHT = 8
export const PDF_RANGE_CHUNK_BYTES = 64 * 1024
/**
 * Provisional cumulative fetched-bytes cap per open PDF (S0 asked P1 to enforce one).
 * Tied to the provisional file cap; needs real dense/nonlinearized sample measurements.
 */
export const PDF_RANGE_TOTAL_BYTES_CAP = MAX_FILE_BYTES

/** S0 provisional raster caps. */
export const MAX_DPR = 3
export const MAX_CANVAS_SIDE = 4096
export const MAX_CANVAS_PIXELS = 16_000_000
/** One foreground render plus one adjacent prepared page at most (S0/P1). */
export const MAX_CONCURRENT_RENDER_TASKS = 2

/** Provisional bounded cache for a complete comic build/format asset group (B1 owns cache keys/eviction). */
export const COMIC_ASSET_CACHE_BYTES = 32 * MiB

/** Bounded loose metadata/manifest shape (no panel map or player in V1). */
export const MAX_METADATA_STRING_LENGTH = 512
export const MAX_METADATA_ARRAY_LENGTH = 16
export const MAX_MANIFEST_BYTES = 256 * 1024

export interface ReaderLimits {
  workerSliceBytes: number
  maxFileBytes: number
  stagingHeadroomBytes: number
  stagingHeadroomLowQuotaFraction: number
  stagingHeadroomLowQuotaThresholdBytes: number
  admissionFactor: number
  maxInFlightCompositions: number
  leaseHeartbeatMs: number
  leaseStaleMs: number
  gcStaleTtlMs: number
  pdfRangeMaxRequestBytes: number
  pdfRangeMaxInFlight: number
  pdfRangeChunkBytes: number
  pdfRangeTotalBytesCap: number
  maxDpr: number
  maxCanvasSide: number
  maxCanvasPixels: number
  maxConcurrentRenderTasks: number
  comicAssetCacheBytes: number
  maxMetadataStringLength: number
  maxMetadataArrayLength: number
  maxManifestBytes: number
}

/** Default provisional limit set. Assemble via `resolveReaderLimits()` before passing to adapters. */
export const PROVISIONAL_LIMITS: Readonly<ReaderLimits> = Object.freeze({
  workerSliceBytes: WORKER_SLICE_BYTES,
  maxFileBytes: MAX_FILE_BYTES,
  stagingHeadroomBytes: STAGING_HEADROOM_BYTES,
  stagingHeadroomLowQuotaFraction: STAGING_HEADROOM_LOW_QUOTA_FRACTION,
  stagingHeadroomLowQuotaThresholdBytes: STAGING_HEADROOM_LOW_QUOTA_THRESHOLD_BYTES,
  admissionFactor: ADMISSION_FACTOR,
  maxInFlightCompositions: MAX_IN_FLIGHT_COMPOSITIONS,
  leaseHeartbeatMs: LEASE_HEARTBEAT_MS,
  leaseStaleMs: LEASE_STALE_MS,
  gcStaleTtlMs: GC_STALE_TTL_MS,
  pdfRangeMaxRequestBytes: PDF_RANGE_MAX_REQUEST_BYTES,
  pdfRangeMaxInFlight: PDF_RANGE_MAX_IN_FLIGHT,
  pdfRangeChunkBytes: PDF_RANGE_CHUNK_BYTES,
  pdfRangeTotalBytesCap: PDF_RANGE_TOTAL_BYTES_CAP,
  maxDpr: MAX_DPR,
  maxCanvasSide: MAX_CANVAS_SIDE,
  maxCanvasPixels: MAX_CANVAS_PIXELS,
  maxConcurrentRenderTasks: MAX_CONCURRENT_RENDER_TASKS,
  comicAssetCacheBytes: COMIC_ASSET_CACHE_BYTES,
  maxMetadataStringLength: MAX_METADATA_STRING_LENGTH,
  maxMetadataArrayLength: MAX_METADATA_ARRAY_LENGTH,
  maxManifestBytes: MAX_MANIFEST_BYTES,
})

/** Merge partial overrides over the provisional defaults without mutating them. */
export function resolveReaderLimits(overrides: Partial<ReaderLimits> = {}): ReaderLimits {
  const resolved: ReaderLimits = { ...PROVISIONAL_LIMITS }
  for (const key of Object.keys(resolved) as Array<keyof ReaderLimits>) {
    const value = overrides[key]
    if (value === undefined) continue
    if (!Number.isFinite(value) || value <= 0) throw new RangeError(`invalid reader limit: ${key}`)
    resolved[key] = value
  }
  return resolved
}

/**
 * S1/G0 staging headroom: 256 MiB, or `max(256 MiB, 10% of quota)` when quota is below 2.5 GiB.
 */
export function stagingHeadroomBytes(quotaBytes: number, limits: ReaderLimits = PROVISIONAL_LIMITS): number {
  const quota = Number.isFinite(quotaBytes) ? Math.max(0, quotaBytes) : 0
  const lowQuotaFloor =
    quota < limits.stagingHeadroomLowQuotaThresholdBytes
      ? Math.ceil(quota * limits.stagingHeadroomLowQuotaFraction)
      : 0
  return Math.max(limits.stagingHeadroomBytes, lowQuotaFloor)
}

export interface StagingAdmissionInput {
  fileBytes: number
  /** Size of the copy being replaced; counted until the retire transaction commits (S1). */
  oldCopyBytes?: number
  quotaBytes: number
  usageBytes?: number
}

export interface StagingAdmissionResult {
  admitted: boolean
  freeBytes: number
  requiredBytes: number
  headroomBytes: number
}

/**
 * S1 admission check over `estimate()` numbers: `free >= factor * (file + oldCopy) + headroom`.
 * `estimate()` is a hint, not a reservation; the writer still handles quota errors.
 */
export function stagingAdmission(
  input: StagingAdmissionInput,
  limits: ReaderLimits = PROVISIONAL_LIMITS,
): StagingAdmissionResult {
  const quota = Number.isFinite(input.quotaBytes) ? Math.max(0, input.quotaBytes) : 0
  const usage = Number.isFinite(input.usageBytes) ? Math.max(0, input.usageBytes ?? 0) : 0
  const fileBytes = Number.isFinite(input.fileBytes) ? Math.max(0, input.fileBytes) : 0
  const oldCopyBytes = Number.isFinite(input.oldCopyBytes) ? Math.max(0, input.oldCopyBytes ?? 0) : 0
  const headroomBytes = stagingHeadroomBytes(quota, limits)
  const requiredBytes = Math.ceil(limits.admissionFactor * (fileBytes + oldCopyBytes) + headroomBytes)
  const freeBytes = Math.max(0, quota - usage)
  return { admitted: freeBytes >= requiredBytes, freeBytes, requiredBytes, headroomBytes }
}
