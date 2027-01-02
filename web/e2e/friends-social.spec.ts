import type { Locator, Page } from '@playwright/test'
import type { BookSnapshot } from '../app/data/books'
import { createLibrary } from '../app/data/library'
import { createManualBooks } from '../app/data/manualBooks'
import { addDays, isoDay } from '../app/utils/dates'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { signUpMember } from '../tests/support/member'
import {
  createInviteCode,
  runTitle,
  serviceRoleKey,
  sql,
  stack,
  TEST_PUBLISHER,
  uniqueAppleId,
  uniqueEmail,
} from '../tests/support/stack'
import { expect, test } from './fixtures'
import { goto, openSettings, signedIn, untilStill } from './support'

/**
 * F5a: the social profile's read-only progress (Accordion preview + Reading this week Days log), follow graph
 * counts and lists, and the Privacy switches / private-account gates.
 *
 * Rules behind the screens are Vitest (`tests/member-reading-accordion.test.ts`,
 * `tests/member-reading-days.test.ts`, `tests/member-follows-ui.test.ts`, `tests/member-profile*.test.ts`).
 */

const need = <T>(value: T | null | undefined): T => {
  if (value == null) throw new Error('expected a value')
  return value
}

const TOUCH = { pointerType: 'touch', pointerId: 1, isPrimary: true, button: 0, bubbles: true, cancelable: true }

/** A finger swipe over `target`: pointer down, a few moves, up, as the touch pointer events one finger gives. */
async function swipe(target: Locator, dx: number, dy = 0) {
  const box = need(await target.boundingBox())
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await target.dispatchEvent('pointerdown', { ...TOUCH, clientX: x, clientY: y, buttons: 1 })
  for (const step of [0.2, 0.5, 0.8, 1]) {
    await target.dispatchEvent('pointermove', { ...TOUCH, clientX: x + dx * step, clientY: y + dy * step, buttons: 1 })
  }
  await target.dispatchEvent('pointerup', { ...TOUCH, clientX: x + dx, clientY: y + dy, buttons: 0 })
}

const book = (title: string, pages: number | null, source: BookSnapshot['source'] = 'apple'): BookSnapshot => ({
  title: runTitle(title),
  authors: ['Susanna Clarke'],
  isbn13: null,
  isbn10: null,
  pageCount: pages,
  year: 2020,
  language: 'en',
  publisher: TEST_PUBLISHER,
  description: 'A book written for the friends social flow.',
  coverUrl: null,
  coverThumbhash: null,
  coverColors: null,
  source,
  appleId: source === 'apple' ? uniqueAppleId() : null,
  openLibraryEditionKey: null,
  openLibraryWorkKey: null,
})

async function name(id: string, value: string) {
  await sql('update auth.users set raw_user_meta_data = raw_user_meta_data || $2::jsonb where id = $1', [
    id,
    JSON.stringify({ name: value }),
  ])
}

/** A member with no signed-in client of her own, made through the auth admin (for graph rows and pagination). */
async function plainMember(invite: string, value: string): Promise<{ id: string }> {
  const email = uniqueEmail('friend')
  const key = serviceRoleKey()
  const response = await fetch(`${stack.url}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ email, email_confirm: true, user_metadata: { name: value, invite_code: invite } }),
  })
  if (!response.ok) throw new Error(`Could not make ${value}: ${response.status} ${await response.text()}`)
  const made = (await response.json()) as { id: string }
  await name(made.id, value)
  return { id: made.id }
}

/** A followed member, accepted `minutesAgo` before now. */
async function follow(follower: string, followee: string, accepted: boolean, minutesAgo: number) {
  await sql(
    `insert into public.follows (follower_id, followee_id, requested_at, accepted_at)
     values ($1, $2, now() - ($3::int * interval '1 minute'), $4)
     on conflict (follower_id, followee_id) do update
       set requested_at = excluded.requested_at, accepted_at = excluded.accepted_at, declined_at = null`,
    [follower, followee, minutesAgo, accepted ? new Date(Date.now() - minutesAgo * 60_000).toISOString() : null],
  )
}

/** A reading session of an open read, its progress and reading-log rows (page or percent). */
async function readingProgress(
  entryId: string,
  progress: { page?: number; percent?: number } | null,
  days: { day: string; startPage?: number; endPage?: number; startPercent?: number; endPercent?: number }[] = [],
) {
  const [session] = await sql<{ id: string }>(
    'select id from public.reading_sessions where entry_id = $1 and outcome is null',
    [entryId],
  )
  if (!session) throw new Error('An open read has no session')
  if (progress?.page !== undefined) {
    await sql('update public.reading_sessions set progress_page = $2, progress_percent = null, progress_updated_at = now() where id = $1', [session.id, progress.page])
  } else if (progress?.percent !== undefined) {
    await sql('update public.reading_sessions set progress_percent = $2, progress_page = null, progress_updated_at = now() where id = $1', [session.id, progress.percent])
  }
  for (const day of days) {
    await sql(
      `insert into public.reading_progress_days (session_id, day, start_page, end_page, start_percent, end_percent)
       values ($1, $2, $3, $4, $5, $6)`,
      [session.id, day.day, day.startPage ?? null, day.endPage ?? null, day.startPercent ?? null, day.endPercent ?? null],
    )
  }
  return session.id
}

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

test.describe.configure({ mode: 'serial' })

test('a member shows the immutable Accordion preview and the Reading this week Days log, read-only', async ({ page }) => {
  test.slow()
  const anna = await signedIn(page)
  await name(anna.id, 'Anna')
  const ida = await signUpMember()
  await name(ida.id, 'Ida')
  await follow(anna.id, ida.id, true, 1)

  const today = isoDay()
  const library = createLibrary(ida.client)
  const ids: Record<string, string> = {}
  for (const [title, pages, back] of [
    ['Tideglass', 300, 0],
    ['Salt Hours', null, 1],
    ['The Long Finish', 220, 2],
    ['Quiet Start', 240, 3],
  ] as const) {
    const added = await library.addToLibrary(book(title, pages), { status: 'reading', startedOn: addDays(today, -back) })
    if (added.error) throw new Error(`Could not add ${title}: ${added.error}`)
    ids[title] = added.data.id
  }
  const manual = await createManualBooks(ida.client).addManualBook(
    { title: runTitle('Handwritten Notes'), author: 'Susanna Clarke', pageCount: '200' },
    { status: 'reading', startedOn: addDays(today, -4) },
  )
  if (!manual.data) throw new Error(`Could not add Handwritten Notes: ${manual.error}`)
  ids['Handwritten Notes'] = manual.data.id
  await readingProgress(need(ids['Tideglass']), { page: 126 }, [
    { day: today, startPage: 100, endPage: 126 },
    { day: addDays(today, -1), startPage: 80, endPage: 100 },
    { day: addDays(today, -3), startPage: 126, endPage: 120 },
  ])
  await readingProgress(need(ids['Salt Hours']), { percent: 45 }, [
    { day: today, startPercent: 40, endPercent: 45 },
  ])
  await readingProgress(need(ids['The Long Finish']), { page: 220 })
  await readingProgress(need(ids['Handwritten Notes']), { page: 20 })

  let logRequests = 0
  page.on('request', (request) => {
    if (/\/rpc\/member_reading_log(?:\?|$)/.test(request.url())) logRequests++
  })

  await goto(page, `/friends/${ida.id}`)
  await expect(page.getByTestId('member.name')).toHaveText('Ida')
  await expect(page.getByTestId('member.reading')).toBeVisible()
  await expect(page.getByTestId('member.reading').getByRole('heading')).toHaveText(en.member.reading)
  await expect(page.getByTestId('member.readingBooks')).toHaveCount(0)
  const accordion = page.getByTestId('member.readingAccordion')
  await expect(accordion).toBeVisible()
  await expect(accordion.getByTestId('member.readingAccordion.open')).toHaveCount(1)
  await expect(accordion.getByTestId('member.readingAccordion.spine')).toHaveCount(4)
  await expect(accordion.getByTestId('member.readingAccordion.picker')).toBeVisible()
  await expect(accordion.getByTestId('member.readingAccordion.pick')).toHaveCount(5)
  // Three books in one row: the open jacket and two neighbouring spines sit inside the stage.
  const stage = accordion.getByRole('group', { name: en.member.reading })
  const stageBox = await stage.boundingBox()
  if (!stageBox) throw new Error('The Accordion stage has no box')
  const spinesInStage = await accordion.getByTestId('member.readingAccordion.spine').evaluateAll(
    (els, box) =>
      els.filter((el) => {
        const rect = el.getBoundingClientRect()
        const centre = rect.left + rect.width / 2
        return centre > box.x && centre < box.x + box.width
      }).length,
    stageBox,
  )
  expect(spinesInStage).toBe(2)

  // The open card: page, total, percent, Started; no editable controls.
  await expect(accordion.getByTestId('member.readingAccordion.progressValue')).toHaveText('126')
  await expect(accordion.getByTestId('member.readingAccordion.progressTotal')).toHaveText('300')
  await expect(accordion.getByTestId('member.readingAccordion.progressPercent')).toHaveText('42 %')
  await expect(accordion.getByTestId('member.readingAccordion.started')).toContainText('Started')
  await expect(accordion.getByRole('button')).toHaveCount(4)
  await expect(accordion.getByRole('button', { name: /^(Update|Finish|Undo|More|Update progress)$/i })).toHaveCount(0)
  await expect(accordion.getByTestId('member.readingAccordion.book')).toHaveAttribute('href', /^\/book\//)
  await expect(accordion.getByText(en.book.progress.updateShort, { exact: true })).toHaveCount(0)

  // Picker: percent-only, The end., Not started yet, and a Manual book that opens nothing.
  await accordion.getByTestId('member.readingAccordion.pick').nth(1).click()
  await expect(accordion.getByTestId('member.readingAccordion.progressValue')).toHaveText('45 %')
  await expect(accordion.getByTestId('member.readingAccordion.progressTotal')).toHaveCount(0)
  await accordion.getByTestId('member.readingAccordion.pick').nth(2).click()
  await expect(accordion.getByTestId('member.readingAccordion.theEnd')).toHaveText(en.book.progress.theEnd)
  await accordion.getByTestId('member.readingAccordion.pick').nth(3).click()
  await expect(accordion.getByTestId('member.readingAccordion.progressValue')).toHaveText(en.member.notStarted)
  await accordion.getByTestId('member.readingAccordion.pick').nth(4).click()
  await expect(accordion.getByTestId('member.readingAccordion.title')).toHaveText(runTitle('Handwritten Notes'))
  await expect(accordion.getByTestId('member.readingAccordion.book')).toHaveJSProperty('tagName', 'SPAN')

  // A spine tap and the keyboard arrows move the selection.
  await accordion.getByRole('button', { name: /Quiet Start/ }).click()
  await expect(accordion.getByTestId('member.readingAccordion.progressValue')).toHaveText(en.member.notStarted)
  await page.keyboard.press('ArrowRight')
  await expect(accordion.getByTestId('member.readingAccordion.progressValue')).toHaveText('20')
  await accordion.getByTestId('member.readingAccordion.pick').nth(0).click()
  await expect(accordion.getByTestId('member.readingAccordion.progressValue')).toHaveText('126')
  await page.keyboard.press('ArrowRight')
  await expect(accordion.getByTestId('member.readingAccordion.progressValue')).toHaveText('45 %')
  await page.keyboard.press('Home')
  await expect(accordion.getByTestId('member.readingAccordion.progressValue')).toHaveText('126')

  // Reading this week: one log request, seven dates, the leaf's day detail and quiet/correction days.
  await expect(page.getByTestId('member.logSection')).toBeVisible()
  await expect(page.getByTestId('member.logSection').getByRole('heading', { level: 2, name: en.member.logTitle })).toBeVisible()
  await expect(page.getByTestId('member.log')).toBeVisible()
  const days = page.getByTestId('member.logDay')
  await expect(days).toHaveCount(7)
  await expect(page.locator(`[data-testid="member.logDay"][data-day="${today}"]`)).toHaveAttribute('aria-pressed', 'true')
  expect(logRequests).toBe(1)
  const leaf = page.getByTestId('member.logLeaf')
  await expect(leaf).toContainText('Today')
  await expect(page.getByTestId('member.logBook')).toHaveCount(2)
  await expect(leaf).toContainText(runTitle('Tideglass'))
  await expect(leaf).toContainText(runTitle('Salt Hours'))
  await expect(page.getByTestId('member.logAmount').filter({ hasText: '+26' })).toHaveCount(1)
  await expect(page.getByTestId('member.logAmount').filter({ hasText: '+5 %' })).toHaveCount(1)
  await expect(page.getByTestId('member.logEnd').filter({ hasText: 'p. 126' })).toHaveCount(1)
  await expect(page.getByTestId('member.logEnd').filter({ hasText: '45 %' })).toHaveCount(1)
  await expect(leaf).toContainText('2 books')

  // Reduce Motion: no transitions on the selected day, rolling date or rows, and no animation objects.
  const reduced = await page.getByTestId('member.logLeaf').evaluate((el) => {
    const day = document.querySelector('[data-testid="member.logDay"][aria-pressed="true"]') as Element
    const date = el.querySelector('.date-stop') as Element
    const entry = el.querySelector('.entry') as Element
    return {
      day: getComputedStyle(day).transitionProperty,
      date: getComputedStyle(date).transitionProperty,
      entry: getComputedStyle(entry).transitionProperty,
    }
  })
  expect(reduced).toEqual({ day: 'none', date: 'none', entry: 'none' })

  // A quiet day: the date stays selected and the leaf says no reading was logged.
  const quiet = addDays(today, -2)
  await page.locator(`[data-testid="member.logDay"][data-day="${quiet}"]`).click()
  await expect(page.locator(`[data-testid="member.logDay"][data-day="${quiet}"]`)).toHaveAttribute('aria-pressed', 'true')
  await expect(leaf).toContainText(en.member.logQuiet)
  await expect(page.getByTestId('member.logBook')).toHaveCount(0)
  expect(await page.getByTestId('member.log').evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0)

  // A correction day: a quiet negative amount and its end position.
  const correction = addDays(today, -3)
  await page.locator(`[data-testid="member.logDay"][data-day="${correction}"]`).click()
  await expect(leaf).toContainText(runTitle('Tideglass'))
  await expect(page.getByTestId('member.logAmount')).toHaveText('−6')
  await expect(page.getByTestId('member.logEnd')).toHaveText('p. 120')

  // Arrow keys move focus and selection between dates.
  const yesterday = addDays(today, -1)
  const yesterdayButton = page.locator(`[data-testid="member.logDay"][data-day="${yesterday}"]`)
  await yesterdayButton.focus()
  await page.keyboard.press('ArrowLeft')
  await expect(page.locator(`[data-testid="member.logDay"][data-day="${quiet}"]`)).toBeFocused()
  await expect(page.locator(`[data-testid="member.logDay"][data-day="${quiet}"]`)).toHaveAttribute('aria-pressed', 'true')

  // No Show all, no editor: the seven day buttons are the log's only buttons.
  await expect(page.getByTestId('member.log').getByRole('button')).toHaveCount(7)
  await expect(page.getByTestId('member.log').locator('input, textarea')).toHaveCount(0)
  await expect(page.getByTestId('member.logSection')).not.toContainText(/Show all|Add day/i)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)

  // Accordion swipe over the open card: a horizontal touch drag switches books; a vertical one is the page's;
  // a tap on the title still opens its Book.
  await expect(stage).toHaveCSS('touch-action', 'pan-y pinch-zoom')
  const openCover = accordion.getByTestId('member.readingAccordion.cover')
  await swipe(openCover, -120)
  await expect(accordion.getByTestId('member.readingAccordion.progressValue')).toHaveText('45 %')
  await expect(page).toHaveURL(new RegExp(`/friends/${ida.id}$`))
  // A vertical drag is not prevented and changes nothing.
  const vertical = await openCover.evaluate((el) => {
    const box = el.getBoundingClientRect()
    const init = {
      pointerType: 'touch', pointerId: 2, isPrimary: true, button: 0, buttons: 1,
      clientX: box.x + box.width / 2, clientY: box.y + box.height / 2, bubbles: true, cancelable: true,
    }
    const down = new PointerEvent('pointerdown', init)
    const move = new PointerEvent('pointermove', { ...init, clientY: init.clientY - 100 })
    const up = new PointerEvent('pointerup', { ...init, buttons: 0, clientY: init.clientY - 180 })
    const allowed = el.dispatchEvent(down) && el.dispatchEvent(move) && el.dispatchEvent(up)
    return allowed && !down.defaultPrevented && !move.defaultPrevented && !up.defaultPrevented
  })
  expect(vertical).toBe(true)
  await expect(accordion.getByTestId('member.readingAccordion.progressValue')).toHaveText('45 %')
  // A tap on the open title opens the Book (and a swipe's swallowed click does not stick).
  // Wait on the page clock for the swipe's 340 ms click-suppression window to pass.
  const swipedAt = await page.evaluate(() => performance.now())
  await page.waitForFunction((until) => performance.now() >= until, swipedAt + 400, { polling: 50 })
  await accordion.getByTestId('member.readingAccordion.book').tap()
  await expect(page.getByTestId('book.title')).toContainText(runTitle('Salt Hours'))
})

test('the hero follow counts open Following and Followers with row actions, pagination, close-before-route and focus return', async ({ page }) => {
  test.slow()
  const anna = await signedIn(page)
  await name(anna.id, 'Anna')
  const ida = await signUpMember()
  await name(ida.id, 'Ida')
  const invite = await createInviteCode({ maxUses: 60 })
  const [ben, cleo, dora, eve] = await Promise.all([
    plainMember(invite, 'Ben'),
    plainMember(invite, 'Cleo'),
    plainMember(invite, 'Dora'),
    plainMember(invite, 'Eve'),
  ])
  const fillers = await Promise.all(Array.from({ length: 29 }, (_, index) => plainMember(invite, `Filler ${String(index + 1).padStart(2, '0')}`)))

  // Ida follows Ben, Cleo and Dora; Anna follows Ida, Cleo; Anna asked Dora; Ben, Eve and fillers follow Ida.
  await follow(ida.id, need(ben).id, true, 3)
  await follow(ida.id, need(cleo).id, true, 4)
  await follow(ida.id, need(dora).id, true, 5)
  await follow(anna.id, ida.id, true, 0)
  await follow(anna.id, need(cleo).id, true, 6)
  await follow(anna.id, need(dora).id, false, 7)
  await follow(need(ben).id, ida.id, true, 1)
  await follow(need(eve).id, ida.id, true, 2)
  for (const [index, filler] of fillers.entries()) await follow(filler.id, ida.id, true, 10 + index)

  await goto(page, `/friends/${ida.id}`)
  await expect(page.getByTestId('member.name')).toHaveText('Ida')
  const counts = page.getByTestId('member.followsCounts')
  await expect(counts).toBeVisible()
  await expect(counts).toContainText('3 following')
  await expect(counts).toContainText('32 followers')

  // Following: Follow, Requested, Following and ⋯ over the row actions.
  const followingCount = page.getByTestId('member.followingCount')
  await expect(followingCount).toHaveAttribute('aria-label', '3 following, show list')
  await openSheet(page, 'member.followingCount', 'member.followSheet')
  const sheet = page.getByTestId('member.followSheet')
  await expect(sheet.getByRole('heading', { level: 2 })).toHaveText('Following')
  await expect(sheet).toHaveAccessibleName('Following')
  await expect(sheet.getByTestId('member.followSheet.subtitle')).toHaveText('Ida')
  await expect(sheet).toHaveAccessibleDescription('Ida')
  await expect(sheet).toContainText('Following')
  await expect(page.getByTestId('member.followRow')).toHaveCount(3)

  const row = (text: string) => page.getByTestId('member.followRow').filter({ hasText: text })
  await expect(row('Ben').getByTestId('member.followRowFollow')).toBeVisible()
  await row('Ben').getByTestId('member.followRowFollow').click()
  await expect(row('Ben').getByTestId('member.followRowFollowing')).toBeVisible()
  await expect(row('Ben').getByTestId('member.followRowFollow')).toHaveCount(0)
  await expect(row('Dora').getByTestId('member.followRowRequested')).toHaveText('Requested')
  await expect(row('Cleo').getByTestId('member.followRowFollowing')).toHaveText('Following')

  await row('Cleo').getByTestId('member.followRowMore').click()
  const memberSheet = page.getByTestId('memberSheet')
  await expect(memberSheet).toBeVisible()
  await untilStill(page)
  await expect(memberSheet.getByRole('heading', { level: 2 })).toHaveText('Cleo')
  await expect(memberSheet).toHaveAccessibleName('Cleo')
  await expect(memberSheet.getByTestId('memberSheet.close')).toBeVisible()
  await expect(memberSheet.getByTestId('memberSheet.cancel')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(memberSheet).toBeHidden()
  await expect(sheet).toBeVisible()
  await expect(row('Cleo').getByTestId('member.followRowMore')).toBeFocused()

  await closeSheet(page, 'member.followSheet')
  await expect(followingCount).toBeFocused()

  // Followers: self row You (a non-link, no actions), Follow on Eve, 30-row first page then Show more.
  await openSheet(page, 'member.followersCount', 'member.followSheet')
  await expect(sheet.getByRole('heading', { level: 2 })).toHaveText('Followers')
  await expect(sheet).toHaveAccessibleName('Followers')
  await expect(sheet.getByTestId('member.followSheet.subtitle')).toHaveText('Ida')
  await expect(sheet).toHaveAccessibleDescription('Ida')
  await expect(sheet).toContainText('Followers')
  await expect(page.getByTestId('member.followRow')).toHaveCount(30)
  await expect(row('Anna').getByTestId('member.followRowYou')).toHaveText('You')
  await expect(row('Anna').getByTestId('member.followRowMore')).toHaveCount(0)
  await expect(row('Anna').getByTestId('member.followRowFollow')).toHaveCount(0)
  await expect(row('Anna').getByTestId('member.followRowMember')).toHaveJSProperty('tagName', 'SPAN')
  await expect(row('Eve').getByTestId('member.followRowFollow')).toBeVisible()
  await expect(row('Ben').getByTestId('member.followRowFollowing')).toBeVisible()

  await page.getByTestId('member.followSheet.loadMore').dispatchEvent('click')
  await expect(page.getByTestId('member.followRow')).toHaveCount(32)
  await expect(page.getByTestId('member.followSheet.loadMore')).toHaveCount(0)
  await expect(row('Filler 29')).toBeVisible()

  // A row tap closes the sheet before routing to the member's profile.
  await row('Eve').getByTestId('member.followRowMember').click()
  await expect(page).toHaveURL(new RegExp(`/friends/${need(eve).id}$`))
  await expect(page.getByTestId('member.followSheet')).toHaveCount(0)
  await expect(page.getByTestId('member.name')).toHaveText('Eve')
})

test('Privacy switches save, progress/follows gating hides the sections, and a private account gates them to accepted followers', async ({ page }) => {
  test.slow()
  const anna = await signedIn(page)
  await name(anna.id, 'Anna')
  const ida = await signUpMember()
  await name(ida.id, 'Ida')
  const ben = await signUpMember()
  await name(ben.id, 'Ben')
  await follow(anna.id, ida.id, true, 1)
  await follow(ben.id, ida.id, true, 2)
  await follow(ida.id, ben.id, true, 3)

  const today = isoDay()
  const added = await createLibrary(ida.client).addToLibrary(book('Tideglass', 300), { status: 'reading', startedOn: addDays(today, -1) })
  if (added.error) throw new Error(`Could not add Tideglass: ${added.error}`)
  await readingProgress(added.data.id, { page: 50 }, [{ day: today, startPage: 30, endPage: 50 }])

  // Defaults ship on: progress cards + log and follows counts are drawn.
  await goto(page, `/friends/${ida.id}`)
  await expect(page.getByTestId('member.readingAccordion')).toBeVisible()
  await expect(page.getByTestId('member.logSection')).toBeVisible()
  await expect(page.getByTestId('member.followsCounts')).toBeVisible()
  await expect(page.getByTestId('member.followsCounts')).toContainText('1 following')
  await expect(page.getByTestId('member.followsCounts')).toContainText('2 followers')

  async function shows(showProgress: boolean, showFollows: boolean, isPrivate = false) {
    await sql(
      `insert into public.social_settings (member_id, follow_token, show_progress, show_follows, private)
       values ($1, private.reading_page_token(), $2, $3, $4)
       on conflict (member_id) do update set show_progress = $2, show_follows = $3, private = $4, updated_at = now()`,
      [ida.id, showProgress, showFollows, isPrivate],
    )
  }

  // show_progress off: covers-only Currently reading, no log, counts still there.
  await shows(false, true)
  await goto(page, `/friends/${ida.id}`)
  await expect(page.getByTestId('member.name')).toHaveText('Ida')
  await expect(page.getByTestId('member.readingBooks')).toBeVisible()
  await expect(page.getByTestId('member.readingAccordion')).toHaveCount(0)
  await expect(page.getByTestId('member.logSection')).toHaveCount(0)
  await expect(page.getByTestId('member.followsCounts')).toBeVisible()

  // show_follows off: no counts row; progress is back.
  await shows(true, false)
  await goto(page, `/friends/${ida.id}`)
  await expect(page.getByTestId('member.readingAccordion')).toBeVisible()
  await expect(page.getByTestId('member.logSection')).toBeVisible()
  await expect(page.getByTestId('member.followsCounts')).toHaveCount(0)

  // Private with an accepted follower: the same sections. Private without a follow: the closed card, none of them.
  await shows(true, true, true)
  await goto(page, `/friends/${ida.id}`)
  await expect(page.getByTestId('member.readingAccordion')).toBeVisible()
  await expect(page.getByTestId('member.followsCounts')).toBeVisible()
  await sql('delete from public.follows where follower_id = $1 and followee_id = $2', [anna.id, ida.id])
  const [idaToken] = await sql<{ follow_token: string }>('select follow_token from public.social_settings where member_id = $1', [ida.id])
  await goto(page, `/f/${need(idaToken).follow_token}`)
  await expect(page).toHaveURL(new RegExp(`/friends/${ida.id}$`))
  await expect(page.getByTestId('member.private')).toBeVisible()
  await expect(page.getByTestId('member.ask')).toBeVisible()
  await expect(page.getByTestId('member.readingAccordion')).toHaveCount(0)
  await expect(page.getByTestId('member.readingBooks')).toHaveCount(0)
  await expect(page.getByTestId('member.logSection')).toHaveCount(0)
  await expect(page.getByTestId('member.followsCounts')).toHaveCount(0)

  // Privacy sheet: nine switches, the new labels and never copy, and each switch writes through set_social_sections.
  await goto(page, '/')
  await openSettings(page)
  await openSheet(page, 'profile.privacy', 'privacy')
  for (const section of ['reading', 'want', 'finished', 'ratings', 'reviews', 'abandoned', 'year', 'progress', 'follows']) {
    await expect(page.getByTestId(`privacy.section.${section}`)).toBeVisible()
  }
  await expect(page.getByTestId('privacy.section.progress')).toContainText(en.privacy.section.progress)
  await expect(page.getByTestId('privacy.section.follows')).toContainText(en.privacy.section.follows)
  await expect(page.getByTestId('privacy')).toContainText(en.privacy.never)
  await expect(page.getByTestId('privacy')).not.toContainText(/your progress or your notes/i)

  const progressSwitch = page.getByTestId('privacy.section.progress')
  const followsSwitch = page.getByTestId('privacy.section.follows')
  await expect(progressSwitch).toHaveAttribute('aria-checked', 'true')
  await expect(followsSwitch).toHaveAttribute('aria-checked', 'true')
  await progressSwitch.click()
  await expect(progressSwitch).toHaveAttribute('aria-checked', 'false')
  await followsSwitch.click()
  await expect(followsSwitch).toHaveAttribute('aria-checked', 'false')
  const [mine] = await sql<{ show_progress: boolean; show_follows: boolean }>(
    'select show_progress, show_follows from public.social_settings where member_id = $1',
    [anna.id],
  )
  expect(mine).toEqual({ show_progress: false, show_follows: false })
  await progressSwitch.click()
  await followsSwitch.click()
  await expect(progressSwitch).toHaveAttribute('aria-checked', 'true')
  await expect(followsSwitch).toHaveAttribute('aria-checked', 'true')
  const [back] = await sql<{ show_progress: boolean; show_follows: boolean }>(
    'select show_progress, show_follows from public.social_settings where member_id = $1',
    [anna.id],
  )
  expect(back).toEqual({ show_progress: true, show_follows: true })

  // The blocked list is a nested sheet over Privacy, kept mounted: Escape closes only the top one.
  await page.getByTestId('privacy.blocked').click()
  await expect(page.getByTestId('blocked')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('blocked')).toBeHidden()
  await expect(page.getByTestId('privacy')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('privacy')).toBeHidden()
})

test('a finished read shows on its finish day with a Finished label, no +0 amount and its end, and follows show_finished', async ({ page }) => {
  test.slow()
  const anna = await signedIn(page)
  await name(anna.id, 'Anna')
  const ida = await signUpMember()
  await name(ida.id, 'Ida')
  await follow(anna.id, ida.id, true, 1)

  const today = isoDay()
  const finished = await createLibrary(ida.client).addToLibrary(book('The Man Who Fell to Earth', 300), {
    status: 'finished',
    startedOn: addDays(today, -9),
    endedOn: today,
  })
  if (finished.error) throw new Error(`Could not add The Man Who Fell to Earth: ${finished.error}`)
  await sql('update public.reading_sessions set progress_page = 135, progress_updated_at = now() where entry_id = $1', [finished.data.id])
  await sql(
    `insert into public.reading_progress_days (session_id, day, start_page, end_page)
     select id, $2, 100, 120 from public.reading_sessions where entry_id = $1`,
    [finished.data.id, addDays(today, -2)],
  )

  await goto(page, `/friends/${ida.id}`)
  const leaf = page.getByTestId('member.logLeaf')
  await expect(page.getByTestId('member.logSection')).toBeVisible()
  await expect(page.getByTestId('member.logHeading')).toHaveAttribute('data-day', today)
  await expect(page.getByTestId('member.logBook')).toHaveCount(1)
  await expect(leaf).toContainText(runTitle('The Man Who Fell to Earth'))
  await expect(leaf.getByTestId('member.logOutcome')).toHaveText(en.status.finished)
  await expect(leaf.getByTestId('member.logAmount')).toHaveCount(0)
  await expect(leaf.getByTestId('member.logEnd')).toHaveText('p. 135')

  // An earlier progress day of the finished read keeps its movement and is labelled Finished too.
  const earlier = addDays(today, -2)
  await page.locator(`[data-testid="member.logDay"][data-day="${earlier}"]`).click()
  await expect(page.getByTestId('member.logHeading')).toHaveAttribute('data-day', earlier)
  await expect(leaf.getByTestId('member.logOutcome')).toHaveText(en.status.finished)
  await expect(leaf.getByTestId('member.logAmount')).toHaveText('+20')
  await expect(leaf.getByTestId('member.logEnd')).toHaveText('p. 120')

  await sql(
    `insert into public.social_settings (member_id, follow_token, show_progress, show_finished, private)
     values ($1, private.reading_page_token(), true, false, false)
     on conflict (member_id) do update set show_progress = true, show_finished = false, private = false, updated_at = now()`,
    [ida.id],
  )
  await goto(page, `/friends/${ida.id}`)
  await expect(page.getByTestId('member.logSection')).toHaveCount(0)
})

test.describe('Friends Days log motion', () => {
  test.use({ reducedMotion: 'no-preference' })

  test('the selected day, rolling date reel and only changed rows animate, keeping a shared row and its links', async ({ page }) => {
    test.slow()
    const anna = await signedIn(page)
    await name(anna.id, 'Anna')
    const ida = await signUpMember()
    await name(ida.id, 'Ida')
    await follow(anna.id, ida.id, true, 1)

    const today = isoDay()
    const yesterday = addDays(today, -1)
    const library = createLibrary(ida.client)
    const ids: Record<string, string> = {}
    for (const [title, pages] of [['Tideglass', 300], ['Salt Hours', 260], ['The Long Finish', 220]] as const) {
      const added = await library.addToLibrary(book(title, pages), { status: 'reading', startedOn: addDays(today, -3) })
      if (added.error) throw new Error(`Could not add ${title}: ${added.error}`)
      ids[title] = added.data.id
    }
    // Today: Tideglass and Salt Hours. Yesterday: Tideglass again (shared) and The Long Finish (new).
    await readingProgress(need(ids['Tideglass']), { page: 126 }, [
      { day: today, startPage: 100, endPage: 126 },
      { day: yesterday, startPage: 80, endPage: 100 },
    ])
    await readingProgress(need(ids['Salt Hours']), { page: 30 }, [
      { day: today, startPage: 10, endPage: 30 },
    ])
    await readingProgress(need(ids['The Long Finish']), { page: 25 }, [
      { day: yesterday, startPage: 5, endPage: 25 },
    ])

    await goto(page, `/friends/${ida.id}`)
    await untilStill(page)
    const heading = page.getByTestId('member.logHeading')
    const keptTitle = runTitle('Tideglass')
    await expect(heading).toHaveAttribute('data-day', today)
    await expect(heading.locator('.date-stop')).toHaveCount(7)
    await expect(heading.locator('.date-stop').filter({ hasText: en.common.today.split('{date}')[0] })).toHaveCount(1)
    await expect(page.getByTestId('member.logBook')).toHaveCount(2)
    const beforeBoxes = await page.getByTestId('member.logLeaf').evaluate((el) => {
      const headingEl = el.querySelector('[data-testid="member.logHeading"]') as HTMLElement
      return {
        leaf: el.getBoundingClientRect().height,
        heading: headingEl.getBoundingClientRect().height,
        width: headingEl.getBoundingClientRect().width,
      }
    })

    // The future date reel: the seven date stops ease their transform over `standard`.
    const dateMotion = await heading.evaluate((el) => {
      const stop = el.querySelector('.date-stop') as Element
      const style = getComputedStyle(stop)
      return {
        property: style.transitionProperty,
        durations: style.transitionDuration.split(',').map((value) => {
          const trimmed = value.trim()
          return Number.parseFloat(trimmed) * (trimmed.endsWith('ms') ? 1 : 1000)
        }),
        easing: style.transitionTimingFunction,
      }
    })
    expect(dateMotion.property).toContain('transform')
    expect(dateMotion.durations.every((d) => d === 250)).toBe(true)
    expect(dateMotion.easing).toContain('cubic-bezier')

    // Watch CSS transitions on the date stops and Web Animations for rows while the day changes.
    await page.evaluate((title) => {
      const w = window as unknown as {
        __seen: {
          dateTransitions: string[]
          animations: { id: string | null; text: string; duration: number; isKept: boolean }[]
        }
        __keptRow?: Element
      }
      w.__seen = { dateTransitions: [], animations: [] }
      const leaf = document.querySelector('[data-testid="member.logLeaf"]') as HTMLElement
      const headingEl = document.querySelector('[data-testid="member.logHeading"]') as HTMLElement
      const reel = headingEl
      const kept = [...leaf.querySelectorAll('[data-testid="member.logBook"]')].find((el) => el.textContent?.includes(title)) as Element
      w.__keptRow = kept
      reel.addEventListener('transitionrun', (event) => {
        if ((event as TransitionEvent).propertyName === 'transform') w.__seen.dateTransitions.push((event.target as HTMLElement).textContent ?? '')
      })
      const original = Element.prototype.animate
      Element.prototype.animate = function (frames, options) {
        const animation = original.call(this, frames, options)
        const config = typeof options === 'object' && options !== null ? options : {}
        w.__seen.animations.push({
          id: config.id ?? null,
          text: this.textContent ?? '',
          duration: typeof config.duration === 'number' ? config.duration : Number.parseFloat(String(config.duration ?? '0')) || 0,
          isKept: this === kept,
        })
        return animation
      }
    }, keptTitle)

    const yesterdayButton = page.locator(`[data-testid="member.logDay"][data-day="${yesterday}"]`)
    await yesterdayButton.click()
    await expect(heading).toHaveAttribute('data-day', yesterday)
    const yesterdayStop = heading.locator('.date-stop').filter({ hasText: 'Yesterday' })
    await expect(yesterdayStop).toHaveCount(1)
    await expect(yesterdayStop).toContainText(en.common.yesterday.split('{date}')[0])
    await expect.poll(() => page.evaluate(() => (window as unknown as { __seen: { dateTransitions: string[] } }).__seen.dateTransitions.length)).toBeGreaterThan(0)
    // The date leaf rolls; only Salt Hours leaves and The Long Finish enters; shared Tideglass never animates.
    await expect.poll(() => page.evaluate(() => {
      const seen = (window as unknown as { __seen: { animations: { id: string | null; text: string }[] } }).__seen.animations
      return {
        leave: seen.filter((a) => a.id === 'log-row-leave').map((a) => a.text).join(' '),
        enter: seen.filter((a) => a.id === 'log-row-enter').map((a) => a.text).join(' '),
      }
    })).toEqual({ leave: expect.stringContaining(runTitle('Salt Hours')), enter: expect.stringContaining(runTitle('The Long Finish')) })
    const seen = await page.evaluate(() => (window as unknown as {
      __seen: { animations: { id: string | null; text: string; duration: number; isKept: boolean }[] }
    }).__seen)
    const leaves = seen.animations.filter((a) => a.id === 'log-row-leave')
    const enters = seen.animations.filter((a) => a.id === 'log-row-enter')
    expect(leaves).toHaveLength(1)
    expect(enters).toHaveLength(1)
    expect(leaves[0]?.duration).toBe(100)
    expect(enters[0]?.duration).toBe(150)
    expect(seen.animations.every((a) => !a.isKept)).toBe(true)
    expect(seen.animations.map((a) => a.text).join(' ')).not.toContain(keptTitle)
    const retained = await page.evaluate((title) => {
      const leaf = document.querySelector('[data-testid="member.logLeaf"]') as HTMLElement
      const row = [...leaf.querySelectorAll('[data-testid="member.logBook"]')].find((el) => el.textContent?.includes(title)) as Element | undefined
      const end = row?.querySelector('[data-testid="member.logEnd"]')?.textContent ?? ''
      return {
        same: row === (window as unknown as { __keptRow?: Element }).__keptRow,
        opacity: row ? getComputedStyle(row).opacity : null,
        end,
      }
    }, keptTitle)
    expect(retained.same).toBe(true)
    expect(retained.opacity).toBe('1')
    expect(retained.end).toContain('100')
    // The heading keeps its box; once the reel settles only one date shows, with no overlap.
    await expect.poll(() => page.getByTestId('member.logHeading').evaluate((el) => [...el.querySelectorAll('.date-stop')].filter((stop) => {
      const box = stop.getBoundingClientRect()
      const clip = el.getBoundingClientRect()
      return box.bottom > clip.top + 1 && box.top < clip.bottom - 1
    }).length)).toBe(1)
    const afterBoxes = await page.getByTestId('member.logLeaf').evaluate((el) => {
      const headingEl = el.querySelector('[data-testid="member.logHeading"]') as HTMLElement
      const rows = [...el.querySelectorAll('[data-testid="member.logBook"]')].map((row) => row.getBoundingClientRect())
      return {
        leaf: el.getBoundingClientRect().height,
        heading: headingEl.getBoundingClientRect().height,
        width: headingEl.getBoundingClientRect().width,
        rows: rows.length,
        separated: rows.length < 2 || (rows[0] && rows[1] ? rows[0].bottom <= rows[1].top + 1 : true),
        visibleStops: [...headingEl.querySelectorAll('.date-stop')].filter((stop) => {
          const box = stop.getBoundingClientRect()
          const clip = headingEl.getBoundingClientRect()
          return box.bottom > clip.top + 1 && box.top < clip.bottom - 1
        }).length,
      }
    })
    expect(Math.abs(afterBoxes.heading - beforeBoxes.heading)).toBeLessThanOrEqual(1)
    expect(Math.abs(afterBoxes.width - beforeBoxes.width)).toBeLessThanOrEqual(1)
    expect(Math.abs(afterBoxes.leaf - beforeBoxes.leaf)).toBeLessThanOrEqual(1)
    expect(afterBoxes.rows).toBe(2)
    expect(afterBoxes.separated).toBe(true)
    expect(afterBoxes.visibleStops).toBe(1)

    // Selected day motion: the wash and ring ease in over quick, while the outgoing day clears faster.
    const selectedMotion = await yesterdayButton.evaluate((el) => {
      const style = getComputedStyle(el)
      return {
        property: style.transitionProperty,
        max: Math.max(...style.transitionDuration.split(',').map((value) => {
          const trimmed = value.trim()
          return Number.parseFloat(trimmed) * (trimmed.endsWith('ms') ? 1 : 1000)
        })),
      }
    })
    expect(selectedMotion.property).toContain('background-color')
    expect(selectedMotion.property).toContain('box-shadow')
    expect(selectedMotion.max).toBe(150)
    const outgoingMax = await page.locator(`[data-testid="member.logDay"][data-day="${today}"]`).evaluate((el) => {
      const style = getComputedStyle(el)
      return Math.max(...style.transitionDuration.split(',').map((value) => {
        const trimmed = value.trim()
        return Number.parseFloat(trimmed) * (trimmed.endsWith('ms') ? 1 : 1000)
      }))
    })
    expect(outgoingMax).toBe(100)

    // The press feedback scales the selected day to 0.97 while held.
    const box = need(await yesterdayButton.boundingBox())
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    try {
      await expect.poll(() => yesterdayButton.evaluate((el) => getComputedStyle(el).transform), { timeout: 5_000 })
        .toMatch(/matrix\(0\.97/)
    } finally {
      await page.mouse.up()
    }

    // The entering row's Book link still opens its Book.
    await page.getByTestId('member.logBook').filter({ hasText: runTitle('The Long Finish') }).click()
    await expect(page.getByTestId('book.title')).toContainText(runTitle('The Long Finish'))
  })
})
