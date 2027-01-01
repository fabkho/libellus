import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { expect, type Page } from '@playwright/test'
import { createLibrary } from '../app/data/library'
import { TAB_BAR_MINIMIZED_SCALE } from '../app/utils/tabBar'
import { catalogueEdition } from '../tests/support/buddy'
import { test } from './fixtures'
import { recordedShelf, SHELF_OWNER_ID } from './shelfOwner'
import { atLayer, recordedApple, signedIn, untilStill } from './support'

/**
 * Chromium check of the minimized tab bar over the Book sheet: the composited
 * scale interpolates and the layout box stays fixed (docs/MOTION.md, "Tab bar
 * over a Book sheet").
 */

test.use({ browserName: 'chromium', viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference' })

type BarFrame = { scale: number; width: number; parent: 'book' | 'body'; minimized: boolean }
type ProbeWindow = Window & {
  __barFrames?: BarFrame[]
  __stopBarFrames?: () => void
}

const SHOT_DIR = fileURLToPath(new URL('../test-results/tabbar-minimized/', import.meta.url))

async function barInfo(page: Page) {
  return page.evaluate(() => {
    const bar = document.querySelector<HTMLElement>('[data-testid="shell.tabs"]')
    if (!bar) throw new Error('missing shell.tabs')
    const box = (element: Element | null) => {
      if (!element) throw new Error('missing measured element')
      const rect = element.getBoundingClientRect()
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, bottom: rect.bottom }
    }
    const style = getComputedStyle(bar)
    const rect = box(bar)
    const homeTab = bar.querySelector<HTMLElement>('[data-tab="home"]')
    return {
      box: rect,
      capsule: box(bar.querySelector('[data-morph="capsule"]')),
      icon: box(bar.querySelector('[data-tab="home"] svg')),
      tab: box(bar.querySelector('[data-tab="home"]')),
      offsetWidth: bar.offsetWidth,
      offsetHeight: bar.offsetHeight,
      centerX: rect.x + rect.width / 2,
      bottomGap: window.innerHeight - rect.bottom,
      scale: Number.parseFloat(style.scale === 'none' ? '1' : style.scale),
      scaleRaw: style.scale,
      transitionProperty: style.transitionProperty,
      transitionDuration: style.transitionDuration,
      transitionTimingFunction: style.transitionTimingFunction,
      opacity: style.opacity,
      inBookSheet: Boolean(bar.closest('[data-testid="book.sheet"]')),
      popover: bar.matches(':popover-open'),
      minimized: bar.getAttribute('data-minimized') === 'true',
      pointerEvents: homeTab ? getComputedStyle(homeTab).pointerEvents : '',
    }
  })
}

async function startFrames(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as ProbeWindow
    w.__barFrames = []
    let raf = 0
    const sample = () => {
      const bar = document.querySelector<HTMLElement>('[data-testid="shell.tabs"]')
      if (bar) {
        const rect = bar.getBoundingClientRect()
        w.__barFrames?.push({
          scale: Number.parseFloat(getComputedStyle(bar).scale === 'none' ? '1' : getComputedStyle(bar).scale),
          width: Number(rect.width.toFixed(2)),
          parent: bar.closest('[data-testid="book.sheet"]') ? 'book' : 'body',
          minimized: bar.getAttribute('data-minimized') === 'true',
        })
      }
      raf = requestAnimationFrame(sample)
    }
    sample()
    w.__stopBarFrames = () => cancelAnimationFrame(raf)
  })
}

async function stopFrames(page: Page) {
  return page.evaluate(() => {
    const w = window as unknown as ProbeWindow
    w.__stopBarFrames?.()
    return w.__barFrames ?? []
  })
}

test('the minimized bar scales uniformly in Chromium, interpolates frames and restores full size', async ({ page }) => {
  test.setTimeout(90_000)
  await recordedShelf(page)
  await recordedApple(page)
  const member = await signedIn(page)
  expect(await page.evaluate(([oldId, newId]) => {
    const global = window as unknown as { __NUXT__?: { config?: { public?: Record<string, unknown> } } }
    const pub = global.__NUXT__?.config?.public
    if (!pub || pub.shelfOwnerId !== oldId) return false
    pub.shelfOwnerId = newId
    return true
  }, [SHELF_OWNER_ID, member.id])).toBe(true)
  const library = createLibrary(member.client)
  const added = await library.addToLibrary(catalogueEdition('Tab Bar Chromium'))
  if (added.error || !added.data) throw new Error(String(added.error))
  const key = added.data.book.id

  await page.getByTestId('shell.tab.library').click()
  await expect(page).toHaveURL(/\/library\/?$/)
  await untilStill(page)
  const rest = await barInfo(page)
  expect(rest.box.width).toBeCloseTo(296, 1)
  expect(rest.box.height).toBeCloseTo(62, 1)
  expect(rest.offsetWidth).toBe(296)
  expect(rest.scale).toBe(1)
  expect(rest.transitionProperty).toContain('scale')

  const dir = join(SHOT_DIR, 'chromium')
  mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: join(dir, 'rest.png') })

  await startFrames(page)
  await page.locator(`[data-testid="library.entry"][href="/book/${key}"]`).click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await expect(page.getByTestId('shell.tabs')).toHaveAttribute('data-minimized', 'true')
  await expect.poll(async () => (await barInfo(page)).scale).toBeCloseTo(TAB_BAR_MINIMIZED_SCALE, 3)
  await untilStill(page)
  const openFrames = await stopFrames(page)
  const open = await barInfo(page)
  expect(open.inBookSheet).toBe(true)
  expect(open.popover).toBe(true)
  expect(open.minimized).toBe(true)
  expect(open.pointerEvents).toBe('auto')
  expect(open.opacity).toBe('1')
  expect(open.scale).toBeCloseTo(TAB_BAR_MINIMIZED_SCALE, 3)
  expect(open.scaleRaw).toBe(String(TAB_BAR_MINIMIZED_SCALE))
  expect(open.offsetWidth).toBe(rest.offsetWidth)
  expect(open.offsetHeight).toBe(rest.offsetHeight)
  expect(open.box.width).toBeCloseTo(rest.box.width * TAB_BAR_MINIMIZED_SCALE, 1)
  expect(open.box.height).toBeCloseTo(rest.box.height * TAB_BAR_MINIMIZED_SCALE, 1)
  expect(open.centerX).toBeCloseTo(rest.centerX, 0.5)
  expect(open.bottomGap).toBeCloseTo(rest.bottomGap, 0.5)
  expect(open.capsule.width).toBeCloseTo(open.box.width, 1)
  expect(open.icon.width).toBeCloseTo(rest.icon.width * TAB_BAR_MINIMIZED_SCALE, 1)
  expect(open.tab.width).toBeCloseTo(rest.tab.width * TAB_BAR_MINIMIZED_SCALE, 1)
  expect(open.tab.height).toBeCloseTo(rest.tab.height * TAB_BAR_MINIMIZED_SCALE, 1)
  expect(open.tab.width).toBeGreaterThanOrEqual(44)
  expect(open.tab.height).toBeGreaterThanOrEqual(44)
  expect(open.transitionProperty.split(',').map((part) => part.trim())).toContain('scale')
  expect(open.transitionDuration).toContain('0.25s')
  expect(open.transitionTimingFunction).toContain('cubic-bezier(0.2, 0, 0, 1)')
  expect(openFrames.some((frame) => frame.parent === 'book' && !frame.minimized && frame.scale === 1)).toBe(true)
  expect(openFrames.some((frame) => frame.scale > TAB_BAR_MINIMIZED_SCALE + 0.01 && frame.scale < 0.999)).toBe(true)
  expect(openFrames.every((frame) => frame.parent === 'book' || frame.scale === 1)).toBe(true)
  await page.screenshot({ path: join(dir, 'open-minimized.png') })

  await startFrames(page)
  await page.getByTestId('book.sheet.close').click()
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await atLayer(page, 0)
  await expect.poll(async () => {
    const now = await barInfo(page)
    return Math.abs(now.scale - 1) + Math.abs(now.box.width - rest.box.width) + Math.abs(now.box.y - rest.box.y)
  }).toBeLessThan(0.05)
  const closeFrames = await stopFrames(page)
  const closed = await barInfo(page)
  expect(closed.inBookSheet).toBe(false)
  expect(closed.popover).toBe(false)
  expect(closed.minimized).toBe(false)
  expect(closed.scale).toBe(1)
  expect(closed.box.width).toBeCloseTo(rest.box.width, 1)
  expect(closed.box.height).toBeCloseTo(rest.box.height, 1)
  expect(closed.centerX).toBeCloseTo(rest.centerX, 1)
  expect(closed.bottomGap).toBeCloseTo(rest.bottomGap, 1)
  expect(closeFrames.some((frame) => frame.parent === 'book' && frame.scale > TAB_BAR_MINIMIZED_SCALE + 0.01 && frame.scale < 0.999)).toBe(true)
  const bodyFrames = closeFrames.filter((frame) => frame.parent === 'body')
  expect(bodyFrames.length).toBeGreaterThan(0)
  expect(bodyFrames.every((frame) => frame.scale >= 0.999)).toBe(true)
  await page.screenshot({ path: join(dir, 'closed.png') })
})
