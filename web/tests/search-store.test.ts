import { readFileSync } from 'node:fs'
import { createPinia, setActivePinia } from 'pinia'
import { computed, reactive, ref, shallowReactive, shallowRef, watch } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Book } from '@/data/books'
import type { EntryStatus, LibraryEntry } from '@/data/library'
import { FRESH_MS } from '@/utils/fresh'

/**
 * Search's shared Library read (perf, Search): opening the palette uses the Library
 * store's lists when they are fresh, shares a read on its way with Home/Library,
 * refreshes only when stale, and follows changes of the Library while open.
 */

const BOOK_A = '11111111-1111-4111-8111-111111111111'
const BOOK_B = '22222222-2222-4222-8222-222222222222'
const BOOK_C = '33333333-3333-4333-8333-333333333333'
const BOOK_D = '44444444-4444-4444-8444-444444444444'

const book = (id: string): Book => ({
  id,
  createdAt: '2026-10-01T00:00:00Z',
  title: `Book ${id.slice(0, 1)}`,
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
const entry = (id: string, status: EntryStatus, b: Book): LibraryEntry => ({
  id,
  status,
  addedAt: '2026-10-01T00:00:00Z',
  book: b,
  pageCountOverride: null,
  formatOverride: null,
  readAs: null,
  hidden: false,
  latestSession: null,
})

const online = ref(true)
const session = reactive({ member: { id: 'ada', email: 'ada@x.test' } as { id: string; email: string } | null })
const calls = { entries: 0, catalogueLibrary: 0 }
let server: Record<EntryStatus, LibraryEntry[]> = { want_to_read: [], reading: [], finished: [] }
let hold: Promise<void> | null = null

const repository = {
  entries: async (status: EntryStatus) => {
    calls.entries++
    if (hold) await hold
    return { data: server[status], error: null }
  },
  readInYear: async () => ({ data: 0, error: null }),
  descriptions: async (ids: readonly string[]) => ({ data: new Map(ids.map((id) => [id, null] as const)), error: null }),
}

vi.mock('~/data/library', async (original) => ({ ...(await original<typeof import('~/data/library')>()), createLibrary: () => repository }))
vi.mock('~/data/catalogueSearch', () => ({
  createCatalogueSearch: () => ({
    search: async () => [],
    libraryEntries: async () => {
      calls.catalogueLibrary++
      return []
    },
  }),
}))
vi.mock('~/stores/session', () => ({ useSessionStore: () => session }))
vi.mock('~/stores/sync', () => ({ useSyncStore: () => ({ items: [], queue: { open: () => false } }) }))

function memoryLocalStorage() {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  }
}
let storage = memoryLocalStorage()
const pinias: ReturnType<typeof createPinia>[] = []

async function stores() {
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('shallowRef', shallowRef)
  vi.stubGlobal('reactive', reactive)
  vi.stubGlobal('shallowReactive', shallowReactive)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('useBackend', () => ({}))
  vi.stubGlobal('useOnline', () => online)
  vi.stubGlobal('isOnline', () => online.value)
  vi.stubGlobal('useSearchLanguages', () => ['en-US'])
  vi.stubGlobal('window', { localStorage: storage, addEventListener: () => undefined })
  vi.stubGlobal('document', { addEventListener: () => undefined, visibilityState: 'visible' })
  const pinia = createPinia()
  pinias.push(pinia)
  setActivePinia(pinia)
  const { useLibraryStore } = await import('~/stores/library')
  const { useSearchStore } = await import('~/stores/search')
  const library = useLibraryStore()
  const search = useSearchStore()
  return { library, search }
}

/** Lets resolved promises and the stores' watchers run. */
const settle = async () => {
  await vi.advanceTimersByTimeAsync(0)
  await vi.advanceTimersByTimeAsync(0)
}
const ownIds = (search: Awaited<ReturnType<typeof stores>>['search']) => search.own.map((hit) => hit.entry?.id)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  online.value = true
  session.member = { id: 'ada', email: 'ada@x.test' }
  calls.entries = 0
  calls.catalogueLibrary = 0
  hold = null
  storage = memoryLocalStorage()
  server = {
    want_to_read: [entry('e1', 'want_to_read', book(BOOK_A))],
    reading: [],
    finished: [entry('e2', 'finished', book(BOOK_B))],
  }
})
afterEach(() => {
  for (const pinia of pinias.splice(0)) pinia._e.stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Search reuses the Library store\'s lists', () => {
  it('opens against fresh lists without reading the Library again, open after open', async () => {
    const { library, search } = await stores()
    await library.load({ ifStale: true })
    expect(calls.entries).toBe(3)

    search.open()
    search.query = 'Book'
    await settle()
    expect(search.own).toHaveLength(2)
    expect(calls.entries).toBe(3)
    expect(calls.catalogueLibrary).toBe(0)

    search.close()
    search.open()
    search.query = 'Book'
    await settle()
    expect(search.own).toHaveLength(2)
    expect(calls.entries).toBe(3)
    expect(calls.catalogueLibrary).toBe(0)
  })

  it('shares the Library store\'s read while it is on its way, with no duplicate fetch', async () => {
    let release!: () => void
    hold = new Promise<void>((resolve) => (release = resolve))
    const { library, search } = await stores()
    const home = library.load({ ifStale: true })
    expect(calls.entries).toBe(3)

    search.open()
    await settle()
    // Search joined the in-flight load (the store's `load` shares it).
    expect(calls.entries).toBe(3)
    release()
    hold = null
    await home
    await settle()
    search.query = 'Book'
    await settle()
    expect(ownIds(search)).toEqual(['e1', 'e2'])
    expect(calls.entries).toBe(3)
    expect(calls.catalogueLibrary).toBe(0)
  })

  it('refreshes when stale, so another device\'s change shows after the window but not inside it', async () => {
    const { library, search } = await stores()
    await library.load({ ifStale: true })
    search.open()
    search.query = 'Book'
    await settle()
    expect(ownIds(search)).toEqual(['e1', 'e2'])

    // Another device adds a Book while the store is inside its freshness window.
    server = { ...server, want_to_read: [entry('e3', 'want_to_read', book(BOOK_C)), ...server.want_to_read] }
    search.close()
    search.open()
    search.query = 'Book'
    await settle()
    expect(calls.entries).toBe(3)
    expect(ownIds(search)).not.toContain('e3')

    // After the window: the next open is stale-aware and refreshes through the store.
    search.close()
    await vi.advanceTimersByTimeAsync(FRESH_MS + 1_000)
    search.open()
    search.query = 'Book'
    await settle()
    expect(calls.entries).toBe(6)
    expect(ownIds(search)).toContain('e3')
    expect(calls.catalogueLibrary).toBe(0)
  })
})

describe('Search follows the Library while open', () => {
  it('sees a change made here at once, and its own add and remove marks', async () => {
    const { library, search } = await stores()
    await library.load({ ifStale: true })
    search.open()
    search.query = 'Book'
    await settle()
    expect(ownIds(search)).toEqual(['e1', 'e2'])

    // A Library change on this device (an add) reaches her own group.
    library.entryChanged(entry('e9', 'want_to_read', book(BOOK_C)))
    await settle()
    expect(ownIds(search)).toContain('e9')

    // A removal leaves it.
    library.entryRemoved('e1')
    await settle()
    expect(ownIds(search)).not.toContain('e1')

    // Search's own marks update the group even for an optimistic entry not in the store's lists yet.
    const optimistic = entry('local-1', 'want_to_read', book(BOOK_D))
    search.markAdded(optimistic)
    await settle()
    expect(ownIds(search)).toContain('local-1')
    search.markRemoved('local-1')
    await settle()
    expect(ownIds(search)).not.toContain('local-1')
  })

  it('a forced Library load (the outbox synced) refreshes her group inside the window', async () => {
    const { library, search } = await stores()
    await library.load({ ifStale: true })
    search.open()
    search.query = 'Book'
    await settle()
    expect(ownIds(search)).toEqual(['e1', 'e2'])

    server = { ...server, want_to_read: [entry('e3', 'want_to_read', book(BOOK_C)), ...server.want_to_read] }
    // The outbox settling: stores/sync.ts loads the Library, then touches it for the others.
    await library.load()
    library.touch()
    await settle()
    expect(calls.entries).toBe(6)
    expect(ownIds(search)).toContain('e3')
  })

  it('a member change resets Search and reads the new member\'s Library through the store', async () => {
    const { library, search } = await stores()
    search.open()
    await settle()
    expect(calls.entries).toBe(3)
    expect(search.isOpen).toBe(true)

    session.member = { id: 'bob', email: 'bob@x.test' }
    await settle()
    expect(search.isOpen).toBe(false)
    expect(library.loaded).toBe(false)

    search.open()
    search.query = 'Book'
    await settle()
    expect(calls.entries).toBe(6)
    expect(search.own).toHaveLength(2)
    expect(calls.catalogueLibrary).toBe(0)
  })
})

describe('the bounded own group in the screen', () => {
  it('renders the bounded group from the full logical list, with a stable Show all control', () => {
    const source = readFileSync(new URL('../app/components/search/Results.vue', import.meta.url), 'utf8')
    // Only the rendered rows are bounded; linking's picker still uses the whole `search.own`.
    expect(source).toContain("const ownEntries = () => search.own.flatMap((hit) => (hit.entry ? [hit.entry] : []))")
    expect(source).toContain('v-for="(hit, index) in shownOwn"')
    expect(source).toContain('ownGroupShown(search.own, allOwn.value)')
    expect(source).toContain('data-testid="search.ownAll"')
    expect(source).toContain("t('search.showAll', { count: search.own.length })")
  })
})
