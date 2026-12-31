import { afterEach, describe, expect, it } from 'vitest'
import { createNotifications, type NotificationPrefsError } from '../app/data/notifications'
import { signUpMember } from './support/member'
import { sql } from './support/stack'

/**
 * Notification preference RPCs against the local stack (data/notifications.ts, supabase/migrations/
 * 20261228010000_push_notifications.sql): defaults and explicit opt-in, partial patches, timezone and quiet-hour
 * validation, and the timezone-only resync that never creates an opt-in row.
 */

const created: string[] = []
afterEach(async () => {
  for (const id of created.splice(0)) await sql('delete from auth.users where id = $1', [id])
})

describe('notification preferences on the stack', () => {
  it('starts unconfigured with defaults, creates the opt-in on save, patches one field at a time', async () => {
    const member = await signUpMember()
    created.push(member.id)
    const repo = createNotifications(member.client, { online: () => true })
    const before = await repo.prefs()
    expect(before.ok).toBe(true)
    if (!before.ok) return
    expect(before.data).toMatchObject({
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
    })

    const createdPrefs = await repo.save({ timezone: 'Europe/Berlin' })
    expect(createdPrefs.ok).toBe(true)
    if (!createdPrefs.ok) return
    expect(createdPrefs.data.configured).toBe(true)
    expect(createdPrefs.data.timezone).toBe('Europe/Berlin')
    expect(createdPrefs.data.likes).toBe(true)

    const patched = await repo.save({ likes: false })
    expect(patched.ok).toBe(true)
    if (!patched.ok) return
    expect(patched.data).toMatchObject({ configured: true, likes: false, follow_requests: true, timezone: 'Europe/Berlin' })

    const times = await repo.save({ goal_reminder_time: '19:30', quiet_start: '22:00', quiet_end: '07:30' })
    expect(times.ok).toBe(true)
    if (!times.ok) return
    expect(times.data).toMatchObject({ goal_reminder_time: '19:30', quiet_start: '22:00', quiet_end: '07:30' })

    const after = await repo.prefs()
    expect(after.ok && after.data).toMatchObject({ configured: true, likes: false, goal_reminder_time: '19:30', timezone: 'Europe/Berlin' })
  })

  it('reports timezone and quiet-hour refusals from the database', async () => {
    const member = await signUpMember()
    created.push(member.id)
    const repo = createNotifications(member.client, { online: () => true })
    const badZone = await repo.save({ timezone: 'Not/AZone' })
    expect(badZone).toEqual({ ok: false, error: 'timezone' as NotificationPrefsError })
    const overlap = await repo.save({ goal_reminder_time: '22:00' })
    expect(overlap).toEqual({ ok: false, error: 'quiet_overlap' as NotificationPrefsError })
    expect((await repo.prefs()).ok).toBe(true)
  })

  it('refreshes the timezone on resync only for a member who already opted in, and exposes a daily goal', async () => {
    const member = await signUpMember()
    created.push(member.id)
    const repo = createNotifications(member.client, { online: () => true })
    expect(await repo.saveTimezone('Europe/Berlin')).toBe(false)
    expect((await repo.prefs()).ok && (await repo.prefs())).toMatchObject({ ok: true, data: { configured: false } })

    await repo.save({})
    expect(await repo.saveTimezone('America/New_York')).toBe(true)
    const after = await repo.prefs()
    expect(after.ok && after.data.timezone).toBe('America/New_York')

    await sql('insert into public.reading_goals (member_id, daily_pages) values ($1, 20) on conflict (member_id) do update set daily_pages = 20', [member.id])
    const goal = await repo.prefs()
    expect(goal.ok && goal.data.has_daily_goal).toBe(true)
  })

  it('rejects direct table reads from a signed-in member and refuses calls when signed out', async () => {
    const member = await signUpMember()
    created.push(member.id)
    const direct = await member.client.from('notification_prefs').select('member_id')
    expect(direct.error).not.toBeNull()
    const anon = createNotifications({ rpc: async () => ({ data: null, error: { message: 'not_signed_in' }, status: 401 }) } as never, { online: () => true })
    expect(await anon.prefs()).toEqual({ ok: false, error: 'not_signed_in' })
  })
})
