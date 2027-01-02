import type { Locator, Page } from '@playwright/test'
import { expect, test } from './fixtures'
import en from '../i18n/locales/en.json' with { type: 'json' }
import type { BookSnapshot } from '../app/data/books'
import { createLibrary } from '../app/data/library'
import { addDays, isoDay } from '../app/utils/dates'
import { signUpMember } from '../tests/support/member'
import { runTitle, sql, TEST_PUBLISHER, uniqueAppleId } from '../tests/support/stack'
import { expectAccessible, expectNoSideScroll, goto, signedIn, untilStill } from './support'

/**
 * The friends timeline heart is the shared UiPulseHeart pill (`LikeButton`): count beside the glyph (hidden at 0),
 * pop/roll/beat on a like, idle outline, liked fill, offline `aria-disabled` faint and busy disabled, refusal line,
 * own reads without one, and a compact 24 px pill (56 px column) that fits 320/360/390 px on every surface.
 */

const must = <T>(value: T | null | undefined): T => {
  if (value == null) throw new Error('expected a value')
  return value
}

function book(title: string, pages: number): BookSnapshot {
  return {
    title: runTitle(title),
    authors: ['Susanna Clarke'],
    isbn13: null,
    isbn10: null,
    pageCount: pages,
    year: 2020,
    language: 'en',
    publisher: TEST_PUBLISHER,
    description: 'A book written for the pulse heart flow.',
    coverUrl: null,
    coverThumbhash: null,
    coverColors: null,
    source: 'apple',
    appleId: uniqueAppleId(),
    openLibraryEditionKey: null,
    openLibraryWorkKey: null,
  }
}

/** Anna follows Ida, Ida has a finished read today (with review), Anna has one of her own: the four surfaces plus own read. */
async function seed(page: Page) {
  const anna = await signedIn(page)
  const ida = await signUpMember()
  await sql(`update auth.users set raw_user_meta_data = raw_user_meta_data || jsonb_build_object('name', $2::text) where id = $1`, [ida.id, 'Ida'])
  await sql(`insert into public.follows (follower_id, followee_id, accepted_at) values ($1, $2, now())`, [anna.id, ida.id])
  const today = isoDay()
  const snapshot = book('Piranesi', 272)
  const added = await createLibrary(ida.client).addToLibrary(snapshot, {
    status: 'finished',
    startedOn: addDays(today, -5),
    endedOn: today,
    rating: 18,
    review: 'A house of tides and statues.',
  })
  if (added.error || !added.data) throw new Error(`Ida’s finish failed: ${String(added.error)}`)
  await sql(`update public.activity set visible_at = now() - interval '1 second' where member_id = $1`, [ida.id])
  const ownSnapshot = book('Own Read', 208)
  const own = await createLibrary(anna.client).addToLibrary(ownSnapshot, {
    status: 'finished',
    startedOn: addDays(today, -4),
    endedOn: today,
    rating: 16,
    review: 'Mine alone in the timeline.',
  })
  if (own.error || !own.data) throw new Error(`Anna’s own finish failed: ${String(own.error)}`)
  await sql(`update public.activity set visible_at = now() - interval '1 second' where member_id = $1`, [anna.id])
  return { anna, ida, title: snapshot.title, bookId: must(added.data.book).id, ownTitle: ownSnapshot.title, ownBookId: must(own.data.book).id }
}

const likeLabel = (name: string, title: string) => en.social.like.label.replace('{name}', name).replace('{title}', title)

async function glyphColor(heart: Locator, token: string) {
  return heart.evaluate((el, cssVar) => {
    const probe = document.createElement('span')
    probe.style.color = `var(${cssVar})`
    document.body.append(probe)
    const expected = getComputedStyle(probe).color
    probe.remove()
    const glyph = el.querySelector('.glyph')
    return { expected, actual: glyph ? getComputedStyle(glyph).color : null }
  }, token)
}

test('feed heart: like, unlike, count, reload, accessible name, and the same read on Home, member and Book readers; own read has none', async ({
  page,
}) => {
  const { title, bookId, ownTitle, ownBookId } = await seed(page)
  await goto(page, '/friends')
  const entry = page.getByTestId('friends.entry')
  await expect(entry).toHaveCount(1)
  const heart = page.getByTestId('friends.entryLike')
  await expect(heart).toBeVisible()
  await expect(heart).toHaveAttribute('aria-pressed', 'false')
  await expect(heart).toHaveAttribute('aria-disabled', 'false')
  await expect(heart).toHaveAccessibleName(likeLabel('Ida', title))
  await expect(page.getByTestId('friends.entryLike.count')).toHaveText('0')
  await expect(heart).toHaveAttribute('data-no-count', '')
  await expect(heart.locator('.count')).toHaveCount(0)
  await expect(heart.locator('.glyph')).toBeVisible()

  await heart.click()
  await expect(heart).toHaveAttribute('aria-pressed', 'true')
  await expect(heart).toHaveAttribute('data-liked', 'true')
  await expect(heart).not.toHaveAttribute('data-no-count', '')
  await expect(heart).toHaveAccessibleName(`${likeLabel('Ida', title)}, 1`)
  await expect(page.getByTestId('friends.entryLike.count')).toHaveText('1')
  await expect(heart.locator('.count')).toHaveText('1')
  await expect(heart.locator('.count')).toBeVisible()

  await goto(page, '/friends')
  await expect(heart).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('friends.entryLike.count')).toHaveText('1')
  await expect(heart).toHaveAccessibleName(`${likeLabel('Ida', title)}, 1`)

  // Home's card shows the same read and heart; the like made in the feed is there and can be taken back and set again.
  await goto(page, '/')
  await expect(page.getByTestId('home.reading')).toBeVisible()
  const card = page.getByTestId('home.friendsFeature')
  await expect(card).toBeVisible()
  const homeHeart = card.getByTestId('home.friendsFeature.like')
  await expect(homeHeart).toBeVisible()
  await expect(homeHeart).toHaveAccessibleName(`${likeLabel('Ida', title)}, 1`)
  await expect(homeHeart).toHaveAttribute('aria-pressed', 'true')
  await expect(card.getByTestId('home.friendsFeature.like.count')).toHaveText('1')
  await homeHeart.click()
  await expect(homeHeart).toHaveAttribute('aria-pressed', 'false')
  await expect(card.getByTestId('home.friendsFeature.like.count')).toHaveText('0')
  await homeHeart.click()
  await expect(homeHeart).toHaveAttribute('aria-pressed', 'true')
  await expect(card.getByTestId('home.friendsFeature.like.count')).toHaveText('1')

  // Her own profile is not a member page; her own read shows no heart on its Book page or in her Library.
  // Ida's row and Book readers (named URL by the friend profile via the feed's member link).
  await goto(page, '/friends')
  await page.getByTestId('friends.entryMember').click()
  await expect(page).toHaveURL(/\/friends\/[0-9a-f-]{36}$/)
  const memberHeart = page.getByTestId('member.finishedLike')
  await expect(memberHeart).toBeVisible()
  await expect(memberHeart).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('member.finishedLike.count')).toHaveText('1')
  await memberHeart.click()
  await expect(memberHeart).toHaveAttribute('aria-pressed', 'false')
  await memberHeart.click()
  await expect(memberHeart).toHaveAttribute('aria-pressed', 'true')

  await goto(page, `/book/${bookId}`)
  const readerRow = page.getByTestId('book.readers.row')
  await expect(readerRow).toHaveCount(1)
  const readerHeart = readerRow.getByTestId('book.readers.row.like')
  await expect(readerHeart).toBeVisible()
  await expect(readerHeart).toHaveAttribute('aria-pressed', 'true')
  await expect(readerHeart).toHaveAccessibleName(`${likeLabel('Ida', title)}, 1`)
  await readerHeart.click()
  await expect(readerHeart).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByTestId('book.readers.row.like.count')).toHaveText('0')
  await readerHeart.click()
  await expect(readerHeart).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('book.readers.row.like.count')).toHaveText('1')

  // Unliking in the reader is the same read: the feed agrees after a reload.
  await page.getByTestId('book.sheet.close').click()
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await goto(page, '/friends')
  await expect(heart).toHaveAttribute('aria-pressed', 'true')
  await heart.click()
  await expect(heart).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByTestId('friends.entryLike.count')).toHaveText('0')
  await goto(page, '/friends')
  await expect(heart).toHaveAttribute('aria-pressed', 'false')

  // Her own read has no heart anywhere: not in the feed, not on its Book page's circle (self is never a reader).
  await goto(page, '/friends')
  await expect(page.getByTestId('friends.entry')).toHaveCount(1)
  await expect(page.getByTestId('friends.entryBook')).toHaveText(title)
  await goto(page, '/library')
  await page.getByTestId('library.segment.finished').click()
  await expect(page.getByTestId('library.entry').filter({ hasText: title })).toHaveCount(0)
  const ownEntry = page.getByTestId('library.entry').filter({ hasText: ownTitle })
  await expect(ownEntry).toHaveCount(1)
  await expect(ownEntry.getByRole('button', { name: likeLabel('Anna', ownTitle) })).toHaveCount(0)
  await goto(page, `/book/${bookId}`)
  await expect(page.getByTestId('book.readers.row')).toHaveCount(1)
  await page.getByTestId('book.sheet.close').click()
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await goto(page, `/book/${ownBookId}`)
  await expect(page.getByTestId('book.readers.row')).toHaveCount(0)
  await expect(page.getByRole('button', { name: likeLabel('Anna', ownTitle) })).toHaveCount(0)
})

test('busy disables taps, a refusal says so and takes the like back, offline is aria-disabled and faint', async ({ page }) => {
  await seed(page)
  await goto(page, '/friends')
  const heart = page.getByTestId('friends.entryLike')
  await expect(heart).toHaveAttribute('aria-pressed', 'false')

  // Busy: the optimistic face shows at once, the button is disabled and a second click is ignored; then the answer lands.
  await page.route('**/rest/v1/rpc/like', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    await new Promise((resolve) => setTimeout(resolve, 900))
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ likes: 1, liked: true }),
    })
  })
  await heart.click()
  await expect(heart).toBeDisabled()
  await expect(heart).toHaveAttribute('aria-disabled', 'true')
  await expect(heart).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('friends.entryLike.count')).toHaveText('1')
  await heart.dispatchEvent('click')
  await expect(page.getByTestId('friends.entryLike.count')).toHaveText('1')
  await expect(heart).toBeEnabled({ timeout: 5000 })
  await expect(heart).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('friends.entryLike.count')).toHaveText('1')
  await page.unroute('**/rest/v1/rpc/like')

  // Back to unliked, then a refused like: the optimistic face returns to the old one and the row says why.
  await heart.click()
  await expect(heart).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByTestId('friends.entryLike.count')).toHaveText('0')
  await page.route('**/rest/v1/rpc/like', (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    return route.fulfill({
      status: 500,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ message: 'boom' }),
    })
  })
  await heart.click()
  const error = page.getByTestId('friends.entryLike.error')
  await expect(error).toBeVisible()
  await expect(error).toHaveAttribute('role', 'alert')
  await expect(error).toHaveText(en.social.like.error)
  await expect(heart).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByTestId('friends.entryLike.count')).toHaveText('0')
  await page.unroute('**/rest/v1/rpc/like')
  await heart.click()
  await expect(heart).toHaveAttribute('aria-pressed', 'true')
  await expect(error).toHaveCount(0)
  await expect(page.getByTestId('friends.entryLike.count')).toHaveText('1')

  // Offline: the liked heart faints to the idle ink, says aria-disabled, keeps focus and ignores taps.
  await page.context().setOffline(true)
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false)
  await expect(heart).toHaveAttribute('aria-disabled', 'true')
  expect(await heart.evaluate((el) => (el as HTMLButtonElement).disabled)).toBe(false)
  await heart.focus()
  expect(await heart.evaluate((el) => el === document.activeElement)).toBe(true)
  await expect(heart).toHaveAttribute('data-liked', 'true')
  const faint = await glyphColor(heart, '--color-ink-faint')
  expect(faint.actual).toBe(faint.expected)
  await heart.dispatchEvent('click')
  await expect(heart).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('friends.entryLike.count')).toHaveText('1')
  await page.context().setOffline(false)
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(true)
  await expect(heart).toHaveAttribute('aria-disabled', 'false')
  expect(await heart.getAttribute('aria-label')).toBeNull()
})

test('Reduce Motion flips at once with no pop; without it the pulse runs; keyboard Space toggles', async ({ page }) => {
  await seed(page)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await goto(page, '/friends')
  const heart = page.getByTestId('friends.entryLike')
  await page.keyboard.press('Tab')
  await heart.focus()
  // Keyboard activation jumps at once (no pointer pop), as Vue Bits does.
  await page.keyboard.press('Space')
  await expect(heart).toHaveAttribute('aria-pressed', 'true')
  await expect(heart).toHaveAttribute('data-liked', 'true')
  expect(await heart.getAttribute('data-running')).toBeNull()
  await expect(heart).toHaveAttribute('aria-disabled', 'false')
  await page.keyboard.press('Space')
  await expect(heart).toHaveAttribute('aria-pressed', 'false')
  expect(await heart.getAttribute('data-running')).toBeNull()
  await expect(heart).toHaveAttribute('aria-disabled', 'false')

  // A pointer like runs the pop and roll, then lands.
  await heart.click()
  await expect(heart).toHaveAttribute('aria-pressed', 'true')
  await expect(heart).toHaveAttribute('data-running', '')
  await expect(heart.locator('.count .roll')).toBeVisible({ timeout: 1500 })
  await expect(heart).not.toHaveAttribute('data-running', '', { timeout: 2500 })
  await expect(heart).toHaveAttribute('data-liked', 'true')
  await expect(heart).toHaveAttribute('aria-disabled', 'false')
  await heart.click()
  await expect(heart).toHaveAttribute('aria-pressed', 'false')
  await expect(heart).toHaveAttribute('data-running', '')
  await expect(heart).not.toHaveAttribute('data-running', '', { timeout: 2500 })
  await expect(heart).toHaveAttribute('data-liked', 'false')
  await expect(heart).toHaveAttribute('aria-disabled', 'false')
  // Reduced motion: no data-running at all, the state and count flip at once.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await heart.click()
  await expect(heart).toHaveAttribute('aria-pressed', 'true')
  await expect(heart).toHaveAttribute('data-liked', 'true')
  expect(await heart.getAttribute('data-running')).toBeNull()
  await expect(page.getByTestId('friends.entryLike.count')).toHaveText('1')
  await expect(heart).toHaveAttribute('aria-disabled', 'false')
  await heart.click()
  await expect(heart).toHaveAttribute('aria-pressed', 'false')
  await expect(heart).toHaveAttribute('data-liked', 'false')
  expect(await heart.getAttribute('data-running')).toBeNull()
  await expect(page.getByTestId('friends.entryLike.count')).toHaveText('0')
})

for (const width of [320, 360, 390]) {
  test(`layout at ${width} px: no side scroll or collision on feed, Home card, member and Book readers; themes and axe`, async ({ page }) => {
    test.slow()
    const { bookId } = await seed(page)
    await page.setViewportSize({ width, height: 844 })
    await goto(page, '/friends')
    const heart = page.getByTestId('friends.entryLike')
    await heart.click()
    await expect(heart).toHaveAttribute('aria-pressed', 'true')

    const surfaces: { path: string; row: string; like: string; want?: string }[] = [
      { path: '/friends', row: 'friends.entry', like: 'friends.entryLike', want: 'friends.entryWantToRead' },
      { path: '/', row: 'home.friendsFeature', like: 'home.friendsFeature.like', want: 'home.friendsFeature.wantToRead' },
    ]
    for (const surface of surfaces) {
      await goto(page, surface.path)
      if (surface.path === '/') await expect(page.getByTestId('home.reading')).toBeVisible()
      await expect(page.getByTestId(surface.row).first()).toBeVisible()
      await expectNoSideScroll(page, `${surface.row} at ${width}`)
      const measured = await page.getByTestId(surface.row).first().evaluate(
        (row, [rowId, likeId, wantId]) => {
          const box = (el: Element | null) => {
            if (!el) return null
            const r = el.getBoundingClientRect()
            return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }
          }
          const rowEl = row as HTMLElement
          const actions = row.querySelector('[data-testid="rowActions"]')
          const like = row.querySelector(`[data-testid="${likeId}"]`)
          const want = wantId ? row.querySelector(`[data-testid="${wantId}"]`) : null
          const text = row.querySelector('.min-w-0.flex-1')
          const pill = like?.querySelector('.pill') ?? null
          return {
            row: box(rowEl),
            actions: box(actions),
            like: box(like),
            want: box(want),
            text: box(text),
            pill: box(pill),
            rowId,
            likeCount: likeId,
          }
        },
        [surface.row, surface.like, surface.want],
      )
      expect(measured.actions, 'row actions exist').not.toBeNull()
      expect(measured.like, 'heart exists').not.toBeNull()
      expect(measured.text, 'text column exists').not.toBeNull()
      const { row, actions, like, want, text, pill } = measured
      const r = must(row)
      const a = must(actions)
      const l = must(like)
      const t = must(text)
      const p = must(pill)
      expect(l.left, 'heart inside row left').toBeGreaterThanOrEqual(r.left - 0.5)
      expect(l.right, 'heart inside row right').toBeLessThanOrEqual(r.right + 0.5)
      expect(l.top, 'heart inside row top').toBeGreaterThanOrEqual(r.top - 0.5)
      expect(l.bottom, 'heart inside row bottom').toBeLessThanOrEqual(r.bottom + 0.5)
      expect(a.right, 'actions inside row right').toBeLessThanOrEqual(r.right + 0.5)
      expect(t.right, 'text left of actions').toBeLessThanOrEqual(a.left + 0.5)
      expect(p.left, 'pill inside button left').toBeGreaterThanOrEqual(l.left - 0.5)
      expect(p.right, 'pill inside button right').toBeLessThanOrEqual(l.right + 0.5)
      expect(p.top, 'pill inside button top').toBeGreaterThanOrEqual(l.top - 0.5)
      expect(p.bottom, 'pill inside button bottom').toBeLessThanOrEqual(l.bottom + 0.5)
      if (want) expect(l.top, 'want to read above the heart').toBeGreaterThanOrEqual(want.bottom - 0.5)
    }

    // The friend's member page and the Book's reader row, with the same like.
    await goto(page, '/friends')
    await page.getByTestId('friends.entryMember').click()
    await expect(page).toHaveURL(/\/friends\/[0-9a-f-]{36}$/)
    await expect(page.getByTestId('member.finishedLike')).toBeVisible()
    await expectNoSideScroll(page, `member row at ${width}`)
    const member = await page.getByTestId('member.finishedLike').evaluate((like) => {
      const row = like.closest('div.flex.items-start')
      const r = row?.getBoundingClientRect()
      const l = like.getBoundingClientRect()
      const text = row?.querySelector('.min-w-0.flex-1')?.getBoundingClientRect()
      return { row: r && { left: r.left, right: r.right, top: r.top, bottom: r.bottom }, like: { left: l.left, right: l.right, top: l.top, bottom: l.bottom }, textRight: text?.right ?? null }
    })
    expect(member.row).not.toBeNull()
    expect(member.like.left).toBeGreaterThanOrEqual(must(member.row).left - 0.5)
    expect(member.like.right).toBeLessThanOrEqual(must(member.row).right + 0.5)
    expect(member.like.top).toBeGreaterThanOrEqual(must(member.row).top - 0.5)
    expect(member.like.bottom).toBeLessThanOrEqual(must(member.row).bottom + 0.5)
    expect(member.textRight).not.toBeNull()
    expect(must(member.textRight)).toBeLessThanOrEqual(member.like.left + 0.5)

    await goto(page, `/book/${bookId}`)
    const readerRow = page.getByTestId('book.readers.row')
    await expect(readerRow).toBeVisible()
    await expectNoSideScroll(page, `Book readers row at ${width}`)
    const reader = await readerRow.evaluate((row) => {
      const r = row.getBoundingClientRect()
      const actions = row.querySelector('[data-testid="rowActions"]')?.getBoundingClientRect()
      const like = row.querySelector('[data-testid="book.readers.row.like"]')?.getBoundingClientRect()
      const text = row.querySelector('.min-w-0.flex-1')?.getBoundingClientRect()
      return { row: { left: r.left, right: r.right, top: r.top, bottom: r.bottom }, actions: actions && { left: actions.left, right: actions.right }, like: like && { left: like.left, right: like.right, top: like.top, bottom: like.bottom }, textRight: text?.right ?? null }
    })
    expect(reader.like).toBeTruthy()
    const readerLike = must(reader.like)
    const readerActions = must(reader.actions)
    expect(readerLike.right).toBeLessThanOrEqual(reader.row.right + 0.5)
    expect(readerLike.top).toBeGreaterThanOrEqual(reader.row.top - 0.5)
    expect(readerLike.bottom).toBeLessThanOrEqual(reader.row.bottom + 0.5)
    expect(reader.textRight).not.toBeNull()
    expect(must(reader.textRight)).toBeLessThanOrEqual(readerActions.left + 0.5)

    // Light and Dark: the idle glyph is the faint token and a liked one the accent token, on the same pill.
    await page.getByTestId('book.sheet.close').click()
    await expect(page.getByTestId('book.sheet')).toHaveCount(0)
    if (width === 390) {
      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme })
        await goto(page, '/friends')
        const heartOnFeed = page.getByTestId('friends.entryLike')
        if ((await heartOnFeed.getAttribute('aria-pressed')) === 'true') await heartOnFeed.click()
        await expect(heartOnFeed).toHaveAttribute('aria-pressed', 'false')
        const idle = await glyphColor(heartOnFeed, '--color-ink-faint')
        expect(idle.actual, `idle glyph is faint in ${scheme}`).toBe(idle.expected)
        const stroke = await heartOnFeed.locator('.glyph svg').evaluate((svg) => getComputedStyle(svg).stroke)
        expect(stroke, `idle outline in ${scheme}`).toBe(idle.expected)
        await heartOnFeed.click()
        await expect(heartOnFeed).toHaveAttribute('aria-pressed', 'true')
        const liked = await glyphColor(heartOnFeed, '--color-accent')
        expect(liked.actual, `liked glyph is accent in ${scheme}`).toBe(liked.expected)
        const fill = await heartOnFeed.locator('.glyph svg').evaluate((svg) => getComputedStyle(svg).fill)
        expect(fill, `liked fill in ${scheme}`).toBe(liked.expected)
      }
      await expectAccessible(page, `the feed at 390 px with a liked heart`)
      await goto(page, '/')
      await expect(page.getByTestId('home.reading')).toBeVisible()
      await expect(page.getByTestId('home.friendsFeature.like')).toBeVisible()
      await expectAccessible(page, 'Home’s friends card with a liked heart')
      await page.getByTestId('home.friendsFeature.member').click()
      await expect(page.getByTestId('member.finishedLike')).toBeVisible()
      await untilStill(page)
      await expectAccessible(page, 'a member’s finished row with a liked heart')
      await goto(page, `/book/${bookId}`)
      await expect(page.getByTestId('book.readers.row.like')).toBeVisible()
      await expectAccessible(page, 'a Book’s Readers row with a liked heart')
    }
  })
}
