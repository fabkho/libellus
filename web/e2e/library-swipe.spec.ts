import type { Locator } from '@playwright/test'
import { createLibrary } from '../app/data/library'
import { addDays, isoDay } from '../app/utils/dates'
import { catalogueEdition } from '../tests/support/buddy'
import { expect, test } from './fixtures'
import { goto, signedIn, untilStill } from './support'

const defined = <T>(value: T | null | undefined, what = 'expected a value'): T => {
  if (value == null) throw new Error(what)
  return value
}

/**
 * The Library's horizontal swipe between its three Status tabs (pages/library.vue, utils/librarySwipe.ts), as a finger on a phone: left is next, right previous, clamped at the ends; a vertical drag does not switch and the page still scrolls; taps on rows and actions still work; the quiet view button and chips outside the surface stay theirs and a swipe over the list under a sheet does nothing; a swipe does not also open the row it ended on.
 * The pure thresholds are in web/tests/library-swipe.test.ts.
 */

const TOUCH = { pointerType: 'touch', pointerId: 1, isPrimary: true, button: 0, bubbles: true, cancelable: true }

/** A finger swipe over `target`: pointer down, a few moves, up (the touch pointer events one finger gives). */
async function swipe(target: Locator, dx: number, dy = 0) {
  const box = defined(await target.boundingBox())
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await target.dispatchEvent('pointerdown', { ...TOUCH, clientX: x, clientY: y, buttons: 1 })
  for (const step of [0.2, 0.5, 0.8, 1]) {
    await target.dispatchEvent('pointermove', { ...TOUCH, clientX: x + dx * step, clientY: y + dy * step, buttons: 1 })
  }
  await target.dispatchEvent('pointerup', { ...TOUCH, clientX: x + dx, clientY: y + dy, buttons: 0 })
}

test('a finger swipes between the Library tabs, clamped at the ends, while taps, scrolling and sheets stay their own', async ({ page }) => {
  const member = await signedIn(page)
  const library = createLibrary(member.client)
  const today = isoDay()
  const ids: string[] = []
  try {
    // Enough Want to read rows for the page to scroll on the phone, and entries in all three tabs.
    for (let i = 0; i < 8; i++) {
      const added = await library.addToLibrary(catalogueEdition(`Want ${i}`), { status: 'want_to_read' })
      expect(added.error).toBeNull()
      ids.push(defined(added.data).id)
    }
    for (let i = 0; i < 2; i++) {
      const added = await library.addToLibrary(catalogueEdition(`Reading ${i}`), { status: 'reading', startedOn: addDays(today, -i) })
      expect(added.error).toBeNull()
      ids.push(defined(added.data).id)
    }
    for (let i = 0; i < 2; i++) {
      const added = await library.addToLibrary(catalogueEdition(`Finished ${i}`), { status: 'finished', startedOn: addDays(today, -10), endedOn: addDays(today, -i) })
      expect(added.error).toBeNull()
      ids.push(defined(added.data).id)
    }

    await goto(page, '/library')
    await untilStill(page)
    const tab = (status: string) => page.getByTestId(`library.segment.${status}`)
    const surface = page.getByTestId('library.swipeSurface')
    const firstRow = page.getByTestId('library.entry').first()
    await expect(tab('want_to_read')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('library.entry')).toHaveCount(8)
    await expect(tab('want_to_read')).toContainText('8')
    await expect(tab('reading')).toContainText('2')
    await expect(tab('finished')).toContainText('2')
    // Native vertical scroll and pinch stay the browser's; only horizontal gestures are the app's.
    await expect(surface).toHaveCSS('touch-action', 'pan-y pinch-zoom')

    // Right on the first segment clamps and leaves the tabs alone; the click it would have made is swallowed.
    await swipe(firstRow, 90)
    await expect(tab('want_to_read')).toHaveAttribute('aria-selected', 'true')
    await expect(tab('want_to_read')).toHaveAttribute('tabindex', '0')
    await expect(tab('reading')).toHaveAttribute('tabindex', '-1')
    await firstRow.dispatchEvent('click', { button: 0, detail: 1, bubbles: true, cancelable: true })
    await page.waitForTimeout(150)
    await expect(page).toHaveURL(/\/library\/?$/)
    await expect(page.getByTestId('book.title')).toHaveCount(0)

    // A vertical drag over a row scrolls the page and never switches; it is not default-prevented.
    const notCancelled = await firstRow.evaluate((el) => {
      const box = el.getBoundingClientRect()
      const init = {
        pointerType: 'touch', pointerId: 2, isPrimary: true, button: 0, buttons: 1,
        clientX: box.x + box.width / 2, clientY: box.y + box.height / 2, bubbles: true, cancelable: true,
      }
      const down = new PointerEvent('pointerdown', init)
      const move = new PointerEvent('pointermove', { ...init, clientY: init.clientY - 120 })
      const up = new PointerEvent('pointerup', { ...init, buttons: 0, clientY: init.clientY - 220 })
      const allowed = el.dispatchEvent(down) && el.dispatchEvent(move) && el.dispatchEvent(up)
      return allowed && !down.defaultPrevented && !move.defaultPrevented && !up.defaultPrevented
    })
    expect(notCancelled).toBe(true)
    await expect(tab('want_to_read')).toHaveAttribute('aria-selected', 'true')
    // The page overflows and still scrolls (mobile WebKit has no synthetic wheel or touch scroll): nothing blocked it.
    const scroll = await page.evaluate(() => {
      const before = window.scrollY
      window.scrollTo(0, 220)
      const at = window.scrollY
      window.scrollTo(0, before)
      return { overflow: document.documentElement.scrollHeight - window.innerHeight, at }
    })
    expect(scroll.overflow).toBeGreaterThan(0)
    expect(scroll.at).toBeGreaterThan(0)

    // A tap on a row still opens its Book, after a swipe left that row alone.
    await firstRow.tap()
    await expect(page).toHaveURL(/\/book\//)
    await expect(page.getByTestId('book.title')).toBeVisible()
    await page.getByTestId('book.sheet.close').click()
    await expect(page).toHaveURL(/\/library\/?$/)
    await expect(tab('want_to_read')).toHaveAttribute('aria-selected', 'true')

    // Left on Want to read shows Currently reading; its card is part of the surface.
    await swipe(page.getByTestId('library.entry').first(), -90)
    await expect(tab('reading')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('library.reading')).toBeVisible()
    await expect(page.getByTestId('library.readingCard')).toHaveCount(2)
    // The click the switching swipe would have made is swallowed too: the row it started on did not open.
    await expect(page).toHaveURL(/\/library\/?$/)
    await expect(page.getByTestId('book.title')).toHaveCount(0)

    // A tap on the card's action still opens its sheet (the swipe's suppressed click does not stick).
    await page.getByTestId('library.update').first().tap()
    await expect(page.getByTestId('progress')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('progress')).toBeHidden()
    await untilStill(page)

    // Left on Currently reading shows Finished, with its year heading in the surface.
    await swipe(page.getByTestId('library.readingCard').first(), -90)
    await expect(tab('finished')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('library.yearTitle').first()).toHaveText(today.slice(0, 4))
    await expect(page).toHaveURL(/\/library\/?$/)
    await expect(page.getByTestId('book.title')).toHaveCount(0)
    const year = page.getByTestId('library.yearTitle').first()

    // Left on Finished clamps; right goes back to Currently reading, then to Want to read.
    await swipe(year, -90)
    await expect(tab('finished')).toHaveAttribute('aria-selected', 'true')
    await swipe(year, 90)
    await expect(tab('reading')).toHaveAttribute('aria-selected', 'true')
    await swipe(page.getByTestId('library.readingCard').first(), 90)
    await expect(tab('want_to_read')).toHaveAttribute('aria-selected', 'true')

    // The quiet view button (in the tabs row) is outside the swipe surface: tapping it opens the Filter & sort sheet.
    await page.getByTestId('library.view').tap()
    await expect(page.getByTestId('libraryFilter')).toBeVisible()
    await untilStill(page)
    // Under the open sheet the list is inert: swiping over it does nothing and the sheet stays.
    await swipe(page.getByTestId('library.entry').first(), -90)
    await expect(tab('want_to_read')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('libraryFilter')).toBeVisible()
    await page.getByTestId('libraryFilter.close').tap()
    await expect(page.getByTestId('libraryFilter')).toBeHidden()
    await untilStill(page)
    await page.getByTestId('library.view').tap()
    await expect(page.getByTestId('libraryFilter')).toBeVisible()
    await untilStill(page)
    await page.getByTestId('libraryFilter.sort.title').tap()
    await page.getByTestId('libraryFilter.action').tap()
    await expect(page.getByTestId('libraryFilter')).toBeHidden()
    await untilStill(page)
    await expect(page.getByTestId('library.view')).toHaveAttribute('aria-pressed', 'true')
    // The sort chosen on Want to read stays with that list across a swipe away and back; Currently reading keeps its own.
    await swipe(page.getByTestId('library.entry').first(), -90)
    await expect(tab('reading')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('library.view')).toHaveAttribute('aria-pressed', 'false')
    await swipe(page.getByTestId('library.readingCard').first(), 90)
    await expect(tab('want_to_read')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('library.view')).toHaveAttribute('aria-pressed', 'true')
  } finally {
    for (const id of ids) await library.removeFromLibrary(id)
  }
})

test('swipe reaches empty and no-match states, never starts on the chips row, and survives a cancelled pointer', async ({ page }) => {
  const member = await signedIn(page)
  const library = createLibrary(member.client)
  const ids: string[] = []
  try {
    const only = await library.addToLibrary(catalogueEdition('Only Want'), { status: 'want_to_read' })
    expect(only.error).toBeNull()
    ids.push(defined(only.data).id)

    await goto(page, '/library')
    await untilStill(page)
    const tab = (status: string) => page.getByTestId(`library.segment.${status}`)
    await expect(tab('want_to_read')).toContainText('1')

    // Filter Want to read down to nothing: its no-match state is inside the surface and swipes.
    await page.getByTestId('library.view').tap()
    await expect(page.getByTestId('libraryFilter')).toBeVisible()
    await untilStill(page)
    await page.getByTestId('libraryFilter.pagesMin').fill('500')
    await page.getByTestId('libraryFilter.action').tap()
    await expect(page.getByTestId('libraryFilter')).toBeHidden()
    await untilStill(page)
    await expect(page.getByTestId('library.viewEmpty')).toBeVisible()
    await expect(page.getByTestId('library.view.chips')).toBeVisible()
    await expect(page.getByTestId('library.view')).toHaveAttribute('aria-pressed', 'true')

    await swipe(page.getByTestId('library.viewEmpty'), -90)
    await expect(tab('reading')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('library.segmentEmpty.reading')).toBeVisible()
    await swipe(page.getByTestId('library.segmentEmpty.reading'), 90)
    await expect(tab('want_to_read')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('library.viewEmpty')).toBeVisible()
    await expect(page.getByTestId('library.view')).toHaveAttribute('aria-pressed', 'true')

    // The chips row scrolls sideways and is outside the surface: a swipe starting on it never switches tabs.
    await swipe(page.getByTestId('library.view.chips'), -90)
    await expect(tab('want_to_read')).toHaveAttribute('aria-selected', 'true')

    // Clear the filter: the one row is back; a pointer cancelled mid-swipe leaves the tab alone.
    await page.getByTestId('library.view.chip').tap()
    await untilStill(page)
    await expect(page.getByTestId('library.entry')).toHaveCount(1)
    await expect(page.getByTestId('library.viewEmpty')).toHaveCount(0)
    await page.getByTestId('library.entry').first().evaluate((el) => {
      const box = el.getBoundingClientRect()
      const init = {
        pointerType: 'touch', pointerId: 7, isPrimary: true, button: 0, buttons: 1, bubbles: true, cancelable: true,
        clientX: box.x + box.width / 2, clientY: box.y + box.height / 2,
      }
      el.dispatchEvent(new PointerEvent('pointerdown', init))
      el.dispatchEvent(new PointerEvent('pointermove', { ...init, clientX: init.clientX - 30 }))
      el.dispatchEvent(new PointerEvent('pointercancel', { ...init, buttons: 0 }))
    })
    await expect(tab('want_to_read')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('library.entry')).toHaveCount(1)

    // Empty segments swipe too: left to Finished empty, right back to Reading, right back to Want.
    await page.getByTestId('library.segment.reading').tap()
    await expect(page.getByTestId('library.segmentEmpty.reading')).toBeVisible()
    await swipe(page.getByTestId('library.segmentEmpty.reading'), -90)
    await expect(tab('finished')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('library.segmentEmpty.finished')).toBeVisible()
    await swipe(page.getByTestId('library.segmentEmpty.finished'), 90)
    await expect(tab('reading')).toHaveAttribute('aria-selected', 'true')
    await swipe(page.getByTestId('library.segmentEmpty.reading'), 90)
    await expect(tab('want_to_read')).toHaveAttribute('aria-selected', 'true')

    // A tap still opens the row after the cancelled gesture and the swipes.
    await page.getByTestId('library.entry').tap()
    await expect(page).toHaveURL(/\/book\//)
    await expect(page.getByTestId('book.title')).toBeVisible()
  } finally {
    for (const id of ids) await library.removeFromLibrary(id)
  }
})
