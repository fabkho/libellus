import { expect, type Page } from '@playwright/test'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { test } from './fixtures'
import { expectNoSideScroll, goto, signedIn, untilStill } from './support'
import { expectOrder, must, orderOf, rowEdgeY, seedDragCollection } from './collectionsDrag'

const VARIED = [
  'Short',
  'A Longer Title That Wraps',
  'Tiny',
  'A Very Long Title That Wraps Across More Than One Line On A Narrow Phone',
  'Medium',
]

let cleanup: (() => Promise<void>) | undefined

async function seed(member: Parameters<typeof seedDragCollection>[0], titles: readonly string[]) {
  const seeded = await seedDragCollection(member, titles)
  cleanup = seeded.cleanup
  return seeded
}

test.afterEach(async () => {
  if (cleanup) await cleanup()
  cleanup = undefined
})

async function dragMouseTo(page: Page, fromIndex: number, toY: number) {
  const grip = page.getByTestId('collection.grip').nth(fromIndex)
  const box = must(await grip.boundingBox())
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, toY, { steps: 16 })
  await page.mouse.up()
}

test.describe('mouse drag, announcements and persisted order', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('first to last, middle to last and last to first with varied titles survive a reload', async ({ page }) => {
    const member = await signedIn(page)
    const { collectionId, titles } = await seed(member, VARIED)
    const [a, b, c, d, e] = titles
    await goto(page, `/collections/${collectionId}`)
    await untilStill(page)
    await expectOrder(page, titles)

    // First to last: lift announces, the row reaches place 5 at the clamp, drop announces and saves.
    const firstGrip = page.getByTestId('collection.grip').first()
    const firstBox = must(await firstGrip.boundingBox())
    const lastY = await rowEdgeY(page, 4, 'bottom')
    await page.mouse.move(firstBox.x + firstBox.width / 2, firstBox.y + firstBox.height / 2)
    await page.mouse.down()
    await expect(page.getByTestId('collection.announcement')).toHaveText(en.collection.lifted.replace('{title}', must(a)))
    await page.mouse.move(firstBox.x + firstBox.width / 2, lastY, { steps: 16 })
    await expect(page.getByTestId('collection.entry').first().locator('.index')).toHaveText('05')
    await page.mouse.up()
    await expect(page.getByTestId('collection.announcement')).toHaveText(
      en.collection.moved.replace('{title}', must(a)).replace('{place}', '5').replace('{count}', '5'),
    )
    await expectOrder(page, [must(b), must(c), must(d), must(e), must(a)])

    await untilStill(page)
    await page.reload()
    await untilStill(page)
    await expectOrder(page, [must(b), must(c), must(d), must(e), must(a)])

    // Middle to last: place 3 to place 5.
    await dragMouseTo(page, 2, await rowEdgeY(page, 4, 'bottom'))
    await expectOrder(page, [must(b), must(c), must(e), must(a), must(d)])
    await expect(page.getByTestId('collection.announcement')).toHaveText(
      en.collection.moved.replace('{title}', must(d)).replace('{place}', '5').replace('{count}', '5'),
    )

    // Last to first: the top clamp reaches place 1.
    await dragMouseTo(page, 4, await rowEdgeY(page, 0, 'top'))
    await expectOrder(page, [must(d), must(b), must(c), must(e), must(a)])
    await expect(page.getByTestId('collection.announcement')).toHaveText(
      en.collection.moved.replace('{title}', must(d)).replace('{place}', '1').replace('{count}', '5'),
    )
    await untilStill(page)
    await page.reload()
    await untilStill(page)
    await expectOrder(page, [must(d), must(b), must(c), must(e), must(a)])
  })
})

test.describe('narrow 320 px viewport and Reduce Motion', () => {
  test.use({ viewport: { width: 320, height: 700 } })

  test('a drag works with no side scroll and no motion', async ({ page }) => {
    const member = await signedIn(page)
    const { collectionId, titles } = await seed(member, ['Short', 'A Longer Title That Wraps', 'Tiny'])
    const [a, b, c] = titles
    await goto(page, `/collections/${collectionId}`)
    await untilStill(page)
    await expectNoSideScroll(page, 'the Collection at 320 px')
    await expectOrder(page, titles)
    const transition = await page.getByTestId('collection.entry').first().evaluate((el) => getComputedStyle(el).transitionProperty)
    expect(transition).toBe('none')

    await dragMouseTo(page, 0, await rowEdgeY(page, 2, 'bottom'))
    await expectOrder(page, [must(b), must(c), must(a)])
    await expectNoSideScroll(page, 'the Collection after a drag at 320 px')
    await untilStill(page)
    await page.reload()
    await untilStill(page)
    await expectOrder(page, [must(b), must(c), must(a)])
  })
})

test.describe('long list auto-scroll', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('holding near an edge scrolls to the end and back, landing at the first and last place', async ({ page }) => {
    const member = await signedIn(page)
    const titles = Array.from({ length: 14 }, (_, i) => `Shelf Book ${i + 1}${i % 3 === 0 ? ' With A Longer Title' : ''}`)
    const { collectionId, titles: full } = await seed(member, titles)
    await goto(page, `/collections/${collectionId}`)
    await untilStill(page)
    await expect(orderOf(page)).toHaveCount(14)
    const viewport = must(page.viewportSize())

    // Down: the first row rides the auto-scroll to the bottom clamp and place 14.
    const firstGrip = page.getByTestId('collection.grip').first()
    const firstBox = must(await firstGrip.boundingBox())
    await page.mouse.move(firstBox.x + firstBox.width / 2, firstBox.y + firstBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(firstBox.x + firstBox.width / 2, viewport.height - 12, { steps: 12 })
    await expect(page.getByTestId('collection.entry').first().locator('.index')).toHaveText('14', { timeout: 15_000 })
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
    await page.mouse.up()
    await expectOrder(page, [...full.slice(1), must(full[0])])
    await untilStill(page)
    await page.reload()
    await untilStill(page)
    await expectOrder(page, [...full.slice(1), must(full[0])])

    // Up: the last row auto-scrolls back to the top clamp and place 1.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    const lastGrip = page.getByTestId('collection.grip').last()
    await lastGrip.scrollIntoViewIfNeeded()
    const lastBox = must(await lastGrip.boundingBox())
    await page.mouse.move(lastBox.x + lastBox.width / 2, lastBox.y + lastBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(lastBox.x + lastBox.width / 2, 12, { steps: 12 })
    await expect(page.getByTestId('collection.entry').last().locator('.index')).toHaveText('01', { timeout: 15_000 })
    await page.mouse.up()
    await expectOrder(page, full)
  })
})
