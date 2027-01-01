import { expect, type Page } from '@playwright/test'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { test } from './fixtures'
import { recordedShelf } from './shelfOwner'
import { openProfile, signedIn, signedInAsOwner } from './support'

/** The rows themselves, not their value spans, in one Settings group. */
async function rowIds(page: Page, group: string) {
  return page
    .getByTestId(group)
    .locator('.ui-row[data-testid^="profile."]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')))
}

async function groupIds(page: Page) {
  return page
    .getByTestId('settings.groups')
    .locator(':scope > section')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')))
}

/** A fresh deep link has no router Back entry: the page's own fallback must lead to Settings. */
async function expectDirectBack(page: Page, path: string, title: string, back: string) {
  await page.goto(path)
  await expect(page.getByTestId(title)).toBeVisible()
  await page.evaluate(() => history.replaceState(null, '', location.href))
  await page.getByTestId(back).click()
  await expect(page).toHaveURL(/\/profile\/settings\/?$/)
  await expect(page.getByTestId('settings.title')).toBeVisible()
}

test('the Profile gear opens Settings, the groups and rows keep their mocked order, and Back returns to the Profile', async ({ page }) => {
  await signedIn(page)
  await openProfile(page)

  // The Profile is reading-only now; its gear is a named 44 px target.
  await expect(page.getByTestId('profile.friendsRow')).toHaveCount(0)
  await expect(page.getByTestId('profile.signOut')).toHaveCount(0)
  await expect(page.getByTestId('legal.links')).toBeVisible()
  const gear = page.getByTestId('profile.settings')
  await expect(gear).toHaveAttribute('aria-label', en.settings.title)
  const box = await gear.boundingBox()
  expect(box?.width).toBeGreaterThanOrEqual(44)
  expect(box?.height).toBeGreaterThanOrEqual(44)
  await gear.click()

  await expect(page).toHaveURL(/\/profile\/settings\/?$/)
  await expect(page.getByTestId('settings.title')).toHaveText(en.settings.title)
  await expect(page.getByTestId('settings.intro')).toHaveText(en.settings.intro)
  await expect(page.locator('h1')).toHaveCount(1)
  for (const [testid, copy] of [
    ['settings.friendsHeading', en.friends.section],
    ['settings.shareHeading', en.sharing.title],
    ['settings.notificationsHeading', en.settings.notificationsHeading],
    ['settings.accountHeading', en.profile.account.title],
    ['settings.customizationHeading', en.settings.customizationHeading],
  ] as const) {
    await expect(page.getByTestId(testid)).toHaveText(copy)
    await expect(page.getByTestId(testid)).toHaveJSProperty('tagName', 'H2')
  }

  // No Owner section exists at all for another member.
  expect(await groupIds(page)).toEqual(['settings.friends', 'settings.share', 'settings.notifications', 'settings.account', 'settings.customization', 'settings.session'])
  await expect(page.getByTestId('settings.owner')).toHaveCount(0)
  for (const testid of ['profile.errors', 'profile.waitlist', 'profile.feedback', 'profile.glass', 'profile.readingLayout']) await expect(page.getByTestId(testid)).toHaveCount(0)
  await expect(page.getByTestId('settings.customizationHeading')).toHaveText(en.settings.customizationHeading)
  expect(await rowIds(page, 'settings.customization')).toEqual(['profile.customization'])

  expect(await rowIds(page, 'settings.friends')).toEqual(['profile.friendsRow', 'profile.people', 'profile.followLink', 'profile.privacy', 'profile.friendsTab'])
  expect(await rowIds(page, 'settings.share')).toEqual(['profile.readingPage', 'profile.links', 'profile.socialLinks'])
  expect(await rowIds(page, 'settings.notifications')).toEqual(['profile.notifications'])
  expect(await rowIds(page, 'settings.session')).toEqual(['profile.signOut', 'profile.delete'])

  const account = await rowIds(page, 'settings.account')
  const expectedAccount = ['profile.photo', 'profile.name', 'profile.language', 'profile.readingGoal']
  const ebooksSupported = await page.evaluate(() => typeof navigator.storage?.getDirectory === 'function')
  if (ebooksSupported) expectedAccount.push('profile.ebooks')
  expectedAccount.push('profile.import')
  // Install app exists only after the browser has offered it; when present, its mocked place is checked too.
  if (account.includes('profile.install')) expectedAccount.push('profile.install')
  expectedAccount.push('profile.update', 'profile.contact')
  expect(account).toEqual(expectedAccount)
  await expect(page.getByTestId('profile.ebooks')).toHaveCount(ebooksSupported ? 1 : 0)
  await expect(page.getByTestId('profile.bookEdit')).toHaveCount(0) // the in-flight row plugs into the Account slot
  await expect(page.getByTestId('profile.whatsNew')).toBeVisible()

  await page.getByTestId('settings.back').click()
  await expect(page).toHaveURL(/\/profile\/?$/)
  await expect(page.getByTestId('profile')).toBeVisible()
  await expect(page.getByTestId('settings')).toHaveCount(0)
  await expect(page.getByTestId('profile.friendsRow')).toHaveCount(0)
  await expect(page.getByTestId('profile.signOut')).toHaveCount(0)
  await expect(page.getByTestId('legal.links')).toBeVisible()
})

test('the Settings launcher opens the device controls; native arrow keys and Reset also work offline', async ({ page, context }) => {
  await signedIn(page)
  await page.goto('/profile/settings')
  const launcher = page.getByTestId('profile.customization')
  await expect(launcher).toHaveAccessibleName(en.customization.title)
  await launcher.click()
  const screen = page.getByTestId('customization')
  await expect(screen.getByRole('heading', { level: 1 })).toHaveText(en.customization.title)
  const glass = screen.getByRole('radiogroup', { name: en.customization.glass })
  const titles = screen.getByRole('radiogroup', { name: en.customization.titles })
  await expect(glass).toHaveAttribute('data-testid', 'customization.glass')
  await expect(titles).toHaveAttribute('data-testid', 'customization.titles')
  await expect(glass.getByRole('radio')).toHaveCount(3)
  await expect(titles.getByRole('radio')).toHaveCount(2)
  // Two independent native radio groups: each has one input name of its own.
  const names = await Promise.all(
    [glass, titles].map(group => group.getByRole('radio').evaluateAll(els => els.map(el => el.getAttribute('name')))),
  )
  expect(names[0]).toHaveLength(3)
  expect(names[1]).toHaveLength(2)
  expect(new Set(names[0]).size).toBe(1)
  expect(new Set(names[1]).size).toBe(1)
  expect(names[0][0]).not.toBe(names[1][0])
  const glassStrong = glass.getByRole('radio', { name: en.customization.glassOption.strong, exact: true })
  const glassMedium = glass.getByRole('radio', { name: en.customization.glassOption.medium, exact: true })
  const titlesSerif = titles.getByRole('radio', { name: en.customization.titlesOption.serif, exact: true })
  const titlesSans = titles.getByRole('radio', { name: en.customization.titlesOption.sans, exact: true })
  await expect(glassStrong).toBeChecked()
  await expect(titlesSerif).toBeChecked()
  await expect(screen.getByTestId('customization.empty')).toBeVisible()
  await context.setOffline(true)
  try {
    await glassStrong.focus()
    await glassStrong.press('ArrowRight')
    await expect(glassMedium).toBeChecked()
    await expect(glassMedium).toBeFocused()
    await expect(screen.getByTestId('customization.glass.medium')).toBeChecked()
    await expect(titlesSerif).toBeChecked()
    await titlesSerif.focus()
    await titlesSerif.press('ArrowRight')
    await expect(titlesSans).toBeChecked()
    await expect(titlesSans).toBeFocused()
    await expect(titlesSerif).not.toBeChecked()
    await expect(glassMedium).toBeChecked()
    await screen.getByTestId('customization.titles.sans').click()
    await expect(page.locator('html')).toHaveAttribute('data-book-titles', 'sans')
    await screen.getByTestId('customization.reset').click()
    await expect(screen.getByTestId('customization.glass.strong')).toBeChecked()
    await expect(screen.getByTestId('customization.titles.serif')).toBeChecked()
  } finally {
    await context.setOffline(false)
  }
  await screen.getByTestId('customization.back').click()
  await expect(launcher).toBeVisible()
})

test('direct ebooks, import, notifications and customization entries fall back to Settings', async ({ page }) => {
  await signedIn(page)
  for (const [path, title, back] of [
    ['/ebooks', 'ebooks.title', 'ebooks.back'],
    ['/import', 'import.title', 'import.back'],
    ['/profile/customization', 'customization.title', 'customization.back'],
    ['/profile/notifications', 'notifications.title', 'notifications.back'],
  ]) {
    await expectDirectBack(page, path, title, back)
  }
})

test('the owner gets the Owner group between Customization and the session rows', async ({ page }) => {
  test.slow()
  await recordedShelf(page)
  await signedInAsOwner(page)
  await page.goto('/profile/settings')
  await expect(page.getByTestId('settings.title')).toHaveText(en.settings.title)

  expect(await groupIds(page)).toEqual(['settings.friends', 'settings.share', 'settings.notifications', 'settings.account', 'settings.customization', 'settings.owner', 'settings.session'])
  await expect(page.getByTestId('settings.ownerHeading')).toHaveText(en.settings.owner)
  await expect(page.getByTestId('settings.ownerHeading')).toHaveJSProperty('tagName', 'H2')
  expect(await rowIds(page, 'settings.owner')).toEqual(['profile.errors', 'profile.waitlist', 'profile.feedback'])
  await expect(page.getByTestId('profile.glassRow')).toHaveCount(0)
  await expect(page.getByTestId('profile.readingLayoutRow')).toHaveCount(0)
  for (const [path, title, back] of [
    ['/profile/errors', 'errors.title', 'errors.back'],
    ['/profile/waitlist', 'waitlist.title', 'waitlist.back'],
    ['/profile/feedback', 'feedback.title', 'feedback.back'],
  ]) {
    await expectDirectBack(page, path, title, back)
  }
})
