import { expect, type Page } from '@playwright/test'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { currentFeatureIntroId } from '../app/copy/featureIntro'
import { featureIntroSeenKey } from '../app/composables/useFeatureIntro'
import { createManualBooks } from '../app/data/manualBooks'
import { IMPORT_HINT_KEY } from '../app/utils/importHint'
import { INSTALL_HINT_KEY } from '../app/utils/installHint'
import { signUpMember, type TestMember } from '../tests/support/member'
import { runTitle, sql } from '../tests/support/stack'
import { test } from './fixtures'
import { handSession, sessionStorageInMemory, untilStill } from './support'

/**
 * The one-time "Good to know" intro on Home (components/shell/FeatureIntroSheet.vue, composables/useFeatureIntro.ts,
 * layouts/tabs.vue): only a fully set up member (at least one Book in her Library) whose account is at least a day
 * old sees it, once over Home, every close path marks it seen on the device and keeps it away after a reload, and
 * "Get me there" lands on Settings with the Daily reading goal row scrolled into view and flashing once (no
 * auto-opened goal sheet, no replay after a refresh). What's new is manual only: nothing opens it on Home, even
 * with the old device marker, and Settings → Version · What's new still opens it any time. Unlike the other
 * flows' `signedIn`, these members are not seeded as having seen the intro.
 */

// The marker earlier builds kept on the device to show What's new once after an update. Kept in the fixture only to
// prove the current build ignores it.
const LEGACY_WHATS_NEW_KEY = 'libellus:whatsNew'

async function backdateAccount(member: TestMember, kept: Map<string, string>) {
  const [row] = await sql<{ created_at: string }>(
    `update auth.users set created_at = now() - interval '2 days' where id = $1
     returning to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as created_at`,
    [member.id],
  )
  const createdAt = row!.created_at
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
  { oldAccount = true, withBook = true, whatsNewSeen, path = '/' }: { oldAccount?: boolean; withBook?: boolean; whatsNewSeen?: string; path?: string } = {},
) {
  await page.addInitScript((key) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, String(Date.now()))
  }, INSTALL_HINT_KEY)
  if (whatsNewSeen) await page.addInitScript(([key, version]) => localStorage.setItem(key!, version!), [LEGACY_WHATS_NEW_KEY, whatsNewSeen])
  const { kept, storage } = sessionStorageInMemory()
  const member = await signUpMember(storage)
  if (oldAccount) await backdateAccount(member, kept)
  if (withBook) await addBook(member)
  await page.addInitScript(
    ([key, id]) => localStorage.setItem(key!, JSON.stringify({ ...JSON.parse(localStorage.getItem(key!) ?? '{}'), [id!]: 'imported' })),
    [IMPORT_HINT_KEY, member.id],
  )
  await handSession(page, kept)
  await page.goto(path)
  return member
}

const seenKey = (memberId: string) => featureIntroSeenKey(currentFeatureIntroId, memberId)
const seenOnDevice = (page: Page, memberId: string) => page.evaluate((key) => localStorage.getItem(key), seenKey(memberId))

test('an eligible member (account ≥ 24 h, a Book in her Library) sees the intro once; closing it marks it seen and a reload stays quiet', async ({ page }) => {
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
  await expect.poll(() => seenOnDevice(page, member.id)).toBe('1')

  await untilStill(page)
  await page.reload()
  await expect(page.getByTestId('home.title')).toBeVisible()
  await expect(page.getByTestId('home.readingEmpty')).toBeVisible()
  await expect(page.getByTestId('home.emptyTitle')).toHaveCount(0)
  await expect(page.getByTestId('featureIntro')).toHaveCount(0)
})

test('Escape dismisses the intro and marks it seen', async ({ page }) => {
  const member = await freshMember(page)
  await expect(page.getByTestId('featureIntro')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('featureIntro')).toHaveCount(0)
  await expect.poll(() => seenOnDevice(page, member.id)).toBe('1')
})

test('a tap on the dimmed scrim dismisses the intro and marks it seen', async ({ page }) => {
  const member = await freshMember(page)
  await expect(page.getByTestId('featureIntro')).toBeVisible()
  await page.getByTestId('featureIntro.scrim').click({ position: { x: 8, y: 8 } })
  await expect(page.getByTestId('featureIntro')).toHaveCount(0)
  await expect.poll(() => seenOnDevice(page, member.id)).toBe('1')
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
  const box = await row.evaluate((el) => ({ scrollY: window.scrollY }))
  expect(box.scrollY).toBeGreaterThan(0)

  // The flash has a visible end, and the row's own action is still the only way into the goal sheet.
  await expect(row).not.toHaveAttribute('data-highlighted', 'true', { timeout: 7000 })
  await expect(page.getByTestId('profile.readingGoal')).toBeEnabled()
  await expect.poll(() => seenOnDevice(page, member.id)).toBe('1')

  // Back still goes where she came from (Home), and the intro does not return there.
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
