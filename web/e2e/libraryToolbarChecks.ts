import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'
import { createLibrary } from '../app/data/library'
import { addDays, isoDay } from '../app/utils/dates'
import { catalogueEdition } from '../tests/support/buddy'
import { expectNoSideScroll, goto, signedIn, untilStill } from './support'

const must = <T>(value: T | null | undefined): T => {
  if (value == null) throw new Error('expected a value')
  return value
}

/**
 * The Library tabs row: the three Status tabs and the icon-only round Filter and Sort buttons
 * on one line at 320/360/390 (no wrap, no side scroll), the active filter chips directly under
 * it, the old "x books" count gone, and the pressed states, accessible names and filter badge.
 * Shared by the WebKit and Chromium specs.
 */

const today = isoDay()

async function seedLibrary(page: Page) {
  const member = await signedIn(page)
  const library = createLibrary(member.client)
  const ids: string[] = []
  const add = async (title: string, author: string, pages: number, status: 'want_to_read' | 'reading' | 'finished') => {
    const book = { ...catalogueEdition(title), authors: [author], pageCount: pages }
    const added = await library.addToLibrary(book, {
      status,
      ...(status === 'reading' ? { startedOn: addDays(today, -1) } : {}),
      ...(status === 'finished' ? { startedOn: addDays(today, -10), endedOn: today } : {}),
    })
    if (added.error || !added.data) throw new Error(`Book fixture failed: ${String(added.error)}`)
    ids.push(added.data.id)
  }
  await add('Toolbar Short 1', 'Ada One', 180, 'want_to_read')
  await add('Toolbar Long 1', 'Ben Two', 620, 'want_to_read')
  await add('Toolbar Short 2', 'Ada One', 190, 'want_to_read')
  await add('Toolbar Long 2', 'Ben Two', 640, 'want_to_read')
  await add('Toolbar Reading 1', 'Ada One', 300, 'reading')
  await add('Toolbar Reading 2', 'Ben Two', 300, 'reading')
  await add('Toolbar Finished 1', 'Ada One', 300, 'finished')
  await add('Toolbar Finished 2', 'Ben Two', 300, 'finished')
  return { ids, library }
}

async function layoutAt(page: Page, width: number) {
  await page.setViewportSize({ width, height: 844 })
  await untilStill(page)
  await expectNoSideScroll(page, `the Library tabs row at ${width} px`)
  return page.evaluate(() => {
    const box = (el: Element | null) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom, top: r.top, left: r.left }
    }
    const row = document.querySelector('.library-tabs')
    const tablist = document.querySelector('[role=tablist]')
    const filter = document.querySelector('[data-testid="library.view.filter"]')
    const sort = document.querySelector('[data-testid="library.view.sort"]')
    const surface = document.querySelector('[data-testid="library.swipeSurface"]')
    return {
      viewport: window.innerWidth,
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
      row: box(row),
      tablist: box(tablist),
      filter: box(filter),
      sort: box(sort),
      surface: box(surface),
      tabs: [...document.querySelectorAll('[role=tab]')].map((el) => ({ text: el.textContent?.replace(/\s+/g, ' ').trim(), ...box(el) })),
      filterText: filter?.textContent?.trim() ?? '',
      sortText: sort?.textContent?.trim() ?? '',
      filterLabel: filter?.getAttribute('aria-label'),
      sortLabel: sort?.getAttribute('aria-label'),
      filterPressed: filter?.getAttribute('aria-pressed'),
      sortPressed: sort?.getAttribute('aria-pressed'),
      groupLabel: document.querySelector('[data-testid="library.view"]')?.getAttribute('aria-label'),
      tablistButtons: document.querySelectorAll('[role=tablist] button').length,
      viewInTablist: document.querySelectorAll('[role=tablist] [data-testid="library.view.filter"], [role=tablist] [data-testid="library.view.sort"]').length,
      count: document.querySelectorAll('[data-testid="library.view.count"]').length,
      chips: document.querySelectorAll('[data-testid="library.view.chips"]').length,
    }
  })
}

export async function checkLibraryToolbar(page: Page) {
  const seeded = await seedLibrary(page)
  try {
    await goto(page, '/library')
    await expect(page.getByTestId('library.segment.want_to_read')).toContainText('4')
    await expect(page.getByTestId('library.segment.reading')).toContainText('2')
    await expect(page.getByTestId('library.segment.finished')).toContainText('2')
    await untilStill(page)

    for (const width of [320, 360, 390]) {
      const layout = await layoutAt(page, width)
      expect(layout.scroll).toBeLessThanOrEqual(layout.client)
      expect(layout.count).toBe(0)
      expect(layout.chips).toBe(0)
      expect(layout.viewInTablist).toBe(0)
      expect(layout.tablistButtons).toBe(3)
      expect(layout.groupLabel).toBe('Filter and sort')
      expect(layout.filterText).toBe('')
      expect(layout.sortText).toBe('')
      expect(layout.filterLabel).toBe('Filter')
      expect(layout.sortLabel).toBe('Sort: Date added')
      expect(layout.filterPressed).toBe('false')
      expect(layout.sortPressed).toBe('false')
      const row = must(layout.row)
      const tablist = must(layout.tablist)
      const filter = must(layout.filter)
      const sort = must(layout.sort)
      const surface = must(layout.surface)
      // One row high, no tab wrapping, everything inside the screen.
      expect(row.height).toBeLessThan(50)
      expect(row.height).toBeGreaterThanOrEqual(44)
      expect(layout.tabs).toHaveLength(3)
      for (const tab of layout.tabs) {
        expect(tab.y).toBeCloseTo(tablist.y, 0)
        expect(tab.height).toBe(44)
        expect(tab.width).toBeGreaterThanOrEqual(44)
        expect(tab.right).toBeLessThanOrEqual(tablist.right + 0.5)
        expect(tab.left).toBeGreaterThanOrEqual(tablist.left - 0.5)
        expect(tab.bottom).toBeLessThanOrEqual(row.bottom + 0.5)
      }
      // Two 44 px round icon buttons in the same row, as siblings after the tablist.
      expect(filter.width).toBeGreaterThanOrEqual(44)
      expect(filter.height).toBeGreaterThanOrEqual(44)
      expect(sort.width).toBeGreaterThanOrEqual(44)
      expect(sort.height).toBeGreaterThanOrEqual(44)
      expect(filter.y).toBeCloseTo(row.y, 0)
      expect(sort.y).toBeCloseTo(row.y, 0)
      expect(filter.bottom).toBeLessThanOrEqual(row.bottom + 0.5)
      expect(sort.bottom).toBeLessThanOrEqual(row.bottom + 0.5)
      expect(tablist.right).toBeLessThanOrEqual(filter.left + 0.5)
      expect(filter.right).toBeLessThanOrEqual(sort.left + 0.5)
      expect(sort.right).toBeLessThanOrEqual(layout.viewport)
      // No empty view bar: with no chips the list starts right under the tabs row.
      const gap = surface.top - row.bottom
      expect(gap).toBeGreaterThanOrEqual(0)
      expect(gap).toBeLessThanOrEqual(8)
      // The old result count ("x books") is gone from the screen.
      expect(await page.locator('[data-testid="library.view"]').innerText()).toBe('')
      expect(await page.getByText(/^\d+ books?$/).count()).toBe(0)
    }

    // At 390: the filter sheet sets a filter, its chip row sits directly under the tabs, and the
    // Filter button shows the count badge, the pressed state and the count in its accessible name.
    await layoutAt(page, 390)
    await page.getByTestId('library.view.filter').click()
    await expect(page.getByTestId('libraryFilter')).toBeVisible()
    await untilStill(page)
    await page.getByTestId('libraryFilter.pagesMin').fill('500')
    await page.getByTestId('libraryFilter.action').click()
    await expect(page.getByTestId('libraryFilter')).toBeHidden()
    await untilStill(page)
    await expect(page.getByTestId('library.wantToRead').locator(':scope > li')).toHaveCount(2)
    await expect(page.getByTestId('library.segment.want_to_read')).toContainText('4')
    await expect(page.getByTestId('library.view.filter')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('library.view.filter')).toHaveAttribute('aria-label', 'Filter, 1 active')
    await expect(page.getByTestId('library.view.filterCount')).toHaveText('1')
    await expect(page.getByTestId('library.view.filterCount')).toHaveAttribute('aria-hidden', 'true')
    await expect(page.getByTestId('library.view.filter')).toHaveText('1')
    const filtered = await page.evaluate(() => {
      const row = document.querySelector('.library-tabs')?.getBoundingClientRect()
      const chips = document.querySelector('[data-testid="library.view.chips"]')?.getBoundingClientRect()
      const surface = document.querySelector('[data-testid="library.swipeSurface"]')?.getBoundingClientRect()
      const chip = document.querySelector('[data-testid="library.view.chip"]')
      return { row: row && row.toJSON(), chips: chips && chips.toJSON(), surface: surface && surface.toJSON(), chipBox: chip && chip.getBoundingClientRect().toJSON(), chipText: chip?.textContent?.trim(), chipLabel: chip?.getAttribute('aria-label') }
    })
    expect(filtered.chipText).toContain('500+ pages')
    expect(filtered.chipLabel).toBe('Remove filter: 500+ pages')
    expect(must(filtered.chipBox).top - must(filtered.row).bottom).toBeGreaterThanOrEqual(12)
    expect(must(filtered.chipBox).top - must(filtered.row).bottom).toBeLessThanOrEqual(20)
    expect(must(filtered.chips).bottom).toBeLessThanOrEqual(must(filtered.surface).top + 0.5)
    await expectNoSideScroll(page, 'the Library with a filter chip at 390 px')
    await page.getByTestId('library.view.clear').waitFor()

    // Clear: the chip row goes away and there is no leftover gap or pressed state.
    await page.getByTestId('library.view.chip').click()
    await untilStill(page)
    await expect(page.getByTestId('library.wantToRead').locator(':scope > li')).toHaveCount(4)
    await expect(page.getByTestId('library.view.filter')).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByTestId('library.view.filter')).toHaveAttribute('aria-label', 'Filter')
    await expect(page.getByTestId('library.view.filterCount')).toHaveCount(0)
    await expect(page.getByTestId('library.view.chips')).toHaveCount(0)
    const cleared = await page.evaluate(() => {
      const row = document.querySelector('.library-tabs')?.getBoundingClientRect()
      const surface = document.querySelector('[data-testid="library.swipeSurface"]')?.getBoundingClientRect()
      if (!row || !surface) throw new Error('layout missing')
      return surface.top - row.bottom
    })
    expect(cleared).toBeLessThanOrEqual(8)

    // Sort: the Sort button carries the current sort in its accessible name and the pressed state when not default.
    await page.getByTestId('library.view.sort').click()
    await expect(page.getByTestId('librarySort')).toBeVisible()
    await untilStill(page)
    await page.getByTestId('librarySort.title').click()
    await expect(page.getByTestId('librarySort')).toBeHidden()
    await untilStill(page)
    await expect(page.getByTestId('library.view.sort')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('library.view.sort')).toHaveAttribute('aria-label', 'Sort: Title')
    await expect(page.getByTestId('library.entryTitle').first()).toContainText('Toolbar Long 1')
    await page.getByTestId('library.view.sort').click()
    await expect(page.getByTestId('librarySort')).toBeVisible()
    await untilStill(page)
    await page.getByTestId('librarySort.dateAdded').click()
    await expect(page.getByTestId('librarySort')).toBeHidden()
    await untilStill(page)
    await expect(page.getByTestId('library.view.sort')).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByTestId('library.view.sort')).toHaveAttribute('aria-label', 'Sort: Date added')
  } finally {
    for (const id of seeded.ids) await seeded.library.removeFromLibrary(id).catch(() => undefined)
  }
}
