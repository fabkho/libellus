import { createLibrary } from '../app/data/library'
import { isoDay } from '../app/utils/dates'
import { catalogueEdition } from '../tests/support/buddy'
import { GOODREADS_FUNCTION, expect, goodreadsAnswer, test } from './fixtures'
import { recordedShelf } from './shelfOwner'
import { expectNoSideScroll, goto, recordedApple, settledBox, signedInAsOwner, untilStill } from './support'

/**
 * Astra 6.3 review regressions on the Book sheet:
 * - the sheet Goodreads chip's 44 px touch target is positioned relative to its pill and never covers the hero/cover;
 * - the compact header shows its hairline over the veil, and the expanded header keeps it hidden;
 * - the About facts and reading-log figures share the capture's `1fr 1.18fr` second-wider grid at 390 and German 360 px.
 */
test.use({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' })

async function seedSheetBook(client: Parameters<typeof createLibrary>[0], title: string, pageCount: number) {
  const library = createLibrary(client)
  const added = await library.addToLibrary(
    { ...catalogueEdition(title), description: 'A lighthouse, a keeper and the last night of autumn.', pageCount },
    { status: 'reading', startedOn: isoDay() },
  )
  if (added.error || !added.data) throw new Error(`Fixture failed: ${String(added.error)}`)
  const entry = added.data
  const progress = await library.updateProgress(entry.id, { page: 100 })
  if (progress.error) throw new Error(`Progress fixture failed: ${String(progress.error)}`)
  return { library, entry }
}

async function openSeededSheet(page: import('@playwright/test').Page, owner: Awaited<ReturnType<typeof signedInAsOwner>>, title: string) {
  await recordedShelf(page)
  await recordedApple(page)
  await page.route(GOODREADS_FUNCTION, (route) =>
    route.fulfill(goodreadsAnswer({ status: 'found', goodreadsId: '12345', rating: 4.28, ratingsCount: 128000, reviewsCount: 6100 })),
  )
  const { library, entry } = await seedSheetBook(owner.client, title, 384)
  await goto(page, '/library')
  await page.getByTestId('library.segment.reading').click()
  await expect(page.getByTestId('library.entry')).toHaveCount(1)
  await page.getByTestId('library.entry').first().click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await expect(page.getByTestId('book.title')).toHaveText(entry.book.title)
  await expect(page.getByTestId('book.goodreadsLink')).toBeVisible()
  await untilStill(page)
  await settledBox(page.getByTestId('book.goodreadsLink'))
  return { library, entry }
}


test('the Goodreads pill keeps its 44 px target off the cover and the compact header shows its hairline', async ({ page }) => {
  test.setTimeout(90_000)
  const owner = await signedInAsOwner(page)
  const { library, entry } = await openSeededSheet(page, owner, 'Astra Sheet')
  try {
    const limits = await page.evaluate(() => {
      const chip = document.querySelector<HTMLElement>('.sheet-goodreads-chip')
      const cover = document.querySelector<HTMLElement>('[data-testid="book.cover"]')?.getBoundingClientRect()
      if (!chip || !cover) throw new Error('the Goodreads chip or cover is missing')
      const after = getComputedStyle(chip, '::after')
      const rect = chip.getBoundingClientRect()
      const centreX = rect.left + rect.width / 2
      const centreY = rect.top + rect.height / 2
      const points = [
        { name: 'chip centre', x: centreX, y: centreY, expected: true },
        { name: 'chip target top', x: centreX, y: centreY - 18, expected: true },
        { name: 'chip target bottom', x: centreX, y: centreY + 18, expected: true },
        { name: 'outside target above', x: centreX, y: centreY - 26, expected: false },
        { name: 'outside target below', x: centreX, y: centreY + 26, expected: false },
        { name: 'cover centre', x: cover.left + cover.width / 2, y: cover.top + cover.height / 2, expected: false },
        { name: 'lower cover centre', x: cover.left + cover.width / 2, y: cover.top + cover.height * 0.85, expected: false },
        { name: 'lower cover left', x: cover.left + cover.width * 0.2, y: cover.top + cover.height * 0.85, expected: false },
        { name: 'lower cover right', x: cover.left + cover.width * 0.8, y: cover.top + cover.height * 0.85, expected: false },
        { name: 'hero left at chip row', x: 4, y: centreY, expected: false },
        { name: 'hero right at chip row', x: window.innerWidth - 4, y: centreY, expected: false },
      ]
      return {
        position: getComputedStyle(chip).position,
        afterHeight: after.height,
        afterWidth: Number.parseFloat(after.width),
        chipWidth: rect.width,
        href: chip.getAttribute('href') ?? '',
        checks: points.map((point) => {
          const hit = document.elementFromPoint(point.x, point.y)
          const testid = hit?.closest('[data-testid]')?.getAttribute('data-testid') ?? hit?.tagName ?? null
          return { ...point, goodreads: Boolean(hit?.closest('.sheet-goodreads-chip')), testid }
        }),
      }
    })
    expect(limits.position).toBe('relative')
    expect(limits.afterHeight).toBe('44px')
    expect(limits.afterWidth).toBeLessThanOrEqual(limits.chipWidth + 0.5)
    expect(limits.href).toContain('https://www.goodreads.com/book/show/12345')
    for (const check of limits.checks) {
      expect(check.goodreads, `${check.name}: hit ${String(check.testid)}`).toBe(check.expected)
    }

    // The expanded header has no hairline; the compact header shows the base hairline over its veil.
    const header = page.getByTestId('book.sheet.header')
    const rule = header.locator('.rule')
    await expect(rule).toHaveCount(1)
    expect(await rule.evaluate((el) => ({ display: getComputedStyle(el).display, opacity: getComputedStyle(el).opacity }))).toEqual({
      display: 'block',
      opacity: '0',
    })
    const body = page.getByTestId('book.sheet').locator('[data-sheet-body]')
    await body.evaluate((el) => { el.scrollTop = el.scrollHeight })
    await expect.poll(() => header.evaluate((el) => el.hasAttribute('data-compact'))).toBe(true)
    await expect.poll(() => rule.evaluate((el) => getComputedStyle(el).opacity)).toBe('1')
    const hairlines = await rule.evaluate((el) => {
      const style = getComputedStyle(el)
      const box = el.getBoundingClientRect()
      const headerBox = el.closest('[data-testid="book.sheet.header"]')?.getBoundingClientRect()
      return {
        display: style.display,
        opacity: style.opacity,
        background: style.backgroundColor,
        width: box.width,
        height: box.height,
        headerWidth: headerBox?.width ?? 0,
        bottom: box.bottom,
        headerBottom: headerBox?.bottom ?? 0,
      }
    })
    expect(hairlines.display).toBe('block')
    expect(hairlines.opacity).toBe('1')
    expect(hairlines.background).not.toBe('rgba(0, 0, 0, 0)')
    expect(hairlines.width).toBeCloseTo(hairlines.headerWidth, 0)
    expect(hairlines.height).toBeGreaterThan(0)
    expect(hairlines.bottom).toBeCloseTo(hairlines.headerBottom, 0)

    // The About facts and reading-log figures both use the capture's wider second column.
    const columns = await page.evaluate(() => {
      const read = (selector: string) => {
        const grid = document.querySelector<HTMLElement>(selector)
        if (!grid) throw new Error(`missing ${selector}`)
        const widths = getComputedStyle(grid).gridTemplateColumns.split(' ').map((value) => Number.parseFloat(value))
        const cells = [...grid.children].map((cell) => Number.parseFloat(getComputedStyle(cell).width))
        return { widths, cells, x: [...grid.children].map((cell) => cell.getBoundingClientRect().left) }
      }
      return {
        meta: read('[data-testid="book.thisEdition"]'),
        figures: read('[data-testid="book.progressFigures"]'),
      }
    })
    for (const [name, grid] of Object.entries(columns)) {
      expect(grid.widths, `${name} columns`).toHaveLength(2)
      expect(grid.widths[1], `${name} second wider`).toBeGreaterThan(grid.widths[0])
      expect(grid.widths[1] / grid.widths[0], `${name} 1fr 1.18fr ratio`).toBeCloseTo(1.18, 1)
      if (grid.cells.length >= 2) expect(grid.cells[1]).toBeGreaterThan(grid.cells[0])
      expect(grid.x[1], `${name} second column starts right of the first`).toBeGreaterThan(grid.x[0])
    }
    expect(columns.meta.x[1]).toBeCloseTo(columns.figures.x[1], 0)
    expect(columns.meta.widths[1]).toBeCloseTo(columns.figures.widths[1], 0)

    // Scrolling back drops the compact header and its hairline again.
    await body.evaluate((el) => { el.scrollTop = 0 })
    await expect(header).not.toHaveAttribute('data-compact', '')
    await expect.poll(() => rule.evaluate((el) => getComputedStyle(el).opacity)).toBe('0')

  } finally {
    await library.removeFromLibrary(entry.id).catch(() => undefined)
  }
})

test.describe('German, 360 px', () => {
  test.use({ locale: 'de-DE', viewport: { width: 360, height: 780 } })

  test('long German sheet labels and figures wrap inside their grid cells', async ({ page }) => {
    test.setTimeout(90_000)
    const owner = await signedInAsOwner(page)
    const { library, entry } = await openSeededSheet(page, owner, 'Astra Sheet')
    try {
      await expect(page.getByTestId('book.thisEdition')).toBeVisible()
      await expectNoSideScroll(page, 'the German Book sheet at 360 px')
      const overflow = await page.evaluate(() => {
        const cells = [
          ...document.querySelectorAll<HTMLElement>('[data-testid="book.thisEdition"] .meta-cell'),
          ...document.querySelectorAll<HTMLElement>('[data-testid="book.progressFigures"] > div'),
        ]
        return cells.flatMap((cell) => {
          const box = cell.getBoundingClientRect()
          const range = document.createRange()
          range.selectNodeContents(cell)
          const outside = [...range.getClientRects()].filter((rect) => rect.width > 0 && (rect.left < box.left - 0.5 || rect.right > box.right + 0.5))
          return cell.scrollWidth > cell.clientWidth + 1 || outside.length > 0
            ? [`${cell.textContent?.trim().slice(0, 40)} in ${Math.round(box.left)}…${Math.round(box.right)}`]
            : []
        })
      })
      expect(overflow).toEqual([])
    } finally {
      await library.removeFromLibrary(entry.id).catch(() => undefined)
    }
  })
})
