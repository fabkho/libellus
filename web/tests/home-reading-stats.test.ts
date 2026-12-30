import { expect, it } from 'vitest'
import { createHomeReadingStats, dailyGoalOf, NO_GOALS, weeklyGoalOf, yearlyBooksGoalOf } from '@/data/homeReadingStats'
import { createLibrary } from '@/data/library'
import { addDays, mondayOf } from '@/utils/dates'
import { signUpMember } from './support/member'
import { dayBook, utcToday } from './support/progressDays'

it('takes only whole daily, weekly and yearly goals within their bounds', () => {
  expect(dailyGoalOf(' 30 ')).toBe(30)
  expect(dailyGoalOf('1')).toBe(1)
  expect(dailyGoalOf('9999')).toBe(9999)
  for (const invalid of ['', '0', '-1', '1.5', '3e1', '10000']) expect(dailyGoalOf(invalid)).toBeNull()
  expect(weeklyGoalOf('120')).toBe(120)
  expect(weeklyGoalOf('99999')).toBe(99999)
  for (const invalid of ['', '0', '1.5', '100000']) expect(weeklyGoalOf(invalid)).toBeNull()
  expect(yearlyBooksGoalOf('24')).toBe(24)
  expect(yearlyBooksGoalOf('9999')).toBe(9999)
  for (const invalid of ['', '0', '2.5', '10000']) expect(yearlyBooksGoalOf(invalid)).toBeNull()
})

it('reads the private goal and today’s exact pages together; does not queue goal writes offline', async () => {
  const { id, client } = await signUpMember()
  let online = true
  const stats = createHomeReadingStats(client, { online: () => online })
  const library = createLibrary(client)
  const today = utcToday()
  const signal = new AbortController().signal
  const empty = { pagesToday: 0, streakDays: 0, finishedToday: 0, goalPages: null, pagesThisWeek: 0, goalWeeklyPages: null, booksThisYear: 0, goalYearlyBooks: null }
  expect(await stats.today(today)).toEqual(empty)
  expect(await stats.goal(id, signal)).toBeNull()
  expect(await stats.saveGoal(id, { dailyPages: 30, weeklyPages: null, yearlyBooks: null })).toBe(true)
  expect(await stats.goal(id, signal)).toEqual({ dailyPages: 30, weeklyPages: null, yearlyBooks: null })

  const entry = await library.addToLibrary(dayBook('Daily progress', 300), { status: 'reading', startedOn: today })
  expect(entry.error).toBeNull()
  expect((await library.updateProgress(must(entry.data).id, { page: 15 }, undefined, today)).error).toBeNull()
  expect(await stats.today(today)).toEqual({ ...empty, pagesToday: 15, pagesThisWeek: 15, streakDays: 1, goalPages: 30 })
  const switched = await library.addToLibrary(dayBook('Mixed units', 300), { status: 'reading', startedOn: today })
  expect(switched.error).toBeNull()
  const idOfSwitch = must(switched.data).id
  expect((await library.updateProgress(idOfSwitch, { percent: 10 }, undefined, today)).error).toBeNull()
  expect((await library.updateProgress(idOfSwitch, { page: 30 }, undefined, today)).error).toBeNull()
  expect(await stats.today(today)).toEqual({ ...empty, pagesToday: 15, pagesThisWeek: 15, streakDays: 1, goalPages: 30 })
  expect((await library.updateProgress(idOfSwitch, { page: 40 }, undefined, today)).error).toBeNull()
  expect(await stats.today(today)).toEqual({ ...empty, pagesToday: 25, pagesThisWeek: 25, streakDays: 1, goalPages: 30 })
  expect((await library.updateProgress(idOfSwitch, { page: 35 }, undefined, today)).error).toBeNull()
  expect(await stats.today(today)).toEqual({ ...empty, pagesToday: 20, pagesThisWeek: 20, streakDays: 1, goalPages: 30 })

  online = false
  expect(await stats.saveGoal(id, NO_GOALS)).toBe(false)
  expect(await stats.saveGoal(id, { dailyPages: 40, weeklyPages: null, yearlyBooks: null })).toBe(false)
  online = true
  expect(await stats.goal(id, signal)).toEqual({ dailyPages: 30, weeklyPages: null, yearlyBooks: null })
  expect(await stats.saveGoal(id, NO_GOALS)).toBe(true)
  expect(await stats.goal(id, signal)).toBeNull()
})

it('counts explicit day edits but not conversions, and restores credit when a prior edit is reversed', async () => {
  const { client } = await signUpMember()
  const stats = createHomeReadingStats(client, { online: () => true })
  const library = createLibrary(client)
  const today = utcToday()
  const yesterday = addDays(today, -1)
  const entry = await library.addToLibrary(dayBook('Edited progress', 300), { status: 'reading', startedOn: yesterday })
  expect(entry.error).toBeNull()
  const id = must(entry.data).id
  const pages = async (day: string) => (await stats.today(day))?.pagesToday

  expect((await library.setProgressDay(id, yesterday, { percent: 5 })).error).toBeNull()
  expect((await library.setProgressDay(id, yesterday, { page: 20 })).error).toBeNull()
  expect(await pages(yesterday)).toBe(0)
  expect((await library.setProgressDay(id, yesterday, { page: 30 })).error).toBeNull()
  expect(await pages(yesterday)).toBe(10)

  expect((await library.updateProgress(id, { page: 60 }, undefined, today)).error).toBeNull()
  expect(await pages(today)).toBe(30)
  expect((await library.setProgressDay(id, yesterday, { page: 40 })).error).toBeNull()
  expect(await pages(today)).toBe(20)
  expect((await library.setProgressDay(id, yesterday, { page: 30 })).error).toBeNull()
  expect(await pages(today)).toBe(30)
  expect((await library.deleteProgressDay(id, today)).error).toBeNull()
  expect(await pages(today)).toBe(0)
})

it('stores any subset of goals and clears all of them by deleting the row', async () => {
  const { id, client } = await signUpMember()
  const stats = createHomeReadingStats(client, { online: () => true })
  const signal = new AbortController().signal
  const today = utcToday()

  expect(await stats.saveGoal(id, { dailyPages: null, weeklyPages: 120, yearlyBooks: 24 })).toBe(true)
  expect(await stats.goal(id, signal)).toEqual({ dailyPages: null, weeklyPages: 120, yearlyBooks: 24 })
  expect(await stats.today(today)).toMatchObject({ goalPages: null, goalWeeklyPages: 120, goalYearlyBooks: 24 })

  expect(await stats.saveGoal(id, { dailyPages: 30, weeklyPages: null, yearlyBooks: 24 })).toBe(true)
  expect(await stats.goal(id, signal)).toEqual({ dailyPages: 30, weeklyPages: null, yearlyBooks: 24 })

  expect(await stats.saveGoal(id, NO_GOALS)).toBe(true)
  expect(await stats.goal(id, signal)).toBeNull()
  expect(await stats.today(today)).toMatchObject({ goalPages: null, goalWeeklyPages: null, goalYearlyBooks: null })
  const { data, error } = await client.from('reading_goals').select('member_id').eq('member_id', id)
  expect(error).toBeNull()
  expect(data).toEqual([])
})

it('reports pages this calendar week and finished books this year alongside the goals', async () => {
  const { id, client } = await signUpMember()
  const stats = createHomeReadingStats(client, { online: () => true })
  const library = createLibrary(client)
  const today = utcToday()
  const monday = mondayOf(today)
  expect(await stats.saveGoal(id, { dailyPages: null, weeklyPages: 120, yearlyBooks: 2 })).toBe(true)

  const entry = await library.addToLibrary(dayBook('Weekly progress', 300), { status: 'reading', startedOn: monday })
  expect(entry.error).toBeNull()
  const readId = must(entry.data).id
  expect((await library.setProgressDay(readId, monday, { page: 10 })).error).toBeNull()
  if (today !== monday) expect((await library.setProgressDay(readId, today, { page: 25 })).error).toBeNull()
  const expectedDaily = today === monday ? 10 : 15
  // On Monday the week has only today's pages; otherwise it has both days.
  const expectedWeek = today === monday ? 10 : 25
  expect(await stats.today(today)).toMatchObject({ pagesToday: expectedDaily, pagesThisWeek: expectedWeek, goalWeeklyPages: 120 })

  const finished = await library.addToLibrary(dayBook('Finished this year', 120), { status: 'reading', startedOn: today })
  expect(finished.error).toBeNull()
  expect((await library.finish(must(finished.data).id, { endedOn: today })).error).toBeNull()
  expect(await stats.today(today)).toMatchObject({ finishedToday: 1, booksThisYear: 1, goalYearlyBooks: 2 })
})

function must<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('Expected a non-null value')
  return value as T
}
