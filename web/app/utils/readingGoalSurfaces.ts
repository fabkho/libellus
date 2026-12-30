import type { HomeReadingStats } from '~/data/homeReadingStats'

export type HomeStatLine = {
  kind: 'remaining' | 'weekly' | 'pages' | 'streak' | 'finished' | 'finishedMany'
  count: number
}

/** Friday, Saturday and Sunday in the reader's local time. */
export const WEEKLY_GOAL_DAYS: readonly number[] = [5, 6, 0]

/** The weekly goal surfaces near the end of the week, never ahead of an unmet daily goal and never once met. */
export function weeklyGoalEligible(stats: HomeReadingStats, dayOfWeek: number): boolean {
  return stats.goalWeeklyPages !== null
    && stats.pagesThisWeek < stats.goalWeeklyPages
    && WEEKLY_GOAL_DAYS.includes(dayOfWeek)
    && (stats.goalPages === null || stats.pagesToday >= stats.goalPages)
}

/** The two quiet items under Home's greeting, in priority order: daily goal, then weekly near the weekend, then totals. */
export function homeStatItems(stats: HomeReadingStats, dayOfWeek: number): HomeStatLine[] {
  const { pagesToday, streakDays, finishedToday, goalPages } = stats
  const remaining = goalPages === null ? 0 : goalPages - pagesToday
  const line: HomeStatLine[] = []
  if (remaining > 0) line.push({ kind: 'remaining', count: remaining })
  else if (weeklyGoalEligible(stats, dayOfWeek) && stats.goalWeeklyPages !== null) line.push({ kind: 'weekly', count: stats.goalWeeklyPages - stats.pagesThisWeek })
  else if (pagesToday > 0) line.push({ kind: 'pages', count: pagesToday })
  if (line.length < 2 && streakDays >= 2) line.push({ kind: 'streak', count: streakDays })
  if (line.length < 2 && finishedToday > 0) line.push({ kind: finishedToday === 1 ? 'finished' : 'finishedMany', count: finishedToday })
  return line
}

export type YearlyGoalCaption = {
  state: 'progress' | 'met'
  remaining: number
}

/** The yearly goal caption lives under the Tally's year label; nothing when there is no goal or no finished book yet. */
export function yearlyGoalCaption(count: number | null, goalBooks: number | null | undefined): YearlyGoalCaption | null {
  if (count === null || count <= 0 || goalBooks == null) return null
  return count >= goalBooks ? { state: 'met', remaining: 0 } : { state: 'progress', remaining: goalBooks - count }
}
