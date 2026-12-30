import { expect, type Page } from '@playwright/test'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { test } from './fixtures'
import { recordedShelf } from './shelfOwner'
import { atLayer, endFromBook, recordedApple, signedInAsOwner, untilStill } from './support'

/**
 * N2 core: the Book entry points moved to the owner-gated Book sheet (N1). The core loop starts in Search and keeps Search mounted with its query, results and list DOM while the Book sheet, Add, Start, Progress, Finish and nested Options sit above it; Back closes Book back to the same results, and Escape closes only the top layer (child sheet, then Book, then Search). Offline the Library row and Search's own result still open the Book sheet, and the same top-layer Escape order holds.
 */
test.describe.configure({ mode: 'serial' })
test.use({ viewport: { width: 390, height: 600 } })

async function withRecordedSources(page: Page) {
  await recordedShelf(page)
  await recordedApple(page)
  // The Catalogue is shared; the core loop starts from the Apple recording.
  await page.route(/\/rest\/v1\/rpc\/search_books/, async (route) =>
    route.fulfill({ response: await route.fetch(), body: '[]' }),
  )
}

test('the owner runs Search -> Book -> Add -> Start -> Progress -> Finish over Search, Back to the same results, and offline Library/Search still open the Book sheet', async ({ page }) => {
  test.setTimeout(120_000)
  await withRecordedSources(page)
  const owner = await signedInAsOwner(page)
  void owner

  // Search -> first result opens the Book sheet over Search at layer 2.
  await page.getByTestId('shell.tab.search').click()
  await expect(page.getByTestId('search.query')).toBeVisible()
  await page.getByTestId('search.query').fill('Piranesi')
  const result = page.getByTestId('search.result').first()
  await expect(result).toBeVisible()
  const title = (await result.getByTestId('search.resultTitle').textContent()) ?? ''
  expect(title).toBeTruthy()
  // Mark the Search overlay and its results list, and give the list a real nonzero scroll
  // position (the result row stays fully visible) to prove Search keeps both its DOM and
  // its place under the Book.
  const searchScroll = await page.evaluate(() => {
    const list = document.querySelector<HTMLElement>('[data-testid="search.results"]')
    if (!list) throw new Error('search results list missing')
    const state = window as unknown as { __searchOverlay?: Element | null; __searchList?: Element | null; __searchScroll?: number }
    state.__searchOverlay = document.querySelector('[data-testid="search.overlay"]')
    state.__searchList = list
    list.style.flexDirection = 'column'
    list.style.maxHeight = '120px'
    for (const where of ['before', 'after'] as const) {
      const spacer = document.createElement('div')
      spacer.style.height = '100px'
      spacer.style.flex = 'none'
      spacer.setAttribute('aria-hidden', 'true')
      if (where === 'before') list.prepend(spacer)
      else list.append(spacer)
    }
    list.scrollTop = 60
    state.__searchScroll = list.scrollTop
    return list.scrollTop
  })
  expect(searchScroll).toBeGreaterThan(0)
  await result.focus()
  await result.click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await expect(page.getByTestId('book.title')).toHaveText(title)
  await expect(page.getByTestId('search.overlay')).toBeVisible()
  await expect(page).toHaveURL(/\/book\/[^/]+$/)
  await atLayer(page, 2)

  // Add -> Start -> Progress -> Finish inside the Book sheet; each is the global sheet above it.
  await page.getByTestId('book.add').click()
  await expect(page.getByTestId('add')).toBeVisible()
  await page.getByTestId('add.submit').click()
  await expect(page.getByTestId('add')).toBeHidden()
  await expect(page.getByTestId('book.status')).toHaveText(en.status.want_to_read)
  await atLayer(page, 2)

  await page.getByTestId('book.start').click()
  await expect(page.getByTestId('start')).toBeVisible()
  await page.getByTestId('start.submit').click()
  await expect(page.getByTestId('start')).toBeHidden()
  await expect(page.getByTestId('book.status')).toHaveText(en.status.reading)
  await atLayer(page, 2)

  await endFromBook(page, 'finish')
  await page.getByTestId('finish.submit').click()
  await expect(page.getByTestId('finish')).toBeHidden()
  await expect(page.getByTestId('book.status')).toHaveText(en.status.finished)
  await atLayer(page, 2)

  // A child UiSheet above Book above Search: Escape closes only Options; Book and Search stay.
  await page.getByTestId('book.options').click()
  await expect(page.getByTestId('bookOptions')).toBeVisible()
  await atLayer(page, 3)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('bookOptions')).toBeHidden()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await expect(page.getByTestId('search.overlay')).toBeVisible()
  await expect(page.getByTestId('search.query')).toHaveValue('Piranesi')
  await atLayer(page, 2)

  // System Back closes the Book layer back to the same Search results and DOM, then Search closes.
  await page.goBack()
  await expect(page.getByTestId('book.sheet')).toBeHidden()
  await expect(page).not.toHaveURL(/\/book\//)
  await expect(page.getByTestId('search.overlay')).toBeVisible()
  await expect(page.getByTestId('search.query')).toHaveValue('Piranesi')
  await expect(result).toBeVisible()
  await expect(result.getByTestId('search.resultTitle')).toHaveText(title)
  expect(
    await page.evaluate(() => {
      const state = window as unknown as { __searchOverlay?: Element | null; __searchList?: Element | null }
      return (
        document.querySelector('[data-testid="search.overlay"]') === state.__searchOverlay &&
        document.querySelector('[data-testid="search.results"]') === state.__searchList
      )
    }),
  ).toBe(true)
  await expect
    .poll(() =>
      page.evaluate(() => {
        const state = window as unknown as { __searchScroll?: number }
        return (document.querySelector<HTMLElement>('[data-testid="search.results"]')?.scrollTop ?? -1) === state.__searchScroll
      }),
    )
    .toBe(true)
  // The tapped result moved from the sources list into her Library during Add, so its row is gone;
  // focus returns to the page's stable heading instead of staying on the body.
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? null)).toBe('home.title')
  await atLayer(page, 1)

  await page.goBack()
  await expect(page.getByTestId('search.overlay')).toBeHidden()
  await atLayer(page, 0)

  // Offline Library: the finished row opens the Book sheet over the Library from its device copy.
  await page.getByTestId('shell.tab.library').click()
  await atLayer(page, 0)
  await page.getByTestId('library.segment.finished').click()
  await expect(page.getByTestId('library.entryTitle')).toHaveText([title])
  await page.context().setOffline(true)
  await page.getByTestId('library.entry').first().click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await expect(page.getByTestId('book.title')).toHaveText(title)
  await expect(page.getByTestId('book.status')).toHaveText(en.status.finished)
  await atLayer(page, 1)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('book.sheet')).toBeHidden()
  await expect(page.getByTestId('library.entryTitle')).toHaveText([title])
  await atLayer(page, 0)

  // Offline Search: her own result opens the Book sheet over Search; Escape closes Book first, then Search.
  await page.getByTestId('shell.tab.search').click()
  await expect(page.getByTestId('search.query')).toBeVisible()
  await page.getByTestId('search.query').fill('piranesi')
  await expect(page.getByTestId('search.resultTitle').first()).toHaveText(title)
  const offlineResult = page.getByTestId('search.result').first()
  await offlineResult.focus()
  await offlineResult.click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await expect(page.getByTestId('book.title')).toHaveText(title)
  await untilStill(page)
  await expect(page.getByTestId('search.overlay')).toBeVisible()
  await atLayer(page, 2)

  await page.keyboard.press('Escape')
  await expect(page.getByTestId('book.sheet')).toBeHidden()
  await expect(page.getByTestId('search.overlay')).toBeVisible()
  await expect(page.getByTestId('search.query')).toHaveValue('piranesi')
  await atLayer(page, 1)
  // This own result row stays mounted: focus returns to the tapped row itself.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null
        return {
          testid: el?.getAttribute('data-testid') ?? null,
          title: el?.querySelector('[data-testid="search.resultTitle"]')?.textContent ?? null,
        }
      }),
    )
    .toEqual({ testid: 'search.result', title })

  await page.keyboard.press('Escape')
  await expect(page.getByTestId('search.overlay')).toBeHidden()
  await atLayer(page, 0)

  // Back online for a clean teardown.
  await page.context().setOffline(false)
  await page.waitForLoadState('networkidle', { timeout: 5_000 })
})
