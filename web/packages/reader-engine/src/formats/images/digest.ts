/**
 * Ordered-manifest framing for local copy identity (F2, consumed by D1/I2).
 *
 * The adapter never hashes or persists bytes. It exposes a deterministic byte framing of the
 * ordered manifest (version, orderVersion, page count and length-prefixed opaque handles, in page
 * order) so the storage layer can hash ordered manifest plus staged page bytes with unambiguous
 * framing. No raw filename hints, history or storage paths enter this frame.
 */
import type { DocumentManifest, ReaderError, SourcePageHandle } from '../../types'
import { rasterError } from '../raster/errors'

const FRAME_MAGIC = 'libellus.image-set.order.v1\0'
const MAX_HANDLE_BYTES = 4096
const encoder = new TextEncoder()

function u32be(value: number): number[] {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]
}

function validateHandle(handle: unknown): SourcePageHandle {
  if (typeof handle !== 'string' || handle.length === 0) throw rasterError('unsupported', 'page-handle')
  const bytes = encoder.encode(handle)
  if (bytes.length > MAX_HANDLE_BYTES) throw rasterError('too_large', 'page-handle')
  return handle
}

/** Return the ordered opaque page handles from an image-set manifest (refuses partial/duplicate data). */
export function orderedImageHandles(manifest: DocumentManifest): SourcePageHandle[] {
  if (!manifest || manifest.format !== 'images') throw rasterError('unsupported', 'not-image-set')
  if (manifest.version !== 1) throw rasterError('unsupported', 'manifest-version')
  if (!Number.isInteger(manifest.orderVersion) || manifest.orderVersion <= 0) {
    throw rasterError('unsupported', 'order-version')
  }
  const pageCount = manifest.pageCount
  if (!Number.isInteger(pageCount) || pageCount <= 0) throw rasterError('unsupported', 'page-count')
  const pages = manifest.pages
  if (!Array.isArray(pages) || pages.length !== pageCount) throw rasterError('unsupported', 'manifest-pages')
  const handles: SourcePageHandle[] = []
  const seen = new Set<string>()
  for (let ordinal = 0; ordinal < pageCount; ordinal += 1) {
    const page = pages[ordinal]
    if (!page || page.ordinal !== ordinal) throw rasterError('corrupt', 'page-order')
    const handle = validateHandle(page.handle)
    if (seen.has(handle)) throw rasterError('conflict', 'duplicate-handle')
    seen.add(handle)
    handles.push(handle)
  }
  return handles
}

/**
 * Deterministic framing bytes: magic string, orderVersion, pageCount, then each ordered handle as
 * a 4-byte big-endian UTF-8 byte length followed by its UTF-8 bytes.
 */
export function imageSetOrderFrame(manifest: DocumentManifest): Uint8Array {
  const handles = orderedImageHandles(manifest)
  const magicBytes = encoder.encode(FRAME_MAGIC)
  const parts: Uint8Array[] = []
  let total = magicBytes.length + 4 + 4
  parts.push(magicBytes)
  parts.push(new Uint8Array([...u32be(manifest.orderVersion), ...u32be(handles.length)]))
  for (const handle of handles) {
    const bytes = encoder.encode(handle)
    parts.push(new Uint8Array(u32be(bytes.length)))
    parts.push(bytes)
    total += 4 + bytes.length
  }
  const frame = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    frame.set(part, offset)
    offset += part.length
  }
  return frame
}

// Keep ReaderError type referenced for consumers checking frame errors.
export type ImageSetDigestError = ReaderError
