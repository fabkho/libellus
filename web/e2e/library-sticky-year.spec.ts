import { createLibrary } from '../app/data/library'
import { addDays, isoDay } from '../app/utils/dates'
import { catalogueEdition } from '../tests/support/buddy'
import { expect, test } from './fixtures'
import { goto, signedIn, untilStill } from './support'

/**
 * The Library's sticky toolbar and status-bar veil (pages/library.vue, docs/parity.md,
 * docs/MOTION.md): the tabs row and quiet view button stay pinned under the status bar on every
 * segment, Finished's year headings pin exactly beneath it (never overlapping), scroll back
 * returns the row to its place, and the masked-blur veil covers the inset above it for all
 * segments across Glass states, with the opaque fallback. Reduce Motion is the default here.
 */

const INSET = 32

const must = <T>(value: T | null | undefined): T => {
  if (value == null) throw new Error('expected a value')
  return value
}

const styleOf = (page: import('@playwright/test').Page, selector: string) =>
  page.locator(selector).first().evaluate((el) => {
    const s = getComputedStyle(el)
    return {
      position: s.position,
      top: s.top,
      zIndex: s.zIndex,
      backdropFilter: s.backdropFilter || s.webkitBackdropFilter,
      maskImage: s.maskImage || s.webkitMaskImage,
    }
  })

test('Finished pins each year below the sticky toolbar with the status-bar veil, across years, sorts and Glass states', async ({ page }) => {
  const member = await signedIn(page)
  const library = createLibrary(member.client)
  const year = Number(isoDay().slice(0, 4))
  const ids: string[] = []
  try {
    // Three years, enough rows to scroll each past the pinned heading.
    for (let i = 0; i < 6; i++) {
      for (const [yearOffset, count] of [
        [0, 6],
        [1, 4],
        [2, 4],
      ] as const) {
        if (i >= count) continue
        // The current year groups on today's day so the fixture never ends in the future (1 January has no later day).
        const endedOn = yearOffset === 0 ? isoDay() : `${year - yearOffset}-06-${String(10 + i).padStart(2, '0')}`
        const added = await library.addToLibrary(catalogueEdition(`Sticky ${yearOffset}-${i}`), {
          status: 'finished',
          startedOn: yearOffset === 0 ? addDays(isoDay(), -10) : `${year - yearOffset}-05-01`,
          endedOn,
        })
        expect(added.error).toBeNull()
        ids.push(must(added.data).id)
      }
    }

    await goto(page, '/library')
    await untilStill(page)
    // An installed app's status-bar inset: the shell reads the four tokens from :root (assets/css/main.css).
    await page.addStyleTag({ content: `:root { --safe-area-top: ${INSET}px; --safe-area-bottom: 24px; }` })

    // The veil covers the inset above the sticky toolbar on every loaded segment, not only Finished.
    const veil = page.getByTestId('library.toolbarVeil')
    await expect(veil).toBeVisible()
    await expect(veil).toHaveAttribute('aria-hidden', 'true')
    const rest = await page.evaluate(() => {
      const veilEl = document.querySelector('[data-testid="library.toolbarVeil"]') as HTMLElement
      const box = veilEl.getBoundingClientRect()
      const s = getComputedStyle(veilEl)
      const layers = [...veilEl.querySelectorAll<HTMLElement>('.toolbar-veil__layer')]
      const tint = veilEl.querySelector('.toolbar-veil__tint') as HTMLElement
      const fallback = veilEl.querySelector('.toolbar-veil__fallback') as HTMLElement
      return {
        rect: { top: box.top, left: box.left, width: box.width, height: box.height },
        position: s.position,
        zIndex: Number(s.zIndex),
        pointerEvents: s.pointerEvents,
        layers: layers.map((el) => {
          const ls = getComputedStyle(el)
          return {
            filter: ls.backdropFilter || ls.webkitBackdropFilter,
            mask: ls.maskImage || ls.webkitMaskImage,
            display: ls.display,
          }
        }),
        tint: {
          display: getComputedStyle(tint).display,
          image: getComputedStyle(tint).backgroundImage,
        },
        fallback: {
          display: getComputedStyle(fallback).display,
          background: getComputedStyle(fallback).backgroundColor,
        },
      }
    })
    expect(rest.rect.top).toBe(0)
    expect(rest.rect.height).toBeCloseTo(INSET, 0)
    expect(rest.position).toBe('fixed')
    expect(rest.pointerEvents).toBe('none')
    expect(rest.zIndex).toBeGreaterThan(20)
    expect(rest.layers).toHaveLength(4)
    for (const layer of rest.layers) {
      expect(layer.display).not.toBe('none')
      expect(layer.filter).toContain('blur(')
      expect(layer.mask).toContain('linear-gradient')
    }
    expect(rest.tint.display).not.toBe('none')
    expect(rest.tint.image).toContain('linear-gradient')
    expect(rest.fallback.display).toBe('none')

    await page.getByTestId('library.segment.finished').click()
    await expect(page.getByTestId('library.finished')).toBeVisible()
    await expect(page.getByTestId('library.yearTitle').first()).toHaveText(String(year))
    await untilStill(page)

    const toolbar = page.getByTestId('library.toolbar')
    const heading = page.locator('[data-testid="library.finished"] h2.year').first()
    const headingStyle = await styleOf(page, '[data-testid="library.finished"] h2.year')
    expect(headingStyle.position).toBe('sticky')
    const toolbarHeight = must(await toolbar.boundingBox()).height
    expect(Number.parseFloat(headingStyle.top)).toBeCloseTo(INSET + toolbarHeight, 1)

    // Scroll into the first year: its heading pins right beneath the sticky toolbar (no overlap), the toolbar at the inset,
    // and the veil ends exactly at the toolbar's top (no seam or gap).
    const firstSectionTop = await page
      .getByTestId('library.year')
      .first()
      .evaluate((el) => el.getBoundingClientRect().top + window.scrollY)
    await page.evaluate((y) => window.scrollTo(0, y), firstSectionTop + 140)
    await expect.poll(async () => Math.round(must(await heading.boundingBox()).y)).toBe(Math.round(INSET + toolbarHeight))
    const pinned = await page.evaluate(() => {
      const veilEl = document.querySelector('[data-testid="library.toolbarVeil"]') as HTMLElement
      const bar = document.querySelector('[data-testid="library.toolbar"]') as HTMLElement
      const h2 = document.querySelector('[data-testid="library.finished"] h2.year') as HTMLElement
      return {
        veilBottom: veilEl.getBoundingClientRect().bottom,
        toolbarTop: bar.getBoundingClientRect().top,
        toolbarBottom: bar.getBoundingClientRect().bottom,
        headingTop: h2.getBoundingClientRect().top,
        headingBackground: getComputedStyle(h2).backgroundColor,
      }
    })
    expect(pinned.toolbarTop).toBeCloseTo(INSET, 0)
    expect(Math.abs(pinned.veilBottom - pinned.toolbarTop)).toBeLessThanOrEqual(0.5)
    expect(Math.abs(pinned.toolbarBottom - pinned.headingTop)).toBeLessThanOrEqual(0.5)
    await expect(toolbar.getByTestId('library.view')).toBeVisible()

    // Light and dark: the veil's surface is the same surface as the pinned header it meets.
    for (const theme of ['dark', 'light'] as const) {
      await page.evaluate((t) => {
        document.documentElement.dataset.theme = t
      }, theme)
      const colors = await page.evaluate(() => {
        const root = getComputedStyle(document.documentElement)
        const h2 = document.querySelector('[data-testid="library.finished"] h2.year') as HTMLElement
        const fallback = document.querySelector('.toolbar-veil__fallback') as HTMLElement
        return {
          surface: root.getPropertyValue('--color-surface').trim(),
          heading: getComputedStyle(h2).backgroundColor,
          fallback: getComputedStyle(fallback).backgroundColor,
        }
      })
      expect(colors.fallback).toBe(colors.heading)
      expect(colors.surface).not.toBe('')
    }
    await page.evaluate(() => {
      delete document.documentElement.dataset.theme
    })

    // The next year pins too (it pushes the first heading off under the toolbar), and the veil stays above the inset.
    const secondHeading = page.locator('[data-testid="library.finished"] h2.year').nth(1)
    const secondSectionTop = await page
      .getByTestId('library.year')
      .nth(1)
      .evaluate((el) => el.getBoundingClientRect().top + window.scrollY)
    await page.evaluate((y) => window.scrollTo(0, y), secondSectionTop + 140)
    await expect.poll(async () => Math.round(must(await secondHeading.boundingBox()).y)).toBe(Math.round(INSET + toolbarHeight))
    await expect(veil).toBeVisible()

    // Another sort is one list without year headings: the veil stays for the sticky toolbar, the years go.
    await page.getByTestId('library.view').click()
    await expect(page.getByTestId('libraryFilter')).toBeVisible()
    await untilStill(page)
    await page.getByTestId('libraryFilter.sort.title').click()
    await page.getByTestId('libraryFilter.action').click()
    await expect(page.getByTestId('libraryFilter')).toBeHidden()
    await untilStill(page)
    await expect(page.locator('[data-testid="library.finished"] h2.year')).toHaveCount(0)
    await expect(veil).toBeVisible()
    await page.getByTestId('library.view').click()
    await expect(page.getByTestId('libraryFilter')).toBeVisible()
    await untilStill(page)
    await page.getByTestId('libraryFilter.sort.dateRead').click()
    await page.getByTestId('libraryFilter.action').click()
    await expect(page.getByTestId('libraryFilter')).toBeHidden()
    await untilStill(page)
    await expect(veil).toBeVisible()

    // Glass off: no backdrop filter, the opaque surface fallback fills the strip.
    await page.evaluate(() => {
      document.documentElement.dataset.glass = 'off'
    })
    const off = await page.evaluate(() => {
      const veilEl = document.querySelector('[data-testid="library.toolbarVeil"]') as HTMLElement
      const layers = [...veilEl.querySelectorAll<HTMLElement>('.toolbar-veil__layer')]
      const fallback = veilEl.querySelector('.toolbar-veil__fallback') as HTMLElement
      return {
        layers: layers.map((el) => ({
          display: getComputedStyle(el).display,
          filter: getComputedStyle(el).backdropFilter || getComputedStyle(el).webkitBackdropFilter,
        })),
        fallbackDisplay: getComputedStyle(fallback).display,
        fallbackBackground: getComputedStyle(fallback).backgroundColor,
        height: fallback.getBoundingClientRect().height,
      }
    })
    for (const layer of off.layers) {
      expect(layer.display).toBe('none')
      expect(layer.filter).toBe('none')
    }
    expect(off.fallbackDisplay).toBe('block')
    expect(off.fallbackBackground).not.toBe('rgba(0, 0, 0, 0)')
    expect(off.height).toBeCloseTo(INSET, 0)

    // Glass medium: blur radii halve and the tint leans further to solid; the layers are back.
    await page.evaluate(() => {
      document.documentElement.dataset.glass = 'medium'
    })
    const medium = await page.evaluate(() => {
      const layer = document.querySelector('.toolbar-veil__layer--4') as HTMLElement
      const fallback = document.querySelector('.toolbar-veil__fallback') as HTMLElement
      return {
        filter: getComputedStyle(layer).backdropFilter || getComputedStyle(layer).webkitBackdropFilter,
        display: getComputedStyle(layer).display,
        fallbackDisplay: getComputedStyle(fallback).display,
      }
    })
    expect(medium.display).not.toBe('none')
    expect(medium.filter).toContain('blur(')
    expect(medium.fallbackDisplay).toBe('none')
    const strongBlur = Number(must(rest.layers[3]?.filter.match(/blur\(([\d.]+)px\)/)?.[1]))
    const mediumBlur = Number(must(medium.filter.match(/blur\(([\d.]+)px\)/)?.[1]))
    expect(mediumBlur).toBeCloseTo(strongBlur / 2, 1)
  } finally {
    for (const id of ids) await library.removeFromLibrary(id)
  }
})

test('the tabs and view button stay sticky while every segment scrolls, scroll back and tab swipe keep working', async ({ page }) => {
  const member = await signedIn(page)
  const library = createLibrary(member.client)
  const today = isoDay()
  const year = Number(today.slice(0, 4))
  const ids: string[] = []
  try {
    for (let i = 0; i < 12; i++) {
      const added = await library.addToLibrary(catalogueEdition(`Sticky Want ${String(i).padStart(2, '0')}`), { status: 'want_to_read' })
      expect(added.error).toBeNull()
      ids.push(must(added.data).id)
    }
    for (let i = 0; i < 6; i++) {
      const added = await library.addToLibrary(catalogueEdition(`Sticky Reading ${i}`), { status: 'reading', startedOn: addDays(today, -1 - i) })
      expect(added.error).toBeNull()
      ids.push(must(added.data).id)
    }
    for (let i = 0; i < 8; i++) {
      const endedOn = i < 5 ? today : `${year - 1}-06-${String(10 + i).padStart(2, '0')}`
      const added = await library.addToLibrary(catalogueEdition(`Sticky Finished ${i}`), {
        status: 'finished',
        startedOn: addDays(endedOn, -9),
        endedOn,
      })
      expect(added.error).toBeNull()
      ids.push(must(added.data).id)
    }
    await goto(page, '/library')
    await untilStill(page)
    await page.addStyleTag({ content: `:root { --safe-area-top: ${INSET}px; }` })
    const toolbar = page.getByTestId('library.toolbar')

    for (const segment of ['want_to_read', 'reading', 'finished'] as const) {
      await page.getByTestId(`library.segment.${segment}`).click()
      await untilStill(page)
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.waitForTimeout(100)
      const initial = await toolbar.boundingBox()
      expect(must(initial).y, `${segment}: at rest the row sits in the page flow`).toBeGreaterThan(INSET)
      await page.evaluate(() => window.scrollTo(0, 300))
      await page.waitForTimeout(150)
      const pinned = await page.evaluate(() => {
        const bar = document.querySelector('[data-testid="library.toolbar"]') as HTMLElement
        const barRect = bar.getBoundingClientRect()
        const view = bar.querySelector('[data-testid="library.view"]') as HTMLElement
        const viewRect = view.getBoundingClientRect()
        const heading = document.querySelector('[data-testid="library.finished"] h2.year') as HTMLElement | null
        const veil = document.querySelector('[data-testid="library.toolbarVeil"]') as HTMLElement
        return {
          barTop: barRect.top,
          barBottom: barRect.bottom,
          viewTop: viewRect.top,
          viewBottom: viewRect.bottom,
          viewLeft: viewRect.left,
          viewRight: viewRect.right,
          viewport: window.innerWidth,
          headingTop: heading ? heading.getBoundingClientRect().top : null,
          veilBottom: veil.getBoundingClientRect().bottom,
          selected: document.querySelector('[role=tab][aria-selected=true]')?.getAttribute('data-testid'),
        }
      })
      expect(pinned.barTop).toBeCloseTo(INSET, 0)
      expect(pinned.viewTop).toBeGreaterThanOrEqual(INSET - 0.5)
      expect(pinned.viewBottom).toBeLessThanOrEqual(pinned.barBottom + 0.5)
      expect(pinned.viewLeft).toBeGreaterThanOrEqual(0)
      expect(pinned.viewRight).toBeLessThanOrEqual(pinned.viewport)
      expect(pinned.selected).toBe(`library.segment.${segment}`)
      expect(pinned.veilBottom).toBeCloseTo(INSET, 0)
      if (segment === 'finished') {
        expect(pinned.headingTop).not.toBeNull()
        expect(Math.abs(must(pinned.headingTop) - pinned.barBottom)).toBeLessThanOrEqual(0.5)
      } else {
        expect(pinned.headingTop).toBeNull()
      }
      // Scroll back: the row returns to its place in the flow.
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.waitForTimeout(100)
      const back = await toolbar.boundingBox()
      expect(must(back).y).toBeCloseTo(must(initial).y, 0)
    }

    // A tab swipe on the surface still works while the row is pinned, and the row stays pinned.
    await page.evaluate(() => window.scrollTo(0, 300))
    await page.waitForTimeout(100)
    const target = page.getByTestId('library.finished').locator('[data-entry]').first()
    const box = must(await target.boundingBox())
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    const TOUCH = { pointerType: 'touch', pointerId: 1, isPrimary: true, button: 0, bubbles: true, cancelable: true }
    await target.dispatchEvent('pointerdown', { ...TOUCH, clientX: x, clientY: y, buttons: 1 })
    for (const step of [0.2, 0.5, 0.8, 1]) await target.dispatchEvent('pointermove', { ...TOUCH, clientX: x + 90 * step, clientY: y, buttons: 1 })
    await target.dispatchEvent('pointerup', { ...TOUCH, clientX: x + 90, clientY: y, buttons: 0 })
    await expect(page.getByTestId('library.segment.reading')).toHaveAttribute('aria-selected', 'true')
    expect(must(await toolbar.boundingBox()).y).toBeCloseTo(INSET, 0)
  } finally {
    for (const id of ids) await library.removeFromLibrary(id)
  }
})
