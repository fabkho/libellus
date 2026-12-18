import type { SupabaseClient } from '@supabase/supabase-js'
import { isbnParts, type CoverColors } from './books.ts'
import type { ResolvedCover } from './covers.ts'

/**
 * The instance owner's shared-Book editor (owner_book_for_isbn and
 * owner_book_update, supabase/migrations/20261213010000_owner_book_edit.sql).
 * The database is authoritative for ownership and validation; the checks here
 * let the form mark fields before anything is sent. Framework-free, with the
 * client and online check received from outside, so a native port copies it 1:1.
 */

export type OwnerBook = {
  id: string
  title: string
  authors: string[]
  isbn13: string | null
  isbn10: string | null
  coverUrl: string | null
  coverThumbhash: string | null
  coverColors: CoverColors | null
  year: number | null
  pageCount: number | null
  publisher: string | null
  language: string | null
}

export type OwnerBookRow = {
  id: string
  title: string
  authors: string[]
  isbn13: string | null
  isbn10: string | null
  cover_url: string | null
  cover_thumbhash: string | null
  cover_dominant: string | null
  cover_secondary: string | null
  published_year: number | null
  page_count: number | null
  publisher: string | null
  language: string | null
}

/** What the form collects; optional facts are text as typed. */
export type OwnerBookDraft = {
  coverUrl: string
  title: string
  year: string
  pageCount: string
  publisher: string
  language: string
}

export type OwnerBookField = keyof OwnerBookDraft
export type OwnerBookFieldErrors = Partial<Record<OwnerBookField, true>>

/** Snake case is the RPC's contract. Null cover descriptions clear the old image's metadata as one group. */
export type OwnerBookPayload = {
  cover_url?: string
  cover_thumbhash?: string | null
  cover_dominant?: string | null
  cover_secondary?: string | null
  title?: string
  published_year?: number
  page_count?: number
  publisher?: string
  language?: string
}

export type OwnerBookErrorCode = 'not_owner' | 'book_not_found' | 'offline' | 'unknown'
export type OwnerBookResult<T> = { data: T; error: null } | { data: null; error: OwnerBookErrorCode }
export type OwnerBookClient = Pick<SupabaseClient, 'rpc'>

export type OwnerBookRepository = {
  lookup: (isbn: string) => Promise<OwnerBookResult<OwnerBook>>
  update: (id: string, payload: OwnerBookPayload) => Promise<OwnerBookResult<OwnerBook>>
}

export function ownerBookFromRow(row: OwnerBookRow): OwnerBook {
  return {
    id: row.id,
    title: row.title,
    authors: row.authors,
    isbn13: row.isbn13,
    isbn10: row.isbn10,
    coverUrl: row.cover_url,
    coverThumbhash: row.cover_thumbhash,
    coverColors: row.cover_dominant && row.cover_secondary
      ? { dominant: row.cover_dominant, secondary: row.cover_secondary }
      : null,
    year: row.published_year,
    pageCount: row.page_count,
    publisher: row.publisher,
    language: row.language,
  }
}

export function ownerBookDraft(book: OwnerBook): OwnerBookDraft {
  return {
    coverUrl: book.coverUrl ?? '',
    title: book.title,
    year: book.year?.toString() ?? '',
    pageCount: book.pageCount?.toString() ?? '',
    publisher: book.publisher ?? '',
    language: book.language ?? '',
  }
}

/** The compact, upper-case ISBN-10 or -13 to send, or null when its check digit fails. */
export function normalizeOwnerIsbn(input: string): string | null {
  const compact = input.replace(/[\s-]/g, '').toUpperCase()
  return isbnParts(compact) ? compact : null
}

const coverUrlOk = (value: string) => {
  const url = value.trim()
  return url.length <= 2000 && /^https:\/\/\S+$/.test(url)
}

/** Field errors in the form, mirroring owner_book_update. Blank optional facts mean “leave unchanged”. */
export function validateOwnerBookDraft(draft: OwnerBookDraft): OwnerBookFieldErrors {
  const wrong: OwnerBookFieldErrors = {}
  const title = draft.title.trim()
  if (!title || title.length > 500) wrong.title = true
  if (draft.coverUrl.trim() && !coverUrlOk(draft.coverUrl)) wrong.coverUrl = true
  const year = draft.year.trim()
  if (year && (!/^\d{1,4}$/.test(year) || Number(year) < 1 || Number(year) > 2100)) wrong.year = true
  const pages = draft.pageCount.trim()
  if (pages && (!/^\d{1,5}$/.test(pages) || Number(pages) < 1 || Number(pages) > 99999)) wrong.pageCount = true
  const publisher = draft.publisher.trim()
  if (publisher && publisher.length > 500) wrong.publisher = true
  const language = draft.language.trim().toLowerCase()
  if (language && !/^[a-z]{2,3}$/.test(language)) wrong.language = true
  return wrong
}

/** The same checks for a payload built away from the form (and before the repository sends it). */
export function validateOwnerBookPayload(payload: OwnerBookPayload): OwnerBookFieldErrors {
  const wrong: OwnerBookFieldErrors = {}
  const hasCover = payload.cover_url !== undefined && payload.cover_url !== null
  if (hasCover && (typeof payload.cover_url !== 'string' || !coverUrlOk(payload.cover_url))) wrong.coverUrl = true
  const coverMetadata = [payload.cover_thumbhash, payload.cover_dominant, payload.cover_secondary]
  if (!hasCover && coverMetadata.some((value) => value !== undefined && value !== null)) wrong.coverUrl = true
  if (payload.cover_thumbhash !== undefined && payload.cover_thumbhash !== null) {
    if (typeof payload.cover_thumbhash !== 'string') wrong.coverUrl = true
    else {
      const hash = payload.cover_thumbhash.trim()
      if (hash && (hash.length > 200 || !/^[A-Za-z0-9+/=]+$/.test(hash))) wrong.coverUrl = true
    }
  }
  for (const color of [payload.cover_dominant, payload.cover_secondary]) {
    if (color !== undefined && color !== null && (typeof color !== 'string' || (color.trim() && !/^#[0-9a-f]{6}$/i.test(color.trim())))) wrong.coverUrl = true
  }
  if (payload.title !== undefined && payload.title !== null) {
    if (typeof payload.title !== 'string' || !payload.title.trim() || payload.title.trim().length > 500) wrong.title = true
  }
  if (payload.published_year !== undefined && payload.published_year !== null
    && (!Number.isInteger(payload.published_year) || payload.published_year < 1 || payload.published_year > 2100)) wrong.year = true
  if (payload.page_count !== undefined && payload.page_count !== null
    && (!Number.isInteger(payload.page_count) || payload.page_count < 1 || payload.page_count > 99999)) wrong.pageCount = true
  if (payload.publisher !== undefined && payload.publisher !== null
    && (typeof payload.publisher !== 'string' || !payload.publisher.trim() || payload.publisher.trim().length > 500)) wrong.publisher = true
  if (payload.language !== undefined && payload.language !== null
    && (typeof payload.language !== 'string' || !/^[a-z]{2,3}$/i.test(payload.language.trim()))) wrong.language = true
  return wrong
}

export const hasOwnerBookErrors = (errors: OwnerBookFieldErrors) => Object.keys(errors).length > 0

/**
 * Builds only changes from the stored Book. A changed cover sends all four cover
 * columns; when pixels could not be read, their nulls clear the previous image's
 * hash and colours rather than leaving metadata for a different picture.
 */
export function buildOwnerBookPayload(book: OwnerBook, draft: OwnerBookDraft, cover: ResolvedCover | null = null): OwnerBookPayload {
  const payload: OwnerBookPayload = {}
  const url = draft.coverUrl.trim()
  if (url) {
    const resolved = cover?.coverUrl === url
      ? cover
      : { coverUrl: url, coverThumbhash: null, coverColors: null }
    const colors = resolved.coverColors
    if (url !== book.coverUrl || (cover && (resolved.coverThumbhash !== book.coverThumbhash
      || colors?.dominant !== book.coverColors?.dominant || colors?.secondary !== book.coverColors?.secondary))) {
      payload.cover_url = url
      payload.cover_thumbhash = resolved.coverThumbhash
      payload.cover_dominant = colors?.dominant ?? null
      payload.cover_secondary = colors?.secondary ?? null
    }
  }

  const title = draft.title.trim()
  if (title && title !== book.title) payload.title = title
  const year = draft.year.trim()
  if (year && Number(year) !== book.year) payload.published_year = Number(year)
  const pages = draft.pageCount.trim()
  if (pages && Number(pages) !== book.pageCount) payload.page_count = Number(pages)
  const publisher = draft.publisher.trim()
  if (publisher && publisher !== book.publisher) payload.publisher = publisher
  const language = draft.language.trim().toLowerCase()
  if (language && language !== book.language) payload.language = language
  return payload
}

function errorCode(failure: { message?: string; code?: string }): OwnerBookErrorCode {
  const message = failure.message ?? ''
  if (message.includes('not_owner') || failure.code === '42501' || failure.code === 'PGRST301') return 'not_owner'
  if (message.includes('book_not_found') || failure.code === 'P0002' || failure.code === 'PGRST116') return 'book_not_found'
  return 'unknown'
}

function rowOf(data: unknown): OwnerBookRow | null {
  const row = Array.isArray(data) ? data[0] : data
  return row && typeof row === 'object' ? row as OwnerBookRow : null
}

export function createOwnerBook(
  client: OwnerBookClient,
  { online = () => true }: { online?: () => boolean } = {},
): OwnerBookRepository {
  return {
    async lookup(isbn) {
      if (!online()) return { data: null, error: 'offline' }
      const normalized = normalizeOwnerIsbn(isbn)
      if (!normalized) return { data: null, error: 'book_not_found' }
      try {
        const { data, error } = await client.rpc('owner_book_for_isbn', { p_isbn: normalized })
        if (error) return { data: null, error: errorCode(error) }
        const row = rowOf(data)
        return row ? { data: ownerBookFromRow(row), error: null } : { data: null, error: 'book_not_found' }
      } catch {
        return { data: null, error: 'unknown' }
      }
    },

    async update(id, payload) {
      if (!online()) return { data: null, error: 'offline' }
      if (hasOwnerBookErrors(validateOwnerBookPayload(payload))) return { data: null, error: 'unknown' }
      try {
        const { data, error } = await client.rpc('owner_book_update', { p_book_id: id, p_payload: payload })
        if (error) return { data: null, error: errorCode(error) }
        const row = rowOf(data)
        return row ? { data: ownerBookFromRow(row), error: null } : { data: null, error: 'book_not_found' }
      } catch {
        return { data: null, error: 'unknown' }
      }
    },
  }
}
