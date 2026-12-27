/**
 * Exact local reading place for comics (manga V1, I1): a small device record under
 * the `libellus.` cleanup prefix, keyed to the member, Library entry and the full
 * copy identity (sha256 + size + page-order version). It never leaves the device:
 * no server place, no CFI, no highlight sync, no `reader_places` row.
 *
 * Only the same copy resumes at its page and within-page vertical offset; another
 * copy (or another page-order version) starts at page one. Layout/direction
 * settings are kept beside the page, per copy, and restored for the same copy.
 */
import { LOCAL_DATA_PREFIX, type DeviceStorage } from '../localData'
import type { ReadingDirection } from '@libellus/reader-engine/types'

export const COMIC_PLACE_VERSION = 1 as const

export interface ComicPlaceIdentity {
  /** Full SHA-256 of the local copy (D1 `ComicRecord.hash`). */
  readonly sha256: string
  readonly size: number
  readonly orderVersion: number
}

export interface ComicPlaceLayout {
  readonly mode?: 'paged' | 'vertical'
  readonly fit?: 'page' | 'width'
  readonly direction?: ReadingDirection
  readonly coverOffset?: 0 | 1 | null
  readonly pairing?: 'cover' | 'offset' | null
  readonly rotation?: 0 | 90 | 180 | 270
}

export interface ComicPlaceRecord {
  readonly version: typeof COMIC_PLACE_VERSION
  readonly memberId: string
  readonly entryId: string
  readonly copy: ComicPlaceIdentity
  /** Zero-based logical page ordinal. */
  readonly page: number
  /** Within-page vertical offset, normalised to the source page (0–1). */
  readonly offsetFraction: number
  readonly layout?: ComicPlaceLayout
  readonly updatedAt: string
}

const keyOf = (memberId: string, entryId: string) => `${LOCAL_DATA_PREFIX}comic.place.${memberId}.${entryId}`

const finiteInt = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0
const fraction = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0)

function identityOf(value: unknown): ComicPlaceIdentity | null {
  if (!value || typeof value !== 'object') return null
  const copy = value as Partial<ComicPlaceIdentity>
  if (typeof copy.sha256 !== 'string' || !copy.sha256 || typeof copy.size !== 'number' || !Number.isFinite(copy.size) || copy.size < 0) return null
  if (typeof copy.orderVersion !== 'number' || !Number.isFinite(copy.orderVersion)) return null
  return { sha256: copy.sha256, size: copy.size, orderVersion: copy.orderVersion }
}

function layoutOf(value: unknown): ComicPlaceLayout | undefined {
  if (!value || typeof value !== 'object') return undefined
  const raw = value as Record<string, unknown>
  const layout: Record<string, unknown> = {}
  if (raw.mode === 'paged' || raw.mode === 'vertical') layout.mode = raw.mode
  if (raw.fit === 'page' || raw.fit === 'width') layout.fit = raw.fit
  if (raw.direction === 'ltr' || raw.direction === 'rtl') layout.direction = raw.direction
  if (raw.coverOffset === 0 || raw.coverOffset === 1 || raw.coverOffset === null) layout.coverOffset = raw.coverOffset
  if (raw.pairing === 'cover' || raw.pairing === 'offset' || raw.pairing === null) layout.pairing = raw.pairing
  if (raw.rotation === 0 || raw.rotation === 90 || raw.rotation === 180 || raw.rotation === 270) layout.rotation = raw.rotation
  return Object.keys(layout).length ? (layout as ComicPlaceLayout) : undefined
}

/** Whether `place` is a valid v1 record that belongs to this member/entry/copy. */
export function comicPlaceMatches(
  place: ComicPlaceRecord | null | undefined,
  scope: { memberId: string; entryId: string; copy: ComicPlaceIdentity; pageCount?: number },
): place is ComicPlaceRecord {
  if (!place || place.version !== COMIC_PLACE_VERSION) return false
  if (place.memberId !== scope.memberId || place.entryId !== scope.entryId) return false
  if (place.copy.sha256 !== scope.copy.sha256 || place.copy.size !== scope.copy.size || place.copy.orderVersion !== scope.copy.orderVersion) return false
  if (!finiteInt(place.page)) return false
  if (scope.pageCount !== undefined && place.page >= scope.pageCount) return false
  return true
}

export function readComicPlace(
  storage: Pick<DeviceStorage, 'getItem'>,
  memberId: string,
  entryId: string,
): ComicPlaceRecord | null {
  let raw: unknown
  try {
    raw = JSON.parse(storage.getItem(keyOf(memberId, entryId)) ?? 'null')
  } catch {
    return null
  }
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Record<string, unknown>
  if (value.version !== COMIC_PLACE_VERSION || value.memberId !== memberId || value.entryId !== entryId) return null
  const copy = identityOf(value.copy)
  if (!copy || !finiteInt(value.page)) return null
  const offsetFraction = fraction(value.offsetFraction)
  const layout = layoutOf(value.layout)
  const updatedAt = typeof value.updatedAt === 'string' ? value.updatedAt : new Date(0).toISOString()
  return { version: COMIC_PLACE_VERSION, memberId, entryId, copy, page: value.page, offsetFraction, ...(layout ? { layout } : {}), updatedAt }
}

/** Stores the place (only a valid record; a disabled/full storage leaves the visit untouched). */
export function writeComicPlace(
  storage: Pick<DeviceStorage, 'setItem'>,
  place: Omit<ComicPlaceRecord, 'version' | 'updatedAt'> & { updatedAt?: string },
): ComicPlaceRecord | null {
  if (!place || typeof place.memberId !== 'string' || typeof place.entryId !== 'string') return null
  const copy = identityOf(place.copy)
  if (!copy || !finiteInt(place.page)) return null
  const record: ComicPlaceRecord = {
    version: COMIC_PLACE_VERSION,
    memberId: place.memberId,
    entryId: place.entryId,
    copy,
    page: place.page,
    offsetFraction: fraction(place.offsetFraction),
    ...(layoutOf(place.layout) ? { layout: layoutOf(place.layout) } : {}),
    updatedAt: place.updatedAt ?? new Date().toISOString(),
  }
  try {
    storage.setItem(keyOf(place.memberId, place.entryId), JSON.stringify(record))
  } catch {
    return null
  }
  return record
}

export function clearComicPlace(storage: Pick<DeviceStorage, 'removeItem'>, memberId: string, entryId: string): void {
  try {
    storage.removeItem(keyOf(memberId, entryId))
  } catch {
    // nothing to clear
  }
}

/** Removes every local comic place of a member (used on owner switch; sign-out already clears `libellus.`). */
export function clearComicPlacesForMember(storage: Pick<DeviceStorage, 'length' | 'key' | 'removeItem'>, memberId: string): void {
  const prefix = `${LOCAL_DATA_PREFIX}comic.place.${memberId}.`
  const keys: string[] = []
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i)
      if (key && key.startsWith(prefix)) keys.push(key)
    }
    for (const key of keys) storage.removeItem(key)
  } catch {
    // ignore
  }
}

export function clearAllComicPlaces(storage: Pick<DeviceStorage, 'length' | 'key' | 'removeItem'>): void {
  const prefix = `${LOCAL_DATA_PREFIX}comic.place.`
  const keys: string[] = []
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i)
      if (key && key.startsWith(prefix)) keys.push(key)
    }
    for (const key of keys) storage.removeItem(key)
  } catch {
    // ignore
  }
}
