import { createLibrary } from '../app/data/library'
import { addDays, isoDay } from '../app/utils/dates'
import { catalogueEdition } from '../tests/support/buddy'
import { expect, test } from './fixtures'
import { goto, signedIn, untilStill } from './support'

/**
 * The Library's Finished list pins each year's heading under the status bar
 * (pages/library.vue); this veil covers the status-bar strip above it. Glass
 * off falls back here; the reduced-transparency rule is held in
 * tests/library-year-veil.test.ts.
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

test('Finished pins each year below the status bar with a veiled strip above it, across years, sort and Glass states', async ({ page }) => {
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

    // Other tabs keep the shell's no-veil edge-to-edge behavior.
    await expect(page.getByTestId('library.yearVeil')).toHaveCount(0)

    await page.getByTestId('library.segment.finished').click()
    await expect(page.getByTestId('library.finished')).toBeVisible()
    await expect(page.getByTestId('library.yearTitle').first()).toHaveText(String(year))
    const veil = page.getByTestId('library.yearVeil')
    await expect(veil).toBeVisible()
    await expect(veil).toHaveAttribute('aria-hidden', 'true')

    const heading = page.locator('[data-testid="library.finished"] h2.year').first()
    const headingStyle = await styleOf(page, '[data-testid="library.finished"] h2.year')
    expect(headingStyle.position).toBe('sticky')
    expect(headingStyle.top).toBe(`${INSET}px`)

    // At rest the veil is the strip 0..inset, fixed above the list (z-20 over the sticky z-10), painting nothing the
    // member can hit.
    const rest = await page.evaluate(() => {
      const veilEl = document.querySelector('[data-testid="library.yearVeil"]') as HTMLElement
      const box = veilEl.getBoundingClientRect()
      const s = getComputedStyle(veilEl)
      const layers = [...veilEl.querySelectorAll<HTMLElement>('.year-veil__layer')]
      const tint = veilEl.querySelector('.year-veil__tint') as HTMLElement
      const fallback = veilEl.querySelector('.year-veil__fallback') as HTMLElement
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
    expect(rest.zIndex).toBeGreaterThan(10)
    expect(rest.layers).toHaveLength(4)
    for (const layer of rest.layers) {
      expect(layer.display).not.toBe('none')
      expect(layer.filter).toContain('blur(')
      expect(layer.mask).toContain('linear-gradient')
    }
    expect(rest.tint.display).not.toBe('none')
    expect(rest.tint.image).toContain('linear-gradient')
    expect(rest.fallback.display).toBe('none')

    // Scroll into the first year: its heading pins exactly at the inset, the veil ends at the heading's top (no seam or
    // gap) and the row text under the strip is behind the blur, not raw.
    const firstSectionTop = await page
      .getByTestId('library.year')
      .first()
      .evaluate((el) => el.getBoundingClientRect().top + window.scrollY)
    await page.evaluate((y) => window.scrollTo(0, y), firstSectionTop + 140)
    await expect.poll(async () => Math.round(must(await heading.boundingBox()).y)).toBe(INSET)
    const pinned = await page.evaluate(() => {
      const veilEl = document.querySelector('[data-testid="library.yearVeil"]') as HTMLElement
      const h2 = document.querySelector('[data-testid="library.finished"] h2.year') as HTMLElement
      return {
        veilBottom: veilEl.getBoundingClientRect().bottom,
        headingTop: h2.getBoundingClientRect().top,
        headingBackground: getComputedStyle(h2).backgroundColor,
      }
    })
    expect(Math.abs(pinned.veilBottom - pinned.headingTop)).toBeLessThanOrEqual(0.5)

    // Light and dark: the veil's surface is the same surface as the pinned header it meets.
    for (const theme of ['dark', 'light'] as const) {
      await page.evaluate((t) => {
        document.documentElement.dataset.theme = t
      }, theme)
      const colors = await page.evaluate(() => {
        const root = getComputedStyle(document.documentElement)
        const h2 = document.querySelector('[data-testid="library.finished"] h2.year') as HTMLElement
        const fallback = document.querySelector('.year-veil__fallback') as HTMLElement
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

    // The next year pins too (it pushes the first heading off under the veiled strip), and the veil stays over the inset.
    const secondHeading = page.locator('[data-testid="library.finished"] h2.year').nth(1)
    const secondSectionTop = await page
      .getByTestId('library.year')
      .nth(1)
      .evaluate((el) => el.getBoundingClientRect().top + window.scrollY)
    await page.evaluate((y) => window.scrollTo(0, y), secondSectionTop + 140)
    await expect.poll(async () => Math.round(must(await secondHeading.boundingBox()).y)).toBe(INSET)
    await expect(veil).toBeVisible()

    // Another sort is one list without year headings: no pinned years, so no veil.
    await page.getByTestId('library.view.sort').click()
    await expect(page.getByTestId('librarySort')).toBeVisible()
    await untilStill(page)
    await page.getByTestId('librarySort.title').click()
    await expect(page.getByTestId('librarySort')).toBeHidden()
    await untilStill(page)
    await expect(page.locator('[data-testid="library.finished"] h2.year')).toHaveCount(0)
    await expect(veil).toHaveCount(0)
    await page.getByTestId('library.view.sort').click()
    await expect(page.getByTestId('librarySort')).toBeVisible()
    await untilStill(page)
    await page.getByTestId('librarySort.dateRead').click()
    await expect(page.getByTestId('librarySort')).toBeHidden()
    await untilStill(page)
    await expect(veil).toBeVisible()

    // Glass off: no backdrop filter, the opaque surface fallback fills the strip.
    await page.evaluate(() => {
      document.documentElement.dataset.glass = 'off'
    })
    const off = await page.evaluate(() => {
      const veilEl = document.querySelector('[data-testid="library.yearVeil"]') as HTMLElement
      const layers = [...veilEl.querySelectorAll<HTMLElement>('.year-veil__layer')]
      const fallback = veilEl.querySelector('.year-veil__fallback') as HTMLElement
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
      const layer = document.querySelector('.year-veil__layer--4') as HTMLElement
      const fallback = document.querySelector('.year-veil__fallback') as HTMLElement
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
