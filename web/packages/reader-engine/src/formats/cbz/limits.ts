/**
 * Provisional CBZ adapter limits.
 *
 * All numeric values are policy constants derived from C1/R1/R2 provisional caps, not measured
 * product caps. Never mutate `DEFAULT_RASTER_LIMITS` / `DEFAULT_ZIP_LIMITS`; pass overrides here
 * (tests) or through `ReaderLimits` (callers).
 */
import type { ReaderLimits } from '../../limits'
import { resolveRasterLimits, type RasterLimits } from '../raster/limits'

/** Logical page-order version for the current natural story-path ordering (part of CopyIdentity). */
export const CBZ_ORDER_VERSION = 1

/** Maximum admitted story pages per CBZ archive (matches R2 maxEntries; manifest bytes still capped). */
export const CBZ_MAX_PAGES = 4096

/** Maximum ComicInfo.xml bytes read; defaults to C1 `maxManifestBytes` (256 KiB provisional). */
export const CBZ_DEFAULT_COMICINFO_BYTES = 256 * 1024

export interface CbzLimits {
  readonly orderVersion: number
  readonly maxPages: number
  readonly maxComicInfoBytes: number
  readonly maxMetadataStringLength: number
  readonly maxMetadataArrayLength: number
  readonly maxManifestBytes: number
  readonly raster: RasterLimits
}

export interface CbzLimitOverrides {
  readonly orderVersion?: number
  readonly maxPages?: number
  readonly maxComicInfoBytes?: number
  readonly maxManifestBytes?: number
  readonly raster?: Partial<RasterLimits>
}

function positiveInt(name: string, value: number): number {
  if (!Number.isSafeInteger(value) || value <= 0) throw new RangeError(`invalid cbz limit: ${name}`)
  return value
}

/** Resolve CBZ policy over C1 reader limits and R1 raster defaults. */
export function resolveCbzLimits(readerLimits: ReaderLimits, overrides: CbzLimitOverrides = {}): CbzLimits {
  const maxManifestBytes = positiveInt('maxManifestBytes', overrides.maxManifestBytes ?? readerLimits.maxManifestBytes)
  return {
    orderVersion: positiveInt('orderVersion', overrides.orderVersion ?? CBZ_ORDER_VERSION),
    maxPages: positiveInt('maxPages', overrides.maxPages ?? CBZ_MAX_PAGES),
    maxComicInfoBytes: positiveInt(
      'maxComicInfoBytes',
      overrides.maxComicInfoBytes ?? Math.min(readerLimits.maxManifestBytes, CBZ_DEFAULT_COMICINFO_BYTES),
    ),
    maxMetadataStringLength: positiveInt('maxMetadataStringLength', readerLimits.maxMetadataStringLength),
    maxMetadataArrayLength: positiveInt('maxMetadataArrayLength', readerLimits.maxMetadataArrayLength),
    maxManifestBytes,
    raster: resolveRasterLimits(overrides.raster ?? {}),
  }
}
