import { expect, type Locator, type Page } from '@playwright/test'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { createCollections } from '../app/data/collections'
import { createLibrary } from '../app/data/library'
import { catalogueEdition } from '../tests/support/buddy'
import { runTitle } from '../tests/support/stack'
import { test } from './fixtures'
import { expectAccessible, expectNoSideScroll, goto, signedIn, untilStill } from './support'

/**
 * The Collection top bar's round sort button (before +, then more) and the screen inset of both
 * Collections empty states (the Collections index and one Collection). Fresh members only: the
 * owner's Library is never seeded.
 */
test.use({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' })

const sortLabel = (key: 'order' | 'title') => en.collection.sortBy.replace('{sort}', en.collection.sort.key[key])

/** The round face's fill and whether it is the pressed accent face, against the accent token itself. */
async function faceColours(page: Page, testid: string) {
  return page.getByTestId(testid).evaluate((el) => {
    const round = el.querySelector('.round')
    if (!round) throw new Error('the button has no round face')
    const probe = document.createElement('span')
    probe.style.backgroundColor = 'var(--color-accent)'
    document.body.append(probe)
    const accent = getComputedStyle(probe).backgroundColor
    probe.remove()
    return { on: round.classList.contains('on'), background: getComputedStyle(round).backgroundColor, accent }
  })
}

async function boxOf(page: Page, testid: string) {
  const box = await page.getByTestId(testid).boundingBox()
  if (!box) throw new Error(`no box for ${testid}`)
  return box
}

function expectTrailingOrder(sort: { x: number; width: number }, add: { x: number; width: number }, more: { x: number; width: number }, width: number, where: string) {
  expect(sort.x + sort.width, `${where}: sort before +`).toBeLessThanOrEqual(add.x + 0.5)
  expect(add.x + add.width, `${where}: + before more`).toBeLessThanOrEqual(more.x + 0.5)
  for (const [name, box] of Object.entries({ sort, add, more })) {
    expect(box.x, `${where}: ${name} left edge`).toBeGreaterThanOrEqual(-0.5)
    expect(box.x + box.width, `${where}: ${name} right edge`).toBeLessThanOrEqual(width + 0.5)
  }
}

async function expectScreenInset(page: Page, locator: Locator, width: number, where: string) {
  const box = await locator.boundingBox()
  if (!box) throw new Error(`${where}: no box`)
  expect(box.x, `${where}: left inset`).toBeGreaterThanOrEqual(20 - 0.5)
  expect(width - (box.x + box.width), `${where}: right inset`).toBeGreaterThanOrEqual(20 - 0.5)
}

test('the sort button sits before + and more in the top bar, opens the sheet, and shows its pressed state', async ({ page }) => {
  test.setTimeout(120_000)
  const member = await signedIn(page)
  const library = createLibrary(member.client)
  const collections = createCollections(member.client)
  let collectionId: string | undefined
  const saved = ['Sort Bravo', 'Sort Alpha', 'Sort Charlie']
  const sorted = ['Sort Alpha', 'Sort Bravo', 'Sort Charlie']
  try {
    const entries = []
    for (const title of saved) {
      const added = await library.addToLibrary(catalogueEdition(title))
      if (added.error || !added.data) throw new Error(`Fixture failed: ${String(added.error)}`)
      entries.push(added.data)
    }
    const made = await collections.create('Top bar sort')
    if (made.error || !made.data) throw new Error(`Fixture failed: ${String(made.error)}`)
    collectionId = made.data.id
    for (const entry of entries) {
      const put = await collections.addEntry(made.data.id, entry.book)
      if (put.error) throw new Error(`Fixture failed: ${String(put.error)}`)
    }

    await goto(page, `/collections/${made.data.id}`)
    await expect(page.getByTestId('collection.title')).toHaveText('Top bar sort')
    await expect(page.getByTestId('collection.entryTitle')).toHaveText(saved.map((title) => runTitle(title)))
    await untilStill(page)

    const bar = page.locator('[data-top-bar]')
    await expect(bar).toBeVisible()
    const order = await bar
      .locator('[data-testid="collection.sort"], [data-testid="collection.add"], [data-testid="collection.more"]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')))
    expect(order).toEqual(['collection.sort', 'collection.add', 'collection.more'])

    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 800 })
      await untilStill(page)
      await expectNoSideScroll(page, `the Collection top bar at ${width} px`)
      expectTrailingOrder(await boxOf(page, 'collection.sort'), await boxOf(page, 'collection.add'), await boxOf(page, 'collection.more'), width, `${width} px`)
    }

    const sortButton = page.getByTestId('collection.sort')
    await expect(sortButton).toBeVisible()
    await expect(sortButton).toHaveRole('button')
    await expect(sortButton).toHaveAttribute('type', 'button')
    await expect(sortButton).toHaveAttribute('aria-label', sortLabel('order'))
    await expect(sortButton).toHaveAttribute('aria-pressed', 'false')
    await expect(sortButton.locator('svg')).toHaveCount(1)
    const off = await faceColours(page, 'collection.sort')
    expect(off.on).toBe(false)
    expect(off.background).not.toBe(off.accent)

    await sortButton.click()
    await expect(page.getByTestId('collectionSort')).toBeVisible()
    await untilStill(page)
    await expect(page.getByTestId('collectionSort.order')).toHaveAttribute('aria-pressed', 'true')
    await page.getByTestId('collectionSort.title').click()
    await expect(page.getByTestId('collectionSort')).toBeHidden()
    await untilStill(page)

    await expect(page.getByTestId('collection.entryTitle')).toHaveText(sorted.map((title) => runTitle(title)))
    await expect(page.getByTestId('collection.sortedHint')).toBeVisible()
    await expect(page.getByTestId('collection.sortedHint')).toHaveText(en.collection.sortedHint)
    await expect(sortButton).toHaveAttribute('aria-pressed', 'true')
    await expect(sortButton).toHaveAttribute('aria-label', sortLabel('title'))
    const on = await faceColours(page, 'collection.sort')
    expect(on.on).toBe(true)
    expect(on.background).toBe(on.accent)
    await expect(page.getByTestId('collection.grip')).toHaveCount(0)
    await expect(page.getByTestId('collection.summary')).not.toContainText(en.collection.order)

    // The chosen row reverses the direction on a second tap (the sheet's existing behaviour).
    await sortButton.click()
    await expect(page.getByTestId('collectionSort')).toBeVisible()
    await untilStill(page)
    await expect(page.getByTestId('collectionSort.title')).toHaveAttribute('aria-pressed', 'true')
    await page.getByTestId('collectionSort.title').click()
    await expect(page.getByTestId('collectionSort')).toBeHidden()
    await untilStill(page)
    await expect(page.getByTestId('collection.entryTitle')).toHaveText([...sorted].reverse().map((title) => runTitle(title)))
    await expect(sortButton).toHaveAttribute('aria-label', sortLabel('title'))

    await sortButton.click()
    await expect(page.getByTestId('collectionSort')).toBeVisible()
    await untilStill(page)
    await page.getByTestId('collectionSort.order').click()
    await expect(page.getByTestId('collectionSort')).toBeHidden()
    await untilStill(page)
    await expect(page.getByTestId('collection.entryTitle')).toHaveText(saved.map((title) => runTitle(title)))
    await expect(page.getByTestId('collection.sortedHint')).toHaveCount(0)
    await expect(sortButton).toHaveAttribute('aria-pressed', 'false')
    await expect(sortButton).toHaveAttribute('aria-label', sortLabel('order'))
    const restored = await faceColours(page, 'collection.sort')
    expect(restored.on).toBe(false)
    expect(restored.background).not.toBe(restored.accent)
    await expect(page.getByTestId('collection.grip')).toHaveCount(3)
  } finally {
    if (collectionId) await collections.delete(collectionId).catch(() => undefined)
  }
})

test('the Collections empty state is inset with screen padding at 320 and 390, passes axe and creates a Collection', async ({ page }) => {
  test.setTimeout(120_000)
  const member = await signedIn(page)
  const collections = createCollections(member.client)
  const name = 'Empty state flow'
  try {
    await goto(page, '/collections')
    await expect(page.getByTestId('collections.emptyTitle')).toBeVisible()
    await expect(page.getByTestId('collections.empty')).toHaveText(en.collections.empty)
    const newButton = page.getByTestId('collections.new')
    await expect(newButton).toBeVisible()
    await untilStill(page)

    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 700 })
      await untilStill(page)
      await expectNoSideScroll(page, `the Collections empty state at ${width} px`)
      await expectScreenInset(page, newButton, width, `Collections empty state at ${width} px`)
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await untilStill(page)
    await expectAccessible(page, 'Collections, empty')

    await newButton.click()
    await expect(page.getByTestId('collectionName')).toBeVisible()
    await untilStill(page)
    await page.getByTestId('collectionName.input').fill(name)
    await page.getByTestId('collectionName.action').click()
    await expect(page.getByTestId('collectionName')).toBeHidden()
    await expect(page.getByTestId('collections.itemName')).toHaveText(name)
    await untilStill(page)
  } finally {
    const list = await collections.list().catch(() => null)
    for (const made of list?.data ?? []) if (made.name === name) await collections.delete(made.id).catch(() => undefined)
  }
})

test('an empty Collection is inset with screen padding at 320 and 390, passes axe, opens aimed search, and hides sort until two Books', async ({ page }) => {
  test.setTimeout(120_000)
  const member = await signedIn(page)
  const library = createLibrary(member.client)
  const collections = createCollections(member.client)
  const made = await collections.create('Empty shelf')
  if (made.error || !made.data) throw new Error(`Fixture failed: ${String(made.error)}`)
  const id = made.data.id
  try {
    await goto(page, `/collections/${id}`)
    await expect(page.getByTestId('collection.title')).toHaveText('Empty shelf')
    await expect(page.getByTestId('collection.emptyTitle')).toBeVisible()
    await expect(page.getByTestId('collection.empty')).toHaveText(en.collection.empty)
    await expect(page.getByTestId('collection.sort')).toHaveCount(0)
    const prompt = page.getByTestId('collection.search')
    await expect(prompt).toBeVisible()
    await untilStill(page)

    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 700 })
      await untilStill(page)
      await expectNoSideScroll(page, `the empty Collection at ${width} px`)
      await expectScreenInset(page, prompt, width, `the empty Collection search prompt at ${width} px`)
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await untilStill(page)
    await expectAccessible(page, 'an empty Collection')

    await prompt.click()
    await expect(page.getByTestId('search.overlay')).toBeVisible()
    await untilStill(page)
    await expect(page.getByTestId('search.query')).toBeVisible()
    await expect(page.getByTestId('search.empty')).toHaveText(en.search.emptyTarget.replace('{name}', 'Empty shelf'))
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('search.overlay')).toBeHidden()
    await untilStill(page)

    const added = await library.addToLibrary(catalogueEdition('Collection Single'))
    if (added.error || !added.data) throw new Error(`Fixture failed: ${String(added.error)}`)
    const put = await collections.addEntry(id, added.data.book)
    if (put.error) throw new Error(`Fixture failed: ${String(put.error)}`)
    await goto(page, `/collections/${id}`)
    await expect(page.getByTestId('collection.entryTitle')).toHaveText([runTitle('Collection Single')])
    await expect(page.getByTestId('collection.sort')).toHaveCount(0)
  } finally {
    await collections.delete(id).catch(() => undefined)
  }
})
