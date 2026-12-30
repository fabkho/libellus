import { randomInt } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { BookSnapshot } from '@/data/books'
import { createLibrary } from '@/data/library'
import { createSocial, SHELF_PAGE } from '@/data/social'
import { addDays, isoDay } from '@/utils/dates'
import { signUpMember, type TestMember } from './support/member'
import { runTitle, sql, TEST_PUBLISHER, uniqueAppleId } from './support/stack'

/**
 * Her whole finished history, a page at a time (the shelf page's Stack): `memberFinished` through the
 * repository against the local stack, with real members. Her profile carries her newest twelve; the pile
 * that is her shelf must be all of them, so the pages have to walk past the twelfth in her profile's order
 * (the read's end, newest first) without repeating a row, and the read must stay behind the very same
 * guards (who may see her at all, her *Finished* switch, a hidden Book). The rules themselves are the
 * database's (supabase/tests/member_shelf_paging_test.sql).
 */

const today = isoDay()

function book(title: string): BookSnapshot {
  return {
    title: runTitle(title),
    authors: ['Ursula K. Le Guin'],
    isbn13: null,
    isbn10: null,
    pageCount: 250,
    year: 1969,
    language: 'en',
    publisher: TEST_PUBLISHER,
    description: null,
    coverUrl: 'https://example.org/cover.jpg',
    coverThumbhash: null,
    coverColors: { dominant: '#112233', secondary: '#445566' },
    source: 'apple',
    appleId: uniqueAppleId(),
    openLibraryEditionKey: null,
    openLibraryWorkKey: null,
  }
}

function required<T>(value: T | null | undefined, what: string): T {
  if (value == null) throw new Error(`Fixture failed: no ${what}`)
  return value
}

const social = (member: TestMember) => createSocial(member.client, { online: () => true })

/** She follows him and he follows her: two members who see each other. */
const connected = (a: TestMember, b: TestMember) => [
  sql(`insert into public.follows (follower_id, followee_id, accepted_at) values ($1, $2, now())`, [a.id, b.id]),
  sql(`insert into public.follows (follower_id, followee_id, accepted_at) values ($1, $2, now())`, [b.id, a.id]),
]

/** A finished read of hers, ended `back` days ago; answers the entry. */
async function finished(member: TestMember, title: string, back: number) {
  const endedOn = addDays(today, -back)
  const added = await createLibrary(member.client).addToLibrary(book(title), {
    status: 'finished',
    startedOn: addDays(endedOn, -3),
    endedOn,
  })
  expect(added.error).toBeNull()
  return required(added.data, 'entry')
}

describe('a member’s whole finished history, a page at a time', () => {
  it('walks past the twelve her profile carries, in her profile’s order and without a repeat', async () => {
    const ada = await signUpMember()
    const ben = await signUpMember()
    await connected(ada, ben)
    // Fifteen finished reads, the first the newest, so her profile stops at twelve and three live only behind the pages.
    const entries = []
    for (let i = 1; i <= 15; i++) entries.push(await finished(ada, `Read ${i}`, i))
    const newestFirst = entries.map((entry) => entry.book.title)

    // Her profile: the newest twelve, and a count of all fifteen.
    const profile = required((await social(ben).profile(ada.id)).data, 'profile')
    expect(profile.visible).toBe(true)
    if (!profile.visible) throw new Error('unreachable')
    expect(profile.finished.map((row) => row.book.title)).toEqual(newestFirst.slice(0, 12))
    expect(profile.counts.read).toBe(15)

    // Her shelf's read: all fifteen, page by page.
    const first = required((await social(ben).memberFinished(ada.id)).data, 'first page')
    expect(first).not.toBeNull()
    expect(first.total).toBe(15)
    const titles = [...first.items.map((row) => row.book.title)]
    let cursor = first.next
    let pages = 1
    while (cursor) {
      const page = required((await social(ben).memberFinished(ada.id, cursor)).data, 'page')
      expect(page).not.toBeNull()
      titles.push(...page.items.map((row) => row.book.title))
      cursor = page.next
      pages++
      expect(pages).toBeLessThan(10)
    }
    expect(titles).toEqual(newestFirst)
    expect(new Set(titles).size).toBe(15)
    // Every row carries what her profile's rows carry: the Book, the day it ended, her Rating and review.
    const firstEntry = required(entries[0], 'first entry')
    expect(first.items[0]).toMatchObject({
      book: expect.objectContaining({ id: firstEntry.book.id, title: firstEntry.book.title }),
      endedOn: addDays(today, -1),
      sessionId: expect.any(String),
      likes: 0,
      liked: false,
    })
  })

  it('pages by a page smaller than her history, and stops at the end', async () => {
    const ada = await signUpMember()
    const ben = await signUpMember()
    await connected(ada, ben)
    for (let i = 1; i <= 5; i++) await finished(ada, `Small ${i}`, i)
    const first = required((await social(ben).memberFinished(ada.id, null, 2)).data, 'first page')
    expect(first.items).toHaveLength(2)
    expect(first.total).toBe(5)
    const second = required((await social(ben).memberFinished(ada.id, first.next, 2)).data, 'second page')
    expect(second.items).toHaveLength(2)
    const third = required((await social(ben).memberFinished(ada.id, second.next)).data, 'third page')
    expect(third.items).toHaveLength(1)
    expect(third.next).toBeNull()
    expect([...first.items, ...second.items, ...third.items].map((row) => row.book.title)).toEqual([
      runTitle('Small 1'),
      runTitle('Small 2'),
      runTitle('Small 3'),
      runTitle('Small 4'),
      runTitle('Small 5'),
    ])
  })

  it('holds her page size, and clamps what a caller asks for', async () => {
    // The repository sends at most `SHELF_PAGE`; the database clamps to 150 whatever arrives.
    const ada = await signUpMember()
    const ben = await signUpMember()
    await connected(ada, ben)
    for (let i = 1; i <= 3; i++) await finished(ada, `Clamped ${i}`, i)
    expect(SHELF_PAGE).toBe(100)
    expect(required((await social(ben).memberFinished(ada.id, null, 100)).data, 'page').items).toHaveLength(3)
    // The database's own ceiling, asked past it: the same rows, never a refusal. (Her own history is not a
    // profile she may ask for — `private.reachable` wants two members — so Ben asks, as the shelf page does.)
    const many = await ben.client.rpc('member_finished', { p_member: ada.id, p_after: null, p_limit: 5000 })
    expect(many.error).toBeNull()
    expect((many.data as { items: unknown[] }).items).toHaveLength(3)
  })

  it('leaves a hidden Book out, and answers nothing with her Finished switch off', async () => {
    const ada = await signUpMember()
    const ben = await signUpMember()
    await connected(ada, ben)
    await finished(ada, 'Shown', 1)
    const hidden = await finished(ada, 'Hidden', 2)

    const library = createLibrary(ada.client)
    expect((await library.setHidden(hidden.id, true)).error).toBeNull()

    const withHidden = required((await social(ben).memberFinished(ada.id)).data, 'page with hidden')
    expect(withHidden.total).toBe(1)
    expect(withHidden.items.map((row) => row.book.title)).toEqual([runTitle('Shown')])

    // Her *Finished* switch off: the read does not happen at all (null), so the shelf page keeps its quiet state.
    expect((await social(ada).setSections({ finished: false })).error).toBeNull()
    expect((await social(ben).memberFinished(ada.id)).data).toBeNull()
    // And with no page of it either.
    expect((await social(ben).memberFinished(ada.id, null, 5)).data).toBeNull()
  })

  it('is refused to a stranger, and offline before anything is sent', async () => {
    const ada = await signUpMember()
    const stranger = await signUpMember()
    await finished(ada, 'Mine', 1)
    expect((await social(ada).setPrivate(true)).error).toBeNull()
    // Private, and nobody asked: no profile, so no history either.
    expect((await social(stranger).profile(ada.id)).data).toBeNull()
    expect((await social(stranger).memberFinished(ada.id)).data).toBeNull()

    const offline = createSocial(stranger.client, { online: () => false })
    expect(await offline.memberFinished(ada.id)).toEqual({ data: null, error: 'offline' })
  })
})

/**
 * 150 finished Books, written in one go (150 `addToLibrary` calls and 150 sign-ups' worth of round trips is minutes):
 * the Catalogue Books and their entries over SQL as the owner, the reads as the trigger accepts them. Only the read
 * under test goes through a member's client.
 */
async function finishedVolumes(member: TestMember, count: number): Promise<string[]> {
  const base = randomInt(1, 2 ** 40)
  const titles = Array.from({ length: count }, (_, i) => runTitle(`Volume ${i + 1}`))
  await sql(
    `with b as (
       insert into public.books (title, authors, source, apple_id, publisher, page_count, published_year, language)
       select t.title, array['Ursula K. Le Guin'], 'apple', '99' || lpad(($2::bigint + t.n)::text, 15, '0'), $3, 250, 1969, 'en'
         from unnest($1::text[]) with ordinality as t(title, n)
       returning id, title),
     e as (
       insert into public.library_entries (member_id, book_id, added_at)
       select $4, id, now() from b returning id, book_id)
     insert into public.reading_sessions (entry_id, started_on, ended_on, outcome)
     select e.id, $5::date - ((row_number() over (order by b.title)) + 10)::int, $5::date - (row_number() over (order by b.title))::int, 'finished'
       from e join b on b.id = e.book_id`,
    [titles, base, TEST_PUBLISHER, member.id, today],
  )
  return titles
}

describe('her shelf\'s hundred: the row on her profile, and the first page of the Stack', () => {
  it('is the first page of her finished history: 100 rows of 150, not the twelve her profile carries', async () => {
    const ada = await signUpMember()
    const ben = await signUpMember()
    await connected(ada, ben)
    await finishedVolumes(ada, 150)
    const social = createSocial(ben.client, { online: () => true })

    // Her profile still carries a glance (twelve), which is what the row drew before #623.
    const profile = required((await social.profile(ada.id)).data, 'profile')
    if (!profile.visible) throw new Error('unreachable')
    expect(profile.counts.read).toBe(150)
    expect(profile.finished).toHaveLength(12)

    // The row is fed `member_finished`'s first page: a hundred, newest first, its keyset still saying there is more.
    const first = required((await social.memberFinished(ada.id)).data, 'first page')
    expect(first).not.toBeNull()
    expect(first.total).toBe(150)
    expect(first.items).toHaveLength(100)
    expect(first.next).not.toBeNull()
    // The same hundred the page's hundred is: the newest rows of her history, not a different order.
    expect(profile.finished.map((row) => row.book.title)).toEqual(first.items.slice(0, 12).map((row) => row.book.title))
  })
})
