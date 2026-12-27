/**
 * ZIP container discrimination (EPUB vs CBZ) by inspecting the archive contents.
 *
 * This module only classifies the container: an EPUB is recognized by the `mimetype` entry's
 * actual content plus the presence of `META-INF/container.xml`; a CBZ is recognized by the
 * absence of EPUB markers and the presence of image-like entry paths. No OPF, spine, story or
 * image-codec policy lives here (F3/R1 own those); no filename, extension or caller MIME is
 * trusted for the format decision.
 */
import type { LocalBytes } from '../../types'
import type { ZipEntry } from './archive'
import { isReaderError, readerError } from './errors'
import { ZIP_EPUB_MIMETYPE_MAX_BYTES } from './limits'
import { createZipResource, type ZipOpenOptions, type ZipResource } from './resource'

export type ZipContainerKind = 'epub' | 'cbz' | 'unknown'

export interface ZipClassification {
  readonly kind: ZipContainerKind
  readonly hasEpubMimetype: boolean
  readonly hasEpubContainer: boolean
  /** Canonical paths of entries with recognized baseline image extensions (archive order). */
  readonly imageEntries: readonly string[]
  readonly entryCount: number
}

export interface ZipClassifyOptions {
  signal?: AbortSignal
  /** Override the default baseline image-path predicate (R1/F1 may pass header-aware matching). */
  isImagePath?: (path: string, entry: ZipEntry) => boolean
}

const EPUB_MIMETYPE_PATH = 'mimetype'
const EPUB_CONTAINER_PATH = 'META-INF/container.xml'
const EPUB_MIMETYPE = 'application/epub+zip'
const BASELINE_IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp'])

/** Baseline image-like path hint for container classification only; not an image decoder allowlist. */
export function isImageZipPath(path: string): boolean {
  const slash = path.lastIndexOf('/')
  const dot = path.lastIndexOf('.')
  if (dot <= slash + 1 || dot === path.length - 1) return false
  return BASELINE_IMAGE_EXTENSIONS.has(path.slice(dot + 1).toLowerCase())
}

/**
 * Classify an already-probed bounded ZIP resource. Does not close the resource; the caller
 * owns its lifetime. Contradictory EPUB markers refuse with typed `corrupt`.
 */
export async function classifyZipContainer(
  resource: ZipResource,
  options: ZipClassifyOptions = {},
): Promise<ZipClassification> {
  if (resource.isClosed()) throw readerError('canceled', 'zip-closed')
  if (options.signal?.aborted) throw readerError('canceled', 'zip-signal')

  const mimetypeEntry = resource.entry(EPUB_MIMETYPE_PATH)
  let hasEpubMimetype = false
  if (mimetypeEntry && !mimetypeEntry.directory) {
    if (mimetypeEntry.uncompressedSize <= ZIP_EPUB_MIMETYPE_MAX_BYTES) {
      try {
        const text = await resource.loadText(EPUB_MIMETYPE_PATH, {
          signal: options.signal,
          maxBytes: ZIP_EPUB_MIMETYPE_MAX_BYTES,
        })
        hasEpubMimetype = text !== null && text.trim() === EPUB_MIMETYPE
      } catch (error) {
        if (isReaderError(error) && error.code === 'too_large') hasEpubMimetype = false
        else throw error
      }
    }
  }

  const containerEntry = resource.entry(EPUB_CONTAINER_PATH)
  const hasEpubContainer = containerEntry !== undefined && !containerEntry.directory
  if (hasEpubMimetype || hasEpubContainer) {
    if (!hasEpubMimetype) throw readerError('corrupt', 'zip-epub-container-without-mimetype')
    if (!hasEpubContainer) throw readerError('corrupt', 'zip-epub-mimetype-without-container')
    return Object.freeze({
      kind: 'epub',
      hasEpubMimetype,
      hasEpubContainer,
      imageEntries: Object.freeze(
        resource.entries.filter((entry) => !entry.directory && isImageZipPath(entry.path)).map((entry) => entry.path),
      ),
      entryCount: resource.entries.length,
    })
  }

  const predicate = options.isImagePath ?? isImageZipPath
  const imageEntries = resource.entries
    .filter((entry) => !entry.directory && predicate(entry.path, entry))
    .map((entry) => entry.path)
  return Object.freeze({
    kind: imageEntries.length > 0 ? 'cbz' : 'unknown',
    hasEpubMimetype: false,
    hasEpubContainer: false,
    imageEntries: Object.freeze(imageEntries),
    entryCount: resource.entries.length,
  })
}

/** Convenience: probe + classify + close in one bounded call. */
export async function classifyZipInput(
  input: LocalBytes,
  options: ZipOpenOptions & ZipClassifyOptions = {},
): Promise<ZipClassification> {
  const resource = await createZipResource(input, options)
  try {
    return await classifyZipContainer(resource, {
      signal: options.signal,
      isImagePath: options.isImagePath,
    })
  } finally {
    await resource.close()
  }
}
