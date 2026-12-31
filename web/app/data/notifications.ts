import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Push notification preferences (docs/plans/push-notifications.md §7.2): the member's category switches, daily
 * goal reminder time, quiet hours and IANA timezone. Framework-free; the store (`stores/notifications.ts`) drives
 * the browser and the screens. Every write is refused offline before anything is sent.
 */

export const NOTIFICATION_CATEGORIES = [
  'follow_requests',
  'follow_accepted',
  'likes',
  'note_replies',
  'buddy_invites',
  'buddy_replies',
  'reading_goal',
] as const

export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number]

export type NotificationPrefs = {
  configured: boolean
  follow_requests: boolean
  follow_accepted: boolean
  likes: boolean
  note_replies: boolean
  buddy_invites: boolean
  buddy_replies: boolean
  reading_goal: boolean
  goal_reminder_time: string
  quiet_start: string
  quiet_end: string
  timezone: string | null
  has_daily_goal: boolean
  updated_at: string | null
}

export type NotificationPrefsError = 'offline' | 'timezone' | 'quiet_overlap' | 'time_invalid' | 'not_signed_in' | 'failed'

export type PrefsResult<T> = { ok: true; data: T } | { ok: false; error: NotificationPrefsError }

export type NotificationPrefsPatch = Partial<Pick<NotificationPrefs, NotificationCategory | 'goal_reminder_time' | 'quiet_start' | 'quiet_end' | 'timezone'>>

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  configured: false,
  follow_requests: true,
  follow_accepted: true,
  likes: true,
  note_replies: true,
  buddy_invites: true,
  buddy_replies: true,
  reading_goal: true,
  goal_reminder_time: '19:00',
  quiet_start: '21:00',
  quiet_end: '08:00',
  timezone: null,
  has_daily_goal: false,
  updated_at: null,
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

export function validTime(value: unknown): value is string {
  return typeof value === 'string' && TIME.test(value)
}

/** A clock time as minutes since midnight; null when it is not HH:MM. */
export function timeToMinutes(value: unknown): number | null {
  if (!validTime(value)) return null
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5))
}

/** Whether local clock `time` falls inside quiet hours [start, end), wrapping midnight; equal means no quiet window. */
export function isQuietAt(time: string, start: string, end: string): boolean {
  const clock = timeToMinutes(time)
  const from = timeToMinutes(start)
  const until = timeToMinutes(end)
  if (clock === null || from === null || until === null) return false
  if (from === until) return false
  return from < until ? clock >= from && clock < until : clock >= from || clock < until
}

/** Client-side validation before the RPC: times well formed and the reminder outside quiet hours. */
export function validatePrefsPatch(patch: NotificationPrefsPatch, base: NotificationPrefs = DEFAULT_NOTIFICATION_PREFS): NotificationPrefsError | null {
  const reminder = patch.goal_reminder_time ?? base.goal_reminder_time
  const quietStart = patch.quiet_start ?? base.quiet_start
  const quietEnd = patch.quiet_end ?? base.quiet_end
  if (!validTime(reminder) || !validTime(quietStart) || !validTime(quietEnd)) return 'time_invalid'
  if (isQuietAt(reminder, quietStart, quietEnd)) return 'quiet_overlap'
  return null
}

/** The device's IANA timezone, or null when the browser cannot tell. */
export function deviceTimezone(): string | null {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    return typeof zone === 'string' && zone.trim() !== '' ? zone.trim() : null
  } catch {
    return null
  }
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}


export function prefsFromJson(value: unknown): NotificationPrefs {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const base = DEFAULT_NOTIFICATION_PREFS
  return {
    configured: bool(raw.configured, false),
    follow_requests: bool(raw.follow_requests, base.follow_requests),
    follow_accepted: bool(raw.follow_accepted, base.follow_accepted),
    likes: bool(raw.likes, base.likes),
    note_replies: bool(raw.note_replies, base.note_replies),
    buddy_invites: bool(raw.buddy_invites, base.buddy_invites),
    buddy_replies: bool(raw.buddy_replies, base.buddy_replies),
    reading_goal: bool(raw.reading_goal, base.reading_goal),
    goal_reminder_time: validTime(raw.goal_reminder_time) ? raw.goal_reminder_time : base.goal_reminder_time,
    quiet_start: validTime(raw.quiet_start) ? raw.quiet_start : base.quiet_start,
    quiet_end: validTime(raw.quiet_end) ? raw.quiet_end : base.quiet_end,
    timezone: typeof raw.timezone === 'string' && raw.timezone.trim() !== '' ? raw.timezone : null,
    has_daily_goal: bool(raw.has_daily_goal, false),
    updated_at: typeof raw.updated_at === 'string' ? raw.updated_at : null,
  }
}

function errorOf(message: string | undefined, status: number | undefined, online: boolean): NotificationPrefsError {
  if (!online || status === 0) return 'offline'
  if (message === 'not_signed_in') return 'not_signed_in'
  if (message?.includes('notification_timezone_invalid')) return 'timezone'
  if (message?.includes('notification_quiet_overlap')) return 'quiet_overlap'
  return 'failed'
}

export type NotificationsRepository = {
  prefs: () => Promise<PrefsResult<NotificationPrefs>>
  save: (patch: NotificationPrefsPatch) => Promise<PrefsResult<NotificationPrefs>>
  /** Refreshes the timezone on resync; no preferences row is created (import-only subscribers stay import-only). */
  saveTimezone: (timezone: string) => Promise<boolean>
}

export function createNotifications(client: SupabaseClient, options: { online: () => boolean }): NotificationsRepository {
  async function prefs(): Promise<PrefsResult<NotificationPrefs>> {
    if (!options.online()) return { ok: false, error: 'offline' }
    const { data, error, status } = await client.rpc('get_notification_prefs')
    if (error) return { ok: false, error: errorOf(error.message, status, options.online()) }
    return { ok: true, data: prefsFromJson(data) }
  }

  async function save(patch: NotificationPrefsPatch): Promise<PrefsResult<NotificationPrefs>> {
    if (!options.online()) return { ok: false, error: 'offline' }
    const invalid = validatePrefsPatch(patch)
    if (invalid) return { ok: false, error: invalid }
    const args: Record<string, unknown> = {}
    for (const key of NOTIFICATION_CATEGORIES) {
      if (typeof patch[key] === 'boolean') args[`p_${key}`] = patch[key]
    }
    if (patch.goal_reminder_time !== undefined) args.p_goal_reminder_time = patch.goal_reminder_time
    if (patch.quiet_start !== undefined) args.p_quiet_start = patch.quiet_start
    if (patch.quiet_end !== undefined) args.p_quiet_end = patch.quiet_end
    if (patch.timezone !== undefined && patch.timezone !== null) args.p_timezone = patch.timezone
    const { data, error, status } = await client.rpc('set_notification_prefs', args)
    if (error) return { ok: false, error: errorOf(error.message, status, options.online()) }
    return { ok: true, data: prefsFromJson(data) }
  }

  async function saveTimezone(timezone: string): Promise<boolean> {
    if (!options.online() || !timezone) return false
    try {
      const { data, error } = await client.rpc('save_push_timezone', { p_timezone: timezone })
      return !error && data === true
    } catch {
      return false
    }
  }

  return { prefs, save, saveTimezone }
}
