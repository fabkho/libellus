import { readFileSync, readdirSync } from 'node:fs'
import { expect } from '@playwright/test'
import { createLibrary } from '../app/data/library'
import { catalogueEdition } from '../tests/support/buddy'
import { E2E_OUTPUT } from './appEnv'
import { test } from './fixtures'
import { recordedShelf } from './shelfOwner'
import { atLayer, expectAccessible, goto, recordedApple, signedIn, signedInAsOwner, untilStill } from './support'

const must = <T>(value: T | null | undefined): T => { if (value == null) throw new Error('expected a value'); return value }

/**
 * The Book detail sheet's first opt-in path (N1): a Library entry opens the
 * shared Book detail body in the shell's plain full sheet for the owner only
 * (the rollout gate: utils/bookSheet.ts, runtimeConfig.public.bookSheet default
 * `owner`, existing shelfOwnerId), while every other member stays on the normal
 * Book page.
 *
 * Owner flow: same Library DOM instance/segment/scroll across open and close,
 * URL `/book/<key>` under the sheet, system Back, nested Options above Book,
 * refresh/direct load to the normal page, close during the Book's slow load,
 * wide viewport to the page, modified click left to the browser, and a failed
 * lazy chunk falling back to the page once. A fresh non-owner member proves the
 * sheet is off for everyone else.
 *
 * The chunk-failure route answers one build chunk 404 on purpose, hence
 * `chunksMayBeMissing` for this spec only.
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

test('the owner opens the Book sheet over the Library, keeps the list, Back/nested pages and fallbacks, and a failed chunk falls back once', async ({ page }) => {
  test.setTimeout(90_000)
  const chunk = detailSheetChunk()
  if (!chunk) test.skip(true, 'the static flows build chunk list is needed for the failed-chunk route')
  await recordedShelf(page)
  await recordedApple(page)
  const owner = await signedInAsOwner(page)
  await seedLibrary(owner.client, TITLES)

  // Failed lazy chunk first, before any sheet chunk is cached in this document: one page fallback, no loop.
  const chunkReads: string[] = []
  await page.route(`**/_nuxt/${chunk}`, (route) => {
    chunkReads.push(route.request().url())
    return route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' })
  })
  await goto(page, '/library')
  await expect(page.getByTestId('library.entry')).toHaveCount(TITLES)
  const fallbackRow = page.getByTestId('library.entry').first()
  const fallbackTitle = (await fallbackRow.getByTestId('library.entryTitle').textContent()) ?? ''
  await fallbackRow.click()
  await expect(page).toHaveURL(/\/book\/[0-9a-f-]{36}$/)
  await expect(page.getByTestId('book.back')).toBeVisible()
  await expect(page.getByTestId('book.title')).toHaveText(fallbackTitle)
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  expect(chunkReads.length).toBeGreaterThan(0)
  await page.unroute(`**/_nuxt/${chunk}`)

  await goto(page, '/library')
  await expect(page.getByTestId('library.entry')).toHaveCount(TITLES)
  const { row, title, scroll } = await scrolledLibraryRow(page)
  const firstUrl = page.url()

  // Mark the Library DOM and its segment before opening the sheet.
  await page.evaluate(() => {
    const root = must(document.querySelector<HTMLElement>('[data-testid="library.swipeSurface"]'))
    root.dataset.sheetInstance = 'kept'
    ;(window as unknown as { __sheetLibraryNode?: Element }).__sheetLibraryNode = root
  })
  await expect(page.getByTestId('library.segment.want_to_read')).toHaveAttribute('aria-selected', 'true')

  // Tap the row: the sheet opens over the same Library page, at the Book's address.
  await row.click()
  await expect(page).toHaveURL(/\/book\/[0-9a-f-]{36}$/)
  const bookUrl = page.url()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await expect(page.getByTestId('book.sheet')).toHaveClass(/sheet-full/)
  await expect(page.getByTestId('book.sheet')).toHaveAttribute('data-header-mode', 'fixed')
  await expect(page.getByTestId('book.sheet.close')).toBeVisible()
  await expect(page.getByTestId('book.back')).toHaveCount(0)
  await expect(page.getByTestId('book.title')).toHaveText(title)
  await expect(page.getByTestId('book.actions')).toBeVisible()
  await atLayer(page, 1)
  await expectAccessible(page, 'the Book sheet')

  // Scrolled past the hero: the compact header is the same layer and remains accessible.
  const sheetBody = page.getByTestId('book.sheet').locator('[data-sheet-body]')
  await sheetBody.evaluate((el) => { el.scrollTop = el.scrollHeight })
  await expect(page.getByTestId('book.sheet.header')).toHaveAttribute('data-compact', '')
  await expectAccessible(page, 'the compact, scrolled Book sheet')
  await sheetBody.evaluate((el) => { el.scrollTop = 0 })
  await expect(page.getByTestId('book.sheet.header')).not.toHaveAttribute('data-compact', '')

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

  // A fresh page at the Book address (refresh while open / direct load): the normal page, no sheet, page Back works.
  await goto(page, bookUrl)
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await expect(page.getByTestId('book.back')).toBeVisible()
  await expect(page.getByTestId('book.title')).toHaveText(title)
  await page.getByTestId('book.back').click()
  await expect(page).toHaveURL(/\/library\/?$/)
  await expect(page.getByTestId('library.entry')).toHaveCount(TITLES)

  // Wide viewport at activation: the normal Book page, no sheet (resize reflows only; it never pushes history).
  await page.setViewportSize({ width: 1024, height: 700 })
  const wideRow = page.getByTestId('library.entry').first()
  const wideTitle = (await wideRow.getByTestId('library.entryTitle').textContent()) ?? ''
  await wideRow.click()
  await expect(page).toHaveURL(/\/book\/[0-9a-f-]{36}$/)
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await expect(page.getByTestId('book.back')).toBeVisible()
  await expect(page.getByTestId('book.title')).toHaveText(wideTitle)
  await page.setViewportSize({ width: 390, height: 600 })
  await goto(page, '/library')

  // Modified click: the browser handles it (a new tab, or the ordinary page); the app opens no sheet.
  const popupPromise = page.context().waitForEvent('page', { timeout: 1500 }).catch(() => null)
  const modifiedRow = page.getByTestId('library.entry').first()
  await modifiedRow.click({ modifiers: ['Meta'] })
  await page.waitForTimeout(300)
  const popup = await popupPromise
  if (popup) await popup.close()
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  if (new URL(page.url()).pathname.startsWith('/book/')) {
    await expect(page.getByTestId('book.back')).toBeVisible()
    await page.getByTestId('book.back').click()
  }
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
  expect(firstUrl).toContain('/library')

})

test('a non-owner member stays on the normal Book page by default (rollout off)', async ({ page }) => {
  await recordedApple(page)
  const member = await signedIn(page)
  const entries = await seedLibrary(member.client, 2)
  await goto(page, '/library')
  await expect(page.getByTestId('library.entry')).toHaveCount(entries.length)
  const row = page.getByTestId('library.entry').first()
  const title = (await row.getByTestId('library.entryTitle').textContent()) ?? ''
  await row.click()
  await expect(page).toHaveURL(/\/book\/[0-9a-f-]{36}$/)
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await expect(page.getByTestId('book.back')).toBeVisible()
  await expect(page.getByTestId('book.title')).toHaveText(title)
  expect(await page.evaluate(() => (window.history.state as { uiLayer?: number } | null)?.uiLayer ?? 0)).toBe(0)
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
