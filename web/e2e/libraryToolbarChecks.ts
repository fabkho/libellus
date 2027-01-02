import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'
import de from '../i18n/locales/de.json' with { type: 'json' }
import en from '../i18n/locales/en.json' with { type: 'json' }
import { createLibrary } from '../app/data/library'
import { addDays, isoDay } from '../app/utils/dates'
import { catalogueEdition } from '../tests/support/buddy'
import { expectNoSideScroll, goto, signedIn, untilStill } from './support'

const must = <T>(value: T | null | undefined): T => {
  if (value == null) throw new Error('expected a value')
  return value
}

/**
 * The Library toolbar (the refinement round): one left-spaced Status tab row with a single quiet
 * icon-only Filter & sort button at the right (no face, background or border), the borderless chips
 * row outside the sticky tabs, and the unified Filter & sort sheet (friends-style title header,
 * pinned Apply, Sort by pills + filter facets). At 320/360/390 in English and German with two-digit
 * counts. Shared by the WebKit and Chromium specs.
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
  // 12 / 12 / 12: every count two digits, and two long Want to read rows pass the 500-page filter.
  for (let i = 0; i < 12; i++) {
    const long = i >= 10
    await add(`Toolbar Want ${String(i).padStart(2, '0')}`, i % 2 === 0 ? 'Ada One' : 'Ben Two', long ? 620 + i * 10 : 180 + i * 10, 'want_to_read')
  }
  for (let i = 0; i < 12; i++) {
    await add(`Toolbar Reading ${String(i).padStart(2, '0')}`, i % 2 === 0 ? 'Ada One' : 'Ben Two', 300 + i * 10, 'reading')
  }
  for (let i = 0; i < 12; i++) {
    await add(`Toolbar Finished ${String(i).padStart(2, '0')}`, i % 2 === 0 ? 'Ada One' : 'Ben Two', 300 + i * 10, 'finished')
  }
  return { ids, library }
}

async function layoutAt(page: Page, width: number) {
  await page.setViewportSize({ width, height: 844 })
  await untilStill(page)
  await expectNoSideScroll(page, `the Library toolbar at ${width} px`)
  return page.evaluate(() => {
    const box = (el: Element | null) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom, top: r.top, left: r.left }
    }
    const view = document.querySelector('[data-testid="library.view"]')
    const viewStyle = view ? getComputedStyle(view) : null
    const viewSvg = view?.querySelector('svg')
    const tablist = document.querySelector('[role=tablist]')
    const tablistStyle = tablist ? getComputedStyle(tablist) : null
    const toolbar = document.querySelector('[data-testid="library.toolbar"]')
    return {
      viewport: window.innerWidth,
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
      toolbar: box(toolbar),
      tabsRow: box(document.querySelector('.library-tabs')),
      tablist: box(tablist),
      tablistJustify: tablistStyle?.justifyContent,
      tablistGap: tablistStyle?.columnGap,
      view: box(view),
      viewStyle: viewStyle
        ? {
            background: viewStyle.backgroundColor,
            borderTop: viewStyle.borderTopWidth,
            borderRight: viewStyle.borderRightWidth,
            borderBottom: viewStyle.borderBottomWidth,
            borderLeft: viewStyle.borderLeftWidth,
            boxShadow: viewStyle.boxShadow,
            color: viewStyle.color,
          }
        : null,
      viewSvg: box(viewSvg),
      viewInTablist: view?.closest('[role=tablist]') ? 1 : 0,
      viewLabel: view?.getAttribute('aria-label'),
      viewPressed: view?.getAttribute('aria-pressed'),
      viewHasPopup: view?.getAttribute('aria-haspopup'),
      viewCount: document.querySelectorAll('[data-testid="library.view.filterCount"]').length,
      oldControls: document.querySelectorAll('[data-testid="library.view.filter"], [data-testid="library.view.sort"]').length,
      tablistButtons: document.querySelectorAll('[role=tablist] button').length,
      tabs: [...document.querySelectorAll('[role=tab]')].map((el) => {
        const style = getComputedStyle(el)
        const count = el.querySelector('.tab-count')
        return {
          text: el.textContent?.replace(/\s+/g, ' ').trim(),
          ...box(el),
          fontSize: style.fontSize,
          fontWeight: style.fontWeight,
          justifyContent: getComputedStyle(el).justifyContent,
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
          whiteSpace: style.whiteSpace,
          countFont: count ? getComputedStyle(count).fontSize : null,
        }
      }),
      chipsRow: document.querySelectorAll('[data-testid="library.view.chips"]').length,
      countRow: document.querySelectorAll('[data-testid="library.view.count"]').length,
    }
  })
}

type Layout = Awaited<ReturnType<typeof layoutAt>>

function assertRowGeometry(layout: Layout, width: number, messages: typeof en) {
  const L = messages.library.view
  expect(layout.scroll, 'no side scroll').toBeLessThanOrEqual(layout.client)
  expect(layout.countRow).toBe(0)
  expect(layout.oldControls).toBe(0)
  expect(layout.viewInTablist).toBe(0)
  expect(layout.tablistButtons).toBe(3)
  expect(layout.chipsRow).toBe(0)
  expect(layout.viewCount).toBe(0)
  expect(layout.viewLabel).toBe(L.label)
  expect(layout.viewPressed).toBe('false')
  expect(layout.viewHasPopup).toBe('dialog')

  const row = must(layout.tabsRow)
  const tablist = must(layout.tablist)
  const view = must(layout.view)
  const viewStyle = must(layout.viewStyle)
  const viewSvg = must(layout.viewSvg)
  expect(row.height, `row height at ${width}`).toBeGreaterThanOrEqual(44)
  expect(row.height, `row height at ${width}`).toBeLessThan(47)
  expect(['flex-start', 'flow-start']).toContain(layout.tablistJustify)
  expect(layout.tabs).toHaveLength(3)

  // Tabs: left-spaced with equal natural gaps, no wrap/clip, 44 px tall, legible 12.5–13 px labels.
  for (const tab of layout.tabs) {
    expect(tab.y).toBeCloseTo(tablist.y, 0)
    expect(tab.height).toBe(44)
    expect(tab.width).toBeGreaterThanOrEqual(44)
    expect(tab.right).toBeLessThanOrEqual(view.left + 0.5)
    expect(tab.left).toBeGreaterThanOrEqual(tablist.left - 0.5)
    expect(tab.bottom).toBeLessThanOrEqual(row.bottom + 0.5)
    expect(tab.scrollWidth, `tab ${tab.text} not clipped`).toBeLessThanOrEqual(tab.clientWidth + 1)
    expect(tab.whiteSpace).toBe('nowrap')
    expect(Number.parseFloat(tab.fontSize)).toBeGreaterThanOrEqual(12.5)
    expect(Number.parseFloat(tab.fontSize)).toBeLessThanOrEqual(13)
    expect(tab.countFont).toBe('11px')
    expect(tab.text).toMatch(/\d/)
  }
  const first = must(layout.tabs[0])
  const second = must(layout.tabs[1])
  const third = must(layout.tabs[2])
  expect(first.left, 'first tab at the content edge').toBeGreaterThanOrEqual(19.5)
  expect(first.left).toBeLessThanOrEqual(20.5)
  const gap1 = second.left - first.right
  const gap2 = third.left - second.right
  expect(gap1).toBeGreaterThanOrEqual(3)
  expect(gap1).toBeLessThanOrEqual(25)
  expect(Math.abs(gap1 - gap2), 'consistent tab gaps').toBeLessThanOrEqual(0.75)
  if (width === 390) {
    expect(Number.parseFloat(must(layout.tablistGap))).toBeCloseTo(24, 0)
    expect(Number.parseFloat(first.fontSize)).toBeCloseTo(13, 0)
  } else if (width === 360) {
    expect(Number.parseFloat(must(layout.tablistGap))).toBeCloseTo(16, 0)
  } else {
    expect(Number.parseFloat(must(layout.tablistGap))).toBeCloseTo(4, 0)
    expect(Number.parseFloat(first.fontSize)).toBeCloseTo(12.5, 1)
  }

  // The one quiet view button: 44 × 44 target at the row's right edge, icon-only, no face/border/background.
  expect(view.width).toBe(44)
  expect(view.height).toBe(44)
  expect(view.y).toBeCloseTo(row.y, 0)
  expect(view.bottom).toBeLessThanOrEqual(row.bottom + 0.5)
  expect(view.right).toBeLessThanOrEqual(layout.viewport)
  expect(view.left).toBeGreaterThanOrEqual(third.right)
  expect(viewStyle.background).toBe('rgba(0, 0, 0, 0)')
  expect(viewStyle.borderTop).toBe('0px')
  expect(viewStyle.borderRight).toBe('0px')
  expect(viewStyle.borderBottom).toBe('0px')
  expect(viewStyle.borderLeft).toBe('0px')
  expect(viewStyle.boxShadow).toBe('none')
  expect(viewSvg.width).toBe(20)
  expect(viewSvg.height).toBe(20)
  expect(viewSvg.x).toBeGreaterThanOrEqual(view.x)
  expect(viewSvg.right).toBeLessThanOrEqual(layout.viewport)
  // The chip row starts right under the tabs row (no gap, no border).
  expect(must(layout.toolbar).bottom).toBeCloseTo(row.bottom, 0)
}

export async function checkLibraryToolbar(page: Page, locale: 'en' | 'de' = 'en') {
  const messages = locale === 'de' ? de : en
  const L = messages.library.view
  if (locale === 'de') await page.addInitScript(() => window.localStorage.setItem('libellus-locale', 'de'))
  const seeded = await seedLibrary(page)
  try {
    await goto(page, '/library')
    await expect(page.getByTestId('library.segment.want_to_read')).toContainText('12')
    await expect(page.getByTestId('library.segment.reading')).toContainText('12')
    await expect(page.getByTestId('library.segment.finished')).toContainText('12')
    await expect(page.getByTestId('library.wantToRead').locator(':scope > li')).toHaveCount(12)
    await untilStill(page)

    const originalTitles = await page.getByTestId('library.entryTitle').allInnerTexts()

    for (const width of [320, 360, 390]) {
      const layout = await layoutAt(page, width)
      await expect(page.getByTestId('library.segment.want_to_read')).toContainText('12')
      assertRowGeometry(layout, width, messages as typeof en)
    }

    // ---- The unified Filter & sort sheet at 390: friends-style title header, pinned Apply footer.
    await layoutAt(page, 390)
    await page.getByTestId('library.view').click()
    const sheet = page.getByTestId('libraryFilter')
    await expect(sheet).toBeVisible()
    await untilStill(page)
    await expect(sheet).toHaveAttribute('data-header-mode', 'fixed')
    await expect(page.getByTestId('libraryFilter.header')).toHaveAttribute('data-layout', 'title')
    await expect(page.getByTestId('libraryFilter.sheetTitle')).toHaveText(L.sheetTitle)
    await expect(page.getByTestId('libraryFilter.close')).toBeVisible()
    await expect(page.getByTestId('libraryFilter.cancel')).toHaveCount(0)
    await expect(page.getByTestId('libraryFilter.action')).toBeVisible()
    await expect(page.getByTestId('libraryFilter.action')).toHaveText(L.apply)
    await expect(page.locator('[data-sheet-footer]')).toBeVisible()
    // Sort by pills at the top, all options of Want to read; the chosen one shows its direction.
    await expect(page.getByTestId('libraryFilter.sort')).toBeVisible()
    for (const key of ['dateAdded', 'title', 'author', 'pages'] as const) {
      await expect(page.getByTestId(`libraryFilter.sort.${key}`)).toBeVisible()
    }
    await expect(page.getByTestId('libraryFilter.sort.dateAdded')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('libraryFilter.sort.dateAdded')).toHaveAttribute('aria-label', `${L.sortKey.dateAdded}, ${L.sortDir.dateAdded.desc}`)
    await expect(page.getByTestId('libraryFilter.sort.dateAdded.dir')).toBeVisible()
    await expect(page.getByTestId('libraryFilter.sort.title')).toHaveAttribute('aria-pressed', 'false')

    // Cancel (✕) discards a draft; Apply commits sort + filter together.
    await page.getByTestId('libraryFilter.pagesMin').fill('500')
    await page.getByTestId('libraryFilter.close').click()
    await expect(sheet).toBeHidden()
    await untilStill(page)
    await expect(page.getByTestId('library.view.chips')).toHaveCount(0)
    await expect(page.getByTestId('library.view')).toHaveAttribute('aria-pressed', 'false')

    await page.getByTestId('library.view').click()
    await expect(sheet).toBeVisible()
    await untilStill(page)
    await page.getByTestId('libraryFilter.pagesMin').fill('500')
    await page.getByTestId('libraryFilter.sort.title').click()
    await expect(page.getByTestId('libraryFilter.sort.title')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('libraryFilter.sort.title')).toHaveAttribute('aria-label', `${L.sortKey.title}, ${L.sortDir.title.asc}`)
    await page.getByTestId('libraryFilter.action').click()
    await expect(sheet).toBeHidden()
    await untilStill(page)

    await expect(page.getByTestId('library.view')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('library.view')).toHaveAttribute('aria-label', L.filterCount.replace('{count}', '1'))
    const filterCount = page.getByTestId('library.view.filterCount')
    await expect(filterCount).toHaveText('1')
    await expect(filterCount).toHaveAttribute('aria-hidden', 'true')
    const rows = page.getByTestId('library.wantToRead').locator(':scope > li')
    await expect(rows).toHaveCount(2)
    const filteredTitles = await page.getByTestId('library.entryTitle').allInnerTexts()
    expect(filteredTitles).toEqual([...filteredTitles].sort((a, b) => a.localeCompare(b)))

    // Chips: outside the sticky toolbar, no bottom border, removable; chips scroll with the list.
    const chip = page.getByTestId('library.view.chip')
    await expect(chip).toHaveCount(1)
    await expect(chip).toContainText(L.pages.chipMin.replace('{min}', '500'))
    await expect(chip).toHaveAttribute('aria-label', L.removeChip.replace('{name}', L.pages.chipMin.replace('{min}', '500')))
    await expect(page.getByTestId('library.view.clear')).toBeVisible()
    const chipsLayout = await page.getByTestId('library.view.chips').evaluate((el) => {
      const style = getComputedStyle(el)
      const rect = el.getBoundingClientRect()
      return {
        borderBottom: style.borderBottomWidth,
        boxShadow: style.boxShadow,
        inToolbar: Boolean(el.closest('[data-testid="library.toolbar"]')),
        top: rect.top,
        height: rect.height,
      }
    })
    expect(chipsLayout.borderBottom).toBe('0px')
    expect(chipsLayout.boxShadow).toBe('none')
    expect(chipsLayout.inToolbar).toBe(false)
    expect(chipsLayout.height).toBeGreaterThanOrEqual(44)
    expect(chipsLayout.top).toBeGreaterThanOrEqual(must((await layoutAt(page, 390)).tabsRow).bottom - 0.5)
    await expectNoSideScroll(page, 'the Library with an active filter chip')

    // A filter that keeps all 12 rows lets the page scroll: the chip row scrolls away under the sticky tabs.
    await page.getByTestId('library.view').click()
    await expect(sheet).toBeVisible()
    await untilStill(page)
    await page.getByTestId('libraryFilter.pagesMin').fill('')
    await page.getByTestId('libraryFilter.pagesMax').fill('800')
    await page.getByTestId('libraryFilter.action').click()
    await expect(sheet).toBeHidden()
    await untilStill(page)
    await expect(rows).toHaveCount(12)
    await expect(page.getByTestId('library.view.chip')).toContainText(L.pages.chipMax.replace('{max}', '800'))
    await page.evaluate(() => window.scrollTo(0, 300))
    await page.waitForTimeout(150)
    const scrolledChips = await page.getByTestId('library.view.chips').evaluate((el) => el.getBoundingClientRect().top)
    const scrolledTabs = await page.getByTestId('library.toolbar').evaluate((el) => el.getBoundingClientRect().top)
    expect(scrolledTabs).toBeCloseTo(0, 0)
    expect(scrolledChips).toBeLessThan(0)
    await page.evaluate(() => window.scrollTo(0, 0))
    await untilStill(page)

    // Removing the chip clears the filter (sort stays); the chip row animates out and disappears.
    await page.getByTestId('library.view.chip').click()
    await untilStill(page)
    await expect(rows).toHaveCount(12)
    await expect(page.getByTestId('library.view.chips')).toHaveCount(0)
    await expect(page.getByTestId('library.view')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('library.view')).toHaveAttribute('aria-label', L.label)
    await expect(page.getByTestId('library.view.filterCount')).toHaveCount(0)

    // Sorting flips the chosen pill's direction, and Clear all resets both sort and filters.
    await page.getByTestId('library.view').click()
    await expect(sheet).toBeVisible()
    await untilStill(page)
    await expect(page.getByTestId('libraryFilter.sort.title')).toHaveAttribute('aria-label', `${L.sortKey.title}, ${L.sortDir.title.asc}`)
    await page.getByTestId('libraryFilter.sort.title').click()
    await expect(page.getByTestId('libraryFilter.sort.title')).toHaveAttribute('aria-label', `${L.sortKey.title}, ${L.sortDir.title.desc}`)
    await page.getByTestId('libraryFilter.pagesMin').fill('500')
    await page.getByTestId('libraryFilter.action').click()
    await expect(sheet).toBeHidden()
    await untilStill(page)
    await expect(page.getByTestId('library.view.chips')).toHaveCount(1)
    const descTitles = await page.getByTestId('library.entryTitle').allInnerTexts()
    expect(descTitles).toEqual([...descTitles].sort((a, b) => b.localeCompare(a)))
    await page.getByTestId('library.view').click()
    await expect(sheet).toBeVisible()
    await untilStill(page)
    await page.getByTestId('libraryFilter.clear').click()
    await expect(page.getByTestId('libraryFilter.sort.dateAdded')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('libraryFilter.pagesMin')).toHaveValue('')
    await page.getByTestId('libraryFilter.action').click()
    await expect(sheet).toBeHidden()
    await untilStill(page)
    await expect(page.getByTestId('library.view.chips')).toHaveCount(0)
    await expect(page.getByTestId('library.view')).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByTestId('library.view')).toHaveAttribute('aria-label', L.label)
    await expect(page.getByTestId('library.entryTitle')).toHaveText(originalTitles)
  } finally {
    for (const id of seeded.ids) await seeded.library.removeFromLibrary(id).catch(() => undefined)
  }
}
