import { describe, expect, it } from 'vitest'
import type { BookSnapshot } from '@/data/books'
import { createLibrary, mapLibraryError } from '@/data/library'
import { createMemberStats } from '@/data/memberStats'
import { createSocial } from '@/data/social'
import { isoDay } from '@/utils/dates'
import { signUpMember, type TestMember } from './support/member'
import { runTitle, sql, TEST_PUBLISHER, uniqueAppleId } from './support/stack'

const defined = <T>(value: T | null | undefined, what = 'expected a value'): T => {
  if (value == null) throw new Error(what)
  return value
}

/**
 * The checked Catalogue through the repositories against the social stack (social v2a contract §5): a
 * client never stores a description for a Catalogue Book (only the check writes it, from the source), so
 * `books.description` stays readable; a Book the check could not confirm reaches another member as
 * "unverified" (nothing a member sent); the day's limit of new Catalogue Books is a named refusal the add
 * maps to its error line.
 */

function book(title: string, overrides: Partial<BookSnapshot> = {}): BookSnapshot {
  return {
    title: runTitle(title),
    authors: ['An Author'],
    isbn13: null,
    isbn10: null,
    pageCount: 200,
    year: 2001,
    language: 'en',
    publisher: TEST_PUBLISHER,
    description: `Blurb of ${title}`,
    coverUrl: 'https://example.org/cover.jpg',
    coverThumbhash: null,
    coverColors: null,
    source: 'apple',
    appleId: uniqueAppleId(),
    openLibraryEditionKey: null,
    openLibraryWorkKey: null,
    ...overrides,
  }
}

async function adds(member: TestMember, snapshot: BookSnapshot, status: 'want_to_read' | 'finished' = 'want_to_read') {
  const result = await createLibrary(member.client).addToLibrary(
    snapshot,
    status === 'finished' ? { status, startedOn: isoDay(), endedOn: isoDay() } : { status },
  )
  expect(result.error).toBeNull()
  return defined(result.data)
}

describe('a description is source text', () => {
  it('a client\'s description is not stored for a Catalogue Book; the check writes the source\'s', async () => {
    const ada = await signUpMember()
    const ben = await signUpMember()
    const entry = await adds(ada, book('Planter'))
    const adaLibrary = createLibrary(ada.client)

    // What she sent (a blurb of her own) is not kept: the row, her own entry and the Book page have none yet.
    expect(entry.book.description).toBeNull()
    expect((await adaLibrary.book(entry.book.id)).data?.description).toBeNull()
    const stored = await ada.client.from('books').select('description').eq('id', entry.book.id).single()
    expect(stored.data?.description).toBeNull()

    // The server's check read it: the source's text, for everyone.
    await sql('select public.catalogue_check_save($1, $2::jsonb)', [
      entry.book.id,
      JSON.stringify({ title: entry.book.title, description: 'What the source says.' }),
    ])
    expect((await adaLibrary.book(entry.book.id)).data?.description).toBe('What the source says.')
    expect((await createLibrary(ben.client).book(entry.book.id)).data?.description).toBe('What the source says.')

    // A miss clears it again.
    const other = await adds(ada, book('Missed'))
    await sql('update public.books set description = $2 where id = $1', [other.book.id, 'A legacy client blurb'])
    await sql('select public.catalogue_check_miss($1)', [other.book.id])
    expect((await adaLibrary.book(other.book.id)).data?.description).toBeNull()
  })

  it('the Book page\'s and the lists\' description reads (`descriptions`, `book`) see only source text, and no failed Book she does not hold', async () => {
    const ada = await signUpMember()
    const ben = await signUpMember()
    const sent = await adds(ada, book('Described'))
    const failed = await adds(ada, book('Described Failed'))
    const adaLibrary = createLibrary(ada.client)
    const benLibrary = createLibrary(ben.client)

    // A client's blurb never lands (the add stores none): the reads answer null until the check writes the source's.
    expect(defined((await adaLibrary.descriptions([sent.book.id])).data).get(sent.book.id)).toBeNull()
    await sql('select public.catalogue_check_save($1, $2::jsonb)', [sent.book.id, JSON.stringify({ title: sent.book.title, description: 'Source text.' })])
    expect(defined((await adaLibrary.descriptions([sent.book.id])).data).get(sent.book.id)).toBe('Source text.')
    expect(defined((await benLibrary.descriptions([sent.book.id])).data).get(sent.book.id)).toBe('Source text.')

    // A failed Book: its row is hers alone (books_readable), so Ben's read finds nothing, not even a null.
    await sql('select public.catalogue_check_mismatch($1)', [failed.book.id])
    expect(defined((await benLibrary.descriptions([failed.book.id])).data).has(failed.book.id)).toBe(false)
    expect((await benLibrary.book(failed.book.id)).data).toBeNull()
    expect(defined((await adaLibrary.descriptions([failed.book.id])).data).get(failed.book.id)).toBeNull()
  })

  it('the catalogue search hands a failed Book to nobody who does not have it', async () => {
    const ada = await signUpMember()
    const ben = await signUpMember()
    const pending = await adds(ada, book('Searchable Pending'))
    const failed = await adds(ada, book('Searchable Failed'))
    await sql('select public.catalogue_check_mismatch($1)', [failed.book.id])

    const search = async (member: TestMember, text: string) => {
      const result = await member.client.rpc('search_books', { p_query: runTitle(text), p_limit: 10 })
      expect(result.error).toBeNull()
      return result.data as { id: string }[]
    }
    expect((await search(ben, 'Searchable Pending')).map((row) => row.id)).toEqual([pending.book.id])
    expect(await search(ben, 'Searchable Failed')).toEqual([])
    expect((await search(ada, 'Searchable Failed')).map((row) => row.id)).toEqual([failed.book.id])

    // The table too (GET /rest/v1/books): a stranger reads nothing of a failed Book, the member who holds it reads her row.
    const stranger = await ben.client.from('books').select('id, title').eq('id', failed.book.id)
    expect(stranger.data).toEqual([])
    expect((await ben.client.from('books').select('id').eq('check_failed', true).eq('id', failed.book.id)).data).toEqual([])
    expect((await ben.client.from('books').select('id').ilike('title', failed.book.title)).data).toEqual([])
    expect(defined((await ben.client.from('books').select('id').eq('check_failed', true).limit(50)).data).map((row) => row.id)).not.toContain(failed.book.id)
    expect((await ben.client.from('books').select('id').eq('id', pending.book.id)).data).toHaveLength(1)
    const holder = await ada.client.from('books').select('id, title').eq('id', failed.book.id)
    expect(holder.data).toEqual([{ id: failed.book.id, title: failed.book.title }])
    // Her own Library's read of it, and the Book page's.
    const held = defined((await createLibrary(ada.client).entries('want_to_read')).data).find((entry) => entry.book.id === failed.book.id)
    expect(held?.book.title).toBe(failed.book.title)
    expect((await createLibrary(ada.client).book(failed.book.id)).data?.title).toBe(failed.book.title)
    expect((await createLibrary(ben.client).book(failed.book.id)).data).toBeNull()
  })

  it('a miss is no failure: the Book is unknown, and others read it as stored, without a description', async () => {
    const ada = await signUpMember()
    const ben = await signUpMember()
    const entry = await adds(ada, book('Import Only'))
    await sql('update public.books set description = $2 where id = $1', [entry.book.id, 'a legacy blurb'])
    await sql('select public.catalogue_check_miss($1)', [entry.book.id])
    const seen = defined((await createLibrary(ben.client).book(entry.book.id)).data)
    expect(seen).toMatchObject({ title: entry.book.title, description: null })
    const row = await sql<{ check_failed: boolean; check_unknown: boolean }>('select check_failed, check_unknown from public.books where id = $1', [entry.book.id])
    expect(row[0]).toEqual({ check_failed: false, check_unknown: true })
  })
})

describe('a Book the check could not confirm', () => {
  it('reaches a follower as unverified in her record, and shown as the one string', async () => {
    const ada = await signUpMember()
    const entry = await adds(ada, book('Planted'), 'finished')
    await sql('select public.catalogue_check_mismatch($1)', [entry.book.id])
    const ben = await signUpMember()
    // Her account is private for this check: Ben asks, she accepts.
    expect((await ada.client.rpc('set_private', { p_private: true })).error).toBeNull()
    const mine = await ada.client.rpc('my_social')
    expect((await ben.client.rpc('follow_target', { p_token: mine.data.link })).error).toBeNull()
    expect((await ben.client.rpc('follow', { p_member: ada.id })).error).toBeNull()
    expect((await ada.client.rpc('answer_request', { p_member: ben.id, p_accept: true })).error).toBeNull()

    const record = defined((await createMemberStats(ben.client, { outside: () => 'Outside the catalogue' }).record(ada.id)).data)
    expect(record.reads).toHaveLength(1)
    const shown = defined(record.reads[0]).book
    expect(shown.unverified).toBe(true)
    expect(shown.title).toBe('Outside the catalogue')
    expect([shown.authors, shown.coverUrl, shown.description, shown.isbn13, shown.appleId]).toEqual([[], null, null, null, null])

    const profile = defined((await createSocial(ben.client).profile(ada.id)).data)
    expect(profile.visible && defined(profile.finished[0]).book).toMatchObject({ unverified: true, title: '', authors: [], coverUrl: null })

    // Hers, she reads as she added it.
    const own = (await createMemberStats(ada.client).record(ada.id)).data
    expect(own).toBeNull()
    expect((await createLibrary(ada.client).book(entry.book.id)).data).toMatchObject({ title: entry.book.title, description: null })
  })
})

describe('the day\'s limit of new Catalogue Books', () => {
  it('is a named refusal (429) the add maps to its error line; a Book that is in the Catalogue already is no new one', async () => {
    expect(mapLibraryError({ message: 'catalogue_limit', code: 'PT429' })).toBe('catalogue_limit')

    const ada = await signUpMember()
    const ben = await signUpMember()
    const there = await adds(ben, book('Already There'))
    // Her day is spent (the count is the database's own; 200 adds would only fill the Catalogue).
    await sql('insert into private.catalogue_additions (member_id, day, n) values ($1, current_date, 200)', [ada.id])

    const library = createLibrary(ada.client)
    const refused = await library.addToLibrary(book('One Too Many'), { status: 'want_to_read' })
    expect(refused).toEqual({ data: null, error: 'catalogue_limit' })
    expect((await library.entries('want_to_read')).data).toEqual([])

    const shared = await library.addToLibrary(book('Already There', { appleId: there.book.appleId }), { status: 'want_to_read' })
    expect(shared.error).toBeNull()
    expect(shared.data?.book.id).toBe(there.book.id)
  })
})
