/**
 * Provisional loose-image-set budgets (F2).
 *
 * Per-image limits are owned by the shared R1 raster pipeline (`../raster/limits.ts`); this module
 * only adds the batch-level page count and aggregate encoded-byte caps. Not measured product caps.
 */
import { MAX_FILE_BYTES } from '../../limits'

/** Logical page-order semantics version for loose image sets; part of exact local copy identity. */
export const IMAGE_SET_ORDER_VERSION = 1

/** Provisional maximum number of images in one imported volume (same order as ZIP entry cap). */
export const IMAGE_SET_MAX_IMAGES = 4096

/** Provisional aggregate encoded-byte cap for one image set (bounded by C1 `MAX_FILE_BYTES` too). */
export const IMAGE_SET_MAX_TOTAL_BYTES = MAX_FILE_BYTES

export interface ImageSetLimits {
  maxImages: number
  maxTotalBytes: number
}

export const DEFAULT_IMAGE_SET_LIMITS: Readonly<ImageSetLimits> = Object.freeze({
  maxImages: IMAGE_SET_MAX_IMAGES,
  maxTotalBytes: IMAGE_SET_MAX_TOTAL_BYTES,
})

/** Merge partial overrides over provisional defaults without mutating `DEFAULT_IMAGE_SET_LIMITS`. */
export function resolveImageSetLimits(overrides: Partial<ImageSetLimits> = {}): ImageSetLimits {
  const resolved: ImageSetLimits = { ...DEFAULT_IMAGE_SET_LIMITS }
  for (const key of Object.keys(resolved) as Array<keyof ImageSetLimits>) {
    const value = overrides[key]
    if (value === undefined) continue
    if (!Number.isFinite(value) || value <= 0 || !Number.isInteger(value)) {
      throw new RangeError(`invalid image-set limit: ${key}`)
    }
    resolved[key] = value
  }
  return resolved
}
