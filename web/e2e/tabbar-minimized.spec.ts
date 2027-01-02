import { mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { expect, type Page } from '@playwright/test'
import { createLibrary } from '../app/data/library'
import { TAB_BAR_MINIMIZED_SCALE } from '../app/utils/tabBar'
import { catalogueEdition } from '../tests/support/buddy'
import { test } from './fixtures'
import { recordedShelf, SHELF_OWNER_ID } from './shelfOwner'
import { atLayer, expectAccessible, recordedApple, signedIn, untilStill } from './support'

/**
 * The floating tab bar over the open Book sheet (docs/MOTION.md, "Tab bar over
 * a Book sheet"): it stays visible and usable, scales uniformly about its
 * bottom centre while the Book is open, and grows back on every close path.
 */

test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference' })

const SHOT_DIR = fileURLToPath(new URL('../test-results/tabbar-minimized/', import.meta.url))

const need = <T>(value: T | null | undefined): T => {
  if (value == null) throw new Error('expected a value')
  return value
}

type Box = { x: number; y: number; width: number; height: number; right: number; bottom: number }

type BarGeometry = {
  box: Box
  capsule: Box
  tab: Box
  icon: Box
  offsetWidth: number
  offsetHeight: number
  centerX: number
  bottomGap: number
  scale: number
  scaleRaw: string
  origin: string
  transitionProperty: string
  transitionDuration: string
  transitionTimingFunction: string
  opacity: string
  visibility: string
  display: string
  tabPointerEvents: string
  inBookSheet: boolean
  popover: boolean
  minimized: boolean
  away: boolean
  surfaceWidth: number
}

type TransitionEventRecord = { type: string; t: number; inBook: boolean; elapsed: number }

type ProbeWindow = Window & {
  __scaleEvents?: TransitionEventRecord[]
}

async function isolatedOwner(page: Page) {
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
  return member
}

async function seedBook(page: Page, title = 'Tab Bar Minimized') {
  const owner = await isolatedOwner(page)
  const library = createLibrary(owner.client)
  const added = await library.addToLibrary(catalogueEdition(title))
  if (added.error || !added.data) throw new Error(`Fixture failed: ${String(added.error)}`)
  return { owner, library, entry: added.data, key: added.data.book.id }
}

async function seedManyBooks(page: Page, count: number, prefix = 'Tab Bar Scroll') {
  const owner = await isolatedOwner(page)
  const library = createLibrary(owner.client)
  const entries = []
  for (let i = 0; i < count; i++) {
    const added = await library.addToLibrary(catalogueEdition(`${prefix} ${i + 1}`), { status: 'want_to_read' })
    if (added.error || !added.data) throw new Error(`Fixture failed: ${String(added.error)}`)
    entries.push(added.data)
  }
  return { owner, library, entries }
}

async function toLibrary(page: Page) {
  await page.getByTestId('shell.tab.library').click()
  await expect(page).toHaveURL(/\/library\/?$/)
  await untilStill(page)
}

function rowFor(page: Page, key: string) {
  return page.locator(`[data-testid="library.entry"][href="/book/${key}"]`)
}

async function barGeometry(page: Page): Promise<BarGeometry> {
  return page.evaluate(() => {
    const bar = document.querySelector<HTMLElement>('[data-testid="shell.tabs"]')
    if (!bar) throw new Error('missing shell.tabs')
    const box = (element: Element | null) => {
      if (!element) throw new Error('missing measured element')
      const rect = element.getBoundingClientRect()
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom }
    }
    const style = getComputedStyle(bar)
    const tab = bar.querySelector<HTMLElement>('[data-tab="home"]')
    const surface = bar.querySelector<HTMLElement>('[data-morph="capsule"]')
    const rect = box(bar)
    return {
      box: rect,
      capsule: box(surface),
      tab: box(tab),
      icon: box(bar.querySelector('[data-tab="home"] svg')),
      offsetWidth: bar.offsetWidth,
      offsetHeight: bar.offsetHeight,
      centerX: rect.x + rect.width / 2,
      bottomGap: window.innerHeight - rect.bottom,
      scale: Number.parseFloat(style.scale === 'none' ? '1' : style.scale),
      scaleRaw: style.scale,
      origin: style.transformOrigin,
      transitionProperty: style.transitionProperty,
      transitionDuration: style.transitionDuration,
      transitionTimingFunction: style.transitionTimingFunction,
      opacity: style.opacity,
      visibility: style.visibility,
      display: style.display,
      tabPointerEvents: tab ? getComputedStyle(tab).pointerEvents : '',
      inBookSheet: Boolean(bar.closest('[data-testid="book.sheet"]')),
      popover: bar.matches(':popover-open'),
      minimized: bar.getAttribute('data-minimized') === 'true',
      away: bar.hasAttribute('data-away'),
      surfaceWidth: surface?.offsetWidth ?? 0,
    }
  })
}

function seconds(value: string): number[] {
  return value.split(',').map((part) => {
    const trimmed = part.trim()
    if (trimmed.endsWith('ms')) return Number.parseFloat(trimmed) / 1000
    if (trimmed.endsWith('s')) return Number.parseFloat(trimmed)
    return Number.NaN
  })
}

async function expectMinimized(page: Page) {
  const bar = page.getByTestId('shell.tabs')
  await expect(bar).toHaveAttribute('data-minimized', 'true')
  await expect(bar).toHaveClass(/minimized/)
  await expect.poll(async () => (await barGeometry(page)).scale).toBeCloseTo(TAB_BAR_MINIMIZED_SCALE, 3)
  await expect.poll(async () => (await barGeometry(page)).inBookSheet).toBe(true)
}

async function expectRest(page: Page, rest: BarGeometry) {
  await expect(page.getByTestId('shell.tabs')).not.toHaveAttribute('data-minimized', 'true')
  await expect.poll(async () => {
    const now = await barGeometry(page)
    return Math.max(
      Math.abs(now.scale - 1),
      Math.abs(now.box.x - rest.box.x),
      Math.abs(now.box.y - rest.box.y),
      Math.abs(now.box.width - rest.box.width),
      Math.abs(now.box.height - rest.box.height),
      Math.abs(now.icon.width - rest.icon.width),
    )
  }).toBeLessThan(0.05)
  const now = await barGeometry(page)
  expect(now.inBookSheet).toBe(false)
  expect(now.popover).toBe(false)
  expect(now.minimized).toBe(false)
  expect(now.away).toBe(false)
  expect(now.box.width).toBeCloseTo(rest.box.width, 1)
  expect(now.box.height).toBeCloseTo(rest.box.height, 1)
  expect(now.box.x).toBeCloseTo(rest.box.x, 1)
  expect(now.box.y).toBeCloseTo(rest.box.y, 1)
  expect(now.centerX).toBeCloseTo(rest.centerX, 1)
  expect(now.bottomGap).toBeCloseTo(rest.bottomGap, 1)
  expect(now.offsetWidth).toBe(rest.offsetWidth)
  expect(now.icon.width).toBeCloseTo(rest.icon.width, 1)
}

async function assertMinimizedGeometry(page: Page, rest: BarGeometry, options: { friends?: boolean; reduced?: boolean } = {}) {
  const open = await barGeometry(page)
  const friends = options.friends ?? true
  const reduced = options.reduced ?? false
  expect(open.inBookSheet).toBe(true)
  expect(open.popover).toBe(true)
  expect(open.minimized).toBe(true)
  expect(open.away).toBe(false)
  expect(open.visibility).toBe('visible')
  expect(open.display).not.toBe('none')
  expect(open.opacity).toBe('1')
  expect(open.tabPointerEvents).toBe('auto')
  expect(open.scale).toBeCloseTo(TAB_BAR_MINIMIZED_SCALE, 3)
  expect(open.scaleRaw).toBe(String(TAB_BAR_MINIMIZED_SCALE))
  expect(open.offsetWidth).toBe(rest.offsetWidth)
  expect(open.offsetHeight).toBe(rest.offsetHeight)
  expect(open.box.width).toBeCloseTo(rest.box.width * TAB_BAR_MINIMIZED_SCALE, 1)
  expect(open.box.height).toBeCloseTo(rest.box.height * TAB_BAR_MINIMIZED_SCALE, 1)
  expect(open.centerX).toBeCloseTo(rest.centerX, 0.5)
  expect(open.bottomGap).toBeCloseTo(rest.bottomGap, 0.5)
  expect(open.box.bottom).toBeCloseTo(rest.box.bottom, 0.5)
  expect(open.box.y).toBeGreaterThan(rest.box.y)
  expect(open.capsule.width).toBeCloseTo(rest.capsule.width * TAB_BAR_MINIMIZED_SCALE, 1)
  expect(open.capsule.height).toBeCloseTo(rest.capsule.height * TAB_BAR_MINIMIZED_SCALE, 1)
  expect(open.capsule.x + open.capsule.width / 2).toBeCloseTo(open.centerX, 0.5)
  expect(open.icon.width).toBeCloseTo(rest.icon.width * TAB_BAR_MINIMIZED_SCALE, 1)
  expect(open.icon.height).toBeCloseTo(rest.icon.height * TAB_BAR_MINIMIZED_SCALE, 1)
  expect(open.tab.width).toBeCloseTo(rest.tab.width * TAB_BAR_MINIMIZED_SCALE, 1)
  expect(open.tab.height).toBeCloseTo(rest.tab.height * TAB_BAR_MINIMIZED_SCALE, 1)
  expect(open.tab.width).toBeGreaterThanOrEqual(44)
  expect(open.tab.height).toBeGreaterThanOrEqual(44)
  expect(open.surfaceWidth).toBeCloseTo(friends ? 296 : 224, 1)
  expect(open.transitionProperty.split(',').map((part) => part.trim())).toContain('scale')
  if (reduced) {
    expect(seconds(open.transitionDuration).every((duration) => duration <= 0.002)).toBe(true)
  } else {
    expect(seconds(open.transitionDuration).every((duration) => Math.abs(duration - 0.25) < 0.001)).toBe(true)
    expect(open.transitionTimingFunction).toContain('cubic-bezier(0.2, 0, 0, 1)')
  }
  return open
}


async function watchScaleEvents(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as ProbeWindow
    w.__scaleEvents = []
    const bar = document.querySelector<HTMLElement>('[data-testid="shell.tabs"]')
    if (!bar) throw new Error('missing shell.tabs')
    const record = (event: Event) => {
      if (!(event instanceof TransitionEvent) || event.propertyName !== 'scale') return
      w.__scaleEvents?.push({
        type: event.type,
        t: performance.now(),
        inBook: Boolean(bar.closest('[data-testid="book.sheet"]')),
        elapsed: event.elapsedTime,
      })
    }
    for (const type of ['transitionrun', 'transitionstart', 'transitionend', 'transitioncancel']) bar.addEventListener(type, record)
  })
}

async function scaleEvents(page: Page): Promise<TransitionEventRecord[]> {
  return page.evaluate(() => (window as unknown as ProbeWindow).__scaleEvents ?? [])
}


async function openBook(page: Page, key: string) {
  await expect(rowFor(page, key)).toBeVisible()
  await rowFor(page, key).click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/book/${key}$`))
  await untilStill(page)
  await expectMinimized(page)
}

async function closeAndAssertRest(page: Page, rest: BarGeometry, layer = 0) {
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await atLayer(page, layer)
  await expectRest(page, rest)
}


test('minimizes over the open Book sheet, stays usable, restores with a real transition, and is accessible', async ({ page, browserName }) => {
  test.setTimeout(120_000)
  await useCoreLifecycle(page, browserName)
  // The Book sheet's scroll-driven expand animation never finishes at scroll 0; scan with Reduce
  // Motion, which removes it so the axe wait settles (the minimized geometry stays).
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expectAccessible(page, 'the Book sheet with the minimized tab bar')
})

async function useCoreLifecycle(page: Page, browserName: string) {
  const { key } = await seedBook(page)
  await toLibrary(page)
  const rest = await barGeometry(page)
  expect(rest.inBookSheet).toBe(false)
  expect(rest.minimized).toBe(false)
  expect(rest.scale).toBe(1)
  expect(rest.icon.width).toBeCloseTo(26, 1)
  expect(rest.tab.width).toBeCloseTo(72, 1)
  expect(rest.tab.height).toBeCloseTo(62, 1)
  expect(rest.offsetWidth).toBe(296)
  expect(rest.centerX).toBeCloseTo(390 / 2, 0.5)
  expect(rest.bottomGap).toBeCloseTo(16, 1)
  expect(rest.transitionProperty).toContain('scale')
  expect(seconds(rest.transitionDuration).every((duration) => Math.abs(duration - 0.25) < 0.001)).toBe(true)

  await watchScaleEvents(page)
  await rowFor(page, key).click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await expectMinimized(page)
  await untilStill(page)
  await assertMinimizedGeometry(page, rest)

  // The transition runs in the Book panel after the Teleport, not in the page body.
  const openEvents = await scaleEvents(page)
  expect(openEvents.some((event) => event.type === 'transitionrun' && event.inBook)).toBe(true)
  expect(openEvents.some((event) => event.type === 'transitionstart' && event.inBook)).toBe(true)
  expect(openEvents.some((event) => event.type === 'transitionend' && event.inBook && event.elapsed >= 0.15 && event.elapsed <= 0.6)).toBe(true)

  // Close in real time and observe the grow-back frames and events.
  await watchScaleEvents(page)
  await mkdirSync(join(SHOT_DIR, browserName), { recursive: true })
  await page.screenshot({ path: join(SHOT_DIR, browserName, 'open-minimized.png') })
  await page.getByTestId('book.sheet.close').click()
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await atLayer(page, 0)
  await expectRest(page, rest)
  const closeEvents = await scaleEvents(page)
  expect(closeEvents.some((event) => event.type === 'transitionrun' && event.inBook)).toBe(true)
  expect(closeEvents.some((event) => event.type === 'transitionstart' && event.inBook)).toBe(true)
  expect(closeEvents.some((event) => event.type === 'transitionend' && event.elapsed >= 0.15 && event.elapsed <= 0.6)).toBe(true)
  await page.screenshot({ path: join(SHOT_DIR, browserName, 'closed.png') })


  // Leave a fresh sheet open for the accessibility scan in the caller.
  await openBook(page, key)
}

test('captures rest, minimized and closed tab bar frames', async ({ page, browserName }) => {
  test.setTimeout(60_000)
  const { key } = await seedBook(page, 'Tab Bar Evidence')
  await toLibrary(page)
  const rest = await barGeometry(page)
  await mkdirSync(join(SHOT_DIR, browserName), { recursive: true })
  await page.screenshot({ path: join(SHOT_DIR, browserName, 'rest.png') })
  await openBook(page, key)
  await assertMinimizedGeometry(page, rest)
  await page.screenshot({ path: join(SHOT_DIR, browserName, 'open-minimized.png') })
  await page.getByTestId('book.sheet.close').click()
  await closeAndAssertRest(page, rest)
  await page.screenshot({ path: join(SHOT_DIR, browserName, 'closed.png') })
})

test('all close paths scale the bar back to full size in the page', async ({ page }) => {
  test.setTimeout(150_000)
  const { key } = await seedBook(page, 'Tab Bar Close Paths')
  await toLibrary(page)
  const rest = await barGeometry(page)
  const reopen = async () => {
    if (!/\/library\/?$/.test(new URL(page.url()).pathname)) await toLibrary(page)
    await openBook(page, key)
  }

  await reopen()
  await page.keyboard.press('Escape')
  await closeAndAssertRest(page, rest)

  await reopen()
  await page.getByTestId('book.sheet.scrim').click({ position: { x: 8, y: 8 } })
  await closeAndAssertRest(page, rest)

  await reopen()
  await page.mouse.move(30, 420)
  await page.mouse.down()
  await page.mouse.move(30, 650, { steps: 6 })
  await page.mouse.up()
  await closeAndAssertRest(page, rest)

  await reopen()
  await page.goBack()
  await closeAndAssertRest(page, rest)

  await reopen()
  await page.getByTestId('book.sheet').getByTestId('shell.tab.search').click()
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await expect(page.getByTestId('search.query')).toBeVisible()
  await expect(page.getByTestId('search.query')).toBeFocused()
  await untilStill(page)
  await expectRest(page, rest)
  expect(new URL(page.url()).pathname).toMatch(/\/library\/?$/)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('search.overlay')).toBeHidden()
  await atLayer(page, 0)
  await expectRest(page, rest)

  await toLibrary(page)
  await openBook(page, key)
  await page.getByTestId('book.sheet').getByTestId('shell.tab.home').click()
  await expect(page).toHaveURL(/\/$/)
  await closeAndAssertRest(page, rest)
})

test('nested sheets, Search from Book and the Search morph keep sane bar states', async ({ page }) => {
  test.setTimeout(120_000)
  const { key } = await seedBook(page, 'Tab Bar Nested')
  await toLibrary(page)
  const rest = await barGeometry(page)

  await openBook(page, key)
  await page.getByTestId('book.options').click()
  await expect(page.getByTestId('bookOptions')).toBeVisible()
  await atLayer(page, 2)
  await expect(page.getByTestId('book.sheet').getByTestId('shell.tabs')).toHaveCount(0)
  const covered = await barGeometry(page)
  expect(covered.inBookSheet).toBe(false)
  expect(covered.minimized).toBe(true)
  expect(covered.scale).toBeCloseTo(TAB_BAR_MINIMIZED_SCALE, 3)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('bookOptions')).toBeHidden()
  await atLayer(page, 1)
  await expectMinimized(page)
  await assertMinimizedGeometry(page, rest)
  await page.getByTestId('book.sheet.close').click()
  await closeAndAssertRest(page, rest)

  // Search morph from a normal page still grows from the capsule.
  await page.getByTestId('shell.tab.search').click()
  await expect(page.getByTestId('search.overlay')).toBeVisible()
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="search.overlay"] .body') ?? document.body).clipPath)).toMatch(/^inset\(/)
  await expect(page.getByTestId('search.query')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('search.overlay')).toBeHidden()
  await atLayer(page, 0)
  await expectRest(page, rest)
})

test('fits 320 and 390 px and follows the Friends tab off and on', async ({ page }) => {
  test.setTimeout(120_000)
  const { key } = await seedBook(page, 'Tab Bar Widths')
  await toLibrary(page)
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await untilStill(page)
    const rest = await barGeometry(page)
    await openBook(page, key)
    const open = await assertMinimizedGeometry(page, rest)
    expect(open.box.x).toBeGreaterThanOrEqual(0)
    expect(open.box.right).toBeLessThanOrEqual(width)
    expect(open.centerX).toBeCloseTo(width / 2, 1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
    await page.getByTestId('book.sheet.close').click()
    await closeAndAssertRest(page, rest)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await untilStill(page)

  // Friends off: three tabs wide surface, still scaled about bottom centre.
  await page.getByTestId('shell.avatar').click()
  await expect(page).toHaveURL(/\/profile\/?$/)
  await untilStill(page)
  await page.getByTestId('profile.settings').click()
  await expect(page).toHaveURL(/\/profile\/settings\/?$/)
  await untilStill(page)
  const row = page.getByTestId('profile.friendsTab')
  await row.scrollIntoViewIfNeeded()
  await row.click()
  await expect(row).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByTestId('shell.tab.friends')).toHaveCount(0)
  await toLibrary(page)
  const restOff = await barGeometry(page)
  await openBook(page, key)
  await assertMinimizedGeometry(page, restOff, { friends: false })
  await page.getByTestId('book.sheet.close').click()
  await closeAndAssertRest(page, restOff)

  // Friends on again.
  await page.getByTestId('shell.avatar').click()
  await untilStill(page)
  await page.getByTestId('profile.settings').click()
  await untilStill(page)
  await row.scrollIntoViewIfNeeded()
  await row.click()
  await expect(row).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByTestId('shell.tab.friends')).toBeVisible()
  await toLibrary(page)
  const restOn = await barGeometry(page)
  await openBook(page, key)
  await assertMinimizedGeometry(page, restOn)
  await page.getByTestId('book.sheet.close').click()
  await closeAndAssertRest(page, restOn)
})

test('scroll-away still works and a Book opened while the bar is away restores it minimized', async ({ page }) => {
  test.setTimeout(150_000)
  const { entries } = await seedManyBooks(page, 20)
  const key = need(entries[0]).book.id
  await toLibrary(page)
  await expect(page.getByTestId('library.entry')).toHaveCount(20)
  const rest = await barGeometry(page)
  await page.evaluate(() => window.scrollTo({ top: 400, behavior: 'instant' }))
  await untilStill(page)
  await expect(page.getByTestId('shell.tabs')).toHaveAttribute('data-away', /.*/)
  const away = await barGeometry(page)
  expect(away.away).toBe(true)
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  await untilStill(page)
  await expect(page.getByTestId('shell.tabs')).not.toHaveAttribute('data-away', /.*/)
  await expectRest(page, rest)

  // Scroll down again so the bar is away, then open the last visible row.
  await page.evaluate(() => window.scrollTo({ top: 400, behavior: 'instant' }))
  await untilStill(page)
  await expect(page.getByTestId('shell.tabs')).toHaveAttribute('data-away', /.*/)
  const row = page.locator(`[data-testid="library.entry"][href="/book/${key}"]`)
  await row.scrollIntoViewIfNeeded()
  await expect(page.getByTestId('shell.tabs')).toHaveAttribute('data-away', /.*/)
  await row.click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await untilStill(page)
  await expectMinimized(page)
  const open = await assertMinimizedGeometry(page, rest)
  expect(open.away).toBe(false)
  await page.getByTestId('book.sheet.close').click()
  await closeAndAssertRest(page, rest)
  await expect(page.getByTestId('shell.tabs')).not.toHaveAttribute('data-away', /.*/)
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  await untilStill(page)
})

test.describe('Reduce Motion', () => {
  test.use({ reducedMotion: 'reduce' })

  test('the bar flips between full and minimized geometry without travel', async ({ page }) => {
    const { key } = await seedBook(page, 'Tab Bar Reduce Motion')
    await toLibrary(page)
    const rest = await barGeometry(page)
    await rowFor(page, key).click()
    await expect(page.getByTestId('book.sheet')).toBeVisible()
    await untilStill(page)
    await expectMinimized(page)
    const open = await assertMinimizedGeometry(page, rest, { reduced: true })
    expect(seconds(open.transitionDuration).every((duration) => duration <= 0.002)).toBe(true)

    await page.getByTestId('book.sheet.close').click()
    await expect(page.getByTestId('book.sheet')).toHaveCount(0)
    await atLayer(page, 0)
    await expectRest(page, rest)
  })
})

