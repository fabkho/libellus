import { createPinia, setActivePinia } from 'pinia'
import { computed, reactive, ref, watch } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Book } from '@/data/books'
import type { Collection, CollectionErrorCode, CollectionSummary } from '@/data/collections'
import type { LibraryEntry } from '@/data/library'

/**
 * Collections Undo in the store: exact position capture, the removalUndo payload, Undo restoring the
 * entry and summary, serialized/busy guards, and restore error reconciliation. The repository is
 * stubbed; data-layer and stack tests cover the RPC and outbox.
 */

function need<T>(value: T | null | undefined, label = 'value'): NonNullable<T> {
  if (value == null) throw new Error(`${label} is missing`)
  return value as NonNullable<T>
}

const T0 = Date.parse('2026-10-20T08:00:00Z')
const SHELF = 'shelf'

const online = ref(true)
let pending = 0

const book = (id: string): Book => ({
  id,
  createdAt: '2026-10-01T00:00:00Z',
  title: `Book ${id}`,
  authors: ['A. Writer'],
  isbn13: null,
  isbn10: null,
  pageCount: 200,
  year: 2020,
  language: 'en',
  publisher: null,
  description: null,
  coverUrl: null,
  coverThumbhash: null,
  coverColors: null,
  source: 'apple',
  appleId: null,
  openLibraryEditionKey: null,
  openLibraryWorkKey: null,
})

const entry = (id: string): LibraryEntry => ({
  id,
  status: 'want_to_read',
  addedAt: '2026-10-01T00:00:00Z',
  book: book(`b-${id}`),
  pageCountOverride: null,
  formatOverride: null,
  readAs: null,
  hidden: false,
  latestSession: null,
})

const summary = (id: string, name: string, updatedAt: string, count: number, covers: Book[] = []): CollectionSummary => ({
  id,
  name,
  position: 1,
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt,
  count,
  covers,
})

const shelfEntries = () => [entry('a'), entry('b'), entry('c')]

function shelfCollection(overrides: Partial<Collection> = {}): Collection {
  return {
    id: SHELF,
    name: 'Shelf',
    position: 1,
    createdAt: '2026-10-01T00:00:00Z',
    updatedAt: '2026-10-01T00:00:00Z',
    entries: shelfEntries(),
    addedAt: { a: '2026-10-01T00:00:00Z', b: '2026-10-01T00:00:00Z', c: '2026-10-01T00:00:00Z' },
    positions: { a: 1, b: 3, c: 4 },
    ...overrides,
  }
}

let summaries: CollectionSummary[] = []
let collectionsById: Record<string, Collection | null> = {}
let removeError: CollectionErrorCode | null = null
let restoreError: CollectionErrorCode | null = null
let removeGate: Promise<void> | null = null
let restoreGate: Promise<void> | null = null
let restoreAnswerPosition: number | null = null
let addResult: LibraryEntry = entry('d')
const calls = {
  list: 0,
  get: 0,
  remove: [] as { id: string; entryId: string }[],
  restore: [] as { id: string; entryId: string; position: number }[],
}

const repository = {
  list: async () => {
    calls.list++
    return { data: summaries, error: null }
  },
  get: async (id: string) => {
    calls.get++
    return { data: collectionsById[id] ?? null, error: null }
  },
  memberships: async () => ({ data: [] as string[], error: null }),
  create: async (name: string) => ({ data: summary('new', name, new Date().toISOString(), 0), error: null }),
  rename: async (id: string, name: string) => ({
    data: { ...need(summaries.find((c) => c.id === id)), name },
    error: null,
  }),
  delete: async () => ({ data: true, error: null }),
  addEntry: async () => ({ data: addResult, error: null }),
  removeEntry: async (id: string, entryId: string) => {
    calls.remove.push({ id, entryId })
    if (removeGate) await removeGate
    return removeError ? { data: null, error: removeError } : { data: true, error: null }
  },
  restoreEntry: async (id: string, entryId: string, position: number) => {
    calls.restore.push({ id, entryId, position })
    if (restoreGate) await restoreGate
    return restoreError ? { data: null, error: restoreError } : { data: { position: restoreAnswerPosition ?? position }, error: null }
  },
  reorder: async () => ({ data: true, error: null }),
}

vi.mock('~/data/collections', async (original) => ({
  ...(await original<typeof import('~/data/collections')>()),
  createCollections: () => repository,
}))
vi.mock('~/stores/library', () => ({
  useLibraryStore: () => ({ entryById: () => null, entryChanged: () => undefined }),
}))
vi.mock('~/stores/search', () => ({ useSearchStore: () => ({ repository: () => ({}) }) }))
vi.mock('~/stores/session', () => ({ useSessionStore: () => reactive({ member: { id: 'ada' } }) }))
vi.mock('~/stores/sync', () => ({
  useSyncStore: () =>
    reactive({
      get pending() {
        return pending
      },
      queue: undefined,
    }),
}))

let pinia: ReturnType<typeof createPinia> | null = null
async function store() {
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('reactive', reactive)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('useBackend', () => ({}))
  vi.stubGlobal('useOnline', () => online)
  vi.stubGlobal('isOnline', () => online.value)
  pinia = createPinia()
  setActivePinia(pinia)
  const { useCollectionsStore } = await import('~/stores/collections')
  return useCollectionsStore()
}

async function loaded() {
  const collections = await store()
  await collections.loadList()
  await collections.loadCollection(SHELF)
  return collections
}

beforeEach(() => {
  online.value = true
  pending = 0
  removeError = null
  restoreError = null
  removeGate = null
  restoreGate = null
  restoreAnswerPosition = null
  addResult = entry('d')
  calls.list = 0
  calls.get = 0
  calls.remove = []
  calls.restore = []
  summaries = [
    summary('other', 'Other', '2026-10-03T00:00:00Z', 0),
    summary(SHELF, 'Shelf', '2026-10-01T00:00:00Z', 3, [book('b-a'), book('b-b'), book('b-c')]),
  ]
  collectionsById = { [SHELF]: shelfCollection() }
  vi.useFakeTimers()
  vi.setSystemTime(T0)
})

afterEach(() => {
  ;(pinia as unknown as { _e: { stop(): void } } | null)?._e.stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Collections removal Undo in the store', () => {
  it('captures the exact membership position, restores it on Undo, and updates the summary counts, covers and time', async () => {
    const collections = await loaded()
    const readBefore = calls.get

    expect(await collections.removeEntry(SHELF, 'b')).toBeNull()
    expect(calls.remove).toEqual([{ id: SHELF, entryId: 'b' }])
    expect(calls.get).toBe(readBefore)
    expect(collections.removalUndo).toMatchObject({
      collectionId: SHELF,
      collectionName: 'Shelf',
      entryId: 'b',
      position: 3,
      title: 'Book b-b',
      book: { id: 'b-b' },
      previous: { count: 3 },
    })
    expect(collections.removalUndo?.entry.book.title).toBe('Book b-b')
    expect(collections.removalUndo?.removedAt).toBe(new Date(T0).toISOString())
    expect(collections.page(SHELF)?.collection?.entries.map((e) => e.id)).toEqual(['a', 'c'])
    expect(collections.page(SHELF)?.collection?.positions).toEqual({ a: 1, c: 4 })
    expect(collections.list.find((c) => c.id === SHELF)).toMatchObject({
      count: 2,
      updatedAt: new Date(T0).toISOString(),
      covers: [{ id: 'b-a' }, { id: 'b-c' }],
    })
    expect(collections.list[0]?.id).toBe(SHELF)
    expect(collections.collectionsOf('b')).toEqual([])

    vi.setSystemTime(T0 + 60_000)
    expect(await collections.undoRemoval()).toBeNull()
    expect(calls.restore).toEqual([{ id: SHELF, entryId: 'b', position: 3 }])
    expect(collections.removalUndo).toBeNull()
    expect(collections.undoing).toBe(false)
    expect(collections.page(SHELF)?.collection?.entries.map((e) => e.id)).toEqual(['a', 'b', 'c'])
    expect(collections.page(SHELF)?.collection?.positions).toEqual({ a: 1, b: 3, c: 4 })
    expect(collections.list.find((c) => c.id === SHELF)).toMatchObject({
      count: 3,
      updatedAt: new Date(T0 + 60_000).toISOString(),
      covers: [{ id: 'b-a' }, { id: 'b-b' }, { id: 'b-c' }],
    })
    expect(collections.list[0]?.id).toBe(SHELF)
    expect(collections.collectionsOf('b').map((c) => c.id)).toEqual([SHELF])
  })

  it('reads the opened Collection when its copy predates positions, so captures are never the sorted index', async () => {
    collectionsById[SHELF] = shelfCollection({ positions: undefined })
    const collections = await loaded()
    const reads = calls.get
    collectionsById[SHELF] = shelfCollection()

    expect(await collections.removeEntry(SHELF, 'b')).toBeNull()
    expect(calls.get).toBe(reads + 1)
    expect(collections.removalUndo?.position).toBe(3)
    expect(collections.page(SHELF)?.collection?.entries.map((e) => e.id)).toEqual(['a', 'c'])
    expect(collections.page(SHELF)?.collection?.positions).toEqual({ a: 1, c: 4 })
  })

  it('records no Undo when the removal is refused, and keeps the existing not_in_collection behaviour', async () => {
    const collections = await loaded()
    removeError = 'collection_missing'
    expect(await collections.removeEntry(SHELF, 'b')).toBe('collection_missing')
    expect(collections.removalUndo).toBeNull()
    expect(collections.page(SHELF)?.collection?.entries.map((e) => e.id)).toEqual(['a', 'b', 'c'])
    expect(collections.list.find((c) => c.id === SHELF)?.count).toBe(3)

    removeError = 'not_in_collection'
    expect(await collections.removeEntry(SHELF, 'b')).toBeNull()
    expect(collections.removalUndo).toBeNull()
    expect(collections.page(SHELF)?.collection?.entries.map((e) => e.id)).toEqual(['a', 'c'])
  })

  it('replaces the pending Undo on a second removal and can be dismissed without restoring', async () => {
    const collections = await loaded()
    await collections.removeEntry(SHELF, 'b')
    await collections.removeEntry(SHELF, 'c')
    expect(collections.removalUndo).toMatchObject({ entryId: 'c', position: 4 })
    expect(collections.page(SHELF)?.collection?.entries.map((e) => e.id)).toEqual(['a'])

    collections.dismissRemovalUndo()
    expect(collections.removalUndo).toBeNull()
    expect(await collections.undoRemoval()).toBeNull()
    expect(calls.restore).toEqual([])
  })

  it('handles an idempotent restore that is already on the Collection without duplicating the entry', async () => {
    const collections = await loaded()
    await collections.removeEntry(SHELF, 'b')
    collectionsById[SHELF] = shelfCollection()
    await collections.loadCollection(SHELF)
    restoreAnswerPosition = 3

    expect(await collections.undoRemoval()).toBeNull()
    expect(collections.page(SHELF)?.collection?.entries.map((e) => e.id)).toEqual(['a', 'b', 'c'])
    expect(collections.page(SHELF)?.collection?.positions).toEqual({ a: 1, b: 3, c: 4 })
  })

  it('uses the position returned by the restore RPC', async () => {
    const collections = await loaded()
    await collections.removeEntry(SHELF, 'b')
    restoreAnswerPosition = 2

    expect(await collections.undoRemoval()).toBeNull()
    expect(collections.page(SHELF)?.collection?.entries.map((e) => e.id)).toEqual(['a', 'b', 'c'])
    expect(collections.page(SHELF)?.collection?.positions).toEqual({ a: 1, b: 2, c: 4 })
  })

  it('renumbers positions on reorder so a later removal captures the new backend position', async () => {
    const collections = await loaded()
    collections.move(SHELF, 'c', 0)
    expect(collections.page(SHELF)?.collection?.entries.map((e) => e.id)).toEqual(['c', 'a', 'b'])
    expect(collections.page(SHELF)?.collection?.positions).toEqual({ c: 1, a: 2, b: 3 })

    await collections.removeEntry(SHELF, 'b')
    expect(collections.removalUndo?.position).toBe(3)
  })

  it('gives an added entry the next position after the highest, gaps included', async () => {
    const collections = await loaded()
    addResult = entry('d')
    const result = await collections.addBook(SHELF, book('b-d'))
    expect(result.error).toBeNull()
    expect(collections.page(SHELF)?.collection?.entries.map((e) => e.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(collections.page(SHELF)?.collection?.positions).toEqual({ a: 1, b: 3, c: 4, d: 5 })
    expect(collections.list.find((c) => c.id === SHELF)?.count).toBe(4)
  })
})

describe('Collections Undo busy guards and refusals', () => {
  it('runs one Undo at a time: a duplicate call joins the first attempt and the RPC runs once', async () => {
    const collections = await loaded()
    await collections.removeEntry(SHELF, 'b')
    let release!: () => void
    restoreGate = new Promise<void>((resolve) => (release = resolve))

    const first = collections.undoRemoval()
    const second = collections.undoRemoval()
    await Promise.resolve()
    await Promise.resolve()
    expect(collections.undoing).toBe(true)
    expect(calls.restore).toHaveLength(1)

    release()
    expect(await Promise.all([first, second])).toEqual([null, null])
    expect(calls.restore).toEqual([{ id: SHELF, entryId: 'b', position: 3 }])
    expect(collections.removalUndo).toBeNull()
    expect(collections.undoing).toBe(false)
    expect(await collections.undoRemoval()).toBeNull()
    expect(calls.restore).toHaveLength(1)
  })

  it('serializes Undo behind a removal that is still in flight', async () => {
    const collections = await loaded()
    let release!: () => void
    removeGate = new Promise<void>((resolve) => (release = resolve))

    const removing = collections.removeEntry(SHELF, 'b')
    const undoing = collections.undoRemoval()
    await Promise.resolve()
    await Promise.resolve()
    expect(calls.remove).toHaveLength(1)
    expect(calls.restore).toHaveLength(0)

    release()
    expect(await removing).toBeNull()
    expect(await undoing).toBeNull()
    expect(calls.restore).toEqual([{ id: SHELF, entryId: 'b', position: 3 }])
    expect(collections.page(SHELF)?.collection?.entries.map((e) => e.id)).toEqual(['a', 'b', 'c'])
  })

  it.each([
    ['position_taken', true],
    ['position_invalid', true],
    ['entry_missing', true],
    ['collection_missing', true],
    ['not_signed_in', false],
  ] as const)('clears Undo on %s and reloads when appropriate (%s)', async (code, reloads) => {
    const collections = await loaded()
    await collections.removeEntry(SHELF, 'b')
    collectionsById[SHELF] = shelfCollection({ entries: [entry('a'), entry('c')], positions: { a: 1, c: 4 } })
    summaries = [
      summary('other', 'Other', '2026-10-03T00:00:00Z', 0),
      summary(SHELF, 'Shelf', '2026-10-02T00:00:00Z', 2, [book('b-a'), book('b-c')]),
    ]
    restoreError = code
    const reads = calls.get
    const lists = calls.list

    expect(await collections.undoRemoval()).toBe(code)
    expect(collections.removalUndo).toBeNull()
    if (reloads) {
      expect(calls.get).toBeGreaterThan(reads)
      expect(calls.list).toBeGreaterThan(lists)
      expect(collections.page(SHELF)?.collection?.entries.map((e) => e.id)).toEqual(['a', 'c'])
    } else {
      expect(calls.get).toBe(reads)
      expect(calls.list).toBe(lists)
    }
  })

  it('keeps the pending Undo when the device is offline and the restore cannot be queued', async () => {
    const collections = await loaded()
    await collections.removeEntry(SHELF, 'b')
    online.value = false
    pending = 0
    restoreError = 'offline'
    expect(await collections.undoRemoval()).toBe('offline')
    expect(collections.removalUndo).toMatchObject({ entryId: 'b', position: 3 })
  })
})
