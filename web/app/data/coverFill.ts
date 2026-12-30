import type { Book, BookSnapshot } from './books.ts'
import { coverKindOf, GOODREADS_COVERS, kindRank, type CoverKind } from './coverRank.ts'
import { verifyCover, type ProbeImage, type ResolvedCover } from './covers.ts'
import { abortError, type FetchLike } from './fetching.ts'
import { isSameWork, languageCode, rankEditions, titleLanguage, titleQuery } from './import/editions.ts'
import type { ImportBook } from './import/rows.ts'
import type { Search } from './search.ts'
import type { Edition } from './bookImport.ts'

/**
 * Covers for the import's rows that have none (docs/plans/cover-sources.md): a row a
 * source identified (or whose ISBN the file names) but whose edition has no cover
 * is looked at again, in the background, while the import goes on. Nothing waits
 * for it: the preview and the write take what is found by then, and a row that
 * finds nothing stays as it is, a quiet "no cover".
 *
 * Per row, cheapest first, the first image that will do (`verifyCover`: big
 * enough, not one flat colour) wins:
 *
 * 1. **a sibling edition** the title search already found for the row (`alternatives`),
 *    of the same work and not in another language: no request at all;
 * 2. **Open Library by ISBN**, ISBN-13 and -10 of up to 25 rows in one `api/books`
 *    call, the cover by its id (`covers.openlibrary.org/b/id/…`: not counted per address
 *    the way the by-ISBN address is: 100 requests per address per 5 minutes);
 * 3. **a title and author search** at Apple Books (`Search.searchCovers`: its first
 *    storefront, one request; the other sources answered the lookup already), taking the
 *    best-fitting edition of the same work with a cover. Apple counts requests per address (about 20 a minute, 429 with a
 *    `Retry-After` of 5 to 11 seconds, measured), so this lane is one search at a time,
 *    one every `searchGapMs`, never into a host that is refused (`hostBlockedFor`),
 *    held back (`holdSearch`) until the lookup is over, while the import's own first pass needs Apple more, and
 *    stopped for good after a run of failures or when its `budgetMs` is spent;
 * 4. **Goodreads**, a last resort (flagged: `GOODREADS_COVERS`, docs/covers.md), only for a row of a Goodreads file
 *    (`goodreadsId`, the file's own book id) that has no cover (not even a sibling's or the work's) after the first three
 *    steps. It has **its own lane, own pace and own budget**, not behind Apple's: the row goes there as soon as the steps
 *    above found nothing, while the Apple lane (held until the lookups end, one search every `searchGapMs`, its second
 *    storefront pass) goes on in parallel. One ask at a time, one every `goodreadsGapMs` (the function's bucket is
 *    `goodreads-cover`, 40 a minute); `goodreadsBudgetMs` is the time the lane has been working (idle time with nothing to
 *    ask does not count; Apple's budget is not shared); stopped for good after `GOODREADS_FAILURES` in a row, and at
 *    once, with `onBlocked` told, when Goodreads says it is blocking us (`'blocked'`). Its cover is ranked below every other
 *    kind: it is reported as the row's cover when found (a fallback), and the Apple lane's ebook still replaces it; a row
 *    Apple found a cover for first is never asked at Goodreads at all.
 *
 * A cover is only linked: the address and its thumbhash are kept, never the image
 * (docs/THIRD-PARTY.md). Framework-free; `fetch`, the search and the image probe come
 * in from outside, so the tests answer from recordings and no test calls a live API.
 */

/** How long the Apple search lane may run once it is released; what it has not reached stays without a cover. */
export const COVER_FILL_BUDGET_MS = 600_000
/**
 * How long the Goodreads lane may work (its own, not Apple's): 600 s was shared with Apple's two storefront passes and only
 * 34 of 160 eligible rows were asked (PR #372); alone, at one ask every 1.6 s, 126 of 126 took 229 s. Counted as the time
 * the lane is working, so a long lookup that feeds it slowly does not use it up.
 */
export const COVER_FILL_GOODREADS_BUDGET_MS = 900_000
/** Rows checked at once against siblings and Open Library's answer. */
export const COVER_FILL_PARALLEL = 4
/** The least time between two searches: Apple's documented 20 calls a minute, one request a search. */
export const COVER_FILL_SEARCH_GAP_MS = 3000
/** ISBNs per Open Library call, and how long a half-full call waits for more. */
export const OPENLIBRARY_BATCH = 25
export const OPENLIBRARY_BATCH_WAIT_MS = 1500
/** Failed Open Library calls (or searches) in a row after which that lane is given up. */
export const LANE_FAILURES = 3
export const SEARCH_FAILURES = 5
/** One call may take this long. */
export const COVER_CALL_TIMEOUT_MS = 20_000
/**
 * The least time between two Goodreads asks: its function allows 40 a minute (its own bucket) and takes one request a
 * second, so one every 1.6 s (37 a minute) never runs into the limit.
 */
export const COVER_FILL_GOODREADS_GAP_MS = 1600
/** Failed Goodreads asks in a row after which that stage is given up. */
export const GOODREADS_FAILURES = 3
/**
 * `'later'`: the function's searches all answered an empty list (Goodreads does not know the book, or throttles softly;
 * data/goodreadsCover.ts). It is no failure and no "none": the row is asked once more (`GOODREADS_LATER_TRIES`) after the
 * others, no sooner than `GOODREADS_RETRY_AFTER_MS`; and a run of `GOODREADS_LATER_RUN` such answers in a row
 * (it is throttling, not a few unknown books) holds the whole stage for `GOODREADS_LATER_PAUSE_MS`.
 */
export const GOODREADS_LATER_TRIES = 1
export const GOODREADS_RETRY_AFTER_MS = 10_000
export const GOODREADS_LATER_RUN = 3
export const GOODREADS_LATER_PAUSE_MS = 15_000

/** A row that wants a cover: what the file says, the edition it has now and the same work's other editions. */
export type CoverWanted = {
  key: string
  row: Pick<ImportBook, 'title' | 'authors' | 'isbn13' | 'isbn10' | 'language' | 'pageCount' | 'year' | 'binding'>
  book: Pick<BookSnapshot, 'isbn13' | 'isbn10'>
  alternatives?: readonly (Book | BookSnapshot)[]
  /** The Goodreads book id of a row from a Goodreads file (its `Book Id`): the only rows the last-resort stage asks about. */
  goodreadsId?: string
}

export type CoverSource = 'sibling' | 'openlibrary' | 'work' | 'search' | 'goodreads'
/** `kind`: edition-exact, the work's ebook or another edition of the work (data/coverRank.ts: the one ranking). */
export type CoverFound = ResolvedCover & { coverUrl: string; source: CoverSource; kind: CoverKind }

export type CoverFillProgress = {
  /** Rows queued, rows answered (found or not), rows with a cover now. */
  total: number
  done: number
  found: number
}

export type CoverFillCalls = { openlibrary: number; work: number; search: number; goodreads: number; probe: number }

export type CoverFill = {
  /** Queues a row; one already queued (same key) is kept as it is. */
  add: (wanted: CoverWanted) => void
  /** Takes a row back (it got a cover another way, or the member chose its edition). */
  drop: (key: string) => void
  /** Holds the search lane (`true`) or lets it run (`false`). Held from the start. */
  holdSearch: (hold: boolean) => void
  /** Resolves when every queued row is answered, or after `graceMs`, whichever is first. Never rejects. */
  settled: (graceMs: number) => Promise<void>
  /** Ends it: what is not answered stays without a cover. */
  stop: () => void
  progress: () => CoverFillProgress
  calls: () => CoverFillCalls
}

export type CoverFillOptions = {
  fetch: FetchLike
  search: Pick<Search, 'searchCovers'>
  probe: ProbeImage
  /** A cover was found for the row. */
  onFound: (key: string, found: CoverFound) => void
  onProgress?: (progress: CoverFillProgress) => void
  /** How long a host stays refused, in ms (`pacedFetch(…).blockedFor`); the search lane waits it out. */
  hostBlockedFor?: (host: string) => number
  /**
   * Asks for the Goodreads cover of a row (`data/goodreadsCover.ts`): its address, or null when Goodreads has none,
   * or `'blocked'` when Goodreads is turning the function away: the stage gives its lane up at once (not after
   * `GOODREADS_FAILURES`) and `onBlocked` is called, once; or `'later'` (every search answered an empty list: see
   * `GOODREADS_LATER_TRIES`): asked again after the others, never counted a failure.
   * Rejects when it could not ask (offline, refused, over its limit): that counts toward the stage's breaker.
   */
  goodreads?: (query: { title: string; authors: string[]; isbn13: string | null; goodreadsBookId: string | null }) => Promise<string | null | 'blocked' | 'later'>
  /** Goodreads said it is blocking us (once per fill, however many rows were in flight). The rows go on without it. */
  onBlocked?: () => void
  /** Whether the Goodreads stage runs at all: `GOODREADS_COVERS` (data/coverRank.ts), the one off switch. */
  goodreadsCovers?: boolean
  goodreadsGapMs?: number
  /** The Goodreads lane's own budget (`COVER_FILL_GOODREADS_BUDGET_MS`); `budgetMs` is the Apple lane's. */
  goodreadsBudgetMs?: number
  budgetMs?: number
  searchGapMs?: number
  parallel?: number
  batch?: number
  batchWaitMs?: number
  now?: () => number
  wait?: (ms: number, signal?: AbortSignal) => Promise<void>
}

/** `fallback`: the cover another edition of the work gave, reported at once; a better kind (the ebook) replaces it when it turns up. */
type Item = {
  wanted: CoverWanted
  attempts: number
  done: boolean
  ol: Promise<string | null>
  second: boolean
  fallback: CoverFound | null
  /** The Apple lane is through with the row (answered or given up), and the Goodreads lane (never asked for: true from the start). */
  searchOver: boolean
  goodreadsOver: boolean
  /** Goodreads said `'later'` this many times, and not before when it may be asked again. */
  later?: number
  notBefore?: number
}

const APPLE_HOST = 'itunes.apple.com'
const OPENLIBRARY_API = 'https://openlibrary.org/api/books'
const OPENLIBRARY_SEARCH = 'https://openlibrary.org/search.json'
const OPENLIBRARY_COVERS = /^https:\/\/covers\.openlibrary\.org\/b\/id\/\d+-[SML]\.jpg$/

const defaultWait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (ms <= 0) return resolve()
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => {
      clearTimeout(timer)
      reject(abortError())
    }, { once: true })
  })

/** Whether an edition is not in another language than the row's (both known: told from the file, else the titles). */
export function languageFits(row: Pick<ImportBook, 'title' | 'language'>, found: Pick<BookSnapshot, 'title' | 'language'>): boolean {
  const wanted = languageCode(row.language) ?? titleLanguage(row.title)
  const theirs = languageCode(found.language) ?? titleLanguage(found.title)
  return !wanted || !theirs || wanted === theirs
}

/** The editions of the same work that have a cover, best first, in the row's language. */
export function siblingCovers(wanted: CoverWanted): string[] {
  return (wanted.alternatives ?? [])
    .filter((book) => book.coverUrl && languageFits(wanted.row, book))
    .map((book) => book.coverUrl as string)
}

/**
 * The edition with the found cover on it: on its Book when a source found the edition itself, as the
 * cover its Book borrows (`coverFrom`) when only the file knows it (the ISBN is hers, the image another
 * edition's). Null when it has a cover already (the member's own pick, or another way found one first), unless
 * the cover is one the fill gave it and this one is of a better kind (the ebook for another print edition's).
 */
export function mergeCover(edition: Edition, found: ResolvedCover & { kind?: CoverKind }): Edition | null {
  if (edition.book.coverUrl || edition.coverFrom?.coverUrl) {
    // Only what the fill found itself is replaced, and only by a better kind (the ranking, data/coverRank.ts).
    const better = edition.filled && edition.coverKind && found.kind && kindRank(found.kind) < kindRank(edition.coverKind)
    if (!better) return null
  }
  const cover = { coverUrl: found.coverUrl, coverThumbhash: found.coverThumbhash, coverColors: found.coverColors }
  const kind = found.kind ? { coverKind: found.kind } : {}
  // A Manual book (no edition found, no ISBN) wears it itself: nothing else is hers to lend it.
  return edition.via || edition.book.source === 'manual'
    ? { ...edition, filled: true, ...kind, book: { ...edition.book, ...cover } as Edition['book'] }
    : { ...edition, filled: true, ...kind, coverFrom: { ...(edition.coverFrom ?? edition.book), ...cover } as Edition['book'] }
}

/** The ISBNs a row asks Open Library's `api/books` by: the file's and the edition's, ISBN-13 and -10, each once. */
export const coverIsbns = (wanted: Pick<CoverWanted, 'row' | 'book'>): string[] =>
  [...new Set([wanted.row.isbn13, wanted.book.isbn13, wanted.row.isbn10, wanted.book.isbn10].filter((isbn): isbn is string => Boolean(isbn)))]

/** The address of Open Library's `api/books` for these ISBNs (up to `OPENLIBRARY_BATCH` rows' in one call). */
export const openLibraryBooksUrl = (isbns: readonly string[]): string =>
  `${OPENLIBRARY_API}?${new URLSearchParams({ bibkeys: isbns.map((isbn) => `ISBN:${isbn}`).join(','), jscmd: 'data', format: 'json' })}`

export type OpenLibraryBooksAnswer = Record<string, { cover?: { large?: string; medium?: string } } | undefined>

/** The cover (by its id) `api/books` has for the first of `isbns` that has one, else null. Pure. */
export function coverFromBooksAnswer(answer: OpenLibraryBooksAnswer | null | undefined, isbns: readonly string[]): string | null {
  for (const isbn of isbns) {
    const cover = answer?.[`ISBN:${isbn}`]?.cover
    const candidate = cover?.large ?? cover?.medium
    if (candidate && OPENLIBRARY_COVERS.test(candidate)) return candidate
  }
  return null
}

/** The address of Open Library's structured search for the row's work (title and first author). */
export const openLibraryWorkUrl = (row: Pick<CoverWanted['row'], 'title' | 'authors'>): string =>
  `${OPENLIBRARY_SEARCH}?${new URLSearchParams({ title: row.title, author: row.authors[0] ?? '', fields: 'key,title,author_name,cover_i,language', limit: '12' })}`

export type OpenLibraryWorkAnswer = { docs?: { title?: string; author_name?: string[]; cover_i?: number; language?: string[] }[] }

/**
 * The cover (by its id) of another edition of the row's work: the first search document that is the same work, in the
 * row's language where it says, and has a cover. Pure.
 */
export function coverFromWorkAnswer(row: Pick<CoverWanted['row'], 'title' | 'authors' | 'language'>, body: OpenLibraryWorkAnswer | null | undefined): string | null {
  const wanted = languageCode(row.language) ?? titleLanguage(row.title)
  const doc = (body?.docs ?? []).find(
    (found) =>
      found.cover_i &&
      found.cover_i > 0 &&
      isSameWork(row, { title: found.title ?? '', authors: found.author_name ?? [] }) &&
      // The work's languages: a German row is not given a cover whose editions are all English.
      (!wanted || !found.language?.length || found.language.some((code) => languageCode(code) === wanted)),
  )
  return doc ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-L.jpg` : null
}

const withIn = <T>(promise: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no answer in time')), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })

export function createCoverFill(options: CoverFillOptions): CoverFill {
  const {
    fetch,
    search,
    onFound,
    onProgress,
    hostBlockedFor,
    budgetMs = COVER_FILL_BUDGET_MS,
    searchGapMs = COVER_FILL_SEARCH_GAP_MS,
    goodreads: goodreadsFn,
    onBlocked,
    goodreadsCovers = GOODREADS_COVERS,
    goodreadsGapMs = COVER_FILL_GOODREADS_GAP_MS,
    goodreadsBudgetMs = COVER_FILL_GOODREADS_BUDGET_MS,
    parallel = COVER_FILL_PARALLEL,
    batch = OPENLIBRARY_BATCH,
    batchWaitMs = OPENLIBRARY_BATCH_WAIT_MS,
    now = Date.now,
    wait = defaultWait,
  } = options
  const calls: CoverFillCalls = { openlibrary: 0, work: 0, search: 0, goodreads: 0, probe: 0 }
  const probe: ProbeImage = (url) => {
    calls.probe++
    return options.probe(url)
  }
  const controller = new AbortController()
  const items = new Map<string, Item>()
  const waiters = new Set<() => void>()
  let answered = 0
  let found = 0
  let stopped = false

  const progress = (): CoverFillProgress => ({ total: items.size, done: answered, found })
  const report = () => {
    onProgress?.(progress())
    if (answered >= items.size || stopped) for (const waiter of [...waiters]) waiter()
  }

  function finish(item: Item, best: CoverFound | null) {
    if (item.done) return
    item.done = true
    answered++
    if (best && !stopped) {
      // A cover reported before (the fallback) is already counted: the better one replaces it.
      if (!item.fallback) found++
      onFound(item.wanted.key, best)
    }
    report()
  }

  /** Another edition's cover: reported now (the preview and the write take what is found by then), and replaced if the work's ebook is found. */
  function offer(item: Item, cover: CoverFound | null) {
    if (!cover || stopped || item.done) return
    item.fallback = cover
    found++
    onFound(item.wanted.key, cover)
    report()
  }

  const verified = async (url: string): Promise<ResolvedCover | null> => {
    try {
      const cover = await verifyCover(url, { probe })
      return cover?.coverUrl ? cover : null
    } catch {
      return null
    }
  }
  const asFound = (cover: ResolvedCover | null, source: CoverSource): CoverFound | null =>
    cover?.coverUrl ? { ...cover, coverUrl: cover.coverUrl, source, kind: coverKindOf(source, cover.coverUrl) } : null

  // ---------------------------------------------------- Open Library, batched

  const batchWaiting: { item: Item; resolve: (url: string | null) => void }[] = []
  let batchTimer: ReturnType<typeof setTimeout> | null = null
  let openLibraryFailures = 0
  let openLibraryPausedUntil = 0

  const isbnsOf = coverIsbns

  function requestOpenLibrary(item: Item): Promise<string | null> {
    if (openLibraryFailures >= LANE_FAILURES || !isbnsOf(item.wanted).length) return Promise.resolve(null)
    return new Promise((resolve) => {
      batchWaiting.push({ item, resolve })
      if (batchWaiting.length >= batch) flushBatch()
      else batchTimer ??= setTimeout(() => void flushBatch(), batchWaitMs)
    })
  }

  /** One call at a time: the next waits for the last, so a run of failures is seen before more is asked. */
  let openLibraryChain: Promise<void> = Promise.resolve()

  function flushBatch() {
    if (batchTimer) clearTimeout(batchTimer)
    batchTimer = null
    const taken = batchWaiting.splice(0, batch)
    if (!taken.length) return
    if (batchWaiting.length) batchTimer = setTimeout(() => void flushBatch(), 0)
    openLibraryChain = openLibraryChain.then(() => askOpenLibrary(taken))
  }

  async function askOpenLibrary(taken: { item: Item; resolve: (url: string | null) => void }[]) {
    const none = () => taken.forEach(({ resolve }) => resolve(null))
    if (stopped || openLibraryFailures >= LANE_FAILURES || now() < openLibraryPausedUntil) return none()
    const keys = [...new Set(taken.flatMap(({ item }) => isbnsOf(item.wanted)))]
    calls.openlibrary++
    let answer: OpenLibraryBooksAnswer
    try {
      const response = await withIn(fetch(openLibraryBooksUrl(keys), { signal: controller.signal }), COVER_CALL_TIMEOUT_MS)
      if (!response.ok) {
        const seconds = Number(response.headers?.get('retry-after'))
        if (Number.isFinite(seconds) && seconds > 0) openLibraryPausedUntil = now() + Math.min(seconds, 60) * 1000
        throw new Error(`openlibrary.org answered ${response.status}`)
      }
      answer = (await response.json()) as typeof answer
      openLibraryFailures = 0
    } catch {
      openLibraryFailures++
      return none()
    }
    for (const { item, resolve } of taken) {
      resolve(coverFromBooksAnswer(answer, isbnsOf(item.wanted)))
    }
  }

  // ----------------------------------------------- Open Library, the work's covers

  let workFailures = 0
  let workPausedUntil = 0

  /**
   * The cover of another edition of the row's work: Open Library's search by title and author (the
   * structured one, which does not trip over initials in an author's name), the first document that is
   * the same work, in the row's language where it says, and has a cover. Its address is by cover id.
   */
  async function openLibraryWork(item: Item): Promise<string | null> {
    const { row } = item.wanted
    if (stopped || workFailures >= LANE_FAILURES || now() < workPausedUntil || !row.title) return null
    calls.work++
    try {
      const response = await withIn(fetch(openLibraryWorkUrl(row), { signal: controller.signal }), COVER_CALL_TIMEOUT_MS)
      if (!response.ok) {
        const seconds = Number(response.headers?.get('retry-after'))
        if (Number.isFinite(seconds) && seconds > 0) workPausedUntil = now() + Math.min(seconds, 60) * 1000
        throw new Error(`openlibrary.org answered ${response.status}`)
      }
      const body = (await response.json()) as OpenLibraryWorkAnswer
      workFailures = 0
      return coverFromWorkAnswer(row, body)
    } catch {
      workFailures++
      return null
    }
  }

  // ------------------------------------------------- the lane over the items

  const lane: Item[] = []
  let active = 0

  async function check(item: Item) {
    // The ranking (data/coverRank.ts): the very edition, then the work's ebook, then another edition.
    // 1. Open Library by the row's ISBN, asked for with the rows that came with it: the edition itself.
    const url = await item.ol
    if (url) {
      const cover = asFound(await verified(url), 'openlibrary')
      if (cover) return finish(item, cover)
    }
    // 2. A sibling edition the title search already found: no request. Apple's are ebooks (taken); the others wait.
    for (const sibling of siblingCovers(item.wanted).slice(0, 3)) {
      const cover = asFound(await verified(sibling), 'sibling')
      if (!cover) continue
      if (cover.kind === 'ebook') return finish(item, cover)
      if (!item.fallback) offer(item, cover)
    }
    // 3. The work's other editions at Open Library (a search by title and author, the cover of the best fit):
    //    kept as the fallback, the ebook is still asked for.
    if (!item.fallback) {
      const work = await openLibraryWork(item)
      if (work) offer(item, asFound(await verified(work), 'work'))
    }
    if (stopped) return finish(item, null)
    // 4. Goodreads, in its own lane (its own pace and budget): only a Goodreads file's row with no cover at all by now,
    //    not waiting for Apple. A row Apple finds a cover for first is taken out of its queue unasked.
    if (item.wanted.goodreadsId && !item.fallback && goodreadsOpen()) {
      item.goodreadsOver = false
      goodreadsQueue.push(item)
      void runGoodreads()
    }
    // 5. The work's ebook: the paced search at Apple Books, the row's storefront first; it replaces the fallback.
    searchQueue.push(item)
    void runSearch()
  }

  function pump() {
    while (!stopped && active < parallel && lane.length) {
      const item = lane.shift()
      if (!item) break
      active++
      void check(item)
        .catch(() => finish(item, null))
        .finally(() => {
          active--
          pump()
        })
    }
  }

  // ------------------------------------------------------ the search lane

  const searchQueue: Item[] = []
  let held = true
  let running = false
  let nextAt = 0
  let pausedUntil = 0
  let failures = 0
  let deadline: number | null = null

  const searchOver = () => failures >= SEARCH_FAILURES || (deadline !== null && now() >= deadline)

  async function runSearch() {
    if (running || held || stopped) return
    running = true
    try {
      while (!held && !stopped) {
        const item = searchQueue.shift()
        if (!item) break
        if (item.done) continue
        deadline ??= now() + budgetMs
        if (searchOver()) {
          searchEnded(item)
          continue
        }
        // Paced: one search every `searchGapMs`, never into a host that is refused, never during a pause.
        const blocked = hostBlockedFor?.(APPLE_HOST) ?? 0
        const at = Math.max(now() + blocked, nextAt, pausedUntil)
        nextAt = at + searchGapMs
        await wait(at - now(), controller.signal)
        if (item.done) continue
        if (held) {
          searchQueue.unshift(item)
          break
        }
        if (searchOver()) {
          searchEnded(item)
          continue
        }
        await searchFor(item)
      }
    } catch {
      /* stopped */
    } finally {
      running = false
    }
    if (searchQueue.length && !held && !stopped) void runSearch()
    // A lane that ended with rows it will not reach answers them now.
    if (searchOver() || stopped) for (const item of searchQueue.splice(0)) searchEnded(item)
  }

  async function searchFor(item: Item) {
    const { row } = item.wanted
    calls.search++
    let outcome: Awaited<ReturnType<Search['searchCovers']>> | null = null
    try {
      outcome = await withIn(search.searchCovers(titleQuery(row), { signal: controller.signal, storefront: item.second ? 1 : 0 }), COVER_CALL_TIMEOUT_MS)
    } catch {
      if (stopped) return finish(item, null)
    }
    if (!outcome || outcome.failed) {
      // Refused: Apple is left alone for the time it asked for; that is waiting, not a failure of the lane, and the row stays first.
      const blocked = hostBlockedFor?.(APPLE_HOST) ?? 0
      if (blocked > 0) {
        pausedUntil = now() + blocked
        searchQueue.unshift(item)
        return
      }
      // Unreachable or broken: a pause that grows, and the row asked once more at the end.
      failures++
      pausedUntil = now() + Math.min(60_000, 5000 * 2 ** failures)
      if (item.attempts++ < 1 && !searchOver()) searchQueue.push(item)
      else searchEnded(item)
      return
    }
    failures = 0
    const ranked = rankEditions(row, outcome.results)
      .map((result) => result.book)
      .filter((book) => book.coverUrl && languageFits(row, book))
    for (const book of ranked.slice(0, 3)) {
      const cover = asFound(await verified(book.coverUrl as string), 'search')
      if (cover) return finish(item, cover)
    }
    // Not in the first storefront: the second one is asked once the first has been through every row.
    if (!item.second) {
      item.second = true
      searchQueue.push(item)
      return
    }
    searchEnded(item)
  }

  // ------------------------------------------------ Goodreads, the last resort

  const goodreadsQueue: Item[] = []
  let goodreadsRunning = false
  let goodreadsFailures = 0
  let goodreadsBlocked = false
  let goodreadsNextAt = 0
  /** `'later'` answers in a row. */
  let goodreadsLaterRun = 0

  /** Time the lane has worked (asking or pacing), asks over; idle time with nothing queued is not counted. */
  let goodreadsSpent = 0
  let goodreadsSince: number | null = null
  const goodreadsUsed = () => goodreadsSpent + (goodreadsSince === null ? 0 : now() - goodreadsSince)

  /** The Goodreads lane is open: switched on, wired, not given up, its own budget not spent. */
  const goodreadsOpen = () =>
    goodreadsCovers && Boolean(goodreadsFn) && !stopped && !goodreadsBlocked && goodreadsFailures < GOODREADS_FAILURES && goodreadsUsed() < goodreadsBudgetMs

  /** The Apple lane is through with the row: it is answered once the Goodreads lane is too (and not before: its ask may still find a cover). */
  function searchEnded(item: Item) {
    item.searchOver = true
    settle(item)
  }

  /** The Goodreads lane is through with the row, with a cover or without. */
  function goodreadsEnded(item: Item, cover: CoverFound | null) {
    item.goodreadsOver = true
    // Below every other kind: shown now as the row's cover, replaced if Apple's ebook is found after it.
    offer(item, cover)
    settle(item)
  }

  /** A row is answered when both lanes are through with it. */
  function settle(item: Item) {
    if (!item.done && item.searchOver && item.goodreadsOver) finish(item, null)
  }

  async function runGoodreads() {
    if (goodreadsRunning) return
    goodreadsRunning = true
    goodreadsSince = now()
    try {
      for (let item = goodreadsQueue.shift(); item; item = goodreadsQueue.shift()) {
        if (item.done) continue
        if (!goodreadsOpen()) {
          goodreadsEnded(item, null)
          continue
        }
        // Paced: serial, one ask every `goodreadsGapMs`.
        const at = Math.max(now(), goodreadsNextAt, item.notBefore ?? 0)
        goodreadsNextAt = at + goodreadsGapMs
        await wait(at - now(), controller.signal)
        if (item.done) continue
        if (!goodreadsOpen()) {
          goodreadsEnded(item, null)
          continue
        }
        await askGoodreads(item)
      }
    } catch {
      /* stopped */
    } finally {
      goodreadsRunning = false
      goodreadsSpent = goodreadsUsed()
      goodreadsSince = null
    }
    // A lane that ended with rows it will not reach answers them now.
    if (!goodreadsOpen()) for (const item of goodreadsQueue.splice(0)) goodreadsEnded(item, null)
    else if (goodreadsQueue.length) void runGoodreads()
  }

  async function askGoodreads(item: Item) {
    if (!goodreadsFn) return goodreadsEnded(item, null)
    const { row, goodreadsId } = item.wanted
    calls.goodreads++
    let url: string | null | 'blocked' | 'later'
    try {
      url = await withIn(
        goodreadsFn({ title: row.title, authors: row.authors, isbn13: row.isbn13 ?? item.wanted.book.isbn13 ?? null, goodreadsBookId: goodreadsId ?? null }),
        COVER_CALL_TIMEOUT_MS,
      )
    } catch {
      if (!stopped) goodreadsFailures++
      return goodreadsEnded(item, null)
    }
    goodreadsFailures = 0
    // Apple found the row's cover in the meantime: nothing to do with the answer.
    if (item.done) return
    if (url === 'later') {
      // Not a miss and not a failure: once more, after the others; and a run of them holds the stage a while.
      if (++goodreadsLaterRun >= GOODREADS_LATER_RUN) goodreadsNextAt = Math.max(goodreadsNextAt, now() + GOODREADS_LATER_PAUSE_MS)
      if (stopped || (item.later ?? 0) >= GOODREADS_LATER_TRIES) return goodreadsEnded(item, null)
      item.later = (item.later ?? 0) + 1
      item.notBefore = now() + GOODREADS_RETRY_AFTER_MS
      goodreadsQueue.push(item)
      return
    }
    goodreadsLaterRun = 0
    if (url === 'blocked') {
      // Given up at once, for the rest of this fill; told once (another ask in flight cannot tell it twice).
      if (!goodreadsBlocked && !stopped) {
        goodreadsBlocked = true
        try {
          onBlocked?.()
        } catch {
          /* a reporter that fails must not stop the fill */
        }
      }
      return goodreadsEnded(item, null)
    }
    if (!url || stopped) return goodreadsEnded(item, null)
    const cover = asFound(await verified(url), 'goodreads')
    // Apple found the row's cover while this was on its way: that one stays (it ranks above).
    goodreadsEnded(item, item.done ? null : cover)
  }

  return {
    add(wanted) {
      if (stopped || items.has(wanted.key)) return
      const item: Item = { wanted, attempts: 0, done: false, ol: Promise.resolve(null), second: false, fallback: null, searchOver: false, goodreadsOver: true }
      items.set(wanted.key, item)
      item.ol = requestOpenLibrary(item)
      lane.push(item)
      report()
      pump()
    },
    drop(key) {
      const item = items.get(key)
      if (!item) return
      if (item.done) answered--
      items.delete(key)
      const at = searchQueue.indexOf(item)
      if (at >= 0) searchQueue.splice(at, 1)
      const atGoodreads = goodreadsQueue.indexOf(item)
      if (atGoodreads >= 0) goodreadsQueue.splice(atGoodreads, 1)
      item.done = true
      report()
    },
    holdSearch(hold) {
      held = hold
      if (!hold) void runSearch()
    },
    settled(graceMs) {
      if (answered >= items.size || stopped) return Promise.resolve()
      return new Promise<void>((resolve) => {
        const timer = setTimeout(release, Math.max(0, graceMs))
        function release() {
          clearTimeout(timer)
          waiters.delete(release)
          resolve()
        }
        waiters.add(release)
      })
    },
    stop() {
      if (stopped) return
      stopped = true
      controller.abort()
      if (batchTimer) clearTimeout(batchTimer)
      batchTimer = null
      for (const { resolve } of batchWaiting.splice(0)) resolve(null)
      for (const item of items.values()) finish(item, null)
      report()
    },
    progress,
    calls: () => ({ ...calls }),
  }
}
