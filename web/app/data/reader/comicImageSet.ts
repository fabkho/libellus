/**
 * Loose image-set local copy helpers (I2): opaque handle framing, the single immutable
 * staged object layout (F2 order frame followed by the ordered page bytes) and reopening
 * that object as a `LocalImageSet`. Framework-free and parser-free: the adapter module
 * (loaded lazily through `comicChunks`) supplies probe/order-frame/generation.
 */
import type { DocumentManifest, LocalBytes, LocalImageSet, LocalSourceImage } from '@libellus/reader-engine/types'

export interface ImageSetHandleInfo {
  readonly ordinal: number
  readonly offset: number
  readonly size: number
}

export interface ImageSetHandleLayout {
  readonly handles: readonly string[]
  readonly offsets: readonly number[]
  readonly totalBytes: number
}

const HANDLE = /^p(\d+):(\d+):(\d+)$/
const SAFE_INT = (value: number) => Number.isSafeInteger(value) && value >= 0

/** Opaque page handle: page ordinal, payload-relative offset and encoded byte size. */
export function imageSetHandle(ordinal: number, offset: number, size: number): string {
  if (!SAFE_INT(ordinal) || !SAFE_INT(offset) || !SAFE_INT(size)) throw new RangeError('image-set-handle')
  return `p${ordinal}:${offset}:${size}`
}

export function parseImageSetHandle(handle: string): ImageSetHandleInfo | null {
  const match = HANDLE.exec(handle)
  if (!match) return null
  const ordinal = Number(match[1])
  const offset = Number(match[2])
  const size = Number(match[3])
  if (!SAFE_INT(ordinal) || !SAFE_INT(offset) || !SAFE_INT(size)) return null
  return { ordinal, offset, size }
}

/** Deterministic handles and payload offsets for the ordered page files (offsets are payload-relative). */
export function imageSetHandlesForSizes(sizes: readonly number[]): ImageSetHandleLayout {
  const handles: string[] = []
  const offsets: number[] = []
  let offset = 0
  for (let ordinal = 0; ordinal < sizes.length; ordinal += 1) {
    const size = sizes[ordinal]!
    if (!SAFE_INT(size) || size <= 0) throw new RangeError('image-set-size')
    handles.push(imageSetHandle(ordinal, offset, size))
    offsets.push(offset)
    offset += size
  }
  if (!SAFE_INT(offset)) throw new RangeError('image-set-size')
  return { handles, offsets, totalBytes: offset }
}

/** A bounded slice of the staged object, presented as one page's bytes. */
export function sliceLocalBytes(base: LocalBytes, start: number, size: number): LocalBytes {
  if (!SAFE_INT(start) || !SAFE_INT(size) || start + size > base.size) throw new RangeError('image-set-range')
  return {
    size,
    slice: (from: number, to: number, signal?: AbortSignal) => {
      if (!SAFE_INT(from) || !SAFE_INT(to) || from < 0 || to < from || to > size) {
        const error = new Error('bad_range') as Error & { code?: string }
        error.name = 'ReaderError'
        error.code = 'bad_range'
        return Promise.reject(error)
      }
      return base.slice(start + from, start + to, signal)
    },
  }
}

export function imageSetPageName(ordinal: number): string {
  return `page-${String(ordinal + 1).padStart(4, '0')}`
}

/**
 * Rebuild the adapter input from the stored manifest and the single staged object:
 * the F2 order frame sits at the head, followed by each page's bytes in manifest order.
 * Throws `RangeError` when the manifest or handles do not match the stored object.
 */
export function imageSetOpenInput(manifest: DocumentManifest, base: LocalBytes, frameLength: number): LocalImageSet {
  if (!manifest || manifest.format !== 'images' || manifest.version !== 1) throw new RangeError('image-set-manifest')
  if (!SAFE_INT(frameLength) || frameLength > base.size) throw new RangeError('image-set-frame')
  const pageCount = manifest.pageCount
  if (!Number.isInteger(pageCount) || pageCount < 1 || !Array.isArray(manifest.pages) || manifest.pages.length !== pageCount) {
    throw new RangeError('image-set-pages')
  }
  const images: LocalSourceImage[] = []
  let expectedOffset = 0
  for (let ordinal = 0; ordinal < pageCount; ordinal += 1) {
    const page = manifest.pages[ordinal]
    if (!page || page.ordinal !== ordinal || typeof page.handle !== 'string') throw new RangeError('image-set-pages')
    const parsed = parseImageSetHandle(page.handle)
    if (!parsed || parsed.ordinal !== ordinal || parsed.offset !== expectedOffset) throw new RangeError('image-set-handle')
    if (frameLength + parsed.offset + parsed.size > base.size) throw new RangeError('image-set-range')
    images.push({
      handle: page.handle,
      nameHint: imageSetPageName(ordinal),
      bytes: sliceLocalBytes(base, frameLength + parsed.offset, parsed.size),
    })
    expectedOffset += parsed.size
  }
  if (frameLength + expectedOffset !== base.size) throw new RangeError('image-set-size')
  return { kind: 'image-set', images }
}

const SIDECAR_EXTENSIONS = new Set([
  'txt', 'xml', 'nfo', 'json', 'md', 'csv', 'opf', 'db', 'log', 'url', 'webloc', 'ini', 'ds_store', 'bak', 'tmp',
])
const JUNK_NAMES = new Set(['thumbs.db', 'desktop.ini', '.ds_store', 'icon\r'])

/** Local filename hint: relative folder path when the browser provides it, else the name. */
export function imageSetNameOf(file: { name: string; webkitRelativePath?: string }): string {
  const relative = typeof file.webkitRelativePath === 'string' ? file.webkitRelativePath : ''
  return relative || file.name
}

/** Ignore documented system junk and non-story sidecars (E2E/OS files); everything else is a story candidate. */
export function isIgnoredImageSetPath(name: string): boolean {
  const clean = name.replaceAll('\\', '/').replace(/^\.\/+/, '')
  if (!clean) return true
  const segments = clean.split('/').filter(Boolean)
  if (segments.some((segment) => segment.startsWith('.') || segment.toLowerCase() === '__macosx')) return true
  const leaf = segments.at(-1)?.toLowerCase() ?? ''
  if (JUNK_NAMES.has(leaf)) return true
  const dot = leaf.lastIndexOf('.')
  if (dot > 0) {
    const extension = leaf.slice(dot + 1)
    if (SIDECAR_EXTENSIONS.has(extension)) return true
  }
  return false
}
