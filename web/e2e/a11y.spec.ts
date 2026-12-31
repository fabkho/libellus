import { expect, type Page } from '@playwright/test'
import type { BookSnapshot } from '../app/data/books'
import { createLibrary } from '../app/data/library'
import { addDays, isoDay } from '../app/utils/dates'
import { signUpMember } from '../tests/support/member'
import { befriend, makeChapters, notesOf, sharedBook, shelveBook, writeNote } from '../tests/support/notes'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { emailCooldown, readMailedCode, runTitle, sql, TEST_PUBLISHER, uniqueAppleId } from '../tests/support/stack'
import { test } from './fixtures'
import { seedHome } from './bookOpenSeed'
import { endFromBook, expectAccessible, goto, openProfile, openSettings, recordedApple, signedIn, untilStill } from './support'
import { seedFeatureIntroSeen } from './support/feature-intro'

/**
 * Accessibility (docs/ACCESSIBILITY.md): axe-core over the screens and sheets of the critical paths (the way in, Home and the search, a Book with Start, Update progress, Finish and Add, the Library, the Profile and Settings), in the dark room and in the light one (`expectAccessible` scans both; the design's own room is dark, so a test starts there), on a phone (412 × 915, the Pixel the Android checks use).
 * The ebook reader, in its three rooms, is scanned in e2e/reader.spec.ts (it needs Chromium). A serious or critical violation fails the flow; the moderate and minor ones are printed, not failed (the DevTools' Nuxt a11y tab shows them while developing). The scan is `expectAccessible` (e2e/support.ts); a violation that is known and cannot be fixed here goes in its ALLOWED with the reason, never by turning a rule off for a whole screen. The public reading page, its Book cards and the waitlist form are scanned in e2e/reading-page.spec.ts.
 */

function book(title: string, author: string, pages: number | null): BookSnapshot {
  return {
    title: runTitle(title),
    authors: [author],
    isbn13: null,
    isbn10: null,
    pageCount: pages,
    year: 1965,
    language: 'en',
    publisher: TEST_PUBLISHER,
    description: 'A book written for the accessibility flow, with a description long enough to be a paragraph.',
    coverUrl: null,
    coverThumbhash: null,
    coverColors: null,
    source: 'apple',
    appleId: uniqueAppleId(),
    openLibraryEditionKey: null,
    openLibraryWorkKey: null,
  }
}

/**
 * A linked author with her works (#167): the Book page's "More from the author". The Books are hers; the
 * works are the Books' own and some more she has, each with an edition to open. Named with the run tag,
 * so the sweep finds them (tests/support/stack.ts).
 */
async function linkedAuthor(name: string, books: { book: { id: string; title: string } }[], more: string[]) {
  const key = (suffix: 'A' | 'W') => `OL${Math.floor(1_000_000 + Math.random() * 9_000_000)}${suffix}`
  const [author] = await sql<{ id: string }>(
    `insert into public.authors (openlibrary_key, name, birth_date, birth_precision, summaries, fetched_at, works_fetched_at)
     values ($1, $2, '1929-10-21', 11, $3::jsonb, now(), now()) returning id`,
    [key('A'), runTitle(name), JSON.stringify({ en: { text: 'An American author of novels, short stories, poetry and essays, best known for her science fiction and fantasy.', title: name, url: 'https://en.wikipedia.org/wiki/Ursula_K._Le_Guin' } })],
  )
  const work = async (title: string, bookId?: string) => {
    const isbn13 = `978${Math.floor(1_000_000_000 + Math.random() * 8_999_999_999)}`.slice(0, 13)
    const edition = bookId ? {} : { en: { title, isbn13, openlibrary_edition_key: null, cover_url: null } }
    const [w] = await sql<{ id: string }>(
      `insert into public.works (openlibrary_key, title, first_year, kind, editions, fetched_at) values ($1, $2, 1966, 'novel', $3::jsonb, now()) returning id`,
      [key('W'), title, JSON.stringify(edition)],
    )
    await sql('insert into public.work_authors (work_id, author_id, position) values ($1, $2, 1)', [must(w).id, must(author).id])
    if (bookId) await sql(`insert into public.book_works (book_id, work_id, matched_by) values ($1, $2, 'title')`, [bookId, must(w).id])
  }
  for (const entry of books) {
    await work(entry.book.title, entry.book.id)
    await sql('insert into public.book_authors (book_id, position, author_id) values ($1, 1, $2)', [entry.book.id, must(author).id])
  }
  for (const title of more) await work(runTitle(title))
}

/** A Library with something in every state: three reads finished (one this year, one unrated), one abandoned, one being read with a day of progress, one wanted. */
async function seed(page: Page, client: Parameters<typeof createLibrary>[0]) {
  const library = createLibrary(client)
  const add = async (snapshot: BookSnapshot, reads: [string, string, number | null, ('finished' | 'abandoned')?][]) => {
    const entry = must((await library.addToLibrary(snapshot)).data)
    for (const [started, ended, rating, outcome = 'finished'] of reads) {
      await sql('insert into public.reading_sessions (entry_id, started_on, ended_on, outcome, rating) values ($1, $2, $3, $4, $5)', [
        entry.id,
        started,
        ended,
        outcome,
        rating,
      ])
    }
    return entry
  }
  // Their genres (#168): the chips on the Book page, the sheet, the Library's filter and the Profile's rows.
  const genred = async (entry: { book: { id: string } }, ...genres: string[]) => {
    for (const [rank, genre] of genres.entries())
      await sql(`insert into public.book_genres (book_id, genre_id, rank, source, confidence, map_version) values ($1, $2, $3, 'wikidata', 1, 1)`, [entry.book.id, genre, rank + 1])
  }
  await genred(await add(book('Dune', 'Frank Herbert', 896), [['2025-04-12', '2025-05-17', 16]]), 'sci-fi', 'fantasy')
  // Read this year: Home's tally counts it and opens its sheet.
  const dispossessed = await add(book('The Dispossessed', 'Ursula K. Le Guin', 387), [[addDays(isoDay(), -9), addDays(isoDay(), -3), 18]])
  await genred(dispossessed, 'sci-fi', 'literary')
  await genred(await add(book('Piranesi', 'Susanna Clarke', 272), [['2024-11-27', '2024-12-29', null]]), 'fantasy')
  // A finished read whose Book has no page count: the Pages card's "N without a count" line opens it.
  const lathe = await add(book('The Lathe of Heaven', 'Ursula K. Le Guin', null), [['2024-03-02', '2024-03-20', null]])
  await add(book('Ruin', 'John Gwynne', 800), [['2025-02-04', '2025-02-04', null, 'abandoned']])
  const upNext = await add(book('Up Next', 'Ursula K. Le Guin', 200), [])
  await linkedAuthor('Ursula K. Le Guin', [dispossessed, lathe, upNext], ['Rocannon\'s World', 'The Left Hand of Darkness', 'A Wizard of Earthsea'])
  const eden = await add(book('East of Eden', 'John Steinbeck', 608), [])
  await library.startReading(eden.id, addDays(isoDay(), -2))
  const [read] = await sql<{ id: string }>('select id from public.reading_sessions where entry_id = $1', [eden.id])
  await sql('insert into public.reading_progress_days (session_id, day, start_page, end_page) values ($1, $2, 0, 24)', [must(read).id, isoDay()])
  await page.reload()
  await expect(page.getByTestId('home.title')).toBeVisible()
}

/** Opens a sheet with a tap and waits for it to be in place. */
async function openSheet(page: Page, opener: string, sheet: string) {
  await page.getByTestId(opener).first().click()
  await expect(page.getByTestId(sheet)).toBeVisible()
  await untilStill(page)
}

async function closeSheet(page: Page, sheet: string) {
  await page.keyboard.press('Escape')
  await expect(page.getByTestId(sheet)).toBeHidden()
  await untilStill(page)
}

test.describe('accessibility, dark', { tag: '@full' }, () => {
  test.use({ colorScheme: 'dark', viewport: { width: 412, height: 915 } })

  test('the way in: sign in, sign up, the code', async ({ page }) => {
    await page.goto('/sign-up')
    await expect(page.getByTestId('signUp.title')).toBeVisible()
    await expectAccessible(page, 'sign up')

    const member = await signUpMember()
    await seedFeatureIntroSeen(page, member.id)
    await emailCooldown()
    await page.goto('/sign-in')
    await expect(page.getByTestId('signIn.title')).toBeVisible()
    await expectAccessible(page, 'sign in')
    await page.getByTestId('signIn.email').fill(member.email)
    await page.getByTestId('signIn.submit').click()
    await expect(page).toHaveURL(/\/verify$/)
    await expectAccessible(page, 'the code')
    await page.getByTestId('verify.code').fill(await readMailedCode(member.email, 2))
    await expect(page.getByTestId('home.title')).toBeVisible()
  })

  test('Home, its sheet, the search palette and its results', async ({ page }) => {
    await recordedApple(page)
    const member = await signedIn(page)
    await expectAccessible(page, 'Home, empty')
    await seed(page, member.client)
    await expectAccessible(page, 'Home')
    await openSheet(page, 'home.tally', 'homeTally')
    await expectAccessible(page, "Home's Read in sheet")
    await closeSheet(page, 'homeTally')

    await page.getByTestId('shell.tab.search').click()
    await expect(page.getByTestId('search.query')).toBeFocused()
    await untilStill(page)
    await expectAccessible(page, 'the search palette')
    await page.getByTestId('search.query').fill('Piranesi')
    await expect(page.getByTestId('search.result').first()).toBeVisible()
    await expectAccessible(page, 'search results')
  })

  test('the Library: its three segments', async ({ page }) => {
    const member = await signedIn(page)
    await seed(page, member.client)
    await page.getByTestId('shell.tab.library').click()
    for (const segment of ['want_to_read', 'reading', 'finished']) {
      await page.getByTestId(`library.segment.${segment}`).click()
      await expectAccessible(page, `the Library, ${segment}`)
    }
  })

  test('a Book in every status, and its sheets', async ({ page }) => {
    // Seven scans and four Books: longer than a usual flow, above all on CI's two cores.
    test.slow()
    await recordedApple(page)
    const member = await signedIn(page)
    await seed(page, member.client)

    // Being read: the page, Update progress (the wheel), Finish.
    await page.getByTestId('home.entry').first().click()
    await expect(page.getByTestId('book.title')).toBeVisible()
    await expectAccessible(page, 'a Book being read')
    await openSheet(page, 'book.updateProgress', 'progress')
    await expect(page.getByTestId('progress.abandonRow')).toBeVisible()
    await expectAccessible(page, 'Update progress')
    await closeSheet(page, 'progress')
    await endFromBook(page, 'finish')
    await expectAccessible(page, 'Finish')
    await closeSheet(page, 'finish')

    // Wanted: Start.
    await page.getByTestId('shell.tab.library').click()
    await page.getByTestId('library.segment.want_to_read').click()
    await page.getByTestId('library.entry').first().click()
    await expect(page.getByTestId('book.title')).toBeVisible()
    await expectAccessible(page, 'a wanted Book')
    await openSheet(page, 'book.start', 'start')
    await expectAccessible(page, 'Start reading')
    await closeSheet(page, 'start')

    // Finished, with its reads.
    await page.getByTestId('shell.tab.library').click()
    await page.getByTestId('library.segment.finished').click()
    await page.getByTestId('library.entry').first().click()
    await expect(page.getByTestId('book.title')).toBeVisible()
    await expectAccessible(page, 'a finished Book')
    // Her author under it (#167): the section starts when it nears the viewport, then opens.
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    await expect(page.getByTestId('book.authorMoreWork').first()).toBeVisible()
    await untilStill(page)
    await expectAccessible(page, 'a Book, its author below')

    // Not in the Library: from a search result, and Add.
    await page.getByTestId('shell.tab.search').click()
    // Apple's Piranesi, not hers: the Catalogue (her own and every other flow's) answers nothing here.
    await page.route(/\/rest\/v1\/rpc\/search_books/, async (route) => route.fulfill({ response: await route.fetch(), body: '[]' }))
    await page.getByTestId('search.query').fill('Piranesi')
    // The first result the sources found, after her own group ("In your Library").
    await page.locator('[data-testid="search.results"] > li[data-near-key]').first().getByTestId('search.result').click()
    await expect(page.getByTestId('book.add')).toBeVisible()
    await expectAccessible(page, 'a Book not in the Library')
    await openSheet(page, 'book.add', 'add')
    await expectAccessible(page, 'Add')
  })

  test('a Book that is still being read: its hero from the card that opened it, the rest in placeholders', async ({ page }) => {
    // Two scans, each in both rooms, of a page that waits for its Book: longer than a usual flow.
    test.slow()
    await recordedApple(page)
    const member = await signedIn(page)
    const [next] = await seedHome(member.client, { series: 1, reading: 1, wanted: 1 })
    await page.reload()
    await expect(page.getByTestId('home.nextLink')).toHaveCount(1)
    await untilStill(page)

    // The page's own read is held until the scans are done: the page is what it is while it waits.
    let release = () => undefined
    const held = new Promise<void>((resolve) => (release = resolve))
    await page.route(/\/rest\/v1\//, async (route) => {
      await held
      await route.continue().catch(() => undefined)
    })
    // From Home: the card's title, cover and series are the hero; authors, the action and the description wait.
    await page.getByTestId('home.nextLink').first().click()
    await expect(page.getByTestId('book.title')).toHaveText(must(next).next)
    await expect(page.getByTestId('book.actionsLoading')).toBeVisible()
    await expect(page.getByTestId('book.loadingStatus')).toHaveText('Loading the book…')
    await expectAccessible(page, 'a Book opening from its card')

    // Opened cold: nothing known of it, the page's shape in placeholders.
    await page.goto(`/book/isbn-${must(next).isbn13}`)
    await expect(page.getByTestId('book.loading')).toBeVisible()
    await expect(page.getByTestId('book.actionsLoading')).toBeVisible()
    await expectAccessible(page, 'a Book opened cold, still loading')
    release()
    await expect(page.getByTestId('book.title')).toHaveText(must(next).next)
    await expect(page.getByTestId('book.add')).toBeVisible()
  })

  test('the Profile and Settings, where she signs out and deletes her account', async ({ page }) => {
    const member = await signedIn(page)
    await seed(page, member.client)
    // Her reviews (social v2a): seven finished reads with a review, the first flagged as spoilers, so the row holds
    // six cards and its last "See all" card; the Library is read again for them.
    const today = isoDay()
    for (let i = 0; i < 7; i++) {
      await createLibrary(member.client).addToLibrary(book(`Reviewed ${i + 1}`, 'Ada Fenn', 200), {
        status: 'finished',
        startedOn: addDays(today, -20 - i),
        endedOn: addDays(today, -10 - i),
        rating: 16,
        review: 'A quiet book, and I would read it again. It rewards the second time even more, and the ending is the best of it.',
        reviewSpoilers: i === 0,
      })
    }
    // Nothing in flight when the page goes (a cancelled request is an uncaught error to the fixture).
    await page.waitForLoadState('networkidle')
    await page.reload()
    // Until the reading record is in and has come to rest: its figures and lines fade in over `standard`
    // (`arrive`), and a scan that starts before them reads colours half way (#7c7872 for inkFaint).
    await openProfile(page)
    await expect(page.getByTestId('profile.figures')).toBeVisible()
    await expect(page.getByTestId('profile.reviews.card')).toHaveCount(6)
    await expect(page.getByTestId('profile.reviews.allCard')).toBeVisible()
    await untilStill(page)
    await expectAccessible(page, 'the Profile')
    await openSheet(page, 'profile.reviews.all', 'profileReviews')
    await expect(page.getByTestId('profileReviews.row')).toHaveCount(7)
    await expectAccessible(page, 'Your reviews, all of them')
    await closeSheet(page, 'profileReviews')
    await openSettings(page)
    await expectAccessible(page, 'Settings')
    await page.getByTestId('profile.customization').click()
    await expect(page.getByTestId('customization.title')).toBeVisible()
    // Seeded: the real preview card shows the single read and its single-read hint; no heading, count or caption is drawn.
    const preview = page.getByTestId('customization.preview')
    await expect(preview).toBeVisible()
    await expect(preview.getByTestId('customization.readingCount')).toHaveCount(0)
    await expect(preview.getByTestId('customization.previewLabel')).toHaveCount(0)
    await expect(preview.getByTestId('customization.entryTitle')).toBeVisible()
    await expect(preview.getByTestId('customization.empty')).toHaveText(en.customization.single)
    await expect(page.getByTestId('customization.state')).toHaveCount(0)
    await untilStill(page)
    await expectAccessible(page, 'Customization')
    await page.getByTestId('customization.back').click()
    await expect(page.getByTestId('settings.title')).toBeVisible()
    await openSheet(page, 'profile.readingGoal', 'readingGoal')
    await expect(page.getByTestId('readingGoal.input')).toBeVisible()
    await expectAccessible(page, 'the daily reading goal sheet')
  })

  test('the social screens: Your friends on Home with its likes and the likers sheet, the feed, People, a member and her year, the follow link, Privacy and the member sheet', async ({ page }) => {
    // Eight scans and four members: longer than a usual flow.
    test.slow()
    const anna = await signedIn(page)
    const [ida, ben, cleo] = [await signUpMember(), await signUpMember(), await signUpMember()]
    for (const [member, name] of [[anna, 'Anna'], [ida, 'Ida'], [ben, 'Ben'], [cleo, 'Cleo']] as const) {
      await sql(`update auth.users set raw_user_meta_data = raw_user_meta_data || jsonb_build_object('name', $2::text) where id = $1`, [member.id, name])
    }
    // Anna follows Ida and Cleo; Ben asks to follow Anna (a request on Home and under People).
    for (const [follower, followee, accepted] of [[anna, ida, true], [anna, cleo, true], [ben, anna, false], [ida, anna, true]] as const) {
      await sql(`insert into public.follows (follower_id, followee_id, accepted_at) values ($1, $2, ${accepted ? 'now()' : 'null'})`, [follower.id, followee.id])
    }
    // Ida's week: a finish with her stars and a review (the card) and an older one (her row); Cleo's: a Book wanted (her row).
    const today = isoDay()
    const idas = createLibrary(ida.client)
    await idas.addToLibrary(book('Piranesi', 'Susanna Clarke', 272), { status: 'finished', startedOn: addDays(today, -5), endedOn: today, rating: 18, review: 'A house of tides and statues.' })
    await idas.addToLibrary(book('Dune', 'Frank Herbert', 896), { status: 'finished', startedOn: addDays(today, -30), endedOn: addDays(today, -5), rating: 16 })
    // An open read with progress and a reading-log day, so her profile's read-only Accordion and Days strip are scanned.
    const idaReading = must((await idas.addToLibrary(book('Kindred', 'Octavia E. Butler', 264), { status: 'reading', startedOn: addDays(today, -2) })).data)
    const [idaSession] = await sql<{ id: string }>('select id from public.reading_sessions where entry_id = $1 and outcome is null', [idaReading.id])
    await sql('update public.reading_sessions set progress_page = 126, progress_updated_at = now() where id = $1', [must(idaSession).id])
    await sql('insert into public.reading_progress_days (session_id, day, start_page, end_page) values ($1, $2, 100, 126)', [must(idaSession).id, today])
    await createLibrary(cleo.client).addToLibrary(book('Ruin', 'John Gwynne', 800))
    // Her own finish, liked by Ida (Home's likes row, and the likers sheet).
    await createLibrary(anna.client).addToLibrary(book('The Dispossessed', 'Ursula K. Le Guin', 387), { status: 'finished', startedOn: addDays(today, -6), endedOn: addDays(today, -1), rating: 20, review: 'Walls, and what is behind them.' })
    const [read] = await sql<{ id: string }>(`select s.id from public.reading_sessions s join public.library_entries e on e.id = s.entry_id where e.member_id = $1`, [anna.id])
    expect((await ida.client.rpc('like', { p_session: must(read).id })).error).toBeNull()
    // Settled, whatever the settle window is now (the social flow sets it to zero while it runs): shown to Anna at once.
    await sql(`update public.activity set visible_at = now() - interval '1 second' where member_id = any($1)`, [[ida.id, cleo.id, anna.id]])
    expect((await ben.client.rpc('set_private', { p_private: true })).error).toBeNull()
    const link = (await ben.client.rpc('my_social')).data.link as string

    // Home: the request, the card and the rows of Your friends.
    await page.reload()
    await expect(page.getByTestId('home.friendsRequest')).toBeVisible()
    await expect(page.getByTestId('home.friendsFeature')).toBeVisible()
    await expect(page.getByTestId('home.friendsRow').first()).toBeVisible()
    await expectAccessible(page, 'Home with Your friends')
    await expect(page.getByTestId('home.like')).toHaveCount(1)
    await openSheet(page, 'home.like', 'likers')
    await expect(page.getByTestId('likers.row')).toHaveCount(1)
    await expectAccessible(page, 'the likers sheet')
    await closeSheet(page, 'likers')

    // The feed.
    await page.getByTestId('home.friendsTitle').click()
    await expect(page.getByTestId('friends.entry').first()).toBeVisible()
    await expectAccessible(page, 'the feed')

    // People: the request, then who she follows and the member sheet of one of them.
    await goto(page, '/friends/people')
    await page.getByTestId('people.segment.requests').click()
    await expect(page.getByTestId('people.row')).toHaveCount(1)
    await expectAccessible(page, 'People, requests')
    await page.getByTestId('people.segment.following').click()
    await expect(page.getByTestId('people.row')).toHaveCount(2)
    await openSheet(page, 'people.rowMore', 'memberSheet')
    await expectAccessible(page, 'the member sheet')
    await closeSheet(page, 'memberSheet')

    // A member and her year.
    await goto(page, `/friends/${ida.id}`)
    await expect(page.getByTestId('member.finishedTitle').first()).toBeVisible()
    await expect(page.getByTestId('member.readingAccordion')).toBeVisible()
    await expect(page.getByTestId('member.logSection')).toBeVisible()
    await expect(page.getByTestId('member.followsCounts')).toBeVisible()
    await expectAccessible(page, 'a member')
    await openSheet(page, 'member.followersCount', 'member.followSheet')
    await expect(page.getByTestId('member.followRow')).toHaveCount(1)
    await expectAccessible(page, 'a member, her follow list')
    await closeSheet(page, 'member.followSheet')
    await goto(page, `/friends/${ida.id}/${today.slice(0, 4)}`)
    await expect(page.getByTestId('memberYear.title')).toBeVisible()
    await expectAccessible(page, "a member's year")
    // Her shelf (wave E): Regal's row, drawn in place on her profile as it is on the Profile's own Your shelf — no tap to
    // see it, the row itself is `member.shelfRow` (it used to be the link card that opened the page). Show all opens her
    // shelf, the full-screen Stack. Only a build with Regal has either.
    if (/^(1|true)$/i.test(process.env.LIBELLUS_REGAL?.trim() ?? '')) {
      await goto(page, `/friends/${ida.id}`)
      await expect(page.getByTestId('member.shelfRow')).toBeVisible()
      await expectAccessible(page, 'a member, her shelf on it')
      await page.getByTestId('member.shelfAll').click()
      await expect(page.getByTestId('memberShelf.stage')).toBeVisible()
      await expectAccessible(page, "a member's shelf")
    }

    // A follow link to a private account: the card, with Ask to follow.
    await goto(page, `/f/${link}`)
    await expect(page.getByTestId('member.ask')).toBeVisible()
    await expectAccessible(page, 'a follow link, the private card')

    // Privacy, from Settings.
    await goto(page, '/')
    await openSettings(page)
    await openSheet(page, 'profile.privacy', 'privacy')
    await expectAccessible(page, 'Privacy')
  })
})

test.describe('accessibility, readers', { tag: '@full' }, () => {
  test.use({ colorScheme: 'dark', viewport: { width: 412, height: 915 } })

  test("a Book's Readers, with their states, and the See all sheet", async ({ page }) => {
    test.slow()
    const anna = await signedIn(page)
    const work = `OL${Math.floor(Math.random() * 8_000_000) + 1_000_000}W`
    const edition = (title: string): BookSnapshot => ({
      ...book(title, 'Susanna Clarke', 272),
      source: 'openlibrary',
      appleId: null,
      openLibraryEditionKey: `OL${Math.floor(Math.random() * 8_000_000) + 1_000_000}M`,
      openLibraryWorkKey: work,
    })
    const today = isoDay()
    const mine = must((await createLibrary(anna.client).addToLibrary(edition('Piranesi'), { status: 'want_to_read' })).data)
    // Six readers she follows: a finished read with a review (a spoiler one among them), a plain finish, one reading, one wanting.
    const states = [
      { status: 'finished', review: 'A house of tides and statues.', spoilers: true },
      { status: 'finished', review: 'Quiet and strange.' },
      { status: 'finished' },
      { status: 'reading' },
      { status: 'reading' },
      { status: 'want_to_read' },
    ] as const
    for (const [i, state] of states.entries()) {
      const reader = await signUpMember()
      await sql(`update auth.users set raw_user_meta_data = raw_user_meta_data || jsonb_build_object('name', $2::text) where id = $1`, [reader.id, `Reader ${i + 1}`])
      await sql(`insert into public.follows (follower_id, followee_id, accepted_at) values ($1, $2, now())`, [anna.id, reader.id])
      const options =
        state.status === 'finished'
          ? { status: 'finished' as const, startedOn: addDays(today, -6), endedOn: addDays(today, -i), rating: 16, ...('review' in state ? { review: state.review } : {}), ...('spoilers' in state ? { reviewSpoilers: true } : {}) }
          : state.status === 'reading'
            ? { status: 'reading' as const, startedOn: addDays(today, -i) }
            : { status: 'want_to_read' as const }
      expect((await createLibrary(reader.client).addToLibrary(edition(`Piranesi ${i}`), options)).error).toBeNull()
    }
    await sql(`update public.activity set visible_at = now() - interval '1 second'`)

    await goto(page, `/book/${mine.book.id}`)
    await expect(page.getByTestId('book.readers.row')).toHaveCount(5)
    await expect(page.getByTestId('book.readers.all')).toBeVisible()
    await expectAccessible(page, "a Book's Readers")
    await openSheet(page, 'book.readers.all', 'bookReaders')
    await expect(page.getByTestId('bookReaders.row')).toHaveCount(6)
    await expectAccessible(page, 'the Readers sheet')
    await closeSheet(page, 'bookReaders')
  })
})

/**
 * What axe cannot see: the keyboard. The Library's segments are tabs (the arrows move between
 * them), a sheet takes focus, keeps it and gives it back on Escape, and saving progress on
 * Home's card leaves focus on the card's button, now Undo, with the save said in a status.
 */
test.describe('accessibility, the keyboard', { tag: '@full' }, () => {
  test.use({ viewport: { width: 412, height: 915 } })

  test('the Library segments are tabs, a sheet keeps and returns focus, a save keeps focus on its card', async ({ page }) => {
    const member = await signedIn(page)
    await seed(page, member.client)

    // Home's card: Update opens the sheet; Save gives focus back to the same button, now Undo.
    await page.getByTestId('home.update').focus()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('progress')).toBeVisible()
    await untilStill(page)
    await page.getByTestId('progress.wheel').focus()
    await page.keyboard.press('ArrowUp')
    await page.getByTestId('progress.action').click()
    await expect(page.getByTestId('progress')).toBeHidden()
    await expect(page.getByTestId('home.undo')).toBeFocused()
    await expect(page.getByTestId('home.readingCard').getByRole('status')).toContainText('+1')

    // The segments: one Tab stop, the arrows move and show.
    await page.getByTestId('shell.tab.library').click()
    const want = page.getByTestId('library.segment.want_to_read')
    await expect(want).toHaveAttribute('tabindex', '0')
    await expect(page.getByTestId('library.segment.finished')).toHaveAttribute('tabindex', '-1')
    await want.focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByTestId('library.segment.reading')).toBeFocused()
    await expect(page.getByTestId('library.segment.reading')).toHaveAttribute('aria-selected', 'true')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await expect(page.getByTestId('library.segment.finished')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('tabpanel')).toHaveAccessibleName(/^Finished/)

    // A sheet: focus goes in and stays in (the page behind is inert); Escape gives it back.
    await page.getByTestId('library.segment.want_to_read').click()
    await page.getByTestId('library.entry').first().click()
    const start = page.getByTestId('book.start')
    await start.focus()
    await page.keyboard.press('Enter')
    const sheet = page.getByTestId('start')
    await expect(sheet).toBeVisible()
    await untilStill(page)
    // Tab never lands on the page behind it (past the sheet's last control it leaves the document).
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab')
      expect(await sheet.evaluate((el) => el.contains(document.activeElement) || document.activeElement === document.body)).toBe(true)
    }
    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()
    await expect(start).toBeFocused()
  })

  test('a Book being read has one action; Finish, DNF and Stop reading follow each other in its sheet, and focus comes back to it', async ({ page }) => {
    const member = await signedIn(page)
    await seed(page, member.client)
    await page.getByTestId('home.entry').first().click()
    const update = page.getByTestId('book.updateProgress')
    await expect(update).toBeVisible()
    await untilStill(page)
    await update.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('progress')).toBeVisible()
    await untilStill(page)
    // Finish, then DNF under it, then Stop reading under the group: next to each other in the focus order,
    // as they are read (WebKit's Tab skips buttons, like Safari's default, so the order is read from the document).
    const order = await page.getByTestId('progress').evaluate((sheet) =>
      [...sheet.querySelectorAll<HTMLElement>('button:not([disabled]), input, [tabindex]:not([tabindex="-1"])')].map((el) => el.dataset.testid),
    )
    expect(order.slice(-3)).toEqual(['progress.finish', 'progress.abandon', 'progress.stop'])
    await page.getByTestId('progress.abandon').focus()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('abandon')).toBeVisible()
    await untilStill(page)
    // The DNF sheet took over from the progress sheet; leaving it gives focus back to the page's action.
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('abandon')).toBeHidden()
    await expect(update).toBeFocused()
  })
})

// Notes on a Book (docs/plans/book-notes.md; docs/ACCESSIBILITY.md, "Notes"): the Notes page, a chapter, its veiled screen and the sheets she opens from them, in both rooms.
test.describe('accessibility, notes', { tag: '@full' }, () => {
  test.use({ colorScheme: 'dark', viewport: { width: 412, height: 915 } })

  test('the Notes page, a chapter, a veiled chapter and their sheets pass axe, and the split send button is a labelled menu button with 44 px targets, its menu a menu of radios', async ({ page }) => {
    test.slow()
    const member = await signedIn(page)
    const friend = await signUpMember()
    const snapshot = sharedBook('Accessible Notes')
    const bookId = await shelveBook(member, snapshot, 'reading')
    await shelveBook(friend, snapshot, 'reading')
    await befriend(member, friend)
    const room = await makeChapters(member, bookId, 12)
    const chapterOf = (n: number) => must(room.chapters.find((c) => c.position === n)).id
    await notesOf(member).setChapter(room.id, 3)
    await writeNote(friend, room, chapterOf(3), 'A friend’s note for the scan', 'friends')
    await writeNote(member, room, chapterOf(3), 'Only mine, for the scan', 'private')

    await goto(page, `/notes/${bookId}`)
    await expect(page.getByTestId('notes.chapter.row')).toHaveCount(13)
    await expectAccessible(page, 'the Notes page')
    await page.getByTestId('notes.change').click()
    await expect(page.getByTestId('notes.chapterSheet')).toBeVisible()
    await expectAccessible(page, 'the chapter sheet')
    await page.getByTestId('notes.chapterSheet.action').click()
    await page.getByTestId('notes.more').click()
    await expect(page.getByTestId('notes.menu')).toBeVisible()
    await page.getByTestId('notes.menu.add').click()
    await expect(page.getByTestId('notes.add')).toBeVisible()
    await expectAccessible(page, 'the add chapters sheet')
    await page.getByTestId('notes.add.cancel').click()

    // A chapter after hers: the quiet hidden screen and its confirmation.
    await goto(page, `/notes/${bookId}/9`)
    await expect(page.getByTestId('notes.thread.veiled')).toBeVisible()
    await expectAccessible(page, 'a veiled chapter')
    await page.getByTestId('notes.thread.showAnyway').click()
    await expect(page.getByTestId('notes.showAnyway')).toBeVisible()
    await expectAccessible(page, 'the Show anyway question')
    await page.getByTestId('notes.showAnyway.cancel').click()

    // Her chapter: the thread, the split send button (a tab named "Send to: …", a send button named "Send · …", both 44 px; its menu of radios), the action bar's sheets.
    await goto(page, `/notes/${bookId}/3`)
    await expect(page.getByTestId('notesThread.bubble').filter({ hasText: 'A friend’s note' })).toBeVisible()
    await expectAccessible(page, 'a chapter')
    const tab = page.getByTestId('notesThread.sendAs')
    await expect(tab).toHaveAttribute('aria-haspopup', 'menu')
    await expect(tab).toHaveAttribute('aria-expanded', 'false')
    await expect(tab).toHaveAttribute('aria-label', `${en.uiText.chat.composer.sendAs}: ${en.notes.level.friends}`)
    // With words in the field the send button stands; at an empty one the microphone stands in its place (a voice note at Friends too).
    await page.getByTestId('notesThread.input').fill('a word')
    await expect(page.getByTestId('notesThread.send')).toHaveAttribute('aria-label', `${en.uiText.chat.composer.send} · ${en.notes.level.friends}`)
    for (const control of [tab, page.getByTestId('notesThread.send')]) {
      const box = must((await control.boundingBox()))
      expect(box.height).toBeGreaterThanOrEqual(40)
      expect(box.width).toBeGreaterThanOrEqual(40)
    }
    // The menu: two choices while the owner's switch for Everyone is off (the migration's default), three while it is on; each a radio of 44 px; the arrow keys move; Escape gives the focus back to the tab.
    await tab.click()
    const menu = page.getByRole('menu', { name: en.uiText.chat.composer.sendAs })
    await expect(menu).toBeVisible()
    const radios = menu.getByRole('menuitemradio')
    expect([2, 3]).toContain(await radios.count())
    for (const box of await radios.evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { w: r.width, h: r.height } }))) {
      expect(box.h).toBeGreaterThanOrEqual(44)
      expect(box.w).toBeGreaterThanOrEqual(44)
    }
    await expect(menu.getByRole('menuitemradio', { name: new RegExp(en.notes.level.friends) })).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(menu.getByRole('menuitemradio', { name: new RegExp(en.notes.level.private) })).toBeFocused()
    await expectAccessible(page, 'the open send-as menu')
    await page.keyboard.press('Escape')
    await expect(tab).toBeFocused()
    await page.getByTestId('notesThread.bubble').filter({ hasText: 'A friend’s note' }).click({ button: 'right' })
    await page.getByTestId('notesThread.reactionAction.report').click()
    await expect(page.getByTestId('notes.report')).toBeVisible()
    await expectAccessible(page, 'the report sheet')
    await page.getByTestId('notes.report.cancel').click()
    await page.getByTestId('notesThread.bubble').filter({ hasText: 'Only mine' }).click({ button: 'right' })
    await page.getByTestId('notesThread.reactionAction.visibility').click()
    await expect(page.getByTestId('notes.visibilitySheet')).toBeVisible()
    await expectAccessible(page, 'the visibility sheet')
    await page.getByTestId('notes.visibilitySheet.action').click()


    // The Book page's section (the friend's note is counted there for her), and the pair it sits in: one box under About, Notes above Read
    // together, passed through axe in the dark room it is drawn in and in the light one (this suite's own two rooms, 412 × 915).
    await goto(page, `/book/${bookId}`)
    await expect(page.getByTestId('book.notes.section')).toBeVisible()
    const pair = page.getByTestId('book.actionPair')
    await expect(pair.getByTestId('book.notes.friends')).toBeVisible()
    await expect(pair.getByTestId('book.together.start')).toBeVisible()
    await expectAccessible(page, 'the Book page with its Notes section and the pair it sits in')
  })
})

function must<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('Expected a non-null value')
  return value as T
}
