import { createPinia, setActivePinia } from 'pinia'
import { computed, reactive, ref, watch } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readCollections, saveCollections } from '@/data/deviceLibrary'
import { coverPathOf, type Collection, type CollectionSummary } from '@/data/collections'
import type { DeviceStorage } from '@/data/localData'

/**
 * The Collections store's cover_path patch (summary + opened page + edited
 * ordering), cache purge on Collection deletion, and old device copies without
 * coverPath falling back to the mosaic.
 */

const MEMBER = '11111111-1111-4111-8111-111111111111'
const SHELF = '22222222-2222-4222-8222-222222222222'
const OTHER = '33333333-3333-4333-8333-333333333333'
const PATH = `${MEMBER}/${SHELF}/${'a'.repeat(32)}.webp`
const T0 = Date.parse('2026-10-20T08:00:00Z')
const T1 = Date.parse('2026-10-20T09:00:00Z')

const forgotten: { memberId: string; collectionId: string }[] = []
vi.mock('~/data/collectionCover', async (original) => ({
  ...(await original<typeof import('~/data/collectionCover')>()),
  forgetCollectionCover: async (memberId: string, collectionId: string) => {
    forgotten.push({ memberId, collectionId })
  },
}))

let summaries: CollectionSummary[] = []
let details: Record<string, Collection | null> = {}
const repository = {
  list: async () => ({ data: summaries, error: null }),
  get: async (id: string) => ({ data: details[id] ?? null, error: null }),
  memberships: async () => ({ data: [] as string[], error: null }),
  create: async (name: string) => ({ data: summary('new', name), error: null }),
  rename: async (id: string, name: string) => ({ data: { ...summary(id, name) }, error: null }),
  delete: async () => ({ data: true, error: null }),
  addEntry: async () => ({ data: null, error: 'unknown' }),
  removeEntry: async () => ({ data: true, error: null }),
  restoreEntry: async () => ({ data: { position: 1 }, error: null }),
  reorder: async () => ({ data: true, error: null }),
}
vi.mock('~/data/collections', async (original) => ({
  ...(await original<typeof import('~/data/collections')>()),
  createCollections: () => repository,
}))
vi.mock('~/stores/library', () => ({ useLibraryStore: () => ({ entryById: () => null, entryChanged: () => undefined }) }))
vi.mock('~/stores/search', () => ({ useSearchStore: () => ({ repository: () => ({}) }) }))
vi.mock('~/stores/session', () => ({ useSessionStore: () => reactive({ member: { id: MEMBER } }) }))
vi.mock('~/stores/sync', () => ({ useSyncStore: () => reactive({ pending: 0, queue: undefined }) }))

function summary(id: string, name: string, coverPath: string | null = null): CollectionSummary {
  return {
    id,
    name,
    position: 1,
    createdAt: '2026-10-01T00:00:00Z',
    updatedAt: new Date(T0).toISOString(),
    count: 0,
    covers: [],
    coverPath,
  }
}

function detail(id: string, coverPath: string | null): Collection {
  return {
    id,
    name: id === SHELF ? 'Shelf' : 'Other',
    position: 1,
    createdAt: '2026-10-01T00:00:00Z',
    updatedAt: new Date(T0).toISOString(),
    entries: [],
    coverPath,
  }
}

async function loaded() {
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('reactive', reactive)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('useBackend', () => ({}))
  vi.stubGlobal('useOnline', () => ref(true))
  vi.stubGlobal('isOnline', () => true)
  setActivePinia(createPinia())
  const { useCollectionsStore } = await import('~/stores/collections')
  const collections = useCollectionsStore()
  await collections.loadList()
  await collections.loadCollection(SHELF)
  return collections
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(T0)
  forgotten.length = 0
  const other = summary(OTHER, 'Other', null)
  other.updatedAt = new Date(T0 + 1000).toISOString()
  summaries = [other, summary(SHELF, 'Shelf', null)]
  details = { [SHELF]: detail(SHELF, null) }
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Collections store cover_path', () => {
  it('reads coverPath on the list summary and detail', async () => {
    summaries[1] = summary(SHELF, 'Shelf', PATH)
    details[SHELF] = detail(SHELF, PATH)
    const collections = await loaded()
    expect(collections.list.find((item) => item.id === SHELF)?.coverPath).toBe(PATH)
    expect(collections.page(SHELF)?.collection?.coverPath).toBe(PATH)
  })

  it('patches coverPath on set and clear, stamps updated_at and moves the Collection to the top', async () => {
    const collections = await loaded()
    expect(collections.list[0]?.id).toBe(OTHER)
    vi.setSystemTime(T1)
    collections.coverChanged(SHELF, PATH)
    expect(collections.list.find((item) => item.id === SHELF)).toMatchObject({ coverPath: PATH, updatedAt: new Date(T1).toISOString() })
    expect(collections.list[0]?.id).toBe(SHELF)
    expect(collections.page(SHELF)?.collection).toMatchObject({ coverPath: PATH, updatedAt: new Date(T1).toISOString() })

    vi.setSystemTime(T1 + 1000)
    collections.coverChanged(SHELF, null)
    expect(collections.list.find((item) => item.id === SHELF)).toMatchObject({ coverPath: null, updatedAt: new Date(T1 + 1000).toISOString() })
    expect(collections.list[0]?.id).toBe(SHELF)
    expect(collections.page(SHELF)?.collection?.coverPath).toBeNull()
  })

  it('uses the returned timestamp when given and purges the cached cover on remove', async () => {
    const collections = await loaded()
    const stamp = new Date(T0 + 500).toISOString()
    collections.coverChanged(SHELF, PATH, stamp)
    expect(collections.list.find((item) => item.id === SHELF)?.updatedAt).toBe(stamp)
    expect(collections.page(SHELF)?.collection?.updatedAt).toBe(stamp)

    expect(await collections.remove(SHELF)).toBeNull()
    expect(forgotten).toEqual([{ memberId: MEMBER, collectionId: SHELF }])
    expect(collections.list.find((item) => item.id === SHELF)).toBeUndefined()
  })

  it('treats old device copies without coverPath as the mosaic (null)', () => {
    const storage: DeviceStorage & { keys: () => string[] } = (() => {
      const map = new Map<string, string>()
      return {
        get length() {
          return map.size
        },
        key: (index) => [...map.keys()][index] ?? null,
        getItem: (key) => map.get(key) ?? null,
        setItem: (key, value) => void map.set(key, value),
        removeItem: (key) => void map.delete(key),
        keys: () => [...map.keys()],
      }
    })()
    const list = [{ ...summary(SHELF, 'Shelf'), coverPath: undefined }] as CollectionSummary[]
    const collection = { ...detail(SHELF, null), coverPath: undefined } as Collection
    delete (list[0] as { coverPath?: string | null }).coverPath
    delete (collection as { coverPath?: string | null }).coverPath
    expect(saveCollections(storage, { memberId: MEMBER, list, collections: [collection], memberships: {} })).toBe(true)
    const read = readCollections(storage, MEMBER)
    expect(read?.list[0]?.coverPath).toBeUndefined()
    expect(read?.collections[0]?.coverPath).toBeUndefined()
    expect(coverPathOf(read?.list[0])).toBeNull()
    expect(coverPathOf(read?.collections[0])).toBeNull()
  })
})
