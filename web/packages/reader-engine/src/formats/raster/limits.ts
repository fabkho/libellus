/**
 * Provisional raster pipeline budgets (G0/S0-derived, not measured product caps).
 *
 * These are independent of the PDF range caps in `src/limits.ts`; callers resolve overrides
 * through `resolveRasterLimits()` and pass one resolved set down to probe/decode/cover.
 */
import { rasterError } from './errors'

const KiB = 1024
const MiB = 1024 * KiB

/** Per-image encoded byte cap before any header read/decode (provisional). */
export const RASTER_MAX_IMAGE_BYTES = 64 * MiB
/** Bounded prefix read for header/EXIF scanning; beyond this the header refuses `too_large`. */
export const RASTER_MAX_HEADER_BYTES = 512 * KiB
/** Intrinsic source side cap (coded and upright), provisional. */
export const RASTER_MAX_SOURCE_SIDE = 8192
/** Intrinsic source pixel cap; matches C1 `MAX_CANVAS_PIXELS` (16M × 4 bytes = 64 MiB RGBA). */
export const RASTER_MAX_SOURCE_PIXELS = 16_000_000
/** At most two decoded image leases active at once (foreground + adjacent). */
export const RASTER_MAX_ACTIVE_DECODES = 2
/** Aggregate RGBA backing-store budget across active decoded leases (provisional). */
export const RASTER_MAX_DECODED_BYTES = 128 * MiB
/** Cover output side/pixel/byte caps (provisional). */
export const RASTER_MAX_COVER_SIDE = 1024
export const RASTER_MAX_COVER_PIXELS = 1_048_576
export const RASTER_MAX_COVER_BYTES = 2 * MiB

export interface RasterLimits {
  maxImageBytes: number
  maxHeaderBytes: number
  maxSourceSide: number
  maxSourcePixels: number
  maxActiveDecodes: number
  maxDecodedBytes: number
  maxCoverSide: number
  maxCoverPixels: number
  maxCoverBytes: number
}

/** Default provisional raster budget set. Assemble via `resolveRasterLimits()` before overriding. */
export const DEFAULT_RASTER_LIMITS: Readonly<RasterLimits> = Object.freeze({
  maxImageBytes: RASTER_MAX_IMAGE_BYTES,
  maxHeaderBytes: RASTER_MAX_HEADER_BYTES,
  maxSourceSide: RASTER_MAX_SOURCE_SIDE,
  maxSourcePixels: RASTER_MAX_SOURCE_PIXELS,
  maxActiveDecodes: RASTER_MAX_ACTIVE_DECODES,
  maxDecodedBytes: RASTER_MAX_DECODED_BYTES,
  maxCoverSide: RASTER_MAX_COVER_SIDE,
  maxCoverPixels: RASTER_MAX_COVER_PIXELS,
  maxCoverBytes: RASTER_MAX_COVER_BYTES,
})

const INTEGER_KEYS: ReadonlyArray<keyof RasterLimits> = [
  'maxImageBytes',
  'maxHeaderBytes',
  'maxSourceSide',
  'maxSourcePixels',
  'maxActiveDecodes',
  'maxDecodedBytes',
  'maxCoverSide',
  'maxCoverPixels',
  'maxCoverBytes',
]

/** Merge partial overrides over provisional defaults without mutating `DEFAULT_RASTER_LIMITS`. */
export function resolveRasterLimits(overrides: Partial<RasterLimits> = {}): RasterLimits {
  const resolved: RasterLimits = { ...DEFAULT_RASTER_LIMITS }
  for (const key of Object.keys(resolved) as Array<keyof RasterLimits>) {
    const value = overrides[key]
    if (value === undefined) continue
    if (!Number.isFinite(value) || value <= 0) throw new RangeError(`invalid raster limit: ${key}`)
    if (INTEGER_KEYS.includes(key) && !Number.isInteger(value)) {
      throw new RangeError(`invalid raster limit: ${key}`)
    }
    resolved[key] = value
  }
  return resolved
}

/** Throw `canceled` when the caller's signal has already aborted. */
export function checkRasterAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw rasterError('canceled')
}
