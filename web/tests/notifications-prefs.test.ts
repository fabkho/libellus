import { describe, expect, it, vi } from 'vitest'
import {
  createNotifications,
  DEFAULT_NOTIFICATION_PREFS,
  deviceTimezone,
  isQuietAt,
  prefsFromJson,
  timeToMinutes,
  validTime,
  validatePrefsPatch,
} from '@/data/notifications'
import { notificationsAllowed, notificationsRolloutOf } from '@/utils/notificationsFlag'
import { pushKindsForPath } from '@/utils/notificationsRoute'

/** Pure notification-preference rules and the repository's RPC arg building (client stubbed). */

function fakeClient(over: { rpc?: (name: string, args: Record<string, unknown>) => Promise<{ data?: unknown; error?: { message: string } | null; status?: number }> } = {}) {
  const calls: { name: string; args: Record<string, unknown> }[] = []
  const client = {
    rpc: vi.fn(async (name: string, args: Record<string, unknown> = {}) => {
      calls.push({ name, args })
      if (over.rpc) return over.rpc(name, args)
      if (name === 'get_notification_prefs') return { data: { ...DEFAULT_NOTIFICATION_PREFS, configured: true, timezone: 'Europe/Berlin', has_daily_goal: true }, error: null, status: 200 }
      if (name === 'set_notification_prefs') return { data: { ...DEFAULT_NOTIFICATION_PREFS, configured: true, likes: args.p_likes ?? true }, error: null, status: 200 }
      return { data: true, error: null, status: 200 }
    }),
  }
  return { calls, client: client as never }
}

describe('preference rules', () => {
  it('understands HH:MM only and validates quiet hours across midnight', () => {
    expect(validTime('19:00')).toBe(true)
    expect(validTime('24:00')).toBe(false)
    expect(validTime('9:00')).toBe(false)
    expect(timeToMinutes('19:30')).toBe(1170)
    expect(timeToMinutes('bad')).toBeNull()
    expect(isQuietAt('22:00', '21:00', '08:00')).toBe(true)
    expect(isQuietAt('07:59', '21:00', '08:00')).toBe(true)
    expect(isQuietAt('08:00', '21:00', '08:00')).toBe(false)
    expect(isQuietAt('20:59', '21:00', '08:00')).toBe(false)
    expect(isQuietAt('13:00', '12:00', '15:00')).toBe(true)
    expect(isQuietAt('15:00', '12:00', '15:00')).toBe(false)
    expect(isQuietAt('13:00', '12:00', '12:00')).toBe(false)
  })

  it('refuses a reminder inside quiet hours, invalid times, and accepts a valid patch', () => {
    expect(validatePrefsPatch({ goal_reminder_time: '18:00' })).toBeNull()
    expect(validatePrefsPatch({ goal_reminder_time: '23:00' })).toBe('quiet_overlap')
    expect(validatePrefsPatch({ goal_reminder_time: '07:00' })).toBe('quiet_overlap')
    expect(validatePrefsPatch({ goal_reminder_time: '25:00' })).toBe('time_invalid')
    expect(validatePrefsPatch({ quiet_start: '18:00' })).toBe('quiet_overlap')
    expect(validatePrefsPatch({ quiet_start: '22:00', quiet_end: '06:00', goal_reminder_time: '20:00' }, {
      ...DEFAULT_NOTIFICATION_PREFS,
      goal_reminder_time: '20:00',
      quiet_start: '22:00',
      quiet_end: '06:00',
    })).toBeNull()
  })

  it('reads the RPC JSON with defaults, and detects the device timezone', () => {
    const prefs = prefsFromJson({ configured: true, likes: false, goal_reminder_time: '19:30', timezone: 'Europe/Berlin', has_daily_goal: true })
    expect(prefs).toMatchObject({ configured: true, likes: false, follow_requests: true, goal_reminder_time: '19:30', timezone: 'Europe/Berlin', has_daily_goal: true })
    expect(prefsFromJson(null).configured).toBe(false)
    expect(prefsFromJson({ goal_reminder_time: 'nope' }).goal_reminder_time).toBe('19:00')
    expect(deviceTimezone()).toEqual(expect.any(String))
  })
})

describe('the notifications repository', () => {
  it('reads preferences from get_notification_prefs and refuses offline before any call', async () => {
    const { calls, client } = fakeClient()
    const online = createNotifications(client, { online: () => true })
    const result = await online.prefs()
    expect(result.ok).toBe(true)
    expect(calls[0]).toEqual({ name: 'get_notification_prefs', args: {} })
    const offline = createNotifications(client, { online: () => false })
    expect(await offline.prefs()).toEqual({ ok: false, error: 'offline' })
    expect(await offline.save({ likes: false })).toEqual({ ok: false, error: 'offline' })
    expect(await offline.saveTimezone('UTC')).toBe(false)
    expect(calls).toHaveLength(1)
  })

  it('sets only the keys in the patch and maps server refusals', async () => {
    const { calls, client } = fakeClient()
    const repo = createNotifications(client, { online: () => true })
    const saved = await repo.save({ likes: false, goal_reminder_time: '19:30', quiet_start: '22:00', quiet_end: '07:00', timezone: 'Europe/Berlin' })
    expect(saved.ok).toBe(true)
    expect(calls[0]).toEqual({
      name: 'set_notification_prefs',
      args: { p_likes: false, p_goal_reminder_time: '19:30', p_quiet_start: '22:00', p_quiet_end: '07:00', p_timezone: 'Europe/Berlin' },
    })
    // A client-side invalid patch sends nothing.
    expect(await repo.save({ goal_reminder_time: '23:00' })).toEqual({ ok: false, error: 'quiet_overlap' })
    expect(calls.filter((one) => one.name === 'set_notification_prefs')).toHaveLength(1)

    const { client: broken } = fakeClient({
      rpc: (name) => {
        if (name === 'get_notification_prefs') return Promise.resolve({ data: null, error: { message: 'notification_timezone_invalid' }, status: 400 })
        return Promise.resolve({ data: null, error: { message: 'notification_quiet_overlap' }, status: 400 })
      },
    })
    const failing = createNotifications(broken, { online: () => true })
    expect(await failing.prefs()).toEqual({ ok: false, error: 'timezone' })
    expect(await failing.save({ likes: false })).toEqual({ ok: false, error: 'quiet_overlap' })
  })

  it('refreshes the timezone on resync without creating preferences', async () => {
    const { calls, client } = fakeClient({
      rpc: (name) => Promise.resolve({ data: name === 'save_push_timezone' ? true : null, error: null, status: 200 }),
    })
    const repo = createNotifications(client, { online: () => true })
    expect(await repo.saveTimezone('Europe/Berlin')).toBe(true)
    expect(calls[0]).toEqual({ name: 'save_push_timezone', args: { p_timezone: 'Europe/Berlin' } })
    const { client: refused } = fakeClient({ rpc: () => Promise.resolve({ data: false, error: null, status: 200 }) })
    expect(await createNotifications(refused, { online: () => true }).saveTimezone('UTC')).toBe(false)
  })
})

describe('the rollout flag', () => {
  it('defaults off, recognises owner and all, and gates members accordingly', () => {
    expect(notificationsRolloutOf(undefined)).toBe('off')
    expect(notificationsRolloutOf('nonsense')).toBe('off')
    expect(notificationsRolloutOf('owner')).toBe('owner')
    expect(notificationsRolloutOf('all')).toBe('all')
    expect(notificationsAllowed('off', 'member', 'owner')).toBe(false)
    expect(notificationsAllowed('owner', 'member', 'owner')).toBe(false)
    expect(notificationsAllowed('owner', 'owner', 'owner')).toBe(true)
    expect(notificationsAllowed('all', 'member', 'owner')).toBe(true)
    expect(notificationsAllowed('all', null, 'owner')).toBe(false)
    expect(notificationsAllowed('owner', 'owner', '')).toBe(false)
  })
})


describe('notification clearing by route', () => {
  it('clears likes and buddy invites on /friends, keeps people and together routes separate', () => {
    expect(pushKindsForPath('/friends')).toEqual(['like', 'buddy_invite'])
    expect(pushKindsForPath('/friends?tab=requests')).toEqual(['like', 'buddy_invite'])
    expect(pushKindsForPath('/friends/people')).toEqual(['follow_request', 'follow_accepted'])
    expect(pushKindsForPath('/together/read-1')).toEqual(['buddy_invite', 'buddy_reply'])
    expect(pushKindsForPath('/notes/book/2')).toEqual(['note_reply'])
    expect(pushKindsForPath('/')).toEqual(['reading_goal'])
    expect(pushKindsForPath('/library')).toEqual([])
  })
})
