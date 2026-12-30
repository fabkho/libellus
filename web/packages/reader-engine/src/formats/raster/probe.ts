/**
 * Bounded header/signature probe for static JPEG, PNG and WebP raster pages.
 *
 * Only bytes read here are inspected; nothing is rendered, fetched or parsed as markup.
 * Every read is capped by the caller's `RasterLimits` (encoded bytes and header prefix).
 * SVG, HTML, GIF, animation, vector and unknown containers are refused with typed C1 errors.
 */
import type { LocalBytes, ReaderErrorCode } from '../../types'
import { awaitRasterAbort, isRasterError, mapRasterFailure, rasterError } from './errors'
import { DEFAULT_RASTER_LIMITS, resolveRasterLimits, type RasterLimits } from './limits'

export type RasterFormat = 'jpeg' | 'png' | 'webp'
export type RasterMimeType = 'image/jpeg' | 'image/png' | 'image/webp'
export type ExifOrientation = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8

export type RasterProbe = {
  readonly format: RasterFormat
  readonly mimeType: RasterMimeType
  /** Encoded byte size of the whole image (not just the header prefix). */
  readonly encodedBytes: number
  /** Coded (pre-orientation) width in pixels. */
  readonly width: number
  /** Coded (pre-orientation) height in pixels. */
  readonly height: number
  /** EXIF orientation for JPEG (1 when absent/unreadable); always 1 for PNG/WebP. */
  readonly orientation: ExifOrientation
  /** Width after applying orientation (what a reader should display upright). */
  readonly uprightWidth: number
  /** Height after applying orientation. */
  readonly uprightHeight: number
  readonly pixels: number
  /** Budget bytes for the decoded RGBA backing store (pixels * 4). */
  readonly decodedBytes: number
}

export type RasterProbeOptions = {
  /** Resolved or partial raster limits; resolved over provisional defaults. */
  readonly limits?: Partial<RasterLimits>
  readonly signal?: AbortSignal
}

export type RasterSource = LocalBytes | Uint8Array

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const
const RIFF_PREFIX = [0x52, 0x49, 0x46, 0x46] as const // RIFF
const WEBP_MAGIC = [0x57, 0x45, 0x42, 0x50] as const // WEBP
const JPEG_SOF_ALLOWED = new Set([0xc0, 0xc1, 0xc2])
const JPEG_SOF_ALL = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
])

function limitsFrom(options: RasterProbeOptions | undefined): RasterLimits {
  return options?.limits ? resolveRasterLimits(options.limits) : DEFAULT_RASTER_LIMITS
}

function checkAbort(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw rasterError('canceled', 'aborted')
}

function isUint8Array(value: unknown): value is Uint8Array {
  return value instanceof Uint8Array
}

export function isRasterSource(value: unknown): value is RasterSource {
  if (isUint8Array(value)) return true
  if (!value || typeof value !== 'object') return false
  const candidate = value as { size?: unknown; slice?: unknown; kind?: unknown }
  return candidate.kind !== 'image-set' && typeof candidate.size === 'number' && typeof candidate.slice === 'function'
}

function bytesEqualPrefix(bytes: Uint8Array, signature: readonly number[]): boolean {
  if (bytes.length < signature.length) return false
  for (let i = 0; i < signature.length; i += 1) {
    if (bytes[i] !== signature[i]) return false
  }
  return true
}

function isPrefixOf(bytes: Uint8Array, signature: readonly number[]): boolean {
  if (bytes.length > signature.length) return false
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] !== signature[i]) return false
  }
  return true
}

function u16be(bytes: Uint8Array, offset: number): number {
  return (((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0)) >>> 0
}

function u32be(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] ?? 0) << 24) | ((bytes[offset + 1] ?? 0) << 16) | ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0)) >>> 0
  )
}

function u16le(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8)) >>> 0
}

function u32le(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8) | ((bytes[offset + 2] ?? 0) << 16) | ((bytes[offset + 3] ?? 0) << 24)) >>> 0
  )
}

function u24le(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8) | ((bytes[offset + 2] ?? 0) << 16)) >>> 0
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let text = ''
  for (let i = 0; i < length; i += 1) text += String.fromCharCode(bytes[offset + i] ?? 0)
  return text
}

/**
 * Reader over the bounded prefix. `totalSize` is the declared full image size; `complete` is true
 * only when `bytes` holds the whole image. Short buffers in source mode mean the header prefix
 * bound was hit (refuse `too_large`); in complete mode short reads mean truncation (`corrupt`).
 */
class BoundedBytes {
  constructor(
    readonly bytes: Uint8Array,
    readonly totalSize: number,
    readonly complete: boolean,
  ) {}

  require(end: number, detail: string): void {
    if (end > this.totalSize) throw rasterError('corrupt', detail)
    if (end > this.bytes.length) throw rasterError('too_large', 'header-bound')
  }

}

function checkDimensions(width: number, height: number, limits: RasterLimits): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw rasterError('corrupt', 'image-dimensions')
  }
  if (width > limits.maxSourceSide || height > limits.maxSourceSide) {
    throw rasterError('too_large', 'source-side')
  }
  const pixels = width * height
  if (!Number.isFinite(pixels) || pixels > limits.maxSourcePixels) {
    throw rasterError('too_large', 'source-pixels')
  }
}

function buildProbe(
  format: RasterFormat,
  mimeType: RasterMimeType,
  width: number,
  height: number,
  orientation: ExifOrientation,
  encodedBytes: number,
  limits: RasterLimits,
): RasterProbe {
  checkDimensions(width, height, limits)
  const uprightWidth = orientation >= 5 && orientation <= 8 ? height : width
  const uprightHeight = orientation >= 5 && orientation <= 8 ? width : height
  const pixels = width * height
  const decodedBytes = pixels * 4
  return {
    format,
    mimeType,
    encodedBytes,
    width,
    height,
    orientation,
    uprightWidth,
    uprightHeight,
    pixels,
    decodedBytes,
  }
}

// ---------------------------------------------------------------------------
// JPEG
// ---------------------------------------------------------------------------

function parseExifOrientation(view: BoundedBytes, start: number, end: number): ExifOrientation {
  // Malformed or oversized EXIF metadata is ignored (orientation 1), never a decode decision.
  if (end - start < 8) return 1
  const bytes = view.bytes
  const little = bytes[start] === 0x49 && bytes[start + 1] === 0x49
  const big = bytes[start] === 0x4d && bytes[start + 1] === 0x4d
  if (!little && !big) return 1
  const read16 = (offset: number) => (little ? u16le(bytes, offset) : u16be(bytes, offset))
  const read32 = (offset: number) => (little ? u32le(bytes, offset) : u32be(bytes, offset))
  if (read16(start + 2) !== 0x2a) return 1
  const ifdOffset = read32(start + 4)
  const ifd = start + ifdOffset
  if (ifd < start || ifd + 2 > end) return 1
  const count = read16(ifd)
  const boundedCount = Math.min(count, 512)
  let entry = ifd + 2
  for (let i = 0; i < boundedCount && entry + 12 <= end; i += 1, entry += 12) {
    if (read16(entry) !== 0x0112) continue
    const type = read16(entry + 2)
    const valueCount = read32(entry + 4)
    if (type !== 3 || valueCount !== 1) return 1
    const value = read16(entry + 8)
    if (value >= 1 && value <= 8) return value as ExifOrientation
    return 1
  }
  return 1
}

function parseJpeg(view: BoundedBytes, limits: RasterLimits): RasterProbe {
  const bytes = view.bytes
  let position = 2
  let orientation: ExifOrientation = 1
  let width = 0
  let height = 0
  let sawFrame = false
  let sawScan = false

  while (position < view.totalSize) {
    view.require(position + 1, 'jpeg-truncated')
    if (bytes[position] !== 0xff) throw rasterError('corrupt', 'jpeg-marker')
    while (position < view.totalSize && position < bytes.length && bytes[position] === 0xff) position += 1
    view.require(position + 1, 'jpeg-truncated')
    const marker = bytes[position]
    if (marker === undefined) throw rasterError('corrupt', 'jpeg-marker')
    position += 1
    if (marker === 0x00) throw rasterError('corrupt', 'jpeg-marker')
    if (marker === 0xd9) {
      if (!sawFrame || !sawScan) throw rasterError('corrupt', 'jpeg-truncated')
      break
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue
    if (marker === 0xd8) throw rasterError('corrupt', 'jpeg-marker')

    view.require(position + 2, 'jpeg-truncated')
    const length = u16be(bytes, position)
    if (length < 2) throw rasterError('corrupt', 'jpeg-segment')
    const dataStart = position + 2
    const segmentEnd = position + length
    if (segmentEnd > view.totalSize) throw rasterError('corrupt', 'jpeg-truncated')

    if (JPEG_SOF_ALL.has(marker)) {
      if (!JPEG_SOF_ALLOWED.has(marker)) throw rasterError('unsupported', 'jpeg-frame')
      if (sawFrame) throw rasterError('corrupt', 'jpeg-frame')
      if (length < 8) throw rasterError('corrupt', 'jpeg-frame')
      view.require(dataStart + 6, 'jpeg-truncated')
      const precision = bytes[dataStart] ?? 0
      if (precision !== 8) throw rasterError('unsupported', 'jpeg-precision')
      height = u16be(bytes, dataStart + 1)
      width = u16be(bytes, dataStart + 3)
      const components = bytes[dataStart + 5] ?? 0
      if (components < 1 || components > 4) throw rasterError('corrupt', 'jpeg-frame')
      if (width === 0 || height === 0) throw rasterError('unsupported', 'jpeg-dnl')
      checkDimensions(width, height, limits)
      sawFrame = true
    } else if (marker === 0xe1) {
      // APP1 EXIF: only parsed within the bounded header prefix.
      if (dataStart + 6 <= view.bytes.length && ascii(bytes, dataStart, 6) === 'Exif\0\0') {
        view.require(segmentEnd, 'header-bound')
        orientation = parseExifOrientation(view, dataStart + 6, segmentEnd)
      }
    }

    position = segmentEnd
    if (marker === 0xda) {
      if (!sawFrame) throw rasterError('corrupt', 'jpeg-no-frame')
      sawScan = true
      break
    }
  }

  if (!sawFrame || !sawScan) throw rasterError('corrupt', 'jpeg-truncated')
  if (view.complete) {
    // Require an EOI marker near the end; a header-valid file cut inside scan data refuses.
    const tailStart = Math.max(0, view.bytes.length - 64)
    let foundEoi = false
    for (let i = view.bytes.length - 2; i >= tailStart; i -= 1) {
      if (view.bytes[i] === 0xff && view.bytes[i + 1] === 0xd9) {
        foundEoi = true
        break
      }
    }
    if (!foundEoi) throw rasterError('corrupt', 'jpeg-truncated')
  }
  return buildProbe('jpeg', 'image/jpeg', width, height, orientation, view.totalSize, limits)
}

// ---------------------------------------------------------------------------
// PNG (static; APNG refused)
// ---------------------------------------------------------------------------

const PNG_CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function pngCrc32(bytes: Uint8Array, start: number, end: number): number {
  let crc = 0xffffffff
  for (let i = start; i < end; i += 1) {
    crc = (PNG_CRC_TABLE[(crc ^ (bytes[i] ?? 0)) & 0xff] ?? 0) ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function validPngColorDepth(colorType: number, bitDepth: number): boolean {
  switch (colorType) {
    case 0:
      return bitDepth === 1 || bitDepth === 2 || bitDepth === 4 || bitDepth === 8 || bitDepth === 16
    case 2:
      return bitDepth === 8 || bitDepth === 16
    case 3:
      return bitDepth === 1 || bitDepth === 2 || bitDepth === 4 || bitDepth === 8
    case 4:
      return bitDepth === 8 || bitDepth === 16
    case 6:
      return bitDepth === 8 || bitDepth === 16
    default:
      return false
  }
}

function parsePng(view: BoundedBytes, limits: RasterLimits): RasterProbe {
  const bytes = view.bytes
  let position: number = PNG_SIGNATURE.length
  let width = 0
  let height = 0
  let sawHeader = false
  let sawData = false

  while (position < view.totalSize) {
    view.require(position + 8, 'png-truncated')
    const length = u32be(bytes, position)
    const type = ascii(bytes, position + 4, 4)
    const dataStart = position + 8
    const dataEnd = dataStart + length
    const chunkEnd = dataEnd + 4
    if (dataEnd > view.totalSize || chunkEnd > view.totalSize) throw rasterError('corrupt', 'png-truncated')
    if (!sawHeader && type !== 'IHDR') throw rasterError('corrupt', 'png-order')
    if (type === 'IHDR') {
      if (sawHeader || position !== PNG_SIGNATURE.length) throw rasterError('corrupt', 'png-header')
      if (length !== 13) throw rasterError('corrupt', 'png-header')
      view.require(dataEnd + 4, 'png-header')
      width = u32be(bytes, dataStart)
      height = u32be(bytes, dataStart + 4)
      const bitDepth = bytes[dataStart + 8] ?? 0
      const colorType = bytes[dataStart + 9] ?? 0
      const compression = bytes[dataStart + 10] ?? 0
      const filter = bytes[dataStart + 11] ?? 0
      const interlace = bytes[dataStart + 12] ?? 0
      if (width === 0 || height === 0) throw rasterError('corrupt', 'png-dimensions')
      if (!validPngColorDepth(colorType, bitDepth) || compression !== 0 || filter !== 0 || interlace > 1) {
        throw rasterError('corrupt', 'png-header')
      }
      const expectedCrc = u32be(bytes, dataEnd)
      const actualCrc = pngCrc32(bytes, position + 4, dataEnd)
      if (expectedCrc !== actualCrc) throw rasterError('corrupt', 'png-crc')
      checkDimensions(width, height, limits)
      sawHeader = true
    } else if (type === 'acTL' || type === 'fcTL' || type === 'fdAT') {
      throw rasterError('unsupported', 'animated')
    } else if (type === 'IDAT') {
      sawData = true
    } else if (type === 'IEND') {
      if (!sawHeader || !sawData || length !== 0) throw rasterError('corrupt', 'png-end')
      if (view.complete && chunkEnd !== view.totalSize) throw rasterError('corrupt', 'png-trailing')
      position = chunkEnd
      if (view.complete) return buildProbe('png', 'image/png', width, height, 1, view.totalSize, limits)
      break
    }
    position = chunkEnd
    if (sawData && !view.complete) {
      // ACtl/fcTL must precede IDAT; anything after IDAT is not needed for a header probe.
      break
    }
  }

  if (!sawHeader || !sawData) throw rasterError('corrupt', 'png-truncated')
  if (view.complete && position !== view.totalSize) throw rasterError('corrupt', 'png-truncated')
  return buildProbe('png', 'image/png', width, height, 1, view.totalSize, limits)
}

// ---------------------------------------------------------------------------
// WebP (static VP8 / VP8L / VP8X extended without animation)
// ---------------------------------------------------------------------------

function parseWebp(view: BoundedBytes, limits: RasterLimits): RasterProbe {
  const bytes = view.bytes
  if (bytes.length < 12) throw rasterError('corrupt', 'webp-header')
  const riffSize = u32le(bytes, 4)
  if (riffSize < 4) throw rasterError('corrupt', 'webp-header')
  const declaredEnd = riffSize + 8
  if (declaredEnd > view.totalSize) throw rasterError('corrupt', 'webp-truncated')
  if (view.complete && declaredEnd !== view.totalSize) throw rasterError('corrupt', 'webp-trailing')

  let position = 12
  let width = 0
  let height = 0
  let sawExtended = false
  let sawImage = false

  while (position < declaredEnd && position < view.totalSize) {
    if (position + 8 > view.totalSize) throw rasterError('corrupt', 'webp-truncated')
    view.require(position + 8, 'webp-header')
    const fourcc = ascii(bytes, position, 4)
    const size = u32le(bytes, position + 4)
    const dataStart = position + 8
    const dataEnd = dataStart + size
    const chunkEnd = dataEnd + (size & 1)
    if (dataEnd > declaredEnd || chunkEnd > declaredEnd) throw rasterError('corrupt', 'webp-truncated')

    if (fourcc === 'ANIM' || fourcc === 'ANMF') throw rasterError('unsupported', 'animated')
    if (fourcc === 'VP8X') {
      if (size < 10) throw rasterError('corrupt', 'webp-header')
      view.require(dataStart + 10, 'webp-header')
      const flags = bytes[dataStart] ?? 0
      if ((flags & 0x02) !== 0) throw rasterError('unsupported', 'animated')
      width = 1 + u24le(bytes, dataStart + 4)
      height = 1 + u24le(bytes, dataStart + 7)
      checkDimensions(width, height, limits)
      sawExtended = true
    } else if (fourcc === 'VP8 ') {
      if (size < 10) throw rasterError('corrupt', 'webp-header')
      view.require(dataStart + 10, 'webp-header')
      const frameTag = u24le(bytes, dataStart)
      if ((frameTag & 0x01) !== 0) throw rasterError('corrupt', 'webp-frame')
      if (bytes[dataStart + 3] !== 0x9d || bytes[dataStart + 4] !== 0x01 || bytes[dataStart + 5] !== 0x2a) {
        throw rasterError('corrupt', 'webp-frame')
      }
      const codedWidth = u16le(bytes, dataStart + 6) & 0x3fff
      const codedHeight = u16le(bytes, dataStart + 8) & 0x3fff
      if (!sawExtended) {
        width = codedWidth
        height = codedHeight
        checkDimensions(width, height, limits)
      }
      sawImage = true
    } else if (fourcc === 'VP8L') {
      if (size < 5) throw rasterError('corrupt', 'webp-header')
      view.require(dataStart + 5, 'webp-header')
      if (bytes[dataStart] !== 0x2f) throw rasterError('corrupt', 'webp-frame')
      const bits = u32le(bytes, dataStart + 1)
      const codedWidth = 1 + (bits & 0x3fff)
      const codedHeight = 1 + ((bits >>> 14) & 0x3fff)
      if (!sawExtended) {
        width = codedWidth
        height = codedHeight
        checkDimensions(width, height, limits)
      }
      sawImage = true
    }

    position = chunkEnd
    if (sawImage && !view.complete) break
  }

  if (!sawImage || width <= 0 || height <= 0) throw rasterError('corrupt', 'webp-truncated')
  if (view.complete && position !== declaredEnd) throw rasterError('corrupt', 'webp-truncated')
  return buildProbe('webp', 'image/webp', width, height, 1, view.totalSize, limits)
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

function parseHeader(
  bytes: Uint8Array,
  totalSize: number,
  complete: boolean,
  limits: RasterLimits,
): RasterProbe {
  if (totalSize <= 0 || bytes.length === 0) throw rasterError('corrupt', 'empty')
  if (bytes.length < 2) {
    throw rasterError(complete ? 'corrupt' : 'too_large', complete ? 'truncated' : 'header-bound')
  }
  if (bytes.length > totalSize) throw rasterError('corrupt', 'oversized-buffer')
  // Unknown/unsupported formats are refused before any parser sees them.
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    return parseJpeg(new BoundedBytes(bytes, totalSize, complete), limits)
  }
  if (isPrefixOf(bytes, PNG_SIGNATURE)) {
    throw rasterError(complete ? 'corrupt' : 'too_large', complete ? 'png-truncated' : 'header-bound')
  }
  if (bytesEqualPrefix(bytes, PNG_SIGNATURE)) {
    return parsePng(new BoundedBytes(bytes, totalSize, complete), limits)
  }
  if (bytes.length < 4 && isPrefixOf(bytes, RIFF_PREFIX)) {
    throw rasterError(complete ? 'corrupt' : 'too_large', complete ? 'webp-truncated' : 'header-bound')
  }
  if (bytesEqualPrefix(bytes, RIFF_PREFIX)) {
    if (bytes.length < 8) {
      throw rasterError(complete ? 'corrupt' : 'too_large', complete ? 'webp-truncated' : 'header-bound')
    }
    const magicPrefix = isPrefixOf(bytes.slice(8), WEBP_MAGIC)
    const magicFull = bytesEqualPrefix(bytes.slice(8), WEBP_MAGIC)
    if (!magicPrefix && !magicFull) {
      if (bytes.length < 12) {
        throw rasterError(complete ? 'corrupt' : 'too_large', complete ? 'webp-truncated' : 'header-bound')
      }
      throw rasterError('unsupported', 'riff')
    }
    if (bytes.length < 12 || !magicFull) {
      throw rasterError(complete ? 'corrupt' : 'too_large', complete ? 'webp-truncated' : 'header-bound')
    }
    return parseWebp(new BoundedBytes(bytes, totalSize, complete), limits)
  }
  // Never treat XML/HTML/SVG or any other payload as renderable content.
  throw rasterError('unsupported', 'signature')
}

/** Synchronous probe over a complete in-memory image. */
export function probeRasterBytes(bytes: Uint8Array, options: RasterProbeOptions = {}): RasterProbe {
  checkAbort(options.signal)
  if (!isUint8Array(bytes)) throw rasterError('unavailable', 'input')
  const limits = limitsFrom(options)
  if (bytes.length > limits.maxImageBytes) throw rasterError('too_large', 'encoded-bytes')
  if (bytes.length === 0) throw rasterError('corrupt', 'empty')
  if (bytes.length <= limits.maxHeaderBytes) return parseHeader(bytes, bytes.length, true, limits)
  const prefix = bytes.subarray(0, limits.maxHeaderBytes)
  return parseHeader(prefix, bytes.length, false, limits)
}

/**
 * Probe a bounded header prefix from a `LocalBytes` source or an in-memory array.
 * Reads at most `min(size, limits.maxHeaderBytes)` bytes after checking `maxImageBytes`.
 */
export async function probeRasterImage(
  source: RasterSource,
  options: RasterProbeOptions = {},
): Promise<RasterProbe> {
  checkAbort(options.signal)
  const limits = limitsFrom(options)
  if (isUint8Array(source)) return probeRasterBytes(source, { ...options, limits })
  if (!isRasterSource(source)) throw rasterError('unavailable', 'input')
  const size = source.size
  if (!Number.isFinite(size) || !Number.isInteger(size) || size < 0) {
    throw rasterError('unavailable', 'source-size')
  }
  if (size === 0) throw rasterError('corrupt', 'empty')
  if (size > limits.maxImageBytes) throw rasterError('too_large', 'encoded-bytes')
  const headerLength = Math.min(size, limits.maxHeaderBytes)
  let prefix: Uint8Array
  try {
    prefix = await awaitRasterAbort(
      Promise.resolve().then(() => source.slice(0, headerLength, options.signal)),
      options.signal,
    )
  } catch (error) {
    if (isRasterError(error)) throw error
    throw mapRasterFailure(error, options.signal)
  }
  checkAbort(options.signal)
  if (!isUint8Array(prefix)) throw rasterError('unavailable', 'header-read')
  if (prefix.length !== headerLength) throw rasterError('corrupt', 'short-read')
  return parseHeader(prefix, size, headerLength === size, limits)
}

/** Validate that an existing probe fits a (possibly new) limit set. */
export function assertRasterProbeFits(probe: RasterProbe, limits: RasterLimits): void {
  checkDimensions(probe.width, probe.height, limits)
  if (probe.decodedBytes > limits.maxDecodedBytes) throw rasterError('too_large', 'decoded-budget')
}

// Keep error code import referenced for consumers typing against stable codes.
export type RasterErrorCode = ReaderErrorCode
