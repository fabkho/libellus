/**
 * Bounded re-encoded cover generation hook.
 *
 * A cover is drawn from an active decoded lease (never from a URL or markup) into a capped
 * canvas, orientation-corrected, and encoded as JPEG/WebP. The binary output is capped by
 * `maxCoverBytes`; cancellation refuses `canceled`. The decoded lease stays owned by the caller.
 */
import { rasterError } from './errors'
import { DEFAULT_RASTER_LIMITS, checkRasterAbort, resolveRasterLimits, type RasterLimits } from './limits'
import type { RasterDecodeLease } from './decode'
import type { ExifOrientation } from './probe'

export type RasterCoverMimeType = 'image/jpeg' | 'image/webp'

export interface RasterCoverRuntime {
  createCanvas(width: number, height: number): OffscreenCanvas | HTMLCanvasElement
  encode(
    canvas: OffscreenCanvas | HTMLCanvasElement,
    options: { readonly mimeType: RasterCoverMimeType; readonly quality: number },
  ): Promise<Blob>
}

/** Default browser cover runtime: OffscreenCanvas when available, else a detached canvas. */
export function createBrowserRasterCoverRuntime(): RasterCoverRuntime {
  return {
    createCanvas(width, height) {
      if (typeof OffscreenCanvas !== 'undefined' && typeof OffscreenCanvas.prototype.convertToBlob === 'function') {
        return new OffscreenCanvas(width, height)
      }
      if (typeof document !== 'undefined') {
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        return canvas
      }
      throw rasterError('unavailable', 'no-canvas')
    },
    encode(canvas, { mimeType, quality }) {
      const convertible = canvas as unknown as {
        convertToBlob?: (options: { type: string; quality?: number }) => Promise<Blob>
      }
      if (typeof convertible.convertToBlob === 'function') {
        return convertible.convertToBlob({ type: mimeType, quality })
      }
      const htmlCanvas = canvas as HTMLCanvasElement
      if (typeof htmlCanvas.toBlob === 'function') {
        return new Promise<Blob>((resolve, reject) => {
          htmlCanvas.toBlob((blob) => {
            if (blob) resolve(blob)
            else reject(rasterError('render_failed', 'cover-encode'))
          }, mimeType, quality)
        })
      }
      return Promise.reject(rasterError('unavailable', 'no-encoder'))
    },
  }
}

export interface RasterCoverOptions {
  readonly mimeType?: RasterCoverMimeType
  readonly quality?: number
  readonly signal?: AbortSignal
  readonly runtime?: RasterCoverRuntime
  /** Optional per-call limit overrides (merged over the lease's resolved limits). */
  readonly limits?: Partial<RasterLimits>
}

export interface RasterCoverSize {
  readonly width: number
  readonly height: number
  readonly scale: number
}

export interface RasterCover {
  readonly blob: Blob
  readonly width: number
  readonly height: number
  readonly bytes: number
  readonly mimeType: RasterCoverMimeType
}

function mergeLimits(base: RasterLimits, overrides: Partial<RasterLimits> | undefined): RasterLimits {
  if (!overrides) return base
  const merged: Partial<RasterLimits> = { ...base }
  for (const key of Object.keys(overrides) as Array<keyof RasterLimits>) {
    const value = overrides[key]
    if (value !== undefined) merged[key] = value
  }
  return resolveRasterLimits(merged)
}

/** Fit upright dimensions inside the cover side/pixel caps, preserving aspect ratio. */
export function computeRasterCoverSize(
  width: number,
  height: number,
  limits?: Partial<RasterLimits>,
): RasterCoverSize {
  const resolved = limits ? resolveRasterLimits(limits) : DEFAULT_RASTER_LIMITS
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw rasterError('corrupt', 'cover-dimensions')
  }
  const maxSide = resolved.maxCoverSide
  const maxPixels = resolved.maxCoverPixels
  const scale = Math.min(1, maxSide / width, maxSide / height, Math.sqrt(maxPixels / (width * height)))
  let targetWidth = Math.max(1, Math.floor(width * scale))
  let targetHeight = Math.max(1, Math.floor(height * scale))
  while (targetWidth > maxSide) targetWidth -= 1
  while (targetHeight > maxSide) targetHeight -= 1
  while (targetWidth * targetHeight > maxPixels) {
    if (targetWidth >= targetHeight && targetWidth > 1) targetWidth -= 1
    else if (targetHeight > 1) targetHeight -= 1
    else throw rasterError('too_large', 'cover-pixels')
  }
  return { width: targetWidth, height: targetHeight, scale: Math.min(scale, targetWidth / width, targetHeight / height) }
}

/**
 * Canvas transform mapping source bitmap pixels onto the upright cover canvas.
 * `orientation` is what still applies to the decoded bitmap (1 when already upright).
 */
export function rasterOrientationMatrix(
  orientation: ExifOrientation,
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number,
  targetHeight: number,
): readonly [number, number, number, number, number, number] {
  const swap = orientation >= 5 && orientation <= 8
  // For orientations 5-8 the upright width comes from the source height and vice versa.
  const scaleX = targetWidth / (swap ? sourceHeight : sourceWidth)
  const scaleY = targetHeight / (swap ? sourceWidth : sourceHeight)
  switch (orientation) {
    case 1:
      return [scaleX, 0, 0, scaleY, 0, 0]
    case 2:
      return [-scaleX, 0, 0, scaleY, targetWidth, 0]
    case 3:
      return [-scaleX, 0, 0, -scaleY, targetWidth, targetHeight]
    case 4:
      return [scaleX, 0, 0, -scaleY, 0, targetHeight]
    case 5:
      return [0, scaleY, scaleX, 0, 0, 0]
    case 6:
      return [0, scaleY, -scaleX, 0, targetWidth, 0]
    case 7:
      return [0, -scaleY, -scaleX, 0, targetWidth, targetHeight]
    case 8:
      return [0, -scaleY, scaleX, 0, 0, targetHeight]
  }
}

function waitForBlob(promise: Promise<Blob>, signal: AbortSignal | undefined): Promise<Blob> {
  if (!signal) return promise
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      promise.catch(() => undefined)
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
      (blob) => {
        if (settled) return
        settled = true
        signal.removeEventListener('abort', onAbort)
        resolve(blob)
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

/** Generate a bounded, re-encoded cover from an active decoded lease. */
export async function createRasterCover(lease: RasterDecodeLease, options: RasterCoverOptions = {}): Promise<RasterCover> {
  checkRasterAbort(options.signal)
  if (lease.released) throw rasterError('canceled', 'lease-released')
  const mimeType = options.mimeType ?? 'image/webp'
  if (mimeType !== 'image/jpeg' && mimeType !== 'image/webp') {
    throw new RangeError(`invalid cover mime type: ${String(mimeType)}`)
  }
  const quality = options.quality ?? 0.82
  if (!Number.isFinite(quality) || quality <= 0 || quality > 1) throw new RangeError('invalid cover quality')
  const limits = mergeLimits(lease.limits, options.limits)
  const size = computeRasterCoverSize(lease.width, lease.height, limits)
  const runtime = options.runtime ?? createBrowserRasterCoverRuntime()
  const bitmap = lease.bitmap
  if (!bitmap) throw rasterError('unavailable', 'no-bitmap')

  const canvas = runtime.createCanvas(size.width, size.height)
  const context = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
  if (!context) throw rasterError('render_failed', 'cover-context')
  const [a, b, c, d, e, f] = rasterOrientationMatrix(
    lease.orientation,
    bitmap.width,
    bitmap.height,
    size.width,
    size.height,
  )
  context.setTransform(a, b, c, d, e, f)
  context.drawImage(bitmap, 0, 0, bitmap.width, bitmap.height)
  checkRasterAbort(options.signal)

  let blob: Blob
  try {
    blob = await waitForBlob(runtime.encode(canvas, { mimeType, quality }), options.signal)
  } catch (error) {
    if (error instanceof Error && (error as { code?: unknown }).code === 'canceled') throw error
    throw error instanceof Error && error.name === 'ReaderError' ? error : rasterError('render_failed', 'cover-encode')
  }
  checkRasterAbort(options.signal)
  if (lease.released) throw rasterError('canceled', 'lease-released')
  if (!blob || typeof blob.size !== 'number' || blob.size <= 0) throw rasterError('render_failed', 'cover-empty')
  if (blob.size > limits.maxCoverBytes) throw rasterError('too_large', 'cover-bytes')
  return { blob, width: size.width, height: size.height, bytes: blob.size, mimeType }
}
