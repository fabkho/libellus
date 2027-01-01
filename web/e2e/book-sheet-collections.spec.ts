import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Locator, type Page } from '@playwright/test'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { createCollections } from '../app/data/collections'
import { createLibrary } from '../app/data/library'
import { catalogueEdition } from '../tests/support/buddy'
import { test } from './fixtures'
import { recordedShelf } from './shelfOwner'
import { expectAccessible, expectNoSideScroll, goto, recordedApple, signedInAsOwner, untilStill } from './support'

/**
 * The Book sheet's Collections row: one whole-row button (icon, title, summary,
 * chevron) opens the picker from anywhere on the row and from the keyboard, with
 * no collection chips beneath it. The standalone Book page keeps its chips.
 */
test.describe.configure({ mode: 'serial' })
test.use({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' })

const SHOT_DIR = process.env.COLLECTIONS_ROW_SHOTS
async function shot(page: Page, name: string) {
  if (!SHOT_DIR) return
  mkdirSync(SHOT_DIR, { recursive: true })
  await page.screenshot({ path: join(SHOT_DIR, name) })
}

async function closePicker(page: Page) {
  await page.getByTestId('picker.cancel').click()
  await expect(page.getByTestId('picker')).toBeHidden()
  await untilStill(page)
}

async function expectPickerOpens(page: Page, row: Locator, target: Locator | 'row-end') {
  if (target === 'row-end') {
    const box = await row.boundingBox()
    if (!box) throw new Error('expected the Collections row box')
    await row.click({ position: { x: box.width / 2, y: box.height - 4 } })
  } else {
    await target.click()
  }
  await expect(page.getByTestId('picker')).toBeVisible()
  await untilStill(page)
  await closePicker(page)
}

let cleanup: (() => Promise<void>) | undefined

test.afterEach(async () => {
  if (cleanup) await cleanup()
  cleanup = undefined
})

test('the Book sheet Collections row is one tappable row with the collections in its summary, and the page keeps its chips', async ({ page }) => {
  test.setTimeout(120_000)
  await recordedShelf(page)
  await recordedApple(page)
  const owner = await signedInAsOwner(page)
  const library = createLibrary(owner.client)
  const added = await library.addToLibrary(catalogueEdition('Collections Row'))
  if (added.error || !added.data) throw new Error(`Fixture failed: ${String(added.error)}`)
  const entry = added.data

  const collections = createCollections(owner.client)
  const collectionIds: string[] = []
  // The owner's Library is shared across owner flows (serialized by signedInAsOwner): take the fixture back out.
  cleanup = async () => {
    await library.removeFromLibrary(entry.id).catch(() => undefined)
    for (const id of collectionIds) await collections.delete(id).catch(() => undefined)
  }
  const names = ['Sci-fi', 'Gifts', 'Gifts for Mum and the whole family']
  for (const name of names) {
    const made = await collections.create(name)
    if (made.error || !made.data) throw new Error(`Fixture failed: ${String(made.error)}`)
    collectionIds.push(made.data.id)
    const put = await collections.addEntry(made.data.id, entry.book)
    if (put.error) throw new Error(`Fixture failed: ${String(put.error)}`)
  }

  await goto(page, '/library')
  const entryRow = page.getByTestId('library.entry').filter({ hasText: entry.book.title })
  await expect(entryRow).toHaveCount(1)
  await entryRow.click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await untilStill(page)

  const sheet = page.getByTestId('book.sheet')
  const row = sheet.getByTestId('book.addToCollection')
  await row.scrollIntoViewIfNeeded()
  await untilStill(page)
  await expect(row).toBeVisible()
  await expect(row).toHaveRole('button')
  await expect(row).toHaveAttribute('type', 'button')
  await expect(row).toHaveAttribute('aria-haspopup', 'dialog')
  await expect(sheet.getByTestId('book.collection')).toHaveCount(0)
  await expect(sheet.locator('.collections-chips')).toHaveCount(0)
  expect(await row.evaluate((el) => el.querySelectorAll('a[href],button,input,select,textarea,[role="button"],[role="link"]').length)).toBe(0)

  const summary = row.locator('.collections-summary')
  for (const name of names) await expect(summary).toContainText(name)
  expect((await summary.innerText()).split('·').map((part) => part.trim()).sort()).toEqual([...names].sort())
  const box = await row.boundingBox()
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
  await shot(page, 'book-sheet-collections-row.png')

  // The whole row is the target: icon, title, summary, a blank part of the row and the chevron.
  await expectPickerOpens(page, row, row.locator('.collections-icon'))
  await expectPickerOpens(page, row, row.locator('.collections-title'))
  await expectPickerOpens(page, row, row.locator('.collections-summary'))
  await expectPickerOpens(page, row, 'row-end')
  await expectPickerOpens(page, row, row.locator('.add-chevron'))

  // Keyboard: focus shows an outline; Enter and Space open the picker and Escape closes it.
  await row.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('picker')).toBeVisible()
  await untilStill(page)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('picker')).toBeHidden()
  await untilStill(page)
  await expect(row).toBeFocused()
  const focus = await row.evaluate((el) => {
    const style = getComputedStyle(el)
    return { visible: el.matches(':focus-visible'), style: style.outlineStyle, width: Number.parseFloat(style.outlineWidth) }
  })
  expect(focus.visible).toBe(true)
  expect(focus.style).not.toBe('none')
  expect(focus.width).toBeGreaterThanOrEqual(2)
  await page.keyboard.press('Space')
  await expect(page.getByTestId('picker')).toBeVisible()
  await untilStill(page)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('picker')).toBeHidden()
  await untilStill(page)

  // 320 px: the row stays inside the sheet, wraps its long summary and still opens the picker.
  await page.setViewportSize({ width: 320, height: 700 })
  await untilStill(page)
  await expectNoSideScroll(page, 'the Book sheet Collections row at 320 px')
  const narrow = await row.boundingBox()
  expect(narrow?.width ?? 0).toBeLessThanOrEqual(320)
  expect(narrow?.height ?? 0).toBeGreaterThanOrEqual(44)
  const summaryFits = await summary.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
  expect(summaryFits).toBe(true)
  await shot(page, 'book-sheet-collections-row-320.png')
  await page.setViewportSize({ width: 390, height: 844 })
  await untilStill(page)
  await expectAccessible(page, 'the Book sheet Collections row')

  // The standalone page keeps its collection chip links and the Add to collection pill.
  await page.getByTestId('book.sheet.close').click()
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await untilStill(page)
  await goto(page, `/book/${entry.book.id}`)
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await expect(page.getByTestId('book.back')).toBeVisible()
  const pageRow = page.getByTestId('book.collections')
  await expect(pageRow.locator('.collections-chips')).toBeVisible()
  const chips = pageRow.getByTestId('book.collection')
  await expect(chips).toHaveCount(names.length)
  for (const name of names) await expect(pageRow.locator(`[data-testid="book.collection"][title="${name}"]`)).toBeVisible()
  const add = pageRow.getByTestId('book.addToCollection')
  await expect(add).toHaveText(en.collections.addTo)
  await expect(add).toHaveAttribute('aria-label', en.collections.addTo)
  await add.click()
  await expect(page.getByTestId('picker')).toBeVisible()
  await untilStill(page)
  await closePicker(page)
  await shot(page, 'book-page-collections.png')
  const firstChip = chips.first()
  const firstName = (await firstChip.innerText()).trim()
  await firstChip.click()
  await expect(page).toHaveURL(/\/collections\/[0-9a-f-]+$/)
  await expect(page.getByTestId('collection.title')).toHaveText(firstName)
})

test('offline, a Book not in the Library has its Collections row disabled and saying Offline', async ({ page }) => {
  test.setTimeout(90_000)
  await recordedShelf(page)
  await recordedApple(page)
  const owner = await signedInAsOwner(page)
  const library = createLibrary(owner.client)
  const added = await library.addToLibrary(catalogueEdition('Collections Offline'))
  if (added.error || !added.data) throw new Error(`Fixture failed: ${String(added.error)}`)
  const removed = await library.removeFromLibrary(added.data.id)
  if (removed.error) throw new Error(`Fixture failed: ${String(removed.error)}`)

  await page.getByTestId('shell.tab.search').click()
  await expect(page.getByTestId('search.query')).toBeVisible()
  await page.getByTestId('search.query').fill(added.data.book.title)
  const result = page.getByTestId('search.result').filter({ hasText: added.data.book.title }).first()
  await expect(result).toBeVisible()
  await result.click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await untilStill(page)

  const row = page.getByTestId('book.addToCollection')
  await row.scrollIntoViewIfNeeded()
  await expect(row).toBeEnabled()
  await expect(row.locator('.collections-summary')).toHaveText(en.collections.addTo)

  await page.context().setOffline(true)
  await expect(row).toBeDisabled()
  await expect(row.locator('.collections-summary')).toHaveText(en.common.offline)
  await expect(page.getByTestId('picker')).toHaveCount(0)
  await row.evaluate((el) => (el as HTMLElement).click())
  await expect(page.getByTestId('picker')).toHaveCount(0)

  await page.context().setOffline(false)
  await expect(row).toBeEnabled()
  await expect(row.locator('.collections-summary')).toHaveText(en.collections.addTo)
  await page.waitForLoadState('networkidle', { timeout: 5_000 })
})
