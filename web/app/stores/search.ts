import { defineStore } from 'pinia'
import { bookKey, type Book, type BookSnapshot } from '~/data/books'
import { createCatalogueSearch } from '~/data/catalogueSearch'
import { createDnb } from '~/data/dnb'
import { createGoogleBooks } from '~/data/googleBooks'
import type { LibraryEntry } from '~/data/library'
import { editionKeys, workKey } from '~/data/merge'
import { useLibraryStore } from '~/stores/library'
import {
  createSearch,
  isAbort,
  libraryGroup,
  MIN_QUERY_LENGTH,
  SEARCH_DEBOUNCE_MS,
  searchLibrary,
  type Search,
  type SearchOutcome,
} from '~/data/search'

/**
 * One result: the Book (a Catalogue Book, or what a source said about one),
 * the member's entry if she has this very Book, and whether she has another
 * edition of it instead.
 */
export type SearchHit = { key: string; book: BookSnapshot | Book; entry: LibraryEntry | null; otherEdition: boolean }

/** The Collection a search puts its Books on (`search.target`). */
export type SearchTarget = { id: string; name: string }

/**
 * idle: nothing to search yet (the query is too short) · loading: a query is
 * waiting out the debounce or some source has not answered yet · done: every
 * source has answered · failed: none could.
 */
export type SearchPhase = 'idle' | 'loading' | 'done' | 'failed'

/**
 * The search overlay's view state. Search never navigates (issue #1, Screens
 * and navigation): the Search tab — or the search prompt on an empty Home —
 * opens a palette over the current page, which stays where it is behind it.
 *
 * Typing runs the query after a short pause (SEARCH_DEBOUNCE_MS) once it is
 * long enough (MIN_QUERY_LENGTH). The list fills as the sources answer, each
 * answer merged into it; a newer query aborts the one in flight, and results
 * only ever land for the query they were asked for, so an outdated answer can
 * never overwrite a newer one. Where results come from is the repository's
 * business; the member sees one list.
 */
export const useSearchStore = defineStore('search', () => {
  const isOpen = ref(false)
  const query = ref('')
  // Taken while the store is set up (inside Nuxt's context), not later in a timer.
  const backend = useBackend()
  const catalogue = backend ? createCatalogueSearch(backend) : null

  const hits = ref<SearchHit[]>([])
  const phase = ref<SearchPhase>('idle')
  /**
   * Search was opened to find an ebook file's Book (Find book, stores/ebooks.ts):
   * a tap on one of her own books links the file to it, another edition of one
   * asks which edition, and a Book she adds is linked to it. Until it closes.
   */
  const linking = ref(false)
  /**
   * Search was opened by a Collection's + (pages/collections/[id].vue): a Book she picks goes onto that
   * Collection (`add_to_collection`, a new one on Want to read first) instead of through the Add sheet.
   * Until it closes. Rows already on it show a check.
   */
  const target = ref<SearchTarget | null>(null)

  /**
   * Her own Library entries the query is about, the group the list starts with
   * ("In your Library", `libraryGroup`): from the entries this device has, so
   * they show at once, before any source answers. Looking for a file's Book,
   * an entry by the file's author belongs to it too (a translated title).
   */
  const own = computed<SearchHit[]>(() => {
    const text = query.value.trim()
    if (text.length < MIN_QUERY_LENGTH) return []
    // The Library as read when search opened (an entry added on another device), else as this device has it.
    const shelf = useLibraryStore()
    const entries = ownLibrary.value ?? [...shelf.reading, ...shelf.wantToRead, ...shelf.finished]
    const results = answered.value === text ? hits.value : []
    return libraryGroup(entries, text, results, { byAuthor: linking.value }).map((entry) => ({
      key: bookKey(entry.book),
      book: entry.book,
      entry,
      otherEdition: false,
    }))
  })

  /** The results after her own group: what the sources found, without the entries the group shows already. */
  const others = computed<SearchHit[]>(() => {
    const shown = new Set(own.value.flatMap((hit) => (hit.entry ? [hit.entry.id] : [])))
    return hits.value.filter((hit) => !hit.entry || !shown.has(hit.entry.id))
  })
  /** The query the shown hits answer. */
  const answered = ref('')
  /** The hits shown answer an older query while a newer one is on its way. */
  const outdated = computed(
    () => phase.value === 'loading' && hits.value.length > 0 && answered.value !== query.value.trim(),
  )
  /**
   * The shown answer came from the member's own Library only, because the
   * device was offline when it was asked (issue #15): the list says so once.
   */
  const fromLibrary = ref(false)

  /** Books seen in results, by page key, so a book page opens without asking again. The last few hundred. */
  const seen = new Map<string, BookSnapshot | Book>()
  const SEEN_LIMIT = 300
  function remember(key: string, book: BookSnapshot | Book) {
    seen.delete(key)
    seen.set(key, book)
    const oldest = seen.keys().next().value
    if (seen.size > SEEN_LIMIT && oldest !== undefined) seen.delete(oldest)
  }

  const searchLanguages = useSearchLanguages()
  let source: Search | null = null
  let sourceLanguage = ''
  /** The search repository, set up for the app's language, then the device's (the storefronts follow them); made again when the app's changes. */
  function repository(): Search {
    const languages = searchLanguages()
    if (sourceLanguage !== languages[0]) source = null
    sourceLanguage = languages[0] ?? ''
    source ??= createSearch({
      fetch: (url, init) => fetch(url, init),
      languages,
      catalogue: catalogue ?? undefined,
      // German editions Apple Books and Open Library do not know, by ISBN (the scan, a typed ISBN).
      dnb: backend ? createDnb(backend, { online: () => isOnline() }) : undefined,
      // Google Books, the last resort: an ISBN none of them has, a query they leave (nearly) empty. Optional: it answers nothing while the function has no key.
      google: backend ? createGoogleBooks(backend, { online: () => isOnline(), languages: () => languages }) : undefined,
    })
    return source
  }

  /**
   * The member's Library as search marks it: the Library store's lists, refreshed
   * only when stale (`FRESH_MS`, utils/fresh.ts) and shared with Home, Library and
   * any read already on its way. Opening the palette no longer reads the whole
   * Library again (perf, Search).
   */
  let library: Promise<LibraryEntry[]> | null = null
  let libraryEpoch = 0
  let libraryLoading = false
  /** The entries as the Library store holds them, the three Status lists every screen reads. */
  function shelfEntries(shelf: ReturnType<typeof useLibraryStore>): LibraryEntry[] {
    return [...shelf.wantToRead, ...shelf.reading, ...shelf.finished]
  }
  /** The Library as search last snapshotted from the Library store (`libraryEntries`), for her own group; null until read. */
  const ownLibrary = shallowRef<LibraryEntry[] | null>(null)
  function libraryEntries(): Promise<LibraryEntry[]> {
    if (!library) {
      const shelf = useLibraryStore()
      const epoch = ++libraryEpoch
      // The store's lists stand in at once; a stale refresh replaces them when it lands.
      ownLibrary.value = shelfEntries(shelf)
      libraryLoading = true
      const reading: Promise<LibraryEntry[]> = shelf.load({ ifStale: true }).then(
        () => {
          const entries = shelfEntries(shelf)
          if (epoch !== libraryEpoch) return entries
          libraryLoading = false
          ownLibrary.value = entries
          return entries
        },
        () => {
          if (epoch === libraryEpoch) {
            libraryLoading = false
            library = null
          }
          return []
        },
      )
      library = reading
    }
    return library
  }

  // The Library changed while the palette is open (a change here, another edition,
  // the outbox drained, another device's add after the window): her own group and
  // the entries search marks follow the Library store's lists.
  watch(
    () => {
      if (!isOpen.value) return null
      const shelf = useLibraryStore()
      return [shelf.wantToRead, shelf.reading, shelf.finished] as const
    },
    () => {
      if (!isOpen.value) return
      const shelf = useLibraryStore()
      const entries = shelfEntries(shelf)
      ownLibrary.value = entries
      if (!libraryLoading && library) library = Promise.resolve(entries)
    },
  )

  let timer: ReturnType<typeof setTimeout> | undefined
  let inFlight: AbortController | null = null

  function cancel() {
    clearTimeout(timer)
    inFlight?.abort()
    inFlight = null
  }

  function show(text: string, outcome: SearchOutcome) {
    hits.value = outcome.results.map(({ book, entry, otherEdition }) => {
      const key = bookKey(book)
      remember(key, book)
      return { key, book, entry, otherEdition }
    })
    answered.value = text
    phase.value = outcome.pending ? 'loading' : outcome.failed ? 'failed' : 'done'
    fromLibrary.value = false
  }

  async function run(text: string) {
    // Offline no source can answer: the member's own Library does, as this
    // device last saw it, at once instead of waiting for every source to fail.
    if (!isOnline()) {
      const own = useLibraryStore()
      const entries = [...own.reading, ...own.wantToRead, ...own.finished]
      show(text, { results: searchLibrary(entries, text), pending: false, failed: false })
      fromLibrary.value = true
      return
    }
    const controller = new AbortController()
    inFlight = controller
    try {
      const outcome = await repository().search(text, {
        signal: controller.signal,
        library: libraryEntries(),
        // A source's answer shows as soon as there is something to show; an
        // older list stays (dimmed) until then.
        onUpdate: (update) => {
          if (!controller.signal.aborted && (update.results.length || !update.pending)) show(text, update)
        },
      })
      if (!controller.signal.aborted) show(text, outcome)
    } catch (error) {
      if (isAbort(error) || controller.signal.aborted) return
      show(text, { results: [], pending: false, failed: true })
    } finally {
      if (inFlight === controller) inFlight = null
    }
  }

  watch(query, (value) => {
    cancel()
    const text = value.trim()
    if (text.length < MIN_QUERY_LENGTH) {
      hits.value = []
      answered.value = ''
      phase.value = 'idle'
      fromLibrary.value = false
      return
    }
    phase.value = 'loading'
    timer = setTimeout(() => { void run(text) }, SEARCH_DEBOUNCE_MS)
  })

  // The connection came back (or went) with a query showing: ask again, so
  // the list is the one the device can give now.
  watch(useOnline(), () => {
    const text = query.value.trim()
    if (!isOpen.value || text.length < MIN_QUERY_LENGTH) return
    cancel()
    phase.value = 'loading'
    void run(text)
  })

  function open({ linking: forFile = false, collection = null }: { linking?: boolean; collection?: SearchTarget | null } = {}) {
    linking.value = forFile
    target.value = collection
    isOpen.value = true
    library = null
    void libraryEntries()
  }

  /** Cancel, a tap on the page behind, a swipe down, Escape, or leaving the page. */
  function close() {
    isOpen.value = false
    linking.value = false
    target.value = null
    query.value = ''
  }

  /**
   * The Book an ISBN-13 stands for (a scanned barcode, #92), asked of every
   * source like a typed ISBN, and remembered like a result so its page opens
   * at once. Null when nothing has it; a rejection when no source could answer.
   */
  async function findByIsbn(isbn13: string, signal?: AbortSignal): Promise<{ key: string; book: BookSnapshot | Book } | null> {
    const outcome = await repository().search(isbn13, { signal, library: libraryEntries() })
    if (outcome.failed) throw new Error('search failed')
    const found = outcome.results.find((r) => r.book.isbn13 === isbn13) ?? outcome.results[0]
    if (!found) return null
    const key = bookKey(found.book)
    remember(key, found.book)
    return { key, book: found.book }
  }

  /** A Book that appeared in results, for its page (`/book/<key>`). */
  function seenBook(key: string): BookSnapshot | Book | null {
    return seen.get(key) ?? null
  }

  /** After an add, the hit shows its status instead of the +, and its other editions say she has one. */
  function markAdded(entry: LibraryEntry) {
    // Not read yet: the next read finds the entry in the database anyway.
    if (library)
      library = library.then((entries) => {
        const next = [entry, ...entries.filter((e) => e.id !== entry.id)]
        if (ownLibrary.value) ownLibrary.value = [entry, ...ownLibrary.value.filter((e) => e.id !== entry.id)]
        return next
      })
    if (ownLibrary.value) ownLibrary.value = [entry, ...ownLibrary.value.filter((e) => e.id !== entry.id)]
    const added = new Set(editionKeys(entry.book))
    const work = workKey(entry.book)
    for (const hit of hits.value) {
      if (editionKeys(hit.book).some((key) => added.has(key))) {
        hit.entry = entry
        hit.otherEdition = false
      } else if (!hit.entry && workKey(hit.book) === work) {
        hit.otherEdition = true
      }
    }
  }

  /** After a removal from the Library, the hit is a Book to add again, and no longer an edition she has. */
  function markRemoved(entryId: string) {
    if (library)
      library = library.then((entries) => {
        const next = entries.filter((e) => e.id !== entryId)
        if (ownLibrary.value) ownLibrary.value = ownLibrary.value.filter((e) => e.id !== entryId)
        return next
      })
    if (ownLibrary.value) ownLibrary.value = ownLibrary.value.filter((e) => e.id !== entryId)
    for (const hit of hits.value) {
      if (hit.entry?.id === entryId) hit.entry = null
    }
    // The other editions of the Book that said she has one: only while another of its editions is still hers.
    const own = ownLibrary.value
    if (!own) return
    const works = new Set(own.map((entry) => workKey(entry.book)))
    for (const hit of hits.value) {
      if (!hit.entry && hit.otherEdition && !works.has(workKey(hit.book))) hit.otherEdition = false
    }
  }

  /** Signing out forgets what was searched. */
  function reset() {
    cancel()
    close()
    hits.value = []
    answered.value = ''
    phase.value = 'idle'
    fromLibrary.value = false
    seen.clear()
    library = null
    libraryLoading = false
    libraryEpoch++
    ownLibrary.value = null
  }

  return { isOpen, query, hits, own, others, linking, target, phase, answered, outdated, fromLibrary, open, close, findByIsbn, seenBook, markAdded, markRemoved, reset, repository }
})
