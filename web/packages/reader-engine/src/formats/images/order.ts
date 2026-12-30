/**
 * Deterministic ordering and validation for loose image sets (F2).
 *
 * Ordering is locale-independent natural path order from R1 (`../raster/sort.ts`). The default is
 * natural order; callers may preserve the explicit incoming order, reverse the natural order, or
 * supply an explicit handle order after the member corrects the preview. Handles stay opaque; the
 * local name hint is validated and used only for ordering/preview and never enters diagnostics.
 */
import type { LocalImageSet, LocalSourceImage, ReaderError, SourcePageHandle } from '../../types'
import { rasterError } from '../raster/errors'
import { sortRasterPaths, validateRasterPath } from '../raster/sort'

export type ImageSetOrderMode = 'natural' | 'incoming' | 'reverse'

export type ImageSetOrderHandles = {
  readonly handles: readonly SourcePageHandle[]
}

export type ImageSetOrderSpec = ImageSetOrderMode | ImageSetOrderHandles

export type ValidatedImageSetEntry = {
  readonly handle: SourcePageHandle
  readonly image: LocalSourceImage
  readonly name: string
}

function isOrderObject(spec: ImageSetOrderSpec): spec is ImageSetOrderHandles {
  return typeof spec === 'object' && spec !== null && Array.isArray((spec as ImageSetOrderHandles).handles)
}

function normalizeName(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) throw rasterError('unsupported', 'missing-name')
  return validateRasterPath(value)
}

/**
 * Validate the structural shape, opaque handles, safe relative name hints and duplicate rules.
 * Names are rejected if unsafe via R1 `validateRasterPath` or duplicated exactly/NFC-canonically.
 */
export function validateImageSetEntries(input: LocalImageSet): ValidatedImageSetEntry[] {
  if (!input || typeof input !== 'object' || input.kind !== 'image-set' || !Array.isArray(input.images)) {
    throw rasterError('unsupported', 'image-set-input')
  }
  if (input.images.length === 0) throw rasterError('unsupported', 'empty-image-set')
  const handles = new Set<string>()
  const names = new Set<string>()
  const canonicalNames = new Set<string>()
  const entries: ValidatedImageSetEntry[] = []
  for (const image of input.images) {
    if (!image || typeof image !== 'object') throw rasterError('unsupported', 'image-entry')
    const handle = image.handle
    if (typeof handle !== 'string' || handle.length === 0) throw rasterError('unsupported', 'opaque-handle')
    if (handles.has(handle)) throw rasterError('conflict', 'duplicate-handle')
    handles.add(handle)
    if (!image.bytes || typeof image.bytes !== 'object') throw rasterError('unavailable', 'image-bytes')
    const name = normalizeName(image.nameHint)
    if (names.has(name)) throw rasterError('conflict', 'duplicate-name')
    const canonical = name.normalize('NFC')
    if (canonicalNames.has(canonical)) throw rasterError('conflict', 'duplicate-name')
    names.add(name)
    canonicalNames.add(canonical)
    entries.push({ handle, image, name })
  }
  return entries
}

/** Resolve the explicit / incoming / reverse / natural order for validated entries. */
export function orderImageSetEntries(
  entries: readonly ValidatedImageSetEntry[],
  spec: ImageSetOrderSpec = 'natural',
): ValidatedImageSetEntry[] {
  if (entries.length === 0) throw rasterError('unsupported', 'empty-image-set')
  if (isOrderObject(spec)) {
    const requested = spec.handles
    if (!Array.isArray(requested) || requested.length !== entries.length) {
      throw rasterError('conflict', 'order-mismatch')
    }
    const byHandle = new Map(entries.map((entry) => [entry.handle, entry]))
    const seen = new Set<string>()
    const ordered: ValidatedImageSetEntry[] = []
    for (const handle of requested) {
      if (typeof handle !== 'string' || seen.has(handle)) throw rasterError('conflict', 'duplicate-order')
      const entry = byHandle.get(handle)
      if (!entry) throw rasterError('conflict', 'order-mismatch')
      seen.add(handle)
      ordered.push(entry)
    }
    if (ordered.length !== entries.length) throw rasterError('conflict', 'order-mismatch')
    return ordered
  }
  if (spec === 'incoming') return entries.slice()
  const sortedNames = sortRasterPaths(entries.map((entry) => entry.name))
  const byName = new Map(entries.map((entry) => [entry.name, entry]))
  const natural = sortedNames.flatMap((name) => byName.get(name) ?? [])
  if (spec === 'reverse') {
    natural.reverse()
    return natural
  }
  if (spec === 'natural') return natural
  throw rasterError('unsupported', 'order-mode')
}

/** Return a new `LocalImageSet` in the requested order; never mutates the input. */
export function orderImageSet(input: LocalImageSet, spec: ImageSetOrderSpec = 'natural'): LocalImageSet {
  const entries = validateImageSetEntries(input)
  const ordered = orderImageSetEntries(entries, spec)
  return { kind: 'image-set', images: ordered.map((entry) => entry.image) }
}

/** Ordered opaque handles for UI/preview/digest callers (no name hints). */
export function orderedImageSetHandles(input: LocalImageSet, spec: ImageSetOrderSpec = 'natural'): SourcePageHandle[] {
  return orderImageSet(input, spec).images.map((image) => image.handle)
}

/** Assert an error is a stable typed C1 ReaderError, preserving details only internally. */
export function assertImageSetError(error: unknown): ReaderError {
  if (error instanceof Error) {
    const candidate = error as { name?: unknown; code?: unknown }
    if (candidate.name === 'ReaderError' && typeof candidate.code === 'string') return error as ReaderError
  }
  return rasterError('corrupt')
}
