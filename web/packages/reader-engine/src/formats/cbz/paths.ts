/**
 * Story-entry classification and deterministic normalization/sorting for CBZ archives.
 *
 * Junk (macOS metadata, hidden files/directories, Thumbs.db) and bounded sidecars (ComicInfo.xml,
 * plain text/XML metadata) are ignored. Every other non-directory entry is treated as possible
 * story content and must validate through the R1 raster probe: unsupported story entries are refused
 * rather than silently dropped. Paths are canonical ZIP paths (validated by R2) and sorted through
 * R1 `sortRasterPaths` (Unicode code point + numeric digit runs).
 */
import type { LocalBytes, ReaderError } from '../../types'
import { readerError, isReaderError } from './errors'
import type { CbzLimits } from './limits'
import { sortRasterPaths, validateRasterPath } from '../raster/sort'
import type { ZipEntry } from '../zip/archive'
import type { ZipResource } from '../zip/resource'

/** Extensions ignored as non-story sidecars. HTML/SVG/media are intentionally NOT ignored. */
const SIDECAR_EXTENSIONS = new Set([
  'txt',
  'nfo',
  'xml',
  'json',
  'url',
  'webloc',
  'md',
  'ini',
  'cfg',
  'log',
  'yaml',
  'yml',
  'csv',
  'opf',
  'db',
  'sfv',
  'cue',
  'plist',
  'torrent',
  'dsm',
])

const JUNK_BASENAMES = new Set(['thumbs.db', 'desktop.ini', 'ehthumbs.db'])

function basename(path: string): string {
  const slash = path.lastIndexOf('/')
  return slash === -1 ? path : path.slice(slash + 1)
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.')
  if (dot <= 0 || dot === name.length - 1) return ''
  return name.slice(dot + 1).toLowerCase()
}

/** macOS metadata, hidden entries and system thumbnails/databases. */
export function isIgnoredEntryPath(path: string): boolean {
  if (typeof path !== 'string' || path.length === 0) return true
  const segments = path.split('/')
  for (const segment of segments) {
    if (segment.length === 0) return true
    const lower = segment.toLowerCase()
    if (lower === '__macosx') return true
    if (segment.startsWith('.')) return true
  }
  const base = basename(path).toLowerCase()
  return JUNK_BASENAMES.has(base)
}

/** ComicInfo.xml anywhere in the archive is metadata, never a page. */
export function isComicInfoEntry(path: string): boolean {
  return basename(path).toLowerCase() === 'comicinfo.xml'
}

/** Non-image sidecar metadata files that never become pages. */
export function isSidecarEntryPath(path: string): boolean {
  const ext = extensionOf(basename(path))
  return ext.length > 0 && SIDECAR_EXTENSIONS.has(ext)
}

export function isNonStoryPath(path: string): boolean {
  return isIgnoredEntryPath(path) || isComicInfoEntry(path) || isSidecarEntryPath(path)
}

/**
 * Structural candidate predicate for R2 container classification and CBZ story enumeration.
 * True for every non-directory entry that is not junk/metadata/sidecar. Bytes are validated with
 * R1 before the archive is admitted.
 */
export function isStoryCandidatePath(path: string, entry?: Pick<ZipEntry, 'directory'>): boolean {
  if (entry?.directory) return false
  return !isNonStoryPath(path)
}

export interface CollectedStoryEntries {
  /** Story page entries in deterministic natural order. */
  readonly pages: readonly ZipEntry[]
  /** Canonical paths of ComicInfo.xml candidates (metadata only; may be empty/ambiguous). */
  readonly comicInfoPaths: readonly string[]
}

export function collectStoryEntries(resource: ZipResource, limits: CbzLimits): CollectedStoryEntries {
  const candidates: ZipEntry[] = []
  const comicInfoPaths: string[] = []
  for (const entry of resource.entries) {
    if (entry.directory) continue
    if (isComicInfoEntry(entry.path)) {
      comicInfoPaths.push(entry.path)
      continue
    }
    if (isNonStoryPath(entry.path)) continue
    candidates.push(entry)
  }
  if (candidates.length === 0) throw readerError('unsupported', 'no-story-pages')
  if (candidates.length > limits.maxPages) throw readerError('too_large', 'page-count')
  let sortedPaths: string[]
  try {
    sortedPaths = sortRasterPaths(candidates.map((entry) => validateRasterPath(entry.path)))
  } catch (error) {
    if (isReaderError(error)) throw error
    throw readerError('unsupported', 'invalid-path')
  }
  const byPath = new Map<string, ZipEntry>()
  for (const entry of candidates) byPath.set(entry.path, entry)
  const pages: ZipEntry[] = []
  for (const path of sortedPaths) {
    const entry = byPath.get(path)
    if (!entry) throw readerError('corrupt', 'story-entry')
    pages.push(entry)
  }
  comicInfoPaths.sort()
  return Object.freeze({ pages: Object.freeze(pages), comicInfoPaths: Object.freeze(comicInfoPaths) })
}

/** LocalBytes view over an entry header prefix (for R1 `probeRasterImage`). */
export function prefixSource(totalSize: number, prefix: Uint8Array, signal?: AbortSignal): LocalBytes {
  return {
    size: totalSize,
    async slice(start: number, end: number): Promise<Uint8Array> {
      if (signal?.aborted) throw readerError('canceled', 'aborted')
      if (
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        start < 0 ||
        end < start ||
        end > totalSize
      ) {
        throw readerError('bad_range', 'header-range')
      }
      if (end > prefix.length) throw readerError('too_large', 'header-bound')
      return prefix.subarray(start, end)
    },
  }
}

export type { ReaderError }
