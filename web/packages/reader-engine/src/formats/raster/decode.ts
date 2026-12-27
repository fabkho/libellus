/**
 * Bounded decoded-image lease and budget manager for raster pages.
 *
 * The manager probes signature/dimensions first and only then invokes the browser decoder
 * (`createImageBitmap`) with an explicit `imageOrientation: 'none'` request. Active leases are
 * capped by count and aggregate RGBA backing bytes; release/cancel/close close every `ImageBitmap`
 * deterministically and are idempotent.
 */
import type { ReaderError } from '../../types'
import { awaitRasterAbort, isRasterError, rasterError } from './errors'
import { DEFAULT_RASTER_LIMITS, checkRasterAbort, resolveRasterLimits, type RasterLimits } from './limits'
import {
  assertRasterProbeFits,
  isRasterSource,
  probeRasterImage,
  type RasterProbe,
  type RasterSource,
} from './probe'

export interface RasterDecodeRuntime {
  createImageBitmap(blob: Blob, options: ImageBitmapOptions): Promise<ImageBitmap>
}

/** Default browser decoder seam: `createImageBitmap` only; never HTML/SVG/image elements. */
export function createBrowserRasterDecodeRuntime(): RasterDecodeRuntime {
  return {
    createImageBitmap(blob, options) {
      const fn = (globalThis as { createImageBitmap?: (blob: Blob, options?: ImageBitmapOptions) => Promise<ImageBitmap> })
        .createImageBitmap
      if (typeof fn !== 'function') return Promise.reject(rasterError('unavailable', 'no-decoder'))
      try {
        return Promise.resolve(fn.call(globalThis, blob, options))
      } catch (error) {
        return Promise.reject(error)
      }
    },
  }
}

export interface RasterDecodeLease {
  readonly id: number
  readonly probe: RasterProbe
  /** Upright display dimensions after applying `orientation` to `bitmap`. */
  readonly width: number
  readonly height: number
  /** Actual decoded bitmap dimensions (coded, unless the decoder applied orientation). */
  readonly intrinsicWidth: number
  readonly intrinsicHeight: number
  /** Orientation still to apply to `bitmap` (1 when the decoder already returned it upright). */
  readonly orientation: RasterProbe['orientation']
  readonly format: RasterProbe['format']
  readonly mimeType: RasterProbe['mimeType']
  readonly bitmap: ImageBitmap
  /** Budget bytes charged to the manager (`probe.decodedBytes`). */
  readonly byteSize: number
  readonly limits: RasterLimits
  readonly released: boolean
  /** Idempotent: closes the bitmap and returns its bytes/slot. */
  release(): void
  /** Idempotent: same cleanup as release. */
  cancel(): void
}

export interface RasterDecodeOptions {
  readonly signal?: AbortSignal
  /** Optional already-validated probe for the same source bytes. */
  readonly probe?: RasterProbe
  readonly runtime?: RasterDecodeRuntime
}

export interface RasterDecodeManagerOptions {
  readonly limits?: Partial<RasterLimits>
  readonly runtime?: RasterDecodeRuntime
}

export interface RasterDecodeManagerStats {
  readonly activeCount: number
  readonly activeBytes: number
  readonly maxActiveDecodes: number
  readonly maxDecodedBytes: number
}

export interface RasterDecodeManager {
  readonly limits: RasterLimits
  readonly activeCount: number
  readonly activeBytes: number
  readonly stats: RasterDecodeManagerStats
  decode(source: RasterSource, options?: RasterDecodeOptions): Promise<RasterDecodeLease>
  /** Cancel in-flight decodes and release every active lease. */
  close(): void
}

type SlotState = 'decoding' | 'active' | 'released'

interface DecodeSlot {
  readonly id: number
  readonly probe: RasterProbe
  readonly byteSize: number
  readonly controller: AbortController
  state: SlotState
  bitmap?: ImageBitmap
  detachCaller?: () => void
}

function closeBitmap(bitmap: ImageBitmap | undefined): void {
  if (!bitmap) return
  const candidate = bitmap as unknown as { close?: () => void }
  if (typeof candidate.close !== 'function') return
  try {
    candidate.close()
  } catch {
    // A closing bitmap is best-effort cleanup; never surface a second failure.
  }
}

function sourceSize(source: RasterSource): number | undefined {
  if (source instanceof Uint8Array) return source.length
  if (!isRasterSource(source)) return undefined
  const size = source.size
  return Number.isFinite(size) && Number.isInteger(size) && size >= 0 ? size : undefined
}

async function readEncodedBytes(
  source: RasterSource,
  limits: RasterLimits,
  signal: AbortSignal,
): Promise<Uint8Array> {
  checkRasterAbort(signal)
  if (source instanceof Uint8Array) {
    if (source.length > limits.maxImageBytes) throw rasterError('too_large', 'encoded-bytes')
    if (source.length === 0) throw rasterError('corrupt', 'empty')
    return source
  }
  if (!isRasterSource(source)) throw rasterError('unavailable', 'input')
  const size = sourceSize(source)
  if (size === undefined) throw rasterError('unavailable', 'source-size')
  if (size === 0) throw rasterError('corrupt', 'empty')
  if (size > limits.maxImageBytes) throw rasterError('too_large', 'encoded-bytes')
  let bytes: Uint8Array
  try {
    bytes = await awaitRasterAbort(
      Promise.resolve().then(() => source.slice(0, size, signal)),
      signal,
    )
  } catch (error) {
    if (isRasterError(error)) throw error
    if (signal.aborted) throw rasterError('canceled', 'aborted')
    if (error instanceof Error && error.name === 'AbortError') throw rasterError('canceled', 'aborted')
    throw rasterError('unavailable', 'image-read')
  }
  checkRasterAbort(signal)
  if (!(bytes instanceof Uint8Array)) throw rasterError('unavailable', 'image-read')
  if (bytes.length !== size) throw rasterError('corrupt', 'short-read')
  return bytes
}

function waitForBitmap(promise: Promise<ImageBitmap>, signal: AbortSignal): Promise<ImageBitmap> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      promise.then(
        (bitmap) => closeBitmap(bitmap),
        () => undefined,
      )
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
      (bitmap) => {
        if (settled) {
          closeBitmap(bitmap)
          return
        }
        settled = true
        signal.removeEventListener('abort', onAbort)
        resolve(bitmap)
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

function validateDecodedBitmap(bitmap: ImageBitmap, probe: RasterProbe, limits: RasterLimits): void {
  const width = bitmap.width
  const height = bitmap.height
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw rasterError('corrupt', 'decoded-dimensions')
  }
  if (width > limits.maxSourceSide || height > limits.maxSourceSide) {
    throw rasterError('too_large', 'decoded-side')
  }
  if (width * height > limits.maxSourcePixels) throw rasterError('too_large', 'decoded-pixels')
  const coded = width === probe.width && height === probe.height
  const upright = width === probe.uprightWidth && height === probe.uprightHeight
  if (!coded && !upright) throw rasterError('corrupt', 'decoded-dimensions')
}

/** Create a bounded decode manager. Limits are resolved once and shared with every lease. */
export function createRasterDecodeManager(options: RasterDecodeManagerOptions = {}): RasterDecodeManager {
  const limits = options.limits ? resolveRasterLimits(options.limits) : DEFAULT_RASTER_LIMITS
  const defaultRuntime = options.runtime ?? createBrowserRasterDecodeRuntime()
  const slots = new Map<number, DecodeSlot>()
  let nextId = 1
  let activeCount = 0
  let activeBytes = 0
  let closed = false

  const stats: RasterDecodeManagerStats = {
    get activeCount() {
      return activeCount
    },
    get activeBytes() {
      return activeBytes
    },
    get maxActiveDecodes() {
      return limits.maxActiveDecodes
    },
    get maxDecodedBytes() {
      return limits.maxDecodedBytes
    },
  }

  function releaseSlot(slot: DecodeSlot): void {
    if (slot.state === 'released') return
    slot.state = 'released'
    slots.delete(slot.id)
    activeCount -= 1
    activeBytes -= slot.byteSize
    if (activeCount < 0) activeCount = 0
    if (activeBytes < 0) activeBytes = 0
    slot.detachCaller?.()
    slot.detachCaller = undefined
    if (slot.bitmap) {
      closeBitmap(slot.bitmap)
      slot.bitmap = undefined
    }
    if (!slot.controller.signal.aborted) slot.controller.abort()
  }

  function reserve(probe: RasterProbe): DecodeSlot {
    if (closed) throw rasterError('canceled', 'manager-closed')
    if (activeCount >= limits.maxActiveDecodes) throw rasterError('busy', 'decode-slots')
    if (probe.decodedBytes > limits.maxDecodedBytes || activeBytes + probe.decodedBytes > limits.maxDecodedBytes) {
      throw rasterError('too_large', 'decoded-budget')
    }
    const slot: DecodeSlot = {
      id: nextId,
      probe,
      byteSize: probe.decodedBytes,
      controller: new AbortController(),
      state: 'decoding',
    }
    nextId += 1
    slots.set(slot.id, slot)
    activeCount += 1
    activeBytes += slot.byteSize
    return slot
  }

  function makeLease(slot: DecodeSlot): RasterDecodeLease {
    const probe = slot.probe
    const bitmap = slot.bitmap!
    const coded = bitmap.width === probe.width && bitmap.height === probe.height
    const orientation = coded ? probe.orientation : 1
    let released = false
    const dispose = () => {
      if (released) return
      released = true
      releaseSlot(slot)
    }
    return {
      id: slot.id,
      probe,
      width: probe.uprightWidth,
      height: probe.uprightHeight,
      intrinsicWidth: bitmap.width,
      intrinsicHeight: bitmap.height,
      orientation,
      format: probe.format,
      mimeType: probe.mimeType,
      bitmap,
      byteSize: slot.byteSize,
      limits,
      get released() {
        return released || slot.state === 'released'
      },
      release: dispose,
      cancel: dispose,
    }
  }

  async function decode(source: RasterSource, decodeOptions: RasterDecodeOptions = {}): Promise<RasterDecodeLease> {
    const signal = decodeOptions.signal
    if (closed) throw rasterError('canceled', 'manager-closed')
    checkRasterAbort(signal)
    if (!isRasterSource(source)) throw rasterError('unavailable', 'input')

    let probe: RasterProbe
    if (decodeOptions.probe) {
      probe = decodeOptions.probe
      assertRasterProbeFits(probe, limits)
      const size = sourceSize(source)
      if (size === undefined) throw rasterError('unavailable', 'source-size')
      if (size !== probe.encodedBytes) throw rasterError('corrupt', 'probe-size')
    } else {
      probe = await probeRasterImage(source, { limits, signal })
    }
    if (closed || signal?.aborted) throw rasterError('canceled', 'aborted')

    const slot = reserve(probe)
    const runtime = decodeOptions.runtime ?? defaultRuntime
    const onCallerAbort = () => slot.controller.abort()
    if (signal) {
      if (signal.aborted) slot.controller.abort()
      else {
        signal.addEventListener('abort', onCallerAbort, { once: true })
        slot.detachCaller = () => signal.removeEventListener('abort', onCallerAbort)
      }
    }

    try {
      const signalForDecode = slot.controller.signal
      const encoded = await readEncodedBytes(source, limits, signalForDecode)
      if (slot.state !== 'decoding' || closed || signal?.aborted || signalForDecode.aborted) {
        throw rasterError('canceled', 'aborted')
      }
      // Browser decode only after signature, dimensions and all budgets passed above.
      const blob = new Blob([encoded as BlobPart], { type: probe.mimeType })
      const bitmapPromise = Promise.resolve().then(() => runtime.createImageBitmap(blob, { imageOrientation: 'none' }))
      const bitmap = await waitForBitmap(bitmapPromise, signalForDecode)
      if (slot.state !== 'decoding' || closed || signal?.aborted || signalForDecode.aborted) {
        closeBitmap(bitmap)
        throw rasterError('canceled', 'aborted')
      }
      try {
        validateDecodedBitmap(bitmap, probe, limits)
      } catch (error) {
        closeBitmap(bitmap)
        throw error
      }
      slot.bitmap = bitmap
      slot.state = 'active'
      slot.detachCaller?.()
      slot.detachCaller = undefined
      return makeLease(slot)
    } catch (error) {
      const cancelled = closed || Boolean(signal?.aborted) || slot.state === 'released' || slot.controller.signal.aborted
      if (slot.state !== 'released') releaseSlot(slot)
      if (cancelled) throw rasterError('canceled', 'aborted')
      if (isRasterError(error)) throw error as ReaderError
      if (error instanceof Error && error.name === 'AbortError') throw rasterError('canceled', 'aborted')
      throw rasterError('corrupt', 'decode')
    }
  }

  function close(): void {
    if (closed) return
    closed = true
    for (const slot of Array.from(slots.values())) releaseSlot(slot)
  }

  return {
    limits,
    get activeCount() {
      return activeCount
    },
    get activeBytes() {
      return activeBytes
    },
    stats,
    decode,
    close,
  }
}

/**
 * Convenience one-shot decode: creates an internal manager and returns the lease.
 * Callers decoding more than one page should keep one `RasterDecodeManager`.
 */
export async function decodeRasterImage(
  source: RasterSource,
  options: RasterDecodeOptions & { limits?: Partial<RasterLimits> } = {},
): Promise<RasterDecodeLease> {
  const manager = createRasterDecodeManager({
    limits: options.limits,
    runtime: options.runtime,
  })
  return manager.decode(source, options)
}
