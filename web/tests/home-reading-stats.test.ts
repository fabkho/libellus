import { expect, it } from 'vitest'
import { createHomeReadingStats, dailyGoalOf } from '@/data/homeReadingStats'
import { createLibrary } from '@/data/library'
import { addDays } from '@/utils/dates'
import { signUpMember } from './support/member'
import { dayBook, utcToday } from './support/progressDays'

it('takes only whole daily goals between 1 and 9999', () => {
  expect(dailyGoalOf(' 30 ')).toBe(30)
  expect(dailyGoalOf('1')).toBe(1)
  expect(dailyGoalOf('9999')).toBe(9999)
  for (const invalid of ['', '0', '-1', '1.5', '3e1', '10000']) expect(dailyGoalOf(invalid)).toBeNull()
})

it('reads the private goal and today’s exact pages together; does not queue goal writes offline', async () => {
  const { id, client } = await signUpMember()
  let online = true
  const stats = createHomeReadingStats(client, { online: () => online })
  const library = createLibrary(client)
  const today = utcToday()
  const signal = new AbortController().signal
  const empty = { pagesToday: 0, streakDays: 0, finishedToday: 0, goalPages: null }
  expect(await stats.today(today)).toEqual(empty)
  expect(await stats.goal(id, signal)).toBeNull()
  expect(await stats.saveGoal(id, 30)).toBe(true)
  expect(await stats.goal(id, signal)).toBe(30)

  const entry = await library.addToLibrary(dayBook('Daily progress', 300), { status: 'reading', startedOn: today })
  expect(entry.error).toBeNull()
  expect((await library.updateProgress(entry.data!.id, { page: 15 }, undefined, today)).error).toBeNull()
  expect(await stats.today(today)).toEqual({ ...empty, pagesToday: 15, streakDays: 1, goalPages: 30 })
  const switched = await library.addToLibrary(dayBook('Mixed units', 300), { status: 'reading', startedOn: today })
  expect(switched.error).toBeNull()
  const idOfSwitch = switched.data!.id
  expect((await library.updateProgress(idOfSwitch, { percent: 10 }, undefined, today)).error).toBeNull()
  expect((await library.updateProgress(idOfSwitch, { page: 30 }, undefined, today)).error).toBeNull()
  expect(await stats.today(today)).toEqual({ ...empty, pagesToday: 15, streakDays: 1, goalPages: 30 })
  expect((await library.updateProgress(idOfSwitch, { page: 40 }, undefined, today)).error).toBeNull()
  expect(await stats.today(today)).toEqual({ ...empty, pagesToday: 25, streakDays: 1, goalPages: 30 })
  expect((await library.updateProgress(idOfSwitch, { page: 35 }, undefined, today)).error).toBeNull()
  expect(await stats.today(today)).toEqual({ ...empty, pagesToday: 20, streakDays: 1, goalPages: 30 })

  online = false
  expect(await stats.saveGoal(id, null)).toBe(false)
  expect(await stats.saveGoal(id, 40)).toBe(false)
  online = true
  expect(await stats.goal(id, signal)).toBe(30)
  expect(await stats.saveGoal(id, null)).toBe(true)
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
  const id = entry.data!.id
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
