import { expect } from '@playwright/test'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { createCollections } from '../app/data/collections'
import { createLibrary } from '../app/data/library'
import { catalogueEdition } from '../tests/support/buddy'
import { test } from './fixtures'
import { keepShell } from './offlineShell'
import { goto, signedIn, untilStill } from './support'
import { expectOrder, must, rowEdgeY, seedDragCollection } from './collectionsDrag'

test.use({
  browserName: 'chromium',
  viewport: { width: 390, height: 844 },
  launchOptions: { args: ['--disable-features=LocalNetworkAccessChecks'] },
})

let cleanup: (() => Promise<void>) | undefined

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  if (cleanup) await cleanup()
  cleanup = undefined
})

test('touch pointer drags first to last, middle to last and last to first', async ({ page, context }) => {
  const member = await signedIn(page)
  const seeded = await seedDragCollection(member, ['One', 'Two', 'Three', 'Four'])
  cleanup = seeded.cleanup
  const { collectionId, titles } = seeded
  const [a, b, c, d] = titles
  await goto(page, `/collections/${collectionId}`)
  await untilStill(page)
  await expectOrder(page, titles)
  const cdp = await context.newCDPSession(page)
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })

  const touchDrag = async (fromIndex: number, toY: number) => {
    const grip = page.getByTestId('collection.grip').nth(fromIndex)
    const box = must(await grip.boundingBox())
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] })
    for (let step = 1; step <= 12; step++) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y: y + ((toY - y) * step) / 12, id: 1 }],
      })
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }

  await touchDrag(0, await rowEdgeY(page, 3, 'bottom'))
  await expectOrder(page, [must(b), must(c), must(d), must(a)])
  await touchDrag(1, await rowEdgeY(page, 3, 'bottom'))
  await expectOrder(page, [must(b), must(d), must(a), must(c)])
  await touchDrag(3, await rowEdgeY(page, 0, 'top'))
  await expectOrder(page, [must(c), must(b), must(d), must(a)])
})

test('offline a drag waits to sync, then syncs; a stale order from offline is refused and the collection reloads', async ({ page, baseURL }) => {
  const network = await keepShell(page, must(baseURL))
  const member = await signedIn(page)
  const seeded = await seedDragCollection(member, ['One', 'Two', 'Three', 'Four'])
  const collections = createCollections(member.client)
  const library = createLibrary(member.client)
  const extraIds: string[] = []
  cleanup = async () => {
    for (const id of extraIds) await library.removeFromLibrary(id).catch(() => undefined)
    await seeded.cleanup()
  }
  const { collectionId, titles } = seeded
  const [a, b, c, d] = titles
  await goto(page, '/collections')
  const item = page.getByTestId('collections.item').filter({ hasText: 'Drag order' })
  await expect(item).toBeVisible()
  await item.click()
  await expect(page.getByTestId('collection.title')).toHaveText('Drag order')
  await untilStill(page)
  await expectOrder(page, titles)
  const dbOrder = async () => must((await collections.get(collectionId)).data).entries.map((entry) => entry.book.title)

  const dragFirstToLast = async () => {
    const grip = page.getByTestId('collection.grip').first()
    const box = must(await grip.boundingBox())
    const x = box.x + box.width / 2
    await page.mouse.move(x, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(x, await rowEdgeY(page, 3, 'bottom'), { steps: 16 })
    await page.mouse.up()
  }

  const openSync = async () => {
    await page.getByTestId('shell.sync').click()
    await expect(page.getByTestId('sync')).toBeVisible()
    await untilStill(page)
  }
  const closeSync = async () => {
    await page.getByTestId('sync.cancel').click()
    await expect(page.getByTestId('sync')).toBeHidden()
  }
  const goHome = async () => {
    await page.getByTestId('shell.tab.home').click()
    await expect(page.getByTestId('home.title')).toBeVisible()
  }

  // Offline: the move shows at once, and the database still has the old order.
  await network.goOffline()
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false)
  await dragFirstToLast()
  await expectOrder(page, [must(b), must(c), must(d), must(a)])
  expect(await dbOrder()).toEqual(titles)

  // Home's header shows the waiting chip; the sync sheet names the new order.
  await goHome()
  await expect(page.getByTestId('shell.syncLabel')).toHaveText(en.sync.chip.replace('{count}', '1'))
  await openSync()
  await expect(page.getByTestId('sync.item')).toHaveCount(1)
  await expect(page.getByTestId('sync.item')).toContainText(en.sync.action.reorder_collection)
  await expect(page.getByTestId('sync.itemAbout')).toHaveText('Drag order')
  await closeSync()

  // Online again: it syncs by itself, the chip goes, and the database has the new order.
  await network.goOnline()
  await expect(page.getByTestId('shell.sync')).toBeHidden()
  await expect.poll(dbOrder).toEqual([must(b), must(c), must(d), must(a)])
  await page.goBack()
  await expect(page.getByTestId('collection.title')).toHaveText('Drag order')
  await expectOrder(page, [must(b), must(c), must(d), must(a)])

  // Offline again: move the first to last, while another device adds a Book to the Collection.
  await network.goOffline()
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false)
  await dragFirstToLast()
  await expectOrder(page, [must(c), must(d), must(a), must(b)])
  const extra = await collections.addEntry(collectionId, catalogueEdition('Added Elsewhere'))
  if (extra.error || !extra.data) throw new Error(`Extra fixture failed: ${String(extra.error)}`)
  extraIds.push(extra.data.id)
  const finalOrder = [must(b), must(c), must(d), must(a), extra.data.book.title]
  expect(await dbOrder()).toEqual(finalOrder)

  // Back online: the queued order no longer matches the Collection, so it is refused and reloaded.
  await goHome()
  await expect(page.getByTestId('shell.syncLabel')).toHaveText(en.sync.chip.replace('{count}', '1'))
  await network.goOnline()
  await expect(page.getByTestId('shell.syncLabel')).toHaveText(en.sync.chipFailed.replace('{count}', '1'))
  await openSync()
  await expect(page.getByTestId('sync.failure')).toHaveCount(1)
  await expect(page.getByTestId('sync.failureAbout')).toHaveText('Drag order')
  await expect(page.getByTestId('sync.failureText')).toHaveText(
    en.sync.failedItem.replace('{action}', en.sync.action.reorder_collection),
  )
  await expect(page.getByTestId('sync.failureReason')).toHaveText(en.collections.error.order_mismatch)
  await page.getByTestId('sync.dismiss').click()
  await expect(page.getByTestId('sync.failure')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('sync')).toBeHidden()
  await expect(page.getByTestId('shell.sync')).toBeHidden()

  await page.goBack()
  await expect(page.getByTestId('collection.title')).toHaveText('Drag order')
  await expectOrder(page, finalOrder)
  expect(await dbOrder()).toEqual(finalOrder)
  await expect(page.getByTestId('collection.reorderError')).toHaveCount(0)
})
