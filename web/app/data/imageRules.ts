/**
 * What the app needs to know about the bytes of a picture it made on the device:
 * which metadata a JPEG or WebP carries and how to take it out, and the first
 * 32 hex digits of a file's SHA-256 for content-addressed bucket paths. Shared
 * by the profile photo (`data/avatar.ts`) and Collection covers
 * (`data/collectionCover.ts`); framework-free and the same rules either way.
 */

/** A kind of metadata a JPEG or WebP file can carry besides its pixels. */
export type MetadataKind = 'exif' | 'xmp' | 'icc' | 'iptc' | 'comment' | 'app'

const ascii = (bytes: Uint8Array, start: number, length: number) =>
  String.fromCharCode(...bytes.subarray(start, Math.min(bytes.length, start + length)))

function jpegSegmentKind(marker: number, bytes: Uint8Array, start: number): MetadataKind | null {
  // APP0 (JFIF) and APP14 (Adobe's colour transform) describe the pixels; keep them.
  if (marker === 0xe0 || marker === 0xee) return null
  if (marker === 0xfe) return 'comment'
  if (marker < 0xe1 || marker > 0xef) return null
  const id = ascii(bytes, start + 4, 29)
  if (marker === 0xe1) return id.startsWith('Exif') ? 'exif' : id.startsWith('http://ns.adobe.com/') ? 'xmp' : 'app'
  if (marker === 0xe2 && id.startsWith('ICC_PROFILE')) return 'icc'
  if (marker === 0xed) return 'iptc'
  return 'app'
}

type Segment = { start: number; end: number; kind: MetadataKind | null }

/** The JPEG's segments up to the image data, each with the metadata it is (null: part of the image). */
function jpegSegments(bytes: Uint8Array): { segments: Segment[]; rest: number } {
  const segments: Segment[] = []
  let i = 2
  while (i + 4 <= bytes.length && bytes[i] === 0xff) {
    const marker = bytes[i + 1]
    if (marker === undefined) break
    if (marker === 0xff) {
      i += 1
      continue
    }
    // Start of scan or end of image: from here on it is the picture itself.
    if (marker === 0xda || marker === 0xd9) break
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      segments.push({ start: i, end: i + 2, kind: null })
      i += 2
      continue
    }
    const end = i + 2 + (((bytes[i + 2] ?? 0) << 8) | (bytes[i + 3] ?? 0))
    segments.push({ start: i, end: Math.min(end, bytes.length), kind: jpegSegmentKind(marker, bytes, i) })
    i = end
  }
  return { segments, rest: Math.min(i, bytes.length) }
}

type Chunk = { start: number; end: number; id: string }

/** The WebP's RIFF chunks. */
function webpChunks(bytes: Uint8Array): Chunk[] {
  const chunks: Chunk[] = []
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let i = 12
  while (i + 8 <= bytes.length) {
    const size = view.getUint32(i + 4, true)
    const end = Math.min(bytes.length, i + 8 + size + (size % 2))
    chunks.push({ start: i, end, id: ascii(bytes, i, 4) })
    i = end
  }
  return chunks
}

const isJpeg = (bytes: Uint8Array) => bytes[0] === 0xff && bytes[1] === 0xd8
const isWebp = (bytes: Uint8Array) => ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP'

const WEBP_METADATA: Record<string, MetadataKind> = { EXIF: 'exif', 'XMP ': 'xmp', ICCP: 'icc' }

/** The metadata a JPEG or WebP file carries, in the order it comes; empty for anything else. */
export function metadataIn(bytes: Uint8Array): MetadataKind[] {
  if (isJpeg(bytes)) return jpegSegments(bytes).segments.flatMap((s) => (s.kind ? [s.kind] : []))
  if (isWebp(bytes)) {
    return webpChunks(bytes).flatMap((c) => {
      const kind = WEBP_METADATA[c.id]
      return kind ? [kind] : []
    })
  }
  return []
}

/**
 * The same file without its metadata: a JPEG without its APP1–APP13/APP15
 * segments and comments (EXIF, XMP, ICC, IPTC), a WebP without its EXIF,
 * XMP and ICCP chunks (and their flags in VP8X). The picture's bytes are not
 * touched. Anything else comes back as it was.
 */
export function stripMetadata(bytes: Uint8Array): Uint8Array {
  if (isJpeg(bytes)) {
    const { segments, rest } = jpegSegments(bytes)
    if (!segments.some((s) => s.kind)) return bytes
    const parts = [bytes.subarray(0, 2), ...segments.filter((s) => !s.kind).map((s) => bytes.subarray(s.start, s.end)), bytes.subarray(rest)]
    return concat(parts)
  }
  if (isWebp(bytes)) {
    const chunks = webpChunks(bytes)
    if (!chunks.some((c) => WEBP_METADATA[c.id])) return bytes
    const out = concat([bytes.subarray(0, 12), ...chunks.filter((c) => !WEBP_METADATA[c.id]).map((c) => bytes.subarray(c.start, c.end))])
    const view = new DataView(out.buffer, out.byteOffset, out.byteLength)
    view.setUint32(4, out.length - 8, true)
    const vp8x = webpChunks(out).find((c) => c.id === 'VP8X')
    // VP8X's flags: ICC 0x20, EXIF 0x08, XMP 0x04.
    if (vp8x) {
      const at = vp8x.start + 8
      const flags = out[at]
      if (flags !== undefined) out[at] = flags & ~(0x20 | 0x08 | 0x04)
    }
    return out
  }
  return bytes
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

/** The first 32 hex digits of the file's SHA-256. */
export async function imageHash(file: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32)
}
