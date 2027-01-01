import { createHash } from 'node:crypto'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { createAuth } from '@/data/auth'
import { createCollections } from '@/data/collections'
import {
  clampCoverRect,
  clampCoverPan,
  clearCollectionCovers,
  clearMemberCollectionCovers,
  collectionCoverHash,
  collectionCoverPath,
  encodeCollectionCover,
  coverCropRect,
  coverFrame,
  createCollectionCovers,
  indexedDbCollectionCoverCache,
  initialCoverCrop,
  inspectCoverFile,
  isOwnCollectionCoverPath,
  mapCollectionCoverError,
  memoryCollectionCoverCache,
  panCoverCrop,
  validateCoverDimensions,
  zoomCoverCrop,
  COLLECTION_COVER_MAX_BYTES,
  COLLECTION_COVER_SOURCE_MAX_BYTES,
  type CollectionCoverFile,
  type CollectionCoverRaster,
  type CollectionCoverType,
  type CoverRect,
} from '@/data/collectionCover'
import { LOCAL_DATABASE_VERSION, LOCAL_STORES, openLocalDatabase } from '@/data/localData'
import { createSender, type OutboxItem } from '@/data/outbox'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Collection cover data layer, stack-free: the 2:3 crop and encode pipeline
 * through sharp, the path/hash shape, input validation, the repository against
 * an in-memory fake Supabase/Storage (order, cleanup, error mapping), folder
 * cleanup for account/Collection deletion, and the IndexedDB cache.
 */

const MEMBER = '11111111-1111-4111-8111-111111111111'
const COLLECTION = '22222222-2222-4222-8222-222222222222'
const OTHER_MEMBER = '33333333-3333-4333-8333-333333333333'
const OTHER_COLLECTION = '44444444-4444-4444-8444-444444444444'
const OLD_HASH = 'a'.repeat(32)
const OLD_PATH = `${MEMBER}/${COLLECTION}/${OLD_HASH}.webp`

const GPS_EXIF = {
  IFD0: { Make: 'BetterReads Test Camera', Model: 'Pocket', Copyright: 'Ida' },
  IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '52/1 31/1 12/1', GPSLongitudeRef: 'E', GPSLongitude: '13/1 24/1 36/1' },
}
const XMP = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" dc:creator="Ida"/></rdf:RDF></x:xmpmeta>'

async function phonePhoto(format: 'jpeg' | 'webp' = 'jpeg'): Promise<Buffer> {
  const width = 1600
  const height = 1200
  const pixels = Buffer.alloc(width * height * 3)
  let seed = 7
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      const grain = (seed % 17) - 8
      const i = (y * width + x) * 3
      pixels[i] = Math.max(0, Math.min(255, (x / width) * 200 + 30 + grain))
      pixels[i + 1] = Math.max(0, Math.min(255, (y / height) * 160 + 50 + grain))
      pixels[i + 2] = Math.max(0, Math.min(255, 120 + grain))
    }
  }
  const image = sharp(pixels, { raw: { width, height, channels: 3 } }).withExif(GPS_EXIF).withXmp(XMP)
  return format === 'jpeg' ? image.jpeg({ quality: 92 }).toBuffer() : image.webp({ quality: 92 }).toBuffer()
}

async function tinyCover(type: CollectionCoverType = 'image/webp'): Promise<Blob> {
  const image = sharp({ create: { width: 8, height: 12, channels: 3, background: { r: 40, g: 90, b: 120 } } })
  const bytes = type === 'image/webp' ? await image.webp().toBuffer() : await image.jpeg().toBuffer()
  return new Blob([new Uint8Array(bytes)], { type })
}

function sharpCoverRaster(input: Buffer, rect: CoverRect, { copiesMetadata = true, webp = true } = {}): CollectionCoverRaster & { asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    async encode(type, quality) {
      asked.push(`${type} ${quality}`)
      let image = sharp(input)
        .extract({ left: Math.round(rect.x), top: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) })
        .resize(512, 768)
      if (copiesMetadata) image = image.keepMetadata()
      if (type === 'image/webp' && !webp) return new Blob([new Uint8Array(await image.png().toBuffer())], { type: 'image/png' })
      const out = type === 'image/webp' ? image.webp({ quality: Math.round(quality * 100) }) : image.jpeg({ quality: Math.round(quality * 100) })
      return new Blob([new Uint8Array(await out.toBuffer())], { type })
    },
  }
}

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer())

// ------------------------------------------------------------------- crop

describe('the 2:3 cover crop', () => {
  const image = { width: 4000, height: 3000 }
  const frame = coverFrame(300)

  it('makes a 2:3 frame with an exact integer height', () => {
    expect(frame).toEqual({ width: 300, height: 450 })
    expect(coverFrame(301)).toEqual({ width: 300, height: 450 })
  })

  it('starts at zoom 1 with the largest 2:3 crop in the middle', () => {
    const state = initialCoverCrop(image, frame)
    const rect = coverCropRect(state, image, frame)
    expect(rect).toEqual({ x: 1000, y: 0, width: 2000, height: 3000 })
    expect(rect.width / rect.height).toBeCloseTo(2 / 3, 12)
  })

  it('never leaves a gap in the frame and clamps zoom to 1..4', () => {
    const state = panCoverCrop(initialCoverCrop(image, frame), 10_000, -10_000, image, frame)
    expect(state.x).toBe(0)
    expect(coverCropRect(state, image, frame)).toEqual({ x: 0, y: 0, width: 2000, height: 3000 })
    const other = panCoverCrop(state, -10_000, 0, image, frame)
    expect(coverCropRect(other, image, frame).x).toBe(2000)
    expect(clampCoverPan({ zoom: 99, x: 0, y: 0 }, image, frame).zoom).toBe(4)
    expect(clampCoverPan({ zoom: 0.1, x: 0, y: 0 }, image, frame).zoom).toBe(1)
  })

  it('zooms around the point under the fingers keeping the 2:3 rect', () => {
    const start = initialCoverCrop(image, frame)
    const zoomed = zoomCoverCrop(start, 2, { x: 150, y: 225 }, image, frame)
    expect(zoomed.zoom).toBe(2)
    const rect = coverCropRect(zoomed, image, frame)
    expect(rect.width).toBe(1000)
    expect(rect.height).toBe(1500)
    expect(rect.width / rect.height).toBeCloseTo(2 / 3, 12)
    expect(rect.x).toBe(1500)
    expect(rect.y).toBe(750)
  })

  it('clamps an explicit rect to 2:3 inside the picture', () => {
    expect(clampCoverRect({ x: -10, y: 5000, width: 5000, height: 10 }, image)).toEqual({ x: 0, y: 0, width: 2000, height: 3000 })
    expect(clampCoverRect({ x: 100, y: 100, width: 300, height: 10 }, image)).toEqual({ x: 100, y: 100, width: 300, height: 450 })
  })
})

// ----------------------------------------------------------------- encode

describe('the cover made on the device', () => {
  it('is a 512×768 WebP with EXIF, GPS and XMP stripped and ≤ 512 kB', async () => {
    const photo = await phonePhoto()
    const frame = coverFrame(300)
    const rect = coverCropRect(initialCoverCrop({ width: 1600, height: 1200 }, frame), { width: 1600, height: 1200 }, frame)
    expect(rect.width / rect.height).toBeCloseTo(2 / 3, 12)
    const files = await encodeCollectionCover(sharpCoverRaster(photo, rect))
    expect(files.type).toBe('image/webp')
    expect({ width: files.width, height: files.height }).toEqual({ width: 512, height: 768 })
    expect(files.blob.type).toBe('image/webp')
    expect(files.blob.size).toBeLessThanOrEqual(COLLECTION_COVER_MAX_BYTES)
    const bytes = await bytesOf(files.blob)
    expect((await sharp(bytes).metadata()).exif).toBeUndefined()
    expect(Buffer.from(bytes).toString('latin1')).not.toContain('BetterReads Test Camera')
    const meta = await sharp(bytes).metadata()
    expect({ format: meta.format, width: meta.width, height: meta.height, exif: meta.exif, xmp: meta.xmp, icc: meta.icc }).toEqual({
      format: 'webp',
      width: 512,
      height: 768,
      exif: undefined,
      xmp: undefined,
      icc: undefined,
    })
  })

  it('falls back to JPEG when the encoder cannot make WebP', async () => {
    const photo = await phonePhoto()
    const rect = { x: 400, y: 0, width: 800, height: 1200 }
    const raster = sharpCoverRaster(photo, rect, { webp: false })
    const files = await encodeCollectionCover(raster)
    expect(files.type).toBe('image/jpeg')
    expect(raster.asked[0]).toBe('image/webp 0.86')
    expect(raster.asked).toContain('image/jpeg 0.86')
    expect(files.blob.type).toBe('image/jpeg')
    expect(files.blob.size).toBeLessThanOrEqual(COLLECTION_COVER_MAX_BYTES)
    const meta = await sharp(await bytesOf(files.blob)).metadata()
    expect({ format: meta.format, width: meta.width, height: meta.height, exif: meta.exif, xmp: meta.xmp }).toEqual({
      format: 'jpeg',
      width: 512,
      height: 768,
      exif: undefined,
      xmp: undefined,
    })
  })

  it('steps the quality down until a file fits and rejects one that never does', async () => {
    const sizes: Record<string, number> = { '0.86': 900_000, '0.78': 600_000, '0.7': 400_000 }
    const asked: string[] = []
    const raster: CollectionCoverRaster = {
      async encode(type, quality) {
        asked.push(`${type} ${quality}`)
        const size = sizes[String(quality)] ?? 40_000
        return new Blob([new Uint8Array(size)], { type })
      },
    }
    const files = await encodeCollectionCover(raster)
    expect(asked).toEqual(['image/webp 0.86', 'image/webp 0.78', 'image/webp 0.7'])
    expect(files.type).toBe('image/webp')
    expect(files.blob.size).toBe(400_000)

    const stubborn: CollectionCoverRaster = { encode: async (_type, _quality) => new Blob([new Uint8Array(600_000)], { type: _type }) }
    await expect(encodeCollectionCover(stubborn)).rejects.toThrow('collection cover encoding failed')
  })

  it('rejects empty, SVG, wrong-type, unreadable and oversize inputs', async () => {
    expect(await inspectCoverFile(new Blob([]))).toBe('empty')
    expect(await inspectCoverFile(new Blob(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], { type: 'image/svg+xml' }))).toBe('invalid_type')
    expect(await inspectCoverFile(new Blob(['<svg></svg>'], { type: 'image/png' }))).toBe('invalid_type')
    expect(await inspectCoverFile(new Blob(['not an image'], { type: 'image/png' }))).toBe('unreadable')
    expect(await inspectCoverFile(new Blob(['x'], { type: 'text/plain' }))).toBe('invalid_type')
    expect(await inspectCoverFile(new Blob([new Uint8Array(10)], { type: 'image/webp' }))).toBe('unreadable')
    expect(await inspectCoverFile({ size: COLLECTION_COVER_SOURCE_MAX_BYTES + 1, type: 'image/webp' } as Blob)).toBe('too_large')
    expect(await inspectCoverFile(await tinyCover())).toBeNull()
    expect(validateCoverDimensions({ width: 0, height: 10 })).toBe('unreadable')
    expect(validateCoverDimensions({ width: 12_001, height: 10 })).toBe('too_large')
    expect(validateCoverDimensions({ width: 12_000, height: 12_000 })).toBe('too_large')
    expect(validateCoverDimensions({ width: 512, height: 768 })).toBeNull()
  })
})

// ------------------------------------------------------------------ paths

describe('cover paths and hashes', () => {
  it('are the first 32 lowercase hex of SHA-256 under member/collection', async () => {
    const blob = await tinyCover()
    const hash = await collectionCoverHash(blob)
    const bytes = new Uint8Array(await blob.arrayBuffer())
    const expected = createHash('sha256').update(bytes).digest('hex').slice(0, 32)
    expect(hash).toBe(expected)
    expect(hash).toMatch(/^[0-9a-f]{32}$/)
    expect(await collectionCoverHash(blob)).toBe(hash)
    const path = collectionCoverPath(MEMBER, COLLECTION, hash, 'image/webp')
    expect(path).toBe(`${MEMBER}/${COLLECTION}/${hash}.webp`)
    expect(path).toMatch(new RegExp(`^${MEMBER}/${COLLECTION}/[0-9a-f]{32}\\.webp$`))
    expect(() => collectionCoverPath(MEMBER, COLLECTION, 'AB'.repeat(16), 'image/webp')).toThrow()
    expect(() => collectionCoverPath(MEMBER, COLLECTION, 'ab', 'image/webp')).toThrow()
    expect(isOwnCollectionCoverPath(path, MEMBER, COLLECTION)).toBe(true)
    expect(isOwnCollectionCoverPath(path, OTHER_MEMBER, COLLECTION)).toBe(false)
    expect(isOwnCollectionCoverPath(path, MEMBER, OTHER_COLLECTION)).toBe(false)
    expect(isOwnCollectionCoverPath(`${MEMBER}/${COLLECTION}/../x.webp`, MEMBER, COLLECTION)).toBe(false)
  })
})

// ------------------------------------------------------------- fake backend

type FakeFailure = { message?: string; code?: string; status?: number; statusCode?: string | number; name?: string }
type FakeRpc = (fn: string, args: Record<string, unknown>) => { data?: unknown; error?: FakeFailure | null; status?: number }

type FakeOptions = {
  memberId?: string | null
  files?: Record<string, Record<string, Blob>>
  rpc?: FakeRpc
  uploadError?: (path: string) => FakeFailure | null
  removeError?: (bucket: string, paths: string[]) => FakeFailure | null
  downloadError?: (path: string) => FakeFailure | null
}

function fakeClient(options: FakeOptions = {}) {
  const files = new Map<string, Map<string, Blob>>()
  for (const [bucket, entries] of Object.entries(options.files ?? {})) files.set(bucket, new Map(Object.entries(entries)))
  const calls: string[] = []
  const uploads: { bucket: string; path: string; options: Record<string, unknown> }[] = []
  const bucketMap = (name: string) => {
    let map = files.get(name)
    if (!map) {
      map = new Map()
      files.set(name, map)
    }
    return map
  }
  const bucketApi = (bucket: string) => ({
    async upload(path: string, blob: Blob, uploadOptions: Record<string, unknown> = {}) {
      calls.push(`upload:${bucket}:${path}`)
      uploads.push({ bucket, path, options: uploadOptions })
      const failure = options.uploadError?.(path) ?? null
      if (failure) return { data: null, error: failure }
      const map = bucketMap(bucket)
      if (map.has(path) && !uploadOptions.upsert) return { data: null, error: { message: 'The resource already exists', statusCode: '409' } }
      map.set(path, blob)
      return { data: { path }, error: null }
    },
    async remove(paths: string[]) {
      calls.push(`remove:${bucket}:${paths.join(',')}`)
      const failure = options.removeError?.(bucket, paths) ?? null
      if (failure) return { data: null, error: failure }
      const map = bucketMap(bucket)
      for (const path of paths) map.delete(path)
      return { data: paths.map((name) => ({ name })), error: null }
    },
    async list(prefix: string, listOptions: { limit?: number; offset?: number } = {}) {
      calls.push(`list:${bucket}:${prefix}${listOptions.offset ? `:${listOptions.offset}` : ''}`)
      const map = bucketMap(bucket)
      const base = prefix ? `${prefix}/` : ''
      const folders = new Set<string>()
      const items: { name: string; id: string | null }[] = []
      for (const key of map.keys()) {
        if (!key.startsWith(base)) continue
        const rest = key.slice(base.length)
        const slash = rest.indexOf('/')
        if (slash >= 0) folders.add(rest.slice(0, slash))
        else items.push({ name: rest, id: `id:${key}` })
      }
      const entries = [...[...folders].sort().map((name) => ({ name, id: null })), ...items]
      const offset = listOptions.offset ?? 0
      return { data: entries.slice(offset, offset + (listOptions.limit ?? 100)), error: null }
    },
    async download(path: string) {
      calls.push(`download:${bucket}:${path}`)
      const failure = options.downloadError?.(path) ?? null
      if (failure) return { data: null, error: failure }
      const blob = bucketMap(bucket).get(path)
      if (!blob) return { data: null, error: { message: 'Object not found', status: 404 } }
      return { data: blob, error: null }
    },
  })
  const client = {
    auth: {
      async getSession() {
        return { data: { session: options.memberId === null ? null : { user: { id: options.memberId ?? MEMBER } } }, error: null }
      },
      async signOut() {
        calls.push('signOut')
      },
    },
    storage: { from: (bucket: string) => bucketApi(bucket) },
    async rpc(fn: string, args: Record<string, unknown>) {
      calls.push(`rpc:${fn}:${JSON.stringify(args)}`)
      const result = await (options.rpc ?? (() => ({ data: null, error: null, status: 200 })))(fn, args)
      return { data: null, error: null, status: 200, ...result }
    },
  } as unknown as SupabaseClient
  return { client, calls, files, uploads }
}

async function coverFile(type: CollectionCoverType = 'image/webp'): Promise<CollectionCoverFile> {
  const blob = await tinyCover(type)
  return { blob, type, width: 512, height: 768 }
}

async function savedPathFor(file: CollectionCoverFile): Promise<string> {
  return collectionCoverPath(MEMBER, COLLECTION, await collectionCoverHash(file.blob), file.type)
}

// --------------------------------------------------------------- repository

describe('the cover repository', () => {
  it('uploads, calls the RPC, then deletes the previous object', async () => {
    const file = await coverFile()
    const path = await savedPathFor(file)
    const oldBlob = await tinyCover()
    const backend = fakeClient({
      files: { 'collection-covers': { [OLD_PATH]: oldBlob } },
      rpc: () => ({ data: OLD_PATH, error: null, status: 200 }),
    })
    const cover = createCollectionCovers(backend.client)
    const result = await cover.save(COLLECTION, file)
    expect(result).toEqual({ data: { path, previousPath: OLD_PATH, updatedAt: expect.any(String) }, error: null })
    expect(backend.calls).toEqual([
      `upload:collection-covers:${path}`,
      `rpc:set_collection_cover:${JSON.stringify({ p_collection: COLLECTION, p_path: path })}`,
      `remove:collection-covers:${OLD_PATH}`,
    ])
    expect(backend.uploads[0]?.options).toMatchObject({ contentType: 'image/webp', upsert: false, cacheControl: '31536000' })
    expect(backend.files.get('collection-covers')?.has(path)).toBe(true)
    expect(backend.files.get('collection-covers')?.has(OLD_PATH)).toBe(false)
  })

  it('does not delete when the previous path is null, malformed, or the same path', async () => {
    const file = await coverFile()
    const path = await savedPathFor(file)
    for (const previous of [null, `${OTHER_MEMBER}/${COLLECTION}/${OLD_HASH}.webp`, path]) {
      const backend = fakeClient({
        files: previous === path ? { 'collection-covers': { [path]: file.blob } } : {},
        rpc: () => ({ data: previous, error: null, status: 200 }),
      })
      const result = await createCollectionCovers(backend.client).save(COLLECTION, file)
      expect(result.error).toBeNull()
      expect(result.data?.path).toBe(path)
      expect(result.data?.previousPath).toBe(previous === path ? path : null)
      expect(backend.calls.filter((call) => call.startsWith('remove:'))).toEqual([])
    }
  })

  it('cleans up the newly uploaded object when the RPC definitively refuses, not when offline', async () => {
    for (const [message, code, status, expected] of [
      ['collection_missing', 'P0002', 400, 'collection_missing'],
      ['cover_path_invalid', '22023', 400, 'cover_path_invalid'],
      ['cover_missing', '22023', 400, 'cover_missing'],
      ['not_signed_in', '42501', 400, 'not_signed_in'],
    ] as const) {
      const file = await coverFile()
      const path = await savedPathFor(file)
      const backend = fakeClient({ rpc: () => ({ error: { message, code }, status }) })
      const result = await createCollectionCovers(backend.client).save(COLLECTION, file)
      expect(result).toEqual({ data: null, error: expected })
      expect(backend.calls).toEqual([
        `upload:collection-covers:${path}`,
        `rpc:set_collection_cover:${JSON.stringify({ p_collection: COLLECTION, p_path: path })}`,
        `remove:collection-covers:${path}`,
      ])
      expect(backend.files.get('collection-covers')?.size).toBe(0)
    }

    const file = await coverFile()
    const backend = fakeClient({ rpc: () => ({ error: { message: 'TypeError: fetch failed' }, status: 0 }) })
    const result = await createCollectionCovers(backend.client).save(COLLECTION, file)
    expect(result).toEqual({ data: null, error: 'offline' })
    expect(backend.calls.some((call) => call.startsWith('remove:collection-covers:'))).toBe(false)
  })

  it('refuses offline, signed out, empty, oversize, wrong-typed and unreadable files before sending', async () => {
    const file = await coverFile()
    expect(await createCollectionCovers(fakeClient({ rpc: () => ({ data: null }) }).client, { online: () => false }).save(COLLECTION, file)).toEqual({ data: null, error: 'offline' })
    const signedOut = fakeClient({ memberId: null })
    expect(await createCollectionCovers(signedOut.client).save(COLLECTION, file)).toEqual({ data: null, error: 'not_signed_in' })
    expect(signedOut.calls).toEqual([])

    const empty = fakeClient()
    expect(await createCollectionCovers(empty.client).save(COLLECTION, { blob: new Blob([]), type: 'image/webp', width: 512, height: 768 })).toEqual({ data: null, error: 'invalid_image' })
    expect(empty.calls).toEqual([])

    const huge = fakeClient()
    const hugeBlob = new Blob([new Uint8Array(COLLECTION_COVER_MAX_BYTES + 1)], { type: 'image/webp' })
    expect(await createCollectionCovers(huge.client).save(COLLECTION, { blob: hugeBlob, type: 'image/webp', width: 512, height: 768 })).toEqual({ data: null, error: 'too_large' })
    expect(huge.calls).toEqual([])

    const wrong = fakeClient()
    expect(await createCollectionCovers(wrong.client).save(COLLECTION, { blob: await tinyCover('image/webp'), type: 'image/jpeg', width: 512, height: 768 })).toEqual({ data: null, error: 'invalid_image' })
    expect(wrong.calls).toEqual([])

    const garbage = fakeClient()
    expect(await createCollectionCovers(garbage.client).save(COLLECTION, { blob: new Blob(['garbage'], { type: 'image/webp' }), type: 'image/webp', width: 512, height: 768 })).toEqual({ data: null, error: 'invalid_image' })
    expect(garbage.calls).toEqual([])
  })

  it('maps upload and download failures, and clears with the old object deleted after the RPC', async () => {
    const file = await coverFile()
    const uploadFailed = fakeClient({ uploadError: () => ({ message: 'payload too large', status: 413 }) })
    expect(await createCollectionCovers(uploadFailed.client).save(COLLECTION, file)).toEqual({ data: null, error: 'too_large' })

    const typeFailed = fakeClient({ uploadError: () => ({ message: 'mime type image/png is not supported', status: 400 }) })
    expect(await createCollectionCovers(typeFailed.client).save(COLLECTION, file)).toEqual({ data: null, error: 'invalid_image' })

    const downloadBackend = fakeClient({ files: { 'collection-covers': { [OLD_PATH]: await tinyCover() } } })
    const downloaded = await createCollectionCovers(downloadBackend.client).download(OLD_PATH)
    expect(downloaded.error).toBeNull()
    expect(downloaded.data?.type).toBe('image/webp')
    expect(await createCollectionCovers(downloadBackend.client).download(`${MEMBER}/${COLLECTION}/${'b'.repeat(32)}.webp`)).toEqual({ data: null, error: 'cover_missing' })

    const downloadErrors = fakeClient({ downloadError: () => ({ message: 'Object not found', status: 404 }) })
    expect(await createCollectionCovers(downloadErrors.client).download(OLD_PATH)).toEqual({ data: null, error: 'cover_missing' })
    const downloadRefused = fakeClient({ downloadError: () => ({ message: 'Unauthorized', status: 403 }) })
    expect(await createCollectionCovers(downloadRefused.client).download(OLD_PATH)).toEqual({ data: null, error: 'not_signed_in' })
    const downloadOffline = fakeClient({ downloadError: () => ({ message: 'TypeError: fetch failed', status: 0 }) })
    expect(await createCollectionCovers(downloadOffline.client).download(OLD_PATH)).toEqual({ data: null, error: 'offline' })

    const removeBackend = fakeClient({
      files: { 'collection-covers': { [OLD_PATH]: await tinyCover() } },
      rpc: () => ({ data: OLD_PATH, error: null, status: 200 }),
    })
    const removed = await createCollectionCovers(removeBackend.client).remove(COLLECTION)
    expect(removed).toEqual({ data: { path: null, previousPath: OLD_PATH, updatedAt: expect.any(String) }, error: null })
    expect(removeBackend.calls).toEqual([
      `rpc:set_collection_cover:${JSON.stringify({ p_collection: COLLECTION, p_path: null })}`,
      `remove:collection-covers:${OLD_PATH}`,
    ])
    expect(removeBackend.files.get('collection-covers')?.size).toBe(0)

    const removeFailed = fakeClient({ rpc: () => ({ error: { message: 'collection_missing', code: 'P0002' }, status: 400 }) })
    expect(await createCollectionCovers(removeFailed.client).remove(COLLECTION)).toEqual({ data: null, error: 'collection_missing' })
    expect(removeFailed.calls.some((call) => call.startsWith('remove:'))).toBe(false)
  })

  it('maps the stable error codes and statuses', () => {
    expect(mapCollectionCoverError({ message: 'cover_path_invalid', code: '22023' })).toBe('cover_path_invalid')
    expect(mapCollectionCoverError({ message: 'cover_missing', code: '22023' })).toBe('cover_missing')
    expect(mapCollectionCoverError({ message: 'collection_missing', code: 'P0002' })).toBe('collection_missing')
    expect(mapCollectionCoverError({ message: 'not_signed_in', code: '42501' })).toBe('not_signed_in')
    expect(mapCollectionCoverError({ status: 401 })).toBe('not_signed_in')
    expect(mapCollectionCoverError({ message: 'The resource already exists', statusCode: '409' })).toBe('unknown')
    expect(mapCollectionCoverError({ message: 'exceeded the maximum allowed size', status: 413 })).toBe('too_large')
    expect(mapCollectionCoverError({ message: 'mime type not supported', status: 400 })).toBe('invalid_image')
    expect(mapCollectionCoverError({ message: 'Object not found', status: 404 })).toBe('cover_missing')
    expect(mapCollectionCoverError({ name: 'StorageUnknownError' })).toBe('offline')
    expect(mapCollectionCoverError({ message: 'something else', status: 500 })).toBe('unknown')
  })
})

// ----------------------------------------------------------------- cleanup

describe('cover folder cleanup', () => {
  it('clears one Collection folder and the whole member folder recursively', async () => {
    const cover = await tinyCover()
    const nested = `${MEMBER}/${OTHER_COLLECTION}/${'c'.repeat(32)}.jpg`
    const backend = fakeClient({
      files: {
        'collection-covers': {
          [OLD_PATH]: cover,
          [`${MEMBER}/${COLLECTION}/${'b'.repeat(32)}.webp`]: cover,
          [nested]: cover,
          [`${OTHER_MEMBER}/${COLLECTION}/${OLD_HASH}.webp`]: cover,
        },
      },
    })
    expect(await clearCollectionCovers(backend.client, COLLECTION)).toBe(true)
    expect(backend.calls.filter((call) => call.startsWith('remove:collection-covers:'))).toEqual([
      `remove:collection-covers:${[OLD_PATH, `${MEMBER}/${COLLECTION}/${'b'.repeat(32)}.webp`].sort().join(',')}`,
    ])
    expect(backend.files.get('collection-covers')?.size).toBe(2)

    expect(await clearMemberCollectionCovers(backend.client, MEMBER)).toBe(true)
    expect(backend.calls.filter((call) => call.startsWith('remove:collection-covers:')).at(-1)).toBe(`remove:collection-covers:${nested}`)
    expect([...(backend.files.get('collection-covers')?.keys() ?? [])]).toEqual([`${OTHER_MEMBER}/${COLLECTION}/${OLD_HASH}.webp`])
  })

  it('returns false on storage errors, and deleteAccount clears covers after avatars before delete_my_account', async () => {
    const failing = fakeClient({
      files: { 'collection-covers': { [OLD_PATH]: await tinyCover() } },
      removeError: () => ({ message: 'storage down', status: 500 }),
    })
    expect(await clearMemberCollectionCovers(failing.client, MEMBER)).toBe(false)

    const cover = await tinyCover()
    const backend = fakeClient({
      files: {
        avatars: {},
        'collection-covers': { [OLD_PATH]: cover },
      },
      rpc: () => ({ data: null, error: null, status: 200 }),
    })
    expect(await createAuth(backend.client).deleteAccount()).toEqual({ error: null })
    const steps = backend.calls
    const rpcAvatar = steps.findIndex((call) => call.startsWith('rpc:set_avatar:'))
    const listCover = steps.findIndex((call) => call.startsWith(`list:collection-covers:${MEMBER}`))
    const removeCover = steps.findIndex((call) => call.startsWith('remove:collection-covers:'))
    const deleteAccount = steps.findIndex((call) => call.startsWith('rpc:delete_my_account:'))
    expect(rpcAvatar).toBeGreaterThanOrEqual(0)
    expect(listCover).toBeGreaterThan(rpcAvatar)
    expect(removeCover).toBeGreaterThan(listCover)
    expect(deleteAccount).toBeGreaterThan(removeCover)
    expect(steps.at(-1)).toBe('signOut')
    expect(backend.files.get('collection-covers')?.size).toBe(0)
  })

  it('still deletes the account when the covers folder cannot be cleared', async () => {
    const backend = fakeClient({
      files: { 'collection-covers': { [OLD_PATH]: await tinyCover() } },
      removeError: (bucket) => (bucket === 'collection-covers' ? { message: 'storage down', status: 500 } : null),
      rpc: () => ({ data: null, error: null, status: 200 }),
    })
    expect(await createAuth(backend.client).deleteAccount()).toEqual({ error: null })
    expect(backend.calls.some((call) => call.startsWith('rpc:delete_my_account:'))).toBe(true)
  })

  it('cleans up the Collection folder after a queued delete_collection syncs', async () => {
    const backend = fakeClient({
      files: { 'collection-covers': { [OLD_PATH]: await tinyCover() } },
      rpc: () => ({ data: {}, error: null, status: 200 }),
    })
    const item: OutboxItem = {
      id: '55555555-5555-4555-8555-555555555555',
      memberId: MEMBER,
      action: 'delete_collection',
      args: { p_collection: COLLECTION },
      about: 'Shelf',
      queuedAt: new Date(0).toISOString(),
      attempts: 0,
      retryAt: 0,
    }
    expect(await createSender(backend.client)(item)).toEqual({ kind: 'taken', result: {} })
    expect(backend.calls[0]).toMatch(`rpc:sync_write:`)
    expect(backend.calls.slice(1)).toEqual([`list:collection-covers:${MEMBER}/${COLLECTION}`, `remove:collection-covers:${OLD_PATH}`])
    expect(backend.files.get('collection-covers')?.size).toBe(0)
  })

  it('deleteCollection removes the Collection folder after a successful RPC, best effort', async () => {
    const backend = fakeClient({
      files: { 'collection-covers': { [OLD_PATH]: await tinyCover() } },
      rpc: () => ({ data: null, error: null, status: 200 }),
    })
    const collections = createCollections(backend.client)
    expect(await collections.delete(COLLECTION)).toEqual({ data: true, error: null })
    expect(backend.calls).toEqual([
      `rpc:delete_collection:${JSON.stringify({ p_collection: COLLECTION })}`,
      `list:collection-covers:${MEMBER}/${COLLECTION}`,
      `remove:collection-covers:${OLD_PATH}`,
    ])
    expect(backend.files.get('collection-covers')?.size).toBe(0)

    const refused = fakeClient({ rpc: () => ({ error: { message: 'collection_missing', code: 'P0002' }, status: 400 }) })
    expect(await createCollections(refused.client).delete(COLLECTION)).toEqual({ data: null, error: 'collection_missing' })
    expect(refused.calls.some((call) => call.startsWith('list:collection-covers'))).toBe(false)

    const storageDown = fakeClient({
      files: { 'collection-covers': { [OLD_PATH]: await tinyCover() } },
      removeError: () => ({ message: 'storage down', status: 500 }),
      rpc: () => ({ data: null, error: null, status: 200 }),
    })
    expect(await createCollections(storageDown.client).delete(COLLECTION)).toEqual({ data: true, error: null })
  })
})

// ------------------------------------------------------------------- cache

describe('the device cover cache', () => {
  it('stores, reads, overwrites and clears blobs per member and collection', async () => {
    const cache = memoryCollectionCoverCache()
    const blob = await tinyCover()
    expect(await cache.read(MEMBER, COLLECTION)).toBeNull()
    await cache.write(MEMBER, COLLECTION, { path: OLD_PATH, blob })
    const read = await cache.read(MEMBER, COLLECTION)
    expect(read?.path).toBe(OLD_PATH)
    expect(await bytesOf(read?.blob ?? new Blob())).toEqual(await bytesOf(blob))
    expect(await cache.read(OTHER_MEMBER, COLLECTION)).toBeNull()
    await cache.write(MEMBER, COLLECTION, null)
    expect(await cache.read(MEMBER, COLLECTION)).toBeNull()
  })

  it('uses the new IndexedDB store, bumps the local database version and upgrades an old database', async () => {
    expect(LOCAL_STORES).toHaveProperty('collectionCovers')
    expect(LOCAL_DATABASE_VERSION).toBe(6)
    const idb = fakeIndexedDb()
    const seedRequest = idb.factory.open('old-libellus', 5)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const seeded = seedRequest.result
    seeded.createObjectStore('outbox')
    const opened = await openLocalDatabase(idb.factory, { name: 'old-libellus' })
    expect(idb.openedVersions.at(-1)).toBe(6)
    expect(idb.createdStores).toContain('collectionCovers')
    opened.close()

    const cache = indexedDbCollectionCoverCache(idb.factory, 'old-libellus')
    const blob = await tinyCover()
    expect(await cache.read(MEMBER, COLLECTION)).toBeNull()
    await cache.write(MEMBER, COLLECTION, { path: OLD_PATH, blob })
    expect((await cache.read(MEMBER, COLLECTION))?.path).toBe(OLD_PATH)
    await cache.write(MEMBER, COLLECTION, null)
    expect(await cache.read(MEMBER, COLLECTION)).toBeNull()
  })
})

// ------------------------------------------------------------- fake IndexedDB

type FakeStore = Map<string, unknown>
type FakeDatabaseState = { version: number; stores: Map<string, FakeStore> }

function fakeRequest<T>(run: () => T): IDBRequest<T> {
  const req = {} as IDBRequest<T>
  queueMicrotask(() => {
    try {
      Object.defineProperty(req, 'result', { value: run(), configurable: true })
      req.onsuccess?.(new Event('success'))
    } catch (error) {
      Object.defineProperty(req, 'error', { value: error, configurable: true })
      req.onerror?.(new Event('error'))
    }
  })
  return req
}

function fakeIndexedDb() {
  const databases = new Map<string, FakeDatabaseState>()
  const openedVersions: number[] = []
  const createdStores: string[] = []
  const factory = {
    open(name: string, version = 1) {
      openedVersions.push(version)
      const req = {} as IDBOpenDBRequest
      queueMicrotask(() => {
        const existing = databases.get(name)
        const state: FakeDatabaseState = existing ?? { version: 0, stores: new Map() }
        const upgrade = !existing || version > state.version
        if (upgrade) {
          state.version = version
          databases.set(name, state)
        }
        const objectStoreNames = Object.assign([...state.stores.keys()], {
          contains: (store: string) => state.stores.has(store),
        })
        const db = {
          get objectStoreNames() {
            return objectStoreNames as unknown as DOMStringList
          },
          createObjectStore(store: string) {
            createdStores.push(store)
            state.stores.set(store, new Map())
            return { createIndex: () => undefined }
          },
          deleteObjectStore(store: string) {
            state.stores.delete(store)
          },
          transaction(names: string | string[]) {
            const list = Array.isArray(names) ? names : [names]
            const tx = {
              objectStore(store: string) {
                const map = state.stores.get(store)
                if (!map) throw new Error(`missing store ${store}`)
                return {
                  get: (key: string) => fakeRequest(() => map.get(key)),
                  put: (value: unknown, key: string) => fakeRequest(() => void map.set(key, value)),
                  delete: (key: string) => fakeRequest(() => void map.delete(key)),
                  clear: () => fakeRequest(() => map.clear()),
                }
              },
            } as unknown as IDBTransaction
            if (list.length) queueMicrotask(() => tx.oncomplete?.(new Event('complete')))
            return tx
          },
          close: () => undefined,
          onversionchange: null,
        }
        Object.defineProperty(req, 'result', { value: db, configurable: true })
        if (upgrade) req.onupgradeneeded?.(new Event('upgradeneeded') as IDBVersionChangeEvent)
        req.onsuccess?.(new Event('success'))
      })
      return req
    },
  }
  return { factory: factory as unknown as IDBFactory, databases, openedVersions, createdStores }
}
