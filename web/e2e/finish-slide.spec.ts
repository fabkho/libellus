import { expect, type Page } from '@playwright/test'
import de from '../i18n/locales/de.json' with { type: 'json' }
import en from '../i18n/locales/en.json' with { type: 'json' }
import type { BookSnapshot } from '../app/data/books'
import { createLibrary } from '../app/data/library'
import { addDays, isoDay } from '../app/utils/dates'
import { runTitle, sql, TEST_PUBLISHER, uniqueAppleId } from '../tests/support/stack'
import { test } from './fixtures'
import { expectAccessible, expectNoSideScroll, goto, recordedApple, settledBox, signedIn, slideToFinish, untilStill } from './support'

/**
 * FinishSheet's slide-to-confirm control (`UiSlideCommit`): a real pointer drag commits and closes
 * with no spark canvas; keyboard End commits; a refused call or failed day check shows the alert and
 * stays open to retry; Reduce Motion and normal motion states; 320/390 layout and axe both themes;
 * and a finish queued offline syncs once back online.
 */

const today = isoDay()

function snapshot(title: string): BookSnapshot {
  return {
    title: runTitle(title),
    authors: ['Susanna Clarke'],
    isbn13: null,
    isbn10: null,
    pageCount: 272,
    year: 2020,
    language: 'en',
    publisher: TEST_PUBLISHER,
    description: null,
    coverUrl: `https://is1-ssl.mzstatic.com/image/thumb/Finish${title.replace(/\W/g, '')}/600x900bb.jpg`,
    coverThumbhash: null,
    coverColors: null,
    source: 'apple',
    appleId: uniqueAppleId(),
    openLibraryEditionKey: null,
    openLibraryWorkKey: null,
  }
}

async function openFinish(page: Page, { title = 'Slide Finish', startedOn = today }: { title?: string; startedOn?: string } = {}) {
  const member = await signedIn(page)
  const added = await createLibrary(member.client).addToLibrary(snapshot(title), { status: 'reading', startedOn })
  if (added.error) throw new Error(`add failed: ${added.error}`)
  await goto(page, `/book/${added.data.book.id}`)
  await expect(page.getByTestId('book.title')).toHaveText(runTitle(title))
  await page.getByTestId('book.updateProgress').click()
  await expect(page.getByTestId('progress')).toBeVisible()
  await page.getByTestId('progress.finish').click()
  await expect(page.getByTestId('finish')).toBeVisible()
  await untilStill(page)
  return { member, entry: added.data }
}

/** A real pointer drag (a mouse stands in for a finger here) from the handle to the end of the track. */
async function dragSlideToEnd(page: Page) {
  const box = await settledBox(page.getByTestId('finish.submit.track'))
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + 26, y)
  await page.mouse.down()
  await page.mouse.move(box.x + 27, y)
  await page.mouse.move(box.x + box.width - 2, y, { steps: 12 })
  await page.waitForTimeout(80)
  await page.mouse.up()
}

const outcomeOf = async (email: string) =>
  (await sql<{ outcome: string | null }>(
    `select s.outcome::text
       from public.reading_sessions s
       join public.library_entries e on e.id = s.entry_id
       join auth.users u on u.id = e.member_id
      where u.email = $1
      order by s.created_at desc limit 1`,
    [email],
  ))[0]?.outcome ?? null

test.beforeEach(async ({ page }) => {
  await recordedApple(page)
})

test('a real drag to the end commits once, shows the pending lock, and closes with no spark canvas', async ({ page }) => {
  const { member } = await openFinish(page, { title: 'Slide Drag' })
  let calls = 0
  await page.route('**/rest/v1/rpc/finish_reading', async (route) => {
    calls += 1
    await new Promise((resolve) => setTimeout(resolve, 500))
    await route.continue()
  })

  const sheet = page.getByTestId('finish')
  const root = page.getByTestId('finish.submit')
  const handle = page.getByTestId('finish.submit.handle')
  await expect(root).toHaveAttribute('data-no-swipe', '')
  await expect(handle).toHaveAttribute('role', 'slider')
  await expect(handle).toHaveAttribute('aria-label', en.finish.slide)
  await expect(handle).toHaveAttribute('aria-valuemin', '0')
  await expect(handle).toHaveAttribute('aria-valuemax', '100')
  await expect(handle).toHaveAttribute('aria-valuenow', '0')
  await expect(handle).toHaveAttribute('aria-valuetext', `${en.finish.slide}, 0%`)
  await expect(handle).toHaveAttribute('tabindex', '0')
  await expect(root).toContainText(en.finish.slide)
  const order = await sheet.evaluate((el) =>
    [...el.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')].map(
      (one) => one.dataset.testid,
    ),
  )
  expect(order).toContain('finish.submit.handle')
  expect(order.indexOf('finish.submit.handle')).toBeGreaterThan(order.indexOf('finish.review'))


  await expect(page.locator('canvas')).toHaveCount(0)
  await dragSlideToEnd(page)
  await expect(root).toHaveAttribute('data-phase', 'pending')
  await expect(handle).toHaveAttribute('aria-busy', 'true')
  await expect(page.getByTestId('finish.review')).toBeDisabled()
  await expect(page.getByTestId('finish.rating')).toHaveAttribute('aria-disabled', 'true')
  await expect(page.locator('canvas')).toHaveCount(0)

  await expect(sheet).toBeHidden()
  await expect(page.getByTestId('book.status')).toHaveText(en.status.finished)
  await expect(page.locator('canvas')).toHaveCount(0)
  expect(calls).toBe(1)
  expect(await outcomeOf(member.email)).toBe('finished')
})

test('a downward swipe starting on the slider does not dismiss the finish sheet', async ({ page }) => {
  await openFinish(page, { title: 'Slide Down' })
  const sheet = page.getByTestId('finish')
  const handle = page.getByTestId('finish.submit.handle')
  const trackBox = await settledBox(page.getByTestId('finish.submit.track'))
  await page.mouse.move(trackBox.x + 26, trackBox.y + trackBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(trackBox.x + 26, trackBox.y + trackBox.height / 2 + 150, { steps: 8 })
  await page.mouse.up()
  await expect(sheet).toBeVisible()
  await expect(sheet).not.toHaveAttribute('data-dragging')
  await expect(handle).toHaveAttribute('aria-valuenow', '0')
})

test('a refused finish shows the error alert and slider error state, stays open, and a keyboard retry finishes', async ({ page }) => {
  const { member } = await openFinish(page, { title: 'Slide Refused' })
  let calls = 0
  await page.route('**/rest/v1/rpc/finish_reading', async (route) => {
    calls += 1
    if (calls === 1) {
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'not_reading', code: 'P0001', details: null, hint: null }),
      })
      return
    }
    await route.continue()
  })

  const sheet = page.getByTestId('finish')
  const root = page.getByTestId('finish.submit')
  await expect(root).toHaveAttribute('data-reduce', '')
  await dragSlideToEnd(page)
  await expect(root).toHaveAttribute('data-phase', 'error')
  await expect(root).toContainText(en.finish.failed)
  await expect(page.getByTestId('finish.error')).toHaveText(en.library.error.not_reading)
  await expect(sheet).toBeVisible()
  await expect(page.getByTestId('finish.review')).toBeEnabled()
  await expect(page.getByTestId('finish.rating')).not.toHaveAttribute('aria-disabled')
  expect(calls).toBe(1)
  expect(await outcomeOf(member.email)).toBeNull()

  await slideToFinish(page)
  await expect(sheet).toBeHidden()
  await expect(page.getByTestId('book.status')).toHaveText(en.status.finished)
  expect(calls).toBe(2)
  expect(await outcomeOf(member.email)).toBe('finished')
})

test('the device day check refuses through the slider, shows the date error, and stays open for a retry', async ({ page }) => {
  await openFinish(page, { title: 'Slide Date', startedOn: addDays(today, -2) })
  const sheet = page.getByTestId('finish')
  const root = page.getByTestId('finish.submit')
  const date = page.getByTestId('finish.date')

  await date.fill(addDays(today, -3))
  await slideToFinish(page)
  await expect(root).toHaveAttribute('data-phase', 'error')
  await expect(page.getByTestId('finish.error')).toHaveText(en.library.error.ended_before_started)
  await expect(page.getByTestId('finish.dateInvalid')).toBeVisible()
  await expect(sheet).toBeVisible()

  await date.fill(today)
  await slideToFinish(page)
  await expect(sheet).toBeHidden()
  await expect(page.getByTestId('book.status')).toHaveText(en.status.finished)
})

test.describe('with motion', () => {
  test.use({ reducedMotion: 'no-preference' })

  test('the pending spinner resolves into the done pill before the sheet closes', async ({ page }) => {
    await openFinish(page, { title: 'Slide Done' })
    let calls = 0
    await page.route('**/rest/v1/rpc/finish_reading', async (route) => {
      calls += 1
      await new Promise((resolve) => setTimeout(resolve, 450))
      await route.continue()
    })
    const sheet = page.getByTestId('finish')
    const root = page.getByTestId('finish.submit')
    await expect(root).not.toHaveAttribute('data-reduce')

    await dragSlideToEnd(page)
    await expect(root).toHaveAttribute('data-phase', 'pending')
    await page.waitForFunction(() => document.querySelector('[data-testid="finish.submit"]')?.getAttribute('data-phase') === 'done', null, {
      polling: 16,
      timeout: 3000,
    })
    await expect(sheet).toBeHidden()
    await expect(page.getByTestId('book.status')).toHaveText(en.status.finished)
    expect(calls).toBe(1)
  })
})

test('the finish sheet and its slide fit 320 and 390 in light and dark without sideways overflow', async ({ page }) => {
  await openFinish(page, { title: 'Slide Narrow' })
  const sheet = page.getByTestId('finish')
  const root = page.getByTestId('finish.submit')
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 720 })
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await untilStill(page)
      await expectNoSideScroll(page, `Finish slide at ${width} ${colorScheme}`)
      await expect(sheet).toBeVisible()
      const sheetBox = await sheet.boundingBox()
      expect(sheetBox?.x ?? -1, `${width} ${colorScheme}: sheet starts inside the viewport`).toBeGreaterThanOrEqual(0)
      expect((sheetBox?.x ?? 0) + (sheetBox?.width ?? 0), `${width} ${colorScheme}: sheet ends inside the viewport`).toBeLessThanOrEqual(width)
      const box = await root.boundingBox()
      expect(box?.x ?? -1, `${width} ${colorScheme}: slider starts inside the viewport`).toBeGreaterThanOrEqual(0)
      expect((box?.x ?? 0) + (box?.width ?? 0), `${width} ${colorScheme}: slider is inside the viewport`).toBeLessThanOrEqual(width)
      expect(Math.round(box?.height ?? 0), `${width} ${colorScheme}: slider height is 52`).toBe(52)
      const track = await page.getByTestId('finish.submit.track').boundingBox()
      expect(track?.width ?? 0, `${width} ${colorScheme}: track has the slider width`).toBeGreaterThan(0)
      expect((track?.x ?? 0) + (track?.width ?? 0), `${width} ${colorScheme}: track ends inside the viewport`).toBeLessThanOrEqual(width)
    }
  }
})

test('the Finish slide passes axe in dark and light', async ({ page }) => {
  await openFinish(page, { title: 'Slide Axe' })
  await expectAccessible(page, 'Finish slide')
})

test('a finish made offline waits in the outbox, shows Finished at once, and syncs when back online', async ({ page }) => {
  const member = await signedIn(page)
  const added = await createLibrary(member.client).addToLibrary(snapshot('Slide Offline'), { status: 'reading', startedOn: today })
  if (added.error) throw new Error(`add failed: ${added.error}`)
  const title = runTitle('Slide Offline')
  await goto(page, '/')
  await expect(page.getByTestId('home.entryTitle')).toHaveText(title)
  // Warm the lazy progress and finish sheets online, then go offline with the Home card in front.
  await page.getByTestId('home.update').click()
  await expect(page.getByTestId('progress')).toBeVisible()
  await page.getByTestId('progress.finish').click()
  await expect(page.getByTestId('finish')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('finish')).toBeHidden()
  await untilStill(page)
  await page.context().setOffline(true)
  await page.getByTestId('home.update').click()
  await expect(page.getByTestId('progress')).toBeVisible()
  await page.getByTestId('progress.finish').click()
  await expect(page.getByTestId('finish')).toBeVisible()
  await untilStill(page)

  await slideToFinish(page)
  await expect(page.getByTestId('finish')).toBeHidden()
  await expect(page.getByTestId('home.readingCard')).toHaveCount(0)
  await expect(page.getByTestId('shell.syncLabel')).toHaveText(en.sync.chip.replace('{count}', '1'))
  await page.getByTestId('shell.sync').click()
  await expect(page.getByTestId('sync.item')).toContainText(en.sync.action.finish_reading)
  await expect(page.getByTestId('sync.itemAbout')).toHaveText(title)
  await page.getByTestId('sync.cancel').click()
  await expect(page.getByTestId('sync')).toBeHidden()
  expect(await outcomeOf(member.email)).toBeNull()

  await page.context().setOffline(false)
  await expect(page.getByTestId('shell.sync')).toBeHidden()
  await expect.poll(() => outcomeOf(member.email)).toBe('finished')
})

test.describe('in German', () => {
  test.use({ locale: 'de-DE' })

  test('the German slide, done and error labels fit 320 without sideways overflow', async ({ page }) => {
    await openFinish(page, { title: 'Slide Deutsch' })
    await page.setViewportSize({ width: 320, height: 720 })
    const sheet = page.getByTestId('finish')
    const root = page.getByTestId('finish.submit')
    await expect(root).toContainText(de.finish.slide)
    await expect(root).toContainText(de.finish.failed)
    await untilStill(page)
    await expectNoSideScroll(page, 'Finish slide 320 German')
    const sheetBox = await sheet.boundingBox()
    expect(sheetBox?.x ?? -1).toBeGreaterThanOrEqual(0)
    expect((sheetBox?.x ?? 0) + (sheetBox?.width ?? 0)).toBeLessThanOrEqual(320)
    const track = await page.getByTestId('finish.submit.track').boundingBox()
    expect(track?.width ?? 0).toBeGreaterThan(0)
    expect((track?.x ?? 0) + (track?.width ?? 0)).toBeLessThanOrEqual(320)
  })
})
