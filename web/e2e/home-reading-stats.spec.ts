import type { Page } from '@playwright/test'
import { createHomeReadingStats } from '../app/data/homeReadingStats'
import { createLibrary } from '../app/data/library'
import { addDays } from '../app/utils/dates'
import { bookDays, dayBook, utcToday } from '../tests/support/progressDays'
import { expect, test } from './fixtures'
import { openSettings, reopen, signedIn } from './support'

// The dates sent by the browser and the fixtures agree even when the runner is not in UTC.
test.use({ timezoneId: 'UTC', locale: 'en-US' })

const openGoal = async (page: Page) => {
  await page.getByTestId('profile.readingGoal').click()
  await expect(page.getByTestId('readingGoal.input')).toBeVisible()
}

async function logPages(page: Page, value: number) {
  await page.getByTestId('home.update').click()
  await page.getByTestId('progress.wheel').click()
  await page.getByTestId('progress.wheelInput').fill(String(value))
  await page.getByTestId('progress.wheelInput').press('Enter')
  await page.getByTestId('progress.action').click()
  await expect(page.getByTestId('progress')).toBeHidden()
}

test('an optional goal follows pages logged on Home and can be turned off', async ({ page: initial }) => {
  const member = await signedIn(initial)
  const library = createLibrary(member.client)
  const today = utcToday()
  const entry = await library.addToLibrary(dayBook('Under the reading lamp', 300), { status: 'reading', startedOn: today })
  expect(entry.error).toBeNull()
  const page = await reopen(initial)
  await expect(page.getByTestId('home.readingCard')).toHaveCount(1)
  const stats = page.getByTestId('home.stats')
  await expect(stats).toHaveCount(0)

  await openSettings(page)
  await openGoal(page)
  const input = page.getByTestId('readingGoal.input')
  const save = page.getByTestId('readingGoal.action')
  await input.fill('1.5')
  await expect(save).toBeDisabled()
  await input.fill('30')
  await save.click()
  await expect(page.getByTestId('readingGoal')).toBeHidden()
  await expect(page.getByTestId('readingGoal.value')).toHaveText('30 pages a day')
  await page.getByTestId('shell.tab.home').click()
  await expect(stats).toHaveText('30 pages left today')

  await logPages(page, 15)
  await expect(stats).toHaveText('15 pages left today')
  await logPages(page, 30)
  await expect(stats).toHaveText('30 pages logged today')
  await page.getByTestId('home.undo').click()
  await expect(stats).toHaveText('15 pages left today')

  await openSettings(page)
  await openGoal(page)
  await expect(input).toHaveValue('30')
  await page.getByTestId('readingGoal.clear').click()
  await expect(page.getByTestId('readingGoal')).toBeHidden()
  await page.getByTestId('shell.tab.home').click()
  await expect(stats).toHaveText('15 pages logged today')
})

test('the goal sheet retries a failed read without treating it as off', async ({ page }) => {
  await signedIn(page)
  const goalsUrl = '**/rest/v1/reading_goals?*'
  await page.route(goalsUrl, (route) => route.fulfill({ json: {}, status: 400 }))
  await openSettings(page)
  await page.getByTestId('profile.readingGoal').click()
  const retry = page.getByTestId('readingGoal.retry')
  await expect(retry).toBeVisible()
  await expect(page.getByTestId('readingGoal.action')).toBeDisabled()
  await expect(page.getByTestId('readingGoal.input')).toHaveCount(0)

  await page.unroute(goalsUrl)
  await retry.click()
  await expect(page.getByTestId('readingGoal.input')).toBeVisible()
})

test('a cached goal cannot be saved after a failed refresh or become a draft on retry', async ({ page }) => {
  const member = await signedIn(page)
  const repo = createHomeReadingStats(member.client, { online: () => true })
  expect(await repo.saveGoal(member.id, 30)).toBe(true)
  await openSettings(page)
  await expect(page.getByTestId('readingGoal.value')).toHaveText('30 pages a day')
  await page.getByTestId('settings.back').click()
  await expect(page).toHaveURL(/\/profile\/?$/)

  // Another device changed the goal. The first refresh fails, the retry succeeds.
  expect(await repo.saveGoal(member.id, 60)).toBe(true)
  const goalsUrl = '**/rest/v1/reading_goals?*'
  await page.route(goalsUrl, (route) => route.fulfill({ json: {}, status: 400 }))
  await openSettings(page)
  await page.getByTestId('profile.readingGoal').click()
  const retry = page.getByTestId('readingGoal.retry')
  const save = page.getByTestId('readingGoal.action')
  await expect(retry).toBeVisible()
  await expect(save).toBeDisabled()
  await expect(page.getByTestId('readingGoal.input')).toHaveCount(0)

  await page.unroute(goalsUrl)
  await retry.click()
  await expect(page.getByTestId('readingGoal.input')).toHaveValue('60')
  await expect(save).toBeDisabled()
})

test('a dated finish fills a free slot and falls away at local midnight without a reload', async ({ page: initial }) => {
  // Keep the fake clock behind the real one so it doesn't expire the sign-in token.
  const today = addDays(utcToday(), -1)
  const member = await signedIn(initial)
  const library = createLibrary(member.client)
  const entry = await library.addToLibrary(dayBook('Ends before midnight', 240), { status: 'reading', startedOn: today })
  expect(entry.error).toBeNull()
  expect((await library.finish(entry.data!.id, { endedOn: today })).error).toBeNull()

  await initial.clock.install({ time: new Date(`${today}T23:59:15Z`) })
  const page = await reopen(initial)
  const stats = page.getByTestId('home.stats')
  await expect(stats).toHaveText('Finished a book today')
  await expect(page.getByTestId('home.title').locator('xpath=following-sibling::*[1]')).toHaveAttribute('data-testid', 'home.stats')
  await page.clock.fastForward(50_000)
  await expect(stats).toHaveCount(0)
})

test('pages and streak take the two slots ahead of a finish, even on a narrow phone', async ({ page: initial, context }) => {
  await initial.setViewportSize({ width: 320, height: 844 })
  await context.addInitScript(() => localStorage.setItem('libellus-theme', 'dark'))
  const member = await signedIn(initial)
  const library = createLibrary(member.client)
  const today = utcToday()
  const yesterday = addDays(today, -1)
  const reading = await library.addToLibrary(dayBook('Under the reading lamp', 300), { status: 'reading', startedOn: yesterday })
  expect(reading.error).toBeNull()
  const session = await library.sessions(reading.data!.id)
  expect(session.error).toBeNull()
  await bookDays(session.data![0]!.id, [[1, null, 10], [0, 10, 42]], 42)
  const finished = await library.addToLibrary(dayBook('A second reading lamp', 180), { status: 'reading', startedOn: today })
  expect(finished.error).toBeNull()
  expect((await library.finish(finished.data!.id, { endedOn: today })).error).toBeNull()

  const page = await reopen(initial)
  await page.setViewportSize({ width: 320, height: 844 })
  const stats = page.getByTestId('home.stats')
  await expect(stats.getByRole('listitem')).toHaveText(['32 pages logged today', '2-day streak'])
  expect(await stats.evaluate((list) => list.scrollWidth <= list.clientWidth)).toBe(true)
})
