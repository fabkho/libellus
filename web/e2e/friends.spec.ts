import type { BrowserContextOptions } from '@playwright/test'
import { expect, test } from './fixtures'
import en from '../i18n/locales/en.json' with { type: 'json' }
import type { BookSnapshot } from '../app/data/books'
import { createLibrary } from '../app/data/library'
import { addDays, isoDay } from '../app/utils/dates'
import { runTitle, sql, TEST_PUBLISHER, uniqueAppleId } from '../tests/support/stack'
import { goto, openSettings, signedIn, untilStill } from './support'

/**
 * The social loop (social v1, docs/proposals/social-v1-contract.md §6), the one flow of it: two members, each in
 * a browser of her own. Ida (private, switched on for this flow) copies her follow link; Anna opens it, sees the
 * private card, asks and waits; Ida accepts it from Home; Ida finishes a Book with a rating and a review, and
 * it is a lit card in Anna's Your friends, then a row of the feed, then on Ida's page under Recently finished;
 * Ida hides the Book, and it is gone from the feed and the page; Ida blocks Anna, and the friends is gone and
 * the link no longer opens. Version 2a joins it: Anna likes Ida's finish from the feed (the heart keeps), Ida's
 * Home says "Anna liked your review of …" and its sheet names Anna; Ida marks her review as spoilers, and Anna,
 * who has not finished the Book, sees it folded and unfolds it. The rules behind each step are pgTAP's (supabase/tests/social_*), the data layer's
 * and the views' Vitest; this flow is the screens joined up, the way one member meets another.
 *
 * The settle window (a finish is shown to followers only after it, so a correction is not announced) is
 * zero for the run and back to ten minutes after it, failed or not.
 */

const book: BookSnapshot = {
  title: runTitle('Piranesi'),
  authors: ['Susanna Clarke'],
  isbn13: null,
  isbn10: null,
  pageCount: 272,
  year: 2020,
  language: 'en',
  publisher: TEST_PUBLISHER,
  description: 'A book written for the social flow.',
  coverUrl: null,
  coverThumbhash: null,
  coverColors: null,
  source: 'apple',
  appleId: uniqueAppleId(),
  openLibraryEditionKey: null,
  openLibraryWorkKey: null,
}

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  await sql(`update private.social_config set settle_window = '0'`)
})
test.afterAll(async () => {
  await sql(`update private.social_config set settle_window = '10 minutes'`)
})

test('Ida shares her link, Anna asks and is let in, a finish shows in her friends and goes when it is hidden, a block ends it', async ({
  page: ida,
  browser,
}) => {
  // Two members, a feed and a block: longer than a usual flow.
  test.slow()
  // Anna's browser is Ida's: the project's device, Reduce Motion and blocked service workers.
  const context = await browser.newContext(test.info().project.use as BrowserContextOptions)
  try {
    const anna = await context.newPage()
    const idaMember = await signedIn(ida)
    const annaMember = await signedIn(anna)
    // Their first names, as the sign-up would have kept them (user_metadata.name): what the others read of them.
    for (const [member, name] of [[idaMember, 'Ida'], [annaMember, 'Anna']] as const) {
      await sql(`update auth.users set raw_user_meta_data = raw_user_meta_data || jsonb_build_object('name', $2::text) where id = $1`, [member.id, name])
    }

    // Ida switches her account private, then opens Settings → Friends → Your follow link: private, so "they ask and you approve each follower".
    expect((await idaMember.client.rpc('set_private', { p_private: true })).error).toBeNull()
    await openSettings(ida)
    await ida.getByTestId('profile.followLink').click()
    await expect(ida.getByTestId('followLink')).toBeVisible()
    await expect(ida.getByTestId('followLink.value')).toContainText('/f/')
    const link = (await ida.getByTestId('followLink.value').innerText()).trim()
    await ida.getByTestId('followLink.copy').click()
    await expect(ida.getByTestId('followLink.outcome')).toHaveText(en.followLink.copied)
    await ida.keyboard.press('Escape')
    await expect(ida.getByTestId('followLink')).toBeHidden()

    // Anna opens it: the link lands on Ida's page, which is the private card (no books, a lock) and Ask to follow.
    await goto(anna, link)
    await expect(anna).toHaveURL(new RegExp(`/friends/${idaMember.id}$`))
    await expect(anna.getByTestId('member.name')).toHaveText('Ida')
    await expect(anna.getByTestId('member.private')).toBeVisible()
    await expect(anna.getByTestId('member.finished')).toHaveCount(0)
    await anna.getByTestId('member.ask').click()
    await expect(anna.getByTestId('member.requested')).toBeVisible()
    await expect(anna.getByTestId('member.ask')).toBeHidden()

    // Ida's Home shows the request in Your friends; Accept answers it and it leaves.
    await goto(ida, '/')
    await expect(ida.getByTestId('home.title')).toBeVisible()
    const request = ida.getByTestId('home.friendsRequest')
    await expect(request).toBeVisible()
    await expect(request).toContainText('Anna')
    await ida.getByTestId('home.friendsAccept').click()
    await expect(request).toBeHidden()

    // Ida finishes a Book today, with a rating and a review (the UI's finish is core-loop's; the Library is the API's, as a11y's seed).
    const today = isoDay()
    const added = await createLibrary(idaMember.client).addToLibrary(book, {
      status: 'finished',
      startedOn: addDays(today, -4),
      endedOn: today,
      rating: 18,
      review: 'A house of tides and statues.',
    })
    expect(added.error).toBeNull()

    // Anna's Home: this week's finish is the lit card, with her name, the Book, the stars and the review.
    await goto(anna, '/')
    const card = anna.getByTestId('home.friendsFeature')
    await expect(card).toBeVisible()
    await expect(card.getByTestId('home.friendsFeature.member')).toContainText('Ida')
    await expect(card.getByTestId('home.friendsFeature.title')).toHaveText(book.title)
    await expect(card.getByTestId('home.friendsFeature.stars')).toBeVisible()
    await expect(card.getByTestId('home.friendsFeature.review')).toHaveText('A house of tides and statues.')

    // Your friends' title opens the feed: the finish is its one entry. Ida's name opens her page, the Book under Recently finished.
    await anna.getByTestId('home.friendsTitle').click()
    await expect(anna).toHaveURL(/\/friends\/?$/)
    await expect(anna.getByTestId('shell.tab.friends')).toHaveAttribute('aria-current', 'page')
    await expect(anna.getByTestId('friends.entry')).toHaveCount(1)
    await expect(anna.getByTestId('friends.entryBook')).toHaveText(book.title)
    await anna.getByTestId('friends.entryMember').click()
    await expect(anna).toHaveURL(new RegExp(`/friends/${idaMember.id}$`))
    await expect(anna.getByTestId('member.name')).toHaveText('Ida')
    await expect(anna.getByTestId('member.finished').getByTestId('member.finishedTitle')).toHaveText(book.title)
    // Back from her page is the Friends tab, lit, with its feed.
    await anna.getByTestId('member.back').click()
    await expect(anna).toHaveURL(/\/friends\/?$/)
    await expect(anna.getByTestId('shell.tab.friends')).toHaveAttribute('aria-current', 'page')
    await expect(anna.getByTestId('friends.entry')).toHaveCount(1)

    // Anna likes Ida's finish from the feed: the heart fills at once, counts one and keeps after a reload.
    await goto(anna, '/friends')
    const heart = anna.getByTestId('friends.entryLike')
    await expect(heart).toHaveAttribute('aria-pressed', 'false')
    await heart.click()
    await expect(heart).toHaveAttribute('aria-pressed', 'true')
    await expect(anna.getByTestId('friends.entryLike.count')).toHaveText('1')
    await goto(anna, '/friends')
    await expect(anna.getByTestId('friends.entryLike')).toHaveAttribute('aria-pressed', 'true')
    await expect(anna.getByTestId('friends.entryLike.count')).toHaveText('1')

    // The Book's page lists Ida among Anna's readers (social v2a, §1.5): finished, with her review.
    await anna.getByTestId('friends.entryBook').click()
    await expect(anna.getByTestId('book.title')).toHaveText(book.title)
    const readers = anna.getByTestId('book.readers')
    await expect(readers.getByTestId('book.readers.row')).toHaveCount(1)
    await expect(readers.getByTestId('book.readers.row')).toContainText('Ida')
    await expect(readers.getByTestId('book.readers.row.state')).toHaveText(en.book.readers.finished)
    await expect(readers.getByTestId('member.finishedReview')).toHaveText('A house of tides and statues.')

    // Ida's Home: one quiet row says who liked her review, and its sheet names Anna.
    await goto(ida, '/')
    const liked = ida.getByTestId('home.like')
    await expect(liked).toHaveCount(1)
    await expect(liked).toContainText(`Anna liked your review of ${book.title}`)
    await liked.click()
    await expect(ida.getByTestId('likers')).toBeVisible()
    await expect(ida.getByTestId('likers.row')).toHaveCount(1)
    await expect(ida.getByTestId('likers.row')).toContainText('Anna')
    await ida.keyboard.press('Escape')
    await expect(ida.getByTestId('likers')).toBeHidden()

    // Back from Your friends is back to where she came from, scroll kept (as People's): Settings → Friends → Your
    // friends → back is Settings at the row she pressed, not Home. With the Friends tab on (the default) the
    // feed is a tab and the browser's Back does it; Back's own button is the pushed screen's, with the tab off.
    await goto(ida, '/')
    await openSettings(ida)
    const friendsRow = ida.getByTestId('profile.friendsRow')
    // Settings puts this row near the top: scroll a little with it still visible, so Back has a non-zero place to restore.
    await ida.evaluate(() => window.scrollTo(0, 80))
    await untilStill(ida)
    const scrolled = await ida.evaluate(() => window.scrollY)
    expect(scrolled).toBeGreaterThan(0)
    await friendsRow.click()
    await expect(ida).toHaveURL(/\/friends\/?$/)
    await expect(ida.getByTestId('shell.tab.friends')).toHaveAttribute('aria-current', 'page')
    await expect(ida.getByTestId('friends.back')).toHaveCount(0)
    await ida.goBack()
    await expect(ida).toHaveURL(/\/profile\/settings\/?$/)
    await expect(friendsRow).toBeVisible()
    await untilStill(ida)
    await expect.poll(async () => Math.abs((await ida.evaluate(() => window.scrollY)) - scrolled), { timeout: 8000 }).toBeLessThan(4)

    // Tab off (Settings → Friends → Friends tab): the feed is the pushed screen, Back its button.
    await ida.getByTestId('profile.friendsTab').click()
    await expect(ida.getByTestId('shell.tab.friends')).toHaveCount(0)
    await friendsRow.scrollIntoViewIfNeeded()
    await untilStill(ida)
    const scrolledOff = await ida.evaluate(() => window.scrollY)
    await friendsRow.click()
    await expect(ida).toHaveURL(/\/friends\/?$/)
    await ida.getByTestId('friends.back').click()
    await expect(ida).toHaveURL(/\/profile\/settings\/?$/)
    await expect(friendsRow).toBeVisible()
    await untilStill(ida)
    await expect.poll(async () => Math.abs((await ida.evaluate(() => window.scrollY)) - scrolledOff), { timeout: 8000 }).toBeLessThan(4)
    await ida.getByTestId('profile.friendsTab').click()
    await expect(ida.getByTestId('shell.tab.friends')).toBeVisible()

    // Ida hides the Book: Library → Finished → the Book → ⋯ → Hide from followers.
    await goto(ida, '/')
    await ida.getByTestId('shell.tab.library').click()
    await ida.getByTestId('library.segment.finished').click()
    await ida.getByTestId('library.entry').click()
    await expect(ida.getByTestId('book.title')).toHaveText(book.title)

    // She marks her review as spoilers (the switch is in the review box, there with the text): Anna has not
    // finished the Book, so her feed folds the review behind Show anyway, and Show anyway unfolds it.
    await ida.getByTestId('history.edit').first().click()
    await expect(ida.getByTestId('editSession')).toBeVisible()
    await ida.getByTestId('editSession.spoilers').click()
    await expect(ida.getByTestId('editSession.spoilers')).toHaveAttribute('aria-checked', 'true')
    await ida.getByTestId('editSession.submit').click()
    await expect(ida.getByTestId('editSession')).toBeHidden()
    await goto(anna, '/friends')
    await expect(anna.getByTestId('friends.entryFolded')).toContainText(en.review.folded)
    await expect(anna.getByTestId('friends.entryReview')).toHaveCount(0)
    await expect(anna.getByTestId('friends.entryLike')).toBeVisible()
    await anna.getByTestId('review.showAnyway').click()
    await expect(anna.getByTestId('friends.entryReview')).toHaveText('A house of tides and statues.')
    await expect(anna.getByTestId('friends.entryFolded')).toHaveCount(0)

    await ida.getByTestId('book.options').click()
    await expect(ida.getByTestId('bookOptions')).toBeVisible()
    const hide = ida.getByTestId('bookOptions.hide')
    await expect(hide).toHaveAttribute('aria-checked', 'false')
    await hide.click()
    await expect(hide).toHaveAttribute('aria-checked', 'true')
    await ida.keyboard.press('Escape')
    await expect(ida.getByTestId('bookOptions')).toBeHidden()

    // Gone from Anna's feed, her Home and Ida's page.
    await goto(anna, '/friends')
    await expect(anna.getByTestId('friends')).toBeVisible()
    await expect(anna.getByTestId('friends.entry')).toHaveCount(0)
    await goto(anna, `/friends/${idaMember.id}`)
    await expect(anna.getByTestId('member.name')).toHaveText('Ida')
    await untilStill(anna)
    await expect(anna.getByTestId('member.finishedTitle')).toHaveCount(0)
    await goto(anna, '/')
    await expect(anna.getByTestId('home.title')).toBeVisible()
    await expect(anna.getByTestId('home.friendsFeature')).toHaveCount(0)

    // Ida blocks Anna: Settings → People → Followers → ⋯ → Block → confirm.
    await goto(ida, '/')
    await openSettings(ida)
    await ida.getByTestId('profile.people').click()
    await expect(ida.getByTestId('people')).toBeVisible()
    await ida.getByTestId('people.segment.followers').click()
    await expect(ida.getByTestId('people.row')).toHaveCount(1)
    await ida.getByTestId('people.rowMore').click()
    await expect(ida.getByTestId('memberSheet')).toBeVisible()
    await ida.getByTestId('memberSheet.block').click()
    await expect(ida.getByTestId('blockConfirm')).toBeVisible()
    await ida.getByTestId('blockConfirm.confirm').click()
    await expect(ida.getByTestId('blockConfirm')).toBeHidden()
    await expect(ida.getByTestId('people.row')).toHaveCount(0)

    // Anna's Your friends is gone, and the link answers "This link isn't here any more".
    await goto(anna, '/')
    await expect(anna.getByTestId('home.title')).toBeVisible()
    await expect(anna.getByTestId('home.friends')).toHaveCount(0)
    await goto(anna, link)
    await expect(anna.getByTestId('follow.missing')).toContainText(en.follow.missingTitle)
  } finally {
    await context.close()
  }
})

test('a member starts public and switches private and public from the Privacy sheet', async ({ page }) => {
  await signedIn(page)
  await openSettings(page)
  await page.getByTestId('profile.privacy').click()
  await expect(page.getByTestId('privacy')).toBeVisible()
  const toggle = page.getByTestId('privacy.private')
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByText(en.privacy.privateHint)).toBeVisible()

  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')

  await toggle.click()
  await expect(page.getByTestId('goPublic')).toBeVisible()
  await page.getByTestId('goPublic.cancel').click()
  await expect(page.getByTestId('goPublic')).toBeHidden()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')

  await toggle.click()
  await expect(page.getByTestId('goPublic')).toBeVisible()
  await page.getByTestId('goPublic.confirm').click()
  await expect(page.getByTestId('goPublic')).toBeHidden()
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
})

test('the privacy sheet recovers when loading her settings is delayed, fails, and is retried', async ({ page }) => {
  await signedIn(page)
  await untilStill(page)
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  await page.route(/\/rest\/v1\/rpc\/my_social(?:\?|$)/, async (route) => {
    await gate
    await route.fulfill({ status: 200, contentType: 'application/json', body: 'null' })
  })
  await page.goto('/profile/settings')
  await expect(page.getByTestId('settings.title')).toBeVisible()
  await page.getByTestId('profile.privacy').click()
  await expect(page.getByTestId('privacy')).toBeVisible()
  await expect(page.getByTestId('privacy.loading')).toBeVisible()
  await expect(page.getByTestId('privacy.private')).toHaveCount(0)
  release()
  await expect(page.getByTestId('privacy.loadError')).toBeVisible()
  await expect(page.getByTestId('privacy.loadError')).toContainText(en.privacy.loadError)
  await expect(page.getByTestId('privacy.retry')).toBeVisible()
  await page.unroute(/\/rest\/v1\/rpc\/my_social(?:\?|$)/)
  await page.getByTestId('privacy.retry').click()
  const toggle = page.getByTestId('privacy.private')
  await expect(toggle).toBeVisible()
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
})

test('the follow link sheet recovers when loading her settings is delayed, fails, and is retried', async ({ page }) => {
  await signedIn(page)
  await untilStill(page)
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  await page.route(/\/rest\/v1\/rpc\/my_social(?:\?|$)/, async (route) => {
    await gate
    await route.fulfill({ status: 200, contentType: 'application/json', body: 'null' })
  })
  await page.goto('/profile/settings')
  await expect(page.getByTestId('settings.title')).toBeVisible()
  await page.getByTestId('profile.followLink').click()
  await expect(page.getByTestId('followLink')).toBeVisible()
  await expect(page.getByTestId('followLink.loading')).toBeVisible()
  release()
  await expect(page.getByTestId('followLink.loadError')).toBeVisible()
  await expect(page.getByTestId('followLink.retry')).toBeVisible()
  await page.unroute(/\/rest\/v1\/rpc\/my_social(?:\?|$)/)
  await page.getByTestId('followLink.retry').click()
  await expect(page.getByText(en.followLink.textPublic)).toBeVisible()
})
