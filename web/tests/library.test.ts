import { describe, expect, it } from 'vitest'
import type { BookSnapshot } from '@/data/books'
import { BOOK_COLUMNS, createLibrary, LIST_BOOK_COLUMNS } from '@/data/library'
import { signUpMember } from './support/member'
import { runTitle, sql, TEST_PUBLISHER, uniqueAppleId } from './support/stack'

function need<T>(value: T | null | undefined, label = 'value'): NonNullable<T> {
  if (value == null) throw new Error(`${label} is missing`)
  return value as NonNullable<T>
}

/**
 * The Library actions through the repository, against the local stack, as
 * real signed-in members (SPEC.md, Testing). Test Books carry the run tag and
 * a fresh Apple id, so they never meet a real Catalogue Book and the teardown
 * finds them.
 */

function book(overrides: Partial<BookSnapshot> = {}): BookSnapshot {
  return {
    title: runTitle('Piranesi'),
    authors: ['Susanna Clarke'],
    isbn13: null,
    isbn10: null,
    pageCount: 272,
    year: 2020,
    language: 'en',
    publisher: TEST_PUBLISHER,
    description: 'Piranesi\'s house is no ordinary building.',
    coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Publication116/v4/2c/2e/b4/1031214040.jpg/600x900bb.jpg',
    coverThumbhash: '1QcSHQRnh493V4dIh4eXh1h4kJUI',
    coverColors: { dominant: '#2a4a6e', secondary: '#d8c8a0' },
    source: 'apple',
    appleId: uniqueAppleId(),
    openLibraryEditionKey: null,
    openLibraryWorkKey: null,
    ...overrides,
  }
}

describe('addToLibrary', () => {
  it('puts a Book from search on Want to read in one call, with its cover', async () => {
    const ida = await signUpMember()
    const library = createLibrary(ida.client)
    const piranesi = book()

    const { data: entry, error } = await library.addToLibrary(piranesi)

    expect(error).toBeNull()
    expect(entry).toMatchObject({
      status: 'want_to_read',
      book: {
        title: piranesi.title,
        authors: ['Susanna Clarke'],
        year: 2020,
        pageCount: 272,
        source: 'apple',
        appleId: piranesi.appleId,
        coverUrl: piranesi.coverUrl,
        coverThumbhash: piranesi.coverThumbhash,
        coverColors: piranesi.coverColors,
      },
    })

    const wantToRead = await library.entries('want_to_read')
    expect(wantToRead.data?.map((e) => e.id)).toContain(need(entry).id)
  })

  it('fails clearly when the member already has the Book', async () => {
    const ida = await signUpMember()
    const library = createLibrary(ida.client)
    const piranesi = book()

    await library.addToLibrary(piranesi)
    const again = await library.addToLibrary({ ...piranesi, description: 'Another snapshot' })

    expect(again).toEqual({ data: null, error: 'already_in_library' })
  })

  it('finds the Catalogue Book another member added and keeps its first snapshot', async () => {
    const ida = await signUpMember()
    const max = await signUpMember()
    const first = book({ isbn13: null })
    const { data: idas } = await createLibrary(ida.client).addToLibrary(first)

    const { data: maxs } = await createLibrary(max.client).addToLibrary({
      ...first,
      title: runTitle('Piranesi, retitled'),
      coverUrl: null,
    })

    expect(need(maxs).book.id).toBe(need(idas).book.id)
    expect(need(maxs).book.title).toBe(first.title)
    expect(need(maxs).book.coverUrl).toBe(first.coverUrl)
  })

  it('matches a Book by ISBN-13 across source ids', async () => {
    const ida = await signUpMember()
    const max = await signUpMember()
    const isbn13 = await unusedIsbn13()
    const { data: idas } = await createLibrary(ida.client).addToLibrary(book({ isbn13 }))

    const { data: maxs } = await createLibrary(max.client).addToLibrary(book({ isbn13, appleId: uniqueAppleId() }))

    expect(need(maxs).book.id).toBe(need(idas).book.id)
  })

  it('refuses a Book it could never find again', async () => {
    const ida = await signUpMember()
    const result = await createLibrary(ida.client).addToLibrary(book({ appleId: null, isbn13: null }))
    expect(result).toEqual({ data: null, error: 'book_invalid' })
  })
})

describe('the Want to read list', () => {
  it('is newest first and holds only the member\'s own entries', async () => {
    const ida = await signUpMember()
    const max = await signUpMember()
    const idas = createLibrary(ida.client)

    const older = await idas.addToLibrary(book({ title: runTitle('Older') }))
    const newer = await idas.addToLibrary(book({ title: runTitle('Newer') }))
    const maxs = await createLibrary(max.client).addToLibrary(book({ title: runTitle('Max only') }))

    const list = need((await idas.entries('want_to_read')).data).map((entry) => entry.id)
    expect(list.indexOf(need(newer.data).id)).toBeLessThan(list.indexOf(need(older.data).id))
    expect(list).not.toContain(need(maxs.data).id)
    expect((await idas.entries('reading')).data).toEqual([])
  })
})

describe('reading the Catalogue', () => {
  it('finds an added Book by its Apple id or ISBN, with the member\'s entry for it', async () => {
    const ida = await signUpMember()
    const max = await signUpMember()
    const isbn13 = await unusedIsbn13()
    const piranesi = book({ isbn13 })
    const { data: entry } = await createLibrary(ida.client).addToLibrary(piranesi)

    const maxs = createLibrary(max.client)
    expect((await maxs.catalogueBook({ appleId: need(piranesi.appleId) })).data?.id).toBe(need(entry).book.id)
    expect((await maxs.catalogueBook({ isbn13 })).data?.id).toBe(need(entry).book.id)
    expect((await maxs.book(need(entry).book.id)).data?.title).toBe(piranesi.title)
    // The Book is shared; Ida's entry for it is not.
    expect((await maxs.entryForBook(need(entry).book.id)).data).toBeNull()
    expect((await createLibrary(ida.client).entryForBook(need(entry).book.id)).data?.id).toBe(need(entry).id)
  })

  it('tells search which results are already in the Library', async () => {
    const ida = await signUpMember()
    const library = createLibrary(ida.client)
    const inLibrary = book()
    const elsewhere = uniqueAppleId()
    await library.addToLibrary(inLibrary)

    const statuses = need((await library.statusesByAppleId([need(inLibrary.appleId), elsewhere])).data)
    expect(statuses.get(need(inLibrary.appleId))?.status).toBe('want_to_read')
    expect(statuses.has(elsewhere)).toBe(false)
  })

  it('gives search the stored cover of results already in the Catalogue', async () => {
    const ida = await signUpMember()
    const max = await signUpMember()
    const catalogued = book()
    await createLibrary(ida.client).addToLibrary(catalogued)

    const covers = need((await createLibrary(max.client).catalogueByAppleId([need(catalogued.appleId), uniqueAppleId()])).data)
    expect([...covers.keys()]).toEqual([catalogued.appleId])
    expect(covers.get(need(catalogued.appleId))).toMatchObject({
      coverThumbhash: catalogued.coverThumbhash,
      coverColors: catalogued.coverColors,
    })
  })
})

/** A valid ISBN-13 no Catalogue Book has yet. */
async function unusedIsbn13(): Promise<string> {
  for (;;) {
    const body = `979${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`
    const sum = [...body].reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0)
    const isbn = `${body}${(10 - (sum % 10)) % 10}`
    const taken = await sql('select 1 from public.books where isbn13 = $1', [isbn])
    if (!taken.length) return isbn
  }
}

describe('the lists carry no description (perf F4)', () => {
  it('a Status list, an entry and the Library read leave the description out; the Book and `descriptions` have it', async () => {
    const ida = await signUpMember()
    const library = createLibrary(ida.client)
    const piranesi = book()
    const added = need((await library.addToLibrary(piranesi)).data)
    // A client never stores a description for a Catalogue Book (the check writes it, from the source): the blurb
    // is a source's, here set as the check sets it.
    await sql('update public.books set description = $2 where id = $1', [added.book.id, piranesi.description])

    expect(added.book.description).toBeNull()
    expect(need(need((await library.entries('want_to_read')).data)[0]).book.description).toBeNull()
    expect(need((await library.entryForBook(added.book.id)).data).book.description).toBeNull()
    // The same Book, from the lists, still says everything else a list shows.
    expect(need(need((await library.entries('want_to_read')).data)[0]).book).toMatchObject({ title: piranesi.title, pageCount: 272, coverColors: piranesi.coverColors })

    expect(need((await library.book(added.book.id)).data).description).toBe(piranesi.description)
    const asked = need((await library.descriptions([added.book.id, crypto.randomUUID()])).data)
    expect(asked.get(added.book.id)).toBe(piranesi.description)
    expect(asked.size).toBe(1)
  })

  it('descriptions asks in pieces, null where a Book has none', async () => {
    const ida = await signUpMember()
    const library = createLibrary(ida.client)
    const bare = need((await library.addToLibrary(book({ description: null }))).data)
    const told = need((await library.addToLibrary(book())).data)
    await sql('update public.books set description = $2 where id = $1', [told.book.id, book().description])
    const ids = [bare.book.id, told.book.id, ...Array.from({ length: 90 }, () => crypto.randomUUID())]
    const asked = need((await library.descriptions(ids)).data)
    expect(asked.get(bare.book.id)).toBeNull()
    expect(asked.get(told.book.id)).toBe(book().description)
    expect(await library.descriptions([])).toEqual({ data: new Map(), error: null })
  })

  it('LIST_BOOK_COLUMNS names every column of books but the description (and the owner and the check columns, which no screen reads)', async () => {
    const columns = await sql<{ column_name: string }>(
      "select column_name from information_schema.columns where table_schema = 'public' and table_name = 'books'",
    )
    const listed = LIST_BOOK_COLUMNS.split(', ').filter((name) => !name.includes(':'))
    expect(columns.map((row) => row.column_name).filter((name) => !['description', 'owner_id', 'checked_at', 'check_failed', 'check_unknown', 'owner_edited_fields', 'publisher_verified'].includes(name)).sort()).toEqual([...listed].sort())
    // …and the embeds it carries, named one by one: the cached Goodreads rating (#69) and the year the work was first
    // published, which the Book page's hero shows (utils/publishedYear.ts, BOOK_COLUMNS carries the same two).
    const embeds = LIST_BOOK_COLUMNS.split(', ').filter((name) => name.includes(':'))
    expect(embeds).toEqual(['goodreads:goodreads_rating(*)', 'works:book_works(work:works(first_year))'])
    expect(BOOK_COLUMNS.endsWith(embeds.join(', '))).toBe(true)
  })
})
