import type { SupabaseClient } from '@supabase/supabase-js'

export type HomeReadingStats = {
  pagesToday: number
  streakDays: number
  finishedToday: number
  goalPages: number | null
}

type HomeReadingStatsRow = {
  pages_today: number
  streak_days: number
  finished_today: number
  goal_pages: number | null
}

export const DAILY_GOAL_MAX = 9999

/** A goal is an optional whole number of pages, not an estimate from percentages. */
export function dailyGoalOf(text: string): number | null {
  const clean = text.trim()
  if (!/^\d+$/.test(clean)) return null
  const pages = Number(clean)
  return pages >= 1 && pages <= DAILY_GOAL_MAX ? pages : null
}

export function createHomeReadingStats(client: SupabaseClient, { online }: { online: () => boolean }) {
  return {
    /** One small, owner-only aggregate, with the goal read in the same snapshot. */
    async today(day: string, signal?: AbortSignal): Promise<HomeReadingStats | null> {
      const query = client.rpc('home_reading_stats', { p_today: day }, { get: true }).single<HomeReadingStatsRow>()
      const { data, error } = await (signal ? query.abortSignal(signal) : query)
      return error || !data ? null : {
        pagesToday: data.pages_today,
        streakDays: data.streak_days,
        finishedToday: data.finished_today,
        goalPages: data.goal_pages,
      }
    },
    /** Undefined means not available; null means there is no goal. */
    async goal(member: string, signal: AbortSignal): Promise<number | null | undefined> {
      const { data, error } = await client.from('reading_goals').select('daily_pages').eq('member_id', member).abortSignal(signal).maybeSingle()
      return error ? undefined : data?.daily_pages ?? null
    },
    async saveGoal(member: string, pages: number | null): Promise<boolean> {
      if (!online()) return false
      const goals = client.from('reading_goals')
      const { error } = await (pages === null
        ? goals.delete().eq('member_id', member)
        : goals.upsert({ member_id: member, daily_pages: pages }))
      return !error
    },
  }
}
