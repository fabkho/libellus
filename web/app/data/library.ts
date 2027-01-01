import type { SupabaseClient } from '@supabase/supabase-js'
import { bookKey, type Book, type BookFormat, type BookSnapshot } from './books.ts'
import type { ReadAs } from './readAs.ts'
import { ratingFromRow, type GoodreadsRow } from './goodreads.ts'
import { NO_PROGRESS, ownTotal, PAGE_CEILING, type ProgressValue } from './progress.ts'
import { dayFromRow, type ProgressDay, type ProgressDayRow } from './progressDays.ts'
import { isNoAnswer } from './network.ts'
import { allPages, uniqueById } from './paging.ts'
import { ownCopy } from '../utils/ownCoverPath.ts'
import { applyWrite, localId, type QueuedAction, type QueuedWrite, type WriteQueue } from './queuedWrites.ts'

/**
 * The Library actions (issue #1, Library actions): the data-layer contract a
 * native client reimplements against the same database functions. Every
 * change is one RPC; the rules (one entry per Book, the Catalogue kept as first
 * added, who may read what) live in the database, not here.
 */

export type EntryStatus = 'want_to_read' | 'reading' | 'finished'

export type SessionOutcome = 'finished' | 'abandoned'

/**
 * One read of a Library entry (CONTEXT.md: Reading session). Dates are
 * calendar days, `YYYY-MM-DD`, as the member picked them. An open session has
 * no outcome. `rating` is quarter stars, 1–20 (utils/rating.ts), null when
 * unrated. The progress is the latest value only (issue #39): a page or a percent,
 * never both, null while none is set (`progress.ts` words and checks it); a
 * closed read keeps the last one it had.
 */
export type ReadingSession = {
  id: string
  startedOn: string | null
  endedOn: string | null
  outcome: SessionOutcome | null
  rating: number | null
  review: string | null
  /** The review gives the story away (social v2a): members who have not finished the Book see it folded. */
  reviewSpoilers: boolean
  abandonReason: string | null
  progressPage: number | null
  progressPercent: number | null
  progressUpdatedAt: string | null
  createdAt: string
}

/**
 * One Book in the member's Library. The Status is the database's, derived
 * from the sessions; `latestSession` is the one that decides it (the open one,
 * or the one that ended last), null on Want to read.
 */
export type LibraryEntry = {
  id: string
  status: EntryStatus
  addedAt: string
  book: Book
  /**
   * The member's own total pages for this entry (issue #60: an ebook's differ from the
   * edition's), null = the edition's `book.pageCount`. Kept across every read of the entry;
   * `pageCountOf` (`progress.ts`) is the page count that counts.
   */
  pageCountOverride: number | null
  /**
   * The member's own word on her edition's format (hardcover, paperback, ebook,
   * audiobook), null = the Book's (`formatOf` in books.ts gives the one that
   * counts). Absent on a copy from before it existed.
   */
  formatOverride?: BookFormat | null
  /**
   * How the member read it (issue #169): physical, ebook or audiobook, null = not said.
   * The app no longer sets it (the edition's format is the answer, `formatOverride`):
   * the column is kept and only read back, so the rows written before the control went
   * still have their word. See `readAs.ts`.
   */
  readAs?: ReadAs | null
  /**
   * Kept from her followers (social v1): a hidden entry is gone for everyone but her. Absent on a
   * copy from before it existed, which reads as `false`; every read from the database has it.
   */
  hidden?: boolean
  latestSession: ReadingSession | null
}

/** Stable codes for what can go wrong; the copy lives under `library.error.<code>`. */
export type LibraryErrorCode =
  /** The member already has this Book. */
  | 'already_in_library'
  /** Change edition: the member has that edition already, as another entry. */
  | 'edition_in_library'
  /** The snapshot cannot enter the Catalogue (no title, no ISBN or source id), or her own edition cannot be stored. */
  | 'book_invalid'
  /** Her own edition: an ISBN whose check digit does not add up. */
  | 'isbn_invalid'
  /** Days, a Rating or a review that do not belong to the Status (dates on Want to read, a Rating on Currently reading …). */
  | 'session_invalid'
  /** No such entry in the member's Library (gone, or never theirs). */
  | 'entry_not_found'
  /** Start: the entry is being read already. */
  | 'already_reading'
  /** Start: the entry was read before; Read again (#10) starts the next read. */
  | 'already_finished'
  /** Finish: there is no open read to end. */
  | 'not_reading'
  /** Update progress: not exactly one of page and percent, a page outside 0…the page count, a percent outside 0–100. */
  | 'progress_invalid'
  /** A date the action needs is missing. */
  | 'date_invalid'
  /** A date after today. */
  | 'date_in_future'
  /** An end date before the read's start date. */
  | 'ended_before_started'
  /** A Rating outside 1–20 quarters. */
  | 'rating_invalid'
  /** A review over 10,000 characters. */
  | 'review_too_long'
  /** Abandon: a reason over 1,000 characters. */
  | 'reason_too_long'
  /** Read again: the entry has no read yet; its first read is Start reading. */
  | 'never_read'
  /** Read as: a word other than physical, ebook or audiobook. */
  | 'read_as_invalid'
  /** Edit or delete a read: no such read in the member's Library (gone, or never theirs). */
  | 'session_not_found'
  | 'not_signed_in'
  /** Add: the member has made the day's 200 new Catalogue Books (the database's `catalogue_limit`, a 429). */
  | 'catalogue_limit'
  /** The device has no connection: nothing was sent (`WriteOptions`). */
  | 'offline'
  | 'unknown'

/** Every code the database raises by name, as `LibraryErrorCode`. */
const RAISED_CODES = [
  'already_in_library',
  'edition_in_library',
  'book_invalid',
  'isbn_invalid',
  'session_invalid',
  'entry_not_found',
  'already_reading',
  'already_finished',
  'not_reading',
  'progress_invalid',
  'date_invalid',
  'date_in_future',
  'ended_before_started',
  'rating_invalid',
  'review_too_long',
  'reason_too_long',
  'never_read',
  'read_as_invalid',
  'session_not_found',
  'not_signed_in',
  'catalogue_limit',
] as const satisfies readonly LibraryErrorCode[]

/** The longest review a session keeps (the database's limit too). */
export const REVIEW_MAX_LENGTH = 10_000

/** The longest reason an abandoned read keeps (the database's limit too). */
export const ABANDON_REASON_MAX_LENGTH = 1000

/**
 * What the Edit sheet collects for one read (issue #11): days are `YYYY-MM-DD`
 * or '' (none); `rating` is quarters, 1–20, or null (unrated); the review and
 * the abandon reason are text, '' for none. Which of them count follows from the
 * read's outcome, which an edit never changes (`sessionEditOf`,
 * `checkSessionEdit`): an open read has its start only, a finished one the
 * dates, Rating and review, an abandoned one the dates and the reason.
 */
export type SessionEdit = {
  startedOn: string
  endedOn: string
  rating: number | null
  review: string
  /** "Contains spoilers", with the review (a blank review has none). */
  reviewSpoilers: boolean
  abandonReason: string
}

/** A read as the Edit sheet starts from it. */
export function sessionEditOf(session: ReadingSession): SessionEdit {
  return {
    startedOn: session.startedOn ?? '',
    endedOn: session.endedOn ?? '',
    rating: session.rating,
    review: session.review ?? '',
    reviewSpoilers: Boolean(session.reviewSpoilers),
    abandonReason: session.abandonReason ?? '',
  }
}

/**
 * The spoiler flag as the arguments carry it: only when set, and only with a review (a blank review has
 * none), so a call without a flag is the call as it was before version 2a. The database defaults to false.
 */
export function spoilerArguments(review: string | null | undefined, reviewSpoilers: boolean | null | undefined) {
  return review?.trim() && reviewSpoilers ? { p_review_spoilers: true } : {}
}

/**
 * What is wrong with an edit's days, before anything is sent: a malformed day,
 * one after `today` (the member's own), an end before the start, a closed read
 * losing the end day it has (a read logged without one may stay without; an
 * open read needs its start). The database refuses the same, and is the
 * authority.
 */
export function checkSessionEdit(session: ReadingSession, edit: SessionEdit, today: string): LibraryErrorCode | null {
  const isDay = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day)
  if (edit.startedOn && !isDay(edit.startedOn)) return 'date_invalid'
  if (edit.endedOn && !isDay(edit.endedOn)) return 'date_invalid'
  if (!session.outcome) {
    if (!edit.startedOn) return 'date_invalid'
    return edit.startedOn > today ? 'date_in_future' : null
  }
  if (!edit.endedOn && session.endedOn) return 'date_invalid'
  if (edit.startedOn > today || edit.endedOn > today) return 'date_in_future'
  if (edit.startedOn && edit.endedOn && edit.endedOn < edit.startedOn) return 'ended_before_started'
  return null
}

/** An edit as the trailing arguments of `update_session`: only what the read's outcome allows is sent. */
export function sessionEditArguments(session: ReadingSession, edit: SessionEdit) {
  return {
    p_started_on: edit.startedOn || null,
    p_ended_on: session.outcome ? edit.endedOn || null : null,
    p_rating: session.outcome === 'finished' ? edit.rating : null,
    p_review: session.outcome === 'finished' ? edit.review || null : null,
    p_abandon_reason: session.outcome === 'abandoned' ? edit.abandonReason || null : null,
    ...(session.outcome === 'finished' ? spoilerArguments(edit.review, edit.reviewSpoilers) : {}),
  }
}

/**
 * A book's reads, newest first: the open one (it is always the latest), then
 * by the day they ended, then started, then made; reads without a day last.
 * The order of `latest_session` in the database, for the whole history.
 */
export function sortSessions(sessions: readonly ReadingSession[]): ReadingSession[] {
  return [...sessions].sort((a, b) => {
    if (!a.outcome !== !b.outcome) return a.outcome ? 1 : -1
    const byDay = (x: string | null, y: string | null) => (x && y ? y.localeCompare(x) : x ? -1 : y ? 1 : 0)
    return byDay(a.endedOn, b.endedOn) || byDay(a.startedOn, b.startedOn) || b.createdAt.localeCompare(a.createdAt)
  })
}
/**
 * What an entry is added with (issue #9): its Status and the first read that
 * goes with it. Currently reading needs `startedOn`; Finished needs `endedOn`
 * (and may have `startedOn`, `rating` in quarters 1–20 and a `review`); Want to
 * read has none of them. The database refuses what does not fit, with the
 * codes of start and finish.
 */
export type AddWith = {
  status?: EntryStatus
  startedOn?: string | null
  endedOn?: string | null
  rating?: number | null
  review?: string | null
  /** The review contains spoilers (social v2a); only with a review. */
  reviewSpoilers?: boolean
  /** Her own page count for a finished read (owner request); null/undefined follows the edition's. */
  pageCount?: number | null
}

/**
 * What the Add sheets collect before anything is sent: the Status and the
 * choices that go with it. Days are `YYYY-MM-DD` or '' (not chosen); `rating`
 * is quarters, 1–20, or null (unrated); `pageCount` is the field's text as
 * typed ('' follows the edition's count), so a number input cannot cast it.
 */
export type AddDraft = {
  status: EntryStatus
  startedOn: string
  endedOn: string
  pageCount: string
  rating: number | null
  review: string
  reviewSpoilers: boolean
}

/** A new draft: Want to read, nothing else chosen; an edition's page count prefills the finished field when known. */
export function newAddDraft(editionPageCount: number | null = null): AddDraft {
  return {
    status: 'want_to_read',
    startedOn: '',
    endedOn: '',
    pageCount: editionPageCount && editionPageCount > 0 ? String(editionPageCount) : '',
    rating: null,
    review: '',
    reviewSpoilers: false,
  }
}

/** What the page-count field's text is: none (blank), a whole count 1…99999, or invalid. */
function addPageCountOf(text: string | undefined): number | null | 'invalid' {
  const trimmed = (text ?? '').trim()
  if (!trimmed) return null
  if (!/^\d+$/.test(trimmed)) return 'invalid'
  const count = Number(trimmed)
  return count >= 1 && count <= PAGE_CEILING ? count : 'invalid'
}

/**
 * Chooses a Status on a draft and gives it the days that Status starts with:
 * Currently reading started `today`; Finished ended `today`, with no start
 * (a past read often has none). The Rating, review and page count stay, so a
 * second thought does not lose them.
 */
export function chooseAddStatus(draft: AddDraft, status: EntryStatus, today: string): void {
  if (draft.status === status) return
  draft.status = status
  draft.startedOn = status === 'reading' ? today : ''
  draft.endedOn = status === 'finished' ? today : ''
}

/** What the draft adds the Book with: only the choices that belong to its Status. */
export function addWithFromDraft(draft: AddDraft): AddWith {
  if (draft.status === 'reading') return { status: 'reading', startedOn: draft.startedOn }
  if (draft.status === 'finished') {
    const pageCount = addPageCountOf(draft.pageCount)
    return {
      status: 'finished',
      startedOn: draft.startedOn,
      endedOn: draft.endedOn,
      ...(typeof pageCount === 'number' ? { pageCount } : {}),
      rating: draft.rating,
      review: draft.review,
      reviewSpoilers: draft.reviewSpoilers,
    }
  }
  return { status: 'want_to_read' }
}

/**
 * What is wrong with the draft's days and page count, before anything is sent:
 * a missing or malformed day, one after `today` (the member's own), an end
 * before the start, or a page count that is not a whole number 1…99999
 * (`progress_invalid`, the database's refusal). The database refuses the same,
 * and is the authority.
 */
export function checkAddDraft(draft: AddDraft, today: string): LibraryErrorCode | null {
  const isDay = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day)
  if (draft.status === 'reading') {
    if (!isDay(draft.startedOn)) return 'date_invalid'
    return draft.startedOn > today ? 'date_in_future' : null
  }
  if (draft.status === 'finished') {
    if (!isDay(draft.endedOn) || (draft.startedOn && !isDay(draft.startedOn))) return 'date_invalid'
    if (draft.endedOn > today || draft.startedOn > today) return 'date_in_future'
    if (draft.startedOn && draft.endedOn < draft.startedOn) return 'ended_before_started'
    if (addPageCountOf(draft.pageCount) === 'invalid') return 'progress_invalid'
  }
  return null
}

/**
 * `AddWith` as the trailing arguments of `add_to_library` (and `add_manual_book`'s
 * shared fields). `editionCount` is the edition's page count when known: a total
 * equal to it is stored as no override, and a blank one sends none at all.
 */
export function addWithArguments(
  { status = 'want_to_read', startedOn, endedOn, rating, review, reviewSpoilers, pageCount }: AddWith,
  editionCount: number | null = null,
) {
  const override = ownTotal(pageCount ?? null, editionCount)
  return {
    p_status: status,
    p_started_on: startedOn || null,
    p_ended_on: endedOn || null,
    p_rating: rating ?? null,
    p_review: review || null,
    ...(override !== null ? { p_page_count: override } : {}),
    ...spoilerArguments(review, reviewSpoilers),
  }
}

export type Result<T> = { data: T; error: null } | { data: null; error: LibraryErrorCode }

/** `book_works` → `works`, as the embed carries it (`BookRow.works`): the work's first publication year, no more. */
type LinkedWork = { work: { first_year: number | null } | null }

/** The `books` row, as PostgREST returns it. */
export type BookRow = {
  id: string
  title: string
  authors: string[]
  isbn13: string | null
  isbn10: string | null
  page_count: number | null
  published_year: number | null
  language: string | null
  publisher: string | null
  /** Absent on a row of a list (`LIST_BOOK_COLUMNS` leaves it out): ask for it with `descriptions` or `book`. */
  description?: string | null
  cover_url: string | null
  cover_thumbhash: string | null
  cover_dominant: string | null
  cover_secondary: string | null
  /** Our stored copy of `cover_url` (R2), when there is one: `/c/<key>/<width>` for each width (utils/coverRef.ts, docs/plans/owned-covers.md). */
  cover_key?: string | null
  cover_widths?: number[] | null
  source: Book['source']
  apple_id: string | null
  openlibrary_edition_key: string | null
  openlibrary_work_key: string | null
  /** Absent on a row from before formats existed (a cached Library). */
  format?: BookFormat | null
  created_at: string
  /** The cached Goodreads rating (`goodreads_rating`), when asked for with BOOK_COLUMNS. */
  goodreads?: GoodreadsRow | null
  /** A Book the server check could not confirm, as the social answers carry it (`member_reading_record`): nothing else of it is known. */
  unverified?: boolean | null
  /**
   * The work the Book belongs to, as `BOOK_COLUMNS`/`LIST_BOOK_COLUMNS` embed it. PostgREST answers a **to-one**: the
   * embed's key (`book_works.book_id`) is the table's primary key, so a Book has at most one work and the object comes
   * back as one. An array is tolerated too, because the shape PostgREST picks is its own reading of the constraints.
   */
  works?: LinkedWork | LinkedWork[] | null
}

/**
 * A `books` row with its cached Goodreads rating (issue #69), so a Library kept for offline has it, and the year the
 * work it belongs to was first published (`book_works` → `works.first_year`, which a member may read; the Book page's
 * hero shows it, utils/publishedYear.ts). The embed is a to-one (`book_works.book_id` is its primary key) and comes
 * back as one object; `firstYearOf` reads that, and an array too, so a change in the shape cannot empty the hero.
 */
export const BOOK_COLUMNS = '*, goodreads:goodreads_rating(*), works:book_works(work:works(first_year))'

/**
 * A Book as the lists carry it (the three Status lists, the Library read for search, a Collection's
 * entries, the Profile's reads): every column the screens of a list read, **without the description**.
 * That is about 65 % of a Book's JSON (1,226 characters on average, perf assessment F4) and only the
 * book page shows it. The device keeps it apart (`stores/library.ts`, `descriptions`) and the book page
 * asks for it with `book`. A column added to `books` is added here too: tests/library.test.ts compares
 * the two lists against the table. The one embed it carries is `BOOK_COLUMNS`'s too: the work's first
 * publication year (`book_works` → `works.first_year`, utils/publishedYear.ts).
 */
export const LIST_BOOK_COLUMNS =
  'id, title, authors, isbn13, isbn10, page_count, published_year, language, publisher, cover_url, cover_thumbhash, cover_dominant, cover_secondary, cover_key, cover_widths, source, apple_id, openlibrary_edition_key, openlibrary_work_key, created_at, format, goodreads:goodreads_rating(*), works:book_works(work:works(first_year))'

/** How many Books' descriptions one request asks for (the ids are in the address). */
export const DESCRIPTION_BATCH = 40

/** The `reading_sessions` row, as PostgREST returns it. */
export type SessionRow = {
  id: string
  entry_id: string
  started_on: string | null
  ended_on: string | null
  outcome: SessionOutcome | null
  rating: number | null
  review: string | null
  /** Absent on a row from before spoiler flags existed (a cached Library). */
  review_spoilers?: boolean | null
  abandon_reason: string | null
  progress_page: number | null
  progress_percent: number | null
  progress_updated_at: string | null
  created_at: string
}

export type EntryRow = {
  id: string
  status: EntryStatus
  added_at: string
  page_count_override: number | null
  format_override?: BookFormat | null
  /** Absent on a row from before Read as existed (a cached Library). */
  read_as?: ReadAs | null
  /** Absent on a row from before hiding existed (a cached Library). */
  hidden?: boolean
  book: BookRow
  latest: SessionRow | null
}

/** An entry with its Book and its latest session (`latest_session`, a to-one computed relationship). */
export const ENTRY_COLUMNS = `id, status, added_at, page_count_override, format_override, read_as, hidden, book:books!inner(${LIST_BOOK_COLUMNS}), latest:latest_session(*)`

/**
 * The year the work behind a Book was first published, from the `book_works` embed (`first_year` on `works`).
 *
 * Absent or null for the Books enrich never matched — a Manual book, an edition no source knows, a third of the
 * Catalogue — which every reader treats as "not known", never as an error. PostgREST answers this embed as one object
 * (`book_works.book_id` is its primary key); an array is read too, so a change in how it reads the constraint does not
 * quietly empty the hero (`BookRow.works`).
 */
export function firstYearOf(row: Pick<BookRow, 'works'>): number | null {
  const linked = Array.isArray(row.works) ? row.works[0] : row.works
  return linked?.work?.first_year ?? null
}

export function bookFromRow(row: BookRow): Book {
  return {
    id: row.id,
    createdAt: row.created_at,
    // A Book that is not shown to the caller has no title (`unverified`): '' is what the screens replace.
    title: row.title ?? '',
    authors: row.authors ?? [],
    isbn13: row.isbn13,
    isbn10: row.isbn10,
    pageCount: row.page_count,
    year: row.published_year,
    // The work's own first publication year, when the row was read with the embed (`firstYearOf`): the Book page's
    // hero shows it where it can be trusted (utils/publishedYear.ts), every other screen keeps `year`.
    firstYear: firstYearOf(row),
    language: row.language,
    publisher: row.publisher,
    // A list's row has none (`LIST_BOOK_COLUMNS`): null here, the device's descriptions know it.
    description: row.description ?? null,
    coverUrl: row.cover_url,
    coverThumbhash: row.cover_thumbhash,
    coverColors:
      row.cover_dominant && row.cover_secondary ? { dominant: row.cover_dominant, secondary: row.cover_secondary } : null,
    source: row.source,
    appleId: row.apple_id,
    openLibraryEditionKey: row.openlibrary_edition_key,
    openLibraryWorkKey: row.openlibrary_work_key,
    format: row.format ?? null,
    // Absent from a row of a cached Library (written before the columns existed): a Book then reads as it did, with no copy.
    ...ownCopy(row.cover_key, row.cover_widths),
    // Undefined rather than null without one, so a Book reads the same as before it existed.
    goodreads: ratingFromRow(row.goodreads) ?? undefined,
    ...(row.unverified ? { unverified: true as const } : {}),
  }
}

/** A snapshot as the `p_book` argument of `add_to_library`: the `books` columns by name (a National Library edition as source `import`). */
export function bookToRow(book: BookSnapshot): Omit<BookRow, 'id' | 'created_at' | 'goodreads'> {
  return {
    title: book.title,
    authors: book.authors,
    isbn13: book.isbn13,
    isbn10: book.isbn10,
    page_count: book.pageCount,
    published_year: book.year,
    language: book.language,
    publisher: book.publisher,
    description: book.description,
    cover_url: book.coverUrl,
    cover_thumbhash: book.coverThumbhash,
    cover_dominant: book.coverColors?.dominant ?? null,
    cover_secondary: book.coverColors?.secondary ?? null,
    // The National Library's and Google's editions are written as `import` (`book_source` has neither), as the `dnb-lookup` and `google-books` functions write them.
    source: book.source === 'dnb' || book.source === 'google' ? 'import' : book.source,
    apple_id: book.appleId,
    openlibrary_edition_key: book.openLibraryEditionKey,
    openlibrary_work_key: book.openLibraryWorkKey,
    format: book.format ?? null,
  }
}

export function sessionFromRow(row: SessionRow): ReadingSession {
  return {
    id: row.id,
    startedOn: row.started_on,
    endedOn: row.ended_on,
    outcome: row.outcome,
    rating: row.rating,
    review: row.review,
    reviewSpoilers: row.review_spoilers ?? false,
    abandonReason: row.abandon_reason,
    // `?? null`: a row from before progress existed (a cached Library) has none.
    progressPage: row.progress_page ?? null,
    progressPercent: row.progress_percent ?? null,
    progressUpdatedAt: row.progress_updated_at ?? null,
    createdAt: row.created_at,
  }
}

export function entryFromRow(row: EntryRow): LibraryEntry {
  return {
    id: row.id,
    status: row.status,
    addedAt: row.added_at,
    book: bookFromRow(row.book),
    pageCountOverride: row.page_count_override ?? null,
    formatOverride: row.format_override ?? null,
    readAs: row.read_as ?? null,
    hidden: row.hidden ?? false,
    latestSession: row.latest ? sessionFromRow(row.latest) : null,
  }
}

/**
 * The day an entry's list sorts it by: when it was added (Want to read), when
 * its read started (Currently reading) or ended (Finished). `YYYY-MM-DD` and
 * ISO times compare as strings.
 */
function sortDay(entry: LibraryEntry): string {
  if (entry.status === 'reading') return entry.latestSession?.startedOn ?? ''
  if (entry.status === 'finished') return entry.latestSession?.endedOn ?? ''
  return entry.addedAt
}

/**
 * Whether an entry belongs under *Not finished*: it is Finished (nothing is open)
 * and its latest session was abandoned. A read that was abandoned and then
 * finished, or started again, is not: the latest session decides. The database
 * has the same question in `latest_session(e).outcome`.
 */
export function isNotFinished(entry: LibraryEntry): boolean {
  return entry.status === 'finished' && entry.latestSession?.outcome === 'abandoned'
}

/**
 * A status list in the order the database returns it (`entries`), for lists
 * that change on the device: newest first by the list's day, then by when the
 * entry was added. Entries without that day (a read logged with no end date)
 * go last.
 */
export function sortEntries(entries: readonly LibraryEntry[]): LibraryEntry[] {
  return [...entries].sort((a, b) => {
    const day = sortDay(b).localeCompare(sortDay(a))
    return day || b.addedAt.localeCompare(a.addedAt)
  })
}

/** What the database said, as a code. The function raises its codes as the message. */
export function mapLibraryError(failure: { message?: string; code?: string }): LibraryErrorCode {
  const message = failure.message ?? ''
  const raised = RAISED_CODES.find((code) => message === code)
  if (raised) return raised
  // A snapshot a `books` constraint refuses (an ISBN in the wrong shape, say).
  // Other tables' checks are the functions' to word; reaching one is a bug.
  if (failure.code === '23514') return message.includes('"books_') ? 'book_invalid' : 'unknown'
  // A day that is no day ("2026-02-30").
  if (failure.code === '22007' || failure.code === '22008') return 'date_invalid'
  // An entry id that is no id: there is no such entry.
  if (failure.code === '22P02') return message.includes('uuid') ? 'entry_not_found' : 'book_invalid'
  return 'unknown'
}

/**
 * How an add is made. `optimistic`: the answer is the entry as it will be, at
 * once, and the call itself waits in the outbox like an offline write (and is
 * sent right away when the device is online): the same line, order, retries and
 * refusal handling, so the member never waits for the network to see her Book on
 * the shelf. What the database refuses afterwards (already in the Library, an
 * invalid Book) is a failure of the outbox, not an answer here. A search result
 * that is not in the Catalogue yet can wait this way too: its Cover is resolved
 * just before it is sent (`QueuedWrite.coverPending`). Left out, an add that
 * is not held by the line (the device is online and nothing waits) asks the
 * database and answers with what it said.
 */
export type AddHow = { optimistic?: boolean }

export type Library = {
  /**
   * Puts a Book into the member's Library: finds or adds the Catalogue Book and
   * creates the entry with its Status and first read (`AddWith`), in one call.
   * Fails with `already_in_library` the second time.
   */
  addToLibrary: (book: BookSnapshot, options?: AddWith, how?: AddHow) => Promise<Result<LibraryEntry>>
  /**
   * Starts the first read of a Want to read entry on a day (`YYYY-MM-DD`, the
   * member's today by default in the caller). Returns the entry, now
   * Currently reading.
   */
  startReading: (entryId: string, startedOn: string) => Promise<Result<LibraryEntry>>
  /**
   * Ends the open read as finished on a day, with an optional Rating (quarters
   * 1–20) and review. Returns the entry, now Finished.
   */
  finish: (
    entryId: string,
    finished: { endedOn: string; rating?: number | null; review?: string | null; reviewSpoilers?: boolean },
  ) => Promise<Result<LibraryEntry>>
  /**
   * Ends the open read as abandoned on a day, with an optional reason (trimmed;
   * blank is none). Returns the entry, now Finished, its latest session
   * abandoned: it is under *Not finished* (`isNotFinished`).
   */
  abandon: (entryId: string, abandoned: { endedOn: string; reason?: string | null }) => Promise<Result<LibraryEntry>>
  /**
   * Starts the next read of an entry whose latest session is closed: "Read
   * again" after a finished read, "Start again" after an abandoned one. The
   * earlier sessions stay. Returns the entry, now Currently reading.
   */
  readAgain: (entryId: string, startedOn: string) => Promise<Result<LibraryEntry>>
  /**
   * Records how far the member is in the open read: a page or a percent, exactly one (`ProgressValue`); the latest value replaces the one before, returning the entry as it is now. Refused with `not_reading` (no open read) and `progress_invalid` (page past page count, percent over 100). `total` is the member's own page count (#60), sent so the page checks against it: `{ pageCount: 520 }` sets it, `{ pageCount: null }` returns to the edition's, omitted leaves it; with a total the value may be `null` (only the total changes). `NO_PROGRESS` clears progress (Undo of first save, #104; a total may go too). `day` is the member's calendar day (`YYYY-MM-DD`, store sends `isoDay()`), booking the value on it (#68); omitted uses the database UTC date, off by more than a day is `date_invalid`.
   */
  updateProgress: (
    entryId: string,
    progress: ProgressValue | typeof NO_PROGRESS | null,
    total?: { pageCount: number | null },
    day?: string,
  ) => Promise<Result<LibraryEntry>>
  /**
   * Sets the member's own page count on an entry (her total for every read of it, issue #60), even on a
   * finished one: `set_read_total` writes only `page_count_override`. `null` takes it back to the
   * edition's; a total that only repeats the edition's is stored as none by the database. Recorded
   * history stays as it was. Refused with `progress_invalid` and `entry_not_found`. Waits in the outbox
   * offline.
   */
  setReadTotal: (entryId: string, pageCount: number | null) => Promise<Result<LibraryEntry>>
  /**
   * Progress on an earlier day (docs/plans/backdated-progress.md): where the member ended `day` (`YYYY-MM-DD`) of her open read, page or percent. One row per day: an existing day moves its end, a new one is added; values clamp between neighbouring days, the next day starts where this one ends, and the read's own value follows only when the days lead it and this is latest (rules R1-R12, `data/progressDays.ts` mirrors them client-side). Returns the entry as it is now: the member's value may or may not have moved. Refused with `not_reading` (no open read, finished included), `progress_invalid`, `date_invalid` (new day before the read began or after tomorrow somewhere on Earth), `entry_not_found`. Waits in the outbox offline.
   */
  setProgressDay: (entryId: string, day: string, progress: ProgressValue) => Promise<Result<LibraryEntry>>
  /**
   * Removes `day` from the open read's days: the next day absorbs its pages, and the read's value goes back to where
   * the day began when it was the latest day and the days lead it. A day without a row is a no-op that succeeds.
   * Same refusals as `setProgressDay`. Waits in the outbox offline.
   */
  deleteProgressDay: (entryId: string, day: string) => Promise<Result<LibraryEntry>>
  /**
   * Progress by day (issue #68) of these reads: for each session id, its days oldest
   * first (a read without any has an empty list). Only the member's own reads answer.
   */
  progressDays: (sessionIds: readonly string[]) => Promise<Result<Record<string, ProgressDay[]>>>
  /**
   * Points the entry at another edition (issue #41): the Book is found in the Catalogue or added with this snapshot as `addToLibrary` does (resolve a new Book's Cover first, like an add), keeping its reads, Ratings, reviews and Collection places; a progress page past the new edition's last page becomes its last page (her own total, when set, counts instead and stays with the entry). Returns the entry with its new Book. Refused with `edition_in_library` when she has that edition as another entry; picking the edition it has changes nothing. `format`: her word on the new edition's format (omitted: the Book's own); her word on the old edition goes with the old edition.
   */
  changeEdition: (entryId: string, book: BookSnapshot, format?: BookFormat | null) => Promise<Result<LibraryEntry>>
  /**
   * The member's own word on the format of the edition her entry has (null:
   * the Book's own). Only hers: the shared Book keeps what its source said.
   * Needs the connection, like Change edition. Returns the entry.
   */
  setFormat: (entryId: string, format: BookFormat | null) => Promise<Result<LibraryEntry>>
  /**
   * "My edition isn't listed" with no source knowing it: makes her own edition
   * from the snapshot (a Manual book, private to her; title and authors blank
   * take the entry's Book's; `format` is required) and moves the entry to it
   * as `changeEdition` does. Refused with `book_invalid` (no format, a value
   * that cannot be stored) or `isbn_invalid`. Returns the entry with its new Book.
   */
  useOwnEdition: (entryId: string, book: BookSnapshot) => Promise<Result<LibraryEntry>>
  /** Every read of an entry, newest first (`sortSessions`). */
  sessions: (entryId: string) => Promise<Result<ReadingSession[]>>
  /**
   * Fixes one read (issue #11): its days and, by its outcome, the Rating and
   * review (finished) or the reason (abandoned), with the rules of creating it.
   * The edit is the whole read as the sheet shows it (`SessionEdit`); what the
   * outcome does not allow is left out. Returns the entry as it is now.
   */
  updateSession: (entryId: string, session: ReadingSession, edit: SessionEdit) => Promise<Result<LibraryEntry>>
  /**
   * Deletes one read. The entry follows what is left: the only read gone
   * returns it to Want to read. Returns the entry as it is now.
   */
  deleteSession: (entryId: string, sessionId: string) => Promise<Result<LibraryEntry>>
  /**
   * Hides the entry from her followers, or shows it again (social v1): a hidden Book is gone for
   * everyone but her. Can wait offline like the other writes (`set_entry_hidden` in the outbox);
   * returns the entry as it will be. Refused `entry_not_found` for an entry that is not hers.
   */
  setHidden: (entryId: string, hidden: boolean) => Promise<Result<LibraryEntry>>
  /**
   * Removes the entry from the Library with its reads and its places on
   * Collections (the Collections and the Book stay).
   */
  removeFromLibrary: (entryId: string) => Promise<Result<null>>
  /**
   * The member's entries with one status and their latest sessions, newest
   * first: Want to read by when it was added, Currently reading by the start
   * date, Finished by the end date (`sortEntries` is the same order).
   */
  entries: (status: EntryStatus) => Promise<Result<LibraryEntry[]>>
  /**
   * "Read in <year>" (Home): how many of the member's sessions finished with an
   * end date in that calendar year. Re-reads count each time; abandoned and
   * open reads, and finished reads logged without a date, do not. One call.
   */
  readInYear: (year: number) => Promise<Result<number>>
  /** One of the member's entries, as it is now. */
  entry: (entryId: string) => Promise<Result<LibraryEntry | null>>
  /** The member's entry for a Book, or null when it is not in the Library. */
  entryForBook: (bookId: string) => Promise<Result<LibraryEntry | null>>
  /** A Book the member can see (the Catalogue, or their own Manual book), with its description. */
  book: (id: string) => Promise<Result<Book | null>>
  /**
   * The descriptions of Books (null where a Book has none), by Book id: what the lists leave out
   * (`LIST_BOOK_COLUMNS`). Asked in pieces of `DESCRIPTION_BATCH`; the Books the member cannot see are not answered.
   */
  descriptions: (bookIds: readonly string[]) => Promise<Result<Map<string, string | null>>>
  /** The Catalogue Book for a source id or ISBN-13, if a member has added it before. */
  catalogueBook: (key: { appleId?: string; isbn13?: string; openLibraryEditionKey?: string }) => Promise<Result<Book | null>>
  /** The member's statuses for a set of Apple ids, for search results. */
  statusesByAppleId: (appleIds: readonly string[]) => Promise<Result<Map<string, LibraryEntry>>>
  /** The Catalogue Books among a set of Apple ids (their stored cover, for search results). */
  catalogueByAppleId: (appleIds: readonly string[]) => Promise<Result<Map<string, Book>>>
}

/** The first and last day of a calendar year, as the days sessions store (`YYYY-MM-DD`). */
export function yearBounds(year: number): { from: string; to: string } {
  const y = String(year).padStart(4, '0')
  return { from: `${y}-01-01`, to: `${y}-12-31` }
}

/**
 * What every repository that writes is set up with (issue #15). `online` says
 * whether the device has a connection right now; a write while it has none is
 * refused with `offline` before anything is sent, so nothing ever looks saved
 * when it was not. Left out, the device counts as online (the tests).
 *
 * `queue` (issue #93): the outbox. A write that can wait (`queuedWrites.ts`)
 * goes into it instead whenever it holds writes (offline, or earlier ones not
 * synced yet), and the answer is the entry as it will be, from the device's
 * copy; no page or store tells the two apart. A write that cannot wait is still
 * refused offline. Left out, nothing waits.
 */
export type WriteOptions = { online?: () => boolean; queue?: WriteQueue }

const OFFLINE = { data: null, error: 'offline' } as const

export function createLibrary(client: SupabaseClient, { online = () => true, queue }: WriteOptions = {}): Library {
  /**
   * The write into the outbox, if it waits now (`WriteOptions.queue`): the entry
   * as the database will have it, or the database's refusal at once. Null: it
   * does not wait, and goes to the database as before.
   */
  async function queued(
    action: QueuedAction,
    args: Record<string, unknown>,
    entryId: string,
    creates?: QueuedWrite['creates'],
    /** The call to the database got no answer: it waits whether or not the device knew. */
    unanswered = false,
  ): Promise<Result<LibraryEntry | null> | null> {
    if (!queue || !(unanswered || queue.holds())) return null
    const known = queue.entry(entryId)
    // An entry the device does not hold (never loaded here): nothing to show it with.
    if (!known) return OFFLINE
    const write: QueuedWrite = { action, args, about: known.book.title, queuedAt: new Date().toISOString(), entryId, creates }
    const after = applyWrite(known, write)
    if (typeof after === 'string') return { data: null, error: after }
    await queue.add(write)
    return { data: after, error: null }
  }

  /** `queued` for the writes that answer with the entry. */
  async function queuedEntry(...input: Parameters<typeof queued>): Promise<Result<LibraryEntry> | null> {
    const result = await queued(...input)
    if (!result || result.error) return result as Result<LibraryEntry> | null
    return result.data ? { data: result.data, error: null } : { data: null, error: 'entry_not_found' }
  }

  /**
   * A call that got no answer (a timeout, a network error: data/network.ts) is
   * not an error to show: the write waits in the outbox, as if the device had
   * known it was offline. A write that cannot wait is refused as `offline`.
   */
  async function unansweredEntry(...input: [QueuedAction, Record<string, unknown>, string, QueuedWrite['creates']?]) {
    const waiting = await queued(input[0], input[1], input[2], input[3], true)
    if (!waiting) return OFFLINE
    if (waiting.error) return { data: null, error: waiting.error } as const
    return waiting.data ? { data: waiting.data, error: null } : ({ data: null, error: 'entry_not_found' } as const)
  }

  async function entry(entryId: string): Promise<Result<LibraryEntry | null>> {
    const { data, error } = await client
      .from('library_entries')
      .select(ENTRY_COLUMNS)
      .eq('id', entryId)
      .maybeSingle<EntryRow>()
    if (error) return { data: null, error: mapLibraryError(error) }
    return { data: data ? entryFromRow(data) : null, error: null }
  }

  /** After an action: the entry as the database now has it (its Book, its derived Status). */
  async function reread(entryId: string): Promise<Result<LibraryEntry>> {
    const read = await entry(entryId)
    if (read.error) return read
    return read.data ? { data: read.data, error: null } : { data: null, error: 'entry_not_found' }
  }

  /**
   * A German edition only the National Library knows (`data/dnb.ts`: source `dnb`, no id) is
   * no Catalogue Book yet, and a member may only add or pick one: the `dnb-lookup` function makes
   * it, from what the library says about the ISBN. Anything else goes as it is. Null: it could not
   * be made (the function is not answering, or no longer finds the ISBN).
   */
  async function catalogued(book: BookSnapshot): Promise<Book | BookSnapshot | null> {
    if ((book.source !== 'import' && book.source !== 'dnb' && book.source !== 'google') || 'id' in book || !book.isbn13) return book
    try {
      // A Google edition: the `google-books` function makes the Book from what Google says about the ISBN (its
      // linked cover included: nothing the app sends); everything else the National Library's way.
      const { data, error } = await client.functions.invoke(book.source === 'google' ? 'google-books' : 'dnb-lookup', {
        body: {
          action: 'book',
          isbn13: book.isbn13,
          // The cover the app resolved (a thumbhash and colours): the Book is made once, with it.
          ...(book.source !== 'google' && book.coverUrl ? { cover: { coverUrl: book.coverUrl, coverThumbhash: book.coverThumbhash, coverColors: book.coverColors } } : {}),
        },
      })
      const answer = data as { status?: string; book?: BookRow } | null
      return !error && answer?.status === 'found' && answer.book ? bookFromRow(answer.book) : null
    } catch {
      return null
    }
  }

  async function addToLibrary(book: BookSnapshot, options: AddWith = {}, { optimistic = false }: AddHow = {}): Promise<Result<LibraryEntry>> {
    // A Catalogue Book can wait: the call needs nothing the device does not hold.
    // A search result (its Cover still to resolve) or a Manual book cannot, unless
    // the add is optimistic: then the search result waits too, its Cover resolved when it is sent.
    if (queue?.holds() || (optimistic && queue?.open())) {
      const waiting = await queueAdd(book, options, optimistic)
      if (waiting) return waiting
    }
    if (!online()) return OFFLINE
    const made = await catalogued(book)
    if (!made) return { data: null, error: 'unknown' }
    const added = await client.rpc('add_to_library', { p_book: bookToRow(made), ...addWithArguments(options, made.pageCount) })
    if (isNoAnswer(added)) return (await queueAdd(book, options)) ?? OFFLINE
    if (added.error) return { data: null, error: mapLibraryError(added.error) }
    // The function returns the entry; the Book comes with it in a second read
    // (as the Catalogue holds it, which may be an earlier snapshot than ours).
    return reread((added.data as { id: string }).id)
  }

  /**
   * An add that waits in the outbox, if it can (a Catalogue Book; a search result
   * when `optimistic`): the entry as it will be. Null: it cannot wait.
   */
  async function queueAdd(book: BookSnapshot, options: AddWith, optimistic = false): Promise<Result<LibraryEntry> | null> {
    if (!queue || book.source === 'manual') return null
    // A search result is shown as a Book under its page key until the database gives it its id.
    const provisional = !('id' in book)
    // A DNB or Google edition has to be made a Catalogue Book first: that needs the network.
    if (provisional && (book.source === 'import' || book.source === 'dnb' || book.source === 'google')) return null
    if (provisional && !optimistic) return null
    let known: Book
    if (provisional) {
      // Nothing to name it by (no source id, no ISBN): the database says what is wrong with it.
      try {
        known = { ...book, id: bookKey(book), createdAt: new Date().toISOString() }
      } catch {
        return null
      }
    } else {
      known = book as Book
    }
    if (queue.entryForBook(known.id)) return { data: null, error: 'already_in_library' }
    const creates = { entry_id: localId(), session_id: localId() }
    const write: QueuedWrite = {
      action: 'add_to_library',
      args: { p_book: bookToRow(known), ...addWithArguments(options, known.pageCount) },
      about: known.title,
      queuedAt: new Date().toISOString(),
      book: known,
      creates,
      ...(provisional ? { coverPending: true } : {}),
    }
    write.entryId = creates.entry_id
    const after = applyWrite(null, write)
    if (typeof after === 'string') return { data: null, error: after }
    if (!after) return { data: null, error: 'unknown' }
    await queue.add(write)
    return { data: after, error: null }
  }

  return {
    addToLibrary,
    entry,

    async startReading(entryId, startedOn) {
      const waiting = await queuedEntry('start_reading', { p_entry_id: entryId, p_started_on: startedOn }, entryId, {
        session_id: localId(),
      })
      if (waiting) return waiting
      if (!online()) return OFFLINE
      const started = await client.rpc('start_reading', { p_entry_id: entryId, p_started_on: startedOn })
      if (isNoAnswer(started)) {
        return unansweredEntry('start_reading', { p_entry_id: entryId, p_started_on: startedOn }, entryId, { session_id: localId() })
      }
      if (started.error) return { data: null, error: mapLibraryError(started.error) }
      return reread(entryId)
    },

    async finish(entryId, { endedOn, rating = null, review = null, reviewSpoilers = false }) {
      const args = {
        p_entry_id: entryId,
        p_ended_on: endedOn,
        p_rating: rating,
        p_review: review,
        ...spoilerArguments(review, reviewSpoilers),
      }
      const waiting = await queuedEntry('finish_reading', args, entryId)
      if (waiting) return waiting
      if (!online()) return OFFLINE
      const finished = await client.rpc('finish_reading', args)
      if (isNoAnswer(finished)) return unansweredEntry('finish_reading', args, entryId)
      if (finished.error) return { data: null, error: mapLibraryError(finished.error) }
      return reread(entryId)
    },

    async abandon(entryId, { endedOn, reason = null }) {
      const waiting = await queuedEntry('abandon_reading', { p_entry_id: entryId, p_ended_on: endedOn, p_reason: reason }, entryId)
      if (waiting) return waiting
      if (!online()) return OFFLINE
      const abandoned = await client.rpc('abandon_reading', { p_entry_id: entryId, p_ended_on: endedOn, p_reason: reason })
      if (isNoAnswer(abandoned)) {
        return unansweredEntry('abandon_reading', { p_entry_id: entryId, p_ended_on: endedOn, p_reason: reason }, entryId)
      }
      if (abandoned.error) return { data: null, error: mapLibraryError(abandoned.error) }
      return reread(entryId)
    },

    async updateProgress(entryId, progress, total, day) {
      const args = {
        p_entry_id: entryId,
        p_page: progress && progress !== NO_PROGRESS && 'page' in progress ? progress.page : null,
        p_percent: progress && progress !== NO_PROGRESS && 'percent' in progress ? progress.percent : null,
        p_set_page_count: total !== undefined,
        p_page_count: total?.pageCount ?? null,
        ...(day ? { p_day: day } : {}),
        ...(progress === NO_PROGRESS ? { p_clear: true } : {}),
      }
      const waiting = await queuedEntry('update_progress', args, entryId)
      if (waiting) return waiting
      if (!online()) return OFFLINE
      const updated = await client.rpc('update_progress', args)
      if (isNoAnswer(updated)) return unansweredEntry('update_progress', args, entryId)
      if (updated.error) return { data: null, error: mapLibraryError(updated.error) }
      return reread(entryId)
    },

    async setReadTotal(entryId, pageCount) {
      const args = { p_entry_id: entryId, p_page_count: pageCount }
      const waiting = await queuedEntry('set_read_total', args, entryId)
      if (waiting) return waiting
      if (!online()) return OFFLINE
      const updated = await client.rpc('set_read_total', args)
      if (isNoAnswer(updated)) return unansweredEntry('set_read_total', args, entryId)
      if (updated.error) return { data: null, error: mapLibraryError(updated.error) }
      return reread(entryId)
    },

    async setProgressDay(entryId, day, progress) {
      const args = {
        p_entry_id: entryId,
        p_day: day,
        p_page: 'page' in progress ? progress.page : null,
        p_percent: 'percent' in progress ? progress.percent : null,
      }
      const waiting = await queuedEntry('set_progress_day', args, entryId)
      if (waiting) return waiting
      if (!online()) return OFFLINE
      const set = await client.rpc('set_progress_day', args)
      if (isNoAnswer(set)) return unansweredEntry('set_progress_day', args, entryId)
      if (set.error) return { data: null, error: mapLibraryError(set.error) }
      return reread(entryId)
    },

    async deleteProgressDay(entryId, day) {
      const args = { p_entry_id: entryId, p_day: day }
      const waiting = await queuedEntry('delete_progress_day', args, entryId)
      if (waiting) return waiting
      if (!online()) return OFFLINE
      const removed = await client.rpc('delete_progress_day', args)
      if (isNoAnswer(removed)) return unansweredEntry('delete_progress_day', args, entryId)
      if (removed.error) return { data: null, error: mapLibraryError(removed.error) }
      return reread(entryId)
    },

    async progressDays(sessionIds) {
      const days: Record<string, ProgressDay[]> = Object.fromEntries(sessionIds.map((id) => [id, []]))
      if (!sessionIds.length) return { data: days, error: null }
      const { data, error } = await allPages<ProgressDayRow>((from, to) =>
        client
          .from('reading_progress_days')
          .select('session_id, day, start_page, start_percent, end_page, end_percent')
          .in('session_id', [...sessionIds])
          .order('session_id')
          .order('day')
          .range(from, to)
          .returns<ProgressDayRow[]>(),
      )
      if (error) return { data: null, error: mapLibraryError(error) }
      for (const row of data) days[row.session_id]?.push(dayFromRow(row))
      return { data: days, error: null }
    },

    async changeEdition(entryId, book, format) {
      if (!online()) return OFFLINE
      const made = await catalogued(book)
      if (!made) return { data: null, error: 'unknown' }
      const changed = await client.rpc('change_edition', {
        p_entry_id: entryId,
        p_book: bookToRow(made),
        ...(format ? { p_format: format } : {}),
      })
      if (isNoAnswer(changed)) return OFFLINE
      if (changed.error) return { data: null, error: mapLibraryError(changed.error) }
      return reread(entryId)
    },

    async setFormat(entryId, format) {
      if (!online()) return OFFLINE
      const set = await client.rpc('set_entry_format', { p_entry_id: entryId, p_format: format })
      if (isNoAnswer(set)) return OFFLINE
      if (set.error) return { data: null, error: mapLibraryError(set.error) }
      return reread(entryId)
    },

    async useOwnEdition(entryId, book) {
      if (!online()) return OFFLINE
      const used = await client.rpc('use_own_edition', { p_entry_id: entryId, p_book: bookToRow(book) })
      if (isNoAnswer(used)) return OFFLINE
      if (used.error) return { data: null, error: mapLibraryError(used.error) }
      return reread(entryId)
    },

    async sessions(entryId) {
      const { data, error } = await client.from('reading_sessions').select('*').eq('entry_id', entryId).returns<SessionRow[]>()
      if (error) return { data: null, error: mapLibraryError(error) }
      return { data: sortSessions(data.map(sessionFromRow)), error: null }
    },

    async updateSession(entryId, session, edit) {
      const args = { p_session_id: session.id, ...sessionEditArguments(session, edit) }
      const waiting = await queuedEntry('update_session', args, entryId)
      if (waiting) return waiting
      if (!online()) return OFFLINE
      const updated = await client.rpc('update_session', args)
      if (isNoAnswer(updated)) return unansweredEntry('update_session', args, entryId)
      if (updated.error) return { data: null, error: mapLibraryError(updated.error) }
      return reread(entryId)
    },

    async deleteSession(entryId, sessionId) {
      if (!online()) return OFFLINE
      const deleted = await client.rpc('delete_session', { p_session_id: sessionId })
      if (isNoAnswer(deleted)) return OFFLINE
      if (deleted.error) return { data: null, error: mapLibraryError(deleted.error) }
      return reread(entryId)
    },

    async setHidden(entryId, hidden) {
      const args = { p_entry: entryId, p_hidden: hidden }
      const waiting = await queuedEntry('set_entry_hidden', args, entryId)
      if (waiting) return waiting
      if (!online()) return OFFLINE
      const set = await client.rpc('set_entry_hidden', args)
      if (isNoAnswer(set)) return unansweredEntry('set_entry_hidden', args, entryId)
      if (set.error) return { data: null, error: mapLibraryError(set.error) }
      return reread(entryId)
    },

    async removeFromLibrary(entryId) {
      const waiting = await queued('remove_from_library', { p_entry_id: entryId }, entryId)
      if (waiting) return waiting.error ? waiting : { data: null as null, error: null }
      if (!online()) return OFFLINE
      const removed = await client.rpc('remove_from_library', { p_entry_id: entryId })
      if (isNoAnswer(removed)) {
        const waiting = await queued('remove_from_library', { p_entry_id: entryId }, entryId, undefined, true)
        if (!waiting) return OFFLINE
        return waiting.error ? waiting : { data: null as null, error: null }
      }
      if (removed.error) return { data: null, error: mapLibraryError(removed.error) }
      return { data: null as null, error: null }
    },

    async readAgain(entryId, startedOn) {
      const waiting = await queuedEntry('read_again', { p_entry_id: entryId, p_started_on: startedOn }, entryId, {
        session_id: localId(),
      })
      if (waiting) return waiting
      if (!online()) return OFFLINE
      const again = await client.rpc('read_again', { p_entry_id: entryId, p_started_on: startedOn })
      if (isNoAnswer(again)) {
        return unansweredEntry('read_again', { p_entry_id: entryId, p_started_on: startedOn }, entryId, { session_id: localId() })
      }
      if (again.error) return { data: null, error: mapLibraryError(again.error) }
      return reread(entryId)
    },

    async entries(status) {
      // Page by page: the API answers 1,000 rows at most and says nothing when it cuts (data/paging.ts).
      // Ordered by the latest session's day through the to-one relationship, newest added next, the id
      // last so the order is total and the pages meet. All or nothing: a failed page is the error.
      const { data, error } = await allPages<EntryRow>((from, to) => {
        let query = client.from('library_entries').select(ENTRY_COLUMNS).eq('status', status)
        if (status === 'reading') query = query.order('latest(started_on)', { ascending: false, nullsFirst: false })
        if (status === 'finished') query = query.order('latest(ended_on)', { ascending: false, nullsFirst: false })
        return query.order('added_at', { ascending: false }).order('id').range(from, to).returns<EntryRow[]>()
      })
      if (error) return { data: null, error: mapLibraryError(error) }
      return { data: uniqueById(data).map(entryFromRow), error: null }
    },

    async readInYear(year) {
      const { from, to } = yearBounds(year)
      // RLS shows the member their own sessions only. `head`: the count, no rows.
      const { count, error } = await client
        .from('reading_sessions')
        .select('id', { count: 'exact', head: true })
        .eq('outcome', 'finished')
        .gte('ended_on', from)
        .lte('ended_on', to)
      if (error) return { data: null, error: mapLibraryError(error) }
      return { data: count ?? 0, error: null }
    },

    async entryForBook(bookId) {
      const { data, error } = await client
        .from('library_entries')
        .select(ENTRY_COLUMNS)
        .eq('book_id', bookId)
        .maybeSingle<EntryRow>()
      if (error) return { data: null, error: mapLibraryError(error) }
      return { data: data ? entryFromRow(data) : null, error: null }
    },

    async book(id) {
      const { data, error } = await client.from('books').select(BOOK_COLUMNS).eq('id', id).maybeSingle<BookRow>()
      if (error) return { data: null, error: mapLibraryError(error) }
      return { data: data ? bookFromRow(data) : null, error: null }
    },

    async descriptions(bookIds) {
      const found = new Map<string, string | null>()
      for (let at = 0; at < bookIds.length; at += DESCRIPTION_BATCH) {
        const { data, error } = await client
          .from('books')
          .select('id, description')
          .in('id', bookIds.slice(at, at + DESCRIPTION_BATCH))
          .returns<{ id: string; description: string | null }[]>()
        if (error) return { data: null, error: mapLibraryError(error) }
        for (const row of data) found.set(row.id, row.description)
      }
      return { data: found, error: null }
    },

    async catalogueBook({ appleId, isbn13, openLibraryEditionKey }) {
      // In the order add_to_library matches: an ISBN-13 first, then the source ids.
      for (const [column, value] of [
        ['isbn13', isbn13],
        ['apple_id', appleId],
        ['openlibrary_edition_key', openLibraryEditionKey],
      ] as const) {
        if (!value) continue
        const { data, error } = await client
          .from('books')
          .select(BOOK_COLUMNS)
          .is('owner_id', null)
          .eq(column, value)
          .maybeSingle<BookRow>()
        if (error) return { data: null, error: mapLibraryError(error) }
        if (data) return { data: bookFromRow(data), error: null }
      }
      return { data: null, error: null }
    },

    async statusesByAppleId(appleIds) {
      const found = new Map<string, LibraryEntry>()
      if (!appleIds.length) return { data: found, error: null }
      const { data, error } = await client
        .from('library_entries')
        .select(ENTRY_COLUMNS)
        .in('book.apple_id', [...appleIds])
        .returns<EntryRow[]>()
      if (error) return { data: null, error: mapLibraryError(error) }
      for (const row of data) if (row.book.apple_id) found.set(row.book.apple_id, entryFromRow(row))
      return { data: found, error: null }
    },

    async catalogueByAppleId(appleIds) {
      const found = new Map<string, Book>()
      if (!appleIds.length) return { data: found, error: null }
      const { data, error } = await client
        .from('books')
        .select('*')
        .is('owner_id', null)
        .in('apple_id', [...appleIds])
        .returns<BookRow[]>()
      if (error) return { data: null, error: mapLibraryError(error) }
      for (const row of data) if (row.apple_id) found.set(row.apple_id, bookFromRow(row))
      return { data: found, error: null }
    },
  }
}
