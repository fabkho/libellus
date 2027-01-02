import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page } from '@playwright/test'
import en from '../i18n/locales/en.json' with { type: 'json' }
import de from '../i18n/locales/de.json' with { type: 'json' }
import { sql } from '../tests/support/stack'
import { test } from './fixtures'
import { expectAccessible, expectNoSideScroll, goto, reopen, signedIn } from './support'

/**
 * Settings → Notifications (docs/plans/push-notifications.md §6.1): this device's state and bell toggle,
 * the seven category switches and the master switch, the daily goal reminder's time and quiet hours, iOS install
 * guidance, blocked/unsupported states, offline-disabled controls, and a11y. The browser's push side is a
 * stand-in (the worker and sender are tested in tests/push-worker.test.ts and supabase/functions/push).
 */

async function pushBrowser(page: Page, { permission = 'default', answer = 'granted', installed = true, supported = true }: { permission?: string; answer?: string; installed?: boolean; supported?: boolean } = {}) {
  await page.context().addInitScript(
    ({ permission, answer, installed, supported }) => {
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
      if (supported) Object.defineProperty(window, 'PushManager', { value: function PushManager() { /* noop */ }, configurable: true, writable: true })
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
      if (supported) {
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
      }
    },
    { permission, answer, installed, supported },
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

async function expectDeviceActionFits(page: Page, id: 'notifications.device.enable' | 'notifications.device.disable', where: string, scale: '100%' | '200%') {
  const button = page.getByTestId(id)
  await expect(button).toBeVisible()
  // The 0.20+ BellToggle scales its metrics with the root font size and wraps rather than clips.
  const expectedHeight = scale === '200%' ? 88 : 44
  await expect(button).toHaveCSS('min-height', `${expectedHeight}px`)
  const height = (await button.boundingBox())?.height ?? 0
  expect.soft(height, `${where}: button is at least its minimum height`).toBeGreaterThanOrEqual(expectedHeight - 0.5)
  const active = id === 'notifications.device.enable' ? '.label-off' : '.label-on'
  await expect(button.locator(active)).toHaveCSS('opacity', '1')
  const found = await button.evaluate((el, activeClass) => {
    const pill = el.getBoundingClientRect()
    const bell = el.closest('.bell')
    const clip = Number.parseFloat(bell ? getComputedStyle(bell).getPropertyValue('--bt-clip') : '0') || 0
    const label = el.querySelector(activeClass)
    const icon = el.querySelector('.icon-wrap svg')
    const labelBox = label?.getBoundingClientRect() ?? null
    const iconBox = icon?.getBoundingClientRect() ?? null
    const lines = label
      ? (() => {
          const range = document.createRange()
          range.selectNodeContents(label)
          return [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0).map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom }))
        })()
      : []
    return {
      pill: { left: pill.left, right: pill.right, top: pill.top, bottom: pill.bottom },
      visibleRight: pill.right - clip,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      whiteSpace: getComputedStyle(el).whiteSpace,
      ariaPressed: el.getAttribute('aria-pressed'),
      label: label && labelBox
        ? { left: labelBox.left, right: labelBox.right, top: labelBox.top, bottom: labelBox.bottom, scrollWidth: label.scrollWidth, clientWidth: label.clientWidth }
        : null,
      lines,
      icon: icon && iconBox ? { left: iconBox.left, right: iconBox.right, top: iconBox.top, bottom: iconBox.bottom } : null,
    }
  }, active)
  const viewportWidth = page.viewportSize()?.width ?? 0
  expect.soft(found.pill.left, `${where}: pill left`).toBeGreaterThanOrEqual(-0.5)
  expect.soft(found.visibleRight, `${where}: pill right`).toBeLessThanOrEqual(viewportWidth + 0.5)
  expect.soft(found.scrollWidth, `${where}: button content fits`).toBeLessThanOrEqual(found.clientWidth + 1)
  expect.soft(found.whiteSpace, `${where}: button label wraps instead of clipping`).toBe('normal')
  expect.soft(found.ariaPressed, `${where}: aria-pressed`).toBe(id === 'notifications.device.enable' ? 'false' : 'true')
  expect.soft(found.label, `${where}: active label exists`).not.toBeNull()
  if (!found.label) return
  expect.soft(found.label.left, `${where}: label left`).toBeGreaterThanOrEqual(found.pill.left - 0.5)
  expect.soft(found.label.right, `${where}: label right`).toBeLessThanOrEqual(found.visibleRight + 0.5)
  expect.soft(found.label.scrollWidth, `${where}: label content fits`).toBeLessThanOrEqual(found.label.clientWidth + 1)
  expect.soft(found.lines.length, `${where}: label has text lines`).toBeGreaterThan(0)
  for (const line of found.lines) {
    expect.soft(line.left, `${where}: line left`).toBeGreaterThanOrEqual(found.pill.left - 1)
    expect.soft(line.right, `${where}: line right`).toBeLessThanOrEqual(found.visibleRight + 1)
    expect.soft(line.top, `${where}: line top`).toBeGreaterThanOrEqual(found.pill.top - 1)
    expect.soft(line.bottom, `${where}: line bottom`).toBeLessThanOrEqual(found.pill.bottom + 1)
  }
  if (found.icon) {
    expect.soft(found.icon.left, `${where}: icon left`).toBeGreaterThanOrEqual(found.pill.left - 0.5)
    expect.soft(found.icon.right, `${where}: icon right`).toBeLessThanOrEqual(found.visibleRight + 0.5)
    expect.soft(found.icon.top, `${where}: icon top`).toBeGreaterThanOrEqual(found.pill.top - 0.5)
    expect.soft(found.icon.bottom, `${where}: icon bottom`).toBeLessThanOrEqual(found.pill.bottom + 0.5)
    expect.soft(found.icon.right, `${where}: icon stays before the label`).toBeLessThanOrEqual(found.label.left + 0.5)
  }
  const center = ((found.icon?.left ?? found.label.left) + found.label.right) / 2
  expect.soft(Math.abs(center - (found.pill.left + found.visibleRight) / 2), `${where}: icon and label are centred`).toBeLessThanOrEqual(2)
}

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
  const offToggle = page.getByTestId('notifications.device.enable')
  await expect(offToggle).toHaveRole('button')
  await expect(offToggle).toHaveAttribute('aria-pressed', 'false')
  await expect(offToggle).toHaveAccessibleName(`${en.notifications.device.label}: ${en.notifications.device.enable}`)
  await expect(offToggle.locator('.label-off')).toHaveCSS('opacity', '1')
  await expectAccessible(page, 'Notifications, off on this device')

  await page.getByTestId('notifications.device.enable').click()
  await expect(page.getByTestId('notifications.device')).toHaveAttribute('data-state', 'on')
  const onToggle = page.getByTestId('notifications.device.disable')
  await expect(onToggle).toHaveAttribute('aria-pressed', 'true')
  await expect(onToggle).toHaveAccessibleName(`${en.notifications.device.label}: ${en.notifications.device.enabled}`)
  await expect(onToggle.locator('.label-on')).toHaveCSS('opacity', '1')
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
  await expect(page.getByTestId('notifications.device.enable')).toHaveAttribute('aria-pressed', 'false')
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
  await expect(page.getByTestId('notifications.device.disable')).toHaveCount(0)
  expect(await asked(page)).toEqual({ asked: 0, subscribed: 0 })
})

test('a blocked browser says so in the browser settings and offers no enable button', async ({ page }) => {
  await pushBrowser(page, { permission: 'denied' })
  await signedIn(page)
  await goto(page, '/profile/notifications')
  await expect(page.getByTestId('notifications.device')).toHaveAttribute('data-state', 'blocked')
  await expect(page.getByTestId('notifications.device.note')).toHaveText(en.notifications.device.note.blocked)
  await expect(page.getByTestId('notifications.device.enable')).toHaveCount(0)
  await expect(page.getByTestId('notifications.device.disable')).toHaveCount(0)
  expect(await asked(page)).toEqual({ asked: 0, subscribed: 0 })
  // Returning to the foreground with the same denied permission keeps blocked; it must not fall back to Enable.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(page.getByTestId('notifications.device')).toHaveAttribute('data-state', 'blocked')
  await expect(page.getByTestId('notifications.device.enable')).toHaveCount(0)
  await expect(page.getByTestId('notifications.device.disable')).toHaveCount(0)
  // Once the permission is allowed (browser or Android Settings) and the app returns, it re-checks.
  await page.evaluate(() => {
    localStorage.setItem('fake-push.permission', 'granted')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(page.getByTestId('notifications.device')).toHaveAttribute('data-state', 'off')
  await expect(page.getByTestId('notifications.device.enable')).toHaveCount(1)
  await expect(page.getByTestId('notifications.device.enable')).toHaveAttribute('aria-pressed', 'false')
  expect(await asked(page)).toEqual({ asked: 0, subscribed: 0 })
})

test('a browser without Web Push says so in the note and offers no toggle', async ({ page }) => {
  await pushBrowser(page, { supported: false })
  await signedIn(page)
  await goto(page, '/profile/notifications')
  await expect(page.getByTestId('notifications.device')).toHaveAttribute('data-state', 'unsupported')
  await expect(page.getByTestId('notifications.device.note')).toHaveText(en.notifications.device.note.unsupported)
  await expect(page.getByTestId('notifications.device.enable')).toHaveCount(0)
  await expect(page.getByTestId('notifications.device.disable')).toHaveCount(0)
  expect(await asked(page)).toEqual({ asked: 0, subscribed: 0 })
})

test('the bell toggle is disabled while enabling and ignores taps until the request settles', async ({ page }) => {
  await pushBrowser(page)
  await signedIn(page)
  await goto(page, '/profile/notifications')
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  await page.route('**/rest/v1/rpc/save_push_subscription', async (route) => {
    await gate
    await route.continue()
  })
  await page.getByTestId('notifications.device.enable').click()
  const toggle = page.getByTestId('notifications.device.enable')
  await expect(toggle).toBeDisabled()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  expect(await asked(page)).toEqual({ asked: 1, subscribed: 1 })
  release()
  await expect(page.getByTestId('notifications.device')).toHaveAttribute('data-state', 'on')
  await expect(page.getByTestId('notifications.device.disable')).toBeEnabled()
  await expect(page.getByTestId('notifications.device.disable')).toHaveAttribute('aria-pressed', 'true')
})

test('with Reduce Motion the bell does not swing or show waves when turned on', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await pushBrowser(page)
  await signedIn(page)
  await goto(page, '/profile/notifications')
  await page.getByTestId('notifications.device.enable').click()
  const onToggle = page.getByTestId('notifications.device.disable')
  await expect(onToggle).toHaveAttribute('aria-pressed', 'true')
  await expect(onToggle.locator('.label-on')).toHaveCSS('opacity', '1')
  await expect(onToggle.locator('.label-off')).toHaveCSS('opacity', '0')
  const motion = await onToggle.evaluate((el) => {
    const glyph = el.querySelector('.glyph')
    const waves = [...el.querySelectorAll('.wave')]
    return {
      glyph: glyph ? glyph.getAnimations().length : -1,
      waves: waves.map((wave) => wave.getAnimations().length),
      glyphTransform: glyph ? getComputedStyle(glyph).transform : null,
    }
  })
  expect(motion).toEqual({ glyph: 0, waves: [0, 0], glyphTransform: 'none' })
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
  await expect(page.getByTestId('notifications.device.enable')).toContainText(de.notifications.device.enable)
  await expect(page.getByTestId('notifications.device.enable')).toHaveAccessibleName(`${de.notifications.device.label}: ${de.notifications.device.enable}`)
  await expectNoSideScroll(page, 'Notifications in German')
})

test('the device bell toggle fits at 320/360/390 px, 200% text, both themes and states', async ({ page }) => {
  test.setTimeout(120_000)
  const out = process.env.NOTIFICATIONS_SHOTS
  if (out) mkdirSync(out, { recursive: true })
  await pushBrowser(page)
  await page.addInitScript(() => {
    localStorage.setItem('libellus-locale', 'de')
    localStorage.setItem('libellus-theme', 'light')
  })
  await signedIn(page)
  await goto(page, '/profile/notifications')
  await expect(page.getByTestId('notifications.title')).toHaveText(de.notifications.title)
  await expect(page.getByTestId('notifications.device.enable')).toContainText(de.notifications.device.enable)
  const shots = async (id: 'notifications.device.enable' | 'notifications.device.disable', theme: string, width: number, scale: string) => {
    if (!out || (scale === '200%' && width !== 360)) return
    const state = id.endsWith('enable') ? 'enable' : 'disable'
    await page.getByTestId(id).screenshot({ path: join(out, `${state}-de-${theme}-${width}-${scale === '200%' ? '200' : '100'}.png`) })
    if (scale === '100%' && width === 360) await page.screenshot({ path: join(out, `notifications-de-${theme}-${width}.png`), fullPage: true })
  }
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme)
    for (const width of [390, 360, 320]) {
      await page.setViewportSize({ width, height: 844 })
      for (const scale of ['100%', '200%']) {
        await page.evaluate((value) => { document.documentElement.style.fontSize = value }, scale)
        await expectDeviceActionFits(page, 'notifications.device.enable', `enable ${theme} ${width}px ${scale}`, scale)
        if (scale === '100%' || (width === 360 && scale === '200%')) await expectNoSideScroll(page, `Notifications enable ${theme} ${width}px ${scale}`)
        await shots('notifications.device.enable', theme, width, scale)
      }
    }
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = '100%' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByTestId('notifications.device.enable').click()
  await expect(page.getByTestId('notifications.device')).toHaveAttribute('data-state', 'on')
  await expect(page.getByTestId('notifications.device.disable')).toContainText(de.notifications.device.enabled)
  await expect(page.getByTestId('notifications.device.disable')).toHaveAttribute('aria-pressed', 'true')
  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme)
    for (const width of [390, 360, 320]) {
      await page.setViewportSize({ width, height: 844 })
      for (const scale of ['100%', '200%']) {
        await page.evaluate((value) => { document.documentElement.style.fontSize = value }, scale)
        await expectDeviceActionFits(page, 'notifications.device.disable', `disable ${theme} ${width}px ${scale}`, scale)
        if (scale === '100%' || (width === 360 && scale === '200%')) await expectNoSideScroll(page, `Notifications disable ${theme} ${width}px ${scale}`)
        await shots('notifications.device.disable', theme, width, scale)
      }
    }
  }
})
