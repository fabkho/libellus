import { expect, type Page } from '@playwright/test'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { currentFeatureIntroId } from '../app/copy/featureIntro'
import { featureIntroSeenKey } from '../app/composables/useFeatureIntro'
import { IMPORT_HINT_KEY } from '../app/utils/importHint'
import { INSTALL_HINT_KEY } from '../app/utils/installHint'
import { signUpMember } from '../tests/support/member'
import { WHATS_NEW_KEY } from '../app/utils/changelog'
import { test } from './fixtures'
import { handSession, sessionStorageInMemory, untilStill } from './support'

/**
 * The one-time "Good to know" intro on Home (components/shell/FeatureIntroSheet.vue, composables/useFeatureIntro.ts,
 * layouts/tabs.vue): a fresh member sees it once over Home, every close path marks it seen on the device and keeps
 * it away after a reload, and "Get me there" lands on Settings with the Daily reading goal row scrolled into view and
 * flashing once (no auto-opened goal sheet, no replay after a refresh). Unlike the other flows' `signedIn`, these
 * members are not seeded as having seen it.
 */
async function freshMember(page: Page, { whatsNewSeen }: { whatsNewSeen?: string } = {}) {
  await page.addInitScript((key) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, String(Date.now()))
  }, INSTALL_HINT_KEY)
  if (whatsNewSeen) await page.addInitScript(([key, version]) => localStorage.setItem(key!, version!), [WHATS_NEW_KEY, whatsNewSeen])
  const { kept, storage } = sessionStorageInMemory()
  const member = await signUpMember(storage)
  await page.addInitScript(
    ([key, id]) => localStorage.setItem(key!, JSON.stringify({ ...JSON.parse(localStorage.getItem(key!) ?? '{}'), [id!]: 'imported' })),
    [IMPORT_HINT_KEY, member.id],
  )
  await handSession(page, kept)
  await page.goto('/')
  return member
}

const seenKey = (memberId: string) => featureIntroSeenKey(currentFeatureIntroId, memberId)
const seenOnDevice = (page: Page, memberId: string) => page.evaluate((key) => localStorage.getItem(key), seenKey(memberId))

test('a fresh member sees the intro once, with both illustrated tips; closing it marks it seen and a reload stays quiet', async ({ page }) => {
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
  await expect(page.getByTestId('home.emptyTitle')).toBeVisible()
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

test('the intro waits while What’s New is open, never shows both sheets at once', async ({ page }) => {
  // Use the build's own release, whatever the repository's CHANGELOG holds. A device that last saw an older
  // release gets What's New by itself on Home only when that release has something New or Changed; that is the
  // one time the two sheets can meet on Home. No chunk is rewritten for this.
  await freshMember(page, { whatsNewSeen: '0.0.0' })
  const whatsNew = page.getByTestId('whatsNew')
  const featureIntro = page.getByTestId('featureIntro')
  const dialogs = page.locator('[role="dialog"][aria-modal="true"]')
  await expect(page.getByTestId('home.title')).toBeVisible()
  await expect(dialogs).toHaveCount(1)
  await untilStill(page)

  if (await whatsNew.count()) {
    await expect(whatsNew).toBeVisible()
    await expect(page.getByTestId('whatsNew.version')).toContainText(/\d+\.\d+\.\d+/)
    await expect(featureIntro).toHaveCount(0)
    await expect(dialogs).toHaveCount(1)

    await page.getByTestId('whatsNew.action').click()
    await expect(whatsNew).toBeHidden()
    await expect(featureIntro).toBeVisible()
    await expect(dialogs).toHaveCount(1)
    return
  }

  // A release with only fixes (or none), or a build with no embedded release: What's New never opens on Home
  // by itself, so the intro is the only sheet. Settings still offers What's New whenever the build has a
  // version, even when it has no sections.
  await expect(featureIntro).toBeVisible()
  await expect(dialogs).toHaveCount(1)
  await page.getByTestId('featureIntro.close').click()
  await expect(featureIntro).toHaveCount(0)

  await page.goto('/profile/settings')
  await expect(page.getByTestId('settings.title')).toBeVisible()
  const whatsNewButton = page.getByTestId('profile.whatsNew')
  if ((await whatsNewButton.count()) === 0) {
    await expect(whatsNew).toHaveCount(0)
    return
  }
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
  await page.addInitScript((key) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, String(Date.now()))
  }, INSTALL_HINT_KEY)
  const { kept, storage } = sessionStorageInMemory()
  const member = await signUpMember(storage)
  await page.addInitScript(
    ([key, id]) => localStorage.setItem(key!, JSON.stringify({ ...JSON.parse(localStorage.getItem(key!) ?? '{}'), [id!]: 'imported' })),
    [IMPORT_HINT_KEY, member.id],
  )
  await handSession(page, kept)
  await page.goto('/?search=1')
  await expect(page.getByTestId('search.query')).toBeVisible()
  await expect(page.getByTestId('home.emptyTitle')).toBeVisible()
  await expect(page.getByTestId('featureIntro')).toHaveCount(0)
})
