import type { SupabaseClient } from '@supabase/supabase-js'
import { openLocalDatabase, LOCAL_DATABASE } from './localData'
import { imageHash, stripMetadata } from './imageRules'

export { metadataIn, stripMetadata, type MetadataKind } from './imageRules'

/**
 * The member's profile photo (issue #156): made on the device, kept in the
 * private `avatars` bucket, shown to her alone, and kept on the device for an
 * offline start (supabase/migrations/20261009120000_avatars.sql).
 *
 * Made on the device: the picked picture is cut to the square she placed in
 * the crop sheet, scaled to 512 px and 128 px (never up), and encoded again
 * through a canvas, WebP where the browser can (Chrome, Firefox) and JPEG
 * where it cannot (Safari hands PNG back for WebP). A canvas encodes pixels
 * only, so the EXIF block of a phone's photo (the GPS position, the camera,
 * the time) never reaches the file; `stripMetadata` then takes out whatever
 * metadata segment an encoder might add anyway, so the rule does not depend
 * on a browser. Each file aims at ≤ 100 kB: the quality steps down until it
 * fits (a 512 px WebP is usually 20–50 kB at the first step).
 *
 * Stored as `<member id>/<hash>.<webp|jpg>` and `<member id>/<hash>-128.<ext>`,
 * the hash the first 32 hex digits of the large file's SHA-256: a new photo is a
 * new path, so the device knows from `accounts.avatar_path` alone whether its
 * copy is the current one, and no URL needs a cache-busting query.
 *
 * Framework-free like every repository here: the browser's canvas is one
 * implementation of `AvatarRaster` (utils/avatarRaster.ts), the tests drive
 * the same pipeline through sharp, and a native port copies the rules.
 */

export const AVATAR_BUCKET = 'avatars'
/** The photo's side in pixels: the Profile's ring at 3× and then some. */
export const AVATAR_SIDE = 512
/** The small copy's side: the tab header's avatar at 3×. */
export const AVATAR_SMALL_SIDE = 128
/** What each file aims at; the bucket refuses anything over 256 kB. */
export const AVATAR_MAX_BYTES = 100_000
/** The qualities tried in turn until a file fits `AVATAR_MAX_BYTES`. */
export const AVATAR_QUALITIES = [0.86, 0.78, 0.7, 0.6, 0.5, 0.4] as const

export type AvatarType = 'image/webp' | 'image/jpeg'

/** The two files of a photo, ready to upload. */
export type AvatarFiles = { large: Blob; small: Blob; type: AvatarType }

/**
 * The cut-out square of the picked picture, drawn and encoded at a side. The
 * blob's `type` is what the encoder really made: a browser that cannot encode
 * the asked type answers with another one (PNG), and the pipeline falls back.
 */
export type AvatarRaster = {
  encode: (side: number, type: AvatarType, quality: number) => Promise<Blob>
}

/** The two sides for a cut-out of `cropSize` pixels of the original: at most 512 and 128, never upscaled. */
export function avatarSides(cropSize: number): { large: number; small: number } {
  const large = Math.max(1, Math.min(AVATAR_SIDE, Math.floor(cropSize)))
  return { large, small: Math.min(AVATAR_SMALL_SIDE, large) }
}

async function encodeSide(raster: AvatarRaster, side: number, type: AvatarType): Promise<Blob | null> {
  let last: Blob | null = null
  for (const quality of AVATAR_QUALITIES) {
    const blob = await raster.encode(side, type, quality)
    if (blob.type !== type) return null
    last = blob
    if (blob.size <= AVATAR_MAX_BYTES) break
  }
  if (!last) return null
  return new Blob([stripMetadata(new Uint8Array(await last.arrayBuffer())) as Uint8Array<ArrayBuffer>], { type })
}

/**
 * The photo's two files from the cut-out: WebP if the encoder makes WebP,
 * else JPEG for both, each stepped down in quality to fit and stripped of
 * every metadata segment.
 */
export async function encodeAvatar(raster: AvatarRaster, cropSize: number): Promise<AvatarFiles> {
  const sides = avatarSides(cropSize)
  for (const type of ['image/webp', 'image/jpeg'] as const) {
    const large = await encodeSide(raster, sides.large, type)
    if (!large) continue
    const small = await encodeSide(raster, sides.small, type)
    if (small) return { large, small, type }
  }
  throw new Error('avatar encoding failed')
}
// ------------------------------------------------------------------ paths

const EXTENSION: Record<AvatarType, string> = { 'image/webp': 'webp', 'image/jpeg': 'jpg' }

/** The first 32 hex digits of the file's SHA-256. */
export async function avatarHash(file: Blob): Promise<string> {
  return imageHash(file)
}

/** Where a photo's two files go in the bucket. */
export function avatarPaths(memberId: string, hash: string, type: AvatarType): { large: string; small: string } {
  const large = `${memberId}/${hash}.${EXTENSION[type]}`
  return { large, small: smallAvatarPath(large) }
}

/** The small copy's path for a photo's path: `<id>/<hash>-128.<ext>`. */
export function smallAvatarPath(path: string): string {
  return path.replace(/\.(webp|jpg)$/, '-128.$1')
}

// ------------------------------------------------------------- the repository

export type AvatarErrorCode =
  /** No connection: refused before anything was sent, or the request never came back. */
  | 'offline'
  | 'not_signed_in'
  /** The bucket refused a file (over 256 kB, or a type it does not take). */
  | 'too_large'
  /** The account names a photo whose files are not in the bucket (a restored backup: Storage is not in it). */
  | 'missing'
  | 'unknown'

export type AvatarResult<T> = { data: T; error: null } | { data: null; error: AvatarErrorCode }

/** The photo the account names, and since when. */
export type AvatarState = { path: string | null; updatedAt: string | null }

export type AvatarRepository = {
  /** What her account says: the photo's path, or null for initials. */
  current: () => Promise<AvatarResult<AvatarState>>
  /** The photo's two files, downloaded with her session. */
  download: (path: string) => Promise<AvatarResult<{ large: Blob; small: Blob }>>
  /** Uploads a photo, points her account at it, and deletes the files of the one before. Refused offline. */
  save: (files: AvatarFiles) => Promise<AvatarResult<AvatarState>>
  /** Back to initials: her account names no photo and her folder is emptied. Refused offline. */
  remove: () => Promise<AvatarResult<AvatarState>>
}

type Failure = { message?: string; code?: string; status?: number; statusCode?: string | number; name?: string }

function mapError(failure: Failure): AvatarErrorCode {
  const message = failure.message ?? ''
  const status = Number(failure.status ?? failure.statusCode ?? 0)
  if (message.includes('not_signed_in') || failure.code === '42501' || status === 401 || status === 403) return 'not_signed_in'
  if (status === 413 || /payload too large|exceeded the maximum|mime type/i.test(message)) return 'too_large'
  if (status === 404 || /not.?found/i.test(message)) return 'missing'
  // supabase-js answers a request that never came back without a status.
  if (!status || failure.name === 'StorageUnknownError') return 'offline'
  return 'unknown'
}

async function memberIdOf(client: SupabaseClient): Promise<string | null> {
  const { data } = await client.auth.getSession()
  return data.session?.user.id ?? null
}

/**
 * Deletes every file in the member's folder through the Storage API (the only
 * way: storage.protect_delete refuses it from SQL), except `keep`. True when
 * the folder holds nothing else any more. Used to tidy up after a new photo,
 * on Remove, and before the account is deleted (data/auth.ts).
 */
export async function clearAvatarFolder(client: SupabaseClient, memberId: string, keep: readonly string[] = []): Promise<boolean> {
  const bucket = client.storage.from(AVATAR_BUCKET)
  for (let round = 0; round < 10; round++) {
    const { data, error } = await bucket.list(memberId, { limit: 100 })
    if (error) return false
    const names = (data ?? []).map((o) => `${memberId}/${o.name}`).filter((name) => !keep.includes(name))
    if (!names.length) return true
    const removed = await bucket.remove(names)
    if (removed.error) return false
  }
  return false
}

export function createAvatar(client: SupabaseClient, { online = () => true }: { online?: () => boolean } = {}): AvatarRepository {
  const bucket = () => client.storage.from(AVATAR_BUCKET)

  return {
    async current() {
      // RLS hands her her own account row only.
      const { data, error } = await client.from('accounts').select('avatar_path, avatar_updated_at').maybeSingle()
      if (error) return { data: null, error: mapError(error) }
      return { data: { path: data?.avatar_path ?? null, updatedAt: data?.avatar_updated_at ?? null }, error: null }
    },

    async download(path) {
      const [large, small] = await Promise.all([bucket().download(path), bucket().download(smallAvatarPath(path))])
      const failed = large.error ?? small.error
      if (failed) return { data: null, error: mapError(failed as Failure) }
      const largeData = large.data
      const smallData = small.data
      if (!largeData || !smallData) return { data: null, error: 'offline' }
      return { data: { large: largeData, small: smallData }, error: null }
    },

    async save(files) {
      if (!online()) return { data: null, error: 'offline' }
      const memberId = await memberIdOf(client)
      if (!memberId) return { data: null, error: 'not_signed_in' }
      const paths = avatarPaths(memberId, await avatarHash(files.large), files.type)
      // Upserted: the same photo saved twice is the same path, and replacing it is harmless.
      const options = { contentType: files.type, upsert: true, cacheControl: '31536000' }
      for (const [path, file] of [[paths.large, files.large], [paths.small, files.small]] as const) {
        const { error } = await bucket().upload(path, file, options)
        if (error) return { data: null, error: mapError(error as Failure) }
      }
      const { error, status } = await client.rpc('set_avatar', { p_path: paths.large })
      if (error) return { data: null, error: status ? mapError({ ...error, status }) : 'offline' }
      // The photo before and anything a broken upload left behind; a failure only leaves a file to tidy next time.
      await clearAvatarFolder(client, memberId, [paths.large, paths.small])
      return { data: { path: paths.large, updatedAt: new Date().toISOString() }, error: null }
    },

    async remove() {
      if (!online()) return { data: null, error: 'offline' }
      const memberId = await memberIdOf(client)
      if (!memberId) return { data: null, error: 'not_signed_in' }
      const { error, status } = await client.rpc('set_avatar', { p_path: null })
      if (error) return { data: null, error: status ? mapError({ ...error, status }) : 'offline' }
      await clearAvatarFolder(client, memberId)
      return { data: { path: null, updatedAt: new Date().toISOString() }, error: null }
    },
  }
}

// ------------------------------------------------------------- on the device

/** The photo as the device keeps it for an offline start: the path it is, and its two files. */
export type CachedAvatar = { path: string; large: Blob; small: Blob }

export type AvatarCache = {
  read: (memberId: string) => Promise<CachedAvatar | null>
  write: (memberId: string, avatar: CachedAvatar | null) => Promise<void>
}

const STORE = 'avatars'

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

/**
 * The photo in the device's IndexedDB database (`LOCAL_DATABASE`, store
 * `avatars`, one record per member): signing out deletes the database, and the
 * photo with it. Blobs rather than a service-worker cache: the files are
 * downloaded with her session, not fetched by URL, and a record is atomic.
 */
export function indexedDbAvatarCache(factory: IDBFactory, name = LOCAL_DATABASE): AvatarCache {
  let opened: Promise<IDBDatabase> | null = null
  function open(): Promise<IDBDatabase> {
    opened ??= openLocalDatabase(factory, { name, onClose: () => (opened = null) }).catch((error) => {
      opened = null
      throw error
    })
    return opened
  }
  return {
    async read(memberId) {
      const db = await open()
      const found = (await request(db.transaction(STORE, 'readonly').objectStore(STORE).get(memberId))) as CachedAvatar | undefined
      return found?.path && found.large instanceof Blob && found.small instanceof Blob ? found : null
    },
    async write(memberId, avatar) {
      const db = await open()
      const tx = db.transaction(STORE, 'readwrite')
      if (avatar) tx.objectStore(STORE).put(avatar, memberId)
      else tx.objectStore(STORE).delete(memberId)
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
        tx.onabort = () => reject(tx.error)
      })
    },
  }
}

/** The cache in memory only (the tests; a browser without IndexedDB). */
export function memoryAvatarCache(): AvatarCache {
  const saved = new Map<string, CachedAvatar>()
  return {
    async read(memberId) {
      return saved.get(memberId) ?? null
    },
    async write(memberId, avatar) {
      if (avatar) saved.set(memberId, avatar)
      else saved.delete(memberId)
    },
  }
}

// ------------------------------------------------------- other members' photos

/** How long a failed download of another member's photo waits before the next `photoOf` asks again. */
export const MEMBER_PHOTO_RETRY_MS = 60_000

/**
 * What the device does with another member's photo, given the record it keeps
 * for her (its path, or null for none) and the path her card carries now (null:
 * she has none, or the caller may not see it: blocked, removed, gone private).
 * - `none`: nothing kept, nothing to show.
 * - `keep`: the record is the current photo.
 * - `fetch`: a photo the device does not have (or an older one): download it and replace the record.
 * - `delete`: the card shows none, so the record goes: her face must not stay on this device.
 */
export type MemberPhotoPlan = 'none' | 'keep' | 'fetch' | 'delete'

export function memberPhotoPlan(kept: string | null, card: string | null): MemberPhotoPlan {
  if (!card) return kept ? 'delete' : 'none'
  return kept === card ? 'keep' : 'fetch'
}

/** A failed download is tried again once a minute has passed (or when it failed for another path). */
export function mayRetryMemberPhoto(failed: { path: string; at: number } | null, path: string, now: number): boolean {
  return !failed || failed.path !== path || now - failed.at >= MEMBER_PHOTO_RETRY_MS
}
