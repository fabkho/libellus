import { expect, type Page } from '@playwright/test'
import { createLibrary } from '../app/data/library'
import { catalogueEdition } from '../tests/support/buddy'
import { test } from './fixtures'
import { recordedShelf } from './shelfOwner'
import { SHELF_OWNER_ID } from './shelfOwner'
import { atLayer, signedIn, untilStill } from './support'

/**
 * Book sheet pager and cover-origin growth on a real 390 × 844 phone
 * (docs/MOTION.md, Book sheet pager; docs/plans/book-sheet-swipe-cover-origin.md):
 * peeks, horizontal paging with URL/Back/scroll/focus and boundaries, vertical
 * axis, cover-origin open and close reverse (motion on).
 */

test.describe.configure({ mode: 'serial' })
test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference' })

/** A fresh member made the Book-sheet owner for this tab only, isolated from other owner flows. */
async function isolatedOwner(page: Page) {
  const member = await signedIn(page)
  expect(await page.evaluate(([oldId, newId]) => {
    const global = window as unknown as { __NUXT__?: { config?: { public?: Record<string, unknown> } } }
    const pub = global.__NUXT__?.config?.public
    if (!pub || pub.shelfOwnerId !== oldId) return false
    pub.shelfOwnerId = newId
    return true
  }, [SHELF_OWNER_ID, member.id])).toBe(true)
  return member
}

async function openLibrary(page: Page) {
  if (!/\/library\/?$/.test(new URL(page.url()).pathname)) {
    await page.getByTestId('shell.tab.library').click()
    await expect(page).toHaveURL(/\/library\/?$/)
  }
  await untilStill(page)
}

async function seedFinished(client: Parameters<typeof createLibrary>[0], count: number) {
  const library = createLibrary(client)
  const titles: string[] = []
  for (let i = 0; i < count; i++) {
    const book = catalogueEdition(`Swipe Book ${i + 1}`)
    const added = await library.addToLibrary(book, { status: 'reading', startedOn: '2026-01-01' })
    if (added.error || !added.data) throw new Error(`Fixture failed: ${String(added.error)}`)
    const day = `2026-01-${String(i + 1).padStart(2, '0')}`
    const finished = await library.finish(added.data.id, { endedOn: day })
    if (finished.error || !finished.data) throw new Error(`Finish failed: ${String(finished.error)}`)
    titles.push(book.title)
  }
  return titles
}

async function libraryRows(page: Page) {
  const rows = page.getByTestId('library.entry')
  const count = await rows.count()
  const info: { title: string, key: string, box: { x: number, y: number, width: number, height: number } }[] = []
  for (let i = 0; i < count; i++) {
    const row = rows.nth(i)
    const title = (await row.getByTestId('library.entryTitle').textContent()) ?? ''
    const href = (await row.getAttribute('href')) ?? ''
    const box = await row.boundingBox()
    if (!box) throw new Error(`Row ${i} has no box`)
    info.push({ title, key: href.replace(/^\/book\//, ''), box })
  }
  return info
}

async function dragHorizontal(page: Page, fromX: number, toX: number, y = 420, steps = 12) {
  await page.mouse.move(fromX, y)
  await page.mouse.down()
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(fromX + ((toX - fromX) * i) / steps, y, { steps: 1 })
  }
  await page.mouse.up()
}

const need = <T>(value: T | null | undefined): T => { if (value == null) throw new Error('expected a value'); return value }

function activePanel(page: Page) {
  return page.getByTestId('book.sheet')
}

async function untilPagerSettled(page: Page) {
  await expect(page.getByTestId('book.sheet')).not.toHaveAttribute('data-book-pager-settling', '')
}

// A scroll-timeline panel is full-sized even at rest. Measure the visible, hittable edges.
// The scroll clip updates on a frame after `scrollTop` changes, so callers poll the measured
// geometry after a programmatic scroll reset instead of reading once.
async function panelBox(page: Page) {
  return activePanel(page).evaluate((panel) => {
    const inside = (x: number) => panel.contains(document.elementFromPoint(Math.min(x + 0.5, innerWidth - 1), innerHeight / 2))
    let x = 0
    let end = innerWidth
    while (x < innerWidth && !inside(x)) x++
    while (end > x && !inside(end - 1)) end--
    return { x, width: end - x }
  })
}

test('Book hosts one tab bar, yields to Options and leaves for Library or Search', async ({ page }) => {
  await recordedShelf(page)
  const owner = await isolatedOwner(page)
  await seedFinished(owner.client, 1)
  await openLibrary(page)
  await page.getByTestId('library.segment.finished').click()
  const book = activePanel(page)
  const tabs = page.getByTestId('shell.tabs')
  const open = async () => {
    await page.getByTestId('library.entry').click()
    await atLayer(page, 1)
    await untilStill(page)
    await expect(tabs).toHaveCount(1)
    await expect(book.getByTestId('shell.tabs')).toBeVisible()
  }
  await open()
  await book.getByTestId('book.options').click()
  await atLayer(page, 2)
  await expect(book.getByTestId('shell.tabs')).toHaveCount(0)
  await page.goBack()
  await atLayer(page, 1)
  await book.getByTestId('shell.tab.library').click()
  await atLayer(page, 0)
  await expect(book).toBeHidden()
  await expect(page).toHaveURL(/\/library\/?$/)

  await open()
  await book.getByTestId('shell.tab.search').click()
  await expect(book).toBeHidden()
  await expect(page.getByTestId('search.query')).toBeFocused()
  await atLayer(page, 1)
  await page.goBack()
  await atLayer(page, 0)
  await expect(page.getByTestId('search.query')).toBeHidden()
  await expect(page).toHaveURL(/\/library\/?$/)
  await expect(tabs).toHaveCount(1)
})

test('Library Finished: peeks, horizontal pager with URL/Back/scroll/focus, boundaries, vertical axis, close reverse', async ({ page }) => {
  test.setTimeout(120_000)
  await recordedShelf(page)
  const owner = await isolatedOwner(page)
  await seedFinished(owner.client, 3)
  await openLibrary(page)
  await page.getByTestId('library.segment.finished').click()
  await expect(page.getByTestId('library.entry')).toHaveCount(3)
  const rows = await libraryRows(page)
  expect(rows).toHaveLength(3)
  const first = need(rows[0])
  const middle = need(rows[1])
  const last = need(rows[2])

  // Open the middle Book from its row: the cover morphs out of its list cover (no bottom rise).
  const middleRow = page.getByTestId('library.entry').nth(rows.findIndex((row) => row.key === middle.key))
  await middleRow.click()
  await page.waitForSelector('[data-testid="book.sheet.coverFlightLayer"]', { timeout: 3000 })
  expect(await page.evaluate(() => {
    const panel = document.querySelector<HTMLElement>('[data-testid="book.sheet"]')
    return panel ? getComputedStyle(panel).transform : 'missing'
  })).toBe('none')
  await untilStill(page)
  await expect(page).toHaveURL(new RegExp(`/book/${middle.key}$`))
  await expect(page.getByTestId('book.title')).toHaveText(middle.title)
  await expect(page.getByTestId('book.sheet.pager')).toBeVisible()
  await expect(page.getByTestId('book.sheet.peekPrev')).toHaveAttribute('data-key', first.key)
  await expect(page.getByTestId('book.sheet.peekNext')).toHaveAttribute('data-key', last.key)
  await expect.poll(async () => Math.round((await panelBox(page)).x)).toBe(16)
  await expect.poll(async () => Math.round((await panelBox(page)).width)).toBe(358)

  // Single-tap alternative to the swipe: the labelled edge buttons page to the neighbour, then back.
  await page.getByTestId('book.sheet.pagerPrev').click()
  await expect(page).toHaveURL(new RegExp(`/book/${first.key}$`))
  await expect(page.getByTestId('book.sheet')).not.toHaveAttribute('data-book-pager-settling', '')
  await untilStill(page)
  await expect(page.getByTestId('book.title')).toHaveText(first.title)
  await page.getByTestId('book.sheet.pagerNext').click()
  await expect(page).toHaveURL(new RegExp(`/book/${middle.key}$`))
  await expect(page.getByTestId('book.sheet')).not.toHaveAttribute('data-book-pager-settling', '')
  await untilStill(page)
  await expect(page.getByTestId('book.title')).toHaveText(middle.title)

  // Scrolling down the body is the sheet's own; scrolling back keeps the pager still.
  const sheetBody = activePanel(page).locator('[data-sheet-body]')
  await sheetBody.evaluate((el) => { el.scrollTop = 240 })
  await expect.poll(() => sheetBody.evaluate((el) => el.scrollTop)).toBeGreaterThan(100)
  await expect.poll(() => panelBox(page)).toEqual({ x: 0, width: 390 })
  await expect(page).toHaveURL(new RegExp(`/book/${middle.key}$`))

  // A vertical drag does not switch Books (axis lock keeps the sheet's vertical gesture).
  await page.mouse.move(210, 520)
  await page.mouse.down()
  await page.mouse.move(210, 570, { steps: 5 })
  await page.mouse.up()
  await untilStill(page)
  await expect(page).toHaveURL(new RegExp(`/book/${middle.key}$`))
  await expect(page.getByTestId('book.title')).toHaveText(middle.title)

  // Swipe left -> the right-hand Book; the body scroll resets to the top, URL replaced without a new list entry.
  await sheetBody.evaluate((el) => { el.scrollTop = 260 })
  await dragHorizontal(page, 310, 60)
  await untilPagerSettled(page)
  await expect(page).toHaveURL(new RegExp(`/book/${last.key}$`))
  await untilStill(page)
  await expect(page.getByTestId('book.title')).toHaveText(last.title)
  await expect(page.getByTestId('book.sheet.peekPrev')).toHaveAttribute('data-key', middle.key)
  await expect(page.getByTestId('book.sheet.peekNext')).toHaveCount(0)
  await expect.poll(() => sheetBody.evaluate((el) => el.scrollTop)).toBe(0)
  await atLayer(page, 1)
  // At the last Book the panel keeps its centred inset; the missing right peek leaves scrim only.
  await expect.poll(async () => Math.round((await panelBox(page)).x)).toBe(16)
  await expect.poll(async () => {
    const box = await panelBox(page)
    return Math.round(box.x + box.width)
  }).toBe(374)
  // Swiping left at the end rubber-bands and never wraps.
  await dragHorizontal(page, 310, 60)
  await untilPagerSettled(page)
  await untilStill(page)
  await expect(page).toHaveURL(new RegExp(`/book/${last.key}$`))

  // Swipe right -> back to the middle Book, then to the first (no wrap past it).
  await page.mouse.move(80, 420)
  await page.mouse.down()
  await page.mouse.move(330, 420, { steps: 12 })
  const incoming = page.getByTestId('book.sheet.peekPrev')
  await expect(incoming.getByTestId('book.readAgain')).toBeVisible()
  await expect(incoming.getByTestId('book.thisEdition')).toBeVisible()
  const reveal = await incoming.locator('.book-sheet-peek-reveal').first().evaluate((el) => {
    const style = getComputedStyle(el)
    return { name: style.animationName, duration: style.animationDuration }
  })
  expect(reveal.name).toContain('book-sheet-peek-reveal')
  expect(Number.parseFloat(reveal.duration)).toBeGreaterThan(0)
  await page.mouse.up()
  await expect(page).toHaveURL(new RegExp(`/book/${middle.key}$`))
  await untilStill(page)
  await expect(page.getByTestId('book.title')).toHaveText(middle.title)
  await expect(page.getByTestId('book.sheet.peekNext')).toHaveAttribute('data-key', last.key)
  await expect(page.getByTestId('book.sheet.peekNext')).not.toHaveClass(/book-sheet-peek-enter/)
  await dragHorizontal(page, 80, 330)
  await untilPagerSettled(page)
  await expect(page).toHaveURL(new RegExp(`/book/${first.key}$`))
  await untilStill(page)
  await expect(page.getByTestId('book.title')).toHaveText(first.title)
  await expect(page.getByTestId('book.sheet.peekPrev')).toHaveCount(0)
  await expect(page.getByTestId('book.sheet.peekNext')).toHaveAttribute('data-key', middle.key)
  await expect.poll(async () => Math.round((await panelBox(page)).x)).toBe(16)
  await dragHorizontal(page, 80, 330)
  await untilPagerSettled(page)
  await untilStill(page)
  await expect(page).toHaveURL(new RegExp(`/book/${first.key}$`))
  // Two fast swipes overlap the first settle: the second queues and lands on the last Book,
  // then two fast swipes back queue in the other direction and return to the first.
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--duration-standard', '700ms')
    document.documentElement.style.setProperty('--duration-sheet', '700ms')
  })
  const fastSwipe = async (from: number, to: number) => {
    await page.mouse.move(from, 420)
    await page.mouse.down()
    await page.mouse.move(to, 420, { steps: 4 })
    await page.mouse.up()
  }
  await fastSwipe(310, 60)
  await expect(page.getByTestId('book.sheet')).toHaveAttribute('data-book-pager-settling', '')
  await fastSwipe(310, 60)
  await expect(page).toHaveURL(new RegExp(`/book/${last.key}$`), { timeout: 6000 })
  await untilPagerSettled(page)
  await untilStill(page)
  await expect(page.getByTestId('book.title')).toHaveText(last.title)
  await fastSwipe(80, 330)
  await expect(page.getByTestId('book.sheet')).toHaveAttribute('data-book-pager-settling', '')
  await fastSwipe(80, 330)
  await expect(page).toHaveURL(new RegExp(`/book/${first.key}$`), { timeout: 6000 })
  await untilPagerSettled(page)
  await untilStill(page)
  await expect(page.getByTestId('book.title')).toHaveText(first.title)
  await page.evaluate(() => {
    document.documentElement.style.removeProperty('--duration-standard')
    document.documentElement.style.removeProperty('--duration-sheet')
  })

  // Back closes the sheet to the origin list at the same segment and returns focus to the active Book's row.
  await page.goBack()
  await expect(page).toHaveURL(/\/library\/?$/)
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await expect(page.getByTestId('library.segment.finished')).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('library.entry')).toHaveCount(3)
  const focusedKey = await page.evaluate(() => {
    const active = document.activeElement
    if (!(active instanceof HTMLAnchorElement)) return null
    return active.closest('[data-testid="library.entry"]')?.getAttribute('href')?.replace(/^\/book\//, '') ?? null
  })
  expect(focusedKey).toBe(first.key)

  // Reopen the middle row, go to Notes and come Back: the same active Book sheet returns at its place and
  // scroll with no rise/flight replay, and its list peeks remain.
  const again = page.getByTestId('library.entry').nth(rows.findIndex((row) => row.key === middle.key))
  await again.click()
  await untilStill(page)
  await expect(page).toHaveURL(new RegExp(`/book/${middle.key}$`))
  await sheetBody.evaluate((el) => {
    el.querySelector<HTMLElement>('[data-testid="book.notes"]')?.scrollIntoView({ block: 'center' })
  })
  const remembered = await sheetBody.evaluate((el) => el.scrollTop)
  expect(remembered).toBeGreaterThan(20)
  await page.getByTestId('book.notes').click()
  await expect(page).toHaveURL(new RegExp(`/notes/${middle.key}$`))
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await page.goBack()
  await expect(page).toHaveURL(/\/library\/?$/)
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await expect(page.getByTestId('book.title')).toHaveText(middle.title)
  await expect(page.locator('[data-testid="book.sheet.coverFlightLayer"]')).toHaveCount(0)
  await expect(page.getByTestId('book.sheet.pager')).toBeVisible()
  await expect.poll(() => sheetBody.evaluate((el) => el.scrollTop)).toBeGreaterThan(remembered - 40)
  await untilStill(page)
  await page.getByTestId('book.sheet.close').click()
  await page.waitForSelector('[data-testid="book.sheet.coverFlightLayer"]', { timeout: 2000 })
  await expect(page).toHaveURL(/\/library\/?$/)
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await expect(page.locator('[data-testid="book.sheet.coverFlightLayer"]')).toHaveCount(0)
  await expect(page.getByTestId('library.segment.finished')).toHaveAttribute('aria-selected', 'true')
})

test('a one-Book list has no pager peeks and opens full width', async ({ page }) => {
  await recordedShelf(page)
  const owner = await isolatedOwner(page)
  await seedFinished(owner.client, 1)
  await openLibrary(page)
  await page.getByTestId('library.segment.finished').click()
  await expect(page.getByTestId('library.entry')).toHaveCount(1)
  const row = page.getByTestId('library.entry').first()
  const title = (await row.getByTestId('library.entryTitle').textContent()) ?? ''
  await row.click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await untilStill(page)
  await expect(page.getByTestId('book.title')).toHaveText(title)
  await expect(page.getByTestId('book.sheet.pager')).toHaveCount(0)
  await expect.poll(() => panelBox(page)).toEqual({ x: 0, width: 390 })
  await page.getByTestId('book.sheet.close').click()
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
})

test('second-next and second-previous peek edges are already in the pager track before commit', async ({ page }) => {
  test.setTimeout(90_000)
  await recordedShelf(page)
  const owner = await isolatedOwner(page)
  await seedFinished(owner.client, 4)
  await openLibrary(page)
  await page.getByTestId('library.segment.finished').click()
  await expect(page.getByTestId('library.entry')).toHaveCount(4)
  const rows = await libraryRows(page)
  expect(rows).toHaveLength(4)
  const first = need(rows[0])
  const second = need(rows[1])
  const third = need(rows[2])
  const fourth = need(rows[3])
  await page.getByTestId('library.entry').nth(1).click()
  await page.waitForSelector('[data-testid="book.sheet.coverFlightLayer"]', { timeout: 3000 })
  await untilStill(page)
  await expect(page).toHaveURL(new RegExp(`/book/${second.key}$`))
  await expect(page.getByTestId('book.sheet.peekPrev')).toHaveAttribute('data-key', first.key)
  await expect(page.getByTestId('book.sheet.peekNext')).toHaveAttribute('data-key', third.key)
  const beyond = page.getByTestId('book.sheet.pagerNextBeyond')
  await expect(beyond).toHaveAttribute('data-key', fourth.key)
  await expect(page.getByTestId('book.sheet.pagerPrevBeyond')).toHaveCount(0)
  const before = await beyond.evaluate((el) => el.getBoundingClientRect().left)
  await page.mouse.move(310, 420)
  await page.mouse.down()
  await page.mouse.move(150, 420, { steps: 8 })
  await expect.poll(() => beyond.evaluate((el) => el.getBoundingClientRect().left)).toBeLessThan(before - 20)
  await page.mouse.move(60, 420, { steps: 4 })
  await page.mouse.up()
  await expect(page).toHaveURL(new RegExp(`/book/${third.key}$`))
  await untilPagerSettled(page)
  await untilStill(page)
  await expect(page.getByTestId('book.title')).toHaveText(third.title)
  await expect(page.getByTestId('book.sheet.peekPrev')).toHaveAttribute('data-key', second.key)
  await expect(page.getByTestId('book.sheet.peekNext')).toHaveAttribute('data-key', fourth.key)
  await expect(page.getByTestId('book.sheet.pagerNextBeyond')).toHaveCount(0)
  await expect(page.getByTestId('book.sheet.pagerPrevBeyond')).toHaveAttribute('data-key', first.key)
  const prevBeyond = page.getByTestId('book.sheet.pagerPrevBeyond')
  const beforeRight = await prevBeyond.evaluate((el) => el.getBoundingClientRect().left)
  await page.mouse.move(80, 420)
  await page.mouse.down()
  await page.mouse.move(240, 420, { steps: 8 })
  await expect.poll(() => prevBeyond.evaluate((el) => el.getBoundingClientRect().left)).toBeGreaterThan(beforeRight + 20)
  await page.mouse.move(330, 420, { steps: 4 })
  await page.mouse.up()
  await expect(page).toHaveURL(new RegExp(`/book/${second.key}$`))
  await untilPagerSettled(page)
  await untilStill(page)
  await expect(page.getByTestId('book.title')).toHaveText(second.title)
  await expect(page.getByTestId('book.sheet.peekPrev')).toHaveAttribute('data-key', first.key)
  await expect(page.getByTestId('book.sheet.peekNext')).toHaveAttribute('data-key', third.key)
  await expect(page.getByTestId('book.sheet.pagerNextBeyond')).toHaveAttribute('data-key', fourth.key)
  await page.getByTestId('book.sheet.close').click()
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
})

test.describe('Reduce Motion', () => {
  test.use({ reducedMotion: 'reduce' })

  test('opens and pages without a cover flight or growth animation', async ({ page }) => {
    await recordedShelf(page)
    const owner = await isolatedOwner(page)
    await seedFinished(owner.client, 2)
    await openLibrary(page)
    await page.getByTestId('library.segment.finished').click()
    await expect(page.getByTestId('library.entry')).toHaveCount(2)
    const rows = await libraryRows(page)
    await page.getByTestId('library.entry').first().click()
    await expect(page.getByTestId('book.sheet')).toBeVisible()
    await expect(page.locator('[data-testid="book.sheet.coverFlightLayer"]')).toHaveCount(0)
    await untilStill(page)
    await expect(page.getByTestId('book.sheet.pagerNext')).toBeVisible()
    await dragHorizontal(page, 310, 60)
    await expect(page).toHaveURL(new RegExp(`/book/${need(rows[1]).key}$`))
    await expect(page.getByTestId('book.sheet')).not.toHaveAttribute('data-book-pager-settling', '')
    await untilStill(page)
    await page.getByTestId('book.sheet.close').click()
    await expect(page.getByTestId('book.sheet')).toHaveCount(0)
    await expect(page.locator('[data-testid="book.sheet.coverFlightLayer"]')).toHaveCount(0)
  })
})
