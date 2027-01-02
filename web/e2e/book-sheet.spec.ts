import { readFileSync, readdirSync } from 'node:fs'
import { expect } from '@playwright/test'
import { createLibrary } from '../app/data/library'
import { catalogueEdition } from '../tests/support/buddy'
import { E2E_OUTPUT } from './appEnv'
import { test } from './fixtures'
import { recordedShelf } from './shelfOwner'
import { atLayer, expectAccessible, goto, recordedApple, signedIn, signedInAsOwner, untilStill } from './support'


const need = <T>(value: T | null | undefined): T => {
  if (value == null) throw new Error('expected a value')
  return value
}
/**
 * The Book sheet is the only Book presentation for every signed-in member at every width.
 *
 * Covers: Library entry opens the sheet over the same Library DOM/segment/scroll, nested Options
 * above Book, Back/close restores; direct/cold `/book/<key>[?with=]` lands Home underneath with the
 * sheet preserving the layer URL, reload reopens and Back closes to Home; invalid keys show the
 * missing-Book notice; wide viewport and non-owner still open the sheet; close during slow load;
 * a failed lazy chunk shows a recoverable Retry in the shell (never the old page).
 */
test.describe.configure({ mode: 'serial' })
test.use({ viewport: { width: 390, height: 600 }, chunksMayBeMissing: true })

const TITLES = 14

async function seedLibrary(client: Parameters<typeof createLibrary>[0], count: number) {
  const library = createLibrary(client)
  const entries = []
  for (let i = 0; i < count; i++) {
    const added = await library.addToLibrary(catalogueEdition(`Sheet Library ${i + 1}`))
    if (added.error || !added.data) throw new Error(`Fixture failed: ${String(added.error)}`)
    entries.push(added.data)
  }
  return entries
}

/** A Library row in the viewport after scrolling down a little, so the list has a place to keep. */
async function scrolledLibraryRow(page: import('@playwright/test').Page) {
  await untilStill(page)
  await page.evaluate(() => window.scrollTo({ top: 220, behavior: 'instant' }))
  await untilStill(page)
  const scroll = await page.evaluate(() => Math.round(window.scrollY))
  const rows = page.getByTestId('library.entry')
  const count = await rows.count()
  let index = 0
  for (let i = 0; i < count; i++) {
    const box = await rows.nth(i).boundingBox()
    if (box && box.y > 110 && box.y + box.height < 520) {
      index = i
      break
    }
  }
  const row = rows.nth(index)
  const title = (await row.getByTestId('library.entryTitle').textContent()) ?? ''
  return { row, title, scroll }
}

/** The built DetailSheet chunk (its base name is a content hash in the static flows build). */
function detailSheetChunk(): string | null {
  const dir = new URL('_nuxt/', E2E_OUTPUT)
  try {
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.js')) continue
      const text = readFileSync(new URL(name, dir), 'utf8')
      if (text.includes('book.sheet') && (text.includes('`DetailSheet`') || text.includes('"DetailSheet"'))) return name
    }
  } catch {
    return null
  }
  return null
}

test('any member opens the Book sheet over the Library; Back, close, direct load, reload, wide viewport and slow load all stay in the sheet', async ({ page }) => {
  test.setTimeout(120_000)
  await recordedShelf(page)
  await recordedApple(page)
  const member = await signedIn(page)
  await seedLibrary(member.client, TITLES)
  await goto(page, '/library')
  await expect(page.getByTestId('library.entry')).toHaveCount(TITLES)
  await expect(page.getByTestId('library.segment.want_to_read')).toHaveAttribute('aria-selected', 'true')

  // Mark the Library DOM and its segment before opening the sheet.
  await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('[data-testid="library.swipeSurface"]')
    if (!root) throw new Error('expected library.swipeSurface')
    root.dataset.sheetInstance = 'kept'
    ;(window as unknown as { __sheetLibraryNode?: Element }).__sheetLibraryNode = root
  })

  // Tap the row: the sheet opens over the same Library page, at the Book's address.
  const { row, title, scroll } = await scrolledLibraryRow(page)
  await row.click()
  await expect(page).toHaveURL(/\/book\/[0-9a-f-]{36}$/)
  const bookUrl = page.url()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await expect(page.getByTestId('book.sheet')).toHaveClass(/sheet-full/)
  await expect(page.getByTestId('book.sheet')).toHaveAttribute('data-header-mode', 'fixed')
  await expect(page.getByTestId('book.sheet.close')).toBeVisible()
  await expect(page.getByTestId('book.title')).toHaveText(title)
  await expect(page.getByTestId('book.actions')).toBeVisible()
  await expect(page.getByTestId('book.back')).toHaveCount(0)
  await atLayer(page, 1)
  await expectAccessible(page, 'the Book sheet')

  // Scrolled past the hero: the compact header is the same layer and remains accessible.
  const sheetBody = page.getByTestId('book.sheet').locator('[data-sheet-body]')
  await sheetBody.evaluate((el) => { el.scrollTop = el.scrollHeight })
  await expect(page.getByTestId('book.sheet.header')).toHaveAttribute('data-compact', /.*/)
  await expectAccessible(page, 'the compact, scrolled Book sheet')
  await sheetBody.evaluate((el) => { el.scrollTop = 0 })
  await expect(page.getByTestId('book.sheet.header')).not.toHaveAttribute('data-compact')

  // Nested parent: Options opens above the Book at the same Book address; Back closes only Options.
  await page.getByTestId('book.options').click()
  await expect(page.getByTestId('bookOptions')).toBeVisible()
  await expectAccessible(page, 'the Book Options sheet over the Book')
  await expect(page).toHaveURL(bookUrl)
  await atLayer(page, 2)
  await page.goBack()
  await expect(page.getByTestId('bookOptions')).toBeHidden()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await expect(page).toHaveURL(bookUrl)
  await atLayer(page, 1)

  // Close the sheet from its standard header: Library DOM instance, segment, scroll and clean URL are kept.
  await page.getByTestId('book.sheet.close').click()
  await expect(page).toHaveURL(/\/library\/?$/)
  await atLayer(page, 0)
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  expect(await page.evaluate(() => document.querySelector('[data-testid="library.swipeSurface"]') === (window as unknown as { __sheetLibraryNode?: Element }).__sheetLibraryNode)).toBe(true)
  await expect(page.getByTestId('library.swipeSurface')).toHaveAttribute('data-sheet-instance', 'kept')
  await expect(page.getByTestId('library.segment.want_to_read')).toHaveAttribute('aria-selected', 'true')
  await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBe(scroll)

  // Reopen from the same row and close with the system Back: same instance/segment/scroll again, no second push.
  const again = await scrolledLibraryRow(page)
  await again.row.click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await atLayer(page, 1)
  await page.goBack()
  await expect(page).toHaveURL(/\/library\/?$/)
  await atLayer(page, 0)
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  expect(await page.evaluate(() => document.querySelector('[data-testid="library.swipeSurface"]') === (window as unknown as { __sheetLibraryNode?: Element }).__sheetLibraryNode)).toBe(true)
  await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBe(scroll)

  // A fresh page at the Book address (refresh while open / direct cold load): Home underneath, sheet open, URL kept.
  await goto(page, bookUrl)
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await expect(page.getByTestId('book.title')).toHaveText(title)
  await expect(page.getByTestId('home.title')).toBeVisible()
  await expect(page).toHaveURL(bookUrl)
  await expect(page.getByTestId('book.back')).toHaveCount(0)
  await atLayer(page, 1)
  // Reload reopens over Home with the same layer address; Back closes to Home, no reopening loop.
  await page.reload()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await expect(page.getByTestId('book.title')).toHaveText(title)
  await expect(page.getByTestId('home.title')).toBeVisible()
  await expect(page).toHaveURL(bookUrl)
  await page.goBack()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await expect(page.getByTestId('home.title')).toBeVisible()
  expect(await page.evaluate(() => (window.history.state as { uiLayer?: number } | null)?.uiLayer ?? 0)).toBe(0)

  // Wide viewport at activation: the same Book sheet (no old wide page fallback).
  await page.setViewportSize({ width: 1024, height: 700 })
  await goto(page, '/library')
  const wideRow = page.getByTestId('library.entry').first()
  const wideTitle = (await wideRow.getByTestId('library.entryTitle').textContent()) ?? ''
  await wideRow.click()
  await expect(page).toHaveURL(/\/book\/[0-9a-f-]{36}$/)
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await expect(page.getByTestId('book.title')).toHaveText(wideTitle)
  await expect(page.getByTestId('book.back')).toHaveCount(0)
  await page.getByTestId('book.sheet.close').click()
  await expect(page).toHaveURL(/\/library\/?$/)
  await page.setViewportSize({ width: 390, height: 600 })
  await goto(page, '/library')

  // Modified click: the browser handles it in another tab; the app opens no sheet here.
  // ControlOrMeta is Control on Linux/Windows and Meta on macOS: the modifier each platform opens links with.
  const popupPromise = page.context().waitForEvent('page', { timeout: 3000 })
  const modifiedRow = page.getByTestId('library.entry').first()
  await modifiedRow.click({ modifiers: ['ControlOrMeta'] })
  const popup = await popupPromise
  await popup.close()
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await expect(page).toHaveURL(/\/library\/?$/)

  // Close while the Book's load is still in flight: the sheet closes at once, the late answer never reopens it.
  await untilStill(page)
  let releaseLoads!: () => void
  const loads = new Promise<void>((resolve) => { releaseLoads = resolve })
  let loadRequests = 0
  const holdLoads = async (route: import('@playwright/test').Route) => {
    loadRequests += 1
    await loads
    await route.continue().catch(() => undefined)
  }
  await page.route(/\/rest\/v1\//, holdLoads)
  const loadingRow = page.getByTestId('library.entry').last()
  try {
    await loadingRow.click()
    await expect(page.getByTestId('book.sheet')).toBeVisible()
    await expect.poll(() => loadRequests).toBeGreaterThan(0)
    await expectAccessible(page, 'the Book sheet while the Book loads')
    await page.getByTestId('book.sheet.close').click()
    await expect(page).toHaveURL(/\/library\/?$/)
    await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  } finally {
    releaseLoads()
    await page.unroute(/\/rest\/v1\//, holdLoads).catch(() => undefined)
  }
  await page.waitForTimeout(400)
  await expect(page).toHaveURL(/\/library\/?$/)
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await expect(page.getByTestId('library.entry')).toHaveCount(TITLES)
})

test('a failed lazy chunk shows a recoverable error with Retry and never navigates to an old page', async ({ page }) => {
  test.setTimeout(90_000)
  const chunk = detailSheetChunk()
  if (!chunk) test.skip(true, 'the static flows build chunk list is needed for the failed-chunk route')
  await recordedApple(page)
  const member = await signedIn(page)
  const entries = await seedLibrary(member.client, 1)
  await goto(page, '/library')
  await expect(page.getByTestId('library.entry')).toHaveCount(1)
  const title = need(entries[0]).book.title
  const reads: string[] = []
  await page.route(`**/_nuxt/${chunk}`, (route) => {
    reads.push(route.request().url())
    return route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' })
  })
  await page.getByTestId('library.entry').first().click()
  await expect(page.getByTestId('book.sheetError')).toBeVisible()
  await expect(page.getByTestId('book.sheetError')).toHaveAttribute('data-kind', 'chunk')
  await expect(page.getByTestId('book.sheetError.retry')).toBeVisible()
  await expect(page.getByTestId('book.sheetError.close')).toBeVisible()
  await expect(page).toHaveURL(/\/library\/?$/)
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await expect(page.getByTestId('book.back')).toHaveCount(0)
  expect(reads.length).toBeGreaterThan(0)
  await page.unroute(`**/_nuxt/${chunk}`)

  // Retry in the shell loads the chunk and opens the sheet over the same Library page.
  await page.getByTestId('book.sheetError.retry').click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await expect(page.getByTestId('book.title')).toHaveText(title)
  await expect(page.getByTestId('book.sheetError')).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp(`/book/${need(entries[0]).book.id}$`))
  await page.getByTestId('book.sheet.close').click()
  await expect(page).toHaveURL(/\/library\/?$/)
})

test('direct cold /book/<key> preserves ?with=, and invalid keys show a missing notice over Home', async ({ page }) => {
  test.setTimeout(90_000)
  await recordedApple(page)
  const member = await signedIn(page)
  const entries = await seedLibrary(member.client, 1)
  const key = need(entries[0]).book.id
  const friend = '11111111-1111-4111-8111-111111111111'
  await page.goto(`/book/${key}?with=${friend}`)
  await expect(page.getByTestId('book.sheet')).toBeVisible({ timeout: 15_000 })
  await expect(page).toHaveURL(new RegExp(`/book/${key}\\?with=${friend}$`))
  await expect(page.getByTestId('book.title')).toHaveText(need(entries[0]).book.title)
  await expect(page.getByTestId('home.title')).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByTestId('home.title')).toBeVisible()
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)

  // Invalid/unsupported key: Home with a graceful, dismissible notice, no old page or blank error.
  await page.goto('/book/not-a-book')
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByTestId('home.title')).toBeVisible()
  await expect(page.getByTestId('book.sheetError')).toHaveAttribute('data-kind', 'missing')
  await expect(page.getByTestId('book.sheetError')).toContainText('Book not found')
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await page.getByTestId('book.sheetError.close').click()
  await expect(page.getByTestId('book.sheetError')).toHaveCount(0)
  await expect(page.getByTestId('home.title')).toBeVisible()
})

test.describe('German, 360 px', () => {
  test.use({ locale: 'de-DE', viewport: { width: 360, height: 780 } })

  test('the owner Book sheet is accessible in German at 360 px', async ({ page }) => {
    test.setTimeout(60_000)
    await recordedShelf(page)
    await recordedApple(page)
    const owner = await signedInAsOwner(page)
    await seedLibrary(owner.client, 2)
    await goto(page, '/library')
    const row = page.getByTestId('library.entry').first()
    await row.click()
    await expect(page.getByTestId('book.sheet')).toBeVisible()
    await expect(page.getByTestId('book.sheet.close')).toBeVisible()
    await expectAccessible(page, 'the German Book sheet at 360 px')
  })
})
