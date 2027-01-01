import { expect, type Page } from '@playwright/test'
import en from '../i18n/locales/en.json' with { type: 'json' }
import de from '../i18n/locales/de.json' with { type: 'json' }
import { sql } from '../tests/support/stack'
import { test } from './fixtures'
import { expectAccessible, expectNoSideScroll, goto, reopen, signedIn } from './support'

/**
 * Settings → Notifications (docs/plans/push-notifications.md §6.1): this device's state and enable/disable action,
 * the seven category switches and the master switch, the daily goal reminder's time and quiet hours, iOS install
 * guidance, blocked/unsupported states, offline-disabled controls, and a11y. The browser's push side is a
 * stand-in (the worker and sender are tested in tests/push-worker.test.ts and supabase/functions/push).
 */

async function pushBrowser(page: Page, { permission = 'default', answer = 'granted', installed = true }: { permission?: string; answer?: string; installed?: boolean } = {}) {
  await page.context().addInitScript(
    ({ permission, answer, installed }) => {
      const store = window.localStorage
      const counts = ((window as unknown as { __push: { asked: number; subscribed: number } }).__push = { asked: 0, subscribed: 0 })
      if (installed) Object.defineProperty(navigator, 'standalone', { value: true, configurable: true })
      const permissionNow = () => store.getItem('fake-push.permission') ?? permission
      const FakeNotification = {
        get permission() {
          return permissionNow()
        },
        async requestPermission() {
          counts.asked++
          if (permissionNow() === 'default') store.setItem('fake-push.permission', answer)
          return permissionNow()
        },
      }
      Object.defineProperty(window, 'Notification', { value: FakeNotification, configurable: true, writable: true })
      Object.defineProperty(window, 'PushManager', { value: function PushManager() { /* noop */ }, configurable: true, writable: true })
      const subscription = () => {
        const endpoint = store.getItem('fake-push.subscription')
        if (!endpoint) return null
        return {
          endpoint,
          toJSON: () => ({ endpoint, keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } }),
          unsubscribe: async () => (store.removeItem('fake-push.subscription'), true),
        }
      }
      const registration = {
        pushManager: {
          getSubscription: async () => subscription(),
          subscribe: async () => {
            counts.subscribed++
            store.setItem('fake-push.subscription', `https://push.example.test/send/${crypto.randomUUID()}`)
            return subscription()
          },
        },
      }
      const real = navigator.serviceWorker
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: new Proxy(real ?? {}, {
          get(target, key) {
            if (key === 'getRegistration') return async () => registration
            if (key === 'ready') return Promise.resolve(registration)
            const value = Reflect.get(target, key)
            return typeof value === 'function' ? value.bind(target) : value
          },
        }),
      })
    },
    { permission, answer, installed },
  )
}

const asked = (page: Page) => page.evaluate(() => (window as unknown as { __push: { asked: number; subscribed: number } }).__push)

const prefsRow = async (memberId: string) =>
  (await sql<{ likes: boolean; follow_requests: boolean; reading_goal: boolean; time: string; quiet_start: string; quiet_end: string }[]>(
    `select likes, follow_requests, reading_goal, to_char(goal_reminder_time, 'HH24:MI') as time,
            to_char(quiet_start, 'HH24:MI') as quiet_start, to_char(quiet_end, 'HH24:MI') as quiet_end
       from public.notification_prefs where member_id = $1`,
    [memberId],
  ))[0]

test('from Settings → Notifications: enabling on a tap creates the defaults opt-in, switches persist, reminder times save, and turning the device off cleans up', async ({ page }) => {
  await pushBrowser(page)
  const member = await signedIn(page)
  await goto(page, '/profile/settings')
  const row = page.getByTestId('profile.notifications')
  await expect(row).toHaveAccessibleName(en.notifications.title)
  await row.click()
  await expect(page).toHaveURL(/\/profile\/notifications\/?$/)
  await expect(page.getByTestId('notifications.title')).toHaveText(en.notifications.title)
  await expect(page.getByTestId('notifications.device')).toHaveAttribute('data-state', 'off')
  await expect(page.getByTestId('notifications.device.value')).toHaveText(en.notifications.device.state.off)
  // Loading the screen asked the browser nothing and created no account opt-in.
  expect(await asked(page)).toEqual({ asked: 0, subscribed: 0 })
  expect(await prefsRow(member.id)).toBeUndefined()
  await expectAccessible(page, 'Notifications, off on this device')

  await page.getByTestId('notifications.device.enable').click()
  await expect(page.getByTestId('notifications.device')).toHaveAttribute('data-state', 'on')
  await expect(page.getByTestId('notifications.device.say')).toHaveText(en.notifications.device.said.on)
  expect(await asked(page)).toEqual({ asked: 1, subscribed: 1 })
  expect(await page.evaluate(() => Object.keys(localStorage).some((key) => key.startsWith('libellus.push-device.')))).toBe(true)
  await expect.poll(async () => (await sql<{ n: number }[]>('select count(*)::int as n from public.push_subscriptions where member_id = $1', [member.id]))[0]?.n).toBe(1)
  await expect.poll(async () => (await prefsRow(member.id))?.likes).toBe(true)
  await expect(page.getByTestId('notifications.all')).toHaveAttribute('aria-checked', 'true')
  // No daily goal yet: the daily reminder switch and time fields are off with a hint.
  await expect(page.getByTestId('notifications.category.reading_goal')).toBeDisabled()
  await expect(page.getByTestId('notifications.categories.goalHint')).toHaveText(en.notifications.categories.goalNeedsGoal)
  await expect(page.getByTestId('notifications.reminder.time')).toBeDisabled()
  await expectAccessible(page, 'Notifications, on')

  // One category off persists across a reopened app, with the rest still on.
  await page.getByTestId('notifications.category.likes').click()
  await expect(page.getByTestId('notifications.category.likes')).toHaveAttribute('aria-checked', 'false')
  await expect.poll(async () => (await prefsRow(member.id))?.likes).toBe(false)
  page = await reopen(page)
  await expect(page.getByTestId('notifications.category.likes')).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByTestId('notifications.category.follow_accepted')).toHaveAttribute('aria-checked', 'true')
  expect(await asked(page)).toEqual({ asked: 0, subscribed: 0 })

  // A daily goal makes the reminder controls editable; an overlap is refused in the form, a valid time saves.
  await sql('insert into public.reading_goals (member_id, daily_pages) values ($1, 12) on conflict (member_id) do update set daily_pages = 12', [member.id])
  page = await reopen(page)
  await expect(page.getByTestId('notifications.reminder.time')).toBeEnabled()
  await page.getByTestId('notifications.reminder.time').fill('23:00')
  await page.getByTestId('notifications.reminder.quietStart').fill('22:00')
  await page.getByTestId('notifications.reminder.quietEnd').fill('07:00')
  await expect(page.getByTestId('notifications.reminder.error')).toHaveText(en.notifications.error.quiet_overlap)
  await expect(page.getByTestId('notifications.reminder.save')).toBeDisabled()
  await page.getByTestId('notifications.reminder.time').fill('20:00')
  await page.getByTestId('notifications.reminder.save').click()
  await expect.poll(async () => (await prefsRow(member.id))?.time).toBe('20:00')
  expect(await prefsRow(member.id)).toMatchObject({ quiet_start: '22:00', quiet_end: '07:00' })

  // Master on turns every category on; master off turns every category off; on again leaves choices all on.
  await page.getByTestId('notifications.all').click()
  await expect.poll(async () => (await prefsRow(member.id))?.likes).toBe(true)
  await page.getByTestId('notifications.all').click()
  await expect.poll(async () => (await prefsRow(member.id))?.likes).toBe(false)
  expect(await prefsRow(member.id)).toMatchObject({ follow_requests: false, reading_goal: false })
  await page.getByTestId('notifications.all').click()
  await expect.poll(async () => (await prefsRow(member.id))?.likes).toBe(true)

  // Turning this device off unsubscribes, deletes the row and forgets the device, keeping account choices.
  await page.getByTestId('notifications.device.disable').click()
  await expect(page.getByTestId('notifications.device')).toHaveAttribute('data-state', 'off')
  await expect(page.getByTestId('notifications.device.say')).toHaveText(en.notifications.device.said.off)
  await expect.poll(async () => (await sql<{ n: number }[]>('select count(*)::int as n from public.push_subscriptions where member_id = $1', [member.id]))[0]?.n).toBe(0)
  expect(await page.evaluate(() => Object.keys(localStorage).some((key) => key.startsWith('libellus.push-device.')))).toBe(false)
  expect((await prefsRow(member.id))?.follow_requests).toBe(true)
})

test('an iPhone Safari tab is told to add the app to the Home Screen; no permission is asked', async ({ page }) => {
  await pushBrowser(page, { installed: false })
  await signedIn(page)
  await goto(page, '/profile/notifications')
  await expect(page.getByTestId('notifications.device')).toHaveAttribute('data-state', 'install')
  await expect(page.getByTestId('notifications.device.note')).toHaveText(en.notifications.device.note.install)
  await expect(page.getByTestId('notifications.device.enable')).toHaveCount(0)
  expect(await asked(page)).toEqual({ asked: 0, subscribed: 0 })
})

test('a blocked browser says so in the browser settings and offers no enable button', async ({ page }) => {
  await pushBrowser(page, { permission: 'denied' })
  await signedIn(page)
  await goto(page, '/profile/notifications')
  await expect(page.getByTestId('notifications.device')).toHaveAttribute('data-state', 'blocked')
  await expect(page.getByTestId('notifications.device.note')).toHaveText(en.notifications.device.note.blocked)
  await expect(page.getByTestId('notifications.device.enable')).toHaveCount(0)
  expect(await asked(page)).toEqual({ asked: 0, subscribed: 0 })
  // Returning to the foreground with the same denied permission keeps blocked; it must not fall back to Enable.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(page.getByTestId('notifications.device')).toHaveAttribute('data-state', 'blocked')
  await expect(page.getByTestId('notifications.device.enable')).toHaveCount(0)
  // Once the permission is allowed (browser or Android Settings) and the app returns, it re-checks.
  await page.evaluate(() => {
    localStorage.setItem('fake-push.permission', 'granted')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(page.getByTestId('notifications.device')).toHaveAttribute('data-state', 'off')
  await expect(page.getByTestId('notifications.device.enable')).toHaveCount(1)
  expect(await asked(page)).toEqual({ asked: 0, subscribed: 0 })
})

test('offline disables the write controls on a configured device', async ({ page, context }) => {
  await pushBrowser(page)
  await signedIn(page)
  await goto(page, '/profile/notifications')
  await page.getByTestId('notifications.device.enable').click()
  await expect(page.getByTestId('notifications.device')).toHaveAttribute('data-state', 'on')
  await context.setOffline(true)
  try {
    await expect(page.getByTestId('notifications.all')).toBeDisabled()
    await expect(page.getByTestId('notifications.category.likes')).toBeDisabled()
    await expect(page.getByTestId('notifications.device.disable')).toBeDisabled()
  } finally {
    await context.setOffline(false)
  }
})

test('in German on a phone the screen fits without sideways scroll', async ({ page }) => {
  await pushBrowser(page)
  await page.addInitScript(() => localStorage.setItem('libellus-locale', 'de'))
  await signedIn(page)
  await goto(page, '/profile/notifications')
  await expect(page.getByTestId('notifications.title')).toHaveText(de.notifications.title)
  await expect(page.getByTestId('notifications.device.note')).toHaveText(de.notifications.device.note.off)
  await expectNoSideScroll(page, 'Notifications in German')
})
