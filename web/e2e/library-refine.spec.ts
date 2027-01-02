import { createLibrary } from '../app/data/library'
import { addDays, isoDay } from '../app/utils/dates'
import { catalogueEdition } from '../tests/support/buddy'
import { expect, test } from './fixtures'
import { expectAccessible, expectNoSideScroll, goto, signedIn, untilStill } from './support'

/**
 * The Library refinement's reading cards (compact, matching Home's card scale/density while keeping
 * the since line, progress and Update action), its animated borderless chips row, and accessibility
 * in both rooms.
 */

const must = <T>(value: T | null | undefined): T => {
  if (value == null) throw new Error('expected a value')
  return value
}

async function seedReading(client: Parameters<typeof createLibrary>[0]) {
  const library = createLibrary(client)
  const today = isoDay()
  const ids: string[] = []
  const add = async (title: string, pages: number, progress: { page?: number; percent?: number }, daysAgo: number) => {
    const book = { ...catalogueEdition(title), authors: ['Ursula K. Le Guin'], pageCount: pages }
    const added = await library.addToLibrary(book, { status: 'reading', startedOn: addDays(today, -daysAgo) })
    if (added.error || !added.data) throw new Error(`Book fixture failed: ${String(added.error)}`)
    ids.push(added.data.id)
    const up = await library.updateProgress(added.data.id, 'page' in progress && progress.page !== undefined ? { page: progress.page } : { percent: progress.percent ?? 45 })
    if (up.error) throw new Error(String(up.error))
  }
  // Three cards: page marks, a percent-only read (no marks), and a second page read; newest start first.
  await add('Salt on the Window', 320, { page: 134 }, 1)
  await add('The Glass Orchard', 380, { percent: 45 }, 9)
  await add('A House of Tides', 620, { page: 403 }, 16)
  return { ids, library }
}

const box = (page: import('@playwright/test').Page, testid: string) =>
  page.getByTestId(testid).evaluateAll((els) => els.map((el) => {
    const r = el.getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height }
  }))

test.describe('Library compact reading cards', () => {
  test.use({ colorScheme: 'dark', viewport: { width: 390, height: 844 } })

  test('match Home card height while keeping the since line, progress and Update at 390 and 320, light and dark', async ({ page }) => {
    test.setTimeout(120_000)
    const member = await signedIn(page)
    const seeded = await seedReading(member.client)
    try {
      await page.setViewportSize({ width: 390, height: 844 })
      await goto(page, '/library')
      await page.getByTestId('library.segment.reading').click()
      await expect(page.getByTestId('library.readingCard')).toHaveCount(3)
      await untilStill(page)

      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 })
        await untilStill(page)
        await expectNoSideScroll(page, `Library reading cards at ${width}`)
        const lib = {
          cards: await box(page, 'library.readingCard'),
          covers: await box(page, 'library.readingCardCover'),
        }
        await expect(page.getByTestId('library.entrySince')).toHaveCount(3)
        await expect(page.getByTestId('library.entrySince').first()).toContainText('Since')
        await expect(page.getByTestId('library.progressBar')).toHaveCount(3)
        await expect(page.getByTestId('library.update')).toHaveCount(3)
        const sinceBoxes = await page.getByTestId('library.entrySince').evaluateAll((els) => els.map((el) => {
          const r = el.getBoundingClientRect()
          return { height: r.height, line: Number.parseFloat(getComputedStyle(el).lineHeight), scroll: el.scrollWidth, client: el.clientWidth }
        }))
        for (const since of sinceBoxes) {
          expect(since.height).toBeLessThanOrEqual(since.line + 1)
          expect(since.scroll).toBeLessThanOrEqual(since.client + 1)
        }

        // Same cards on Home (the non-owner list layout: Home's ordinary ReadingCard rows).
        await goto(page, '/')
        await expect(page.getByTestId('home.readingCard')).toHaveCount(3)
        await untilStill(page)
        const home = {
          cards: await box(page, 'home.readingCard'),
          covers: await box(page, 'home.readingCardCover'),
        }
        expect(lib.cards).toHaveLength(3)
        for (let i = 0; i < 3; i++) {
          const libCard = must(lib.cards[i])
          const homeCard = must(home.cards[i])
          const libCover = must(lib.covers[i])
          const homeCover = must(home.covers[i])
          expect(libCard.width, 'card width matches Home at 390/320').toBeCloseTo(homeCard.width, 0)
          expect(Math.abs(libCard.height - homeCard.height), `Library card ${libCard.height} vs Home ${homeCard.height} at ${width}`).toBeLessThanOrEqual(1)
          expect(libCover.width).toBe(72)
          expect(libCover.height).toBe(108)
          expect(homeCover.width).toBe(82)
          expect(homeCover.height).toBe(123)
          if (width === 390) expect(libCard.height).toBe(151)
        }

        // Both rooms: the cards keep their geometry and surfaces switch with the room token.
        const measurements: Record<string, { height: number; background: string }> = {}
        for (const theme of ['dark', 'light'] as const) {
          await page.evaluate((t) => { document.documentElement.dataset.theme = t }, theme)
          await untilStill(page)
          measurements[theme] = await page.getByTestId('home.readingCard').first().evaluate((el) => ({ height: el.getBoundingClientRect().height, background: getComputedStyle(el).backgroundColor }))
        }
        expect(measurements.dark.height).toBeCloseTo(measurements.light.height, 0)
        expect(measurements.dark.background).not.toBe(measurements.light.background)
        await page.evaluate(() => { delete document.documentElement.dataset.theme })

        // Back to Library at this width for the next pass.
        await goto(page, '/library')
        await page.getByTestId('library.segment.reading').click()
        await expect(page.getByTestId('library.readingCard')).toHaveCount(3)
        await untilStill(page)
      }

      // Update still opens the progress sheet from the compact card.
      await page.setViewportSize({ width: 390, height: 844 })
      await page.getByTestId('library.update').first().click()
      await expect(page.getByTestId('progress')).toBeVisible()
      await untilStill(page)
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('progress')).toBeHidden()
      await expect(page.getByTestId('library.update').first()).toBeVisible()
    } finally {
      for (const id of seeded.ids) await seeded.library.removeFromLibrary(id).catch(() => undefined)
    }
  })
})

test.describe('Library chips motion and accessibility', () => {
  test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference', colorScheme: 'dark' })

  test('chips animate in and out without a border, and the library stays accessible in both rooms', async ({ page }) => {
    test.setTimeout(120_000)
    const member = await signedIn(page)
    const library = createLibrary(member.client)
    const ids: string[] = []
    try {
      for (const [i, pages] of [300, 620, 200, 640].entries()) {
        const added = await library.addToLibrary({ ...catalogueEdition(`Animated ${i}`), authors: [i % 2 === 0 ? 'Ada One' : 'Ben Two'], pageCount: pages }, { status: 'want_to_read' })
        if (added.error || !added.data) throw new Error(String(added.error))
        ids.push(added.data.id)
      }
      await goto(page, '/library')
      await expect(page.getByTestId('library.wantToRead').locator(':scope > li')).toHaveCount(4)
      await untilStill(page)

      await page.evaluate(() => {
        const w = window as unknown as { __chipTransitions?: { property: string; cls: string; testid: string | null; inRow: boolean; inList: boolean }[] }
        w.__chipTransitions = []
        document.addEventListener('transitionrun', (event) => {
          const el = event.target instanceof Element ? event.target : null
          if (!el) return
          const row = el.closest('[data-testid="library.view.chips"]')
          const wrap = el.closest('.view-chips-motion')
          if (!row && !wrap) return
          w.__chipTransitions?.push({
            property: (event as TransitionEvent).propertyName,
            cls: typeof el.className === 'string' ? el.className : '',
            testid: el.getAttribute('data-testid'),
            inRow: Boolean(row),
            inList: Boolean(el.closest('ul.chips')),
          })
        }, true)
      })

      await page.getByTestId('library.view').click()
      await expect(page.getByTestId('libraryFilter')).toBeVisible()
      await untilStill(page)
      await page.getByTestId('libraryFilter.author').filter({ hasText: 'Ben Two' }).click()
      await page.getByTestId('libraryFilter.pagesMin').fill('500')
      await page.getByTestId('libraryFilter.action').click()
      await expect(page.getByTestId('libraryFilter')).toBeHidden()
      await expect(page.getByTestId('library.view.chips')).toBeVisible()
      await untilStill(page)
      const enter = await page.evaluate(() => (window as unknown as { __chipTransitions: { property: string; testid: string | null; inRow: boolean; inList: boolean }[] }).__chipTransitions)
      expect(enter.some((t) => t.property === 'height' && t.testid === 'library.view.chips')).toBe(true)
      expect(enter.some((t) => t.property === 'opacity' && t.testid === 'library.view.chips')).toBe(true)
      const chipsRow = page.getByTestId('library.view.chips')
      const chipStyle = await chipsRow.evaluate((el) => {
        const s = getComputedStyle(el)
        return { borderBottom: s.borderBottomWidth, boxShadow: s.boxShadow, inToolbar: Boolean(el.closest('[data-testid="library.toolbar"]')) }
      })
      expect(chipStyle.borderBottom).toBe('0px')
      expect(chipStyle.boxShadow).toBe('none')
      expect(chipStyle.inToolbar).toBe(false)
      await expect(page.getByTestId('library.view.chip')).toHaveCount(2)
      await expect(page.getByTestId('library.wantToRead').locator(':scope > li')).toHaveCount(2)

      // Removing one of two chips fades/lifts it; clearing the last collapses the row.
      await page.evaluate(() => { (window as unknown as { __chipTransitions: unknown[] }).__chipTransitions.length = 0 })
      await page.getByTestId('library.view.chip').first().click()
      await untilStill(page)
      await expect(page.getByTestId('library.view.chip')).toHaveCount(1)
      const chipLeave = await page.evaluate(() => (window as unknown as { __chipTransitions: { property: string; testid: string | null; inRow: boolean; inList: boolean; cls: string }[] }).__chipTransitions)
      expect(chipLeave.some((t) => t.property === 'opacity' && t.inList)).toBe(true)
      expect(chipLeave.some((t) => t.property === 'transform' && t.inList)).toBe(true)
      await page.evaluate(() => { (window as unknown as { __chipTransitions: unknown[] }).__chipTransitions.length = 0 })
      await page.getByTestId('library.view.clear').click()
      await untilStill(page)
      await expect(page.getByTestId('library.view.chips')).toHaveCount(0)
      const rowLeave = await page.evaluate(() => (window as unknown as { __chipTransitions: { property: string; testid: string | null; inRow: boolean; inList: boolean; cls: string }[] }).__chipTransitions)
      expect(rowLeave.some((t) => t.property === 'height' && t.testid === 'library.view.chips')).toBe(true)

      // Accessibility in both rooms: the library with the view sheet open and with an active filter chip.
      await expectAccessible(page, 'Library with the view button')
      await page.getByTestId('library.view').click()
      await expect(page.getByTestId('libraryFilter')).toBeVisible()
      await untilStill(page)
      await expectAccessible(page, 'the Library Filter & sort sheet')
      await page.getByTestId('libraryFilter.pagesMin').fill('500')
      await page.getByTestId('libraryFilter.action').click()
      await expect(page.getByTestId('libraryFilter')).toBeHidden()
      await untilStill(page)
      await expect(page.getByTestId('library.view.chips')).toBeVisible()
      await expectAccessible(page, 'Library with an active filter chip')
    } finally {
      for (const id of ids) await library.removeFromLibrary(id).catch(() => undefined)
    }
  })
})
