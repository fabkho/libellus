import { createLibrary } from '../app/data/library'
import { isoDay } from '../app/utils/dates'
import { catalogueEdition } from '../tests/support/buddy'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { expect, test } from './fixtures'
import { recordedShelf } from './shelfOwner'
import { openSettings, signedIn, signedInAsOwner } from './support'

/** Two reading Books, so Home can draw either the gallery or the ordinary list. */
async function seedReading(client: ReturnType<typeof createLibrary> extends never ? never : Parameters<typeof createLibrary>[0]) {
  const library = createLibrary(client)
  const ids: string[] = []
  for (const title of ['Orchard', 'Moonrise']) {
    const added = await library.addToLibrary(catalogueEdition(title), { status: 'reading', startedOn: isoDay() })
    expect(added.error).toBeNull()
    ids.push(added.data!.id)
  }
  return { library, ids }
}

test('a member sees and changes Customization on this device, and Reset restores member defaults', async ({ page }) => {
  const member = await signedIn(page)
  const { library, ids } = await seedReading(member.client)
  try {
    await openSettings(page)
    await expect(page.getByTestId('settings.customizationHeading')).toHaveText(en.settings.customizationHeading)
    await page.getByTestId('profile.customization').click()
    await expect(page).toHaveURL(/\/profile\/customization\/?$/)
    await expect(page.getByTestId('customization.title')).toHaveText(en.customization.title)
    await expect(page.getByTestId('customization.intro')).toHaveText(en.customization.intro)
    await expect(page.locator('h1')).toHaveCount(1)
    for (const [testid, copy] of [
      ['customization.appearanceHeading', en.customization.appearance],
      ['customization.homeHeading', en.customization.home],
    ] as const) {
      await expect(page.getByTestId(testid)).toHaveText(copy)
      await expect(page.getByTestId(testid)).toHaveJSProperty('tagName', 'H2')
    }

    // A non-owner starts on System, Strong and the familiar List.
    await expect(page.getByTestId('customization.theme.system')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('customization.glass.strong')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('customization.readingLayout.list')).toHaveAttribute('aria-checked', 'true')
    expect(await page.evaluate(() => document.documentElement.hasAttribute('data-theme'))).toBe(false)

    // Theme: Light and Dark store and set data-theme; System removes both the key and the attribute.
    await page.getByTestId('customization.theme.light').click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    expect(await page.evaluate(() => localStorage.getItem('libellus-theme'))).toBe('light')
    await page.reload()
    await expect(page.getByTestId('customization.theme.light')).toHaveAttribute('aria-checked', 'true')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

    await page.getByTestId('customization.theme.dark').click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    expect(await page.evaluate(() => localStorage.getItem('libellus-theme'))).toBe('dark')
    await page.reload()
    await expect(page.getByTestId('customization.theme.dark')).toHaveAttribute('aria-checked', 'true')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

    await page.getByTestId('customization.theme.system').click()
    await expect(page.getByTestId('customization.theme.system')).toHaveAttribute('aria-checked', 'true')
    expect(await page.evaluate(() => document.documentElement.hasAttribute('data-theme'))).toBe(false)
    expect(await page.evaluate(() => localStorage.getItem('libellus-theme'))).toBeNull()
    await page.reload()
    await expect(page.getByTestId('customization.theme.system')).toHaveAttribute('aria-checked', 'true')
    expect(await page.evaluate(() => document.documentElement.hasAttribute('data-theme'))).toBe(false)

    // Glass: public, stored and put on the page at once.
    await page.getByTestId('customization.glass.medium').click()
    await expect(page.locator('html')).toHaveAttribute('data-glass', 'medium')
    expect(await page.evaluate(() => localStorage.getItem('libellus-glass'))).toBe('medium')
    await page.reload()
    await expect(page.getByTestId('customization.glass.medium')).toHaveAttribute('aria-checked', 'true')
    await page.getByTestId('customization.glass.off').click()
    await expect(page.locator('html')).toHaveAttribute('data-glass', 'off')

    // Reading cards: the member can choose Accordion and Depth and Home follows immediately.
    await page.getByTestId('customization.readingLayout.accordion').click()
    await page.goto('/')
    await expect(page.getByTestId('home.readingGallery')).toHaveAttribute('data-layout', 'accordion')
    await page.goto('/profile/customization')
    await page.getByTestId('customization.readingLayout.depth').click()
    await page.goto('/')
    await expect(page.getByTestId('home.readingGallery')).toHaveAttribute('data-layout', 'depth')

    // Reset: System, Strong and the member's List default, at once and after a reload.
    await page.goto('/profile/customization')
    await page.getByTestId('customization.theme.light').click()
    await page.getByTestId('customization.glass.off').click()
    await page.getByTestId('customization.reset').click()
    await expect(page.getByTestId('customization.theme.system')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('customization.glass.strong')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('customization.readingLayout.list')).toHaveAttribute('aria-checked', 'true')
    expect(await page.evaluate(() => document.documentElement.hasAttribute('data-theme'))).toBe(false)
    expect(await page.evaluate(() => document.documentElement.hasAttribute('data-glass'))).toBe(false)
    expect(await page.evaluate(() => localStorage.getItem('libellus-reading-layout'))).toBeNull()
    await page.reload()
    await expect(page.getByTestId('customization.readingLayout.list')).toHaveAttribute('aria-checked', 'true')
    await page.goto('/')
    await expect(page.getByTestId('home.readingGallery')).toHaveCount(0)
    await expect(page.getByTestId('home.update')).toHaveCount(2)
  } finally {
    for (const id of ids) await library.removeFromLibrary(id)
  }
})

test('the owner keeps Accordion as the default, and Reset returns to it', async ({ page }) => {
  test.slow()
  await recordedShelf(page)
  const owner = await signedInAsOwner(page)
  const { library, ids } = await seedReading(owner.client)
  try {
    await page.reload()
    const gallery = page.getByTestId('home.readingGallery')
    await expect(gallery).toHaveAttribute('data-layout', 'accordion')
    await page.goto('/profile/settings')
    await page.getByTestId('profile.customization').click()
    await expect(page.getByTestId('customization.readingLayout.accordion')).toHaveAttribute('aria-checked', 'true')
    await page.getByTestId('customization.readingLayout.depth').click()
    await expect(page.getByTestId('customization.readingLayout.depth')).toHaveAttribute('aria-checked', 'true')
    await page.getByTestId('customization.reset').click()
    await expect(page.getByTestId('customization.readingLayout.accordion')).toHaveAttribute('aria-checked', 'true')
    await page.goto('/')
    await expect(page.getByTestId('home.readingGallery')).toHaveAttribute('data-layout', 'accordion')
  } finally {
    for (const id of ids) await library.removeFromLibrary(id)
  }
})
