import { describe, expect, it } from 'vitest'
import type { BookSnapshot } from '@/data/books'
import { createCollections, isValidName, normaliseName, sortByEdited } from '@/data/collections'
import { createLibrary } from '@/data/library'
import { signUpMember } from './support/member'
import { runTitle, TEST_PUBLISHER, uniqueAppleId } from './support/stack'

function need<T>(value: T | null | undefined, label = 'value'): NonNullable<T> {
  if (value == null) throw new Error(`${label} is missing`)
  return value as NonNullable<T>
}

/**
 * Collections through the repository, against the local stack, as real
 * signed-in members (issue #14). Test Books carry the run tag and a fresh
 * Apple id, so they never meet a real Catalogue Book and the teardown finds
 * them; a member's Collections go with her.
 */

function book(title: string, overrides: Partial<BookSnapshot> = {}): BookSnapshot {
  return {
    title: runTitle(title),
    authors: ['Ursula K. Le Guin'],
    isbn13: null,
    isbn10: null,
    pageCount: 304,
    year: 1969,
    language: 'en',
    publisher: TEST_PUBLISHER,
    description: null,
    coverUrl: `https://is1-ssl.mzstatic.com/image/thumb/${title.replace(/\W/g, '')}/600x900bb.jpg`,
    coverThumbhash: null,
    coverColors: null,
    source: 'apple',
    appleId: uniqueAppleId(),
    openLibraryEditionKey: null,
    openLibraryWorkKey: null,
    ...overrides,
  }
}

describe('names', () => {
  it('are kept trimmed, with inner runs of spaces collapsed, up to 80 characters', () => {
    expect(normaliseName('  Gifts   for\tMum ')).toBe('Gifts for Mum')
    expect(isValidName('Sci-fi')).toBe(true)
    expect(isValidName('   ')).toBe(false)
    expect(isValidName('x'.repeat(80))).toBe(true)
    expect(isValidName('x'.repeat(81))).toBe(false)
  })
})

describe('create, rename, delete', () => {
  it('creates Collections, the newest first on her list, one per name', async () => {
    const ida = await signUpMember()
    const collections = createCollections(ida.client)

    const scifi = await collections.create('  Sci-fi ')
    expect(scifi.error).toBeNull()
    expect(scifi.data).toMatchObject({ name: 'Sci-fi', count: 0, covers: [] })
    const gifts = await collections.create('Gifts')

    const list = need((await collections.list()).data)
    // Last edited first: a new Collection is edited when it is made.
    expect(list.map((c) => c.name)).toEqual(['Gifts', 'Sci-fi'])
    expect(need(list[0]).id).toBe(need(gifts.data).id)
    expect(need(list[1]).id).toBe(need(scifi.data).id)

    expect((await collections.create('SCI-FI')).error).toBe('name_taken')
    expect((await collections.create('  ')).error).toBe('name_invalid')
    expect((await collections.create('x'.repeat(81))).error).toBe('name_invalid')
  })

  it('renames a Collection, not onto another of her names', async () => {
    const ida = await signUpMember()
    const collections = createCollections(ida.client)
    const scifi = need((await collections.create('Sci-fi')).data)
    await collections.create('Gifts')

    const renamed = await collections.rename(scifi.id, 'Science fiction')
    expect(renamed.data?.name).toBe('Science fiction')
    expect((await collections.get(scifi.id)).data?.name).toBe('Science fiction')
    expect((await collections.rename(scifi.id, 'gifts')).error).toBe('name_taken')
    expect((await collections.rename(scifi.id, ' ')).error).toBe('name_invalid')
  })

  it('deletes a Collection and never the Books on it', async () => {
    const ida = await signUpMember()
    const collections = createCollections(ida.client)
    const library = createLibrary(ida.client)
    const gifts = need((await collections.create('Gifts')).data)
    const entry = need((await collections.addEntry(gifts.id, book('The Dispossessed'))).data)

    expect((await collections.delete(gifts.id)).error).toBeNull()

    expect((await collections.list()).data).toEqual([])
    expect((await collections.get(gifts.id)).data).toBeNull()
    expect((await library.entryForBook(entry.book.id)).data?.id).toBe(entry.id)
    expect((await collections.delete(gifts.id)).error).toBe('collection_missing')
  })
})

describe('the list is last edited first', () => {
  it('moves a Collection to the top when it is renamed, or a Book is put on it, taken off it or moved within it', async () => {
    const ida = await signUpMember()
    const collections = createCollections(ida.client)
    const library = createLibrary(ida.client)
    const first = need((await collections.create('First')).data)
    const second = need((await collections.create('Second')).data)
    const third = need((await collections.create('Third')).data)
    const names = async () => need((await collections.list()).data).map((c) => c.name)
    expect(await names()).toEqual(['Third', 'Second', 'First'])

    await collections.rename(first.id, 'First, renamed')
    expect(await names()).toEqual(['First, renamed', 'Third', 'Second'])

    const one = need((await library.addToLibrary(book('Tehanu'))).data)
    const two = need((await library.addToLibrary(book('The Farthest Shore'))).data)
    await collections.addEntry(second.id, one.book)
    expect(await names()).toEqual(['Second', 'First, renamed', 'Third'])

    await collections.addEntry(third.id, one.book)
    await collections.addEntry(third.id, two.book)
    await collections.addEntry(second.id, two.book)
    expect(await names()).toEqual(['Second', 'Third', 'First, renamed'])

    await collections.reorder(third.id, [two.id, one.id])
    expect(await names()).toEqual(['Third', 'Second', 'First, renamed'])

    await collections.removeEntry(second.id, one.id)
    expect(await names()).toEqual(['Second', 'Third', 'First, renamed'])

    // Reading one Collection (or its page) edits nothing.
    await collections.get(first.id)
    expect(await names()).toEqual(['Second', 'Third', 'First, renamed'])
    const times = need((await collections.list()).data).map((c) => Date.parse(c.updatedAt))
    expect(times).toEqual([...times].sort((a, b) => b - a))
  })
})

describe('sortByEdited', () => {
  const c = (id: string, name: string, updatedAt: string) => ({ id, name, updatedAt })

  it('puts the latest edit first', () => {
    const sorted = sortByEdited([c('a', 'A', '2026-10-01T10:00:00Z'), c('b', 'B', '2026-10-03T10:00:00Z'), c('c', 'C', '2026-10-02T10:00:00Z')])
    expect(sorted.map((x) => x.id)).toEqual(['b', 'c', 'a'])
  })

  it('breaks a tie by name, in any case, then by id, whatever order the rows come in', () => {
    const at = '2026-10-01T10:00:00Z'
    const rows = [c('3', 'sci-fi', at), c('1', 'Gifts', at), c('2', 'Sci-Fi', at), c('4', 'Äpfel', at)]
    const expected = sortByEdited(rows).map((x) => x.id)
    expect(expected).toEqual(['4', '1', '2', '3'])
    expect(sortByEdited([...rows].reverse()).map((x) => x.id)).toEqual(expected)
    expect(sortByEdited([need(rows[2]), need(rows[0]), need(rows[3]), need(rows[1])]).map((x) => x.id)).toEqual(expected)
  })

  it('compares instants, not strings (offsets and fractions)', () => {
    const sorted = sortByEdited([c('a', 'A', '2026-10-01T12:00:00+02:00'), c('b', 'B', '2026-10-01T09:00:00.500000+00:00')])
    expect(sorted.map((x) => x.id)).toEqual(['a', 'b'])
  })

  it('returns a new array and leaves the input alone', () => {
    const input = [c('a', 'A', '2026-10-01T10:00:00Z'), c('b', 'B', '2026-10-02T10:00:00Z')]
    const copy = [...input]
    expect(sortByEdited(input)).not.toBe(input)
    expect(input).toEqual(copy)
  })
})

describe('addEntry', () => {
  it('puts a Book from search that is not in her Library on Want to read, in the same call', async () => {
    const ida = await signUpMember()
    const collections = createCollections(ida.client)
    const library = createLibrary(ida.client)
    const scifi = need((await collections.create('Sci-fi')).data)
    const leftHand = book('The Left Hand of Darkness')

    const { data: entry, error } = await collections.addEntry(scifi.id, leftHand)

    expect(error).toBeNull()
    expect(entry).toMatchObject({ status: 'want_to_read', book: { title: leftHand.title, appleId: leftHand.appleId } })
    expect(need((await library.entries('want_to_read')).data).map((e) => e.id)).toContain(need(entry).id)
    expect(need((await collections.get(scifi.id)).data).entries.map((e) => e.id)).toEqual([need(entry).id])
  })

  it('takes a Book already in her Library by its id, without a second entry', async () => {
    const ida = await signUpMember()
    const collections = createCollections(ida.client)
    const library = createLibrary(ida.client)
    const added = need((await library.addToLibrary(book('Lathe of Heaven'))).data)
    const scifi = need((await collections.create('Sci-fi')).data)
    const favourites = need((await collections.create('Favourites')).data)

    const onScifi = await collections.addEntry(scifi.id, added.book)
    const onFavourites = await collections.addEntry(favourites.id, added.book)

    expect(onScifi.data?.id).toBe(added.id)
    expect(onFavourites.data?.id).toBe(added.id)
    expect(need((await library.entries('want_to_read')).data).filter((e) => e.book.id === added.book.id)).toHaveLength(1)
    // Non-exclusive: the entry is on both.
    expect(new Set((await collections.memberships(added.id)).data)).toEqual(new Set([scifi.id, favourites.id]))
  })

  it('takes a search result already in her Library as the same entry', async () => {
    const ida = await signUpMember()
    const collections = createCollections(ida.client)
    const snapshot = book('Rocannon\'s World')
    const added = need((await createLibrary(ida.client).addToLibrary(snapshot)).data)
    const scifi = need((await collections.create('Sci-fi')).data)

    expect((await collections.addEntry(scifi.id, snapshot)).data?.id).toBe(added.id)
  })

  it('refuses the same Book twice on one Collection', async () => {
    const ida = await signUpMember()
    const collections = createCollections(ida.client)
    const scifi = need((await collections.create('Sci-fi')).data)
    const snapshot = book('Planet of Exile')
    await collections.addEntry(scifi.id, snapshot)

    expect((await collections.addEntry(scifi.id, snapshot)).error).toBe('already_in_collection')
  })

  it('refuses a Book that cannot enter the Catalogue, and a Collection that is not there', async () => {
    const ida = await signUpMember()
    const collections = createCollections(ida.client)
    const scifi = need((await collections.create('Sci-fi')).data)

    expect((await collections.addEntry(scifi.id, book('Nothing', { appleId: null }))).error).toBe('book_invalid')
    await collections.delete(scifi.id)
    expect((await collections.addEntry(scifi.id, book('City of Illusions'))).error).toBe('collection_missing')
  })
})

describe('the list and one Collection', () => {
  it('shows each Collection with its size and the covers of its first four, in her order', async () => {
    const ida = await signUpMember()
    const collections = createCollections(ida.client)
    const scifi = need((await collections.create('Sci-fi')).data)
    const titles = ['One', 'Two', 'Three', 'Four', 'Five'].map((t) => runTitle(t))
    const entries = []
    for (const title of titles) {
      entries.push(need((await collections.addEntry(scifi.id, book(title, { title }))).data))
    }
    // The last one first: the mosaic follows her order, not the order added.
    await collections.reorder(scifi.id, [need(entries[4]).id, ...entries.slice(0, 4).map((e) => e.id)])

    const [summary] = need((await collections.list()).data)
    expect(summary).toMatchObject({ id: scifi.id, name: 'Sci-fi', count: 5 })
    expect(need(summary).covers.map((b) => b.title)).toEqual([titles[4], titles[0], titles[1], titles[2]])
    expect(need(need(summary).covers[0]).coverUrl).toBe(need(entries[4]).book.coverUrl)
  })

  it('reads one Collection with its entries and their Books', async () => {
    const ida = await signUpMember()
    const collections = createCollections(ida.client)
    const scifi = need((await collections.create('Sci-fi')).data)
    const entry = need((await collections.addEntry(scifi.id, book('The Word for World Is Forest'))).data)

    const read = need((await collections.get(scifi.id)).data)
    expect(read).toMatchObject({ id: scifi.id, name: 'Sci-fi' })
    expect(read.entries).toEqual([entry])
    expect((await collections.get('not-a-uuid')).data).toBeNull()
  })

  it('reads when each entry was put on the Collection, which is not when it joined the Library', async () => {
    const ida = await signUpMember()
    const collections = createCollections(ida.client)
    const library = createLibrary(ida.client)
    const scifi = need((await collections.create('Sci-fi')).data)
    const first = need((await collections.addEntry(scifi.id, book('Always Coming Home'))).data)
    // In the Library before it is on the Collection: its Library time is earlier than its Collection time.
    const owned = need((await library.addToLibrary(book('The Dispossessed'))).data)
    await new Promise((resolve) => setTimeout(resolve, 20))
    const second = need((await collections.addEntry(scifi.id, owned.book)).data)

    const read = need((await collections.get(scifi.id)).data)
    expect(Object.keys(need(read.addedAt)).sort()).toEqual([first.id, second.id].sort())
    const stamp = (id: string) => Date.parse(need(need(read.addedAt)[id]))
    expect(stamp(second.id)).toBeGreaterThan(stamp(first.id))
    expect(stamp(second.id)).toBeGreaterThan(Date.parse(owned.addedAt))
    // Reordering moves the Book, not the time it was put on.
    await collections.reorder(scifi.id, [second.id, first.id])
    const moved = need((await collections.get(scifi.id)).data)
    expect(moved.entries.map((e) => e.id)).toEqual([second.id, first.id])
    expect(moved.addedAt).toEqual(read.addedAt)
  })
})

describe('removeEntry and reorder', () => {
  it('takes an entry off a Collection; it stays in the Library and on her others', async () => {
    const ida = await signUpMember()
    const collections = createCollections(ida.client)
    const library = createLibrary(ida.client)
    const scifi = need((await collections.create('Sci-fi')).data)
    const gifts = need((await collections.create('Gifts')).data)
    const entry = need((await collections.addEntry(scifi.id, book('Malafrena'))).data)
    await collections.addEntry(gifts.id, entry.book)

    expect((await collections.removeEntry(scifi.id, entry.id)).error).toBeNull()

    expect(need((await collections.get(scifi.id)).data).entries).toEqual([])
    expect((await collections.memberships(entry.id)).data).toEqual([gifts.id])
    expect((await library.entryForBook(entry.book.id)).data?.id).toBe(entry.id)
    expect((await collections.removeEntry(scifi.id, entry.id)).error).toBe('not_in_collection')
  })

  it('keeps the order she gives, and refuses one that is out of date', async () => {
    const ida = await signUpMember()
    const collections = createCollections(ida.client)
    const scifi = need((await collections.create('Sci-fi')).data)
    const a = need((await collections.addEntry(scifi.id, book('A'))).data)
    const b = need((await collections.addEntry(scifi.id, book('B'))).data)
    const c = need((await collections.addEntry(scifi.id, book('C'))).data)
    const order = async () => need((await collections.get(scifi.id)).data).entries.map((e) => e.id)
    expect(await order()).toEqual([a.id, b.id, c.id])

    expect((await collections.reorder(scifi.id, [c.id, a.id, b.id])).error).toBeNull()
    expect(await order()).toEqual([c.id, a.id, b.id])

    // Something was added elsewhere since: the old list no longer fits.
    const d = need((await collections.addEntry(scifi.id, book('D'))).data)
    expect((await collections.reorder(scifi.id, [a.id, b.id, c.id])).error).toBe('order_mismatch')
    expect(await order()).toEqual([c.id, a.id, b.id, d.id])
  })
})

describe('restoreEntry and captured positions', () => {
  it('returns each entry\'s position and restores a removed entry at its exact gap, idempotently', async () => {
    const ida = await signUpMember()
    const collections = createCollections(ida.client)
    const shelf = need((await collections.create('Sci-fi')).data)
    const a = need((await collections.addEntry(shelf.id, book('A'))).data)
    const b = need((await collections.addEntry(shelf.id, book('B'))).data)
    const c = need((await collections.addEntry(shelf.id, book('C'))).data)

    const initial = need((await collections.get(shelf.id)).data)
    expect(initial.positions).toEqual({ [a.id]: 1, [b.id]: 2, [c.id]: 3 })

    await collections.removeEntry(shelf.id, b.id)
    const gap = need((await collections.get(shelf.id)).data)
    expect(gap.entries.map((entry) => entry.id)).toEqual([a.id, c.id])
    expect(gap.positions).toEqual({ [a.id]: 1, [c.id]: 3 })
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect((await collections.restoreEntry(shelf.id, b.id, 2)).error).toBeNull()
    const restored = need((await collections.get(shelf.id)).data)
    expect(restored.entries.map((entry) => entry.id)).toEqual([a.id, b.id, c.id])
    expect(restored.positions).toEqual({ [a.id]: 1, [b.id]: 2, [c.id]: 3 })
    expect(Date.parse(restored.updatedAt)).toBeGreaterThan(Date.parse(gap.updatedAt))
    const listed = need((await collections.list()).data)[0]
    expect(listed).toMatchObject({ count: 3 })
    expect(listed?.covers.map((cover) => cover.title)).toEqual([a.book.title, b.book.title, c.book.title])

    const again = await collections.restoreEntry(shelf.id, b.id, 2)
    expect(again).toEqual({ data: { position: 2 }, error: null })
    expect(need((await collections.get(shelf.id)).data).entries.map((entry) => entry.id)).toEqual([a.id, b.id, c.id])

    expect((await collections.reorder(shelf.id, [c.id, a.id, b.id])).error).toBeNull()
    expect(need((await collections.get(shelf.id)).data).positions).toEqual({ [c.id]: 1, [a.id]: 2, [b.id]: 3 })
  })

  it('maps occupied, out-of-range, missing entry and missing collection refusals', async () => {
    const ida = await signUpMember()
    const collections = createCollections(ida.client)
    const shelf = need((await collections.create('Sci-fi')).data)
    const a = need((await collections.addEntry(shelf.id, book('A'))).data)
    const b = need((await collections.addEntry(shelf.id, book('B'))).data)
    await collections.addEntry(shelf.id, book('C'))
    await collections.removeEntry(shelf.id, b.id)

    expect((await collections.restoreEntry(shelf.id, b.id, 3)).error).toBe('position_taken')
    expect((await collections.restoreEntry(shelf.id, b.id, 0)).error).toBe('position_invalid')
    expect((await collections.restoreEntry(shelf.id, b.id, 5)).error).toBe('position_invalid')
    expect((await collections.restoreEntry(shelf.id, '00000000-0000-4000-8000-0000000000ff', 2)).error).toBe('entry_missing')
    expect((await collections.restoreEntry('00000000-0000-4000-8000-0000000000ee', b.id, 2)).error).toBe('collection_missing')
    expect((await collections.restoreEntry(shelf.id, b.id, 2)).error).toBeNull()
    expect((await collections.get(shelf.id)).data?.entries.map((entry) => entry.id)).toEqual([a.id, b.id, expect.any(String)])
  })
})

describe('privacy', () => {
  it('keeps a member\'s Collections to herself', async () => {
    const ida = await signUpMember()
    const max = await signUpMember()
    const idas = createCollections(ida.client)
    const maxs = createCollections(max.client)
    const scifi = need((await idas.create('Sci-fi')).data)
    const entry = need((await idas.addEntry(scifi.id, book('The Telling'))).data)

    expect((await maxs.list()).data).toEqual([])
    expect((await maxs.get(scifi.id)).data).toBeNull()
    expect((await maxs.memberships(entry.id)).data).toEqual([])
    expect((await maxs.rename(scifi.id, 'Mine')).error).toBe('collection_missing')
    expect((await maxs.addEntry(scifi.id, book('Four Ways to Forgiveness'))).error).toBe('collection_missing')
    expect((await maxs.removeEntry(scifi.id, entry.id)).error).toBe('collection_missing')
    expect((await maxs.reorder(scifi.id, [entry.id])).error).toBe('collection_missing')
    expect((await maxs.delete(scifi.id)).error).toBe('collection_missing')
    // Names are per member.
    expect((await maxs.create('Sci-fi')).error).toBeNull()
    expect((await idas.get(scifi.id)).data?.entries.map((e) => e.id)).toEqual([entry.id])
  })
})
