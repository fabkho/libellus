import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page } from '@playwright/test'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { test } from './fixtures'
import { expectAccessible, expectNoSideScroll, goto, recordedApple, signedIn, untilStill } from './support'
import { expectOrder, must, seedDragCollection } from './collectionsDrag'

const SHOT_DIR = process.env.COLLECTIONS_SWIPE_SHOTS
async function shot(page: Page, name: string) {
  if (!SHOT_DIR) return
  mkdirSync(SHOT_DIR, { recursive: true })
  await page.screenshot({ path: join(SHOT_DIR, name) })
}

let cleanup: (() => Promise<void>) | undefined
test.afterEach(async () => {
  if (cleanup) await cleanup()
  cleanup = undefined
})

async function seed(member: Parameters<typeof seedDragCollection>[0], titles: readonly string[]) {
  const seeded = await seedDragCollection(member, titles)
  cleanup = seeded.cleanup
  return seeded
}

const row = (page: Page, index: number) => page.getByTestId('collection.entry').nth(index)
const rail = (page: Page, index: number) => row(page, index).getByTestId('collection.rail')
const removeButton = (page: Page, index: number) => row(page, index).getByTestId('collection.remove')
const toggle = (page: Page, index: number) => row(page, index).getByTestId('collection.removeToggle')

async function trackX(page: Page, index: number): Promise<number> {
  return row(page, index).locator('.track').evaluate((el) => {
    const transform = getComputedStyle(el).transform
    return transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m41
  })
}

async function expectOpen(page: Page, index: number, open = true) {
  const target = row(page, index)
  await expect.poll(() => target.evaluate((el) => el.hasAttribute('data-open'))).toBe(open)
  if (open) {
    await expect.poll(() => trackX(page, index)).toBeCloseTo(-80, 0)
    await expect(rail(page, index)).not.toHaveAttribute('inert', '')
    await expect(rail(page, index)).not.toHaveAttribute('aria-hidden', 'true')
    await expect(removeButton(page, index)).toBeEnabled()
    await expect(removeButton(page, index)).toHaveAttribute('tabindex', '0')
  } else {
    await expect.poll(() => trackX(page, index)).toBeCloseTo(0, 0)
    await expect(rail(page, index)).toHaveAttribute('inert', '')
    await expect(rail(page, index)).toHaveAttribute('aria-hidden', 'true')
    await expect(removeButton(page, index)).toBeDisabled()
    await expect(removeButton(page, index)).toHaveAttribute('tabindex', '-1')
  }
}

async function openRows(page: Page) {
  return page.locator('[data-testid="collection.entry"][data-open]').count()
}

async function swipeRow(page: Page, index: number, distance: number, steps = 14) {
  // A focused toggle shows its pill over the row's trailing end; pointer swipes start from the rested row.
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  })
  const box = must(await row(page, index).boundingBox())
  const startX = box.x + box.width - 64
  const y = box.y + box.height / 2
  await page.mouse.move(startX, y)
  await page.mouse.down()
  await page.mouse.move(startX - distance, y, { steps })
  await page.mouse.up()
}

async function fullSwipeDistance(page: Page, index: number) {
  const box = must(await row(page, index).boundingBox())
  return Math.ceil(box.width * 0.6) + 40
}

async function activeTestId(page: Page) {
  return page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? null)
}

async function activeText(page: Page) {
  return page.evaluate(() => document.activeElement?.textContent?.trim() ?? '')
}

test.describe('Collection swipe row — mouse, focus and removal', () => {
  test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference', colorScheme: 'dark' })

  test('a short swipe reveals the Remove rail; tapping it removes the Book and moves focus to the next row', async ({ page }) => {
    const member = await signedIn(page)
    const seeded = await seed(member, ['Swipe Alpha', 'Swipe Beta', 'Swipe Gamma'])
    const [a, b, c] = seeded.titles
    await goto(page, `/collections/${seeded.collectionId}`)
    await untilStill(page)
    await expectOrder(page, seeded.titles)

    // Closed rail is inert, aria-hidden, disabled and not tabbable; the row is at rest.
    await expect(rail(page, 0)).toHaveAttribute('inert', '')
    await expect(rail(page, 0)).toHaveAttribute('aria-hidden', 'true')
    await expect(removeButton(page, 0)).toBeDisabled()
    await expect(removeButton(page, 0)).toHaveAttribute('tabindex', '-1')
    expect(await trackX(page, 0)).toBe(0)

    await swipeRow(page, 1, 120)
    await expectOpen(page, 1)
    await expect(page.getByTestId('collection.announcement')).toHaveText(en.collection.actionsOpened.replace('{title}', must(b)))
    const box = must(await removeButton(page, 1).boundingBox())
    expect(box.width).toBeGreaterThanOrEqual(44)
    expect(box.height).toBeGreaterThanOrEqual(44)
    await expect(removeButton(page, 1)).toHaveAttribute('aria-label', en.collection.removeLabel.replace('{title}', must(b)))
    await expect(removeButton(page, 1)).toContainText(en.collection.remove)
    const remove = removeButton(page, 1)
    const icon = remove.locator('svg')
    await expect(icon).toHaveCount(1)
    const iconBox = must(await icon.boundingBox())
    const labelBox = must(await remove.locator('.remove-label').boundingBox())
    expect(iconBox.width).toBeCloseTo(20, 0)
    expect(iconBox.height).toBeCloseTo(20, 0)
    expect(labelBox.y - (iconBox.y + iconBox.height)).toBeCloseTo(4, 0)
    expect(Math.abs(iconBox.x + iconBox.width / 2 - (box.x + box.width / 2))).toBeLessThanOrEqual(1)
    expect(Math.abs(labelBox.x + labelBox.width / 2 - (box.x + box.width / 2))).toBeLessThanOrEqual(1)
    await expect(page).toHaveURL(new RegExp(`/collections/${seeded.collectionId}`))

    await removeButton(page, 1).click()
    await expect(page.getByTestId('collection.entry')).toHaveCount(2)
    await expectOrder(page, [must(a), must(c)])
    await expect(page.getByTestId('collection.announcement')).toHaveText(en.collection.removedRow.replace('{title}', must(b)))
    await expect.poll(() => activeTestId(page)).toBe('collection.entryLink')
    expect(await activeText(page)).toContain(must(c))
    await expect(page).toHaveURL(new RegExp(`/collections/${seeded.collectionId}`))
    await expect(rail(page, 1)).toHaveAttribute('inert', '')
  })

  test('a full swipe past ~60% of the row width removes immediately and pulses vibration', async ({ page }) => {
    const member = await signedIn(page)
    const seeded = await seed(member, ['Full Alpha', 'Full Beta', 'Full Gamma'])
    const [a, b, c] = seeded.titles
    await goto(page, `/collections/${seeded.collectionId}`)
    await untilStill(page)
    await page.evaluate(() => {
      const calls: number[] = []
      Object.defineProperty(window, '__swipeVibrations', { value: calls, configurable: true })
      Object.defineProperty(navigator, 'vibrate', {
        configurable: true,
        value: (pattern: number) => {
          calls.push(pattern)
          return true
        },
      })
    })

    const distance = await fullSwipeDistance(page, 0)
    const box = must(await row(page, 0).boundingBox())
    const startX = box.x + box.width - 64
    const y = box.y + box.height / 2
    await page.mouse.move(startX, y)
    await page.mouse.down()
    await page.mouse.move(startX - distance, y, { steps: 16 })
    // Past the commit point the row marks itself before release.
    await expect.poll(() => row(page, 0).evaluate((el) => el.hasAttribute('data-swipe-commit'))).toBe(true)
    await expect(page.getByTestId('collection.announcement')).toHaveText(en.collection.releaseToRemove.replace('{title}', must(a)))
    await page.mouse.up()

    await expect(page.getByTestId('collection.entry')).toHaveCount(2)
    await expectOrder(page, [must(b), must(c)])
    await expect(page.getByTestId('collection.announcement')).toHaveText(en.collection.removedRow.replace('{title}', must(a)))
    expect(await page.evaluate(() => (window as unknown as { __swipeVibrations: number[] }).__swipeVibrations)).toContain(10)
    await expect(page).toHaveURL(new RegExp(`/collections/${seeded.collectionId}`))
  })

  test('one row is open at a time; tapping another row, the open row or scrolling closes without opening Book', async ({ page }) => {
    const member = await signedIn(page)
    const titles = ['Tap One', 'Tap Two', 'Tap Three', 'Tap Four', 'Tap Five', 'Tap Six', 'Tap Seven', 'Tap Eight']
    const seeded = await seed(member, titles)
    await goto(page, `/collections/${seeded.collectionId}`)
    await untilStill(page)
    const address = page.url()

    await swipeRow(page, 0, 120)
    await expectOpen(page, 0)
    await swipeRow(page, 1, 120)
    await expectOpen(page, 1)
    await expectOpen(page, 0, false)
    expect(await openRows(page)).toBe(1)

    // Tapping another row closes the open one and does not open its Book.
    await row(page, 2).getByTestId('collection.entryLink').click()
    await expect.poll(() => openRows(page)).toBe(0)
    await expectOpen(page, 1, false)
    await expect(page).toHaveURL(address)

    // Tapping the open row's surface closes it and does not open its Book.
    await swipeRow(page, 0, 120)
    await expectOpen(page, 0)
    await row(page, 0).getByTestId('collection.entryLink').click()
    await expect.poll(() => openRows(page)).toBe(0)
    await expectOpen(page, 0, false)
    await expect(page).toHaveURL(address)

    // Scrolling the page closes the open row.
    await swipeRow(page, 1, 120)
    await expectOpen(page, 1)
    await page.evaluate(() => window.scrollTo(0, 240))
    await expect.poll(() => openRows(page)).toBe(0)
    await expectOpen(page, 1, false)
  })

  test('vertical drag cancels the swipe, and grip drag closes an open row and keeps dragging', async ({ page }) => {
    const member = await signedIn(page)
    const seeded = await seed(member, ['Drag One', 'Drag Two', 'Drag Three', 'Drag Four'])
    const [a, b, c, d] = seeded.titles
    await goto(page, `/collections/${seeded.collectionId}`)
    await untilStill(page)

    // A vertical drag on the row body does not move the track or reveal the rail.
    const box = must(await row(page, 1).boundingBox())
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 40, { steps: 6 })
    await page.mouse.up()
    await expect.poll(() => trackX(page, 1)).toBe(0)
    expect(await openRows(page)).toBe(0)
    await expect(page).toHaveURL(new RegExp(`/collections/${seeded.collectionId}`))

    // Open a row, then drag another row by its grip: the open row closes and the drag still reorders.
    await swipeRow(page, 0, 120)
    await expectOpen(page, 0)
    const grip = row(page, 2).getByTestId('collection.grip')
    const gripBox = must(await grip.boundingBox())
    const firstBox = must(await row(page, 0).boundingBox())
    await page.mouse.move(gripBox.x + gripBox.width / 2, gripBox.y + gripBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(gripBox.x + gripBox.width / 2, firstBox.y + 2, { steps: 16 })
    await page.mouse.up()
    await expectOrder(page, [must(c), must(a), must(b), must(d)])
    await expectOpen(page, 0, false)
    expect(await openRows(page)).toBe(0)

    // While a row is lifted, a swipe on another row is ignored.
    const liftGrip = row(page, 1).getByTestId('collection.grip')
    const lb = must(await liftGrip.boundingBox())
    await page.mouse.move(lb.x + lb.width / 2, lb.y + lb.height / 2)
    await page.mouse.down()
    await page.mouse.move(lb.x + lb.width / 2, lb.y + lb.height / 2 + 20, { steps: 4 })
    await expect.poll(() => row(page, 1).evaluate((el) => el.classList.contains('lifted'))).toBe(true)
    await page.evaluate(() => {
      const surface = document.querySelectorAll('[data-testid="collection.entry"]')[2]?.querySelector<HTMLElement>('.surface')
      if (!surface) return
      const rect = surface.getBoundingClientRect()
      const base = {
        bubbles: true,
        cancelable: true,
        pointerId: 77,
        isPrimary: true,
        button: 0,
        buttons: 1,
        pointerType: 'touch',
        clientY: rect.y + rect.height / 2,
      }
      surface.dispatchEvent(new PointerEvent('pointerdown', { ...base, clientX: rect.x + rect.width - 60 }))
      window.dispatchEvent(new PointerEvent('pointermove', { ...base, clientX: rect.x + rect.width - 180 }))
      window.dispatchEvent(new PointerEvent('pointerup', { ...base, buttons: 0, clientX: rect.x + rect.width - 180 }))
    })
    expect(await trackX(page, 2)).toBe(0)
    expect(await openRows(page)).toBe(0)
    await page.mouse.up()
    await untilStill(page)
  })

  test('keyboard: toggle opens, Escape closes, Delete/Backspace remove, focus and announcements follow', async ({ page }) => {
    const member = await signedIn(page)
    const seeded = await seed(member, ['Key Alpha', 'Key Beta', 'Key Gamma'])
    const [a, b, c] = seeded.titles
    await goto(page, `/collections/${seeded.collectionId}`)
    await untilStill(page)

    const firstToggle = toggle(page, 0)
    await expect(firstToggle).toHaveAttribute('aria-expanded', 'false')
    const controls = await firstToggle.getAttribute('aria-controls')
    expect(controls).toBeTruthy()
    await expect(page.locator(`#${must(controls)}`)).toHaveAttribute('aria-hidden', 'true')
    await expect(firstToggle).toHaveAttribute('aria-label', en.collection.actionsLabel.replace('{title}', must(a)))
    await expect(firstToggle).toHaveAttribute('aria-keyshortcuts', 'ArrowLeft')

    await firstToggle.focus()
    await page.keyboard.press('ArrowLeft')
    await expectOpen(page, 0)
    await expect(firstToggle).toHaveAttribute('aria-expanded', 'true')
    await expect(page.locator(`#${must(controls)}`)).not.toHaveAttribute('aria-hidden', 'true')
    await expect(page.getByTestId('collection.announcement')).toHaveText(en.collection.actionsOpened.replace('{title}', must(a)))

    // Tab reaches the rail's Remove button only while open.
    await page.keyboard.press('Tab')
    await expect.poll(() => activeTestId(page)).toBe('collection.remove')
    expect(await activeText(page)).toContain(en.collection.remove)
    expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe(en.collection.removeLabel.replace('{title}', must(a)))

    await page.keyboard.press('Escape')
    await expectOpen(page, 0, false)
    await expect(firstToggle).toHaveAttribute('aria-expanded', 'false')
    await expect.poll(() => activeTestId(page)).toBe('collection.removeToggle')

    // Delete removes the open row and moves focus to the next row's link.
    await page.keyboard.press('ArrowLeft')
    await expectOpen(page, 0)
    await page.keyboard.press('Delete')
    await expect(page.getByTestId('collection.entry')).toHaveCount(2)
    await expectOrder(page, [must(b), must(c)])
    await expect(page.getByTestId('collection.announcement')).toHaveText(en.collection.removedRow.replace('{title}', must(a)))
    await expect.poll(() => activeTestId(page)).toBe('collection.entryLink')
    expect(await activeText(page)).toContain(must(b))

    // Backspace removes another; removing the last row falls back to Add and shows the empty state.
    await toggle(page, 0).focus()
    await page.keyboard.press('ArrowLeft')
    await expectOpen(page, 0)
    await page.keyboard.press('Backspace')
    await expect(page.getByTestId('collection.entry')).toHaveCount(1)
    await expectOrder(page, [must(c)])
    await toggle(page, 0).focus()
    await page.keyboard.press('ArrowLeft')
    await expectOpen(page, 0)
    await page.keyboard.press('Delete')
    await expect(page.getByTestId('collection.entry')).toHaveCount(0)
    await expect(page.getByTestId('collection.emptyTitle')).toBeVisible()
    await expect.poll(() => activeTestId(page)).toBe('collection.add')
  })

  test('Enter/Space toggle the rail and clicking the open rail with the mouse does not re-open after close', async ({ page }) => {
    const member = await signedIn(page)
    const seeded = await seed(member, ['Enter Alpha', 'Enter Beta'])
    await goto(page, `/collections/${seeded.collectionId}`)
    await untilStill(page)
    const t = toggle(page, 0)
    await t.focus()
    await page.keyboard.press('Enter')
    await expectOpen(page, 0)
    await page.keyboard.press('Enter')
    await expectOpen(page, 0, false)
    await page.keyboard.press('Space')
    await expectOpen(page, 0)
    await page.keyboard.press('ArrowRight')
    await expectOpen(page, 0, false)
  })

  test('sorted view allows swipe removal while the sort stays on', async ({ page }) => {
    const member = await signedIn(page)
    // Seeded in reverse alphabetical order; Title sort puts them A to Z.
    const seeded = await seed(member, ['Sorted Charlie', 'Sorted Alpha', 'Sorted Bravo'])
    const [charlie, alpha, bravo] = seeded.titles
    await goto(page, `/collections/${seeded.collectionId}`)
    await untilStill(page)
    await page.getByTestId('collection.sort').click()
    await expect(page.getByTestId('collectionSort')).toBeVisible()
    await untilStill(page)
    await page.getByTestId('collectionSort.title').click()
    await expect(page.getByTestId('collectionSort')).toBeHidden()
    await untilStill(page)
    await expectOrder(page, [must(alpha), must(bravo), must(charlie)])
    await expect(page.getByTestId('collection.grip')).toHaveCount(0)
    await expect(page.getByTestId('collection.sortedHint')).toBeVisible()

    await swipeRow(page, 1, 120)
    await expectOpen(page, 1)
    await expect(row(page, 1)).toContainText(must(bravo))
    await removeButton(page, 1).click()
    await expectOrder(page, [must(alpha), must(charlie)])
    await expect(page.getByTestId('collection.sortedHint')).toBeVisible()
    await page.reload()
    await untilStill(page)
    // Sorted by title from the remembered sort, the removed Book is gone.
    await expectOrder(page, [must(alpha), must(charlie)])
    await expect(page.getByTestId('collection.grip')).toHaveCount(0)
    await expect(page.getByTestId('collection.sortedHint')).toBeVisible()
  })

  test('a failed removal keeps the row, shows the mapped error and can be retried', async ({ page }) => {
    const member = await signedIn(page)
    const seeded = await seed(member, ['Fail Alpha', 'Fail Beta'])
    const [a, b] = seeded.titles
    await goto(page, `/collections/${seeded.collectionId}`)
    await untilStill(page)

    await page.route('**/rest/v1/rpc/remove_from_collection', (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'boom' }),
      }),
    )
    await swipeRow(page, 0, 120)
    await expectOpen(page, 0)
    await removeButton(page, 0).click()
    const error = page.getByTestId('collection.removeError')
    await expect(error).toBeVisible()
    await expect(error).toHaveAttribute('role', 'alert')
    await expect(error).toHaveText(en.collections.error.unknown)
    // The row stays, open and retryable; nothing was removed optimistically.
    await expect(page.getByTestId('collection.entry')).toHaveCount(2)
    await expectOrder(page, [must(a), must(b)])
    await expectOpen(page, 0)

    // A full swipe that fails returns to the open rail instead of removing.
    await toggle(page, 0).focus()
    await page.keyboard.press('Escape')
    await expectOpen(page, 0, false)
    await swipeRow(page, 0, await fullSwipeDistance(page, 0))
    await expect(page.getByTestId('collection.entry')).toHaveCount(2)
    await expectOpen(page, 0)
    await expect(error).toBeVisible()

    await page.unroute('**/rest/v1/rpc/remove_from_collection')
    await toggle(page, 0).focus()
    await page.keyboard.press('Escape')
    await expectOpen(page, 0, false)
    await swipeRow(page, 0, 120)
    await expectOpen(page, 0)
    await removeButton(page, 0).click()
    await expect(page.getByTestId('collection.entry')).toHaveCount(1)
    await expectOrder(page, [must(b)])
    await expect(error).toHaveCount(0)
  })

  test('a removed Book restored by adding it again starts closed and announces the restoration', async ({ page }) => {
    await recordedApple(page)
    const member = await signedIn(page)
    const seeded = await seed(member, ['Back Alpha', 'Back Beta'])
    const [a, b] = seeded.titles
    await goto(page, `/collections/${seeded.collectionId}`)
    await untilStill(page)

    await swipeRow(page, 0, 120)
    await expectOpen(page, 0)
    await removeButton(page, 0).click()
    await expect(page.getByTestId('collection.entry')).toHaveCount(1)
    await expectOrder(page, [must(b)])
    await expect(page.getByTestId('collection.announcement')).toHaveText(en.collection.removedRow.replace('{title}', must(a)))

    await page.getByTestId('collection.add').click()
    await expect(page.getByTestId('search.query')).toBeVisible()
    await page.getByTestId('search.query').fill(must(a))
    const result = page.getByTestId('search.result').filter({ hasText: must(a) }).first()
    await expect(result).toBeVisible()
    await untilStill(page)
    await page.waitForLoadState('networkidle')
    await expect(page.getByTestId('search.add')).toHaveCount(1)
    await expect(page.getByTestId('search.add')).toBeEnabled()
    await page.getByTestId('search.add').evaluate((el) => (el as HTMLElement).click())
    await expect(page.getByTestId('collection.entry')).toHaveCount(2)
    await untilStill(page)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('search.overlay')).toBeHidden()

    const restored = page.getByTestId('collection.entry').filter({ hasText: must(a) })
    await expect(restored).toHaveCount(1)
    await expect.poll(() => restored.evaluate((el) => el.hasAttribute('data-open'))).toBe(false)
    await expect.poll(() => restored.locator('.track').evaluate((el) => {
      const transform = getComputedStyle(el).transform
      return transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m41
    })).toBe(0)
    await expect(page.getByTestId('collection.announcement')).toHaveText(en.collection.restoredRow.replace('{title}', must(a)))
  })
})

test.describe('Collection swipe row — widths, themes, Reduce Motion and a11y', () => {
  test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference', colorScheme: 'dark' })

  test('screen widths 320/360/390 have no side scroll with the rail open; Light/Dark work and axe passes', async ({ page }) => {
    const member = await signedIn(page)
    const titles = [
      'A Long Title That Wraps Across The Row On A Narrow Phone For Swipe',
      'Short Swipe',
      'Another Reasonably Long Title For The Rail',
    ]
    const seeded = await seed(member, titles)
    await goto(page, `/collections/${seeded.collectionId}`)
    await untilStill(page)

    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 800 })
      await untilStill(page)
      await expectNoSideScroll(page, `the Collection at ${width} px before swipe`)
      await swipeRow(page, 0, 120)
      await expectOpen(page, 0)
      await expectNoSideScroll(page, `the Collection with the rail open at ${width} px`)
      const box = must(await removeButton(page, 0).boundingBox())
      expect(box.width).toBeGreaterThanOrEqual(44)
      expect(box.height).toBeGreaterThanOrEqual(44)
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5)
      await shot(page, `collection-swipe-${width}-open.png`)
      await toggle(page, 0).focus()
      await page.keyboard.press('Escape')
      await expectOpen(page, 0, false)
    }

    await page.setViewportSize({ width: 390, height: 844 })
    await untilStill(page)
    await swipeRow(page, 0, 120)
    await expectOpen(page, 0)
    await expect(removeButton(page, 0)).toBeVisible()
    await expect(rail(page, 0)).toBeVisible()
    await expect(page.getByTestId('collection.announcement')).toHaveAttribute('aria-live', 'polite')
    await expect(page.getByTestId('collection.entries')).toHaveRole('list')
    await expect(page.getByTestId('collection.entryLink')).toHaveCount(3)
    await expectAccessible(page, 'Collection with a swipe rail open')
    await shot(page, 'collection-swipe-390-dark.png')
    await page.emulateMedia({ colorScheme: 'light' })
    await shot(page, 'collection-swipe-390-light.png')
    await expectAccessible(page, 'Collection with a swipe rail open in light')
    await page.emulateMedia({ colorScheme: 'dark' })
  })

  test.describe('Reduce Motion', () => {
    test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', colorScheme: 'dark' })

    test('swipe opens and closes with no settle animation and full swipe removes immediately', async ({ page }) => {
      await page.addInitScript(() => {
        const w = window as unknown as { __swipeTransitions?: string[] }
        w.__swipeTransitions = []
        document.addEventListener(
          'transitionrun',
          (event) => {
            const target = event.target instanceof Element ? event.target.closest('.track, .rail, .remove-action') : null
            if (target) w.__swipeTransitions?.push((event as TransitionEvent).propertyName)
          },
          true,
        )
      })
      const member = await signedIn(page)
      const seeded = await seed(member, ['Still Alpha', 'Still Beta', 'Still Gamma'])
      const [a, b, c] = seeded.titles
      await goto(page, `/collections/${seeded.collectionId}`)
      await untilStill(page)

      await swipeRow(page, 0, 120)
      await expectOpen(page, 0)
      const transition = await row(page, 0).locator('.track').evaluate((el) => {
        const style = getComputedStyle(el)
        return { property: style.transitionProperty, duration: style.transitionDuration }
      })
      expect(transition.property).toContain('none')
      expect(Number.parseFloat(transition.duration)).toBeLessThanOrEqual(0.001)
      // Keyboard open/close is instant too (no transition events).
      await toggle(page, 0).focus()
      await page.keyboard.press('Escape')
      await expectOpen(page, 0, false)
      await toggle(page, 0).focus()
      await page.keyboard.press('ArrowLeft')
      await expectOpen(page, 0)
      expect(await page.evaluate(() => (window as unknown as { __swipeTransitions: string[] }).__swipeTransitions)).toEqual([])
      await page.keyboard.press('Escape')
      await expectOpen(page, 0, false)

      await swipeRow(page, 0, await fullSwipeDistance(page, 0))
      await expect(page.getByTestId('collection.entry')).toHaveCount(2)
      await expectOrder(page, [must(b), must(c)])
      await expect(page.getByTestId('collection.announcement')).toHaveText(en.collection.removedRow.replace('{title}', must(a)))
    })
  })
})
