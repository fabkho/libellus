import type { SupabaseClient } from '@supabase/supabase-js'

export type HomeReadingStats = {
  pagesToday: number
  streakDays: number
  finishedToday: number
  goalPages: number | null
  pagesThisWeek: number
  goalWeeklyPages: number | null
  booksThisYear: number
  goalYearlyBooks: number | null
}

type HomeReadingStatsRow = {
  pages_today: number
  streak_days: number
  finished_today: number
  goal_pages: number | null
  pages_this_week: number
  goal_weekly_pages: number | null
  books_this_year: number
  goal_yearly_books: number | null
}

/** A member's optional private goals. Null columns mean that goal is off. */
export type ReadingGoals = {
  dailyPages: number | null
  weeklyPages: number | null
  yearlyBooks: number | null
}

export const NO_GOALS: ReadingGoals = { dailyPages: null, weeklyPages: null, yearlyBooks: null }

export const DAILY_GOAL_MAX = 9999
export const WEEKLY_GOAL_MAX = 99999
export const YEARLY_BOOKS_MAX = 9999

/** A goal is an optional whole number, not an estimate from percentages or positions. */
export function wholeGoalOf(text: string, max: number): number | null {
  const clean = text.trim()
  if (!/^\d+$/.test(clean)) return null
  const value = Number(clean)
  return value >= 1 && value <= max ? value : null
}

export function dailyGoalOf(text: string): number | null {
  return wholeGoalOf(text, DAILY_GOAL_MAX)
}

export function weeklyGoalOf(text: string): number | null {
  return wholeGoalOf(text, WEEKLY_GOAL_MAX)
}

export function yearlyBooksGoalOf(text: string): number | null {
  return wholeGoalOf(text, YEARLY_BOOKS_MAX)
}

export function hasGoals(goals: ReadingGoals): boolean {
  return goals.dailyPages !== null || goals.weeklyPages !== null || goals.yearlyBooks !== null
}

export function sameGoals(a: ReadingGoals, b: ReadingGoals): boolean {
  return a.dailyPages === b.dailyPages && a.weeklyPages === b.weeklyPages && a.yearlyBooks === b.yearlyBooks
}

export function createHomeReadingStats(client: SupabaseClient, { online }: { online: () => boolean }) {
  return {
    /** One small, owner-only aggregate, with the goals read in the same snapshot. */
    async today(day: string, signal?: AbortSignal): Promise<HomeReadingStats | null> {
      const query = client.rpc('home_reading_stats', { p_today: day }, { get: true }).single<HomeReadingStatsRow>()
      const { data, error } = await (signal ? query.abortSignal(signal) : query)
      return error || !data ? null : {
        pagesToday: data.pages_today,
        streakDays: data.streak_days,
        finishedToday: data.finished_today,
        goalPages: data.goal_pages,
        pagesThisWeek: data.pages_this_week,
        goalWeeklyPages: data.goal_weekly_pages,
        booksThisYear: data.books_this_year,
        goalYearlyBooks: data.goal_yearly_books,
      }
    },
    /** Undefined means not available; null means there is no goal row (all goals off). */
    async goal(member: string, signal: AbortSignal): Promise<ReadingGoals | null | undefined> {
      const { data, error } = await client.from('reading_goals')
        .select('daily_pages, weekly_pages, yearly_books')
        .eq('member_id', member)
        .abortSignal(signal)
        .maybeSingle()
      if (error) return undefined
      if (!data) return null
      const row = data as { daily_pages: number | null; weekly_pages: number | null; yearly_books: number | null }
      return { dailyPages: row.daily_pages, weeklyPages: row.weekly_pages, yearlyBooks: row.yearly_books }
    },
    async saveGoal(member: string, goals: ReadingGoals): Promise<boolean> {
      if (!online()) return false
      const table = client.from('reading_goals')
      const { error } = await (hasGoals(goals)
        ? table.upsert({
            member_id: member,
            daily_pages: goals.dailyPages,
            weekly_pages: goals.weeklyPages,
            yearly_books: goals.yearlyBooks,
          })
        : table.delete().eq('member_id', member))
      return !error
    },
  }
}
