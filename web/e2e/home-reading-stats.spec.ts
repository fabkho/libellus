import type { Page } from '@playwright/test'
import { createHomeReadingStats } from '../app/data/homeReadingStats'
import { createLibrary } from '../app/data/library'
import { addDays } from '../app/utils/dates'
import { bookDays, dayBook, utcToday } from '../tests/support/progressDays'
import { expect, test } from './fixtures'
import { openSettings, reopen, signedIn } from './support'

const must = <T>(value: T | null | undefined): T => { if (value == null) throw new Error('expected a value'); return value }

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

test('stats arriving after the greeting hold their line and move nothing below it', async ({ page: initial }) => {
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const statsRequest = '**/rest/v1/rpc/home_reading_stats*'
  await initial.context().route(statsRequest, async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    await held
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type, accept-profile',
      },
      // What home_reading_stats returns for a member who logged 12 pages today and nothing else.
      body: JSON.stringify({
        pages_today: 12,
        streak_days: 0,
        finished_today: 0,
        goal_pages: null,
        pages_this_week: 12,
        goal_weekly_pages: null,
        books_this_year: 0,
        goal_yearly_books: null,
      }),
    }).catch(() => { /* no-op */ })
  })
  const member = await signedIn(initial)
  const library = createLibrary(member.client)
  const today = utcToday()
  const entry = await library.addToLibrary(dayBook('Reserved for the stats', 300), { status: 'reading', startedOn: today })
  expect(entry.error).toBeNull()

  try {
    const page = await reopen(initial)
    const reading = page.getByTestId('home.reading')
    await expect(page.getByTestId('home.readingCard')).toHaveCount(1)
    await expect(page.getByTestId('home.stats')).toHaveCount(0)
    const before = must((await reading.boundingBox()))
    expect(before).not.toBeNull()
    release()
    await expect(page.getByTestId('home.stats')).toHaveText('12 pages logged today')
    const after = must((await reading.boundingBox()))
    expect(after.y).toBe(before.y)
  } finally {
    release()
    await initial.context().unroute(statsRequest)
  }
})

test('the delayed tally goal caption keeps its line and moves nothing below the tally', async ({ page: initial }) => {
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const statsRequest = '**/rest/v1/rpc/home_reading_stats*'
  await initial.context().route(statsRequest, async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    await held
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type, accept-profile',
      },
      // One book read this year and a yearly goal of two.
      body: JSON.stringify({
        pages_today: 0,
        streak_days: 0,
        finished_today: 0,
        goal_pages: null,
        pages_this_week: 0,
        goal_weekly_pages: null,
        books_this_year: 1,
        goal_yearly_books: 2,
      }),
    }).catch(() => { /* no-op */ })
  })
  const member = await signedIn(initial)
  const library = createLibrary(member.client)
  const today = utcToday()
  const finished = await library.addToLibrary(dayBook('Goal tally book', 200), { status: 'finished', startedOn: today, endedOn: today })
  expect(finished.error).toBeNull()
  const want = await library.addToLibrary(dayBook('Under the tally', 180), { status: 'want_to_read' })
  expect(want.error).toBeNull()

  try {
    const page = await reopen(initial)
    await expect(page.getByTestId('home.tallyCount')).toHaveText('1')
    await expect(page.getByTestId('home.tallyGoal')).toHaveCount(0)
    const upNext = page.getByTestId('home.upNext')
    await expect(upNext).toBeVisible()
    const before = must((await upNext.boundingBox()))
    expect(before).not.toBeNull()
    release()
    const tallyGoal = page.getByTestId('home.tallyGoal')
    await expect(tallyGoal).toHaveText('Goal 2 books · 1 to go')
    await expect(tallyGoal).toHaveAttribute('data-goal-state', 'progress')
    const after = must((await upNext.boundingBox()))
    expect(after.y).toBe(before.y)
  } finally {
    release()
    await initial.context().unroute(statsRequest)
  }
})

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
  await expect(page.getByTestId('readingGoal.value')).toHaveText('On')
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
  expect(await repo.saveGoal(member.id, { dailyPages: 30, weeklyPages: null, yearlyBooks: null })).toBe(true)
  await openSettings(page)
  await expect(page.getByTestId('readingGoal.value')).toHaveText('On')
  await page.getByTestId('settings.back').click()
  await expect(page).toHaveURL(/\/profile\/?$/)

  // Another device changed the goal. The first refresh fails, the retry succeeds.
  expect(await repo.saveGoal(member.id, { dailyPages: 60, weeklyPages: null, yearlyBooks: null })).toBe(true)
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
  expect((await library.finish(must(entry.data).id, { endedOn: today })).error).toBeNull()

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
  const session = await library.sessions(must(reading.data).id)
  expect(session.error).toBeNull()
  await bookDays(must(session.data?.[0]).id, [[1, null, 10], [0, 10, 42]], 42)
  const finished = await library.addToLibrary(dayBook('A second reading lamp', 180), { status: 'reading', startedOn: today })
  expect(finished.error).toBeNull()
  expect((await library.finish(must(finished.data).id, { endedOn: today })).error).toBeNull()

  const page = await reopen(initial)
  await page.setViewportSize({ width: 320, height: 844 })
  const stats = page.getByTestId('home.stats')
  await expect(stats.getByRole('listitem')).toHaveText(['32 pages logged today', '2-day streak'])
  expect(await stats.evaluate((list) => list.scrollWidth <= list.clientWidth)).toBe(true)
})

test('sets daily, weekly and yearly goals together in one sheet and shows the goal as on', async ({ page: initial }) => {
  await signedIn(initial)
  const page = await reopen(initial)
  await expect(page.getByTestId('home.stats')).toHaveCount(0)
  await expect(page.getByTestId('home.tallyGoal')).toHaveCount(0)

  await openSettings(page)
  await openGoal(page)
  await expect(page.getByTestId('readingGoal.weeklyInput')).toBeVisible()
  await expect(page.getByTestId('readingGoal.yearlyInput')).toBeVisible()
  const daily = page.getByTestId('readingGoal.input')
  const weekly = page.getByTestId('readingGoal.weeklyInput')
  const yearly = page.getByTestId('readingGoal.yearlyInput')
  const save = page.getByTestId('readingGoal.action')
  await expect(save).toBeDisabled()

  await weekly.fill('0')
  await expect(page.getByTestId('readingGoal.weeklyError')).toBeVisible()
  await expect(save).toBeDisabled()
  await weekly.fill('120')
  await yearly.fill('10000')
  await expect(page.getByTestId('readingGoal.yearlyError')).toBeVisible()
  await expect(save).toBeDisabled()
  await yearly.fill('2')
  await daily.fill('30')
  await expect(save).toBeEnabled()
  await save.click()
  await expect(page.getByTestId('readingGoal')).toBeHidden()
  await expect(page.getByTestId('readingGoal.value')).toHaveText('On')

  // Editing one goal keeps the others loaded; clearing every field turns all goals off.
  await openGoal(page)
  await expect(daily).toHaveValue('30')
  await expect(weekly).toHaveValue('120')
  await expect(yearly).toHaveValue('2')
  await page.getByTestId('readingGoal.clear').click()
  await expect(page.getByTestId('readingGoal')).toBeHidden()
  await expect(page.getByTestId('profile.readingGoal')).toContainText('Off')
  await page.getByTestId('shell.tab.home').click()
  await expect(page.getByTestId('home.stats')).toHaveCount(0)
  await expect(page.getByTestId('home.tallyGoal')).toHaveCount(0)
})

test('weekly surfaces on Friday only after the daily goal is met, and yearly sits on the tally without a zero-state', async ({ page: initial }) => {
  const member = await signedIn(initial)
  const library = createLibrary(member.client)
  const realToday = utcToday()
  const weekday = new Date(`${realToday}T00:00:00Z`).getUTCDay()
  const friday = addDays(realToday, -((weekday - 5 + 7) % 7))
  const monday = addDays(friday, -4)

  const entry = await library.addToLibrary(dayBook('Weekend goal book', 300), { status: 'reading', startedOn: addDays(monday, -1) })
  expect(entry.error).toBeNull()
  expect((await library.setProgressDay(must(entry.data).id, monday, { page: 30 })).error).toBeNull()
  expect((await library.setProgressDay(must(entry.data).id, friday, { page: 55 })).error).toBeNull()
  const finished = await library.addToLibrary(dayBook('One book this year', 180), { status: 'reading', startedOn: monday })
  expect(finished.error).toBeNull()
  expect((await library.finish(must(finished.data).id, { endedOn: friday })).error).toBeNull()

  const repo = createHomeReadingStats(member.client, { online: () => true })
  expect(await repo.saveGoal(member.id, { dailyPages: 30, weeklyPages: 120, yearlyBooks: 2 })).toBe(true)

  // Keep the fake clock behind the real one so it doesn't expire the sign-in token.
  await initial.clock.install({ time: new Date(`${friday}T12:00:00Z`) })
  const page = await reopen(initial)
  const stats = page.getByTestId('home.stats')
  const tallyGoal = page.getByTestId('home.tallyGoal')

  // The unmet daily goal keeps priority; the weekly goal stays out of the way.
  await expect(stats.getByRole('listitem')).toHaveText(['5 pages left today', 'Finished a book today'])
  await expect(stats.locator('[data-stat="weekly"]')).toHaveCount(0)
  await expect(page.getByTestId('home.tallyCount')).toHaveText('1')
  await expect(tallyGoal).toHaveText('Goal 2 books · 1 to go')
  await expect(tallyGoal).toHaveAttribute('data-goal-state', 'progress')

  // Daily met, weekly still open, yearly goal reached from one book.
  await openSettings(page)
  await openGoal(page)
  await page.getByTestId('readingGoal.input').fill('20')
  await page.getByTestId('readingGoal.yearlyInput').fill('1')
  await page.getByTestId('readingGoal.action').click()
  await expect(page.getByTestId('readingGoal')).toBeHidden()
  await expect(page.getByTestId('readingGoal.value')).toHaveText('On')
  await page.getByTestId('shell.tab.home').click()
  await expect(stats.getByRole('listitem')).toHaveText(['65 pages left this week', 'Finished a book today'])
  await expect(stats.locator('[data-stat="weekly"]')).toHaveCount(1)
  await expect(tallyGoal).toHaveText('Goal met')
  await expect(tallyGoal).toHaveAttribute('data-goal-state', 'met')

  // Once the weekly goal is met too, no reminder replaces the logged pages.
  await openSettings(page)
  await openGoal(page)
  await page.getByTestId('readingGoal.weeklyInput').fill('50')
  await page.getByTestId('readingGoal.action').click()
  await expect(page.getByTestId('readingGoal')).toBeHidden()
  await page.getByTestId('shell.tab.home').click()
  await expect(stats.getByRole('listitem')).toHaveText(['25 pages logged today', 'Finished a book today'])
  await expect(stats.locator('[data-stat="weekly"]')).toHaveCount(0)
})
