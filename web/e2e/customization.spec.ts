import type { Locator, Page } from '@playwright/test'
import { createLibrary } from '../app/data/library'
import { isoDay } from '../app/utils/dates'
import { catalogueEdition } from '../tests/support/buddy'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { expect, test } from './fixtures'
import { recordedShelf } from './shelfOwner'
import { openSettings, signedIn, signedInAsOwner } from './support'

test.use({ colorScheme: 'light' })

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

/** The Live shelf preview fixture: Paper Moon by Ray Arden, 288 pages. */
function paperMoon() {
  return { ...catalogueEdition('Paper Moon'), title: 'Paper Moon', authors: ['Ray Arden'], pageCount: 288 }
}

function fontOf(locator: Locator) {
  return locator.evaluate((el) => getComputedStyle(el).fontFamily)
}

function accentTokens(page: Page) {
  return page.evaluate(() => {
    const style = getComputedStyle(document.documentElement)
    return {
      accent: style.getPropertyValue('--color-accent').trim(),
      ink: style.getPropertyValue('--color-accent-ink').trim(),
      soft: style.getPropertyValue('--color-accent-soft').trim(),
    }
  })
}

const persisted = (page: Page, key: string) => page.evaluate((name) => localStorage.getItem(name), key)
const attribute = (page: Page, name: string) =>
  page.evaluate((attr) => document.documentElement.getAttribute(attr), name)

test('a member sees and changes Customization on this device, and Reset restores member defaults', async ({ page }) => {
  const member = await signedIn(page)
  const { library, ids } = await seedReading(member.client)
  try {
    await openSettings(page)
    await expect(page.getByTestId('settings.customizationHeading')).toHaveText(en.settings.customizationHeading)
    await page.getByTestId('profile.customization').click()
    await expect(page).toHaveURL(/\/profile\/customization\/?$/)
    await expect(page.getByTestId('customization.title')).toHaveText(en.customization.title)
    await expect(page.getByTestId('customization.intro')).toHaveCount(0)
    await expect(page.locator('h1')).toHaveCount(1)
    await expect(page.getByTestId('customization.appearance')).toHaveCount(0)
    await expect(page.getByTestId('customization.home')).toHaveCount(0)
    await expect(page.getByTestId('customization.appearanceHeading')).toHaveCount(0)
    await expect(page.getByTestId('customization.homeHeading')).toHaveCount(0)
    const root = page.getByTestId('customization')
    await expect(root.locator('h2')).toHaveCount(5)
    for (const copy of [
      en.customization.accent,
      en.customization.glass,
      en.customization.readingLayout,
      en.customization.titles,
    ]) {
      const heading = root.getByRole('heading', { level: 2, name: copy, exact: true })
      await expect(heading).toHaveText(copy)
      await expect(heading).toHaveJSProperty('tagName', 'H2')
    }
    const readingHeading = root.locator('h2', { hasText: en.home.reading })
    await expect(readingHeading).toHaveCount(1)
    await expect(readingHeading).toHaveJSProperty('tagName', 'H2')

    // The theme pill follows the device while nothing is stored, including live device changes.
    const theme = page.getByTestId('customization.theme')
    await expect(theme).toHaveJSProperty('tagName', 'BUTTON')
    await expect(theme).toHaveText(en.customization.light)
    await expect(theme).toHaveAccessibleName(en.customization.toDark)
    expect(await attribute(page, 'data-theme')).toBeNull()
    await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute('content', 'light dark')
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect(theme).toHaveText(en.customization.dark)
    await expect(theme).toHaveAccessibleName(en.customization.toLight)
    expect(await attribute(page, 'data-theme')).toBeNull()
    await page.emulateMedia({ colorScheme: 'light' })
    await expect(theme).toHaveText(en.customization.light)
    await expect(theme).toHaveAccessibleName(en.customization.toDark)

    // Theme: the pill shows the resolved mode; the first tap stores Dark on a light device, the next Light.
    await theme.click()
    await expect(theme).toHaveText(en.customization.dark)
    await expect(theme).toHaveAccessibleName(en.customization.toLight)
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    expect(await persisted(page, 'libellus-theme')).toBe('dark')
    await page.reload()
    await expect(theme).toHaveText(en.customization.dark)
    await expect(theme).toHaveAccessibleName(en.customization.toLight)
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

    await theme.click()
    await expect(theme).toHaveText(en.customization.light)
    await expect(theme).toHaveAccessibleName(en.customization.toDark)
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    expect(await persisted(page, 'libellus-theme')).toBe('light')
    await page.reload()
    await expect(theme).toHaveText(en.customization.light)
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

    // Glass: native radios, public, stored and put on the page at once.
    const strong = page.getByTestId('customization.glass.strong')
    const medium = page.getByTestId('customization.glass.medium')
    const off = page.getByTestId('customization.glass.off')
    for (const radio of [strong, medium, off]) await expect(radio).toHaveAttribute('type', 'radio')
    await expect(strong).toBeChecked()
    await expect(medium).not.toBeChecked()
    await expect(off).not.toBeChecked()
    await medium.click()
    await expect(medium).toBeChecked()
    await expect(strong).not.toBeChecked()
    await expect(page.locator('html')).toHaveAttribute('data-glass', 'medium')
    expect(await persisted(page, 'libellus-glass')).toBe('medium')
    await page.reload()
    await expect(medium).toBeChecked()
    await expect(page.locator('html')).toHaveAttribute('data-glass', 'medium')
    await off.click()
    await expect(off).toBeChecked()
    await expect(page.locator('html')).toHaveAttribute('data-glass', 'off')

    // Reading cards: native radios, the member can choose Accordion and Depth and Home follows immediately.
    const accordion = page.getByTestId('customization.readingLayout.accordion')
    const depth = page.getByTestId('customization.readingLayout.depth')
    for (const radio of [accordion, depth]) await expect(radio).toHaveAttribute('type', 'radio')
    await expect(accordion).not.toBeChecked()
    await expect(depth).not.toBeChecked()
    await expect(page.getByTestId('customization.readingLayout.list')).toHaveCount(0)
    await accordion.click()
    await expect(accordion).toBeChecked()
    await expect(depth).not.toBeChecked()
    expect(await persisted(page, 'libellus-reading-layout')).toBe('accordion')
    await page.goto('/')
    await expect(page.getByTestId('home.readingGallery')).toHaveAttribute('data-layout', 'accordion')
    await page.goto('/profile/customization')
    await depth.click()
    await expect(depth).toBeChecked()
    await expect(accordion).not.toBeChecked()
    await page.goto('/')
    await expect(page.getByTestId('home.readingGallery')).toHaveAttribute('data-layout', 'depth')

    // Reset: the device's appearance, Strong and the member's List default, at once and after a reload.
    await page.goto('/profile/customization')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    expect(await persisted(page, 'libellus-theme')).toBe('light')
    await off.click()
    await page.getByTestId('customization.reset').click()
    await expect(theme).toHaveText(en.customization.light)
    await expect(theme).toHaveAccessibleName(en.customization.toDark)
    await expect(strong).toBeChecked()
    await expect(medium).not.toBeChecked()
    await expect(off).not.toBeChecked()
    await expect(accordion).not.toBeChecked()
    await expect(depth).not.toBeChecked()
    expect(await page.evaluate(() => document.documentElement.hasAttribute('data-theme'))).toBe(false)
    expect(await page.evaluate(() => document.documentElement.hasAttribute('data-glass'))).toBe(false)
    expect(await persisted(page, 'libellus-theme')).toBeNull()
    expect(await persisted(page, 'libellus-glass')).toBeNull()
    expect(await persisted(page, 'libellus-reading-layout')).toBeNull()
    await page.reload()
    await expect(accordion).not.toBeChecked()
    await expect(depth).not.toBeChecked()
    // With no stored preference it follows the device again.
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect(theme).toHaveText(en.customization.dark)
    await expect(theme).toHaveAccessibleName(en.customization.toLight)
    expect(await page.evaluate(() => document.documentElement.hasAttribute('data-theme'))).toBe(false)
    await page.emulateMedia({ colorScheme: 'light' })
    await expect(theme).toHaveText(en.customization.light)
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
    await expect(page.getByTestId('customization.readingLayout.accordion')).toBeChecked()
    await expect(page.getByTestId('customization.readingLayout.list')).toHaveCount(0)
    await page.getByTestId('customization.readingLayout.depth').click()
    await expect(page.getByTestId('customization.readingLayout.depth')).toBeChecked()
    await page.getByTestId('customization.reset').click()
    await expect(page.getByTestId('customization.readingLayout.accordion')).toBeChecked()
    await page.goto('/')
    await expect(page.getByTestId('home.readingGallery')).toHaveAttribute('data-layout', 'accordion')
  } finally {
    for (const id of ids) await library.removeFromLibrary(id)
  }
})

test('accent presets and custom hex, and book titles, persist and style the preview and Home, and Reset clears them', async ({ page }) => {
  const member = await signedIn(page)
  const { library, ids } = await seedReading(member.client)
  try {
    await page.goto('/profile/customization')
    const presets = [
      ['lamp', '#efb768'],
      ['sage', '#9cc58a'],
      ['sky', '#8fb8e8'],
      ['iris', '#bc9dea'],
      ['rose', '#ef9fae'],
    ] as const
    const swatch = (name: string) => page.getByTestId(`customization.accent.${name}`)
    const hex = page.getByTestId('customization.accent.hex')
    const picker = page.getByTestId('customization.accent.custom')
    await expect(picker).toHaveAttribute('type', 'color')
    await expect(swatch('lamp')).toHaveAttribute('aria-pressed', 'true')
    for (const [name] of presets.filter(([name]) => name !== 'lamp')) {
      await expect(swatch(name)).toHaveAttribute('aria-pressed', 'false')
    }
    await expect(hex).toHaveText('#EFB768')
    await expect(picker).toHaveValue('#efb768')
    expect(await persisted(page, 'libellus-accent')).toBeNull()
    const initialTokens = await accentTokens(page)

    let previousTokens = initialTokens
    for (const [name, expected] of presets) {
      await swatch(name).click()
      for (const [other] of presets) {
        await expect(swatch(other)).toHaveAttribute('aria-pressed', other === name ? 'true' : 'false')
      }
      await expect(hex).toHaveText(expected.toUpperCase())
      await expect(picker).toHaveValue(expected)
      expect(await persisted(page, 'libellus-accent')).toBe(expected)
      expect(await attribute(page, 'data-accent')).toBe(name === 'lamp' ? null : expected)
      const tokens = await accentTokens(page)
      if (name === 'lamp') {
        expect(tokens).toEqual(initialTokens)
      } else {
        expect(tokens.accent).not.toBe(previousTokens.accent)
        expect(tokens.soft).not.toBe(previousTokens.soft)
        previousTokens = tokens
      }
    }

    const custom = '#3366cc'
    await picker.fill(custom)
    for (const [name] of presets) await expect(swatch(name)).toHaveAttribute('aria-pressed', 'false')
    await expect(hex).toHaveText('#3366CC')
    await expect(picker).toHaveValue(custom)
    expect(await persisted(page, 'libellus-accent')).toBe(custom)
    expect(await attribute(page, 'data-accent')).toBe(custom)
    const customTokens = await accentTokens(page)
    expect(customTokens.accent).not.toBe(initialTokens.accent)
    expect(customTokens.soft).not.toBe(initialTokens.soft)

    // Book titles: Serif default, Sans stored and marked; both change the title face on the preview and Home.
    const serif = page.getByTestId('customization.titles.serif')
    const sans = page.getByTestId('customization.titles.sans')
    for (const radio of [serif, sans]) await expect(radio).toHaveAttribute('type', 'radio')
    await expect(serif).toBeChecked()
    await expect(sans).not.toBeChecked()
    expect(await persisted(page, 'libellus-book-titles')).toBeNull()
    expect(await attribute(page, 'data-book-titles')).toBeNull()
    const previewTitle = page.getByTestId('customization.entryTitle')
    await expect(previewTitle).toBeVisible()
    await expect.poll(() => fontOf(previewTitle)).toMatch(/Newsreader/)
    await sans.click()
    await expect(sans).toBeChecked()
    await expect(serif).not.toBeChecked()
    expect(await persisted(page, 'libellus-book-titles')).toBe('sans')
    expect(await attribute(page, 'data-book-titles')).toBe('sans')
    await expect.poll(() => fontOf(previewTitle)).toMatch(/Geist/)

    // Both new persisted keys survive a reload.
    await page.reload()
    for (const [name] of presets) await expect(swatch(name)).toHaveAttribute('aria-pressed', 'false')
    await expect(hex).toHaveText('#3366CC')
    await expect(picker).toHaveValue(custom)
    expect(await persisted(page, 'libellus-accent')).toBe(custom)
    expect(await attribute(page, 'data-accent')).toBe(custom)
    await expect(sans).toBeChecked()
    expect(await persisted(page, 'libellus-book-titles')).toBe('sans')
    expect(await attribute(page, 'data-book-titles')).toBe('sans')
    await expect(previewTitle).toBeVisible()
    await expect.poll(() => fontOf(previewTitle)).toMatch(/Geist/)
    await page.goto('/')
    const homeTitle = page.getByTestId('home.entryTitle').first()
    await expect(homeTitle).toBeVisible()
    await expect.poll(() => fontOf(homeTitle)).toMatch(/Geist/)

    await page.goto('/profile/customization')
    await serif.click()
    await expect(serif).toBeChecked()
    await expect(sans).not.toBeChecked()
    expect(await persisted(page, 'libellus-book-titles')).toBeNull()
    expect(await attribute(page, 'data-book-titles')).toBeNull()
    await expect(previewTitle).toBeVisible()
    await expect.poll(() => fontOf(previewTitle)).toMatch(/Newsreader/)
    await page.goto('/')
    await expect(homeTitle).toBeVisible()
    await expect.poll(() => fontOf(homeTitle)).toMatch(/Newsreader/)

    // Reset clears every device key and returns Accent and Book titles to their defaults.
    await page.goto('/profile/customization')
    const theme = page.getByTestId('customization.theme')
    await theme.click()
    await page.getByTestId('customization.glass.medium').click()
    await page.getByTestId('customization.readingLayout.accordion').click()
    await swatch('sage').click()
    await sans.click()
    await expect(sans).toBeChecked()
    await expect(swatch('sage')).toHaveAttribute('aria-pressed', 'true')
    await page.getByTestId('customization.reset').click()
    await expect(swatch('lamp')).toHaveAttribute('aria-pressed', 'true')
    for (const [name] of presets.filter(([name]) => name !== 'lamp')) {
      await expect(swatch(name)).toHaveAttribute('aria-pressed', 'false')
    }
    await expect(hex).toHaveText('#EFB768')
    await expect(picker).toHaveValue('#efb768')
    expect(await persisted(page, 'libellus-accent')).toBeNull()
    expect(await attribute(page, 'data-accent')).toBeNull()
    expect(await accentTokens(page)).toEqual(initialTokens)
    await expect(serif).toBeChecked()
    await expect(sans).not.toBeChecked()
    expect(await persisted(page, 'libellus-book-titles')).toBeNull()
    expect(await attribute(page, 'data-book-titles')).toBeNull()
    await expect(theme).toHaveText(en.customization.light)
    await expect(theme).toHaveAccessibleName(en.customization.toDark)
    await expect(page.getByTestId('customization.glass.strong')).toBeChecked()
    await expect(page.getByTestId('customization.readingLayout.accordion')).not.toBeChecked()
    for (const key of [
      'libellus-theme',
      'libellus-accent',
      'libellus-glass',
      'libellus-reading-layout',
      'libellus-book-titles',
    ]) {
      expect(await persisted(page, key)).toBeNull()
    }
  } finally {
    for (const id of ids) await library.removeFromLibrary(id)
  }
})

test('the Live shelf previews the actual read, adds 24 pages, restores the previous state and explains Menu and Finish without sheets or writes', async ({ page }) => {
  const member = await signedIn(page)
  const library = createLibrary(member.client)
  const added = await library.addToLibrary(paperMoon(), { status: 'reading', startedOn: isoDay() })
  expect(added.error).toBeNull()
  const entry = added.data!
  expect((await library.updateProgress(entry.id, { page: 52 })).error).toBeNull()
  try {
    const actual = (await library.entry(entry.id)).data!
    expect(actual.latestSession?.progressPage).toBe(52)

    await page.goto('/profile/customization')
    await expect(page.getByTestId('customization.readingCard')).toBeVisible()
    await expect(page.getByTestId('customization.entryTitle')).toHaveText('Paper Moon')
    await expect(page.getByTestId('customization.readingCard')).toContainText('Ray Arden')
    await expect(page.getByTestId('customization.together.more')).toBeVisible()

    const state = page.getByTestId('customization.state')
    await expect(state).toHaveJSProperty('tagName', 'SELECT')
    await expect(state).toHaveValue('reading')
    await expect(state.locator('option')).toHaveText([
      en.customization.stateOption.start,
      en.customization.stateOption.reading,
      en.customization.stateOption.updated,
      en.customization.stateOption.end,
    ])
    for (const value of ['start', 'reading', 'updated', 'end']) {
      await expect(state.locator(`option[value="${value}"]`)).toHaveCount(1)
    }

    // Default: the actual read, 52 of 288 pages.
    const percent = (value: number) => en.book.progress.percent.replace('{percent}', String(value))
    const gain = (value: number) => en.book.progress.gainPages.replace('{count}', String(value))
    await expect(page.getByTestId('customization.progressValue')).toHaveText('52')
    await expect(page.getByTestId('customization.progressTotal')).toHaveText('288')
    await expect(page.getByTestId('customization.progressPercent')).toHaveText(percent(18))
    await expect(page.getByTestId('customization.progressBar')).toHaveAttribute('aria-valuenow', '18')
    await expect(page.getByTestId('customization.progressGain')).toHaveCount(0)
    await expect(page.getByTestId('customization.update')).toHaveText(en.book.progress.updateShort)
    await expect(page.getByTestId('customization.undo')).toHaveCount(0)
    await expect(page.getByTestId('customization.theEnd')).toHaveCount(0)

    // Update adds 24 pages and offers Undo; Undo returns to the actual read.
    await page.getByTestId('customization.update').click()
    await expect(state).toHaveValue('updated')
    await expect(page.getByTestId('customization.progressValue')).toHaveText('76')
    await expect(page.getByTestId('customization.progressTotal')).toHaveText('288')
    await expect(page.getByTestId('customization.progressPercent')).toHaveText(percent(26))
    await expect(page.getByTestId('customization.progressGain')).toHaveText(gain(24))
    await expect(page.getByTestId('customization.progressBar')).toHaveAttribute('aria-valuenow', '26')
    await expect(page.getByTestId('customization.update')).toHaveCount(0)
    await expect(page.getByTestId('customization.undo')).toHaveText(en.book.progress.undo)
    await page.getByTestId('customization.undo').click()
    await expect(state).toHaveValue('reading')
    await expect(page.getByTestId('customization.progressValue')).toHaveText('52')
    await expect(page.getByTestId('customization.progressGain')).toHaveCount(0)
    await expect(page.getByTestId('customization.update')).toBeVisible()

    // Just started: Update previews 24 pages from zero, and Undo returns to start, not reading.
    await state.selectOption('start')
    await expect(state).toHaveValue('start')
    await expect(page.getByTestId('customization.progressValue')).toHaveText('0')
    await expect(page.getByTestId('customization.progressPercent')).toHaveText(percent(0))
    await expect(page.getByTestId('customization.update')).toBeVisible()
    await page.getByTestId('customization.update').click()
    await expect(state).toHaveValue('updated')
    await expect(page.getByTestId('customization.progressValue')).toHaveText('24')
    await expect(page.getByTestId('customization.progressGain')).toHaveText(gain(24))
    await page.getByTestId('customization.undo').click()
    await expect(state).toHaveValue('start')
    await expect(page.getByTestId('customization.progressValue')).toHaveText('0')
    await expect(page.getByTestId('customization.update')).toBeVisible()

    // Picking After update always starts from the actual read, never from a previewed update.
    await state.selectOption('updated')
    await expect(state).toHaveValue('updated')
    await expect(page.getByTestId('customization.progressValue')).toHaveText('76')
    await expect(page.getByTestId('customization.progressGain')).toHaveText(gain(24))
    await expect(page.getByTestId('customization.undo')).toBeVisible()

    // Last page: The end. and Finish; Finish only explains the Home action and opens no sheet.
    await state.selectOption('end')
    await expect(state).toHaveValue('end')
    await expect(page.getByTestId('customization.theEnd')).toHaveText(en.book.progress.theEnd)
    await expect(page.getByTestId('customization.progressValue')).toHaveCount(0)
    await expect(page.getByTestId('customization.progressTotal')).toHaveCount(0)
    await expect(page.getByTestId('customization.progressBar')).toHaveAttribute('aria-valuenow', '100')
    await expect(page.getByTestId('customization.finish')).toHaveText(en.book.finish)
    await expect(page.getByTestId('customization.update')).toHaveCount(0)
    await expect(page.getByTestId('customization.undo')).toHaveCount(0)
    await page.getByTestId('customization.finish').click()
    await expect(page.getByTestId('customization.notice')).toHaveText(en.customization.finishHint)
    await expect(page.getByTestId('finish')).toBeHidden()
    await expect(page).toHaveURL(/\/profile\/customization\/?$/)

    // The card's menu explains its Home action; it opens no Read together sheet or menu.
    await state.selectOption('reading')
    await expect(page.getByTestId('customization.notice')).toHaveCount(0)
    await page.getByTestId('customization.together.more').click()
    await expect(page.getByTestId('customization.notice')).toHaveText(en.customization.menuHint)
    await expect(page.getByTestId('buddySetup')).toBeHidden()
    await expect(page.getByTestId('customization.readingCard')).toBeVisible()
    await expect(page).toHaveURL(/\/profile\/customization\/?$/)

    // Reset returns the preview to the actual read and clears the notice.
    await state.selectOption('updated')
    await expect(page.getByTestId('customization.progressValue')).toHaveText('76')
    await page.getByTestId('customization.reset').click()
    await expect(state).toHaveValue('reading')
    await expect(page.getByTestId('customization.progressValue')).toHaveText('52')
    await expect(page.getByTestId('customization.progressGain')).toHaveCount(0)
    await expect(page.getByTestId('customization.update')).toBeVisible()
    await expect(page.getByTestId('customization.notice')).toHaveCount(0)

    // Nothing in the preview touched the repository.
    const after = (await library.entry(entry.id)).data!
    expect(after.status).toBe('reading')
    expect(after.latestSession?.progressPage).toBe(52)
    expect(after.latestSession?.progressPercent).toBeNull()
    expect(after.latestSession?.progressUpdatedAt).toBe(actual.latestSession?.progressUpdatedAt)
    expect((await library.sessions(entry.id)).data).toHaveLength(1)
  } finally {
    await library.removeFromLibrary(entry.id)
  }
})

test('with nothing being read, the preview shows the quiet empty line', async ({ page }) => {
  await signedIn(page)
  await page.goto('/profile/customization')
  await expect(page.getByTestId('customization.empty')).toHaveText(en.customization.empty)
  await expect(page.getByTestId('customization.readingCard')).toHaveCount(0)
  await expect(page.getByTestId('customization.entryTitle')).toHaveCount(0)
  await expect(page.getByTestId('customization.state')).toHaveCount(0)
})
