import type { SupabaseClient } from '@supabase/supabase-js'
import { imageHash, stripMetadata } from './imageRules.ts'
import { LOCAL_DATABASE, openLocalDatabase } from './localData.ts'

/**
 * A Collection's custom cover (M1 contract): a 2:3 portrait made on the device,
 * kept in the private `collection-covers` bucket at
 * `<member id>/<collection id>/<32 hex>.(webp|jpg)`, pointed at by
 * `set_collection_cover`, and cached in IndexedDB for an offline start.
 * Framework-free: the browser's canvas is one `CoverRaster`
 * (`utils/collectionCoverRaster.ts`); the tests drive the same pipeline through
 * sharp. Upload, replace and remove are online-only; offline blobs are never queued.
 */

export const COLLECTION_COVER_BUCKET = 'collection-covers'
export const COLLECTION_COVER_WIDTH = 512
export const COLLECTION_COVER_HEIGHT = 768
export const COLLECTION_COVER_ASPECT = COLLECTION_COVER_WIDTH / COLLECTION_COVER_HEIGHT
export const COLLECTION_COVER_MAX_BYTES = 512 * 1024
export const COLLECTION_COVER_QUALITIES = [0.86, 0.78, 0.7, 0.6, 0.5, 0.4, 0.32] as const
export const COLLECTION_COVER_MAX_ZOOM = 4
export const COLLECTION_COVER_SOURCE_MAX_BYTES = 25 * 1024 * 1024
export const COLLECTION_COVER_SOURCE_MAX_EDGE = 12_000
export const COLLECTION_COVER_SOURCE_MAX_PIXELS = 100_000_000

export type CollectionCoverType = 'image/webp' | 'image/jpeg'

export type CollectionCoverFile = { blob: Blob; type: CollectionCoverType; width: number; height: number }

/** The cut-out drawn and encoded at 512×768; the blob's `type` is what the encoder really made. */
export type CollectionCoverRaster = {
  encode: (type: CollectionCoverType, quality: number) => Promise<Blob>
}

// ------------------------------------------------------------------ crop

export type CoverImageSize = { width: number; height: number }
export type CoverCropState = { zoom: number; x: number; y: number }
export type CoverRect = { x: number; y: number; width: number; height: number }

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** A 2:3 portrait frame of an even width: its height is exactly 3/2 of it. */
export function coverFrame(width: number): CoverImageSize {
  const rounded = Math.max(2, Math.floor(Math.max(1, width) / 2) * 2)
  return { width: rounded, height: (rounded * 3) / 2 }
}

/** The scale at which the image's short side covers the 2:3 frame. */
export function coverScale(image: CoverImageSize, frame: CoverImageSize): number {
  return Math.max(frame.width / image.width, frame.height / image.height)
}

export function clampCoverPan(state: CoverCropState, image: CoverImageSize, frame: CoverImageSize): CoverCropState {
  const zoom = clamp(state.zoom, 1, COLLECTION_COVER_MAX_ZOOM)
  const scale = coverScale(image, frame) * zoom
  const width = image.width * scale
  const height = image.height * scale
  return {
    zoom,
    x: clamp(state.x, frame.width - width, 0),
    y: clamp(state.y, frame.height - height, 0),
  }
}

/** Zoom 1, centred: the largest 2:3 crop in the middle of the picture. */
export function initialCoverCrop(image: CoverImageSize, frame: CoverImageSize): CoverCropState {
  const scale = coverScale(image, frame)
  return {
    zoom: 1,
    x: (frame.width - image.width * scale) / 2,
    y: (frame.height - image.height * scale) / 2,
  }
}

export function panCoverCrop(state: CoverCropState, dx: number, dy: number, image: CoverImageSize, frame: CoverImageSize): CoverCropState {
  return clampCoverPan({ ...state, x: state.x + dx, y: state.y + dy }, image, frame)
}

/** Zooms while the point under `focus` (frame coordinates) stays where it is. */
export function zoomCoverCrop(
  state: CoverCropState,
  zoom: number,
  focus: { x: number; y: number },
  image: CoverImageSize,
  frame: CoverImageSize,
): CoverCropState {
  const next = clamp(zoom, 1, COLLECTION_COVER_MAX_ZOOM)
  const ratio = next / state.zoom
  return clampCoverPan(
    { zoom: next, x: focus.x - (focus.x - state.x) * ratio, y: focus.y - (focus.y - state.y) * ratio },
    image,
    frame,
  )
}

/** The exact 2:3 rectangle to cut out of the original picture, in its own pixels. */
export function coverCropRect(state: CoverCropState, image: CoverImageSize, frame: CoverImageSize): CoverRect {
  const { zoom, x, y } = clampCoverPan(state, image, frame)
  const scale = coverScale(image, frame) * zoom
  const width = Math.min(frame.width / scale, image.width, image.height * COLLECTION_COVER_ASPECT)
  const height = width / COLLECTION_COVER_ASPECT
  return {
    x: clamp(-x / scale, 0, image.width - width),
    y: clamp(-y / scale, 0, image.height - height),
    width,
    height,
  }
}

/** Clamps a 2:3 crop rectangle (the cover helper's `CoverRect`) to the picture. */
export function clampCoverRect(rect: CoverRect, image: CoverImageSize): CoverRect {
  const maxWidth = Math.max(1, Math.min(image.width, image.height * COLLECTION_COVER_ASPECT))
  const width = clamp(rect.width, 1, maxWidth)
  const height = width / COLLECTION_COVER_ASPECT
  return {
    x: clamp(rect.x, 0, Math.max(0, image.width - width)),
    y: clamp(rect.y, 0, Math.max(0, image.height - height)),
    width,
    height,
  }
}

// -------------------------------------------------------------- validation

export type CollectionCoverInputErrorCode = 'empty' | 'too_large' | 'invalid_type' | 'unreadable'

export class CollectionCoverInputError extends Error {
  constructor(readonly reason: CollectionCoverInputErrorCode) {
    super(reason)
    this.name = 'CollectionCoverInputError'
  }
}

const bytesAscii = (bytes: Uint8Array) => String.fromCharCode(...bytes)

function looksLikeSvg(bytes: Uint8Array): boolean {
  const head = bytesAscii(bytes.subarray(0, 512)).replace(/\0/g, '').trimStart().toLowerCase()
  return head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))
}

function looksLikeRaster(bytes: Uint8Array): boolean {
  const ascii = (start: number, length: number) => bytesAscii(bytes.subarray(start, start + length))
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return true
  if (bytes[0] === 0x89 && ascii(1, 3) === 'PNG' && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return true
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return true
  if (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a') return true
  if (ascii(4, 4) === 'ftyp') return true
  return false
}

/** Why a picked file cannot be a cover, before it is decoded; null when it can be tried. */
export function validateCoverDimensions(size: CoverImageSize): CollectionCoverInputErrorCode | null {
  if (!Number.isFinite(size.width) || !Number.isFinite(size.height) || size.width < 1 || size.height < 1) return 'unreadable'
  if (size.width > COLLECTION_COVER_SOURCE_MAX_EDGE || size.height > COLLECTION_COVER_SOURCE_MAX_EDGE) return 'too_large'
  if (size.width * size.height > COLLECTION_COVER_SOURCE_MAX_PIXELS) return 'too_large'
  return null
}

export async function inspectCoverFile(file: Blob): Promise<CollectionCoverInputErrorCode | null> {
  if (!file || file.size === 0) return 'empty'
  if (file.size > COLLECTION_COVER_SOURCE_MAX_BYTES) return 'too_large'
  const type = (file.type ?? '').toLowerCase()
  if (type === 'image/svg+xml' || type.startsWith('image/svg') || (type && !type.startsWith('image/'))) return 'invalid_type'
  const head = new Uint8Array(await file.slice(0, 512).arrayBuffer())
  if (looksLikeSvg(head)) return 'invalid_type'
  if (!looksLikeRaster(head)) return 'unreadable'
  return null
}

// ------------------------------------------------------------------ encode

async function encodeCoverType(raster: CollectionCoverRaster, type: CollectionCoverType): Promise<Blob | null> {
  let last: Blob | null = null
  for (const quality of COLLECTION_COVER_QUALITIES) {
    const blob = await raster.encode(type, quality)
    if (!blob || blob.size === 0 || blob.type !== type) return null
    const clean = stripMetadata(new Uint8Array(await blob.arrayBuffer()))
    const out = new Blob([clean as Uint8Array<ArrayBuffer>], { type })
    if (out.size === 0) return null
    last = out
    if (out.size <= COLLECTION_COVER_MAX_BYTES) return out
  }
  return last
}

/** WebP if the encoder makes WebP, else JPEG; quality steps down until ≤ 512 kB, metadata stripped. */
export async function encodeCollectionCover(raster: CollectionCoverRaster): Promise<CollectionCoverFile> {
  for (const type of ['image/webp', 'image/jpeg'] as const) {
    const blob = await encodeCoverType(raster, type)
    if (!blob || blob.size === 0 || blob.size > COLLECTION_COVER_MAX_BYTES) continue
    return { blob, type, width: COLLECTION_COVER_WIDTH, height: COLLECTION_COVER_HEIGHT }
  }
  throw new Error('collection cover encoding failed')
}

// ------------------------------------------------------------------- paths

const COVER_EXTENSION: Record<CollectionCoverType, string> = { 'image/webp': 'webp', 'image/jpeg': 'jpg' }

/** The first 32 hex digits of the file's SHA-256. */
export async function collectionCoverHash(file: Blob): Promise<string> {
  return imageHash(file)
}

export function collectionCoverPath(memberId: string, collectionId: string, hash: string, type: CollectionCoverType): string {
  if (!/^[0-9a-f]{32}$/.test(hash)) throw new Error('collection cover hash must be 32 lowercase hex digits')
  return `${memberId}/${collectionId}/${hash}.${COVER_EXTENSION[type]}`
}

/** Whether `path` is this member's cover path for this Collection, in the one shape the database accepts. */
export function isOwnCollectionCoverPath(path: string, memberId: string, collectionId: string): boolean {
  const prefix = `${memberId}/${collectionId}/`
  return path.startsWith(prefix) && /^[0-9a-f]{32}\.(webp|jpg)$/.test(path.slice(prefix.length))
}

// -------------------------------------------------------------- repository

export type CollectionCoverErrorCode =
  | 'offline'
  | 'not_signed_in'
  | 'too_large'
  | 'invalid_image'
  | 'cover_path_invalid'
  | 'cover_missing'
  | 'collection_missing'
  | 'unknown'

export type CollectionCoverResult<T> = { data: T; error: null } | { data: null; error: CollectionCoverErrorCode }

export type CollectionCoverChanged = { path: string | null; previousPath: string | null; updatedAt: string }

export type CollectionCoverRepository = {
  /** Uploads an encoded cover, points the Collection at it and deletes the previous object. */
  save: (collectionId: string, file: CollectionCoverFile) => Promise<CollectionCoverResult<CollectionCoverChanged>>
  /** Clears the Collection's cover and deletes the old object. */
  remove: (collectionId: string) => Promise<CollectionCoverResult<CollectionCoverChanged>>
  /** Downloads the private object with her session. */
  download: (path: string) => Promise<CollectionCoverResult<Blob>>
}

type Failure = { message?: string; code?: string; status?: number; statusCode?: string | number; name?: string }

export function mapCollectionCoverError(failure: Failure): CollectionCoverErrorCode {
  const message = failure.message ?? ''
  const code = failure.code ?? ''
  const status = Number(failure.status ?? failure.statusCode ?? 0)
  if (message.includes('cover_path_invalid')) return 'cover_path_invalid'
  if (message.includes('cover_missing')) return 'cover_missing'
  if (message.includes('collection_missing')) return 'collection_missing'
  if (message.includes('not_signed_in') || code === '42501' || code === 'PGRST301' || status === 401 || status === 403) return 'not_signed_in'
  if (status === 413 || /payload too large|exceeded the maximum|file too large/i.test(message)) return 'too_large'
  if (/mime type|content type|invalid mime/i.test(message)) return 'invalid_image'
  if (status === 404 || /not.?found|object not found/i.test(message)) return 'cover_missing'
  if (!status || failure.name === 'StorageUnknownError' || failure.name === 'AuthRetryableFetchError' || /fetch|network/i.test(message)) return 'offline'
  return 'unknown'
}

async function memberIdOf(client: SupabaseClient): Promise<string | null> {
  const { data } = await client.auth.getSession()
  return data.session?.user.id ?? null
}

function previousCover(data: unknown, memberId: string, collectionId: string): string | null {
  const value = Array.isArray(data) ? (data[0] as unknown) : data
  if (value == null) return null
  if (typeof value === 'string' && isOwnCollectionCoverPath(value, memberId, collectionId)) return value
  return null
}

function isDuplicateUpload(error: Failure): boolean {
  const status = Number(error.status ?? error.statusCode ?? 0)
  return status === 409 || /already exists|duplicate/i.test(error.message ?? '')
}

const DEFINITIVE_RPC_REFUSALS: readonly CollectionCoverErrorCode[] = ['cover_path_invalid', 'cover_missing', 'collection_missing', 'not_signed_in']

async function removeQuietly(client: SupabaseClient, paths: readonly string[]): Promise<void> {
  if (!paths.length) return
  try {
    await client.storage.from(COLLECTION_COVER_BUCKET).remove([...paths])
  } catch {
    // Best effort: a leftover object is orphaned at worst.
  }
}

function offlineError<T>(): CollectionCoverResult<T> {
  return { data: null, error: 'offline' }
}

export function createCollectionCovers(client: SupabaseClient, { online = () => true }: { online?: () => boolean } = {}): CollectionCoverRepository {
  const bucket = () => client.storage.from(COLLECTION_COVER_BUCKET)

  return {
    async save(collectionId, file) {
      if (!online()) return offlineError()
      const memberId = await memberIdOf(client)
      if (!memberId) return { data: null, error: 'not_signed_in' }
      if (file.blob.size === 0) return { data: null, error: 'invalid_image' }
      if (file.blob.size > COLLECTION_COVER_MAX_BYTES) return { data: null, error: 'too_large' }
      if (file.type !== 'image/webp' && file.type !== 'image/jpeg') return { data: null, error: 'invalid_image' }
      if (file.blob.type && file.blob.type !== file.type) return { data: null, error: 'invalid_image' }
      const inputProblem = await inspectCoverFile(file.blob)
      if (inputProblem) return { data: null, error: inputProblem === 'too_large' ? 'too_large' : 'invalid_image' }

      let uploadedNew = false
      let path: string
      try {
        const hash = await collectionCoverHash(file.blob)
        path = collectionCoverPath(memberId, collectionId, hash, file.type)
        const uploaded = await bucket().upload(path, file.blob, { contentType: file.type, upsert: false, cacheControl: '31536000' })
        if (uploaded.error) {
          if (!isDuplicateUpload(uploaded.error as Failure)) return { data: null, error: mapCollectionCoverError(uploaded.error as Failure) }
        } else {
          uploadedNew = true
        }
        const rpc = await client.rpc('set_collection_cover', { p_collection: collectionId, p_path: path })
        if (rpc.error) {
          const mapped = mapCollectionCoverError({ ...rpc.error, status: rpc.status })
          if (uploadedNew && DEFINITIVE_RPC_REFUSALS.includes(mapped)) await removeQuietly(client, [path])
          return { data: null, error: mapped }
        }
        const previous = previousCover(rpc.data, memberId, collectionId)
        if (previous && previous !== path) await removeQuietly(client, [previous])
        return { data: { path, previousPath: previous, updatedAt: new Date().toISOString() }, error: null }
      } catch (error) {
        return { data: null, error: mapCollectionCoverError(error as Failure) }
      }
    },

    async remove(collectionId) {
      if (!online()) return offlineError()
      const memberId = await memberIdOf(client)
      if (!memberId) return { data: null, error: 'not_signed_in' }
      try {
        const rpc = await client.rpc('set_collection_cover', { p_collection: collectionId, p_path: null })
        if (rpc.error) return { data: null, error: mapCollectionCoverError({ ...rpc.error, status: rpc.status }) }
        const previous = previousCover(rpc.data, memberId, collectionId)
        if (previous) await removeQuietly(client, [previous])
        return { data: { path: null, previousPath: previous, updatedAt: new Date().toISOString() }, error: null }
      } catch (error) {
        return { data: null, error: mapCollectionCoverError(error as Failure) }
      }
    },

    async download(path) {
      try {
        const downloaded = await bucket().download(path)
        if (downloaded.error) return { data: null, error: mapCollectionCoverError(downloaded.error as Failure) }
        const blob = downloaded.data
        if (!blob || blob.size === 0) return { data: null, error: 'cover_missing' }
        if (blob.type && blob.type !== 'image/webp' && blob.type !== 'image/jpeg') return { data: null, error: 'invalid_image' }
        return { data: blob, error: null }
      } catch (error) {
        return { data: null, error: mapCollectionCoverError(error as Failure) }
      }
    },
  }
}

// --------------------------------------------------------------- folder clear

type CoverBucket = ReturnType<SupabaseClient['storage']['from']>

async function listFolderFiles(bucket: CoverBucket, prefix: string, depth = 0): Promise<string[] | null> {
  if (depth > 2) return []
  const names: string[] = []
  let offset = 0
  for (;;) {
    const { data, error } = await bucket.list(prefix, { limit: 100, offset })
    if (error) return null
    const entries = data ?? []
    if (!entries.length) break
    for (const entry of entries) {
      if (!entry.name) continue
      const full = `${prefix}/${entry.name}`
      if (entry.id == null) {
        const nested = await listFolderFiles(bucket, full, depth + 1)
        if (!nested) return null
        names.push(...nested)
      } else {
        names.push(full)
      }
    }
    offset += entries.length
    if (entries.length < 100) break
  }
  return names
}

async function removeFiles(bucket: CoverBucket, names: readonly string[]): Promise<boolean> {
  for (let i = 0; i < names.length; i += 100) {
    const { error } = await bucket.remove(names.slice(i, i + 100))
    if (error) return false
  }
  return true
}

/** Empties one Collection's folder under the member's Collection covers; true when nothing is left. */
export async function clearCollectionCovers(client: SupabaseClient, collectionId: string, memberId?: string | null): Promise<boolean> {
  const member = memberId ?? (await memberIdOf(client))
  if (!member) return false
  try {
    const bucket = client.storage.from(COLLECTION_COVER_BUCKET)
    const names = await listFolderFiles(bucket, `${member}/${collectionId}`)
    if (!names) return false
    return await removeFiles(bucket, names)
  } catch {
    return false
  }
}

/** Empties every Collection cover in the member's folder; true when nothing is left. */
export async function clearMemberCollectionCovers(client: SupabaseClient, memberId: string): Promise<boolean> {
  try {
    const bucket = client.storage.from(COLLECTION_COVER_BUCKET)
    const names = await listFolderFiles(bucket, memberId)
    if (!names) return false
    return await removeFiles(bucket, names)
  } catch {
    return false
  }
}

// ------------------------------------------------------------------- cache

export type CachedCollectionCover = { path: string; blob: Blob }

export type CollectionCoverCache = {
  read: (memberId: string, collectionId: string) => Promise<CachedCollectionCover | null>
  write: (memberId: string, collectionId: string, cover: CachedCollectionCover | null) => Promise<void>
}

const COVER_STORE = 'collectionCovers'

function cacheKey(memberId: string, collectionId: string): string {
  return `${memberId}/${collectionId}`
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

/** The cover blobs in the device's IndexedDB (`LOCAL_DATABASE`, store `collectionCovers`). */
export function indexedDbCollectionCoverCache(factory: IDBFactory, name = LOCAL_DATABASE): CollectionCoverCache {
  let opened: Promise<IDBDatabase> | null = null
  function open(): Promise<IDBDatabase> {
    if (!opened) {
      const pending = openLocalDatabase(factory, { name, onClose: () => (opened = null) }).catch((error: unknown) => {
        opened = null
        throw error
      })
      opened = pending
      return pending
    }
    return opened
  }
  return {
    async read(memberId, collectionId) {
      const db = await open()
      const found = (await request(db.transaction(COVER_STORE, 'readonly').objectStore(COVER_STORE).get(cacheKey(memberId, collectionId)))) as CachedCollectionCover | undefined
      return found && typeof found.path === 'string' && found.blob instanceof Blob ? { path: found.path, blob: found.blob } : null
    },
    async write(memberId, collectionId, cover) {
      const db = await open()
      const tx = db.transaction(COVER_STORE, 'readwrite')
      if (cover) tx.objectStore(COVER_STORE).put({ path: cover.path, blob: cover.blob }, cacheKey(memberId, collectionId))
      else tx.objectStore(COVER_STORE).delete(cacheKey(memberId, collectionId))
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
        tx.onabort = () => reject(tx.error)
      })
    },
  }
}

export function memoryCollectionCoverCache(): CollectionCoverCache {
  const saved = new Map<string, CachedCollectionCover>()
  return {
    async read(memberId, collectionId) {
      return saved.get(cacheKey(memberId, collectionId)) ?? null
    },
    async write(memberId, collectionId, cover) {
      if (cover) saved.set(cacheKey(memberId, collectionId), cover)
      else saved.delete(cacheKey(memberId, collectionId))
    },
  }
}

/** Drops one collection's cached cover from IndexedDB (ignored when there is none). */
export async function forgetCollectionCover(memberId: string, collectionId: string, factory?: IDBFactory | null): Promise<void> {
  const target = factory ?? (typeof indexedDB === 'undefined' ? null : indexedDB)
  if (!target) return
  try {
    await indexedDbCollectionCoverCache(target).write(memberId, collectionId, null)
  } catch {
    // No IndexedDB or no room: nothing to purge.
  }
}
