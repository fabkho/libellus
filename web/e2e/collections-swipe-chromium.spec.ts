import { expect, type Page } from '@playwright/test'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { createCollections } from '../app/data/collections'
import { test } from './fixtures'
import { keepShell } from './offlineShell'
import { goto, signedIn, untilStill } from './support'
import { expectOrder, must, seedDragCollection } from './collectionsDrag'

test.use({
  browserName: 'chromium',
  viewport: { width: 390, height: 844 },
  reducedMotion: 'no-preference',
  launchOptions: { args: ['--disable-features=LocalNetworkAccessChecks'] },
})

let cleanup: (() => Promise<void>) | undefined
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  if (cleanup) await cleanup()
  cleanup = undefined
})

const row = (page: Page, index: number) => page.getByTestId('collection.entry').nth(index)

async function trackX(page: Page, index: number) {
  return row(page, index).locator('.track').evaluate((el) => {
    const transform = getComputedStyle(el).transform
    return transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m41
  })
}

async function touchSwipe(page: Page, cdp: Awaited<ReturnType<Page['context']>['newCDPSession']>, index: number, distance: number) {
  const box = must(await row(page, index).boundingBox())
  const startX = box.x + box.width - 64
  const y = box.y + box.height / 2
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: startX, y, id: 1 }] })
  for (let step = 1; step <= 12; step++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: startX - (distance * step) / 12, y, id: 1 }],
    })
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

test('touch pointer swipes a row open and taps the Remove rail; a vertical touch drag scrolls and cancels', async ({ page, context }) => {
  test.setTimeout(120_000)
  const member = await signedIn(page)
  const seeded = await seedDragCollection(member, ['Touch One', 'Touch Two', 'Touch Three', 'Touch Four', 'Touch Five', 'Touch Six', 'Touch Seven', 'Touch Eight'])
  cleanup = seeded.cleanup
  const { collectionId, titles } = seeded
  await goto(page, `/collections/${collectionId}`)
  await untilStill(page)
  const cdp = await context.newCDPSession(page)
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })

  await touchSwipe(page, cdp, 1, 130)
  await expect.poll(() => row(page, 1).evaluate((el) => el.hasAttribute('data-open'))).toBe(true)
  await expect.poll(() => trackX(page, 1)).toBeCloseTo(-80, 0)
  await expect(page.getByTestId('collection.announcement')).toHaveText(en.collection.actionsOpened.replace('{title}', must(titles[1])))
  const remove = row(page, 1).getByTestId('collection.remove')
  await expect(remove).toBeEnabled()
  const removeBox = must(await remove.boundingBox())
  expect(removeBox.width).toBeGreaterThanOrEqual(44)
  expect(removeBox.height).toBeGreaterThanOrEqual(44)
  await page.touchscreen.tap(removeBox.x + removeBox.width / 2, removeBox.y + removeBox.height / 2)
  await expect(page.getByTestId('collection.entry')).toHaveCount(7)
  await expectOrder(page, [must(titles[0]), must(titles[2]), must(titles[3]), must(titles[4]), must(titles[5]), must(titles[6]), must(titles[7])])
  await expect(page.getByTestId('collection.announcement')).toHaveText(en.collection.removedRow.replace('{title}', must(titles[1])))

  // Open a row with touch, then scroll the page by dragging vertically on another row: the swipe stays closed and the open row closes.
  await touchSwipe(page, cdp, 0, 130)
  await expect.poll(() => row(page, 0).evaluate((el) => el.hasAttribute('data-open'))).toBe(true)
  await expect.poll(() => trackX(page, 0)).toBeCloseTo(-80, 0)
  const scrollBox = must(await row(page, 4).boundingBox())
  const scrollX = scrollBox.x + scrollBox.width / 2
  const scrollY = scrollBox.y + scrollBox.height / 2
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: scrollX, y: scrollY, id: 2 }] })
  for (let step = 1; step <= 12; step++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: scrollX, y: scrollY - step * 10, id: 2 }],
    })
    await page.waitForTimeout(8)
  }
  await expect.poll(() => trackX(page, 4)).toBe(0)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
  await expect.poll(() => page.locator('[data-testid="collection.entry"][data-open]').count()).toBe(0)
  await expect.poll(() => trackX(page, 0)).toBeCloseTo(0, 0)
})

test('holding another row to lift closes the open swipe and still drags', async ({ page, context }) => {
  test.setTimeout(120_000)
  const member = await signedIn(page)
  const seeded = await seedDragCollection(member, ['Hold One', 'Hold Two', 'Hold Three'])
  cleanup = seeded.cleanup
  const { collectionId, titles } = seeded
  const [a, b, c] = titles
  await goto(page, `/collections/${collectionId}`)
  await untilStill(page)
  const cdp = await context.newCDPSession(page)
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })

  await touchSwipe(page, cdp, 0, 130)
  await expect.poll(() => row(page, 0).evaluate((el) => el.hasAttribute('data-open'))).toBe(true)
  await expect.poll(() => trackX(page, 0)).toBeCloseTo(-80, 0)

  const holdBox = must(await row(page, 1).boundingBox())
  const holdX = holdBox.x + holdBox.width / 2
  const holdY = holdBox.y + holdBox.height / 2
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: holdX, y: holdY, id: 3 }] })
  await expect.poll(() => row(page, 1).evaluate((el) => el.classList.contains('lifted')), { timeout: 3000 }).toBe(true)
  await expect.poll(() => page.locator('[data-testid="collection.entry"][data-open]').count()).toBe(0)
  await expect.poll(() => trackX(page, 0)).toBeCloseTo(0, 0)

  const targetBox = must(await row(page, 0).boundingBox())
  const targetY = targetBox.y + 2
  for (let step = 1; step <= 12; step++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: holdX, y: holdY + ((targetY - holdY) * step) / 12, id: 3 }],
    })
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expectOrder(page, [must(b), must(a), must(c)])
  await untilStill(page)
})

test('offline swipe removal waits in the outbox and syncs when back online', async ({ page, baseURL }) => {
  test.setTimeout(120_000)
  const network = await keepShell(page, must(baseURL))
  const member = await signedIn(page)
  const seeded = await seedDragCollection(member, ['Off One', 'Off Two', 'Off Three'])
  cleanup = seeded.cleanup
  const { collectionId, titles } = seeded
  const [, b, c] = titles
  const collections = createCollections(member.client)
  await goto(page, '/collections')
  const item = page.getByTestId('collections.item').filter({ hasText: 'Drag order' })
  await expect(item).toBeVisible()
  await item.click()
  await expect(page.getByTestId('collection.title')).toHaveText('Drag order')
  await untilStill(page)
  await expectOrder(page, titles)
  const dbTitles = async () => must((await collections.get(collectionId)).data).entries.map((entry) => entry.book.title)

  await network.goOffline()
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false)

  const box = must(await row(page, 0).boundingBox())
  const startX = box.x + box.width - 64
  const y = box.y + box.height / 2
  await page.mouse.move(startX, y)
  await page.mouse.down()
  await page.mouse.move(startX - 130, y, { steps: 14 })
  await page.mouse.up()
  await expect.poll(() => row(page, 0).evaluate((el) => el.hasAttribute('data-open'))).toBe(true)
  await expect.poll(() => trackX(page, 0)).toBeCloseTo(-80, 0)
  await row(page, 0).getByTestId('collection.remove').click()
  await expect(page.getByTestId('collection.entry')).toHaveCount(2)
  await expectOrder(page, [must(b), must(c)])
  expect(await dbTitles()).toEqual(titles)

  // Home shows one queued removal; the sync sheet names it.
  await page.getByTestId('shell.tab.home').click()
  await expect(page.getByTestId('home.title')).toBeVisible()
  await expect(page.getByTestId('shell.syncLabel')).toHaveText(en.sync.chip.replace('{count}', '1'))
  await page.getByTestId('shell.sync').click()
  await expect(page.getByTestId('sync')).toBeVisible()
  await untilStill(page)
  await expect(page.getByTestId('sync.item')).toHaveCount(1)
  await expect(page.getByTestId('sync.item')).toContainText(en.sync.action.remove_from_collection)
  await expect(page.getByTestId('sync.itemAbout')).toHaveText('Drag order')
  await page.getByTestId('sync.cancel').click()
  await expect(page.getByTestId('sync')).toBeHidden()

  // Back online it syncs by itself; the database no longer has the Book on the Collection.
  await network.goOnline()
  await expect(page.getByTestId('shell.sync')).toBeHidden()
  await expect.poll(dbTitles).toEqual([must(b), must(c)])

  await page.goBack()
  await expect(page.getByTestId('collection.title')).toHaveText('Drag order')
  await expectOrder(page, [must(b), must(c)])
  // Undo restore of the exact position is owned by L3's toast (not merged on this branch); M2 store tests cover the restore path.
})
