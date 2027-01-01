import { defineStore } from 'pinia'
import { bookKey, type Book, type BookSnapshot } from '~/data/books'
import {
  createCollections,
  isValidName,
  MOSAIC_SIZE,
  sortByEdited,
  type Collection,
  type CollectionErrorCode,
  type Collections,
  type CollectionSummary,
} from '~/data/collections'
import {
  COLLECTION_ORDER,
  readCollectionSort,
  saveCollectionSort,
  type CollectionSort,
} from '~/data/collectionSort'
import { forgetCollectionCover } from '~/data/collectionCover'
import { useBookCovers } from '~/composables/useBookCovers'
import { readCollections, saveCollections } from '~/data/deviceLibrary'
import type { LibraryEntry } from '~/data/library'
import { createFreshness } from '~/utils/fresh'
import { useLibraryStore } from '~/stores/library'
import { useSessionStore } from '~/stores/session'
import { useSyncStore } from '~/stores/sync'

/**
 * loading: nothing to show yet · ready: the Collection · missing: not one of
 * the member's (deleted, or a wrong address) · error: it could not be read.
 */
export type CollectionPagePhase = 'loading' | 'ready' | 'missing' | 'error'
export type CollectionPage = { phase: CollectionPagePhase; collection: Collection | null }

/** The Book the collection picker is about, and the address of its page. */
export type Picking = { book: Book | BookSnapshot; key: string; entry: LibraryEntry | null }

/** What the name sheet is doing: a new Collection, or a new name for one. */
export type Naming = { mode: 'create' } | { mode: 'rename'; id: string }

/** What an Undo after removing an entry restores: the exact position, the entry and the Collection's prior summary. */
export type RemovalUndo = {
  collectionId: string
  collectionName: string
  entryId: string
  /** The entry's `collection_entries.position` before removal (1-based). */
  position: number
  /** The entry as it was on the Collection (title, book, cover, status). */
  entry: LibraryEntry
  title: string
  book: Book
  /** The Collection's list row before the removal, if the list knew it. */
  previous: CollectionSummary | null
  /** When the removal was recorded (ISO). */
  removedAt: string
}

/**
 * The member's Collections as the screens show them: the list (Library →
 * Collections), one Collection's page, which Collections a Book is on (the book
 * page), the collection picker and the name sheet. Every change goes through
 * the repository as one call and shows at once; the list refreshes behind it.
 * The Library tab asks for the list when it is shown, but not again within `FRESH_MS` of the
 * last answer (`loadList({ ifStale })`, utils/fresh.ts), and every change made here forgets
 * that at once, so the next visit reads what the database has. Signing out (or another member signing in) forgets all of it.
 *
 * The device keeps a copy of the list, the Collections opened here and the
 * memberships it knows (data/deviceLibrary.ts, issue #15), written whenever
 * they change and read back when the store is set up, so they show offline.
 *
 * Offline a change to a Collection the device holds still happens (issue #93):
 * it waits in the outbox (stores/sync.ts) and shows at once. While writes wait,
 * the device's copy stands (a read from the database would not have them yet);
 * once they have synced everything shown is read again (`refresh`).
 */
export const useCollectionsStore = defineStore('collections', () => {
  const backend = useBackend()
  const session = useSessionStore()
  const library = useLibraryStore()
  const sync = useSyncStore()

  let repository: Collections | null = null
  function repo(): Collections | null {
    if (!backend) return null
    // Offline the changes that can wait go into the outbox; making a Collection is
    // refused before anything is sent (data/library.ts, WriteOptions).
    repository ??= createCollections(backend, { online: isOnline, queue: sync.queue })
    return repository
  }

  /** Writes wait to sync: what the device shows stands until they have (issue #93). */
  const waiting = () => sync.pending > 0

  // ------------------------------------------------------------- remove undo

  /** The last removal waiting for Undo; cleared by Undo, dismissal, a fresh removal or sign-out. */
  const removalUndo = ref<RemovalUndo | null>(null)
  const undoing = ref(false)
  let undoRun: Promise<CollectionErrorCode | null> | null = null
  // Removals and Undo run one after another, so neither sees the other halfway.
  let mutations: Promise<unknown> = Promise.resolve()

  // --------------------------------------------------------------------- list

  const list = ref<CollectionSummary[]>([])
  const loaded = ref(false)
  const loadError = ref<CollectionErrorCode | null>(null)

  let listing: Promise<void> | null = null
  const freshness = createFreshness()

  /**
   * Reads the list (again). `ifStale`: the Library tab being shown, which a list this fresh stands for;
   * anything else asks. Asking while a read is on its way waits for that one, which then reads once
   * more if the ask was a change (`readList`).
   */
  function loadList({ ifStale = false }: { ifStale?: boolean } = {}): Promise<void> {
    if (ifStale) {
      if (listing) return listing
      if (loaded.value && !loadError.value && freshness.isFresh()) return Promise.resolve()
    } else if (listing) {
      freshness.invalidate()
    }
    listing ??= readList().finally(() => (listing = null))
    return listing
  }

  async function readList() {
    const collections = repo()
    if (!collections) return
    // Offline the device's copy stands (with none, it is asked and fails visibly).
    if ((!isOnline() || waiting()) && loaded.value) return
    const member = session.member?.id
    const ticket = freshness.ask()
    const result = await collections.list()
    if (member !== session.member?.id) return
    // A change was made meanwhile (or asked for again): this answer may not have it.
    if (freshness.outdated(ticket)) return readList()
    if (result.error) {
      loadError.value = result.error
      return
    }
    loadError.value = null
    list.value = sortByEdited(result.data)
    loaded.value = true
    freshness.landed(ticket)
  }

  /**
   * The list entry, kept in step with a change made here. An `edited` one (a rename, a Book put on it, taken
   * off it or moved: what the database bumps `updated_at` for) is stamped now and goes to the top at once,
   * online or not; the screens that are being looked at hold their order meanwhile (`useEditedOrder`).
   */
  function patchSummary(id: string, change: (summary: CollectionSummary) => CollectionSummary, edited = true, stamp = new Date().toISOString()) {
    freshness.invalidate()
    const next = list.value.map((summary) => {
      if (summary.id !== id) return summary
      const changed = change(summary)
      return edited ? { ...changed, updatedAt: stamp } : changed
    })
    list.value = edited ? sortByEdited(next) : next
  }

  /** Patches the cover path on the list entry and an opened page; a set or clear is an edit (updated_at ordering). */
  function coverChanged(id: string, coverPath: string | null, updatedAt = new Date().toISOString()) {
    patchSummary(id, (summary) => ({ ...summary, coverPath }), true, updatedAt)
    const current = pages.get(id)
    if (current?.collection) pages.set(id, { ...current, collection: { ...current.collection, coverPath, updatedAt } })
  }

  // -------------------------------------------------------------- one page

  const pages = reactive(new Map<string, CollectionPage>())

  function page(id: string): CollectionPage | null {
    return pages.get(id) ?? null
  }

  async function loadCollection(id: string) {
    const collections = repo()
    if (!collections) return
    if ((!isOnline() || waiting()) && pages.get(id)?.phase === 'ready') return
    if (!pages.has(id)) {
      // Known from the list: its name shows at once while its Books arrive.
      const known = list.value.find((summary) => summary.id === id)
      pages.set(id, {
        phase: 'loading',
        collection: known ? { id, name: known.name, position: known.position, createdAt: known.createdAt, updatedAt: known.updatedAt, coverPath: known.coverPath ?? null, entries: [] } : null,
      })
    }
    const member = session.member?.id
    const result = await collections.get(id)
    if (member !== session.member?.id) return
    if (result.error) {
      // Keep what is showing over a failed refresh.
      if (pages.get(id)?.phase !== 'ready') pages.set(id, { phase: 'error', collection: pages.get(id)?.collection ?? null })
      return
    }
    pages.set(id, result.data ? { phase: 'ready', collection: result.data } : { phase: 'missing', collection: null })
  }

  /** `edited`: the Collection's Books changed (put on, taken off, moved), not just one of them (a new edition). */
  function setEntries(id: string, entries: LibraryEntry[], edited = true, positions?: Record<string, number>) {
    freshness.invalidate()
    const current = pages.get(id)
    if (current?.collection) {
      pages.set(id, { ...current, collection: { ...current.collection, entries, ...(positions ? { positions } : {}) } })
    }
    patchSummary(id, (summary) => ({ ...summary, count: entries.length, covers: entries.slice(0, MOSAIC_SIZE).map((e) => e.book) }), edited)
  }

  /** One Collection mutation at a time: a removal first, then its Undo (or the next removal). */
  function serialize<T>(task: () => Promise<T>): Promise<T> {
    const next = mutations.then(task, task)
    mutations = next.catch(() => undefined)
    return next
  }

  /** The position a new entry gets on the database: one past the highest (gaps included). */
  function nextPosition(positions: Readonly<Record<string, number>>): number {
    return Math.max(0, ...Object.values(positions)) + 1
  }

  function dropPosition(positions: Record<string, number> | undefined, entryId: string): Record<string, number> | undefined {
    if (!positions) return undefined
    return Object.fromEntries(Object.entries(positions).filter(([id]) => id !== entryId))
  }

  /** Puts an entry back in the saved order: by its exact position when known, otherwise by 1-based index. */
  function insertAtPosition(
    entries: LibraryEntry[],
    entry: LibraryEntry,
    position: number,
    positions: Record<string, number> | undefined,
  ): { entries: LibraryEntry[]; positions?: Record<string, number> } {
    const others = entries.filter((existing) => existing.id !== entry.id)
    if (!positions) {
      const next = [...others]
      next.splice(Math.min(Math.max(position - 1, 0), next.length), 0, entry)
      return { entries: next }
    }
    const nextPositions = { ...positions, [entry.id]: position }
    const nextEntries = [...others, entry].sort(
      (a, b) => (nextPositions[a.id] ?? Number.MAX_SAFE_INTEGER) - (nextPositions[b.id] ?? Number.MAX_SAFE_INTEGER),
    )
    return { entries: nextEntries, positions: nextPositions }
  }

  // ------------------------------------------------------------- memberships

  /** The Collections each entry is on, by entry id, as far as this visit knows. */
  const memberships = reactive(new Map<string, string[]>())

  async function loadMemberships(entryId: string) {
    const collections = repo()
    if (!collections || !isOnline() || (waiting() && memberships.has(entryId))) return
    const result = await collections.memberships(entryId)
    if (!result.error) memberships.set(entryId, result.data)
  }

  /** The member's Collections an entry is on, in her order. */
  function collectionsOf(entryId: string | null | undefined): CollectionSummary[] {
    if (!entryId) return []
    const ids = memberships.get(entryId) ?? []
    return list.value.filter((summary) => ids.includes(summary.id))
  }

  // ------------------------------------------------------------- the changes

  async function create(name: string): Promise<{ data: CollectionSummary; error: null } | { data: null; error: CollectionErrorCode }> {
    const collections = repo()
    if (!collections) return { data: null, error: 'unknown' }
    if (!isValidName(name)) return { data: null, error: 'name_invalid' }
    const result = await collections.create(name)
    if (result.error) return result
    freshness.invalidate()
    list.value = sortByEdited([...list.value.filter((summary) => summary.id !== result.data.id), result.data])
    loaded.value = true
    return result
  }

  async function rename(id: string, name: string): Promise<CollectionErrorCode | null> {
    const collections = repo()
    if (!collections) return 'unknown'
    if (!isValidName(name)) return 'name_invalid'
    const result = await collections.rename(id, name)
    if (result.error) return result.error
    patchSummary(id, (summary) => ({ ...summary, name: result.data.name }))
    const current = pages.get(id)
    if (current?.collection) pages.set(id, { ...current, collection: { ...current.collection, name: result.data.name } })
    return null
  }

  async function remove(id: string): Promise<CollectionErrorCode | null> {
    const collections = repo()
    if (!collections) return 'unknown'
    const result = await collections.delete(id)
    // Gone already (another device) is as good as deleted.
    if (result.error && result.error !== 'collection_missing') return result.error
    freshness.invalidate()
    list.value = list.value.filter((summary) => summary.id !== id)
    pages.delete(id)
    for (const [entry, ids] of memberships) memberships.set(entry, ids.filter((other) => other !== id))
    if (removalUndo.value?.collectionId === id) removalUndo.value = null
    const member = session.member?.id
    if (member) await forgetCollectionCover(member, id)
    return null
  }

  /**
   * Puts a Book on a Collection. A Book that was not in the Library is now, on
   * Want to read: the Library, the book page and search learn of it at once.
   */
  async function addBook(id: string, book: Book | BookSnapshot, key = bookKey(book)): Promise<CollectionResultLike<LibraryEntry>> {
    const collections = repo()
    if (!collections) return { data: null, error: 'unknown' }
    const result = await collections.addEntry(id, await withCover(book))
    if (result.error) return result
    const entry = result.data
    memberships.set(entry.id, [...new Set([...(memberships.get(entry.id) ?? []), id])])
    const current = pages.get(id)
    if (current?.collection) {
      // "Date added" has its time at once (the device's clock; the database's replaces it at the next read),
      // set before the entries so a view sorted by it finds it when the Book arrives.
      const positions = current.collection.positions
        ? { ...current.collection.positions, [entry.id]: nextPosition(current.collection.positions) }
        : undefined
      pages.set(id, {
        ...current,
        collection: {
          ...current.collection,
          addedAt: { ...current.collection.addedAt, [entry.id]: new Date().toISOString() },
          ...(positions ? { positions } : {}),
        },
      })
      setEntries(id, [...current.collection.entries.filter((e) => e.id !== entry.id), entry], true, positions)
    } else
      patchSummary(id, (summary) => ({
        ...summary,
        count: summary.count + 1,
        covers: summary.covers.length < MOSAIC_SIZE ? [...summary.covers, entry.book] : summary.covers,
      }))
    // New to the Library, or not: the Library's lists, the book pages and search learn of it at once.
    library.entryChanged(entry, key)
    return result
  }

  /**
   * A search result may enter the Catalogue with this add, and the Catalogue
   * keeps its first snapshot: its Cover is resolved first, by the same chain
   * as the Add sheet (stores/library.ts, confirmAdd; data/bookCovers.ts,
   * `resolveCatalogue`), so the two cannot choose differently.
   */
  async function withCover(book: Book | BookSnapshot): Promise<Book | BookSnapshot> {
    if ('id' in book) return book
    return { ...book, ...(await useBookCovers().resolveCatalogue(book)) }
  }

  /**
   * An entry left the Library (removed here): the database took it off every
   * Collection, so the pages and counts shown here drop it without a reload.
   */
  function entryRemoved(entryId: string) {
    memberships.delete(entryId)
    if (removalUndo.value?.entryId === entryId) removalUndo.value = null
    for (const [id, shown] of pages) {
      const entries = shown.collection?.entries ?? []
      if (entries.some((e) => e.id === entryId)) {
        setEntries(id, entries.filter((e) => e.id !== entryId), true, dropPosition(shown.collection?.positions, entryId))
      }
    }
    if (loaded.value) void loadList()
  }

  /**
   * An entry now points at another edition (issue #41, changed here): it stays
   * on every Collection, so the pages shown here show its new Book in its
   * place, and the list's covers are read again.
   */
  function entryChanged(entry: LibraryEntry) {
    const undo = removalUndo.value
    if (undo?.entryId === entry.id) removalUndo.value = { ...undo, entry, title: entry.book.title, book: entry.book }
    for (const [id, shown] of pages) {
      const entries = shown.collection?.entries ?? []
      // Another edition of a Book on it: the cover changes, the Collection was not edited.
      if (entries.some((e) => e.id === entry.id)) setEntries(id, entries.map((e) => (e.id === entry.id ? entry : e)), false)
    }
    if (loaded.value) void loadList()
  }

  /** Captures the exact position and display data before a removal, reading the Collection when needed. */
  async function captureRemoval(id: string, entryId: string) {
    const summary = list.value.find((collection) => collection.id === id) ?? null
    let collection = pages.get(id)?.collection ?? null
    let entries = collection?.entries ?? []
    let positions = collection?.positions
    let entry = entries.find((candidate) => candidate.id === entryId) ?? null
    let position = positions?.[entryId]
    if (!entry || position === undefined) {
      const collections = repo()
      if (collections && isOnline() && !waiting()) {
        const read = await collections.get(id)
        if (!read.error && read.data) {
          collection = read.data
          entries = read.data.entries
          positions = read.data.positions
          if (pages.has(id)) pages.set(id, { phase: 'ready', collection: read.data })
          entry = entries.find((candidate) => candidate.id === entryId) ?? entry
          position = positions?.[entryId] ?? position
        }
      }
    }
    if (!entry) {
      const inLibrary = typeof library.entryById === 'function' ? library.entryById(entryId) : null
      if (inLibrary) entry = inLibrary
    }
    if (position === undefined) {
      const index = entries.findIndex((candidate) => candidate.id === entryId)
      if (index >= 0) position = index + 1
    }
    if (!entry || position === undefined) return null
    return { collectionName: collection?.name ?? summary?.name ?? '', position, entry, previous: summary }
  }

  async function removeEntry(id: string, entryId: string): Promise<CollectionErrorCode | null> {
    return serialize(async () => {
      removalUndo.value = null
      const collections = repo()
      if (!collections) return 'unknown'
      const captured = await captureRemoval(id, entryId)
      const result = await collections.removeEntry(id, entryId)
      if (result.error && result.error !== 'not_in_collection') return result.error
      const before = list.value.find((summary) => summary.id === id) ?? null
      memberships.set(entryId, (memberships.get(entryId) ?? []).filter((other) => other !== id))
      const current = pages.get(id)
      if (current?.collection) {
        setEntries(id, current.collection.entries.filter((e) => e.id !== entryId), true, dropPosition(current.collection.positions, entryId))
      } else {
        // Not opened here: its list entry still counts the Book, and it was edited.
        patchSummary(id, (summary) => ({
          ...summary,
          count: Math.max(0, summary.count - 1),
          covers: summary.covers.filter((book) => book.id !== captured?.entry.book.id),
        }))
        void loadList()
      }
      if (!result.error && captured) {
        removalUndo.value = {
          collectionId: id,
          collectionName: captured.collectionName || before?.name || '',
          entryId,
          position: captured.position,
          entry: captured.entry,
          title: captured.entry.book.title,
          book: captured.entry.book,
          previous: captured.previous ?? before,
          removedAt: new Date().toISOString(),
        }
      }
      return null
    })
  }

  async function performUndo(): Promise<CollectionErrorCode | null> {
    const undo = removalUndo.value
    if (!undo) return null
    const collections = repo()
    if (!collections) return 'unknown'
    const member = session.member?.id
    const result = await collections.restoreEntry(undo.collectionId, undo.entryId, undo.position)
    if (member !== session.member?.id) return null
    if (result.error) {
      if (result.error === 'offline') return result.error
      removalUndo.value = null
      if (result.error !== 'not_signed_in') await Promise.all([loadCollection(undo.collectionId), loadList()])
      return result.error
    }
    removalUndo.value = null
    memberships.set(undo.entryId, [...new Set([...(memberships.get(undo.entryId) ?? []), undo.collectionId])])
    const current = pages.get(undo.collectionId)
    if (current?.collection) {
      const restored = insertAtPosition(current.collection.entries, undo.entry, result.data.position, current.collection.positions)
      setEntries(undo.collectionId, restored.entries, true, restored.positions)
    } else {
      patchSummary(undo.collectionId, (summary) => ({
        ...summary,
        count: undo.previous ? undo.previous.count : summary.count + 1,
        covers: undo.previous ? undo.previous.covers : summary.covers.length < MOSAIC_SIZE ? [...summary.covers, undo.book] : summary.covers,
      }))
    }
    return null
  }

  /** Undoes the pending removal once; a second call while it runs joins the same attempt. */
  function undoRemoval(): Promise<CollectionErrorCode | null> {
    if (undoRun) return undoRun
    undoing.value = true
    const run = serialize(performUndo).finally(() => {
      undoing.value = false
      undoRun = null
    })
    undoRun = run
    return run
  }

  /** Drops the pending removal without restoring it (the Undo toast closed). */
  function dismissRemovalUndo() {
    removalUndo.value = null
  }

  // ------------------------------------------------------------------ reorder

  /** Set when the last new order could not be saved; the page shows the order the database has. */
  const reorderError = ref<CollectionErrorCode | null>(null)
  // Moves are saved one after another, so the database ends in the last order.
  let saving: Promise<unknown> = Promise.resolve()

  /**
   * Moves an entry to place `to` (0-based) at once, and saves the new order
   * behind it. By the entry's id, so a list that changed under a drag (a
   * reload after a failed save) never moves the wrong Book.
   */
  function move(id: string, entryId: string, to: number) {
    const current = pages.get(id)?.collection
    if (!current) return
    const from = current.entries.findIndex((entry) => entry.id === entryId)
    if (from < 0 || from === to || to < 0 || to >= current.entries.length) return
    const entries = [...current.entries]
    const moved = entries.splice(from, 1)[0]
    if (!moved) return
    entries.splice(to, 0, moved)
    const positions = current.positions ? Object.fromEntries(entries.map((entry, index) => [entry.id, index + 1])) : undefined
    setEntries(id, entries, true, positions)
    reorderError.value = null
    const order = entries.map((e) => e.id)
    saving = saving
      .then(async () => {
        const result = await repo()?.reorder(id, order)
        if (result?.error) {
          reorderError.value = result.error
          await Promise.all([loadCollection(id), loadList()])
        }
      })
      // A save that threw must not stop the ones after it.
      .catch(() => {
        reorderError.value = 'unknown'
      })
  }

  // --------------------------------------------------------------------- sort

  /**
   * How the Books inside a Collection are shown (data/collectionSort.ts): her saved order or a sort of
   * it, one choice for every Collection, remembered per member on this device and read back when the
   * store is set up, so a page that opens sorted is sorted from its first paint. A view only: the saved
   * order is never written by it.
   */
  const sort = ref<CollectionSort>(COLLECTION_ORDER)

  function restoreSort() {
    const member = session.member?.id
    sort.value = import.meta.client && member ? readCollectionSort(window.localStorage, member) : COLLECTION_ORDER
  }

  function setSort(next: CollectionSort) {
    sort.value = next
    const member = session.member?.id
    if (import.meta.client && member) saveCollectionSort(window.localStorage, member, next)
  }

  // ------------------------------------------------------------------ picker

  const picking = ref<Picking | null>(null)
  /** The Collections a change is on its way for. */
  const pickerBusy = reactive(new Set<string>())
  const pickerError = ref<CollectionErrorCode | null>(null)

  function openPicker(book: Book | BookSnapshot, entry: LibraryEntry | null, key = bookKey(book)) {
    picking.value = { book, key, entry }
    pickerError.value = null
    void loadList()
    if (entry) void loadMemberships(entry.id)
  }

  function closePicker() {
    picking.value = null
  }

  /** Whether the picker knows which Collections its Book is on (always, for a Book not in the Library). */
  const pickerReady = computed(() => {
    const entry = picking.value?.entry
    return !entry || memberships.has(entry.id)
  })

  /** Whether the picker's Book is on a Collection. */
  function picked(id: string): boolean {
    const entry = picking.value?.entry
    return Boolean(entry && memberships.get(entry.id)?.includes(id))
  }

  /** Puts the picker's Book on a Collection, or takes it off. */
  async function toggle(id: string) {
    const current = picking.value
    if (!current || pickerBusy.has(id) || !pickerReady.value) return
    pickerBusy.add(id)
    pickerError.value = null
    try {
      if (current.entry && picked(id)) {
        pickerError.value = await removeEntry(id, current.entry.id)
      } else {
        const result = await addBook(id, current.book, current.key)
        if (result.error) pickerError.value = result.error
        else if (picking.value === current) picking.value = { ...current, entry: result.data }
      }
    } finally {
      pickerBusy.delete(id)
    }
  }

  /** A new Collection from the picker, with the picker's Book on it. */
  async function createAndPick(name: string): Promise<boolean> {
    if (!picking.value) return false
    pickerError.value = null
    const created = await create(name)
    if (created.error) {
      pickerError.value = created.error
      return false
    }
    await toggle(created.data.id)
    return !pickerError.value
  }

  // --------------------------------------------------------------- name sheet

  const naming = ref<Naming | null>(null)
  const name = ref('')
  const nameBusy = ref(false)
  const nameError = ref<CollectionErrorCode | null>(null)
  watch(name, () => (nameError.value = null))

  function openCreate() {
    naming.value = { mode: 'create' }
    name.value = ''
    nameError.value = null
  }

  function openRename(id: string) {
    naming.value = { mode: 'rename', id }
    name.value = page(id)?.collection?.name ?? list.value.find((summary) => summary.id === id)?.name ?? ''
    nameError.value = null
  }

  function closeNaming() {
    if (!nameBusy.value) naming.value = null
  }

  /** Saves the name sheet. Returns the Collection's id, or null with `nameError` set. */
  async function submitName(): Promise<string | null> {
    const current = naming.value
    if (!current || nameBusy.value) return null
    nameBusy.value = true
    nameError.value = null
    try {
      if (current.mode === 'create') {
        const created = await create(name.value)
        if (created.error) {
          nameError.value = created.error
          return null
        }
        naming.value = null
        return created.data.id
      }
      const failed = await rename(current.id, name.value)
      if (failed) {
        nameError.value = failed
        return null
      }
      naming.value = null
      return current.id
    } finally {
      nameBusy.value = false
    }
  }

  // ------------------------------------------------------- the device's copy

  /** Writes what is known now, once the list was read (data/deviceLibrary.ts). */
  function save() {
    const member = session.member?.id
    if (!import.meta.client || !member || !loaded.value) return
    saveCollections(window.localStorage, {
      memberId: member,
      list: list.value,
      collections: [...pages.values()].flatMap((page) => (page.phase === 'ready' && page.collection ? [page.collection] : [])),
      memberships: Object.fromEntries(memberships),
    })
  }

  /** Puts back what this device knew of the member's Collections, if it is hers. */
  function restore() {
    const member = session.member?.id
    if (!import.meta.client || !member || loaded.value) return
    const saved = readCollections(window.localStorage, member)
    if (!saved) return
    // A copy from before Collections were listed by last edited has no time of its own: made is the best it has.
    list.value = sortByEdited(saved.list.map((summary) => ({ ...summary, updatedAt: summary.updatedAt ?? summary.createdAt })))
    for (const collection of saved.collections) pages.set(collection.id, { phase: 'ready', collection })
    for (const [entry, ids] of Object.entries(saved.memberships)) memberships.set(entry, ids)
    loaded.value = true
  }

  // Every change lands in the list, a page or a membership; the changes of one
  // tick are written once, after it (not later: the app may be closed next).
  watch([list, pages, memberships], save, { deep: true, flush: 'post' })

  /** Everything shown, read again: the writes that waited have synced (stores/sync.ts). */
  function refresh() {
    void loadList()
    for (const [id, shown] of pages) if (shown.phase === 'ready') void loadCollection(id)
    for (const entryId of [...memberships.keys()]) void loadMemberships(entryId)
  }

  // Back online: the list catches up with changes made elsewhere.
  const online = useOnline()
  watch(online, (now) => {
    if (now && loaded.value) void loadList()
  })

  // ------------------------------------------------------------------- reset

  function reset() {
    freshness.invalidate()
    list.value = []
    loaded.value = false
    loadError.value = null
    pages.clear()
    memberships.clear()
    picking.value = null
    pickerError.value = null
    naming.value = null
    reorderError.value = null
    removalUndo.value = null
  }

  watch(
    () => session.member?.id,
    (now, before) => {
      if (now === before) return
      reset()
      restore()
      restoreSort()
    },
  )
  restore()
  restoreSort()

  return {
    list,
    loaded,
    loadError,
    loadList,
    refresh,
    page,
    loadCollection,
    memberships,
    loadMemberships,
    collectionsOf,
    create,
    rename,
    remove,
    addBook,
    removeEntry,
    removalUndo,
    undoing,
    undoRemoval,
    dismissRemovalUndo,
    reorderError,
    move,
    sort,
    setSort,
    picking,
    pickerBusy,
    pickerError,
    pickerReady,
    openPicker,
    closePicker,
    picked,
    toggle,
    createAndPick,
    naming,
    name,
    nameBusy,
    nameError,
    openCreate,
    openRename,
    closeNaming,
    submitName,
    entryRemoved,
    entryChanged,
    coverChanged,
    reset,
  }
})

type CollectionResultLike<T> = { data: T; error: null } | { data: null; error: CollectionErrorCode }
