import { parseIsbn, type Book, type BookSnapshot } from './books.ts'
import { createApple } from './apple.ts'
import type { Dnb } from './dnb.ts'
import type { GoogleBooks } from './googleBooks.ts'
import type { CatalogueSearch } from './catalogueSearch.ts'
import { abortError, type FetchLike } from './fetching.ts'
import type { LibraryEntry } from './library.ts'
import { editionKeys, isbn13Of, MATCH, matchQuality, mergeResults, normalise, SOURCE_ORDER, workKey, type Found, type SearchResult, type SourceName } from './merge.ts'
import { createOpenLibrary } from './openLibrary.ts'

/**
 * Finding Books (issue #1, Search): one query, three sources at once — the own
 * Catalogue, Apple Books and OpenLibrary — and one list out of their answers
 * (merge.ts); then, only where those leave too little, the two last resorts: the
 * National Library for an ISBN (data/dnb.ts) and Google Books (data/googleBooks.ts: an ISBN
 * none had, or a query that found fewer than `GOOGLE_BELOW` Books, so a day's quota lasts). Each source's answer is merged in as it arrives, so the list
 * grows while the slower ones are still on their way. A source that fails is
 * left out without a word; only when every source fails does the outcome say
 * so. Where a result came from never reaches the member.
 *
 * Framework-free: `fetch` and the Catalogue come in from outside, so the tests
 * answer from recordings and never call a live API.
 */

export { appleArtwork, COVER_LARGE, isbnFromArtwork, plainText, splitAuthors, storefrontsFor } from './apple.ts'
export { isAbort, type FetchLike } from './fetching.ts'
export type { SearchResult } from './merge.ts'

/** Below this many characters nothing is asked: one letter matches everything. */
export const MIN_QUERY_LENGTH = 2

/**
 * Google Books is asked for a query only when the other sources found fewer than this many editions: its free quota
 * (about 900 requests a day for the whole app, docs/OPERATIONS.md) is for what they cannot answer, not for every keystroke.
 */
export const GOOGLE_BELOW = 3

/** And only for a query this long: Google is asked after a typing pause, and two letters are no book. */
export const GOOGLE_MIN_QUERY = 4

/** Sources asked after the others have answered, and only where those left a gap. */
const LATE_SOURCES: readonly SourceName[] = ['dnb', 'google']
/** Sources whose failure is no news: they are optional (Google Books answers nothing while its key is not set), so the list never says "could not reach". */
const OPTIONAL_SOURCES: readonly SourceName[] = ['google']

/** How long typing has to pause before a query goes out. */
export const SEARCH_DEBOUNCE_MS = 220

/**
 * What one query found so far. `pending`: some source has not answered yet.
 * `failed`: every source that was asked failed, so the list says so instead
 * of "nothing found". `editions`: every edition the sources named, one per
 * edition (an ISBN or a source id), not one per book as `results`: what the
 * import chooses an edition from. `unanswered`: the sources that failed (a
 * refusal, a timeout, an error) or answered only in part (an Apple storefront
 * that did not): what they have is not known, which is no "nothing found" (the
 * import asks again later).
 */
export type SearchOutcome = {
  results: SearchResult[]
  pending: boolean
  failed: boolean
  editions?: (BookSnapshot | Book)[]
  unanswered?: SourceName[]
}

export type SearchOptions = {
  signal?: AbortSignal
  /** The member's Library, to mark what she has; a promise is waited for before the first merge. */
  library?: readonly LibraryEntry[] | Promise<readonly LibraryEntry[]>
  /** Called with the merged list each time a source answers (or fails), the last time with `pending: false`. */
  onUpdate?: (outcome: SearchOutcome) => void
  /** Only these sources (all when left out): the import asks Apple only the questions that can change its answer. */
  sources?: readonly SourceName[]
}

/** One row of a batch lookup by ISBN: its ISBN, and what tells a result of the batch apart as its edition (title, authors). */
export type IsbnRow = { isbn13: string; title: string; authors: readonly string[] }

/** How many ISBNs one Apple lookup asks for at once (measured: 40 answer in one request, the same hits as 40 lookups). */
export const APPLE_ISBN_BATCH = 40

export type Search = {
  /**
   * Every source at once; resolves with the full outcome once all have answered.
   * An ISBN (ISBN-10 converted) is looked up as an ISBN in every source instead
   * of searched as text. Rejects with an AbortError when `signal` aborts; no
   * update is reported after that.
   */
  search: (query: string, options?: SearchOptions) => Promise<SearchOutcome>
  /**
   * Apple Books' ebook editions for a title and author, from its first storefront only (one request): where
   * the other sources were asked already and only a cover is wanted (the import's cover fill). `failed` when
   * Apple did not answer (refused, unreachable).
   */
  searchCovers: (query: string, options?: { signal?: AbortSignal; storefront?: 0 | 1 }) => Promise<{ results: { book: BookSnapshot }[]; pending: false; failed: boolean }>
  /** One Apple Book by its track id: a book page opened cold. Null when no storefront has it; rejects when none answered. */
  lookupApple: (appleId: string, options?: { signal?: AbortSignal }) => Promise<BookSnapshot | null>
  /**
   * One edition by ISBN-13: Apple Books first, then OpenLibrary, then the National Library (a German
   * edition they do not know). Null or a rejection as `lookupApple`; with `strict`, also a rejection when
   * nothing was found and one of them (the National Library included) did not answer (a refusal is no
   * "not found": it is "not asked").
   */
  lookupIsbn: (isbn13: string, options?: { signal?: AbortSignal; strict?: boolean }) => Promise<BookSnapshot | null>
  /**
   * Asks Apple for many ISBNs at once (`APPLE_ISBN_BATCH` a request, both storefronts) and keeps the answers,
   * so `lookupIsbn` and `lookupAppleIsbn` of those ISBNs ask Apple nothing more: a whole file's ISBNs cost a few
   * dozen requests instead of two each. A result whose artwork names its ISBN is that ISBN's; another is the
   * edition of the batch's row whose work it is (`belongs`). A batch that fails, or a result two rows could own,
   * leaves those ISBNs to their own lookup. Never rejects (but on abort). `failed`: a batch was not answered (refused,
   * unreachable): the cover upgrade (data/coverUpgrade.ts) stops there instead of asking those ISBNs one by one.
   */
  primeIsbns: (rows: readonly IsbnRow[], belongs: (row: IsbnRow, book: BookSnapshot) => boolean, options?: { signal?: AbortSignal }) => Promise<{ failed: boolean }>
  /**
   * What `primeIsbns` found for an ISBN-13 without a request: its Apple edition, null when Apple surely has none, `undefined`
   * when it was not answered (never asked, a failed batch, or two rows of one work that may each own it).
   */
  primedApple: (isbn13: string) => BookSnapshot | null | undefined
  /** One Apple Book by ISBN-13 (its artwork is the best cover there is). Null when Apple has none. */
  lookupAppleIsbn: (isbn13: string, options?: { signal?: AbortSignal }) => Promise<BookSnapshot | null>
  /** One OpenLibrary edition by its key (`OL61022665M`). Null or a rejection as `lookupApple`. */
  lookupOpenLibrary: (editionKey: string, options?: { signal?: AbortSignal }) => Promise<BookSnapshot | null>
  /** The editions of an Open Library work (`OL45883W`), with the work's authors: every edition Choose edition can offer. */
  workEditions: (work: { key: string; authors: readonly string[] }, options?: { signal?: AbortSignal }) => Promise<BookSnapshot[]>
}

/** Every edition the sources named, in source order, each once (its ISBN or a source id): what `editions` holds. */
function everyEdition(answers: Partial<Record<SourceName, readonly Found[]>>): (Book | BookSnapshot)[] {
  const seen = new Set<string>()
  const out: (Book | BookSnapshot)[] = []
  for (const source of SOURCE_ORDER) {
    for (const { book } of answers[source] ?? []) {
      const keys = editionKeys(book)
      if (keys.some((key) => seen.has(key))) continue
      for (const key of keys) seen.add(key)
      out.push(book)
    }
  }
  return out
}

export function createSearch(options: {
  fetch: FetchLike
  languages: readonly string[]
  /** The own Catalogue; left out where there is no backend. */
  catalogue?: CatalogueSearch
  /**
   * The German National Library (data/dnb.ts), a last resort for an ISBN: asked only when the
   * other sources found nothing for it, so a German edition they do not know still shows.
   */
  dnb?: Pick<Dnb, 'lookupIsbn'>
  /** Google Books (data/googleBooks.ts), the last of the last resorts: an ISBN nobody had, a query that found (almost) nothing. */
  google?: Pick<GoogleBooks, 'lookupIsbn' | 'search'>
}): Search {
  const apple = createApple(options)
  const openLibrary = createOpenLibrary(options)

  type Ask = (signal?: AbortSignal) => Promise<Found[]>

  function asks(text: string): Partial<Record<SourceName, Ask>> {
    // An ISBN is a lookup, not a word to match.
    const isbn = parseIsbn(text)
    const catalogue = options.catalogue
    const { dnb, google } = options
    return {
      ...(catalogue ? { catalogue: (signal?: AbortSignal) => catalogue.search(isbn ?? text, signal) } : {}),
      apple: (signal) => (isbn ? apple.lookupIsbn(isbn, signal) : apple.search(text, signal)),
      openlibrary: (signal) => (isbn ? openLibrary.lookupIsbn(isbn, signal) : openLibrary.search(text, signal)),
      // Asked after the others (`search` below waits for them): an ISBN only, and only when none of them had it.
      ...(isbn && dnb
        ? { dnb: async (signal?: AbortSignal): Promise<Found[]> => {
            const book = await dnb.lookupIsbn(isbn, { signal })
            return book ? [{ book, source: 'dnb' as const, popularity: 0 }] : []
          } }
        : {}),
      ...(google
        ? { google: async (signal?: AbortSignal): Promise<Found[]> => {
            if (!isbn && text.length < GOOGLE_MIN_QUERY) return []
            const books = isbn ? [await google.lookupIsbn(isbn, { signal })] : await google.search(text, { signal })
            return books.filter((book): book is BookSnapshot => book !== null).map((book) => ({ book, source: 'google' as const, popularity: 0 }))
          } }
        : {}),
    }
  }

  async function search(query: string, { signal, library = [], onUpdate, sources: only }: SearchOptions = {}): Promise<SearchOutcome> {
    const text = query.trim()
    if (text.length < MIN_QUERY_LENGTH) return { results: [], pending: false, failed: false, editions: [], unanswered: [] }

    const sources = asks(text)
    const names = SOURCE_ORDER.filter((name) => sources[name] && (!only || only.includes(name)))
    const answers: Partial<Record<SourceName, Found[]>> = {}
    const failures = new Set<SourceName>()
    const partial = new Set<SourceName>()
    // The Library only marks results; if it cannot be read, nothing is marked.
    const entries = Promise.resolve(library).catch(() => [] as readonly LibraryEntry[])

    async function outcome(): Promise<SearchOutcome> {
      const answered = Object.keys(answers).length + failures.size
      const required = names.filter((name) => !OPTIONAL_SOURCES.includes(name))
      return {
        results: mergeResults(text, answers, await entries),
        pending: answered < names.length,
        failed: required.length ? required.every((name) => failures.has(name)) : names.length === 0,
        editions: everyEdition(answers),
        unanswered: [...new Set([...failures, ...partial])],
      }
    }

    // Updates go out one after another, in the order the sources answered.
    let reported = Promise.resolve()
    const answerOf = (name: SourceName, ask: Ask | undefined = sources[name]) =>
      (ask ? ask(signal) : Promise.resolve([] as Found[]))
        .then(
          (found: Found[] & { partial?: boolean }) => {
            answers[name] = found
            if (found.partial) partial.add(name)
          },
          // An optional source that could not answer is an empty answer, not a failure.
          () => void (OPTIONAL_SOURCES.includes(name) ? (answers[name] = []) : failures.add(name)),
        )
        .then(() => {
          reported = reported.then(async () => {
            const now = await outcome()
            if (!signal?.aborted) onUpdate?.(now)
          })
          return reported
        })
    const direct = names.filter((name) => !LATE_SOURCES.includes(name)).map((name) => answerOf(name))
    // The last resorts come once the others have answered, and only where those left a gap: the National Library
    // when none had the ISBN, then Google Books when still none has it, or (for words) fewer than GOOGLE_BELOW editions.
    const last = names.some((name) => LATE_SOURCES.includes(name))
      ? Promise.allSettled(direct).then(async () => {
          const nothing = async () => [] as Found[]
          if (names.includes('dnb')) await answerOf('dnb', Object.values(answers).some((found) => found.length > 0) ? nothing : sources.dnb)
          if (names.includes('google')) {
            const enough = parseIsbn(text) ? Object.values(answers).some((found) => found.length > 0) : everyEdition(answers).length >= GOOGLE_BELOW
            await answerOf('google', enough ? nothing : sources.google)
          }
        })
      : null
    await Promise.all(last ? [...direct, last] : direct)
    if (signal?.aborted) throw abortError()
    return outcome()
  }

  /** What a batch lookup (`primeIsbns`) found per ISBN: its Apple edition, or null when Apple surely has none. */
  const primed = new Map<string, BookSnapshot | null>()

  async function lookupAppleIsbn(isbn13: string, { signal }: { signal?: AbortSignal } = {}) {
    if (primed.has(isbn13)) return primed.get(isbn13) ?? null
    return (await apple.lookupIsbn(isbn13, signal))[0]?.book ?? null
  }

  async function primeIsbns(rows: readonly IsbnRow[], belongs: (row: IsbnRow, book: BookSnapshot) => boolean, { signal }: { signal?: AbortSignal } = {}) {
    const unique = [...new Map(rows.filter((row) => !primed.has(row.isbn13)).map((row) => [row.isbn13, row])).values()]
    let failed = false
    for (let from = 0; from < unique.length; from += APPLE_ISBN_BATCH) {
      if (signal?.aborted) throw abortError()
      const batch = unique.slice(from, from + APPLE_ISBN_BATCH)
      const asked = new Set(batch.map((row) => row.isbn13))
      let found: Found[]
      try {
        found = await apple.lookupIsbns([...asked], signal)
      } catch {
        if (signal?.aborted) throw abortError()
        // Not answered (refused, unreachable): these ISBNs are asked one by one, as before.
        failed = true
        continue
      }
      const owned = new Map<string, BookSnapshot>()
      const unsure = new Set<string>()
      let orphan = false
      for (const { book } of found) {
        // The artwork of most editions is named after their ISBN: assign it to that ISBN's row only when it is
        // still that row's work (a metadata conflict such as a wrong ISBN is not trusted as sure).
        const named = book.isbn13 && asked.has(book.isbn13) ? book.isbn13 : null
        const namedRow = named ? batch.find((row) => row.isbn13 === named) : null
        const owners = named
          ? namedRow && belongs(namedRow, book)
            ? [named]
            : []
          : batch.filter((row) => belongs(row, book)).map((row) => row.isbn13)
        if (owners.length === 1) {
          const owner = owners[0]
          if (owner && !owned.has(owner)) owned.set(owner, { ...book, isbn13: owner })
        } else if (owners.length) {
          // Two rows of one work: either may be its edition, so both are asked on their own.
          for (const isbn13 of owners) unsure.add(isbn13)
        } else {
          orphan = true
        }
      }
      for (const isbn13 of asked) {
        const ownedBook = owned.get(isbn13)
        if (ownedBook && !unsure.has(isbn13)) primed.set(isbn13, ownedBook)
        // A result nobody could be told to own may be any unanswered ISBN's: those are asked on their own.
        else if (!unsure.has(isbn13) && !orphan) primed.set(isbn13, null)
      }
    }
    return { failed }
  }

  return {
    search,
    async searchCovers(query, { signal, storefront = 0 } = {}) {
      try {
        return { results: (await apple.searchFirst(query.trim(), signal, storefront)).map(({ book }) => ({ book })), pending: false, failed: false }
      } catch {
        if (signal?.aborted) throw abortError()
        return { results: [], pending: false, failed: true }
      }
    },
    lookupApple: (appleId, { signal } = {}) => apple.lookupId(appleId, signal),
    lookupAppleIsbn,
    primeIsbns,
    primedApple: (isbn13) => primed.get(isbn13),
    async lookupIsbn(isbn13, { signal, strict = false } = {}) {
      const [fromApple, fromOpenLibrary] = await Promise.allSettled([
        strict && !primed.has(isbn13)
          ? apple.lookupIsbn(isbn13, signal).then((found) => {
              // Strict: a storefront that did not answer may sell it; nothing found is not "Apple has none".
              if (!found.length && found.partial) throw new Error('A storefront did not answer')
              return found[0]?.book ?? null
            })
          : lookupAppleIsbn(isbn13, { signal }),
        openLibrary.lookupIsbn(isbn13, signal),
      ])
      if (signal?.aborted) throw abortError()
      if (fromApple.status === 'fulfilled' && fromApple.value) return fromApple.value
      if (fromOpenLibrary.status === 'fulfilled' && fromOpenLibrary.value[0]) return fromOpenLibrary.value[0].book
      // A German edition neither knows (a book page opened cold, after a reload; the import's ISBN step): the National Library.
      let dnbUnanswered = false
      if (options.dnb) {
        try {
          const german = await options.dnb.lookupIsbn(isbn13, { signal })
          if (german) return german
        } catch {
          if (signal?.aborted) throw abortError()
          // Its refusal is no "not found": whether it has the ISBN cannot be told.
          dnbUnanswered = true
        }
      }
      // Google Books, the last of the last resorts: an ISBN none of the others has. It never rejects but on abort, and an
      // answer it could not give is no reason to call the row unsure (it is optional).
      if (options.google && !(fromApple.status === 'rejected' && fromOpenLibrary.status === 'rejected')) {
        const googled = await options.google.lookupIsbn(isbn13, { signal })
        if (signal?.aborted) throw abortError()
        if (googled) return googled
      }
      if (fromApple.status === 'rejected' && fromOpenLibrary.status === 'rejected') throw fromApple.reason
      // Strict: one of them (or the National Library) did not answer, so "neither has it" cannot be told.
      if (strict && (dnbUnanswered || fromApple.status === 'rejected' || fromOpenLibrary.status === 'rejected')) {
        if (fromApple.status === 'rejected') throw fromApple.reason
        if (fromOpenLibrary.status === 'rejected') throw (fromOpenLibrary as PromiseRejectedResult).reason
        throw new Error('The National Library did not answer')
      }
      return null
    },
    lookupOpenLibrary: (editionKey, { signal } = {}) => openLibrary.lookupEdition(editionKey, signal),
    workEditions: (work, { signal } = {}) => openLibrary.workEditions(work, signal),
  }
}

/**
 * Search without a connection (issue #15): the member's own Library, the
 * entries this device last saw, by title and author (every word of the query
 * beginning a word of the title or an author, as `matchQuality` reads it), or
 * by ISBN. Best match first, the Library's order among equals. Pure: the
 * search store hands in the entries.
 */
export function searchLibrary(entries: readonly LibraryEntry[], query: string): SearchResult[] {
  const isbn = parseIsbn(query)
  const found: { entry: LibraryEntry; score: number; index: number }[] = []
  entries.forEach((entry, index) => {
    const score = isbn
      ? entry.book.isbn13 === isbn ? MATCH.title : 0
      : matchQuality(query, entry.book)
    // `someWords` or less: only some of the query's words matched, not a match here.
    if (score > MATCH.someWords) found.push({ entry, score, index })
  })
  found.sort((a, b) => b.score - a.score || a.index - b.index)
  return found.map(({ entry }) => ({ book: entry.book, entry, otherEdition: false }))
}

/**
 * The member's own Library entries a query is about, for the group at the
 * front of the results ("In your Library", #131): her books come first,
 * whatever the sources answer. An entry is in it when
 *
 * 1. it matches the query as search reads it (`matchQuality` above
 *    `someWords`: the title, the title and author, the author — or its ISBN);
 * 2. a result is another edition of it (the same title and first author,
 *    `otherEdition`): a source found the book by words her edition does not
 *    have (another language's title, a subtitle), so it is hers that is meant;
 * 3. with `byAuthor` (looking for an ebook file's Book: the query is the
 *    file's title and first author), its first author's surname is a word of
 *    the query: a translated title still finds her edition by its author.
 *
 * Best match first, then (2), then (3), each in the Library's order. Pure.
 */
export function libraryGroup(
  entries: readonly LibraryEntry[],
  query: string,
  results: readonly SearchResult[] = [],
  { byAuthor = false }: { byAuthor?: boolean } = {},
): LibraryEntry[] {
  const text = query.trim()
  if (text.length < MIN_QUERY_LENGTH) return []
  const isbn = parseIsbn(text)
  const otherWorks = new Set(results.filter((result) => result.otherEdition).map((result) => workKey(result.book)))
  const queryWords = new Set(normalise(text).split(' '))
  const found: { entry: LibraryEntry; rank: number; index: number }[] = []
  entries.forEach((entry, index) => {
    const quality = isbn ? (isbn13Of(entry.book) === isbn ? MATCH.title : 0) : matchQuality(text, entry.book)
    let rank = quality > MATCH.someWords ? quality : 0
    if (!rank && otherWorks.has(workKey(entry.book))) rank = 2
    if (!rank && byAuthor && !isbn) {
      const surname = normalise(entry.book.authors[0] ?? '').split(' ').at(-1) ?? ''
      if (surname.length > 1 && queryWords.has(surname)) rank = 1
    }
    if (rank) found.push({ entry, rank, index })
  })
  found.sort((a, b) => b.rank - a.rank || a.index - b.index)
  return found.map(({ entry }) => entry)
}

/**
 * How many of her own Books "In your Library" renders at first, the best matches
 * nearest the query, before its "Show all n" row (perf, Search: an unbounded
 * group of 1,000 entries was 40,000 DOM nodes and a 949 ms frame). The logical
 * group (`libraryGroup`) stays whole for matching, other editions and linking.
 */
export const OWN_GROUP_INITIAL = 20

/** The part of her own group to render now: the first `OWN_GROUP_INITIAL` matches, or all of them once asked. */
export function ownGroupShown<T>(group: readonly T[], all: boolean): readonly T[] {
  return all ? group : group.slice(0, OWN_GROUP_INITIAL)
}
