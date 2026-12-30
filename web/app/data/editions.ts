import { formatOf, type Book, type BookFormat, type BookSnapshot } from './books.ts'
import { createApple } from './apple.ts'
import type { Dnb } from './dnb.ts'
import type { GoogleBooks } from './googleBooks.ts'
import type { CatalogueSearch } from './catalogueSearch.ts'
import { abortError, type FetchLike } from './fetching.ts'
import { editionKeys, normalise } from './merge.ts'
import { createOpenLibrary, openLibraryLanguage } from './openLibrary.ts'

/**
 * The editions a Library entry can change to (issue #41): the other editions
 * of its work and what a search for its title and first author finds, in one
 * list. Built from the search repositories (the own Catalogue, Apple Books,
 * OpenLibrary) plus OpenLibrary's list of a work's editions:
 *
 * - **the work's editions**: OpenLibrary's editions of the Book's work, by its
 *   work key, then by the work OpenLibrary files its ISBN under, then by the
 *   first title-search find that is an edition of the Book and names a work;
 * - **a search** for "<title> <first author>" in the Catalogue, Apple Books and
 *   OpenLibrary, keeping only what is an edition of the Book (`isEditionOf`:
 *   the same title, or the title within the other's by the same first author),
 *   so another book by the same author, or sharing a word, does not show.
 *   Apple and OpenLibrary ask once more with the title alone when that combined
 *   query finds no edition; the Catalogue does not retry.
 *
 * One row per edition: answers are merged by ISBN-13 (an ISBN-10 converted)
 * and source ids, but different records of one source never merge merely by
 * sharing an ISBN; cross-source answers of one edition still do. A Catalogue
 * Book wins over what a source says about it. Unlike search, editions of the
 * same title are *not* collapsed: they are the point — but ones with the same
 * unchanged `editionSignature` are one row (the richest), and rows stay where
 * they were first shown while sources answer (new ones are added at the end).
 * Where a candidate came from is never shown. The entry's own Book is the first row,
 * marked current. Framework-free; `fetch` and the Catalogue come in from
 * outside, so the tests answer from recordings.
 */

/** One row of the list. `current`: the edition the entry has now. */
export type EditionCandidate = {
  book: Book | BookSnapshot
  current: boolean
  /** The source records behind the row; internal, so later answers keep their identities apart. */
  readonly records?: readonly (Book | BookSnapshot)[]
}

/**
 * What the lookup found so far. `pending`: some source has not answered yet.
 * `failed`: every source failed, so the list says so instead of "nothing else".
 */
export type EditionsOutcome = { candidates: EditionCandidate[]; pending: boolean; failed: boolean }

/** Where a candidate came from; internal, and the order they rank in when nothing else decides. */
export type EditionSourceName = 'catalogue' | 'work' | 'apple' | 'openlibrary' | 'dnb' | 'google'
export const EDITION_SOURCE_ORDER: readonly EditionSourceName[] = ['catalogue', 'work', 'apple', 'openlibrary', 'dnb', 'google']

/** At most this many editions besides the current one. */
export const EDITIONS_LIMIT = 60

// --------------------------------------------------------------- languages

/**
 * OpenLibrary names languages by their MARC (bibliographic) codes, `ger`,
 * `fre`; Apple and the import by ISO 639-1, `de`. The common ones, so both
 * compare and both have a name.
 */
const MARC_TO_ISO: Record<string, string> = {
  ara: 'ar', cat: 'ca', ces: 'cs', chi: 'zh', cze: 'cs', dan: 'da', deu: 'de', dut: 'nl', ell: 'el',
  eng: 'en', fin: 'fi', fra: 'fr', fre: 'fr', ger: 'de', gre: 'el', heb: 'he', hin: 'hi', hun: 'hu',
  ita: 'it', jpn: 'ja', kor: 'ko', lat: 'la', nld: 'nl', nor: 'no', pol: 'pl', por: 'pt', ron: 'ro',
  rum: 'ro', rus: 'ru', spa: 'es', swe: 'sv', tur: 'tr', ukr: 'uk', zho: 'zh',
}

/** A language as one code to compare by: ISO 639-1 where known (`ger` → `de`), else as given, lower case. */
export function languageCode(language: string | null | undefined): string | null {
  const code = language?.trim().toLowerCase()
  if (!code) return null
  const primary = code.split(/[-_]/)[0] ?? code
  return MARC_TO_ISO[primary] ?? primary
}

/** A language's name in the interface's language (`de` → "German"); null when there is none to give. */
export function languageName(language: string | null | undefined, uiLocale = 'en'): string | null {
  const code = languageCode(language)
  if (!code) return null
  try {
    const name = new Intl.DisplayNames([uiLocale], { type: 'language' }).of(code)
    return name && name.toLowerCase() !== code ? name : null
  } catch {
    return null
  }
}

/**
 * What a row of the Change edition list says about an edition, in order:
 * language, year, pages, format (hardcover, paperback, ebook, audiobook: as
 * its source said it, Apple's editions being ebooks, or as the member said it
 * for her own, `format`), publisher, and finally the ISBN-13 (or ISBN-10 when
 * that is all it has): only the facts the edition has. An Apple edition has no
 * language of its own (the iTunes Search API, search and lookup alike, gives
 * ebooks no language field; only an OpenLibrary record of the same edition can
 * fill it in, `representative`), so its row simply starts with the year: no
 * dash, no empty slot (#104). The ISBN is data, not a translated label.
 */
export function editionFacts(
  book: Pick<BookSnapshot, 'language' | 'year' | 'pageCount' | 'publisher' | 'source' | 'format' | 'isbn13' | 'isbn10'>,
  words: { locale: string; pages: (count: number) => string; format: (format: BookFormat) => string },
  format: BookFormat | null = formatOf(book),
): string[] {
  return [
    languageName(book.language, words.locale),
    book.year ? String(book.year) : null,
    book.pageCount ? words.pages(book.pageCount) : null,
    format ? words.format(format) : null,
    book.publisher?.trim() || null,
    book.isbn13 || book.isbn10 || null,
  ].filter((fact): fact is string => Boolean(fact))
}

// ----------------------------------------------------------------- matching

/** What the search for a Book's other editions asks: its title and its first author. */
export function editionsQuery(book: Pick<BookSnapshot, 'title' | 'authors'>): string {
  return [book.title, book.authors[0] ?? ''].join(' ').trim()
}

function words(text: string): string[] {
  const normal = normalise(text)
  return normal ? normal.split(' ') : []
}

/** Every word of `a` begins a word of `b`. */
function within(a: readonly string[], b: readonly string[]): boolean {
  return a.length > 0 && a.every((word) => b.some((other) => other.startsWith(word)))
}

/**
 * Whether a search find is an edition of the stored Book. The same title (as
 * matching reads it: accents, case and punctuation aside) always is: a
 * translation's author line often differs ("Todesmarsch" by Richard Bachman,
 * sold as Stephen King's). Otherwise the title must be in the other's —
 * "Im Haus der Feinde" and "Red Rising - Im Haus der Feinde", either way
 * round — *and* the first author must be among its authors, so another book
 * that merely shares a word of the title ("Giovanni-Battista Piranesi") or the
 * author ("Eine Spur von Mord" by Blake Pierce) is left out.
 */
export function isEditionOf(
  stored: Pick<BookSnapshot, 'title' | 'authors'>,
  found: Pick<BookSnapshot, 'title' | 'authors'>,
): boolean {
  const a = words(stored.title)
  const b = words(found.title)
  if (a.length && a.join(' ') === b.join(' ')) return true
  if (!(within(a, b) || within(b, a))) return false
  const first = words(stored.authors[0] ?? '')
  if (!first.length) return false
  return found.authors.some((author) => {
    const other = words(author)
    return within(first, other) || within(other, first)
  })
}

// ------------------------------------------------------------------- merging

/** Fields a source's snapshot may lack and another's of the same edition has. */
const FILLABLE = ['isbn13', 'isbn10', 'pageCount', 'year', 'language', 'publisher', 'description', 'coverUrl', 'openLibraryWorkKey', 'format'] as const

/**
 * One edition out of everything said about it. A Catalogue Book is what the
 * entry will point at, so it is shown as it is. Otherwise Apple's snapshot
 * leads (its artwork is the sharpest cover) and the others fill in what it
 * lacks (OpenLibrary knows page counts and languages). Source ids are never
 * mixed: the snapshot keeps its own source's.
 */
function representative(books: readonly (Book | BookSnapshot)[]): Book | BookSnapshot {
  const catalogued = books.find((book) => 'id' in book)
  if (catalogued) return catalogued
  const lead = books.find((book) => book.source === 'apple') ?? books[0]
  if (!lead) throw new Error('editions: no books to merge')
  const filled: BookSnapshot = { ...lead }
  for (const other of books) {
    if (other === lead) continue
    for (const field of FILLABLE) if (filled[field] == null && other[field] != null) (filled[field] as unknown) = other[field]
  }
  return filled
}

/**
 * The unchanged look-alike identity of a row, as one string: title, authors,
 * language, year, pages, publisher, its format, and the cover it draws. The
 * ISBN shown by `editionFacts` is deliberately not part of this signature:
 * candidates with the same signature still collapse even when their ISBN facts
 * differ.
 */
export function editionSignature(book: Book | BookSnapshot): string {
  return [
    normalise(book.title),
    book.authors.map(normalise).join('&'),
    languageCode(book.language) ?? '',
    book.year ?? '',
    book.pageCount ?? '',
    normalise(book.publisher ?? ''),
    formatOf(book) ?? '',
    // Apple serves one file from several hosts (is1-ssl, is3-ssl, …).
    book.coverUrl?.replace(/^(https:\/\/is)\d(-ssl\.mzstatic\.com)/, '$1$2') ?? (book.coverThumbhash ? `hash:${book.coverThumbhash}` : ''),
  ].join('|')
}

const RICHNESS = ['isbn13', 'isbn10', 'pageCount', 'year', 'language', 'publisher', 'description', 'coverUrl', 'coverThumbhash', 'openLibraryWorkKey', 'format'] as const

/** How much a Book knows about its edition: the number of fields that are filled. */
function richness(book: Book | BookSnapshot): number {
  return RICHNESS.filter((field) => book[field] != null).length
}

const RECORD_IDS = ['appleId', 'openLibraryEditionKey'] as const

/** Different records of one source never become one edition merely by sharing an ISBN. */
function differentSourceRecord(a: Book | BookSnapshot, b: Book | BookSnapshot): boolean {
  return RECORD_IDS.some((field) => {
    const left = a[field]
    const right = b[field]
    return left != null && right != null && left !== right
  })
}

/** A shared Catalogue id, ISBN or source record id, unless two source records conflict. */
function sameEdition(a: Book | BookSnapshot, b: Book | BookSnapshot): boolean {
  if (differentSourceRecord(a, b)) return false
  const keys = editionKeys(a)
  return editionKeys(b).some((key) => keys.includes(key))
}

/**
 * The candidates for an entry's edition change, from each source's answers:
 * the current Book first (marked), then one row per other edition — those
 * with a cover image first (what a member changing edition mostly wants), then
 * those in the current edition's language (an Apple Book has none: then the
 * device's, `language`), then in source order. Candidates with the same unchanged `editionSignature`
 * are one row, the richest, and one that looks like the current edition is no row at
 * all. Manual books (her own, which Catalogue search finds) are never
 * candidates: an entry can only change to a Catalogue edition. Pure; the tests
 * pin it.
 */
export function mergeEditions(
  current: Book,
  answers: Partial<Record<EditionSourceName, readonly (Book | BookSnapshot)[]>>,
  deviceLanguage: string | null = null,
): EditionCandidate[] {
  type Group = { books: (Book | BookSnapshot)[]; keys: Set<string>; rank: number }
  const own: Group = { books: [current], keys: new Set(editionKeys(current)), rank: -1 }
  const groups: Group[] = [own]
  let seen = 0

  for (const name of EDITION_SOURCE_ORDER) {
    for (const book of answers[name] ?? []) {
      const keys = editionKeys(book)
      const group = groups.find(
        (g) => keys.some((key) => g.keys.has(key)) && g.books.every((other) => !differentSourceRecord(other, book)),
      )
      if (group) {
        group.books.push(book)
        for (const key of keys) group.keys.add(key)
      } else if (keys.length) {
        groups.push({ books: [book], keys: new Set(keys), rank: seen })
      }
      seen++
    }
  }

  const language = languageCode(current.language) ?? languageCode(deviceLanguage)
  // Editions only the National Library knows (a row another source has too is that source's, with the library's facts filled in).
  const dnbBooks = new Set<Book | BookSnapshot>(answers.dnb ?? [])
  // Rows that look the same are one: the one with most to say, the Catalogue's
  // on a tie, at the earliest rank any of them had.
  const ownSignature = editionSignature(current)
  const distinct = new Map<
    string,
    { book: Book | BookSnapshot; records: readonly (Book | BookSnapshot)[]; rank: number; dnbOnly: boolean }
  >()
  for (const group of groups) {
    if (group === own) continue
    const book = representative(group.books)
    if (book.source === 'manual') continue
    const signature = editionSignature(book)
    if (signature === ownSignature) continue
    const dnbOnly = group.books.every((one) => dnbBooks.has(one))
    const kept = distinct.get(signature)
    if (!kept) {
      distinct.set(signature, { book, records: group.books, rank: group.rank, dnbOnly })
      continue
    }
    const gain = richness(book) - richness(kept.book) || Number('id' in book) - Number('id' in kept.book)
    const winner = gain > 0 ? { book, records: group.books } : kept
    distinct.set(signature, {
      book: winner.book,
      records: winner.records,
      rank: Math.min(kept.rank, group.rank),
      dnbOnly: kept.dnbOnly && dnbOnly,
    })
  }

  // A German edition only the National Library knows has no cover: it comes after the editions that have one,
  // unless German is the member's language: then a German edition without a cover is as good as one with.
  const shown = (one: { book: Book | BookSnapshot; dnbOnly: boolean }) =>
    Number(Boolean(one.book.coverUrl) || (language === 'de' && one.dnbOnly && languageCode(one.book.language) === 'de'))
  const others = [...distinct.values()]
    .sort((a, b) => {
      const cover = shown(b) - shown(a)
      if (cover) return cover
      if (language) {
        const same = (book: BookSnapshot) => Number(languageCode(book.language) === language)
        const byLanguage = same(b.book) - same(a.book)
        if (byLanguage) return byLanguage
      }
      return a.rank - b.rank
    })
    .slice(0, EDITIONS_LIMIT)

  return [
    { book: current, current: true },
    ...others.map(({ book, records }) => ({ book, current: false, records })),
  ]
}

/**
 * The list a member is looking at, updated by a newer merge: every shown row
 * keeps its place (a tap never lands on another edition because a slower
 * source answered; the sheet keys rows by position), a row the merge knows
 * better — a slower source filled in its language or page count — takes the
 * merge's version of the same edition, and what the merge found that is not
 * shown yet is added at the end, in the merge's own order. A find that is the
 * same edition as a shown row (a shared edition key, with no conflicting
 * source record) or looks the same as one is left out. The source records
 * carried by each row keep that identity intact even when its displayed Book
 * is another source's representative. Pure; the first merge (nothing shown)
 * is taken as it is.
 */
export function appendEditions(shown: readonly EditionCandidate[], merged: readonly EditionCandidate[]): EditionCandidate[] {
  if (!shown.length) return [...merged]
  const better = merged.filter(({ current }) => !current)
  const recordsOf = (row: EditionCandidate): readonly (Book | BookSnapshot)[] => row.records ?? [row.book]
  const sameRow = (a: EditionCandidate, b: EditionCandidate): boolean => {
    const left = recordsOf(a)
    const right = recordsOf(b)
    if (left.length === 1 && right.length === 1) {
      const [leftOnly] = left
      const [rightOnly] = right
      if (leftOnly && rightOnly) return sameEdition(leftOnly, rightOnly)
    }
    const conflict = left.some((one) => right.some((other) => differentSourceRecord(one, other)))
    if (conflict) return false
    const keys = new Set(left.flatMap((book) => editionKeys(book)))
    return right.some((book) => editionKeys(book).some((key) => keys.has(key)))
  }

  const rows = shown.map((row) => {
    if (row.current) return row
    const update = better.find((candidate) => sameRow(row, candidate))
    if (!update) return row
    if (!row.records && !update.records) return { book: update.book, current: false }
    return { book: update.book, current: false, records: [...new Set([...recordsOf(row), ...recordsOf(update)])] }
  })
  const kept = [...rows]
  const signatures = new Set(rows.map(({ book }) => editionSignature(book)))
  const added = better.filter((candidate) => {
    const known = kept.some((row) => sameRow(row, candidate)) || signatures.has(editionSignature(candidate.book))
    if (!known) {
      kept.push(candidate)
      signatures.add(editionSignature(candidate.book))
    }
    return !known
  })
  return [...rows, ...added]
}

// ------------------------------------------------------------ by its ISBN

/** Where an edition found by its ISBN came from; internal. */
export type IsbnSourceName = 'catalogue' | 'apple' | 'openlibrary' | 'dnb' | 'google'

/**
 * What a lookup by ISBN found ("My edition isn't listed"). `edition`: the
 * edition, null when no source knows the ISBN. `failed`: nothing found and
 * neither Apple nor OpenLibrary answered, so "not found" cannot be told.
 */
export type IsbnOutcome = { edition: Book | BookSnapshot | null; failed: boolean }

/** What OpenLibrary's edition leaves to Apple's for the same ISBN: never its format (Apple's is its ebook). */
const ISBN_FILLABLE = ['isbn10', 'pageCount', 'year', 'language', 'publisher', 'description', 'coverUrl'] as const

/**
 * The edition with an ISBN-13, out of every source's answer for it. The
 * Catalogue's Book wins (it is what the entry will point at; never a Manual
 * book). Otherwise OpenLibrary's edition leads: it is the record of the printed
 * edition the ISBN names, with its page count and format, where Apple's lookup
 * may answer with the ebook of the same book; Apple's fills in what it lacks
 * (a sharper cover, a description), but not the format. Apple's edition alone
 * is what it is, an ebook. Without authors of its own the edition takes the
 * stored Book's (the same book in another edition). Pure; the tests pin it.
 */
export function isbnEdition(
  current: Pick<BookSnapshot, 'authors'>,
  isbn13: string,
  answers: Partial<Record<IsbnSourceName, readonly (Book | BookSnapshot)[]>>,
): Book | BookSnapshot | null {
  const catalogued = (answers.catalogue ?? []).find(
    (book): book is Book => 'id' in book && book.source !== 'manual' && book.isbn13 === isbn13,
  )
  if (catalogued) return catalogued
  const apple = answers.apple?.[0]
  const openLibrary = answers.openlibrary?.[0]
  // A German edition the others do not know: the National Library's (its facts; a cover only where Open Library has one).
  const german = answers.dnb?.[0]
  // Google Books, last: its facts for an ISBN nobody else has (its cover is linked, the last cover there is).
  const google = answers.google?.[0]
  const lead = openLibrary ?? apple ?? german ?? google
  if (!lead) return null
  const found: BookSnapshot = { ...lead, isbn13 }
  if (openLibrary && apple)
    for (const field of ISBN_FILLABLE) if (found[field] == null && apple[field] != null) (found[field] as unknown) = apple[field]
  if (german && lead !== german)
    for (const field of ISBN_FILLABLE) if (found[field] == null && german[field] != null) (found[field] as unknown) = german[field]
  if (google && lead !== google)
    for (const field of ISBN_FILLABLE) if (found[field] == null && google[field] != null) (found[field] as unknown) = google[field]
  if (!found.authors.length) found.authors = [...current.authors]
  return found
}

// -------------------------------------------------------------------- lookup

/**
 * Whether the National Library is worth asking for a book's editions: German is the member's language
 * (any of the languages the sources are asked in), or the book itself is German. Pure.
 */
export function wantsGerman(languages: readonly string[], book: Pick<BookSnapshot, 'language'>): boolean {
  return languages.some((language) => languageCode(language) === 'de') || languageCode(book.language) === 'de'
}

export type EditionsOptions = {
  signal?: AbortSignal
  /** Called with the merged list each time a source answers (or fails), the last time with `pending: false`. */
  onUpdate?: (outcome: EditionsOutcome) => void
}

export type Editions = {
  /**
   * Every source at once; resolves with the full list once all have answered.
   * Rejects with an AbortError when `signal` aborts; no update is reported after that.
   */
  find: (book: Book, options?: EditionsOptions) => Promise<EditionsOutcome>
  /**
   * The edition with this ISBN-13, asked of every source at once (the own
   * Catalogue, Apple's lookup, OpenLibrary's edition record): `isbnEdition`.
   * Rejects with an AbortError when `signal` aborts.
   */
  lookupIsbn: (book: Pick<BookSnapshot, 'authors'>, isbn13: string, options?: { signal?: AbortSignal }) => Promise<IsbnOutcome>
}

export function createEditions(options: {
  fetch: FetchLike
  languages: readonly string[]
  /** The own Catalogue; left out where there is no backend. */
  catalogue?: CatalogueSearch
  /** The German National Library (data/dnb.ts): editions of German books, and a last resort by ISBN. */
  dnb?: Pick<Dnb, 'editions' | 'lookupIsbn'>
  /** Google Books (data/googleBooks.ts): more editions of the work, German ones especially, and the last resort by ISBN. */
  google?: Pick<GoogleBooks, 'editions' | 'lookupIsbn'>
}): Editions {
  const apple = createApple(options)
  const openLibrary = createOpenLibrary(options)

  type Ask = (book: Book, signal?: AbortSignal) => Promise<(Book | BookSnapshot)[]>

  type Search = (text: string, signal?: AbortSignal) => Promise<{ book: Book | BookSnapshot }[]>

  const titled = (book: Book, found: { book: Book | BookSnapshot }[]) =>
    found.map((hit) => hit.book).filter((hit) => isEditionOf(book, hit))

  /** A combined title + author search, retried once with the title alone when it finds no edition. */
  async function searchWithTitleFallback(ask: Search, book: Book, signal?: AbortSignal): Promise<(Book | BookSnapshot)[]> {
    const query = editionsQuery(book)
    const combined = titled(book, await ask(query, signal))
    const title = book.title.trim()
    if (combined.length || !title || query === title) return combined
    try {
      return titled(book, await ask(title, signal))
    } catch {
      if (signal?.aborted) throw abortError()
      return []
    }
  }

  /**
   * The work the Book belongs to on OpenLibrary: its own key, then the one its
   * ISBN is filed under, then the first title-search find that is an edition of
   * the Book and names a work. The first two paths ask no title search.
   */
  async function workOf(book: Book, signal?: AbortSignal): Promise<string | null> {
    if (book.openLibraryWorkKey) return book.openLibraryWorkKey
    if (book.isbn13) {
      const found = await openLibrary.lookupIsbn(book.isbn13, signal)
      const key = found.find((hit) => hit.book.openLibraryWorkKey)?.book.openLibraryWorkKey
      if (key) return key
    }
    if (!book.title.trim()) return null
    const found = await openLibrary.search(book.title.trim(), signal)
    return found.find((hit) => hit.book.openLibraryWorkKey && isEditionOf(book, hit.book))?.book.openLibraryWorkKey ?? null
  }

  function asks(book: Book): Partial<Record<EditionSourceName, Ask>> {
    const catalogue = options.catalogue
    const dnb = options.dnb
    const google = options.google
    return {
      ...(catalogue ? { catalogue: async (book: Book, signal?: AbortSignal) => titled(book, await catalogue.search(editionsQuery(book), signal)) } : {}),
      work: async (book, signal) => {
        const key = await workOf(book, signal)
        return key ? openLibrary.workEditions({ key, authors: book.authors }, signal) : []
      },
      apple: async (book, signal) => searchWithTitleFallback(apple.search, book, signal),
      openlibrary: async (book, signal) => searchWithTitleFallback(openLibrary.search, book, signal),
      // Only where German is in play: the member's language, or the book's own.
      ...(dnb && wantsGerman(options.languages, book)
        ? { dnb: async (found: Book, signal?: AbortSignal) => (await dnb.editions(found, { signal })).filter((edition) => isEditionOf(found, edition)) }
        : {}),
      // One question (title and first author), whatever the language: German editions the others lack come from here.
      ...(google
        ? { google: async (found: Book, signal?: AbortSignal) => (await google.editions(found, { signal })).filter((edition) => isEditionOf(found, edition)) }
        : {}),
    }
  }

  async function find(book: Book, { signal, onUpdate }: EditionsOptions = {}): Promise<EditionsOutcome> {
    const sources = asks(book)
    const names = EDITION_SOURCE_ORDER.filter((name) => sources[name])
    const answers: Partial<Record<EditionSourceName, (Book | BookSnapshot)[]>> = {}
    const failures = new Set<EditionSourceName>()

    // The rows already reported keep their places; later answers only add to the end.
    let shown: EditionCandidate[] = []

    function outcome(): EditionsOutcome {
      const answered = Object.keys(answers).length + failures.size
      shown = appendEditions(shown, mergeEditions(book, answers, openLibraryLanguage(options.languages)))
      return {
        candidates: shown,
        pending: answered < names.length,
        // Google Books never fails (it is optional: no key, no answer); the others all failing is what "failed" says.
        failed: names.filter((name) => name !== 'google').every((name) => failures.has(name)) && names.some((name) => name !== 'google'),
      }
    }

    await Promise.all(
      names.map((name) => {
        const ask = sources[name]
        if (!ask) return Promise.resolve()
        return ask(book, signal).then(
          (found) => void (answers[name] = found),
          () => void failures.add(name),
        ).then(() => {
          if (!signal?.aborted) onUpdate?.(outcome())
        })
      }),
    )
    if (signal?.aborted) throw abortError()
    return outcome()
  }

  async function lookupIsbn(
    book: Pick<BookSnapshot, 'authors'>,
    isbn13: string,
    { signal }: { signal?: AbortSignal } = {},
  ): Promise<IsbnOutcome> {
    const catalogue = options.catalogue
    const asked: [IsbnSourceName, Promise<(Book | BookSnapshot)[]>][] = [
      ...(catalogue ? [['catalogue', catalogue.search(isbn13, signal).then((found) => found.map((hit) => hit.book))] as [IsbnSourceName, Promise<(Book | BookSnapshot)[]>]] : []),
      ['apple', apple.lookupIsbn(isbn13, signal).then((found) => found.map((hit) => hit.book))],
      ['openlibrary', openLibrary.lookupIsbnRecord(isbn13, signal).then((book) => (book ? [book] : []))],
    ]
    const settled = await Promise.allSettled(asked.map(([, answer]) => answer))
    if (signal?.aborted) throw abortError()
    const answers: Partial<Record<IsbnSourceName, (Book | BookSnapshot)[]>> = {}
    settled.forEach((result, index) => {
      const askedAt = asked[index]
      if (result.status === 'fulfilled' && askedAt) answers[askedAt[0]] = result.value
    })
    let edition = isbnEdition(book, isbn13, answers)
    // None of them has it: a German edition may be in the National Library (a last resort, asked alone).
    if (!edition && options.dnb) {
      try {
        const german = await options.dnb.lookupIsbn(isbn13, { signal })
        if (german) {
          answers.dnb = [german]
          edition = isbnEdition(book, isbn13, answers)
        }
      } catch {
        if (signal?.aborted) throw abortError()
      }
    }
    // Still none: Google Books, the last resort (never rejects but on abort).
    if (!edition && options.google) {
      const googled = await options.google.lookupIsbn(isbn13, { signal })
      if (signal?.aborted) throw abortError()
      if (googled) {
        answers.google = [googled]
        edition = isbnEdition(book, isbn13, answers)
      }
    }
    // Nothing found while neither Apple nor OpenLibrary answered: whether they know it cannot be told.
    return { edition, failed: !edition && !answers.apple && !answers.openlibrary }
  }

  return { find, lookupIsbn }
}
