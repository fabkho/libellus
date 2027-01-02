import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page } from '@playwright/test'
import { createLibrary } from '../app/data/library'
import { addDays, isoDay } from '../app/utils/dates'
import { catalogueEdition } from '../tests/support/buddy'
import { test } from './fixtures'
import { goto, signedIn, untilStill } from './support'

type MotionEvent = {
  type: 'animation' | 'transition'
  name: string
  delay?: string
  duration?: string
  target: string
  entry: string | null
  transform?: string
  opacity?: string
  endTransform?: string
  endOpacity?: string
}

type MotionMarker = {
  attribute: 'data-entry-intro' | 'data-entry-motion'
  value: string
  entry: string | null
  inert: boolean
  moving: boolean
}

const SHOT_DIR = process.env.LIBRARY_MOTION_SHOTS
async function shot(page: Page, name: string) {
  if (!SHOT_DIR) return
  mkdirSync(SHOT_DIR, { recursive: true })
  await page.screenshot({ path: join(SHOT_DIR, name) })
}

/**
 * Records the Library list's motion the way web/e2e/collections-list-motion.spec.ts does: a
 * MutationObserver snapshots the resolved CSSAnimation/CSSTransition objects the moment a surface
 * or row gains an intro/enter/leave marker, so a starved frame cannot hide them.
 */
async function watchListMotion(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __listMotion?: { events: MotionEvent[]; markers: MotionMarker[] } }
    if (w.__listMotion) return
    const state = { events: [] as MotionEvent[], markers: [] as MotionMarker[] }
    w.__listMotion = state
    const root = () => document.querySelector('[data-testid="library.swipeSurface"]')
    const entryOf = (el: Element | null) => el?.closest('[data-entry]')?.getAttribute('data-entry') ?? null
    const timeOf = (value: number | string | undefined) => (typeof value === 'number' && Number.isFinite(value) ? `${value}ms` : undefined)
    const describe = (target: EventTarget | null) => {
      const el = target instanceof HTMLElement ? target : null
      if (!el || !root()?.contains(el)) return null
      return { el, entry: entryOf(el) }
    }
    const capture = (el: Element) => {
      if (!root()?.contains(el)) return
      for (const animation of el.getAnimations({ subtree: true })) {
        const effect = animation.effect as KeyframeEffect | null
        if (!effect?.getKeyframes || !effect.getTiming) continue
        const target = effect.target instanceof Element ? effect.target : el
        const css = animation as Animation & { animationName?: string; transitionProperty?: string }
        const type = css.animationName ? 'animation' : 'transition'
        const name = type === 'animation' ? css.animationName ?? '' : css.transitionProperty ?? ''
        if (!name) continue
        const frames = effect.getKeyframes()
        const first = frames[0]
        const last = frames[frames.length - 1]
        const timing = effect.getTiming()
        state.events.push({
          type,
          name,
          delay: timeOf(timing.delay),
          duration: timeOf(timing.duration),
          target: `${target.tagName}.${target.className}`,
          entry: entryOf(target),
          transform: typeof first?.transform === 'string' ? first.transform : undefined,
          opacity: typeof first?.opacity === 'string' ? first.opacity : undefined,
          endTransform: typeof last?.transform === 'string' ? last.transform : undefined,
          endOpacity: typeof last?.opacity === 'string' ? last.opacity : undefined,
        })
      }
    }
    new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type !== 'attributes' || mutation.attributeName === null) continue
        const target = mutation.target
        if (!(target instanceof Element)) continue
        const attribute = mutation.attributeName as MotionMarker['attribute']
        if (attribute !== 'data-entry-intro' && attribute !== 'data-entry-motion') continue
        if (!target.hasAttribute(attribute)) continue
        state.markers.push({
          attribute,
          value: target.getAttribute(attribute) ?? '',
          entry: entryOf(target),
          inert: target.hasAttribute('inert'),
          moving: Boolean(root()?.hasAttribute('data-moving')),
        })
        capture(target)
      }
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-entry-intro', 'data-entry-motion'] })
    document.addEventListener(
      'transitionrun',
      (event) => {
        const info = describe(event.target)
        if (!info) return
        state.events.push({
          type: 'transition',
          name: (event as TransitionEvent).propertyName,
          target: `${info.el.tagName}.${info.el.className}`,
          entry: info.entry,
        })
      },
      true,
    )
  })
}

async function motionEvents(page: Page): Promise<MotionEvent[]> {
  return page.evaluate(() => (window as unknown as { __listMotion?: { events: MotionEvent[] } }).__listMotion?.events ?? [])
}

async function motionMarkers(page: Page): Promise<MotionMarker[]> {
  return page.evaluate(() => (window as unknown as { __listMotion?: { markers: MotionMarker[] } }).__listMotion?.markers ?? [])
}

async function clearMotionEvents(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __listMotion?: { events: MotionEvent[]; markers: MotionMarker[] } }
    if (w.__listMotion) {
      w.__listMotion.events.length = 0
      w.__listMotion.markers.length = 0
    }
  })
}

const isEntryIn = (name: string) => name === 'entry-in' || name.startsWith('entry-in-')
const isEntryOut = (name: string) => name === 'entry-out' || name.startsWith('entry-out-')
const timeMs = (value: string | undefined) => {
  const match = /^(-?[\d.]+)(ms|s)$/.exec((value ?? '').trim())
  if (!match) return Number.NaN
  return match[2] === 's' ? Number(match[1]) * 1000 : Number(match[1])
}

async function settleAnimations(page: Page) {
  await page.evaluate(async () => {
    for (let round = 0; round < 40; round++) {
      const running = document.getAnimations().filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
      if (!running.length) return
      await Promise.all(running.map((animation) => animation.finished.catch(() => undefined)))
      await new Promise(requestAnimationFrame)
    }
  })
}

let cleanup: (() => Promise<void>) | undefined
test.afterEach(async () => {
  if (cleanup) await cleanup()
  cleanup = undefined
})

async function seed(member: Parameters<typeof createLibrary>[0], rows: { title: string; status: 'want_to_read' | 'reading' | 'finished'; pages?: number; endedOn?: string }[]) {
  const library = createLibrary(member)
  const ids: string[] = []
  for (const row of rows) {
    const book = { ...catalogueEdition(row.title), pageCount: row.pages ?? 300 }
    const today = isoDay()
    const added = await library.addToLibrary(book, {
      status: row.status,
      ...(row.status === 'reading' ? { startedOn: addDays(today, -1) } : {}),
      ...(row.status === 'finished' ? { startedOn: addDays(row.endedOn ?? today, -10), endedOn: row.endedOn ?? today } : {}),
    })
    if (added.error || !added.data) throw new Error(`Book fixture failed: ${String(added.error)}`)
    ids.push(added.data.id)
  }
  cleanup = async () => {
    for (const id of ids) await library.removeFromLibrary(id).catch(() => undefined)
  }
  return library
}

test.describe('Library list motion', () => {
  test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference', colorScheme: 'dark' })

  test('Want to read rows enter with a capped 40 ms stagger once, and sorting does not replay it', async ({ page }) => {
    test.setTimeout(90_000)
    await watchListMotion(page)
    const member = await signedIn(page)
    const rows = Array.from({ length: 10 }, (_, index) => ({ title: `Stagger ${index}`, status: 'want_to_read' as const }))
    await seed(member.client, rows)
    await goto(page, '/library')
    await expect(page.getByTestId('library.wantToRead')).toBeVisible()
    await expect(page.getByTestId('library.wantToRead').locator(':scope > li')).toHaveCount(10)
    await untilStill(page)
    // The Home tab may have cached a mid-seed snapshot; reload with the settled copy so all ten rows land together.
    await page.reload()
    await expect(page.getByTestId('library.wantToRead').locator(':scope > li')).toHaveCount(10)
    await untilStill(page)

    const state = await page.evaluate(() => {
      const w = window as unknown as { __listMotion?: { events: MotionEvent[]; markers: MotionMarker[] } }
      const rows = [...document.querySelectorAll<HTMLElement>('[data-testid="library.wantToRead"] > li')].map((row) => row.getAttribute('data-entry'))
      return {
        rows,
        events: w.__listMotion?.events ?? [],
        introLeft: document.querySelectorAll('[data-entry-intro]').length,
        movingLeft: document.querySelectorAll('[data-moving]').length,
      }
    })
    expect(state.introLeft).toBe(0)
    expect(state.movingLeft).toBe(0)
    const intro = state.rows.map((row) => state.events.find((event) => event.type === 'animation' && isEntryIn(event.name) && event.entry === row))
    expect(intro.every(Boolean), 'every Want to read row enters with entry-in').toBe(true)
    expect(intro.map((event) => timeMs(event?.delay))).toEqual([0, 40, 80, 120, 160, 200, 240, 280, 280, 280])
    expect(timeMs(intro[0]?.duration)).toBeGreaterThanOrEqual(200)
    expect(intro[0]?.transform).not.toBe('none')
    expect(Number(intro[0]?.opacity)).toBeLessThan(1)
    const introMarkers = (await motionMarkers(page)).filter((marker) => marker.attribute === 'data-entry-intro')
    expect(introMarkers).toHaveLength(10)
    expect(introMarkers.every((marker) => marker.moving), 'the host carries data-moving while the opening runs').toBe(true)
    const settled = await page.getByTestId('library.wantToRead').locator(':scope > li > .track > .surface').first().evaluate((el) => {
      const style = getComputedStyle(el)
      return { transform: style.transform, opacity: style.opacity, animation: style.animationName }
    })
    expect(settled).toEqual({ transform: 'none', opacity: '1', animation: 'none' })
    await shot(page, 'library-open-want.png')

    // Sorting reorders the list at once: no opening stagger replay, no enter/exit surface motion.
    const before = await page.getByTestId('library.entryTitle').allInnerTexts()
    await clearMotionEvents(page)
    await page.getByTestId('library.view').click()
    await expect(page.getByTestId('libraryFilter')).toBeVisible()
    await untilStill(page)
    await page.getByTestId('libraryFilter.sort.title').click()
    await page.getByTestId('libraryFilter.action').click()
    await expect(page.getByTestId('libraryFilter')).toBeHidden()
    await untilStill(page)
    await expect(page.getByTestId('library.view')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('library.view')).toHaveAttribute('aria-label', 'Filter and sort')
    const after = await page.getByTestId('library.entryTitle').allInnerTexts()
    expect(after).not.toEqual(before)
    expect(after).toEqual([...after].sort((a, b) => a.localeCompare(b)))
    const sorted = await page.evaluate(() => {
      const w = window as unknown as { __listMotion?: { events: MotionEvent[]; markers: MotionMarker[] } }
      return {
        events: w.__listMotion?.events ?? [],
        markers: w.__listMotion?.markers ?? [],
        intro: document.querySelectorAll('[data-entry-intro]').length,
        motion: document.querySelectorAll('[data-entry-motion]').length,
        moving: document.querySelectorAll('[data-testid="library.swipeSurface"] [data-moving]').length,
        transforms: [...document.querySelectorAll<HTMLElement>('[data-testid="library.wantToRead"] .surface')].map((el) => getComputedStyle(el).transform),
      }
    })
    expect(sorted.events.filter((event) => isEntryIn(event.name) || isEntryOut(event.name) || event.name === 'transform')).toEqual([])
    expect(sorted.markers.filter((marker) => marker.attribute === 'data-entry-intro')).toEqual([])
    expect(sorted.intro).toBe(0)
    expect(sorted.motion).toBe(0)
    expect(sorted.moving).toBe(0)
    expect(sorted.transforms).toEqual(Array.from({ length: 10 }, () => 'none'))
  })

  test('Reading cards enter once, and filtering and clearing a chip move rows in and out without replaying the opening', async ({ page }) => {
    test.setTimeout(90_000)
    await watchListMotion(page)
    const member = await signedIn(page)
    await seed(member.client, [
      { title: 'Filter Short 1', status: 'want_to_read', pages: 180 },
      { title: 'Filter Long 1', status: 'want_to_read', pages: 620 },
      { title: 'Filter Short 2', status: 'want_to_read', pages: 190 },
      { title: 'Filter Long 2', status: 'want_to_read', pages: 640 },
      { title: 'Card One', status: 'reading' },
      { title: 'Card Two', status: 'reading' },
    ])
    await goto(page, '/library')
    await expect(page.getByTestId('library.wantToRead')).toBeVisible()
    await expect(page.getByTestId('library.segment.want_to_read')).toContainText('4')
    await expect(page.getByTestId('library.segment.reading')).toContainText('2')
    await untilStill(page)

    // Currently reading: the cards enter once when the segment lands, with the same surface rise.
    await clearMotionEvents(page)
    await page.getByTestId('library.segment.reading').click()
    await expect(page.getByTestId('library.readingCard')).toHaveCount(2)
    await untilStill(page)
    const cardEvents = await motionEvents(page)
    const cardIds = await page.getByTestId('library.readingCard').evaluateAll((els) => els.map((el) => el.closest('[data-entry]')?.getAttribute('data-entry')))
    for (const id of cardIds) {
      expect(cardEvents.some((event) => event.type === 'animation' && isEntryIn(event.name) && event.entry === id)).toBe(true)
    }
    expect(await page.getByTestId('library.readingCard').first().evaluate((el) => getComputedStyle(el).transform)).toBe('none')
    await shot(page, 'library-open-reading.png')

    // Back to Want to read: it mounts and opens fresh, then the filter changes rows only through enter/leave.
    await page.getByTestId('library.segment.want_to_read').click()
    await expect(page.getByTestId('library.wantToRead').locator(':scope > li')).toHaveCount(4)
    await untilStill(page)
    await clearMotionEvents(page)

    await page.getByTestId('library.view').click()
    await expect(page.getByTestId('libraryFilter')).toBeVisible()
    await untilStill(page)
    await page.getByTestId('libraryFilter.pagesMin').fill('500')
    await page.getByTestId('libraryFilter.action').click()
    await expect(page.getByTestId('libraryFilter')).toBeHidden()
    await untilStill(page)
    await expect(page.getByTestId('library.view')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('library.view')).toHaveAttribute('aria-label', 'Filter, 1 active')
    await expect(page.getByTestId('library.view.filterCount')).toHaveText('1')
    await expect(page.getByTestId('library.view.chips')).toBeVisible()
    await expect(page.getByTestId('library.view.chip')).toHaveCount(1)
    await expect(page.getByTestId('library.wantToRead').locator(':scope > li')).toHaveCount(2)
    const removed = await page.evaluate(() => {
      const w = window as unknown as { __listMotion?: { events: MotionEvent[]; markers: MotionMarker[] } }
      return {
        events: w.__listMotion?.events ?? [],
        markers: w.__listMotion?.markers ?? [],
        intro: document.querySelectorAll('[data-entry-intro]').length,
        motion: document.querySelectorAll('[data-entry-motion]').length,
        moving: document.querySelectorAll('[data-testid="library.swipeSurface"] [data-moving]').length,
      }
    })
    const leaves = removed.markers.filter((marker) => marker.attribute === 'data-entry-motion' && marker.value === 'leave')
    expect(leaves.length).toBeGreaterThanOrEqual(2)
    expect(leaves.every((marker) => marker.inert && marker.entry)).toBe(true)
    expect(removed.events.some((event) => event.type === 'animation' && isEntryOut(event.name) && event.endTransform && event.endTransform !== 'none')).toBe(true)
    expect(removed.events.some((event) => event.type === 'transition' && event.name === 'height')).toBe(true)
    expect(removed.markers.filter((marker) => marker.attribute === 'data-entry-intro')).toEqual([])
    expect(removed.intro).toBe(0)
    expect(removed.motion).toBe(0)
    expect(removed.moving).toBe(0)
    await shot(page, 'library-filter-chips.png')

    // Taking the chip off brings the two rows back in (room + entry-in), still without an opening stagger.
    await clearMotionEvents(page)
    await page.getByTestId('library.view.chip').click()
    await untilStill(page)
    await expect(page.getByTestId('library.wantToRead').locator(':scope > li')).toHaveCount(4)
    await expect(page.getByTestId('library.view')).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByTestId('library.view')).toHaveAttribute('aria-label', 'Filter and sort')
    await expect(page.getByTestId('library.view.filterCount')).toHaveCount(0)
    const chipGone = await page.evaluate(() => {
      const w = window as unknown as { __listMotion?: { events: MotionEvent[]; markers: MotionMarker[] } }
      return {
        events: w.__listMotion?.events ?? [],
        markers: w.__listMotion?.markers ?? [],
        intro: document.querySelectorAll('[data-entry-intro]').length,
        moving: document.querySelectorAll('[data-moving]').length,
      }
    })
    expect(chipGone.markers.some((marker) => marker.attribute === 'data-entry-motion' && marker.value === 'enter')).toBe(true)
    expect(chipGone.events.some((event) => event.type === 'animation' && isEntryIn(event.name))).toBe(true)
    expect(chipGone.events.some((event) => event.type === 'transition' && event.name === 'height')).toBe(true)
    expect(chipGone.markers.filter((marker) => marker.attribute === 'data-entry-intro')).toEqual([])
    expect(chipGone.intro).toBe(0)
    expect(chipGone.moving).toBe(0)
  })

  test('Finished groups rows by year under sticky headings, and sorting away and back never replays the opening', async ({ page }) => {
    test.setTimeout(90_000)
    await watchListMotion(page)
    await page.setViewportSize({ width: 390, height: 500 })
    const member = await signedIn(page)
    const today = isoDay()
    const year = Number(today.slice(0, 4))
    await seed(member.client, [
      { title: 'Year Row 1', status: 'finished', endedOn: today },
      { title: 'Year Row 2', status: 'finished', endedOn: addDays(today, -1) },
      { title: 'Year Row 3', status: 'finished', endedOn: addDays(today, -2) },
      { title: 'Old Row 1', status: 'finished', endedOn: `${year - 1}-06-10` },
      { title: 'Old Row 2', status: 'finished', endedOn: `${year - 1}-06-09` },
      { title: 'Old Row 3', status: 'finished', endedOn: `${year - 1}-06-08` },
    ])
    await goto(page, '/library')
    await expect(page.getByTestId('library.segment.finished')).toContainText('6')
    await untilStill(page)
    await page.addStyleTag({ content: ':root { --safe-area-top: 32px; --safe-area-bottom: 24px; }' })

    await clearMotionEvents(page)
    await page.getByTestId('library.segment.finished').click()
    await expect(page.getByTestId('library.year')).toHaveCount(2)
    await expect(page.getByTestId('library.yearTitle')).toHaveText([String(year), String(year - 1)])
    await expect(page.getByTestId('library.toolbarVeil')).toBeVisible()
    const heading = page.locator('[data-testid="library.finished"] h2.year').first()
    const headingBefore = await heading.boundingBox()
    await untilStill(page)
    const headingAfter = await heading.boundingBox()
    expect(headingAfter?.y).toBeCloseTo(headingBefore?.y ?? 0, 0)

    const introState = await page.evaluate(() => {
      const w = window as unknown as { __listMotion?: { events: MotionEvent[] } }
      const rows = [...document.querySelectorAll<HTMLElement>('[data-testid="library.year"] [data-entry]')].map((row) => row.getAttribute('data-entry'))
      return { rows, events: w.__listMotion?.events ?? [] }
    })
    const intro = introState.rows.map((row) => introState.events.find((event) => event.type === 'animation' && isEntryIn(event.name) && event.entry === row))
    expect(intro.every(Boolean)).toBe(true)
    // One continuous stagger across both years, capped after seven steps.
    expect(intro.map((event) => timeMs(event?.delay))).toEqual([0, 40, 80, 120, 160, 200])
    const toolbarHeight = (await page.getByTestId('library.toolbar').boundingBox())?.height ?? 0
    const headingStyle = await heading.evaluate((el) => ({ position: getComputedStyle(el).position, top: Number.parseFloat(getComputedStyle(el).top) }))
    expect(headingStyle.position).toBe('sticky')
    expect(headingStyle.top).toBeCloseTo(32 + toolbarHeight, 1)
    expect(await page.getByTestId('library.toolbarVeil').isVisible()).toBe(true)
    await shot(page, 'library-finished-years.png')

    // Another sort: no year headings, no veil, one list; no opening stagger and no surface motion.
    await clearMotionEvents(page)
    await page.getByTestId('library.view').click()
    await expect(page.getByTestId('libraryFilter')).toBeVisible()
    await untilStill(page)
    await page.getByTestId('libraryFilter.sort.title').click()
    await page.getByTestId('libraryFilter.action').click()
    await expect(page.getByTestId('libraryFilter')).toBeHidden()
    await untilStill(page)
    await expect(page.locator('[data-testid="library.finished"] h2.year')).toHaveCount(0)
    // The toolbar veil stays for the sticky tabs row (all segments), while the year headings are gone.
    await expect(page.getByTestId('library.toolbarVeil')).toBeVisible()
    await expect(page.getByTestId('library.year')).toHaveCount(1)
    await expect(page.getByTestId('library.finished').locator('[data-entry]')).toHaveCount(6)
    const sorted = await page.evaluate(() => {
      const w = window as unknown as { __listMotion?: { events: MotionEvent[]; markers: MotionMarker[] } }
      return { events: w.__listMotion?.events ?? [], markers: w.__listMotion?.markers ?? [], intro: document.querySelectorAll('[data-entry-intro]').length }
    })
    expect(sorted.events.filter((event) => isEntryIn(event.name) || isEntryOut(event.name))).toEqual([])
    expect(sorted.markers.filter((marker) => marker.attribute === 'data-entry-intro')).toEqual([])
    expect(sorted.intro).toBe(0)

    // Back to the date-read sort: the years return with their veil, still at rest (instant render, no opening replay).
    await clearMotionEvents(page)
    await page.getByTestId('library.view').click()
    await expect(page.getByTestId('libraryFilter')).toBeVisible()
    await untilStill(page)
    await page.getByTestId('libraryFilter.sort.dateRead').click()
    await page.getByTestId('libraryFilter.action').click()
    await expect(page.getByTestId('libraryFilter')).toBeHidden()
    await untilStill(page)
    await expect(page.getByTestId('library.year')).toHaveCount(2)
    await expect(page.getByTestId('library.toolbarVeil')).toBeVisible()
    const back = await page.evaluate(() => {
      const w = window as unknown as { __listMotion?: { events: MotionEvent[]; markers: MotionMarker[] } }
      return { events: w.__listMotion?.events ?? [], markers: w.__listMotion?.markers ?? [], intro: document.querySelectorAll('[data-entry-intro]').length }
    })
    expect(back.events.filter((event) => isEntryIn(event.name) || isEntryOut(event.name))).toEqual([])
    expect(back.markers.filter((marker) => marker.attribute === 'data-entry-intro')).toEqual([])
    expect(back.intro).toBe(0)
  })

  test('a pointer press on the opening list lands the stagger at once', async ({ page }) => {
    test.setTimeout(90_000)
    const member = await signedIn(page)
    await seed(member.client, Array.from({ length: 8 }, (_, index) => ({ title: `Cancel ${index}`, status: 'want_to_read' as const })))
    // Catch the first intro marker and dispatch pointerdown on the list while the stagger is running.
    await page.addInitScript(() => {
      new MutationObserver((mutations, observer) => {
        const target = mutations.find((mutation) => mutation.target instanceof Element && (mutation.target as Element).matches('[data-entry-intro]'))?.target
        if (!(target instanceof Element)) return
        observer.disconnect()
        const row = target.closest('li') ?? target
        row.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true, cancelable: true }))
      }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-entry-intro'] })
    })
    await goto(page, '/library')
    await expect(page.getByTestId('library.wantToRead')).toBeVisible()
    await expect(page.getByTestId('library.segment.want_to_read')).toContainText('8')
    await untilStill(page)
    await page.reload()
    await expect(page.getByTestId('library.wantToRead')).toBeVisible()
    await untilStill(page)
    const state = await page.evaluate(() => ({
      intro: document.querySelectorAll('[data-entry-intro]').length,
      moving: document.querySelectorAll('[data-moving]').length,
      delays: [...document.querySelectorAll<HTMLElement>('[data-entry-intro]')].map((el) => el.style.getPropertyValue('--entry-delay')),
    }))
    expect(state).toEqual({ intro: 0, moving: 0, delays: [] })
  })
  test('rows fill and scale on press; Reading cards scale without the row fill', async ({ page }) => {
    test.setTimeout(90_000)
    const member = await signedIn(page)
    await seed(member.client, [
      { title: 'Press Row', status: 'want_to_read' },
      { title: 'Press Card', status: 'reading' },
    ])
    await goto(page, '/library')
    await expect(page.getByTestId('library.segment.reading')).toContainText('1')
    await expect(page.getByTestId('library.wantToRead')).toBeVisible()
    await expect(page.getByTestId('library.wantToRead').locator(':scope > li')).toHaveCount(1)
    await untilStill(page)

    const surface = page.locator('[data-testid="library.wantToRead"] > li > .track > .surface').first()
    const link = page.getByTestId('library.wantToRead').getByTestId('library.entry').first()
    const rest = await surface.evaluate((el) => getComputedStyle(el).backgroundColor)
    const hoverable = await page.evaluate(() => matchMedia('(hover: hover)').matches)
    await link.hover()
    if (hoverable) {
      await expect.poll(async () => surface.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(rest)
    }
    const hover = await surface.evaluate((el) => getComputedStyle(el).backgroundColor)
    if (hoverable) expect(hover).not.toBe(rest)
    await page.evaluate(() => {
      const stop = (event: Event) => {
        event.stopImmediatePropagation()
        event.preventDefault()
      }
      ;(window as unknown as { __pressStop?: (event: Event) => void }).__pressStop = stop
      document.addEventListener('pointerdown', stop, true)
      document.addEventListener('click', stop, true)
    })
    const box = await link.boundingBox()
    if (!box) throw new Error('row link missing')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    const pressed = await surface.evaluate(
      async (el, restBg) => {
        const started = performance.now()
        let last = { background: getComputedStyle(el).backgroundColor, scale: getComputedStyle(el).scale }
        while (performance.now() - started < 2000) {
          const style = getComputedStyle(el)
          last = { background: style.backgroundColor, scale: style.scale }
          if (last.background !== restBg && Number.parseFloat(last.scale) < 0.999) break
          await new Promise(requestAnimationFrame)
        }
        return last
      },
      rest,
    )
    await page.mouse.up()
    await page.evaluate(() => {
      const w = window as unknown as { __pressStop?: (event: Event) => void }
      if (w.__pressStop) {
        document.removeEventListener('pointerdown', w.__pressStop, true)
        document.removeEventListener('click', w.__pressStop, true)
        delete w.__pressStop
      }
    })
    expect(pressed.background).not.toBe(rest)
    expect(Number.parseFloat(pressed.scale)).toBeLessThan(0.999)
    expect(Number.parseFloat(pressed.scale)).toBeGreaterThanOrEqual(0.99)

    await page.getByTestId('library.segment.reading').click()
    await expect(page.getByTestId('library.readingCard')).toHaveCount(1)
    await untilStill(page)
    const card = page.locator('[data-testid="library.reading"] > li > .track > .surface').first()
    const cardLink = page.getByTestId('library.reading').getByTestId('library.entry').first()
    const cardRest = await card.evaluate((el) => getComputedStyle(el).backgroundColor)
    await page.evaluate(() => {
      const stop = (event: Event) => {
        event.stopImmediatePropagation()
        event.preventDefault()
      }
      ;(window as unknown as { __pressStop?: (event: Event) => void }).__pressStop = stop
      document.addEventListener('pointerdown', stop, true)
      document.addEventListener('click', stop, true)
    })
    const cardBox = await cardLink.boundingBox()
    if (!cardBox) throw new Error('card link missing')
    await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2)
    await page.mouse.down()
    const cardPressed = await card.evaluate(async (el) => {
      const started = performance.now()
      let last = { background: getComputedStyle(el).backgroundColor, scale: getComputedStyle(el).scale }
      while (performance.now() - started < 2000) {
        const style = getComputedStyle(el)
        last = { background: style.backgroundColor, scale: style.scale }
        if (Number.parseFloat(last.scale) < 0.999) break
        await new Promise(requestAnimationFrame)
      }
      return last
    })
    await page.mouse.up()
    await page.evaluate(() => {
      const w = window as unknown as { __pressStop?: (event: Event) => void }
      if (w.__pressStop) {
        document.removeEventListener('pointerdown', w.__pressStop, true)
        document.removeEventListener('click', w.__pressStop, true)
        delete w.__pressStop
      }
    })
    expect(cardPressed.background).toBe(cardRest)
    expect(Number.parseFloat(cardPressed.scale)).toBeLessThan(0.999)
    expect(Number.parseFloat(cardPressed.scale)).toBeGreaterThanOrEqual(0.99)
  })
})

test.describe('Library list Reduce Motion', () => {
  test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', colorScheme: 'dark' })

  test('rows are at rest at once and filtering carries no stagger, travel or leftover markers', async ({ page }) => {
    test.setTimeout(90_000)
    await watchListMotion(page)
    const member = await signedIn(page)
    await seed(member.client, [
      { title: 'Reduced Short 1', status: 'want_to_read', pages: 180 },
      { title: 'Reduced Long 1', status: 'want_to_read', pages: 620 },
      { title: 'Reduced Short 2', status: 'want_to_read', pages: 190 },
      { title: 'Reduced Long 2', status: 'want_to_read', pages: 640 },
    ])
    await goto(page, '/library')
    await expect(page.getByTestId('library.wantToRead').locator(':scope > li')).toHaveCount(4)
    await untilStill(page)
    const atOpen = await page.evaluate(() => ({
      intro: document.querySelectorAll('[data-entry-intro]').length,
      moving: document.querySelectorAll('[data-moving]').length,
      rows: [...document.querySelectorAll<HTMLElement>('[data-testid="library.wantToRead"] > li')].map((row) => {
        const surfaceEl = row.querySelector('.surface')
        const style = getComputedStyle(row)
        const surface = surfaceEl ? getComputedStyle(surfaceEl) : null
        return { transition: style.transitionProperty, animation: surface?.animationName, transform: surface?.transform, opacity: surface?.opacity }
      }),
    }))
    expect(atOpen.intro).toBe(0)
    expect(atOpen.moving).toBe(0)
    for (const row of atOpen.rows) {
      expect(row.transition).toBe('none')
      expect(row.animation).toBe('none')
      expect(row.transform).toBe('none')
      expect(row.opacity).toBe('1')
    }
    expect((await motionEvents(page)).filter((event) => isEntryIn(event.name) || isEntryOut(event.name))).toEqual([])

    await clearMotionEvents(page)
    await page.getByTestId('library.view').click()
    await expect(page.getByTestId('libraryFilter')).toBeVisible()
    await settleAnimations(page)
    await page.getByTestId('libraryFilter.pagesMin').fill('500')
    await page.getByTestId('libraryFilter.action').click()
    await expect(page.getByTestId('libraryFilter')).toBeHidden()
    await untilStill(page)
    await expect(page.getByTestId('library.wantToRead').locator(':scope > li')).toHaveCount(2)
    const after = await page.evaluate(() => ({
      intro: document.querySelectorAll('[data-entry-intro]').length,
      motion: document.querySelectorAll('[data-entry-motion]').length,
      moving: document.querySelectorAll('[data-moving]').length,
    }))
    expect(after).toEqual({ intro: 0, motion: 0, moving: 0 })
    expect((await motionEvents(page)).filter((event) => isEntryIn(event.name) || isEntryOut(event.name))).toEqual([])
  })
})
