import { expect, type Page } from '@playwright/test'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { featureIntroIds } from '../app/copy/featureIntro'
import { featureIntroSeenKey } from '../app/composables/useFeatureIntro'
import { createManualBooks } from '../app/data/manualBooks'
import { IMPORT_HINT_KEY } from '../app/utils/importHint'
import { INSTALL_HINT_KEY } from '../app/utils/installHint'
import { signUpMember, type TestMember } from '../tests/support/member'
import { runTitle, sql } from '../tests/support/stack'
import { test } from './fixtures'
import { expectAccessible, expectNoSideScroll, handSession, sessionStorageInMemory, untilStill } from './support'


/**
 * The one-time "Good to know" intros on Home (components/shell/FeatureIntroSheet.vue, copy/featureIntro.ts, composables/useFeatureIntro.ts, layouts/tabs.vue): only a fully set up member (at least one Book in her Library) whose account is at least a day old sees them. Home queues the reading-stats intro first, Customization second, the Friends page release third and the Notifications release last (only while its rollout allows the member), one at a time and never chaining two in one visit; a reload shows the next unseen intro once.
 * Every close path marks that intro seen on the device and keeps it away after a reload; the stats action lands on Settings with the Daily reading goal row in view, the Customization action opens /profile/customization, the Friends action opens /friends and the Notifications action opens /profile/notifications (the intro itself never asks for browser permission). What's new is manual only: nothing opens it on Home, even with the old device marker, and Settings → Version · What's new still opens it any time. Unlike the other flows' `signedIn`, these members are only seeded with the specific intro markers a test asks for.
 */

// The marker earlier builds kept on the device to show What's new once after an update. Kept in the fixture only to
// prove the current build ignores it.
const LEGACY_WHATS_NEW_KEY = 'libellus:whatsNew'

type IntroKey = keyof typeof featureIntroIds

async function backdateAccount(member: TestMember, kept: Map<string, string>) {
  const [row] = await sql<{ created_at: string }>(
    `update auth.users set created_at = now() - interval '2 days' where id = $1
     returning to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as created_at`,
    [member.id],
  )
  const createdAt = row?.created_at
  let updated = 0
  for (const [key, value] of kept) {
    let stored: unknown
    try {
      stored = JSON.parse(value)
    } catch {
      continue
    }
    const user = (stored as { user?: { id?: string; created_at?: string } } | null)?.user
    if (user?.id !== member.id) continue
    user.created_at = createdAt
    kept.set(key, JSON.stringify(stored))
    updated++
  }
  if (!updated) throw new Error('Fixture failed: no stored session to backdate')
}

async function addBook(member: TestMember) {
  const added = await createManualBooks(member.client).addManualBook({
    title: runTitle('Good to know book'),
    author: 'Ada Reader',
  })
  if (added.error || !added.data) throw new Error(`Fixture failed: ${String(added.error)}`)
}

async function freshMember(
  page: Page,
  {
    oldAccount = true,
    withBook = true,
    whatsNewSeen,
    path = '/',
    seenIntros = [],
  }: { oldAccount?: boolean; withBook?: boolean; whatsNewSeen?: string; path?: string; seenIntros?: IntroKey[] } = {},
) {
  await page.addInitScript((key) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, String(Date.now()))
  }, INSTALL_HINT_KEY)
  if (whatsNewSeen) await page.addInitScript(([key, version]: [string, string]) => localStorage.setItem(key, version), [LEGACY_WHATS_NEW_KEY, whatsNewSeen])
  const { kept, storage } = sessionStorageInMemory()
  const member = await signUpMember(storage)
  if (oldAccount) await backdateAccount(member, kept)
  if (withBook) await addBook(member)
  await page.addInitScript(
    ([key, id]: [string, string]) => localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? '{}'), [id]: 'imported' })),
    [IMPORT_HINT_KEY, member.id],
  )
  if (seenIntros.length) {
    const keys = seenIntros.map((key) => featureIntroSeenKey(featureIntroIds[key], member.id))
    await page.addInitScript((list) => {
      for (const key of list) localStorage.setItem(key, '1')
    }, keys)
  }
  await handSession(page, kept)
  await page.goto(path)
  return member
}

const seenKey = (introKey: IntroKey, memberId: string) => featureIntroSeenKey(featureIntroIds[introKey], memberId)
const seenOnDevice = (page: Page, introKey: IntroKey, memberId: string) =>
  page.evaluate((key) => localStorage.getItem(key), seenKey(introKey, memberId))


/** Rewrites the build's public notifications rollout before the app starts (the static build bakes `all`). */
async function forceNotificationsRollout(page: Page, rollout: 'off' | 'owner' | 'all') {
  await page.addInitScript((value) => {
    let payload: { config?: unknown } | undefined
    Object.defineProperty(window, '__NUXT__', {
      configurable: true,
      enumerable: true,
      get: () => payload,
      set: (next: { config?: unknown }) => {
        payload = next
        if (!next || typeof next !== 'object') return
        let configValue: unknown
        Object.defineProperty(next, 'config', {
          configurable: true,
          enumerable: true,
          get: () => configValue,
          set: (config: { public?: Record<string, unknown> } | undefined) => {
            if (config?.public) config.public.notifications = value
            configValue = config
          },
        })
      },
    })
  }, rollout)
}
test('an eligible member sees the reading-stats intro first; closing it marks it seen, and each next launch shows the next unseen intro once', async ({ page }) => {
  const member = await freshMember(page)
  const sheet = page.getByTestId('featureIntro')
  await expect(sheet).toBeVisible()
  await expect(sheet).toHaveAttribute('role', 'dialog')
  await expect(sheet).toHaveAttribute('aria-modal', 'true')
  await expect(page.getByTestId('featureIntro.scrim')).toHaveCount(1)
  await expect(page.getByTestId('featureIntro.grabber')).toBeVisible()
  await expect(page.getByTestId('featureIntro.eyebrow')).toHaveText(en.featureIntro.eyebrow)
  const title = page.getByTestId('featureIntro.title')
  await expect(title).toHaveText(en.featureIntro.title)
  await expect(title).toBeFocused()
  expect(await title.evaluate((el) => getComputedStyle(el).fontFamily)).toContain('Newsreader')
  await expect(page.getByTestId('featureIntro.close')).toHaveAttribute('aria-label', en.featureIntro.close)
  await expect(page.getByTestId('featureIntro.tips').getByTestId('featureIntro.tip')).toHaveCount(2)
  await expect(page.getByTestId('featureIntro.tipTitle')).toHaveText([en.featureIntro.tips.stats.title, en.featureIntro.tips.goal.title])
  await expect(page.getByTestId('featureIntro.tipText')).toHaveText([en.featureIntro.tips.stats.text, en.featureIntro.tips.goal.text])
  await expect(page.getByTestId('featureIntro.tip').nth(0).getByTestId('featureIntro.art')).toHaveAttribute('data-art', 'reading-stats')
  await expect(page.getByTestId('featureIntro.tip').nth(1).getByTestId('featureIntro.art')).toHaveAttribute('data-art', 'reading-goal')
  await expect(page.getByTestId('featureIntro.artDrawing')).toHaveCount(2)
  await expect(page.getByTestId('featureIntro.action')).toHaveText(en.featureIntro.action)

  await page.getByTestId('featureIntro.close').click()
  await expect(sheet).toHaveCount(0)
  await expect.poll(() => seenOnDevice(page, 'homeReadingStatsGoal', member.id)).toBe('1')
  await expect.poll(() => seenOnDevice(page, 'homeCustomization', member.id)).toBeNull()

  // The next unseen intro waits for the next launch; it never chains in the same visit.
  await untilStill(page)
  await expect(page.getByTestId('featureIntro')).toHaveCount(0)
  await page.reload()
  await expect(page.getByTestId('home.title')).toBeVisible()
  await expect(page.getByTestId('featureIntro')).toBeVisible()
  await expect(page.getByTestId('featureIntro.eyebrow')).toHaveText(en.featureIntro.customization.eyebrow)
  await expect(page.getByTestId('featureIntro.title')).toHaveText(en.featureIntro.customization.title)
  await expect(page.getByTestId('featureIntro.close')).toHaveAttribute('aria-label', en.featureIntro.customization.close)
  await expect(page.getByTestId('featureIntro.tip')).toHaveCount(2)
  await expect(page.getByTestId('featureIntro.tipTitle')).toHaveText([
    en.featureIntro.customization.tips.look.title,
    en.featureIntro.customization.tips.reading.title,
  ])
  await expect(page.getByTestId('featureIntro.tipText')).toHaveText([
    en.featureIntro.customization.tips.look.text,
    en.featureIntro.customization.tips.reading.text,
  ])
  await expect(page.getByTestId('featureIntro.tip').nth(0).getByTestId('featureIntro.art')).toHaveAttribute('data-art', 'accent-glass')
  await expect(page.getByTestId('featureIntro.tip').nth(1).getByTestId('featureIntro.art')).toHaveAttribute('data-art', 'reading-cards-titles')
  await expect(page.getByTestId('featureIntro.artDrawing')).toHaveCount(2)
  await expect(page.getByTestId('featureIntro.action')).toHaveText(en.featureIntro.customization.action)

  await page.getByTestId('featureIntro.close').click()
  await expect(page.getByTestId('featureIntro')).toHaveCount(0)
  await expect.poll(() => seenOnDevice(page, 'homeCustomization', member.id)).toBe('1')
  await expect.poll(() => seenOnDevice(page, 'friendsPage', member.id)).toBeNull()
  await untilStill(page)
  await page.reload()
  await expect(page.getByTestId('home.title')).toBeVisible()
  const friendsIntro = page.getByTestId('featureIntro')
  await expect(friendsIntro).toBeVisible()
  await expect(page.getByTestId('featureIntro.eyebrow')).toHaveText(en.featureIntro.friends.eyebrow)
  await expect(page.getByTestId('featureIntro.title')).toHaveText(en.featureIntro.friends.title)
  await expect(page.getByTestId('featureIntro.close')).toHaveAttribute('aria-label', en.featureIntro.friends.close)
  await expect(page.getByTestId('featureIntro.tip')).toHaveCount(3)
  await expect(page.getByTestId('featureIntro.tipTitle')).toHaveText([
    en.featureIntro.friends.tips.progress.title,
    en.featureIntro.friends.tips.week.title,
    en.featureIntro.friends.tips.discover.title,
  ])
  await expect(page.getByTestId('featureIntro.tipText')).toHaveText([
    en.featureIntro.friends.tips.progress.text,
    en.featureIntro.friends.tips.week.text,
    en.featureIntro.friends.tips.discover.text,
  ])
  await expect(page.getByTestId('featureIntro.tip').nth(0).getByTestId('featureIntro.art')).toHaveAttribute('data-art', 'friends-reading')
  await expect(page.getByTestId('featureIntro.tip').nth(1).getByTestId('featureIntro.art')).toHaveAttribute('data-art', 'friends-week')
  await expect(page.getByTestId('featureIntro.tip').nth(2).getByTestId('featureIntro.art')).toHaveAttribute('data-art', 'friends-follows')
  await expect(page.getByTestId('featureIntro.artDrawing')).toHaveCount(3)
  await expect(page.getByTestId('featureIntro.action')).toHaveText(en.featureIntro.friends.action)
  await page.getByTestId('featureIntro.close').click()
  await expect(friendsIntro).toHaveCount(0)
  await expect.poll(() => seenOnDevice(page, 'friendsPage', member.id)).toBe('1')
  await untilStill(page)
  await page.reload()
  await expect(page.getByTestId('home.title')).toBeVisible()
  const notificationsIntro = page.getByTestId('featureIntro')
  await expect(notificationsIntro).toBeVisible()
  await expect(page.getByTestId('featureIntro.eyebrow')).toHaveText(en.featureIntro.notifications.eyebrow)
  await expect(page.getByTestId('featureIntro.title')).toHaveText(en.featureIntro.notifications.title)
  await expect(page.getByTestId('featureIntro.close')).toHaveAttribute('aria-label', en.featureIntro.notifications.close)
  await expect(page.getByTestId('featureIntro.tips').getByTestId('featureIntro.tip')).toHaveCount(2)
  await expect(page.getByTestId('featureIntro.tipTitle')).toHaveText([
    en.featureIntro.notifications.tips.device.title,
    en.featureIntro.notifications.tips.choices.title,
  ])
  await expect(page.getByTestId('featureIntro.tipText')).toHaveText([
    en.featureIntro.notifications.tips.device.text,
    en.featureIntro.notifications.tips.choices.text,
  ])
  await expect(page.getByTestId('featureIntro.tip').nth(0).getByTestId('featureIntro.art')).toHaveAttribute('data-art', 'notifications-bell')
  await expect(page.getByTestId('featureIntro.tip').nth(1).getByTestId('featureIntro.art')).toHaveAttribute('data-art', 'notifications-toggles')
  await expect(page.getByTestId('featureIntro.artDrawing')).toHaveCount(2)
  await expect(page.getByTestId('featureIntro.action')).toHaveText(en.featureIntro.notifications.action)
  await page.getByTestId('featureIntro.close').click()
  await expect(notificationsIntro).toHaveCount(0)
  await expect.poll(() => seenOnDevice(page, 'notifications', member.id)).toBe('1')
  await untilStill(page)
  await page.reload()
  await expect(page.getByTestId('home.title')).toBeVisible()
  await expect(page.getByTestId('home.readingEmpty')).toBeVisible()
  await expect(page.getByTestId('home.emptyTitle')).toHaveCount(0)
  await expect(page.getByTestId('featureIntro')).toHaveCount(0)
})

test('Escape dismisses the intro and marks only that intro seen', async ({ page }) => {
  const member = await freshMember(page)
  await expect(page.getByTestId('featureIntro')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('featureIntro')).toHaveCount(0)
  await expect.poll(() => seenOnDevice(page, 'homeReadingStatsGoal', member.id)).toBe('1')
  await expect.poll(() => seenOnDevice(page, 'homeCustomization', member.id)).toBeNull()
  await expect.poll(() => seenOnDevice(page, 'friendsPage', member.id)).toBeNull()
  await expect.poll(() => seenOnDevice(page, 'notifications', member.id)).toBeNull()
})

test('a tap on the dimmed scrim dismisses the intro and marks only that intro seen', async ({ page }) => {
  const member = await freshMember(page)
  await expect(page.getByTestId('featureIntro')).toBeVisible()
  await page.getByTestId('featureIntro.scrim').click({ position: { x: 8, y: 8 } })
  await expect(page.getByTestId('featureIntro')).toHaveCount(0)
  await expect.poll(() => seenOnDevice(page, 'homeReadingStatsGoal', member.id)).toBe('1')
  await expect.poll(() => seenOnDevice(page, 'homeCustomization', member.id)).toBeNull()
  await expect.poll(() => seenOnDevice(page, 'friendsPage', member.id)).toBeNull()
  await expect.poll(() => seenOnDevice(page, 'notifications', member.id)).toBeNull()
})

test('Get me there lands on Settings, scrolls the daily goal row to the centre and flashes it once, without opening it', async ({ page }) => {
  const member = await freshMember(page)
  await expect(page.getByTestId('featureIntro')).toBeVisible()
  await page.getByTestId('featureIntro.action').click()

  await expect(page).toHaveURL(/\/profile\/settings/)
  await expect(page.getByTestId('settings.title')).toBeVisible()
  const row = page.getByTestId('profile.readingGoal')
  await expect(row).toBeVisible()
  await expect(row).toHaveAttribute('data-highlighted', 'true')
  await expect.poll(() => new URL(page.url()).search).toBe('')
  await expect(page.getByTestId('readingGoal.input')).toHaveCount(0)
  await expect(page.getByTestId('readingGoal')).toBeHidden()

  // The row stands in view, near the middle of the screen (after the page's own landing scroll has settled).
  await untilStill(page)
  await expect
    .poll(async () =>
      row.evaluate((el) => {
        const rect = el.getBoundingClientRect()
        const center = (rect.top + rect.bottom) / 2
        return rect.top >= 0 && rect.bottom <= window.innerHeight && Math.abs(center - window.innerHeight / 2) < 150
      }),
    )
    .toBe(true)
  const box = await row.evaluate((_el) => ({ scrollY: window.scrollY }))
  expect(box.scrollY).toBeGreaterThan(0)

  // The flash has a visible end, and the row's own action is still the only way into the goal sheet.
  await expect(row).not.toHaveAttribute('data-highlighted', 'true', { timeout: 7000 })
  await expect(page.getByTestId('profile.readingGoal')).toBeEnabled()
  await expect.poll(() => seenOnDevice(page, 'homeReadingStatsGoal', member.id)).toBe('1')

  // Back still goes where she came from (Home), and no intro chains in that visit.
  await page.getByTestId('settings.back').click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByTestId('home.title')).toBeVisible()
  await expect(page.getByTestId('featureIntro')).toHaveCount(0)

  // A refresh on Settings does not replay the landing.
  await page.goto('/profile/settings')
  await expect(page.getByTestId('settings.title')).toBeVisible()
  await expect(page.getByTestId('profile.readingGoal')).toBeVisible()
  await untilStill(page)
  await page.reload()
  await expect(page.getByTestId('settings.title')).toBeVisible()
  await expect(page.getByTestId('profile.readingGoal')).toBeVisible()
  await expect(page.getByTestId('profile.readingGoal')).not.toHaveAttribute('data-highlighted', 'true')
  await expect(page).toHaveURL(/\/profile\/settings\/?$/)
})

test('the Customization intro appears when the reading-stats intro is already seen, and Get me there opens /profile/customization', async ({ page }) => {
  const member = await freshMember(page, { seenIntros: ['homeReadingStatsGoal', 'friendsPage', 'notifications'] })
  const sheet = page.getByTestId('featureIntro')
  await expect(sheet).toBeVisible()
  await expect(page.getByTestId('featureIntro.eyebrow')).toHaveText(en.featureIntro.customization.eyebrow)
  await expect(page.getByTestId('featureIntro.title')).toBeFocused()
  await expect(page.getByTestId('featureIntro.tips').getByTestId('featureIntro.tip')).toHaveCount(2)
  await expect(page.getByTestId('featureIntro.action')).toBeVisible()
  await expect(page.getByTestId('featureIntro.action')).toHaveText(en.featureIntro.customization.action)

  await page.getByTestId('featureIntro.action').click()
  await expect(page).toHaveURL(/\/profile\/customization\/?$/)
  await expect(page.getByTestId('customization.title')).toHaveText(en.customization.title)
  await expect(sheet).toHaveCount(0)
  await expect.poll(() => seenOnDevice(page, 'homeCustomization', member.id)).toBe('1')

  await page.reload()
  await expect(page.getByTestId('customization.title')).toBeVisible()
  await expect(page.getByTestId('featureIntro')).toHaveCount(0)
  await page.goto('/')
  await expect(page.getByTestId('home.title')).toBeVisible()
  await expect(page.getByTestId('featureIntro')).toHaveCount(0)
})

test('the Friends intro appears automatically on Home after the older intros, and See your friends opens /friends and marks it seen once', async ({ page }) => {
  const member = await freshMember(page, { seenIntros: ['homeReadingStatsGoal', 'homeCustomization', 'notifications'] })
  const sheet = page.getByTestId('featureIntro')
  await expect(sheet).toBeVisible()
  await expect(page.getByTestId('featureIntro.eyebrow')).toHaveText(en.featureIntro.friends.eyebrow)
  const title = page.getByTestId('featureIntro.title')
  await expect(title).toHaveText(en.featureIntro.friends.title)
  await expect(title).toBeFocused()
  await expect(page.getByTestId('featureIntro.close')).toHaveAttribute('aria-label', en.featureIntro.friends.close)
  await expect(page.getByTestId('featureIntro.tips').getByTestId('featureIntro.tip')).toHaveCount(3)
  await expect(page.getByTestId('featureIntro.tipTitle')).toHaveText([
    en.featureIntro.friends.tips.progress.title,
    en.featureIntro.friends.tips.week.title,
    en.featureIntro.friends.tips.discover.title,
  ])
  await expect(page.getByTestId('featureIntro.tipText')).toHaveText([
    en.featureIntro.friends.tips.progress.text,
    en.featureIntro.friends.tips.week.text,
    en.featureIntro.friends.tips.discover.text,
  ])
  await expect(page.getByTestId('featureIntro.tip').nth(0).getByTestId('featureIntro.art')).toHaveAttribute('data-art', 'friends-reading')
  await expect(page.getByTestId('featureIntro.tip').nth(1).getByTestId('featureIntro.art')).toHaveAttribute('data-art', 'friends-week')
  await expect(page.getByTestId('featureIntro.tip').nth(2).getByTestId('featureIntro.art')).toHaveAttribute('data-art', 'friends-follows')
  await expect(page.getByTestId('featureIntro.artDrawing')).toHaveCount(3)
  await expect(page.getByTestId('featureIntro.artFallback')).toHaveCount(0)
  await expect(page.getByTestId('featureIntro.action')).toHaveText(en.featureIntro.friends.action)
  await expect.poll(() => seenOnDevice(page, 'friendsPage', member.id)).toBeNull()

  await page.getByTestId('featureIntro.action').click()
  await expect(page).toHaveURL(/\/friends\/?$/)
  await expect(page.getByTestId('friends.title')).toHaveText(en.friends.title)
  await expect(sheet).toHaveCount(0)
  await expect.poll(() => seenOnDevice(page, 'friendsPage', member.id)).toBe('1')

  await page.reload()
  await expect(page.getByTestId('friends.title')).toBeVisible()
  await expect(page.getByTestId('featureIntro')).toHaveCount(0)
  await page.goto('/')
  await expect(page.getByTestId('home.title')).toBeVisible()
  await expect(page.getByTestId('featureIntro')).toHaveCount(0)
})

test('the Notifications intro opens Notifications on its action and marks itself seen once', async ({ page }) => {
  const member = await freshMember(page, { seenIntros: ['homeReadingStatsGoal', 'homeCustomization', 'friendsPage'] })
  const sheet = page.getByTestId('featureIntro')
  await expect(sheet).toBeVisible()
  await expect(page.getByTestId('featureIntro.eyebrow')).toHaveText(en.featureIntro.notifications.eyebrow)
  const title = page.getByTestId('featureIntro.title')
  await expect(title).toHaveText(en.featureIntro.notifications.title)
  await expect(title).toBeFocused()
  await expect(page.getByTestId('featureIntro.close')).toHaveAttribute('aria-label', en.featureIntro.notifications.close)
  await expect(page.getByTestId('featureIntro.tips').getByTestId('featureIntro.tip')).toHaveCount(2)
  await expect(page.getByTestId('featureIntro.tipTitle')).toHaveText([
    en.featureIntro.notifications.tips.device.title,
    en.featureIntro.notifications.tips.choices.title,
  ])
  await expect(page.getByTestId('featureIntro.tipText')).toHaveText([
    en.featureIntro.notifications.tips.device.text,
    en.featureIntro.notifications.tips.choices.text,
  ])
  await expect(page.getByTestId('featureIntro.tip').nth(0).getByTestId('featureIntro.art')).toHaveAttribute('data-art', 'notifications-bell')
  await expect(page.getByTestId('featureIntro.tip').nth(1).getByTestId('featureIntro.art')).toHaveAttribute('data-art', 'notifications-toggles')
  await expect(page.getByTestId('featureIntro.artDrawing')).toHaveCount(2)
  await expect(page.getByTestId('featureIntro.artFallback')).toHaveCount(0)
  await expect(page.getByTestId('featureIntro.action')).toHaveText(en.featureIntro.notifications.action)
  await expect.poll(() => seenOnDevice(page, 'notifications', member.id)).toBeNull()

  await page.getByTestId('featureIntro.action').click()
  await expect(page).toHaveURL(/\/profile\/notifications\/?$/)
  await expect(page.getByTestId('notifications.title')).toHaveText(en.notifications.title)
  await expect(sheet).toHaveCount(0)
  await expect.poll(() => seenOnDevice(page, 'notifications', member.id)).toBe('1')

  await page.reload()
  await expect(page.getByTestId('notifications.title')).toBeVisible()
  await expect(page.getByTestId('featureIntro')).toHaveCount(0)
  await page.goto('/')
  await expect(page.getByTestId('home.title')).toBeVisible()
  await expect(page.getByTestId('featureIntro')).toHaveCount(0)
})

test('the Notifications intro stays hidden when the rollout is off', async ({ page }) => {
  await forceNotificationsRollout(page, 'off')
  await freshMember(page, { seenIntros: ['homeReadingStatsGoal', 'homeCustomization', 'friendsPage'] })
  await expect(page.getByTestId('home.title')).toBeVisible()
  await untilStill(page)
  await expect(page.getByTestId('featureIntro')).toHaveCount(0)
})

test('the Notifications intro stays hidden for a non-owner when the rollout is owner-only', async ({ page }) => {
  await forceNotificationsRollout(page, 'owner')
  await freshMember(page, { seenIntros: ['homeReadingStatsGoal', 'homeCustomization', 'friendsPage'] })
  await expect(page.getByTestId('home.title')).toBeVisible()
  await untilStill(page)
  await expect(page.getByTestId('featureIntro')).toHaveCount(0)
})

test.describe('the Customization intro on a 390 × 844 dark phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' })

  test('fits without sideways overflow, keeps its action in view and passes the accessibility scan', async ({ page }) => {
    await freshMember(page, { seenIntros: ['homeReadingStatsGoal'] })
    const sheet = page.getByTestId('featureIntro')
    await expect(sheet).toBeVisible()
    await expect(page.getByTestId('featureIntro.tip')).toHaveCount(2)
    await untilStill(page)

    const sheetBox = await sheet.boundingBox()
    expect(sheetBox?.width).toBeLessThanOrEqual(390)
    const actionBox = await page.getByTestId('featureIntro.action').boundingBox()
    expect(actionBox?.y + actionBox?.height).toBeLessThanOrEqual(844)
    await expectNoSideScroll(page, 'the Customization feature intro')
    await expectAccessible(page, 'the Customization feature intro')

    // Large text (200%) reflows inside the sheet and keeps the action reachable by scrolling.
    const art = page.getByTestId('featureIntro.art').first()
    const artBox = await art.boundingBox()
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%'
    })
    await expectNoSideScroll(page, 'the Customization feature intro at 200% text')
    // The illustrations stay at their drawn size so the larger copy gets the extra space.
    expect((await art.boundingBox())?.width).toBe(artBox?.width)
    await page.getByTestId('featureIntro.action').scrollIntoViewIfNeeded()
    await expect(page.getByTestId('featureIntro.action')).toBeVisible()
  })
})

test('a new account (< 24 h) sees no tips sheet on Home, even with a Book and an old What’s new marker; What’s new never opens by itself', async ({ page }) => {
  await freshMember(page, { oldAccount: false, withBook: true, whatsNewSeen: '0.0.0' })
  await expect(page.getByTestId('home.title')).toBeVisible()
  await expect(page.getByTestId('home.readingEmpty')).toBeVisible()
  await untilStill(page)
  await expect(page.getByTestId('featureIntro')).toHaveCount(0)
  await expect(page.getByTestId('whatsNew')).toHaveCount(0)
  await expect(page.locator('[role="dialog"][aria-modal="true"]')).toHaveCount(0)
})

test('an account ≥ 24 h with an empty Library sees no tips sheet on Home', async ({ page }) => {
  await freshMember(page, { oldAccount: true, withBook: false })
  await expect(page.getByTestId('home.title')).toBeVisible()
  await expect(page.getByTestId('home.emptyTitle')).toBeVisible()
  await untilStill(page)
  await expect(page.getByTestId('featureIntro')).toHaveCount(0)
  await expect(page.getByTestId('whatsNew')).toHaveCount(0)
  await expect(page.locator('[role="dialog"][aria-modal="true"]')).toHaveCount(0)
})

test('What’s new never auto-opens on Home, even with an old marker; Settings → Version · What’s new opens it any time with one dialog', async ({ page }) => {
  await freshMember(page, { whatsNewSeen: '0.0.0' })
  const whatsNew = page.getByTestId('whatsNew')
  const featureIntro = page.getByTestId('featureIntro')
  const dialogs = page.locator('[role="dialog"][aria-modal="true"]')

  await expect(featureIntro).toBeVisible()
  await expect(whatsNew).toHaveCount(0)
  await expect(dialogs).toHaveCount(1)
  await untilStill(page)

  await page.getByTestId('featureIntro.close').click()
  await expect(featureIntro).toHaveCount(0)
  await expect(whatsNew).toHaveCount(0)
  await expect(dialogs).toHaveCount(0)

  await page.goto('/profile/settings')
  await expect(page.getByTestId('settings.title')).toBeVisible()
  const whatsNewButton = page.getByTestId('profile.whatsNew')
  await expect(whatsNewButton).toBeVisible()
  await whatsNewButton.click()
  await expect(whatsNew).toBeVisible()
  await expect(page.getByTestId('whatsNew.version')).toContainText(/\d+\.\d+\.\d+/)
  await expect(featureIntro).toHaveCount(0)
  await expect(dialogs).toHaveCount(1)
  await page.getByTestId('whatsNew.action').click()
  await expect(whatsNew).toBeHidden()
  await expect(dialogs).toHaveCount(0)
})

test('a launch shortcut with a route query does not open the intro over it', async ({ page }) => {
  await freshMember(page, { path: '/?search=1' })
  await expect(page.getByTestId('search.query')).toBeVisible()
  await expect(page.getByTestId('home.readingEmpty')).toBeVisible()
  await expect(page.getByTestId('featureIntro')).toHaveCount(0)
})
