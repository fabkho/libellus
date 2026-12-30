import { createLibrary } from '../app/data/library'
import { isoDay } from '../app/utils/dates'
import { catalogueEdition } from '../tests/support/buddy'
import { expect, test } from './fixtures'
import { recordedShelf } from './shelfOwner'
import { goto, recordedApple, settledBox, signedInAsOwner, untilStill } from './support'
import { sql } from '../tests/support/stack'

/**
 * Real Astra 6.3 Book sheet findings:
 * - the compact header intercepts taps so hidden actions under the bar never fire;
 * - Glass Off / reduced transparency make the scrim genuinely opaque;
 * - Book → Notes → Back restores an expanded About before applying the saved scroll,
 *   and an ordinary Notes return still restores its exact scroll/row position.
 */
const LONG_ABOUT = 'The lighthouse keeper climbed the spiral stair every evening while the sea below turned to ink. '.repeat(9)

async function seedBook(client: Parameters<typeof createLibrary>[0], title: string) {
  const library = createLibrary(client)
  const added = await library.addToLibrary(
    { ...catalogueEdition(title), description: LONG_ABOUT, pageCount: 384 },
    { status: 'reading', startedOn: isoDay() },
  )
  if (added.error || !added.data) throw new Error(`Fixture failed: ${String(added.error)}`)
  const entry = added.data
  // catalogue_book_for inserts a fresh Catalogue row without its description; seed the long About for this fixture.
  await sql('update public.books set description = $2 where id = $1', [entry.book.id, LONG_ABOUT])
  const progress = await library.updateProgress(entry.id, { page: 100 })
  if (progress.error) throw new Error(`Progress fixture failed: ${String(progress.error)}`)
  return { library, entry }
}

async function openSheet(page: import('@playwright/test').Page, title: string) {
  await recordedShelf(page)
  await recordedApple(page)
  const owner = await signedInAsOwner(page)
  const { library, entry } = await seedBook(owner.client, title)
  try {
    await goto(page, '/library')
    await page.getByTestId('library.segment.reading').click()
    const row = page.getByTestId('library.entry').filter({ hasText: entry.book.title })
    await expect(row).toHaveCount(1)
    await row.click()
    await expect(page.getByTestId('book.sheet')).toBeVisible()
    await expect(page.getByTestId('book.title')).toHaveText(entry.book.title)
    await expect(page.getByTestId('book.more')).toBeVisible()
    await untilStill(page)
    await settledBox(page.getByTestId('book.sheet.header'))
    return { library, entry }
  } catch (error) {
    await library.removeFromLibrary(entry.id).catch(() => undefined)
    throw error
  }
}

function sheetState(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const sheet = document.querySelector('[data-testid="book.sheet"]')
    const body = sheet?.querySelector<HTMLElement>('[data-sheet-body]')
    const notes = sheet?.querySelector<HTMLElement>('[data-sheet-body] a[href^="/notes/"]')
    const more = sheet?.querySelector<HTMLElement>('[data-testid="book.more"]')
    return {
      scrollTop: body?.scrollTop ?? -1,
      scrollHeight: body?.scrollHeight ?? -1,
      notesTop: notes?.getBoundingClientRect().top ?? -1,
      expanded: more?.getAttribute('aria-expanded') ?? null,
    }
  })
}

async function scrollNotesTo(page: import('@playwright/test').Page, y: number) {
  const notes = page.getByTestId('book.sheet').locator('[data-sheet-body] a[href^="/notes/"]').first()
  await expect(notes).toBeVisible()
  await notes.evaluate((el, target) => {
    const body = el.closest<HTMLElement>('[data-sheet-body]')
    if (body) body.scrollTop += el.getBoundingClientRect().top - target
  }, y)
  await page.waitForTimeout(250)
}

test.use({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' })

test('the compact header intercepts taps over hidden actions while its visible controls still work', async ({ page }) => {
  test.setTimeout(90_000)
  const { library, entry } = await openSheet(page, 'Astra Compact Header')
  try {
    const header = page.getByTestId('book.sheet.header')
    const body = page.getByTestId('book.sheet').locator('[data-sheet-body]')
    expect(await header.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe('none')

    // Put the hidden Update progress action directly under the visible compact title.
    await body.evaluate((el) => { el.scrollTop = 500 })
    await expect.poll(() => header.evaluate((el) => el.hasAttribute('data-compact'))).toBe(true)
    expect(await header.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe('auto')
    const target = await page.evaluate(() => {
      const title = document.querySelector<HTMLElement>('[data-testid="book.sheet.header"] h2')
      if (!title) throw new Error('missing compact title')
      const rect = title.getBoundingClientRect()
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    })
    await body.evaluate((el, y) => {
      const action = el.querySelector<HTMLElement>('[data-testid="book.updateProgress"]')
      if (!action) throw new Error('missing Update progress')
      el.scrollTop += action.getBoundingClientRect().top + action.getBoundingClientRect().height / 2 - y
    }, target.y)
    await page.waitForTimeout(200)
    const under = await page.evaluate(({ x, y }) => {
      const hit = document.elementFromPoint(x, y)
      const action = document.querySelector<HTMLElement>('[data-testid="book.sheet"] [data-testid="book.updateProgress"]')
      return {
        hitInHeader: Boolean(hit?.closest('[data-testid="book.sheet.header"]')),
        hitAction: Boolean(hit?.closest('[data-testid="book.updateProgress"]')),
        hitTag: hit?.tagName ?? null,
        actionY: action ? Math.round(action.getBoundingClientRect().top + action.getBoundingClientRect().height / 2) : null,
      }
    }, target)
    expect(under.actionY).not.toBeNull()
    expect(Math.abs((under.actionY ?? 0) - target.y)).toBeLessThanOrEqual(1)
    expect(under.hitAction, `hit ${String(under.hitTag)}`).toBe(false)
    expect(under.hitInHeader, `hit ${String(under.hitTag)}`).toBe(true)

    const url = page.url()
    await page.touchscreen.tap(target.x, target.y)
    await page.waitForTimeout(350)
    await expect(page.getByTestId('progress')).toHaveCount(0)
    await expect(page.getByTestId('book.sheet')).toBeVisible()
    expect(page.url()).toBe(url)

    // Visible header controls remain reachable in compact state.
    await page.getByTestId('book.options').click()
    await expect(page.getByTestId('bookOptions')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('bookOptions')).toBeHidden()
    await expect(page.getByTestId('book.sheet')).toBeVisible()
    await page.getByTestId('book.sheet.close').click()
    await expect(page.getByTestId('book.sheet')).toHaveCount(0)
    await expect(page).toHaveURL(/\/library\/?$/)

    // The sheet's vertical drag-to-close still works from its content.
    await page.getByTestId('library.entry').filter({ hasText: entry.book.title }).click()
    await expect(page.getByTestId('book.sheet')).toBeVisible()
    await settledBox(page.getByTestId('book.sheet.header'))
    await page.mouse.move(30, 420)
    await page.mouse.down()
    await page.mouse.move(30, 650, { steps: 6 })
    await page.mouse.up()
    await expect(page.getByTestId('book.sheet')).toHaveCount(0)
    await expect(page).toHaveURL(/\/library\/?$/)
  } finally {
    await library.removeFromLibrary(entry.id).catch(() => undefined)
  }
})

test('the Glass Off scrim is genuinely opaque in dark and light, and translucent with blur otherwise', async ({ page }) => {
  test.setTimeout(90_000)
  const { library, entry } = await openSheet(page, 'Astra Scrim')
  try {
    const scrim = page.getByTestId('book.sheet.scrim')
    const read = () =>
      scrim.evaluate((el) => {
        const style = getComputedStyle(el)
        const canvas = document.createElement('canvas')
        canvas.width = 1
        canvas.height = 1
        const context = canvas.getContext('2d')
        if (!context) throw new Error('missing 2d context')
        context.fillStyle = style.backgroundColor
        context.fillRect(0, 0, 1, 1)
        const [r = 0, g = 0, b = 0, a = 255] = context.getImageData(0, 0, 1, 1).data
        return {
          background: style.backgroundColor,
          rgba: [r, g, b, a / 255] as const,
          alpha: a / 255,
          backdrop: style.backdropFilter || style.webkitBackdropFilter || '',
        }
      })
    const darkNormal = await read()
    expect(darkNormal.alpha).toBeLessThan(1)
    expect(darkNormal.backdrop).toContain('blur')

    await page.evaluate(() => { document.documentElement.dataset.glass = 'off' })
    await expect.poll(async () => (await read()).alpha).toBe(1)
    const darkOff = await read()
    expect(darkOff.rgba).toEqual([0, 0, 0, 1])
    expect(darkOff.backdrop).toBe('none')

    await page.emulateMedia({ colorScheme: 'light' })
    await expect.poll(async () => (await read()).rgba).toEqual([26, 23, 20, 1])
    expect((await read()).alpha).toBe(1)
  } finally {
    await library.removeFromLibrary(entry.id).catch(() => undefined)
  }
})

test('Back from Notes restores the expanded About and the exact scroll', async ({ page }) => {
  test.setTimeout(90_000)
  const { library, entry } = await openSheet(page, 'Astra Notes Expand')
  try {
    const more = page.getByTestId('book.more')
    await more.click()
    await expect(more).toHaveAttribute('aria-expanded', 'true')
    await scrollNotesTo(page, 670)
    const before = await sheetState(page)
    expect(before.expanded).toBe('true')
    expect(before.scrollTop).toBeGreaterThan(500)

    const notes = page.getByTestId('book.sheet').locator('[data-sheet-body] a[href^="/notes/"]').first()
    await notes.click()
    await expect(page).toHaveURL(new RegExp(`/notes/${entry.book.id}$`))
    await untilStill(page)

    await page.goBack()
    await expect(page.getByTestId('book.sheet')).toBeVisible()
    await expect(page.getByTestId('book.more')).toHaveAttribute('aria-expanded', 'true')
    await expect.poll(async () => (await sheetState(page)).scrollTop).toBe(before.scrollTop)
    const after = await sheetState(page)
    expect(after.expanded).toBe('true')
    expect(Math.abs(after.notesTop - before.notesTop)).toBeLessThanOrEqual(1)
    expect(Math.abs(after.scrollTop - before.scrollTop)).toBeLessThanOrEqual(1)

    // A fresh open of the same Book forgets the expansion (no leak into the next visit).
    await page.getByTestId('book.sheet.close').click()
    await expect(page.getByTestId('book.sheet')).toHaveCount(0)
    await page.getByTestId('library.entry').first().click()
    await expect(page.getByTestId('book.sheet')).toBeVisible()
    await expect(page.getByTestId('book.more')).toHaveAttribute('aria-expanded', 'false')
  } finally {
    await library.removeFromLibrary(entry.id).catch(() => undefined)
  }
})

test('Back from Notes keeps an unexpanded About and still restores the exact scroll', async ({ page }) => {
  test.setTimeout(90_000)
  const { library, entry } = await openSheet(page, 'Astra Notes Collapsed')
  try {
    await scrollNotesTo(page, 600)
    const before = await sheetState(page)
    expect(before.expanded).toBe('false')
    expect(before.scrollTop).toBeGreaterThan(0)

    const notes = page.getByTestId('book.sheet').locator('[data-sheet-body] a[href^="/notes/"]').first()
    await notes.click()
    await expect(page).toHaveURL(new RegExp(`/notes/${entry.book.id}$`))
    await untilStill(page)
    await page.goBack()
    await expect(page.getByTestId('book.sheet')).toBeVisible()
    await expect(page.getByTestId('book.more')).toHaveAttribute('aria-expanded', 'false')
    await expect.poll(async () => (await sheetState(page)).scrollTop).toBe(before.scrollTop)
    const after = await sheetState(page)
    expect(after.expanded).toBe('false')
    expect(Math.abs(after.notesTop - before.notesTop)).toBeLessThanOrEqual(1)
  } finally {
    await library.removeFromLibrary(entry.id).catch(() => undefined)
  }
})
