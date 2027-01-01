import { createPinia, setActivePinia } from 'pinia'
import { reactive, ref, watch } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CollectionCoverChanged, CollectionCoverFile, CollectionCoverResult } from '@/data/collectionCover'

/**
 * The Collection cover store (stores/collectionCover.ts): cache-first URLs,
 * one online download per cover/path, graceful fallback that never clears a
 * Collection's cover_path, save/remove patching the Collections store, and
 * object URL revocation when a cover is replaced, removed or the member changes.
 */

const MEMBER = '11111111-1111-4111-8111-111111111111'
const COLLECTION = '22222222-2222-4222-8222-222222222222'
const HASH = 'a'.repeat(32)
const HASH2 = 'b'.repeat(32)
const PATH = `${MEMBER}/${COLLECTION}/${HASH}.webp`
const PATH2 = `${MEMBER}/${COLLECTION}/${HASH2}.webp`
const UPDATED = '2026-10-20T08:00:00.000Z'

const session = reactive<{ member: { id: string } | null }>({ member: { id: MEMBER } })
const online = ref(true)
let kept: { path: string; blob: Blob } | null = null
const cachedWrites: { memberId: string; collectionId: string; cover: { path: string; blob: Blob } | null }[] = []
const cache = {
  read: vi.fn(async () => kept),
  write: vi.fn(async (memberId: string, collectionId: string, cover: { path: string; blob: Blob } | null) => {
    cachedWrites.push({ memberId, collectionId, cover })
  }),
}
const coverChanged = vi.fn()
const forgotten: { memberId: string; collectionId: string }[] = []

type DownloadResult = CollectionCoverResult<Blob>
let saveResult: CollectionCoverResult<CollectionCoverChanged> = { data: { path: PATH2, previousPath: PATH, updatedAt: UPDATED }, error: null }
let removeResult: CollectionCoverResult<CollectionCoverChanged> = { data: { path: null, previousPath: PATH, updatedAt: UPDATED }, error: null }
let downloadResult: DownloadResult = { data: new Blob(['remote'], { type: 'image/webp' }), error: null }
const calls = { save: [] as unknown[][], remove: [] as unknown[][], download: [] as unknown[][] }
const repository = {
  save: async (...args: unknown[]) => {
    calls.save.push(args)
    return saveResult
  },
  remove: async (...args: unknown[]) => {
    calls.remove.push(args)
    return removeResult
  },
  download: async (...args: unknown[]) => {
    calls.download.push(args)
    return downloadResult
  },
}

vi.mock('~/data/collectionCover', async (original) => ({
  ...(await original<typeof import('~/data/collectionCover')>()),
  createCollectionCovers: () => repository,
  memoryCollectionCoverCache: () => cache,
  indexedDbCollectionCoverCache: () => cache,
  forgetCollectionCover: async (memberId: string, collectionId: string) => {
    forgotten.push({ memberId, collectionId })
  },
}))
vi.mock('~/stores/collections', () => ({ useCollectionsStore: () => ({ coverChanged }) }))
vi.mock('~/stores/session', () => ({ useSessionStore: () => session }))

let counter = 0
const created: string[] = []
const revoked: string[] = []

async function store() {
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('reactive', reactive)
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('useBackend', () => ({}))
  vi.stubGlobal('isOnline', () => online.value)
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    const url = `blob:${++counter}`
    created.push(url)
    return url
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => void revoked.push(String(url)))
  setActivePinia(createPinia())
  const { useCollectionCoverStore } = await import('~/stores/collectionCover')
  return useCollectionCoverStore()
}

const flush = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve()
}

const file = (): CollectionCoverFile => ({ blob: new Blob(['new'], { type: 'image/webp' }), type: 'image/webp', width: 512, height: 768 })

beforeEach(() => {
  session.member = { id: MEMBER }
  online.value = true
  kept = null
  cachedWrites.length = 0
  forgotten.length = 0
  calls.save.length = 0
  calls.remove.length = 0
  calls.download.length = 0
  cache.read.mockClear()
  cache.write.mockClear()
  coverChanged.mockClear()
  saveResult = { data: { path: PATH2, previousPath: PATH, updatedAt: UPDATED }, error: null }
  removeResult = { data: { path: null, previousPath: PATH, updatedAt: UPDATED }, error: null }
  downloadResult = { data: new Blob(['remote'], { type: 'image/webp' }), error: null }
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  created.length = 0
  revoked.length = 0
})

describe('Collection cover store loading and cache', () => {
  it('shows the cached blob without downloading and does not repeat the read', async () => {
    kept = { path: PATH, blob: new Blob(['cached']) }
    const covers = await store()
    await covers.load(COLLECTION, PATH)
    expect(cache.read).toHaveBeenCalledWith(MEMBER, COLLECTION)
    expect(calls.download).toEqual([])
    expect(created).toHaveLength(1)
    expect(covers.stateOf(COLLECTION)).toMatchObject({ path: PATH, url: created[0], loading: false, failed: false })
    expect(covers.urlOf(COLLECTION)).toBe(created[0])
    await covers.load(COLLECTION, PATH)
    expect(cache.read).toHaveBeenCalledTimes(1)
    expect(created).toHaveLength(1)
  })

  it('downloads once on a cache miss online, caches the blob and keeps the URL', async () => {
    const covers = await store()
    await covers.load(COLLECTION, PATH)
    expect(calls.download).toEqual([[PATH]])
    expect(created).toHaveLength(1)
    expect(cachedWrites.at(-1)?.cover?.path).toBe(PATH)
    expect(covers.stateOf(COLLECTION)).toMatchObject({ path: PATH, url: created[0], loading: false, failed: false })
    await covers.load(COLLECTION, PATH)
    expect(calls.download).toHaveLength(1)
    expect(created).toHaveLength(1)
  })

  it('offline without a cache falls back without downloading or clearing the path', async () => {
    online.value = false
    const covers = await store()
    await covers.load(COLLECTION, PATH)
    expect(calls.download).toEqual([])
    expect(covers.stateOf(COLLECTION)).toMatchObject({ path: PATH, url: null, failed: true, loading: false })
    expect(coverChanged).not.toHaveBeenCalled()
  })

  it('a missing download sets failed and keeps the path; retry asks again', async () => {
    downloadResult = { data: null, error: 'cover_missing' }
    const covers = await store()
    await covers.load(COLLECTION, PATH)
    expect(covers.stateOf(COLLECTION)).toMatchObject({ path: PATH, url: null, failed: true })
    expect(coverChanged).not.toHaveBeenCalled()
    await covers.load(COLLECTION, PATH)
    expect(calls.download).toHaveLength(1)

    downloadResult = { data: new Blob(['again'], { type: 'image/webp' }), error: null }
    await covers.retry(COLLECTION, PATH)
    expect(calls.download).toHaveLength(2)
    expect(covers.stateOf(COLLECTION)).toMatchObject({ path: PATH, url: created.at(-1), failed: false })
  })

  it('rejects a path outside the member/collection shape without downloading', async () => {
    const covers = await store()
    await covers.load(COLLECTION, `${MEMBER}/${COLLECTION}/not-a-cover.webp`)
    expect(calls.download).toEqual([])
    expect(covers.stateOf(COLLECTION)).toMatchObject({ url: null, failed: true })
  })

  it('replaces the URL after a path change and revokes the old one later; member changes clear all', async () => {
    vi.useFakeTimers()
    kept = { path: PATH, blob: new Blob(['old']) }
    const covers = await store()
    await covers.load(COLLECTION, PATH)
    const oldUrl = covers.stateOf(COLLECTION).url
    expect(oldUrl).toBe(created[0])

    kept = null
    downloadResult = { data: new Blob(['new']), error: null }
    await covers.load(COLLECTION, PATH2)
    const newUrl = covers.stateOf(COLLECTION).url
    expect(newUrl).toBe(created[1])
    expect(revoked).toEqual([])
    await vi.advanceTimersByTimeAsync(2000)
    expect(revoked).toEqual([oldUrl])

    session.member = { id: 'grace' }
    await flush()
    expect(covers.stateOf(COLLECTION).url).toBeNull()
    await vi.advanceTimersByTimeAsync(2000)
    expect(revoked).toContain(newUrl)
  })
})

describe('Collection cover store save and remove', () => {
  it('saves, patches the Collections store, caches and publishes the new URL', async () => {
    vi.useFakeTimers()
    kept = { path: PATH, blob: new Blob(['old']) }
    const covers = await store()
    await covers.load(COLLECTION, PATH)
    const oldUrl = covers.stateOf(COLLECTION).url
    const next = file()
    const error = await covers.save(COLLECTION, next)
    expect(error).toBeNull()
    expect(calls.save).toEqual([[COLLECTION, next]])
    expect(coverChanged).toHaveBeenCalledWith(COLLECTION, PATH2, UPDATED)
    expect(cachedWrites.at(-1)?.cover?.path).toBe(PATH2)
    expect(covers.stateOf(COLLECTION)).toMatchObject({ path: PATH2, url: created.at(-1), saving: false, error: null })
    expect(covers.stateOf(COLLECTION).url).not.toBe(oldUrl)
    await vi.advanceTimersByTimeAsync(2000)
    expect(revoked).toContain(oldUrl)
  })

  it('keeps the old cover and reports the refusal when save fails', async () => {
    kept = { path: PATH, blob: new Blob(['old']) }
    saveResult = { data: null, error: 'cover_missing' }
    const covers = await store()
    await covers.load(COLLECTION, PATH)
    expect(await covers.save(COLLECTION, file())).toBe('cover_missing')
    expect(coverChanged).not.toHaveBeenCalled()
    expect(cachedWrites).toEqual([])
    expect(covers.stateOf(COLLECTION)).toMatchObject({ path: PATH, error: 'cover_missing', saving: false })
  })

  it('removes, patches the Collections store and purges the cache', async () => {
    vi.useFakeTimers()
    kept = { path: PATH, blob: new Blob(['old']) }
    const covers = await store()
    await covers.load(COLLECTION, PATH)
    const oldUrl = covers.stateOf(COLLECTION).url
    expect(await covers.remove(COLLECTION)).toBeNull()
    expect(calls.remove).toEqual([[COLLECTION]])
    expect(coverChanged).toHaveBeenCalledWith(COLLECTION, null, UPDATED)
    expect(cachedWrites.at(-1)?.cover).toBeNull()
    expect(covers.stateOf(COLLECTION)).toMatchObject({ path: null, url: null, saving: false, error: null })
    await vi.advanceTimersByTimeAsync(2000)
    expect(revoked).toContain(oldUrl)
  })

  it('reports remove refusals and keeps the shown cover', async () => {
    kept = { path: PATH, blob: new Blob(['old']) }
    removeResult = { data: null, error: 'collection_missing' }
    const covers = await store()
    await covers.load(COLLECTION, PATH)
    expect(await covers.remove(COLLECTION)).toBe('collection_missing')
    expect(coverChanged).not.toHaveBeenCalled()
    expect(covers.stateOf(COLLECTION)).toMatchObject({ path: PATH, url: created[0], error: 'collection_missing' })
  })

  it('forgets one collection and drops its cached cover', async () => {
    kept = { path: PATH, blob: new Blob(['old']) }
    const covers = await store()
    await covers.load(COLLECTION, PATH)
    await covers.forget(COLLECTION)
    expect(forgotten).toEqual([{ memberId: MEMBER, collectionId: COLLECTION }])
    expect(covers.stateOf(COLLECTION)).toMatchObject({ path: null, url: null })
  })
})
