import { expect, type Locator, type Page } from '@playwright/test'
import { createLibrary } from '../app/data/library'
import { catalogueEdition } from '../tests/support/buddy'
import { test } from './fixtures'
import { recordedShelf, SHELF_OWNER_ID } from './shelfOwner'
import { atLayer, expectAccessible, recordedApple, signedIn, untilStill } from './support'

/**
 * Book sheet close origin (docs/MOTION.md): a normal dismissal morphs back to
 * the opened/paged-to cover; hidden/removed origins, changed Search context,
 * navigation, tab tap and foreign routes take the leaf slide-down.
 */

test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference' })

type Box = { left: number, top: number, width: number, height: number }

const need = <T>(value: T | null | undefined): T => {
  if (value == null) throw new Error('expected a value')
  return value
}

type HiddenCover = {
  key: string | null
  inSearch: boolean
  inLibrary: boolean
  inSheet: boolean
}

type CloseProbeState = {
  layers: number
  target: Box | null
  hidden: HiddenCover[]
  panelAnimations: unknown[]
}

type ProbeWindow = Window & {
  __closeProbe?: CloseProbeState
  __closeProbeObserver?: MutationObserver
  __closeProbePatched?: boolean
}

async function isolatedOwner(page: Page) {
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

async function seedLibrary(client: Parameters<typeof createLibrary>[0], count: number, prefix: string, options: { status?: 'want_to_read' | 'reading', startedOn?: string } = {}) {
  const library = createLibrary(client)
  const entries = []
  for (let i = 0; i < count; i++) {
    const added = await library.addToLibrary(catalogueEdition(`${prefix} ${i + 1}`), options)
    if (added.error || !added.data) throw new Error(`Fixture failed: ${String(added.error)}`)
    entries.push(added.data)
  }
  return entries
}

async function seedFinished(client: Parameters<typeof createLibrary>[0], count: number, prefix: string) {
  const library = createLibrary(client)
  const entries = []
  for (let i = 0; i < count; i++) {
    const added = await library.addToLibrary(catalogueEdition(`${prefix} ${i + 1}`), { status: 'reading', startedOn: '2026-01-01' })
    if (added.error || !added.data) throw new Error(`Fixture failed: ${String(added.error)}`)
    const day = `2026-01-${String(i + 1).padStart(2, '0')}`
    const finished = await library.finish(added.data.id, { endedOn: day })
    if (finished.error || !finished.data) throw new Error(`Finish failed: ${String(finished.error)}`)
    entries.push(added.data)
  }
  return entries
}

function libraryRow(page: Page, key: string) {
  return page.locator(`[data-testid="library.entry"][href="/book/${key}"]`)
}

function coverOf(scope: Locator) {
  return scope.locator('[data-cover]').first()
}

async function rectOf(locator: Locator): Promise<Box> {
  return locator.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
  })
}

function expectBoxClose(actual: Box | null, expected: Box) {
  expect(actual).not.toBeNull()
  if (!actual) return
  expect(Math.abs(actual.left - expected.left)).toBeLessThan(1.5)
  expect(Math.abs(actual.top - expected.top)).toBeLessThan(1.5)
  expect(Math.abs(actual.width - expected.width)).toBeLessThan(1.5)
  expect(Math.abs(actual.height - expected.height)).toBeLessThan(1.5)
}

/** Installs a DOM/WAAPI probe for the next close: flight layer, destination box, hidden covers and panel frames. */
async function installCloseProbe(page: Page) {
  await page.evaluate(() => {
    const w = window as ProbeWindow
    w.__closeProbeObserver?.disconnect()
    const probe: CloseProbeState = { layers: 0, target: null, hidden: [], panelAnimations: [] }
    w.__closeProbe = probe
    const hiddenSnapshot = () => [...document.querySelectorAll('[data-book-sheet-hidden]')].map((element) => {
      const anchor = element.closest('a[href^="/book/"]')
      return {
        key: anchor?.getAttribute('href')?.replace(/^\/book\//, '') ?? null,
        inSearch: Boolean(element.closest('[data-testid="search.overlay"]')),
        inLibrary: Boolean(element.closest('[data-testid="library.entry"]')),
        inSheet: Boolean(element.closest('[data-testid="book.sheet"]')),
      }
    })
    const recordHidden = () => {
      probe.hidden.push(...hiddenSnapshot())
    }
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'attributes') {
          recordHidden()
          continue
        }
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue
          const layer = node.matches('[data-testid="book.sheet.coverFlightLayer"]')
            ? node
            : node.querySelector('[data-testid="book.sheet.coverFlightLayer"]')
          if (!layer) continue
          probe.layers += 1
          const fly = layer.querySelector('[data-testid="book.sheet.coverFlight"]')
          if (fly instanceof HTMLElement) {
            probe.target = {
              left: Number.parseFloat(fly.style.left),
              top: Number.parseFloat(fly.style.top),
              width: Number.parseFloat(fly.style.width),
              height: Number.parseFloat(fly.style.height),
            }
          }
          recordHidden()
        }
      }
    })
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-book-sheet-hidden'] })
    w.__closeProbeObserver = observer
    if (w.__closeProbePatched) return
    w.__closeProbePatched = true
    const original = Element.prototype.animate
    Element.prototype.animate = function (this: Element, keyframes: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions) {
      const current = w.__closeProbe
      if (current && this.matches('[data-testid="book.sheet"]')) {
        try {
          current.panelAnimations.push(JSON.parse(JSON.stringify(keyframes ?? null)))
        } catch {
          current.panelAnimations.push(null)
        }
      }
      return original.call(this, keyframes, options) as Animation
    } as typeof Element.prototype.animate
  })
}

async function closeProbe(page: Page): Promise<CloseProbeState> {
  return page.evaluate(() => {
    const w = window as ProbeWindow
    w.__closeProbeObserver?.disconnect()
    return w.__closeProbe ?? { layers: 0, target: null, hidden: [], panelAnimations: [] }
  })
}

async function leftovers(page: Page) {
  return page.evaluate(() => {
    const covers = [...document.querySelectorAll<HTMLElement>('[data-cover]')]
    return {
      sheet: document.querySelectorAll('[data-testid="book.sheet"]').length,
      layer: document.querySelectorAll('[data-testid="book.sheet.coverFlightLayer"], .book-cover-flight-layer, [data-testid="book.sheet.coverFlight"]').length,
      hidden: document.querySelectorAll('[data-book-sheet-hidden]').length,
      handoff: document.querySelectorAll('[data-cover-handoff]').length,
      dirtyCovers: covers.filter((element) => element.style.clipPath !== '' || element.style.willChange !== '' || element.hasAttribute('data-book-sheet-hidden')).length,
      clippedOrWillChange: [...document.querySelectorAll<HTMLElement>('[style]')]
        .filter((element) => !element.closest('.nuxt-route-announcer'))
        .filter((element) => element.style.clipPath !== '' || element.style.willChange !== '').length,
    }
  })
}

async function expectClean(page: Page) {
  await expect.poll(() => leftovers(page)).toEqual({
    sheet: 0,
    layer: 0,
    hidden: 0,
    handoff: 0,
    dirtyCovers: 0,
    clippedOrWillChange: 0,
  })
}

function panelFrames(probe: CloseProbeState): Record<string, unknown>[] {
  return probe.panelAnimations.flatMap((animation) =>
    Array.isArray(animation)
      ? animation.filter((frame): frame is Record<string, unknown> => typeof frame === 'object' && frame !== null)
      : [],
  )
}

function expectMorph(probe: CloseProbeState, expected: Box) {
  expect(probe.layers).toBeGreaterThan(0)
  expectBoxClose(probe.target, expected)
  expect(probe.panelAnimations.some((animation) =>
    Array.isArray(animation) && animation.some((frame) => typeof frame === 'object' && frame !== null && 'clipPath' in frame),
  )).toBe(true)
}

function expectLeaf(probe: CloseProbeState) {
  expect(probe.layers).toBe(0)
  expect(panelFrames(probe).some((frame) => frame.transform === 'translateY(100%)')).toBe(true)
}

const FLIGHT_LAYER = '[data-testid="book.sheet.coverFlightLayer"]'

test('Library origin: closing still morphs back to the row cover and cleans up', async ({ page }) => {
  test.setTimeout(60_000)
  await recordedShelf(page)
  const owner = await isolatedOwner(page)
  const entry = need((await seedLibrary(owner.client, 1, 'Library Close Origin'))[0])
  const key = entry.book.id
  const row = libraryRow(page, key)

  await page.getByTestId('shell.tab.library').click()
  await expect(page).toHaveURL(/\/library\/?$/)
  await untilStill(page)
  await expect(row).toBeVisible()
  const expected = await rectOf(coverOf(row))

  await row.click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/book/${key}$`))
  await atLayer(page, 1)
  await untilStill(page)

  await installCloseProbe(page)
  await page.getByTestId('book.sheet.close').click()
  await page.waitForSelector(FLIGHT_LAYER, { timeout: 3000 })
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await expect(page).toHaveURL(/\/library\/?$/)

  const probe = await closeProbe(page)
  expectMorph(probe, expected)
  expect(probe.hidden.some((cover) => cover.inLibrary && cover.key === key)).toBe(true)
  await expectClean(page)
})

test('Home origin: closing still morphs back to the reading card cover', async ({ page }) => {
  test.setTimeout(60_000)
  await recordedShelf(page)
  const owner = await isolatedOwner(page)
  const entry = need((await seedLibrary(owner.client, 1, 'Home Close Origin', { status: 'reading', startedOn: '2026-01-01' }))[0])
  const key = entry.book.id

  await page.getByTestId('shell.tab.library').click()
  await expect(page).toHaveURL(/\/library\/?$/)
  await untilStill(page)
  await page.getByTestId('shell.tab.home').click()
  await expect(page.getByTestId('home.readingCard')).toBeVisible()
  await untilStill(page)
  const card = page.getByTestId('home.readingCard')
  const expected = await rectOf(coverOf(card))

  await card.getByTestId('home.entry').click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/book/${key}$`))
  await untilStill(page)

  await installCloseProbe(page)
  await page.getByTestId('book.sheet.close').click()
  await page.waitForSelector(FLIGHT_LAYER, { timeout: 3000 })
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await expect(page).toHaveURL(/\/$/)

  const probe = await closeProbe(page)
  expectMorph(probe, expected)
  expect(probe.hidden.some((cover) => cover.key === key && !cover.inSearch)).toBe(true)
  await expectClean(page)
})

test('duplicate same-key covers: closing morphs to the later tapped Search result, never the earlier Library row', async ({ page }) => {
  test.setTimeout(90_000)
  await recordedShelf(page)
  await recordedApple(page)
  const owner = await isolatedOwner(page)
  const entry = need((await seedLibrary(owner.client, 1, 'Duplicate Origin'))[0])
  const key = entry.book.id
  const title = entry.book.title

  await page.getByTestId('shell.tab.library').click()
  await expect(page).toHaveURL(/\/library\/?$/)
  await untilStill(page)
  const libraryRowLocator = libraryRow(page, key)
  await expect(libraryRowLocator).toBeVisible()
  const libraryCover = coverOf(libraryRowLocator)

  await page.getByTestId('shell.tab.search').click()
  await expect(page.getByTestId('search.query')).toBeVisible()
  await page.getByTestId('search.query').fill(title)
  const result = page.locator(`[data-testid="search.result"][href="/book/${key}"]`).first()
  await expect(result).toBeVisible()
  // Wait for her own Library group to arrive so the result list is settled before opening.
  await expect(page.getByTestId('search.resultStatus')).toBeVisible()
  const searchCover = coverOf(result)

  // The Library row is the first same-key copy in DOM order; the Search result is later.
  expect(await page.evaluate(([first, second]) => {
    const a = document.querySelector(first)
    const b = document.querySelector(second)
    if (!a || !b) return false
    return Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
  }, [`[data-testid="library.entry"][href="/book/${key}"] [data-cover]`, `[data-testid="search.result"][href="/book/${key}"] [data-cover]`])).toBe(true)

  await result.click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/book/${key}$`))
  await untilStill(page)
  await expect(page.getByTestId('search.overlay')).toBeVisible()

  const libraryBox = await rectOf(libraryCover)
  const searchBox = await rectOf(searchCover)
  expect(Math.abs(libraryBox.top - searchBox.top) + Math.abs(libraryBox.left - searchBox.left)).toBeGreaterThan(20)

  await installCloseProbe(page)
  await page.keyboard.press('Escape')
  await page.waitForSelector(FLIGHT_LAYER, { timeout: 3000 })
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await expect(page.getByTestId('search.overlay')).toBeVisible()
  await atLayer(page, 1)

  const probe = await closeProbe(page)
  expectMorph(probe, searchBox)
  expect(probe.target?.top).not.toBeCloseTo(libraryBox.top, 0)
  expect(probe.hidden.some((cover) => cover.key === key && cover.inSearch)).toBe(true)
  expect(probe.hidden.some((cover) => cover.inLibrary)).toBe(false)
  await expectClean(page)
})

test('duplicate same-key copies on the same page: the tapped second copy wins over an earlier DOM copy', async ({ page }) => {
  test.setTimeout(60_000)
  await recordedShelf(page)
  const owner = await isolatedOwner(page)
  const entry = need((await seedLibrary(owner.client, 1, 'Same Page Duplicate'))[0])
  const key = entry.book.id
  await page.getByTestId('shell.tab.library').click()
  await expect(page).toHaveURL(/\/library\/?$/)
  await untilStill(page)
  const row = libraryRow(page, key)
  await expect(row).toBeVisible()
  const expected = await rectOf(coverOf(row))

  // A second valid same-key cover earlier in DOM order (decorative, non-interactive).
  await page.evaluate((bookKey) => {
    const rowEl = document.querySelector<HTMLElement>(`[data-testid="library.entry"][href="/book/${bookKey}"]`)
    if (!rowEl) throw new Error('library row missing')
    const earlier = document.createElement('a')
    earlier.href = `/book/${bookKey}`
    earlier.setAttribute('data-book-cover-key', bookKey)
    earlier.setAttribute('data-testid', 'test.earlierCopy')
    Object.assign(earlier.style, {
      position: 'fixed',
      left: '300px',
      top: '200px',
      width: '60px',
      height: '90px',
      zIndex: '1',
      pointerEvents: 'none',
    })
    const wrapper = document.createElement('div')
    wrapper.setAttribute('data-book-flight-id', 'earlier-copy')
    Object.assign(wrapper.style, { position: 'absolute', inset: '0' })
    const cover = document.createElement('div')
    cover.setAttribute('data-cover', '')
    Object.assign(cover.style, { position: 'absolute', inset: '0', background: 'rgb(30, 30, 30)' })
    wrapper.append(cover)
    earlier.append(wrapper)
    rowEl.parentElement?.prepend(earlier)
  }, key)
  const earlierRect = await page.locator('[data-testid="test.earlierCopy"] [data-cover]').evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { left: r.left, top: r.top, width: r.width, height: r.height }
  })

  await row.click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await untilStill(page)
  await installCloseProbe(page)
  await page.getByTestId('book.sheet.close').click()
  await page.waitForSelector(FLIGHT_LAYER, { timeout: 3000 })
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await expect(page).toHaveURL(/\/library\/?$/)

  const probe = await closeProbe(page)
  expectMorph(probe, expected)
  expect(probe.target?.left).not.toBeCloseTo(earlierRect.left, 0)
  await expect(page.locator('[data-testid="test.earlierCopy"]')).not.toHaveAttribute('data-book-sheet-hidden', '')
  await expectClean(page)
})

test('Search origin: closing while Search is unchanged morphs to the result cover', async ({ page }) => {
  test.setTimeout(90_000)
  await recordedShelf(page)
  await recordedApple(page)
  await isolatedOwner(page)

  await page.getByTestId('shell.tab.search').click()
  await expect(page.getByTestId('search.query')).toBeVisible()
  await page.getByTestId('search.query').fill('Piranesi')
  const result = page.locator('[data-testid="search.result"][href^="/book/"]').first()
  await expect(result).toBeVisible()
  const searchCover = coverOf(result)

  await result.click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await untilStill(page)
  await expect(page.getByTestId('search.overlay')).toBeVisible()
  const key = new URL(page.url()).pathname.replace(/^\/book\//, '')
  const expected = await rectOf(searchCover)

  await installCloseProbe(page)
  await page.keyboard.press('Escape')
  await page.waitForSelector(FLIGHT_LAYER, { timeout: 3000 })
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await expect(page.getByTestId('search.overlay')).toBeVisible()
  await atLayer(page, 1)

  let probe = await closeProbe(page)
  expectMorph(probe, expected)
  expect(probe.hidden.some((cover) => cover.key === key && cover.inSearch)).toBe(true)
  await expectClean(page)

  // Search closes under the open Book: the origin changed, so the next close leaves.
  await result.click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await untilStill(page)
  await installCloseProbe(page)
  await page.evaluate(() => document.querySelector<HTMLElement>('[data-testid="search.backdrop"]')?.click())
  await expect(page.getByTestId('search.overlay')).toBeHidden()
  await page.getByTestId('book.sheet.close').click()
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await expect(page).toHaveURL(/\/$/)
  probe = await closeProbe(page)
  expectLeaf(probe)
  expect(probe.hidden).toHaveLength(0)
  await expectClean(page)
})

test('Search origin changed: a changed query with the same result still falls back to the leaf, never the Library cover', async ({ page }) => {
  test.setTimeout(90_000)
  await recordedShelf(page)
  await recordedApple(page)
  const owner = await isolatedOwner(page)
  const entry = need((await seedLibrary(owner.client, 1, 'Search Shift'))[0])
  const key = entry.book.id
  const title = entry.book.title

  await page.getByTestId('shell.tab.library').click()
  await expect(page).toHaveURL(/\/library\/?$/)
  await untilStill(page)
  const row = libraryRow(page, key)
  await expect(row).toBeVisible()

  await page.getByTestId('shell.tab.search').click()
  await expect(page.getByTestId('search.query')).toBeVisible()
  await page.getByTestId('search.query').fill(title)
  const result = page.locator(`[data-testid="search.result"][href="/book/${key}"]`).first()
  await expect(result).toBeVisible()
  await result.click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await expect(page.getByTestId('search.overlay')).toBeVisible()
  await untilStill(page)

  // Search state changes while the Book sheet stays open: the query changes but the same result stays valid.
  await page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>('[data-testid="search.query"]')
    if (!input) throw new Error('search.query missing')
    input.value = 'Search Shift'
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await expect(page.locator(`[data-testid="search.result"][href="/book/${key}"]`)).toBeVisible()

  await installCloseProbe(page)
  await page.getByTestId('book.sheet.close').click()
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await expect(page.getByTestId('search.overlay')).toBeVisible()
  await atLayer(page, 1)

  const probe = await closeProbe(page)
  expectLeaf(probe)
  expect(probe.hidden).toHaveLength(0)
  await expectClean(page)
})

test('origin cover hidden while the sheet is open: closing takes the leaf slide-down', async ({ page }) => {
  test.setTimeout(60_000)
  await recordedShelf(page)
  const owner = await isolatedOwner(page)
  const entry = need((await seedLibrary(owner.client, 1, 'Hidden Origin'))[0])
  const key = entry.book.id

  await page.getByTestId('shell.tab.library').click()
  await expect(page).toHaveURL(/\/library\/?$/)
  await untilStill(page)
  const row = libraryRow(page, key)
  await expect(row).toBeVisible()
  await row.click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await untilStill(page)

  await coverOf(row).evaluate((element) => {
    (element as HTMLElement).style.visibility = 'hidden'
  })

  await installCloseProbe(page)
  await page.getByTestId('book.sheet.close').click()
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await expect(page).toHaveURL(/\/library\/?$/)

  const probe = await closeProbe(page)
  expectLeaf(probe)
  expect(probe.hidden).toHaveLength(0)
  await expectClean(page)
})

test('navigation close: in-sheet Notes link and a tab tap both take the leaf slide-down', async ({ page }) => {
  test.setTimeout(90_000)
  await recordedShelf(page)
  const owner = await isolatedOwner(page)
  const entry = need((await seedLibrary(owner.client, 1, 'Navigation Origin'))[0])
  const key = entry.book.id

  await page.getByTestId('shell.tab.library').click()
  await expect(page).toHaveURL(/\/library\/?$/)
  await untilStill(page)
  const row = libraryRow(page, key)

  // Tab tap while the Book sheet is open: leaf, then the Library stays put.
  await row.click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await untilStill(page)
  await installCloseProbe(page)
  await page.getByTestId('book.sheet').getByTestId('shell.tab.library').click()
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await expect(page).toHaveURL(/\/library\/?$/)
  let probe = await closeProbe(page)
  expectLeaf(probe)
  await expectClean(page)

  // Search tab while the Book sheet is open: leaf, Search opens above the Library.
  await row.click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await untilStill(page)
  await installCloseProbe(page)
  await page.getByTestId('book.sheet').getByTestId('shell.tab.search').click()
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await expect(page.getByTestId('search.query')).toBeVisible()
  await atLayer(page, 1)
  probe = await closeProbe(page)
  expectLeaf(probe)
  await expectClean(page)
  await page.goBack()
  await expect(page.getByTestId('search.overlay')).toBeHidden()
  await atLayer(page, 0)

  // In-sheet route link to Notes: route settles and the sheet leaves without a morph.
  await row.click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await untilStill(page)
  const sheetBody = page.getByTestId('book.sheet').locator('[data-sheet-body]')
  await sheetBody.evaluate((element) => {
    element.querySelector<HTMLElement>('[data-testid="book.notes"]')?.scrollIntoView({ block: 'center' })
  })
  await expect(page.getByTestId('book.notes')).toBeVisible()
  await installCloseProbe(page)
  await page.getByTestId('book.notes').click()
  await expect(page).toHaveURL(new RegExp(`/notes/${key}$`))
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await untilStill(page)
  probe = await closeProbe(page)
  expectLeaf(probe)
  await expectClean(page)
})

test('pager A→B: close morphs to B when its row is visible; an absent B row takes the leaf', async ({ page }) => {
  test.setTimeout(120_000)
  await recordedShelf(page)
  const owner = await isolatedOwner(page)
  const entries = await seedFinished(owner.client, 3, 'Pager Close Origin')
  // Finished is newest first: the third seeded Book is the first row, the second seeded the next.
  const aKey = need(entries[2]).book.id
  const bKey = need(entries[1]).book.id

  await page.getByTestId('shell.tab.library').click()
  await expect(page).toHaveURL(/\/library\/?$/)
  await untilStill(page)
  await page.getByTestId('library.segment.finished').click()
  await expect(page.getByTestId('library.entry')).toHaveCount(3)
  const rowA = libraryRow(page, aKey)
  const rowB = libraryRow(page, bKey)
  await expect(rowA).toBeVisible()
  await expect(rowB).toBeVisible()

  const pageToB = async () => {
    await rowA.click()
    await expect(page.getByTestId('book.sheet')).toBeVisible()
    await untilStill(page)
    await page.getByTestId('book.sheet.pagerNext').click()
    await expect(page).toHaveURL(new RegExp(`/book/${bKey}$`))
    await expect(page.getByTestId('book.sheet')).not.toHaveAttribute('data-book-pager-settling', '')
    await untilStill(page)
  }

  // B's row is on screen: closing flies back to B, not the Book the sheet opened from.
  await pageToB()
  const expectedB = await rectOf(coverOf(rowB))
  await installCloseProbe(page)
  await page.getByTestId('book.sheet.close').click()
  await page.waitForSelector(FLIGHT_LAYER, { timeout: 3000 })
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await expect(page).toHaveURL(/\/library\/?$/)
  let probe = await closeProbe(page)
  expectMorph(probe, expectedB)
  expect(probe.hidden.some((cover) => cover.key === bKey && cover.inLibrary)).toBe(true)
  expect(probe.hidden.some((cover) => cover.key === aKey && cover.inLibrary)).toBe(false)
  await expectClean(page)

  // B's row is absent while B is active: no valid target, so the standard leaf and never A's cover.
  await pageToB()
  await rowB.evaluate((element) => {
    (element as HTMLElement).style.display = 'none'
  })
  await expect(rowB).toBeHidden()
  await installCloseProbe(page)
  await page.getByTestId('book.sheet.close').click()
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await expect(page).toHaveURL(/\/library\/?$/)
  probe = await closeProbe(page)
  expectLeaf(probe)
  expect(probe.hidden).toHaveLength(0)
  await expectClean(page)
})

test('Layer Back morphs to the origin cover; a foreign route navigation takes the leaf', async ({ page }) => {
  test.setTimeout(90_000)
  await recordedShelf(page)
  const owner = await isolatedOwner(page)
  const entry = need((await seedLibrary(owner.client, 1, 'Back Origin'))[0])
  const key = entry.book.id

  await page.getByTestId('shell.tab.library').click()
  await expect(page).toHaveURL(/\/library\/?$/)
  await untilStill(page)
  const row = libraryRow(page, key)
  await expect(row).toBeVisible()
  const expected = await rectOf(coverOf(row))

  await row.click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await untilStill(page)
  await installCloseProbe(page)
  await page.goBack()
  await page.waitForSelector(FLIGHT_LAYER, { timeout: 3000 })
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await expect(page).toHaveURL(/\/library\/?$/)
  await atLayer(page, 0)
  let probe = await closeProbe(page)
  expectMorph(probe, expected)
  await expectClean(page)

  // Foreign route navigation from the open sheet (Notes): leaf, not a morph to the Library or Notes cover.
  await row.click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await untilStill(page)
  const sheetBody = page.getByTestId('book.sheet').locator('[data-sheet-body]')
  await sheetBody.evaluate((element) => {
    element.querySelector<HTMLElement>('[data-testid="book.notes"]')?.scrollIntoView({ block: 'center' })
  })
  await installCloseProbe(page)
  await page.getByTestId('book.notes').click()
  await expect(page).toHaveURL(new RegExp(`/notes/${key}$`))
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await untilStill(page)
  probe = await closeProbe(page)
  expectLeaf(probe)
  await expectClean(page)
})

test('foreign history traversal out of the layer takes the leaf before the router catches up', async ({ page }) => {
  test.setTimeout(90_000)
  await recordedShelf(page)
  const owner = await isolatedOwner(page)
  const entry = need((await seedLibrary(owner.client, 1, 'Foreign Back Origin'))[0])
  const key = entry.book.id
  await page.getByTestId('shell.tab.library').click()
  await expect(page).toHaveURL(/\/library\/?$/)
  await untilStill(page)
  const row = libraryRow(page, key)
  await expect(row).toBeVisible()
  await row.click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await untilStill(page)

  await installCloseProbe(page)
  // Jump past the layer's own entry to Home while the router may still sit on Library.
  await page.evaluate(() => window.history.go(-2))
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await untilStill(page)
  const probe = await closeProbe(page)
  expectLeaf(probe)
  await expectClean(page)
})

test('origin cover occluded while the page is modal-inert still takes the leaf', async ({ page }) => {
  test.setTimeout(60_000)
  await recordedShelf(page)
  const owner = await isolatedOwner(page)
  const entry = need((await seedLibrary(owner.client, 1, 'Occluded Origin'))[0])
  const key = entry.book.id
  await page.getByTestId('shell.tab.library').click()
  await expect(page).toHaveURL(/\/library\/?$/)
  await untilStill(page)
  const row = libraryRow(page, key)
  await expect(row).toBeVisible()
  await row.click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await untilStill(page)

  await coverOf(row).evaluate((cover) => {
    const rect = cover.getBoundingClientRect()
    const overlay = document.createElement('div')
    overlay.setAttribute('data-testid', 'test.coverOccluder')
    Object.assign(overlay.style, {
      position: 'fixed',
      left: `${rect.left - 2}px`,
      top: `${rect.top - 2}px`,
      width: `${rect.width + 4}px`,
      height: `${rect.height + 4}px`,
      zIndex: '9999',
      background: 'rgb(10, 10, 10)',
    })
    cover.closest('a')?.parentElement?.append(overlay)
  })
  await installCloseProbe(page)
  await page.getByTestId('book.sheet.close').click()
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await expect(page).toHaveURL(/\/library\/?$/)
  const probe = await closeProbe(page)
  expectLeaf(probe)
  expect(probe.hidden).toHaveLength(0)
  await expectClean(page)
})

test('same-URL foreign Back to a standalone Book page takes the leaf, not the layer address', async ({ page }) => {
  test.setTimeout(90_000)
  await recordedShelf(page)
  const owner = await isolatedOwner(page)
  const entry = need((await seedLibrary(owner.client, 1, 'Same Url Back Origin'))[0])
  const key = entry.book.id
  await page.getByTestId('shell.tab.library').click()
  await expect(page).toHaveURL(/\/library\/?$/)
  await untilStill(page)
  const row = libraryRow(page, key)
  await expect(row).toBeVisible()
  // Wide activation pushes the normal Book page in this SPA document, then back to phone width for the sheet layer.
  await page.setViewportSize({ width: 1024, height: 700 })
  await row.click()
  await expect(page).toHaveURL(new RegExp(`/book/${key}$`))
  await expect(page.getByTestId('book.hero')).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByTestId('shell.tab.library').click()
  await expect(page).toHaveURL(/\/library\/?$/)
  await untilStill(page)
  await expect(row).toBeVisible()
  await row.click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await untilStill(page)

  await installCloseProbe(page)
  // Back past the layer's Library base entry onto the standalone Book page with the same URL as the layer address.
  await page.evaluate(() => window.history.go(-2))
  await expect(page).toHaveURL(new RegExp(`/book/${key}$`))
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await expect(page.getByTestId('book.hero')).toBeVisible()
  await untilStill(page)
  const probe = await closeProbe(page)
  expectLeaf(probe)
  await expectClean(page)
})

test('layer Back to a hash origin keeps the morph', async ({ page }) => {
  test.setTimeout(60_000)
  await recordedShelf(page)
  const owner = await isolatedOwner(page)
  const entry = need((await seedLibrary(owner.client, 1, 'Hash Origin Back'))[0])
  const key = entry.book.id
  await page.getByTestId('shell.tab.library').click()
  await expect(page).toHaveURL(/\/library\/?$/)
  await untilStill(page)
  await page.evaluate(() => { window.location.hash = '#anchor' })
  await expect(page).toHaveURL(/\/library\/?#anchor$/)
  await untilStill(page)
  const row = libraryRow(page, key)
  await expect(row).toBeVisible()
  const expected = await rectOf(coverOf(row))
  await row.click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await untilStill(page)

  await installCloseProbe(page)
  await page.goBack()
  await page.waitForSelector(FLIGHT_LAYER, { timeout: 3000 })
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await expect(page).toHaveURL(/\/library\/?#anchor$/)
  const probe = await closeProbe(page)
  expectMorph(probe, expected)
  await expectClean(page)
})

test.describe('Reduce Motion', () => {
  test.use({ reducedMotion: 'reduce' })

  test('close settles instantly with no flight layer and no leftover sheet state', async ({ page }) => {
    test.setTimeout(60_000)
    await recordedShelf(page)
    const owner = await isolatedOwner(page)
    const entry = need((await seedLibrary(owner.client, 1, 'Reduced Close Origin'))[0])
    const key = entry.book.id

    await page.getByTestId('shell.tab.library').click()
    await expect(page).toHaveURL(/\/library\/?$/)
    await untilStill(page)
    const row = libraryRow(page, key)
    await expect(row).toBeVisible()
    await row.click()
    await expect(page.getByTestId('book.sheet')).toBeVisible()
    await untilStill(page)
    await expect(page.locator(FLIGHT_LAYER)).toHaveCount(0)
    await expectAccessible(page, 'the Book sheet under Reduce Motion')

    await installCloseProbe(page)
    await page.getByTestId('book.sheet.close').click()
    await expect(page.getByTestId('book.sheet')).toHaveCount(0)
    await expect(page).toHaveURL(/\/library\/?$/)

    const probe = await closeProbe(page)
    expect(probe.layers).toBe(0)
    expect(probe.panelAnimations).toHaveLength(0)
    await expectClean(page)
  })
})
