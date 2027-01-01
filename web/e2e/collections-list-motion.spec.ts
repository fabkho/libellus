import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page } from '@playwright/test'
import { createLibrary } from '../app/data/library'
import { catalogueEdition } from '../tests/support/buddy'
import { test } from './fixtures'
import { recordedShelf } from './shelfOwner'
import { expectAccessible, expectNoSideScroll, goto, recordedApple, signedIn, signedInAsOwner, untilStill } from './support'
import { expectOrder, must, seedDragCollection } from './collectionsDrag'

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
}

const SHOT_DIR = process.env.COLLECTIONS_LIST_MOTION_SHOTS
async function shot(page: Page, name: string) {
  if (!SHOT_DIR) return
  mkdirSync(SHOT_DIR, { recursive: true })
  await page.screenshot({ path: join(SHOT_DIR, name) })
}

/**
 * Records the row list's motion without relying on animation/transition events arriving before
 * a slow frame paints: a MutationObserver snapshots the resolved CSSAnimation/CSSTransition
 * objects (timing and keyframes) the moment a row gains an intro or enter/leave marker. Linux
 * WebKit can starve frames for seconds, so `animationstart`/`transitionrun` may never fire
 * before a leaving row is removed, while `getAnimations()` already reports the applied motion.
 */
async function watchListMotion(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __listMotion?: { events: MotionEvent[]; markers: MotionMarker[] } }
    if (w.__listMotion) return
    const state = { events: [] as MotionEvent[], markers: [] as MotionMarker[] }
    w.__listMotion = state
    const root = () => document.querySelector('[data-testid="collection.entries"]')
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
        if (!target.hasAttribute(attribute)) continue
        state.markers.push({
          attribute,
          value: target.getAttribute(attribute) ?? '',
          entry: entryOf(target),
          inert: target.hasAttribute('inert'),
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
  return page.evaluate(() => {
    const w = window as unknown as { __listMotion?: { events: MotionEvent[] } }
    return w.__listMotion?.events ?? []
  })
}

async function motionMarkers(page: Page): Promise<MotionMarker[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __listMotion?: { markers: MotionMarker[] } }
    return w.__listMotion?.markers ?? []
  })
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

test.describe('Collection list motion', () => {
  test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference', colorScheme: 'dark' })

  test('rows enter with a gentle capped stagger once, and the row presses softly', async ({ page }) => {
    test.setTimeout(120_000)
    await watchListMotion(page)
    const member = await signedIn(page)
    const titles = [
      'Short',
      'A Longer Title That Wraps',
      'Tiny',
      'A Very Long Title That Wraps Across More Than One Line On A Narrow Phone',
      'Medium',
      'Second Shelf',
      'Third Shelf With Another Long Title To Check Wrapping',
      'Fourth Shelf',
      'Fifth Shelf',
      'Sixth Shelf',
    ]
    const seeded = await seedDragCollection(member, titles)
    cleanup = seeded.cleanup
    await goto(page, `/collections/${seeded.collectionId}`)
    await expect(page.getByTestId('collection.title')).toBeVisible()
    await expect(page.getByTestId('collection.entry')).toHaveCount(titles.length)
    await untilStill(page)

    const state = await page.evaluate(() => {
      const w = window as unknown as { __listMotion?: { events: MotionEvent[] } }
      const rows = [...document.querySelectorAll<HTMLElement>('[data-testid="collection.entries"] > li')].map((row) => ({
        id: row.getAttribute('data-entry'),
        entry: row.getAttribute('data-entry'),
      }))
      return {
        rows,
        events: w.__listMotion?.events ?? [],
        introLeft: document.querySelectorAll('[data-entry-intro]').length,
        movingLeft: document.querySelectorAll('[data-moving]').length,
      }
    })
    expect(state.introLeft).toBe(0)
    expect(state.movingLeft).toBe(0)
    const intro = state.rows.map((row) => state.events.find((event) => event.type === 'animation' && isEntryIn(event.name) && event.entry === row.id))
    expect(intro.every(Boolean), 'every row enters with entry-in').toBe(true)
    const delays = intro.map((event) => timeMs(event?.delay))
    expect(delays[0]).toBe(0)
    expect(delays[1]).toBeGreaterThan(0)
    for (let index = 1; index < delays.length; index++) expect(delays[index]).toBeGreaterThanOrEqual(must(delays[index - 1]))
    // The stagger caps after seven steps: the eighth and later rows land together.
    expect(delays[7]).toBe(delays[8])
    expect(delays[8]).toBe(delays[9])
    expect(delays[7]).toBeLessThanOrEqual(300)
    expect(timeMs(intro[0]?.duration)).toBeGreaterThanOrEqual(200)
    expect(intro[0]?.transform).not.toBe('none')
    expect(Number(intro[0]?.opacity)).toBeLessThan(1)
    await shot(page, 'collection-list-open-dark.png')

    // The entrance is one-shot: the settled row has no animation residue and a later sort does not replay it.
    const settled = await page.getByTestId('collection.entry').first().locator('.surface').evaluate((el) => {
      const style = getComputedStyle(el)
      return { transform: style.transform, opacity: style.opacity, animation: style.animationName }
    })
    expect(settled).toEqual({ transform: 'none', opacity: '1', animation: 'none' })

    // Hover and press feedback (a capture listener keeps the mouse press from navigating, so :active can be read).
    const row = page.getByTestId('collection.entry').first()
    const surface = row.locator('.surface')
    const link = row.getByTestId('collection.entryLink')
    const rest = await surface.evaluate((el) => getComputedStyle(el).backgroundColor)
    const hoverable = await page.evaluate(() => matchMedia('(hover: hover)').matches)
    await link.hover()
    if (hoverable) {
      await expect.poll(async () => surface.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(rest)
    }
    const hover = await surface.evaluate((el) => getComputedStyle(el).backgroundColor)
    if (hoverable) expect(hover).not.toBe(rest)

    await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('[data-testid="collection.entryLink"]')
      if (!el) throw new Error('row link missing')
      el.addEventListener('pointerdown', (event) => event.stopImmediatePropagation(), { capture: true })
      el.addEventListener('click', (event) => event.preventDefault(), { capture: true })
    })
    const box = must(await link.boundingBox())
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    const pressed = await page.evaluate(
      (restBackground) =>
        new Promise<{ background: string; scale: string; active: boolean }>((resolve) => {
          const surface = document.querySelector<HTMLElement>('[data-testid="collection.entry"] .surface')
          if (!surface) throw new Error('row surface missing')
          const started = performance.now()
          const sample = () => {
            const style = getComputedStyle(surface)
            const active = surface.matches(':has(> .book:active)')
            const scale = Number.parseFloat(style.scale)
            if (active && style.backgroundColor !== restBackground && !Number.isNaN(scale) && scale < 0.999) {
              resolve({ background: style.backgroundColor, scale: style.scale, active })
            } else if (performance.now() - started > 2000) {
              resolve({ background: style.backgroundColor, scale: style.scale, active })
            } else {
              requestAnimationFrame(sample)
            }
          }
          sample()
        }),
      rest,
    )
    await page.mouse.up()
    expect(pressed.active).toBe(true)
    expect(pressed.background).not.toBe(rest)
    if (hoverable) expect(pressed.background).not.toBe(hover)
    expect(Number.parseFloat(pressed.scale)).toBeLessThan(0.999)
    expect(Number.parseFloat(pressed.scale)).toBeGreaterThanOrEqual(0.99)
  })

  test('a sort swaps at once, without move, entrance or exit motion', async ({ page }) => {
    test.setTimeout(90_000)
    await watchListMotion(page)
    const member = await signedIn(page)
    const titles = ['Zebra Tales', 'Alpha Story', 'Middle Ground']
    const seeded = await seedDragCollection(member, titles)
    cleanup = seeded.cleanup
    await goto(page, `/collections/${seeded.collectionId}`)
    await expect(page.getByTestId('collection.entry')).toHaveCount(titles.length)
    await untilStill(page)
    await clearMotionEvents(page)

    await page.getByTestId('collection.sort').click()
    await expect(page.getByTestId('collectionSort')).toBeVisible()
    await untilStill(page)
    await page.getByTestId('collectionSort.title').click()
    await expect(page.getByTestId('collectionSort')).toBeHidden()
    await untilStill(page)
    await expectOrder(page, [must(seeded.titles[1]), must(seeded.titles[2]), must(seeded.titles[0])])
    const sorted = await page.evaluate(() => {
      const w = window as unknown as { __listMotion?: { events: MotionEvent[] } }
      return {
        events: w.__listMotion?.events ?? [],
        intro: document.querySelectorAll('[data-entry-intro]').length,
        motion: document.querySelectorAll('[data-entry-motion]').length,
        moving: document.querySelectorAll('[data-testid="collection.entries"] [data-moving]').length,
        transforms: [...document.querySelectorAll<HTMLElement>('[data-testid="collection.entries"] .surface')].map((el) => getComputedStyle(el).transform),
      }
    })
    expect(sorted.events.filter((event) => isEntryIn(event.name) || isEntryOut(event.name) || event.name === 'transform')).toEqual([])
    expect(sorted.intro).toBe(0)
    expect(sorted.motion).toBe(0)
    expect(sorted.moving).toBe(0)
    expect(sorted.transforms).toEqual(['none', 'none', 'none'])

    // Sorting back to her order is instant too.
    await clearMotionEvents(page)
    await page.getByTestId('collection.sort').click()
    await expect(page.getByTestId('collectionSort')).toBeVisible()
    await untilStill(page)
    await page.getByTestId('collectionSort.order').click()
    await expect(page.getByTestId('collectionSort')).toBeHidden()
    await untilStill(page)
    await expectOrder(page, seeded.titles)
    expect((await motionEvents(page)).filter((event) => isEntryIn(event.name) || isEntryOut(event.name) || event.name === 'transform')).toEqual([])
  })

  test('adding from Collection search and removing from the Book picker open and close rooms; a re-add enters again', async ({ page }) => {
    test.setTimeout(120_000)
    await recordedShelf(page)
    await recordedApple(page)
    await watchListMotion(page)
    const owner = await signedInAsOwner(page)
    const titles = ['Drag order One', 'Drag order Two', 'Drag order Three']
    const seeded = await seedDragCollection(owner, titles)
    cleanup = seeded.cleanup
    const library = createLibrary(owner.client)
    const extra = await library.addToLibrary(catalogueEdition('Added Later'))
    if (extra.error || !extra.data) throw new Error(`Book fixture failed: ${String(extra.error)}`)
    const extraEntry = extra.data
    const addCleanup = async () => {
      await library.removeFromLibrary(extraEntry.id).catch(() => undefined)
      await seeded.cleanup()
    }
    cleanup = addCleanup

    await goto(page, `/collections/${seeded.collectionId}`)
    await expect(page.getByTestId('collection.entry')).toHaveCount(titles.length)
    await untilStill(page)
    await clearMotionEvents(page)

    // Add through the Collection's + → search aimed at it. The room opens behind the palette.
    await page.getByTestId('collection.add').click()
    await expect(page.getByTestId('search.query')).toBeVisible()
    await page.getByTestId('search.query').fill(extraEntry.book.title)
    const result = page.getByTestId('search.result').filter({ hasText: extraEntry.book.title }).first()
    await expect(result).toBeVisible()
    await settleAnimations(page)
    await expect(page.getByTestId('search.add')).toHaveCount(1)
    await page.getByTestId('search.add').click()
    await expect(page.getByTestId('collection.entry')).toHaveCount(titles.length + 1)
    await untilStill(page)
    const added = await motionEvents(page)
    expect(added.some((event) => event.type === 'animation' && isEntryIn(event.name) && event.entry === extraEntry.id)).toBe(true)
    expect(added.some((event) => event.type === 'transition' && event.name === 'height' && event.entry === extraEntry.id)).toBe(true)
    expect(added.filter((event) => event.type === 'animation' && isEntryIn(event.name) && event.entry !== extraEntry.id)).toEqual([])
    expect(
      await page
        .getByTestId('collection.entry')
        .last()
        .evaluate((el) => {
          const surface = el.querySelector('.surface')
          if (!surface) throw new Error('row surface missing')
          return getComputedStyle(surface).transform
        }),
    ).toBe('none')

    await page.keyboard.press('Escape')
    await expect(page.getByTestId('search.overlay')).toBeHidden()
    await untilStill(page)
    await expectOrder(page, [...seeded.titles, extraEntry.book.title])

    // Remove through the Book sheet's Collections picker, over the Collection page it is on.
    await page.getByTestId('collection.entryLink').last().click()
    await expect(page.getByTestId('book.sheet')).toBeVisible()
    await untilStill(page)
    await page.getByTestId('book.addToCollection').click()
    await expect(page.getByTestId('picker')).toBeVisible()
    await untilStill(page)
    await clearMotionEvents(page)
    const collectionRow = page.getByTestId('picker.collection').filter({ hasText: 'Drag order' })
    await expect(collectionRow).toBeVisible()
    await collectionRow.click()
    await expect(page.getByTestId('collection.entry')).toHaveCount(titles.length)
    await untilStill(page)
    const removed = await motionEvents(page)
    const removedMarkers = await motionMarkers(page)
    const removedId = await page.evaluate(() => {
      const ids = [...document.querySelectorAll<HTMLElement>('[data-testid="collection.entries"] > li')].map((li) => li.getAttribute('data-entry'))
      return ids
    })
    expect(removedId).toHaveLength(titles.length)
    expect(removedMarkers.some((marker) => marker.attribute === 'data-entry-motion' && marker.value === 'leave' && marker.entry === extraEntry.id && marker.inert)).toBe(true)
    expect(removed.some((event) => event.type === 'animation' && isEntryOut(event.name) && event.entry === extraEntry.id)).toBe(true)
    expect(removed.some((event) => event.type === 'transition' && event.name === 'height' && event.entry === extraEntry.id)).toBe(true)
    expect(removed.some((event) => event.type === 'animation' && isEntryOut(event.name) && event.endTransform && event.endTransform !== 'none')).toBe(true)
    await page.getByTestId('picker.cancel').click()
    await expect(page.getByTestId('picker')).toBeHidden()
    await page.getByTestId('book.sheet.close').click()
    await expect(page.getByTestId('book.sheet')).toHaveCount(0)
    await untilStill(page)
    await expectOrder(page, seeded.titles)

    // Re-adding the same Book (the path a future Undo restore takes) opens its room again.
    await clearMotionEvents(page)
    await page.getByTestId('collection.add').click()
    await expect(page.getByTestId('search.query')).toBeVisible()
    await page.getByTestId('search.query').fill(extraEntry.book.title)
    const again = page.getByTestId('search.result').filter({ hasText: extraEntry.book.title }).first()
    await expect(again).toBeVisible()
    await settleAnimations(page)
    await expect(page.getByTestId('search.add')).toHaveCount(1)
    await page.getByTestId('search.add').click()
    await expect(page.getByTestId('collection.entry')).toHaveCount(titles.length + 1)
    await untilStill(page)
    const restored = await motionEvents(page)
    expect(restored.some((event) => event.type === 'animation' && isEntryIn(event.name) && event.entry === extraEntry.id)).toBe(true)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('search.overlay')).toBeHidden()
  })
})

test.describe('Collection list Reduce Motion', () => {
  test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', colorScheme: 'dark' })

  test('rows are at rest at once and add/remove carry no travel, stagger or leftover markers', async ({ page }) => {
    test.setTimeout(120_000)
    await recordedApple(page)
    await watchListMotion(page)
    const member = await signedIn(page)
    const titles = ['Short', 'A Longer Title That Wraps', 'Tiny']
    const seeded = await seedDragCollection(member, titles)
    cleanup = seeded.cleanup
    const library = createLibrary(member.client)
    const extra = await library.addToLibrary(catalogueEdition('Reduced Motion Add'))
    if (extra.error || !extra.data) throw new Error(`Book fixture failed: ${String(extra.error)}`)
    cleanup = async () => {
      await library.removeFromLibrary(extra.data.id).catch(() => undefined)
      await seeded.cleanup()
    }
    await goto(page, `/collections/${seeded.collectionId}`)
    await expect(page.getByTestId('collection.entry')).toHaveCount(titles.length)
    const atOpen = await page.evaluate(() => ({
      intro: document.querySelectorAll('[data-entry-intro]').length,
      moving: document.querySelectorAll('[data-moving]').length,
      rows: [...document.querySelectorAll<HTMLElement>('[data-testid="collection.entries"] > li')].map((row) => {
        const style = getComputedStyle(row)
        const surfaceEl = row.querySelector('.surface')
        if (!surfaceEl) throw new Error('row surface missing')
        const surface = getComputedStyle(surfaceEl)
        return { transition: style.transitionProperty, animation: surface.animationName, transform: surface.transform, opacity: surface.opacity }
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
    await untilStill(page)
    await expectOrder(page, seeded.titles)

    await clearMotionEvents(page)
    await page.getByTestId('collection.add').click()
    await expect(page.getByTestId('search.query')).toBeVisible()
    await page.getByTestId('search.query').fill(extra.data.book.title)
    const result = page.getByTestId('search.result').filter({ hasText: extra.data.book.title }).first()
    await expect(result).toBeVisible()
    await expect(page.getByTestId('search.add')).toHaveCount(1)
    await page.getByTestId('search.add').click()
    await expect(page.getByTestId('collection.entry')).toHaveCount(titles.length + 1)
    await untilStill(page)
    expect((await motionEvents(page)).filter((event) => isEntryIn(event.name) || isEntryOut(event.name))).toEqual([])
    const afterAdd = await page.evaluate(() => ({
      intro: document.querySelectorAll('[data-entry-intro]').length,
      motion: document.querySelectorAll('[data-entry-motion]').length,
    }))
    expect(afterAdd.intro).toBe(0)
    expect(afterAdd.motion).toBe(0)
  })
})

test.describe('Collection list at 320 px', () => {
  test.use({ viewport: { width: 320, height: 700 }, reducedMotion: 'no-preference', colorScheme: 'light' })

  test('long titles, many rows and the entrance stay inside the screen with no side scroll', async ({ page }) => {
    test.setTimeout(120_000)
    const member = await signedIn(page)
    const titles = Array.from(
      { length: 12 },
      (_, i) => `Shelf ${i + 1}${i % 3 === 0 ? ' With A Title Long Enough To Wrap Across Several Lines On A Narrow Phone' : ''}`,
    )
    const seeded = await seedDragCollection(member, titles)
    cleanup = seeded.cleanup
    await goto(page, `/collections/${seeded.collectionId}`)
    await expect(page.getByTestId('collection.entry')).toHaveCount(titles.length)
    await expectNoSideScroll(page, 'the Collection list entering at 320 px')
    await untilStill(page)
    await expectNoSideScroll(page, 'the Collection list at 320 px')
    const boxes = await page.locator('[data-testid="collection.entry"]').evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().width))
    for (const width of boxes) expect(width).toBeLessThanOrEqual(320)
    await shot(page, 'collection-list-320-light.png')
    await page.getByTestId('collection.entry').first().hover()
    await expectNoSideScroll(page, 'the Collection list after a row hover at 320 px')
  })
})

test.describe('Collection list accessibility and light/dark', () => {
  test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference', colorScheme: 'dark' })

  test('the Collection list passes axe in both rooms and renders in light and dark', async ({ page }) => {
    test.setTimeout(120_000)
    const member = await signedIn(page)
    const titles = ['Short', 'A Longer Title That Wraps', 'Tiny']
    const seeded = await seedDragCollection(member, titles)
    cleanup = seeded.cleanup
    await goto(page, `/collections/${seeded.collectionId}`)
    await expect(page.getByTestId('collection.entry')).toHaveCount(titles.length)
    await untilStill(page)
    await expectAccessible(page, 'the Collection list')
    await page.emulateMedia({ colorScheme: 'light' })
    await shot(page, 'collection-list-light.png')
    await page.emulateMedia({ colorScheme: 'dark' })
    await shot(page, 'collection-list-dark.png')
    // The live region, list and row links stay real accessible elements.
    await expect(page.getByTestId('collection.entries')).toHaveRole('list')
    await expect(page.getByTestId('collection.entry')).toHaveCount(titles.length)
    await expect(page.getByTestId('collection.entryLink')).toHaveCount(titles.length)
    await expect(page.getByTestId('collection.announcement')).toHaveAttribute('aria-live', 'polite')
  })
})
