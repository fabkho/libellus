import type { Locator, Page } from '@playwright/test'
import { createLibrary } from '../app/data/library'
import { addDays, isoDay } from '../app/utils/dates'
import { catalogueEdition } from '../tests/support/buddy'
import de from '../i18n/locales/de.json' with { type: 'json' }
import en from '../i18n/locales/en.json' with { type: 'json' }
import { expect, test } from './fixtures'
import { recordedShelf } from './shelfOwner'
import { expectNoSideScroll, openSettings, signedIn, signedInAsOwner } from './support'

const defined = <T>(value: T | null | undefined, what = 'expected a value'): T => {
  if (value == null) throw new Error(what)
  return value
}

test.use({ colorScheme: 'light' })

/** Two reading Books, so Home can draw either the gallery or the ordinary list. */
async function seedReading(client: ReturnType<typeof createLibrary> extends never ? never : Parameters<typeof createLibrary>[0]) {
  const library = createLibrary(client)
  const ids: string[] = []
  for (const title of ['Orchard', 'Moonrise']) {
    const added = await library.addToLibrary(catalogueEdition(title), { status: 'reading', startedOn: isoDay() })
    expect(added.error).toBeNull()
    ids.push(defined(added.data).id)
  }
  return { library, ids }
}

/** The Live shelf preview fixture: Paper Moon by Ray Arden, 288 pages. */
function paperMoon() {
  return { ...catalogueEdition('Paper Moon'), title: 'Paper Moon', authors: ['Ray Arden'], pageCount: 288 }
}

function previewBook(title: string, pageCount: number) {
  return { ...catalogueEdition(title), title, authors: ['Ray Arden'], pageCount }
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
    await expect(root.locator('h2')).toHaveCount(4)
    await expect(page.getByTestId('customization.bookOpenSection')).toHaveCount(0)
    await expect(page.getByTestId('customization.bookOpen')).toHaveCount(0)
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
    const preview = root.getByTestId('customization.preview')
    await expect(preview).toBeVisible()
    await expect(preview.getByRole('heading')).toHaveCount(0)
    await expect(root.getByRole('heading', { level: 2, name: en.customization.readingLayout, exact: true }).locator('xpath=following-sibling::*[1]')).toHaveAttribute('data-testid', 'customization.preview')
    await expect(preview.getByTestId('customization.readingHeading')).toHaveCount(0)
    await expect(preview.getByTestId('customization.readingCount')).toHaveCount(0)
    await expect(preview.getByTestId('customization.previewLabel')).toHaveCount(0)
    // Two reads on the member's List fallback: real rows, with neither segment checked.
    await expect(preview.getByTestId('customization.readingLayout.accordion')).not.toBeChecked()
    await expect(preview.getByTestId('customization.readingLayout.depth')).not.toBeChecked()
    await expect(preview.getByTestId('customization.readingGallery')).toHaveCount(0)
    await expect(preview.getByTestId('customization.readingCard')).toHaveCount(2)
    await expect(preview.getByTestId('customization.readingCard').first().locator('a, button, input, select')).toHaveCount(0)
    for (const id of ['customization.state', 'customization.notice', 'customization.update', 'customization.undo', 'customization.finish', 'customization.together.more']) {
      await expect(page.getByTestId(id)).toHaveCount(0)
    }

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

    // Reading cards: icon segments, the member can choose Accordion and Depth and Home follows immediately.
    const accordion = page.getByTestId('customization.readingLayout.accordion')
    const depth = page.getByTestId('customization.readingLayout.depth')
    for (const radio of [accordion, depth]) await expect(radio).toHaveAttribute('role', 'radio')
    await expect(accordion).not.toBeChecked()
    await expect(depth).not.toBeChecked()
    await expect(page.getByTestId('customization.readingLayout.list')).toHaveCount(0)
    await accordion.click()
    await expect(accordion).toBeChecked()
    await expect(depth).not.toBeChecked()
    await expect(page).toHaveURL(/\/profile\/customization\/?$/)
    await expect(preview.getByTestId('customization.readingGallery')).toHaveAttribute('data-layout', 'accordion')
    const galleryBox = await preview.getByTestId('customization.readingGallery').boundingBox()
    const switchBox = await preview.getByTestId('customization.readingLayout').boundingBox()
    expect(defined(galleryBox).x).toBeCloseTo(defined(switchBox).x, 0)
    expect(defined(galleryBox).width).toBeCloseTo(defined(switchBox).width, 0)
    expect(await persisted(page, 'libellus-reading-layout')).toBe('accordion')
    await page.goto('/')
    await expect(page.getByTestId('home.readingGallery')).toHaveAttribute('data-layout', 'accordion')
    await page.goto('/profile/customization')
    await depth.click()
    await expect(depth).toBeChecked()
    await expect(accordion).not.toBeChecked()
    await expect(page).toHaveURL(/\/profile\/customization\/?$/)
    await expect(preview.getByTestId('customization.readingGallery')).toHaveAttribute('data-layout', 'depth')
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
    await expect(preview.getByTestId('customization.readingGallery')).toHaveCount(0)
    await expect(preview.getByTestId('customization.readingCard')).toHaveCount(2)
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
    await expect(page.getByTestId('customization.readingLayout.accordion')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('customization.readingLayout.list')).toHaveCount(0)
    const preview = page.getByTestId('customization.preview')
    await expect(preview.getByTestId('customization.readingGallery')).toHaveAttribute('data-layout', 'accordion')
    await page.getByTestId('customization.readingLayout.depth').click()
    await expect(page.getByTestId('customization.readingLayout.depth')).toHaveAttribute('aria-checked', 'true')
    await expect(page).toHaveURL(/\/profile\/customization\/?$/)
    await expect(preview.getByTestId('customization.readingGallery')).toHaveAttribute('data-layout', 'depth')
    await expect(page.getByTestId('customization.bookOpenSection')).toBeVisible()
    await expect(page.getByTestId('customization.bookOpen.sheet')).toBeChecked()
    await expect(page.getByTestId('customization.bookOpen.page')).not.toBeChecked()
    await page.getByTestId('customization.bookOpen.page').click()
    await expect(page.getByTestId('customization.bookOpen.page')).toBeChecked()
    expect(await persisted(page, 'libellus-book-presentation')).toBe('page')
    await page.reload()
    await expect(page.getByTestId('customization.bookOpen.page')).toBeChecked()
    await page.goto('/library')
    await page.getByTestId('library.segment.reading').click()
    await page.getByTestId('library.entry').first().click()
    await expect(page).toHaveURL(/\/book\/[0-9a-f-]{36}$/)
    await expect(page.getByTestId('book.back')).toBeVisible()
    await expect(page.getByTestId('book.sheet')).toHaveCount(0)
    await page.goto('/profile/customization')
    await page.getByTestId('customization.bookOpen.sheet').click()
    await expect(page.getByTestId('customization.bookOpen.sheet')).toBeChecked()
    expect(await persisted(page, 'libellus-book-presentation')).toBeNull()
    await page.goto('/library')
    await page.getByTestId('library.segment.reading').click()
    await page.getByTestId('library.entry').first().click()
    await expect(page.getByTestId('book.sheet')).toBeVisible()
    await page.getByTestId('book.sheet.close').click()
    await expect(page).toHaveURL(/\/library\/?$/)
    await page.goto('/profile/customization')
    await page.getByTestId('customization.bookOpen.page').click()
    await page.getByTestId('customization.reset').click()
    await expect(page.getByTestId('customization.bookOpen.sheet')).toBeChecked()
    expect(await persisted(page, 'libellus-book-presentation')).toBeNull()
    await expect(page.getByTestId('customization.readingLayout.accordion')).toHaveAttribute('aria-checked', 'true')
    await expect(preview.getByTestId('customization.readingGallery')).toHaveAttribute('data-layout', 'accordion')
    await page.goto('/')
    await expect(page.getByTestId('home.readingGallery')).toHaveAttribute('data-layout', 'accordion')
  } finally {
    for (const id of ids) await library.removeFromLibrary(id)
  }
})

test.describe('Customization at 200% text', () => {
  test.use({ viewport: { width: 360, height: 844 }, locale: 'de-DE' })

  test('the native picker, option tiles and the longer German Reset fit without sideways clipping', async ({ page }) => {
    await signedIn(page)
    await page.goto('/profile/customization')
    const reset = page.getByTestId('customization.reset')
    await expect(reset).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('lang', 'de')
    await page.evaluate(async () => {
      document.documentElement.style.fontSize = '200%'
      await document.fonts.ready
    })
    await expectNoSideScroll(page, 'Customization at 200% text')
    await expect(page.getByTestId('customization.accent.custom')).toBeInViewport({ ratio: 1 })
    const tileGroups = [
      {
        id: 'customization.glass',
        options: [
          ['customization.glass.strong', de.customization.glassOption.strong],
          ['customization.glass.medium', de.customization.glassOption.medium],
          ['customization.glass.off', de.customization.glassOption.off],
        ],
      },
      {
        id: 'customization.titles',
        options: [
          ['customization.titles.serif', de.customization.titlesOption.serif],
          ['customization.titles.sans', de.customization.titlesOption.sans],
        ],
      },
    ] as const
    for (const { id, options } of tileGroups) {
      const group = page.getByTestId(id)
      for (const [testid, caption] of options) {
        const input = group.getByTestId(testid)
        await expect(input).toHaveAccessibleName(caption)
        const text = input.locator('xpath=following-sibling::span[not(@aria-hidden)][1]')
        await expect(text).toHaveText(caption)
        expect(await text.evaluate((el) => {
          const tile = el.parentElement
          if (!tile) throw new Error('expected the tile')
          const tileBox = tile.getBoundingClientRect()
          const range = document.createRange()
          range.selectNodeContents(el)
          const rects = [...range.getClientRects()].filter(rect => rect.width > 0)
          return rects.length > 0 &&
            rects.every(rect => rect.left >= tileBox.left - 0.5 && rect.right <= tileBox.right + 0.5) &&
            tile.scrollWidth <= tile.clientWidth + 1
        })).toBe(true)
        await input.scrollIntoViewIfNeeded()
        await expect(input).toBeInViewport({ ratio: 1 })
        await input.click({ trial: true })
      }
    }
    await reset.scrollIntoViewIfNeeded()
    await expect(reset).toBeInViewport({ ratio: 1 })
    expect(await reset.evaluate(el => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth)).toBe(true)
  })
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

    // A keyboard choice under Reduce Motion hands the check over immediately.
    await swatch('sky').press('Space')
    await expect(swatch('sky')).toBeFocused()
    await expect(swatch('sky')).toHaveAttribute('aria-pressed', 'true')
    await expect(swatch('sky').locator('svg')).toHaveCSS('opacity', '1')
    await expect(swatch('rose').locator('svg')).toHaveCSS('opacity', '0')
    expect(await swatch('sky').evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0)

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
    const previewTitle = page.getByTestId('customization.entryTitle').first()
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
    await expect(page.getByTestId('customization.readingLayout.accordion')).toHaveAttribute('aria-checked', 'false')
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

test('the Live shelf preview shows the three newest current reads read-only, mirrors Accordion/Depth and List immediately, and navigates without writes', async ({ page }) => {
  const member = await signedIn(page)
  const library = createLibrary(member.client)
  const ids: string[] = []
  const reads = [
    { title: 'Paper Moon', book: paperMoon(), page: 52, total: 288, percent: 18, daysAgo: 0 },
    { title: 'Orchard', book: previewBook('Orchard', 300), page: 30, total: 300, percent: 10, daysAgo: 1 },
    { title: 'Moonrise', book: previewBook('Moonrise', 300), page: 90, total: 300, percent: 30, daysAgo: 2 },
    { title: 'Hidden Fourth', book: previewBook('Hidden Fourth', 300), page: 120, total: 300, percent: 40, daysAgo: 3 },
  ]
  try {
    for (const read of reads) {
      const added = await library.addToLibrary(read.book, { status: 'reading', startedOn: addDays(isoDay(), -read.daysAgo) })
      expect(added.error).toBeNull()
      const entry = defined(added.data)
      ids.push(entry.id)
      expect((await library.updateProgress(entry.id, { page: read.page })).error).toBeNull()
    }
    const before = await Promise.all(ids.map(async (id) => {
      const entry = defined((await library.entry(id)).data)
      return {
        status: entry.status,
        page: entry.latestSession?.progressPage ?? null,
        percent: entry.latestSession?.progressPercent ?? null,
        updatedAt: entry.latestSession?.progressUpdatedAt ?? null,
        sessions: defined((await library.sessions(id)).data).length,
      }
    }))

    // Home's current card for the newest read: the preview must agree on title face and progress.
    await page.reload()
    const homeCard = page.getByTestId('home.readingCard').first()
    const homeTitle = homeCard.getByTestId('home.entryTitle')
    await expect(homeTitle).toHaveText('Paper Moon')
    await expect.poll(() => fontOf(homeTitle)).toMatch(/Newsreader/)
    const homeFont = await fontOf(homeTitle)
    const homeProgress = {
      value: await homeCard.getByTestId('home.progressValue').textContent(),
      total: await homeCard.getByTestId('home.progressTotal').textContent(),
      percent: await homeCard.getByTestId('home.progressPercent').textContent(),
    }

    await page.goto('/profile/customization')
    const preview = page.getByTestId('customization.preview')
    await expect(preview).toBeVisible()
    await expect(preview.locator('h3')).toHaveCount(0)
    await expect(preview.getByTestId('customization.readingCount')).toHaveCount(0)
    await expect(preview.getByTestId('customization.previewLabel')).toHaveCount(0)

    // List fallback: real rows, newest first, capped at three.
    await expect(preview.getByTestId('customization.readingLayout.accordion')).not.toBeChecked()
    await expect(preview.getByTestId('customization.readingLayout.depth')).not.toBeChecked()
    await expect(preview.getByTestId('customization.readingGallery')).toHaveCount(0)
    const previewCards = preview.getByTestId('customization.readingCard')
    await expect(previewCards).toHaveCount(3)
    await expect(preview.getByTestId('customization.entryTitle')).toHaveText(['Paper Moon', 'Orchard', 'Moonrise'])
    const percent = (value: number) => en.book.progress.percent.replace('{percent}', String(value))
    for (const [index, read] of reads.slice(0, 3).entries()) {
      const card = previewCards.nth(index)
      await expect(card).toHaveJSProperty('tagName', 'ARTICLE')
      await expect(card.getByTestId('customization.readingCardCover')).toBeVisible()
      await expect(card.getByTestId('customization.entry')).toHaveJSProperty('tagName', 'DIV')
      await expect(card.getByTestId('customization.entryTitle')).toHaveText(read.title)
      await expect(card).toContainText('Ray Arden')
      await expect(card.getByTestId('customization.progressValue')).toHaveText(String(read.page))
      await expect(card.getByTestId('customization.progressTotal')).toHaveText(String(read.total))
      await expect(card.getByTestId('customization.progressPercent')).toHaveText(percent(read.percent))
      await expect(card.getByTestId('customization.progressBar')).toHaveAttribute('aria-valuenow', String(read.percent))
      await expect(card.locator('a, button, input, select')).toHaveCount(0)
    }
    await expect.poll(() => fontOf(previewCards.first().getByTestId('customization.entryTitle'))).toBe(homeFont)
    await expect(previewCards.first().getByTestId('customization.progressValue')).toHaveText(homeProgress.value ?? '')
    await expect(previewCards.first().getByTestId('customization.progressTotal')).toHaveText(homeProgress.total ?? '')
    await expect(previewCards.first().getByTestId('customization.progressPercent')).toHaveText(homeProgress.percent ?? '')
    for (const id of ['customization.state', 'customization.notice', 'customization.update', 'customization.undo', 'customization.finish', 'customization.theEnd', 'customization.together.more', 'customization.progressGain']) {
      await expect(page.getByTestId(id)).toHaveCount(0)
    }
    await expect(preview.locator('select')).toHaveCount(0)

    // Accordion switches immediately, with the real gallery and navigation, no page change.
    const accordion = page.getByTestId('customization.readingLayout.accordion')
    const depth = page.getByTestId('customization.readingLayout.depth')
    await expect(accordion).not.toBeChecked()
    await expect(depth).not.toBeChecked()
    await accordion.click()
    await expect(page).toHaveURL(/\/profile\/customization\/?$/)
    await expect(accordion).toBeChecked()
    await expect(depth).not.toBeChecked()
    const gallery = preview.getByTestId('customization.readingGallery')
    await expect(gallery).toBeVisible()
    await expect(gallery).toHaveAttribute('data-layout', 'accordion')
    await expect(preview.getByTestId('customization.readingStage')).toBeVisible()
    await expect(preview.getByTestId('customization.readingNeighbour')).toHaveCount(2)
    await expect(preview.getByTestId('customization.readingPick')).toHaveCount(3)
    const collapsedSpines = gallery.locator('.book:has(article[inert])')
    const spinePercents = collapsedSpines.getByTestId('customization.spinePercent')
    await expect(collapsedSpines).toHaveCount(2)
    await expect(spinePercents).toHaveText([percent(10), percent(30)])
    // The spine is dark cloth in both themes, so even on paper it needs dark-room inkFaint.
    await expect(spinePercents.first()).toHaveCSS('color', 'rgba(238, 231, 220, 0.56)')
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect(spinePercents.first()).toHaveCSS('color', 'rgba(238, 231, 220, 0.56)')
    await page.emulateMedia({ colorScheme: 'light' })
    await expect(spinePercents.first()).toHaveCSS('text-align', 'center')
    await expect(spinePercents.first()).toHaveCSS('bottom', '10px')
    const activeCard = () => gallery.locator('article:not([inert])')
    await expect(activeCard()).toHaveCount(1)
    await expect(activeCard().getByTestId('customization.entryTitle')).toHaveText('Paper Moon')
    await preview.getByTestId('customization.readingNeighbour').last().click()
    await expect(activeCard()).toHaveCount(1)
    await expect(activeCard().getByTestId('customization.entryTitle')).toHaveText('Moonrise')
    await expect(preview.getByTestId('customization.readingPick').nth(2)).toHaveAttribute('aria-pressed', 'true')
    await expect(activeCard().locator('a, button, input, select')).toHaveCount(0)

    // Gallery switches immediately too, with no motion under Reduce Motion, and its picker navigates the gallery.
    await depth.click()
    await expect(page).toHaveURL(/\/profile\/customization\/?$/)
    await expect(depth).toBeChecked()
    await expect(accordion).not.toBeChecked()
    await expect(gallery).toHaveAttribute('data-layout', 'depth')
    await expect(gallery).not.toHaveAttribute('data-switch')
    await expect(activeCard()).toHaveCSS('box-shadow', /12px 28px/)
    const picks = preview.getByTestId('customization.readingPick')
    await expect(picks).toHaveCount(3)
    await picks.first().click()
    await expect(activeCard()).toHaveCount(1)
    await expect(activeCard().getByTestId('customization.entryTitle')).toHaveText('Paper Moon')
    await expect(activeCard().locator('a, button, input, select')).toHaveCount(0)
    for (const id of ['customization.state', 'customization.notice', 'customization.update', 'customization.undo', 'customization.finish', 'customization.together.more']) {
      await expect(page.getByTestId(id)).toHaveCount(0)
    }

    // Gallery navigation and layout switching never wrote to the repository.
    for (const [index, id] of ids.entries()) {
      const entry = defined((await library.entry(id)).data)
      expect({
        status: entry.status,
        page: entry.latestSession?.progressPage ?? null,
        percent: entry.latestSession?.progressPercent ?? null,
        updatedAt: entry.latestSession?.progressUpdatedAt ?? null,
        sessions: defined((await library.sessions(id)).data).length,
      }).toEqual(before[index])
    }
  } finally {
    for (const id of ids) await library.removeFromLibrary(id)
  }
})

test.describe('the Accordion / Gallery switch with full motion', () => {
  test.use({ reducedMotion: 'no-preference' })

  test('fans the cards between Accordion and Gallery, then settles cleanly', async ({ page }) => {
    const { client } = await signedIn(page)
    const { library, ids } = await seedReading(client)
    try {
      await page.goto('/profile/customization')
      const accordion = page.getByTestId('customization.readingLayout.accordion')
      const galleryButton = page.getByTestId('customization.readingLayout.depth')
      await accordion.click()
      const gallery = page.getByTestId('customization.readingGallery')
      await expect(gallery).toHaveAttribute('data-layout', 'accordion')
      await expect(gallery).not.toHaveAttribute('data-switch')

      await galleryButton.click()
      await expect(gallery).toHaveAttribute('data-layout', 'depth')
      await expect(gallery).toHaveAttribute('data-switch', 'to-gallery')
      await expect(gallery).not.toHaveAttribute('data-switch', { timeout: 2000 })
      await expect(gallery.getByTestId('customization.readingCard')).toHaveCount(2)

      await accordion.click()
      await expect(gallery).toHaveAttribute('data-layout', 'accordion')
      await expect(gallery).toHaveAttribute('data-switch', 'to-accordion')
      await expect(gallery).not.toHaveAttribute('data-switch', { timeout: 2000 })
      await expect(gallery.getByTestId('customization.readingNeighbour')).toHaveCount(1)
    } finally {
      for (const id of ids) await library.removeFromLibrary(id)
    }
  })
})

test('with one current read, the preview shows that single card and the single hint in every layout', async ({ page }) => {
  const member = await signedIn(page)
  const library = createLibrary(member.client)
  const added = await library.addToLibrary(paperMoon(), { status: 'reading', startedOn: isoDay() })
  expect(added.error).toBeNull()
  const entry = defined(added.data)
  expect((await library.updateProgress(entry.id, { page: 52 })).error).toBeNull()
  try {
    await page.goto('/profile/customization')
    const preview = page.getByTestId('customization.preview')
    await expect(preview).toBeVisible()
    await expect(preview.locator('h3')).toHaveCount(0)
    await expect(preview.getByTestId('customization.readingCount')).toHaveCount(0)
    await expect(preview.getByTestId('customization.previewLabel')).toHaveCount(0)
    await expect(preview.getByTestId('customization.readingGallery')).toHaveCount(0)
    const card = preview.getByTestId('customization.readingCard')
    await expect(card).toHaveCount(1)
    await expect(card.getByTestId('customization.readingCardCover')).toBeVisible()
    await expect(card.getByTestId('customization.entryTitle')).toHaveText('Paper Moon')
    await expect(card).toContainText('Ray Arden')
    const percent = en.book.progress.percent.replace('{percent}', '18')
    await expect(card.getByTestId('customization.progressValue')).toHaveText('52')
    await expect(card.getByTestId('customization.progressTotal')).toHaveText('288')
    await expect(card.getByTestId('customization.progressPercent')).toHaveText(percent)
    await expect(card.getByTestId('customization.progressBar')).toHaveAttribute('aria-valuenow', '18')
    await expect(card.locator('a, button, input, select')).toHaveCount(0)
    await expect(preview.getByTestId('customization.empty')).toHaveText(en.customization.single)
    for (const id of ['customization.state', 'customization.notice', 'customization.update', 'customization.undo', 'customization.finish', 'customization.together.more']) {
      await expect(page.getByTestId(id)).toHaveCount(0)
    }

    await page.getByTestId('customization.readingLayout.accordion').click()
    await expect(page).toHaveURL(/\/profile\/customization\/?$/)
    await expect(preview.getByTestId('customization.readingGallery')).toHaveCount(0)
    await expect(preview.getByTestId('customization.readingCard')).toHaveCount(1)
    await expect(preview.getByTestId('customization.empty')).toHaveText(en.customization.single)
    await page.getByTestId('customization.readingLayout.depth').click()
    await expect(page).toHaveURL(/\/profile\/customization\/?$/)
    await expect(preview.getByTestId('customization.readingGallery')).toHaveCount(0)
    await expect(preview.getByTestId('customization.readingCard')).toHaveCount(1)
  } finally {
    await library.removeFromLibrary(entry.id)
  }
})

test('with nothing being read, the preview shows the quiet empty line', async ({ page }) => {
  await signedIn(page)
  await page.goto('/profile/customization')
  const preview = page.getByTestId('customization.preview')
  await expect(preview).toBeVisible()
  await expect(preview.locator('h3')).toHaveCount(0)
  await expect(preview.getByTestId('customization.readingCount')).toHaveCount(0)
  await expect(preview.getByTestId('customization.previewLabel')).toHaveCount(0)
  await expect(preview.getByTestId('customization.empty')).toHaveText(en.customization.empty)
  await expect(preview.getByTestId('customization.readingGallery')).toHaveCount(0)
  await expect(preview.getByTestId('customization.readingCard')).toHaveCount(0)
  await expect(preview.getByTestId('customization.entryTitle')).toHaveCount(0)
  await expect(page.getByTestId('customization.state')).toHaveCount(0)
  await expect(page.getByTestId('customization.notice')).toHaveCount(0)
})
