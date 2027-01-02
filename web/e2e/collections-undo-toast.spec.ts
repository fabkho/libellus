import { expect, type Page } from '@playwright/test'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { createCollections } from '../app/data/collections'
import { createLibrary } from '../app/data/library'
import { catalogueEdition } from '../tests/support/buddy'
import type { TestMember } from '../tests/support/member'
import { test } from './fixtures'
import { expectAccessible, expectNoSideScroll, goto, signedIn, untilStill } from './support'
import { must } from './collectionsDrag'

/**
 * The Collection removal Undo toast (components/collections/CollectionUndoNote.vue, mounted in
 * pages/collections/[id].vue): removing a Book through the existing Book page Collections picker
 * and coming back to the Collection shows the pill above the tab bar; Undo puts the Book back at
 * its exact place. Fresh members only: the owner's Library is never seeded. The swipe removal
 * gesture itself belongs to H2.
 */
test.use({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' })

const LONG_NAME = 'A Shelf With A Rather Long Name For Undo Toasts'
const LONG_TITLE = 'A Very Long Title That Wraps Across More Than One Line On A Narrow Phone'

let cleanup: (() => Promise<void>) | undefined

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  if (cleanup) await cleanup()
  cleanup = undefined
})

function removedText(title: string, name: string) {
  return en.collection.removed.replace('{title}', title).replace('{name}', name)
}

async function seedCollection(member: TestMember, name: string, titles: readonly string[]) {
  const library = createLibrary(member.client)
  const collections = createCollections(member.client)
  const made = await collections.create(name)
  if (made.error || !made.data) throw new Error(`Fixture failed: ${String(made.error)}`)
  const id = made.data.id
  const entries = []
  cleanup = async () => {
    await collections.delete(id).catch(() => undefined)
    for (const entry of entries) await library.removeFromLibrary(entry.id).catch(() => undefined)
  }
  for (const title of titles) {
    const added = await library.addToLibrary(catalogueEdition(title))
    if (added.error || !added.data) throw new Error(`Fixture failed: ${String(added.error)}`)
    entries.push(added.data)
    const put = await collections.addEntry(id, added.data.book)
    if (put.error) throw new Error(`Fixture failed: ${String(put.error)}`)
  }
  return { id, titles: entries.map((entry) => entry.book.title) }
}

async function openEntry(page: Page, title: string) {
  const row = page.getByTestId('collection.entry').filter({ hasText: title })
  await expect(row).toHaveCount(1)
  await row.getByTestId('collection.entryLink').click()
  await expect(page).toHaveURL(/\/book\//)
  await expect(page.getByTestId('book.addToCollection')).toBeVisible()
  await untilStill(page)
}

async function removeOnBookPage(page: Page, collectionName: string) {
  const add = page.getByTestId('book.addToCollection')
  await add.scrollIntoViewIfNeeded()
  await add.click()
  await expect(page.getByTestId('picker')).toBeVisible()
  await untilStill(page)
  const row = page.getByTestId('picker.collection').filter({ hasText: collectionName })
  await expect(row).toHaveAttribute('aria-checked', 'true')
  await row.click()
  await expect(row).toHaveAttribute('aria-checked', 'false')
  await page.getByTestId('picker.close').click()
  await expect(page.getByTestId('picker')).toBeHidden()
  await untilStill(page)
}

async function backToCollection(page: Page, id: string, name: string) {
  await page.getByTestId('book.sheet.close').click()
  await expect(page).toHaveURL(new RegExp(`/collections/${id}$`))
  await expect(page.getByTestId('collection.title')).toHaveText(name)
  await untilStill(page)
}

async function removeAndReturn(page: Page, seeded: { id: string; titles: string[] }, name: string, title: string) {
  await openEntry(page, title)
  await removeOnBookPage(page, name)
  await backToCollection(page, seeded.id, name)
}

test('removal shows the toast above the tab bar; Undo restores the exact place, count and announces it', async ({ page }) => {
  test.setTimeout(120_000)
  const member = await signedIn(page)
  const seeded = await seedCollection(member, LONG_NAME, ['Undo Alpha', LONG_TITLE, 'Undo Charlie'])
  const [first, middle, last] = seeded.titles
  await goto(page, `/collections/${seeded.id}`)
  await untilStill(page)
  await expect(page.getByTestId('collection.entryTitle')).toHaveText(seeded.titles)
  await expect(page.getByTestId('collection.summary')).toContainText('3 books')

  await removeAndReturn(page, seeded, LONG_NAME, must(middle))
  const toast = page.getByTestId('collectionUndo')
  await expect(toast).toBeVisible()
  await expect(toast).toHaveAttribute('role', 'status')
  await expect(page.getByTestId('collectionUndo.message')).toHaveText(removedText(must(middle), LONG_NAME))
  await expect(page.getByTestId('collection.entryTitle')).toHaveText([must(first), must(last)])
  await expect(page.getByTestId('collection.summary')).toContainText('2 books')

  const undo = page.getByTestId('collectionUndo.undo')
  await expect(undo).toBeVisible()
  await expect(undo).toHaveText(en.collection.undo)
  await expect(undo).toBeEnabled()
  const target = await undo.evaluate((el) => {
    const after = getComputedStyle(el, '::after')
    return { height: Number.parseFloat(after.height), minWidth: Number.parseFloat(after.minWidth) }
  })
  expect(target.height).toBeGreaterThanOrEqual(44)
  expect(target.minWidth).toBeGreaterThanOrEqual(44)

  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 800 })
    await untilStill(page)
    await expectNoSideScroll(page, `the Collection page with the Undo toast at ${width} px`)
    const box = must(await toast.boundingBox())
    const tabs = must(await page.getByTestId('shell.tabs').boundingBox())
    expect(box.y + box.height, `${width} px: toast above the tab bar`).toBeLessThanOrEqual(tabs.y + 0.5)
    expect(box.x, `${width} px: toast left inset`).toBeGreaterThanOrEqual(11.5)
    expect(box.x + box.width, `${width} px: toast right edge`).toBeLessThanOrEqual(width - 11.5 + 0.5)
    expect(await toast.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), `${width} px: toast does not overflow`).toBe(true)
    const button = must(await undo.boundingBox())
    expect(button.x, `${width} px: Undo inside the toast`).toBeGreaterThanOrEqual(box.x)
    expect(button.x + button.width, `${width} px: Undo inside the toast`).toBeLessThanOrEqual(box.x + box.width + 0.5)
    expect(await toast.evaluate((el) => getComputedStyle(el.parentElement ?? el).zIndex), `${width} px: toast layer`).toBe('30')
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await untilStill(page)
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(toast).toBeVisible()
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(toast).toBeVisible()

  // Not focus-stealing on appearance; the native button is in the tab order and takes focus.
  await expect(undo).not.toBeFocused()
  expect(await undo.evaluate((el) => (el as HTMLButtonElement).tabIndex)).toBe(0)
  await undo.focus()
  await expect(undo).toBeFocused()

  // Hold the restore open so the toast stays on screen (with its busy state) through the a11y scan.
  let restores = 0
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  await page.route('**/rest/v1/rpc/restore_collection_entry', async (route) => {
    restores++
    await gate
    await route.continue()
  })
  await page.keyboard.press('Enter')
  await expect.poll(() => restores).toBe(1)
  await expect(undo).toBeDisabled()
  await expect(undo).toHaveText(en.collection.undoing)

  await expectAccessible(page, 'Collection with the Undo toast')

  release()
  await expect(toast).toBeHidden()
  const restored = en.collection.restored.replace('{title}', must(middle)).replace('{name}', LONG_NAME)
  await expect(page.getByTestId('collectionUndo.announcement')).toHaveText(restored)
  await expect(page.getByTestId('collection.entryTitle')).toHaveText(seeded.titles)
  await expect(page.getByTestId('collection.summary')).toContainText('3 books')

  await page.reload()
  await untilStill(page)
  await expect(page.getByTestId('collection.entryTitle')).toHaveText(seeded.titles)
})

test('the Undo toast goes by itself after 5 s and the removed Book stays off the Collection', async ({ page }) => {
  test.setTimeout(120_000)
  const member = await signedIn(page)
  const seeded = await seedCollection(member, 'Timeout shelf', ['Timeout Alpha', 'Timeout Bravo', 'Timeout Charlie'])
  const [first, middle, last] = seeded.titles
  await goto(page, `/collections/${seeded.id}`)
  await untilStill(page)
  await openEntry(page, must(middle))
  await removeOnBookPage(page, 'Timeout shelf')
  await page.getByTestId('book.sheet.close').click()
  const toast = page.getByTestId('collectionUndo')
  await expect(page).toHaveURL(new RegExp(`/collections/${seeded.id}$`))
  await expect(page.getByTestId('book.sheet')).toBeHidden()
  await untilStill(page)
  const startedAt = Date.now()
  await toast.waitFor({ state: 'visible' })
  await expect(page.getByTestId('collection.title')).toHaveText('Timeout shelf')
  await expect(page.getByTestId('collectionUndo.message')).toHaveText(removedText(must(middle), 'Timeout shelf'))
  await page.waitForTimeout(3500)
  await expect(toast).toBeVisible()
  await expect(toast).toBeHidden({ timeout: 3000 })
  const elapsed = Date.now() - startedAt
  expect(elapsed, 'the toast stays a full 5 s once uncovered').toBeGreaterThanOrEqual(4700)
  expect(elapsed).toBeLessThan(7500)
  await expect(page.getByTestId('collection.entryTitle')).toHaveText([must(first), must(last)])
  await page.reload()
  await untilStill(page)
  await expect(page.getByTestId('collection.entryTitle')).toHaveText([must(first), must(last)])
})

test('leaving the Collection before the timer drops the toast and its pending Undo', async ({ page }) => {
  test.setTimeout(120_000)
  const member = await signedIn(page)
  const seeded = await seedCollection(member, 'Leaving shelf', ['Leaving Alpha', 'Leaving Bravo', 'Leaving Charlie'])
  const [first, middle, last] = seeded.titles
  await goto(page, '/collections')
  const item = page.getByTestId('collections.item').filter({ hasText: 'Leaving shelf' })
  await expect(item).toBeVisible()
  await item.click()
  await expect(page.getByTestId('collection.title')).toHaveText('Leaving shelf')
  await untilStill(page)
  await removeAndReturn(page, seeded, 'Leaving shelf', must(middle))
  await expect(page.getByTestId('collectionUndo')).toBeVisible()

  await page.getByTestId('collection.back').click()
  await expect(page).toHaveURL(/\/collections\/?$/)
  await untilStill(page)
  await expect(page.getByTestId('collectionUndo')).toHaveCount(0)
  await page.getByTestId('collections.item').filter({ hasText: 'Leaving shelf' }).click()
  await expect(page.getByTestId('collection.title')).toHaveText('Leaving shelf')
  await untilStill(page)
  await expect(page.getByTestId('collection.entryTitle')).toHaveText([must(first), must(last)])
  await page.waitForTimeout(500)
  await expect(page.getByTestId('collectionUndo')).toHaveCount(0)
})

test('a second removal replaces the single toast and resets its message', async ({ page }) => {
  test.setTimeout(120_000)
  const member = await signedIn(page)
  const seeded = await seedCollection(member, 'Replacement shelf', ['Replace Alpha', 'Replace Bravo', 'Replace Charlie'])
  const [first, middle, last] = seeded.titles
  await goto(page, `/collections/${seeded.id}`)
  await untilStill(page)
  await removeAndReturn(page, seeded, 'Replacement shelf', must(last))
  await expect(page.getByTestId('collectionUndo.message')).toHaveText(removedText(must(last), 'Replacement shelf'))
  await expect(page.getByTestId('collectionUndo')).toHaveCount(1)

  await removeAndReturn(page, seeded, 'Replacement shelf', must(middle))
  await expect(page.getByTestId('collectionUndo')).toHaveCount(1)
  await expect(page.getByTestId('collectionUndo.message')).toHaveText(removedText(must(middle), 'Replacement shelf'))
  await expect(page.getByTestId('collection.entryTitle')).toHaveText([must(first)])
  await page.waitForTimeout(2000)
  await expect(page.getByTestId('collectionUndo')).toBeVisible()

  await page.getByTestId('collectionUndo.undo').click()
  await expect(page.getByTestId('collectionUndo')).toBeHidden()
  await expect(page.getByTestId('collection.entryTitle')).toHaveText([must(first), must(middle)])
  await expect(page.getByTestId('collection.summary')).toContainText('2 books')
})

test('Undo is disabled while restoring and a second press makes no second call', async ({ page }) => {
  test.setTimeout(120_000)
  const member = await signedIn(page)
  const seeded = await seedCollection(member, 'Busy shelf', ['Busy Alpha', 'Busy Bravo', 'Busy Charlie'])
  const [, middle] = seeded.titles
  await goto(page, `/collections/${seeded.id}`)
  await untilStill(page)
  await removeAndReturn(page, seeded, 'Busy shelf', must(middle))
  await expect(page.getByTestId('collectionUndo')).toBeVisible()

  let restoreCalls = 0
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  await page.route('**/rest/v1/rpc/restore_collection_entry', async (route) => {
    restoreCalls++
    await gate
    await route.continue()
  })

  const undo = page.getByTestId('collectionUndo.undo')
  await undo.click()
  await expect.poll(() => restoreCalls).toBe(1)
  await expect(undo).toBeDisabled()
  await expect(undo).toHaveText(en.collection.undoing)
  await expect(undo).toHaveAttribute('aria-busy', 'true')
  await undo.evaluate((el) => (el as HTMLButtonElement).click())
  await page.waitForTimeout(150)
  expect(restoreCalls).toBe(1)

  release()
  await expect(page.getByTestId('collectionUndo')).toBeHidden()
  await expect(page.getByTestId('collection.entryTitle')).toHaveText(seeded.titles)
  await expect(page.getByTestId('collection.summary')).toContainText('3 books')
  expect(restoreCalls).toBe(1)
})

test('a refused Undo shows the mapped error as a quiet alert after the toast clears', async ({ page }) => {
  test.setTimeout(120_000)
  const member = await signedIn(page)
  const seeded = await seedCollection(member, 'Refused shelf', ['Refused Alpha', 'Refused Bravo', 'Refused Charlie'])
  const [first, middle, last] = seeded.titles
  await goto(page, `/collections/${seeded.id}`)
  await untilStill(page)
  await removeAndReturn(page, seeded, 'Refused shelf', must(middle))
  await expect(page.getByTestId('collectionUndo')).toBeVisible()

  await page.route('**/rest/v1/rpc/restore_collection_entry', (route) =>
    route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ code: '23505', message: 'position_taken', details: null, hint: null }),
    }),
  )
  await page.getByTestId('collectionUndo.undo').click()
  const alert = page.getByTestId('collectionUndo.error')
  await expect(alert).toBeVisible()
  await expect(alert).toHaveAttribute('role', 'alert')
  await expect(alert).toHaveText(en.collections.error.position_taken)
  await expect(page.getByTestId('collectionUndo')).toBeHidden()
  await expect(page.getByTestId('collection.entryTitle')).toHaveText([must(first), must(last)])
  await expect(page.getByTestId('collection.summary')).toContainText('2 books')
  await expect(alert).toBeHidden({ timeout: 7000 })
})
