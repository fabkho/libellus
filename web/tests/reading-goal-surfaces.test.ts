import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { HomeReadingStats } from '@/data/homeReadingStats'
import { homeStatItems, weeklyGoalEligible, yearlyGoalCaption } from '@/utils/readingGoalSurfaces'

const base: HomeReadingStats = {
  pagesToday: 0,
  streakDays: 0,
  finishedToday: 0,
  goalPages: null,
  pagesThisWeek: 0,
  goalWeeklyPages: null,
  booksThisYear: 0,
  goalYearlyBooks: null,
}

const FRIDAY = 5
const SATURDAY = 6
const SUNDAY = 0
const WEDNESDAY = 3

const kinds = (stats: HomeReadingStats, day: number) => homeStatItems(stats, day).map(item => `${item.kind}:${item.count}`)

describe('Home reading goal surfaces', () => {
  it('keeps an unmet daily goal first and never shows the weekly goal over it', () => {
    const stats = { ...base, pagesToday: 10, goalPages: 30, pagesThisWeek: 80, goalWeeklyPages: 120, streakDays: 4 }
    expect(weeklyGoalEligible(stats, FRIDAY)).toBe(false)
    expect(kinds(stats, FRIDAY)).toEqual(['remaining:20', 'streak:4'])
  })

  it('surfaces the weekly goal on Friday to Sunday once the daily goal is met', () => {
    const stats = { ...base, pagesToday: 30, goalPages: 30, pagesThisWeek: 80, goalWeeklyPages: 120, streakDays: 4 }
    for (const day of [FRIDAY, SATURDAY, SUNDAY]) {
      expect(weeklyGoalEligible(stats, day)).toBe(true)
      expect(kinds(stats, day)).toEqual(['weekly:40', 'streak:4'])
    }
    expect(weeklyGoalEligible(stats, WEDNESDAY)).toBe(false)
    expect(kinds(stats, WEDNESDAY)).toEqual(['pages:30', 'streak:4'])
  })

  it('surfaces the weekly goal on Friday to Sunday when no daily goal is set', () => {
    const stats = { ...base, pagesToday: 12, pagesThisWeek: 70, goalWeeklyPages: 120 }
    expect(kinds(stats, FRIDAY)).toEqual(['weekly:50'])
    expect(kinds(stats, WEDNESDAY)).toEqual(['pages:12'])
  })

  it('hides the weekly reminder once the weekly goal is met or over', () => {
    const met = { ...base, pagesToday: 10, pagesThisWeek: 120, goalWeeklyPages: 120 }
    const over = { ...base, pagesToday: 10, pagesThisWeek: 150, goalWeeklyPages: 120 }
    expect(weeklyGoalEligible(met, SATURDAY)).toBe(false)
    expect(kinds(met, SATURDAY)).toEqual(['pages:10'])
    expect(weeklyGoalEligible(over, SUNDAY)).toBe(false)
    expect(kinds(over, SUNDAY)).toEqual(['pages:10'])
  })

  it('still keeps at most two items with a finish today', () => {
    const stats = { ...base, pagesToday: 30, goalPages: 30, pagesThisWeek: 80, goalWeeklyPages: 120, streakDays: 2, finishedToday: 1 }
    expect(kinds(stats, FRIDAY)).toEqual(['weekly:40', 'streak:2'])
    const noStreak = { ...base, pagesToday: 30, goalPages: 30, pagesThisWeek: 80, goalWeeklyPages: 120, finishedToday: 2 }
    expect(kinds(noStreak, FRIDAY)).toEqual(['weekly:40', 'finishedMany:2'])
    expect(kinds(base, FRIDAY)).toEqual([])
  })

  it('shows the yearly goal only beside a positive finished count and treats meeting it as met', () => {
    expect(yearlyGoalCaption(null, 12)).toBeNull()
    expect(yearlyGoalCaption(0, 12)).toBeNull()
    expect(yearlyGoalCaption(4, null)).toBeNull()
    expect(yearlyGoalCaption(4, 12)).toEqual({ state: 'progress', remaining: 8 })
    expect(yearlyGoalCaption(12, 12)).toEqual({ state: 'met', remaining: 0 })
    expect(yearlyGoalCaption(20, 12)).toEqual({ state: 'met', remaining: 0 })
  })
})

describe('reading goal copy', () => {
  type GoalCopy = {
    home: { stats: { weekly: string }; tallyGoal: { progress: string; met: string } }
    readingGoal: { title: string; weeklyLabel: string; yearlyLabel: string; on: string; off: string }
  }
  const read = (locale: string) => JSON.parse(readFileSync(new URL(`../i18n/locales/${locale}.json`, import.meta.url), 'utf8')) as GoalCopy

  it.each(['en', 'de'])('has plural forms for the new Home and settings copy in %s', (locale) => {
    const copy = read(locale)
    expect(copy.home.stats.weekly).toContain(' | ')
    expect(copy.home.stats.weekly).toContain('{number}')
    expect(copy.home.tallyGoal.progress).toContain(' | ')
    expect(copy.home.tallyGoal.met).toBeTruthy()
    expect(copy.home.tallyGoal.progressLabel).toContain('{remaining}')
    expect(copy.readingGoal.title).toBeTruthy()
    expect(copy.readingGoal.weeklyLabel).toBeTruthy()
    expect(copy.readingGoal.yearlyLabel).toBeTruthy()
    expect(copy.readingGoal.on).toBeTruthy()
    expect(copy.readingGoal.off).toBeTruthy()
  })
})
