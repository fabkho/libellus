import { expect, type Locator, type Page } from '@playwright/test'
import sharp from 'sharp'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { createCollections } from '../app/data/collections'
import { createCollectionCovers, type CollectionCoverFile } from '../app/data/collectionCover'
import { createLibrary } from '../app/data/library'
import { catalogueEdition } from '../tests/support/buddy'
import type { TestMember } from '../tests/support/member'
import { test } from './fixtures'
import { expectAccessible, expectNoSideScroll, goto, signedIn, untilStill } from './support'

/**
 * Collection covers (M5, docs/parity.md Collection): the options Cover row, the cover sheet
 * (preview, choose/replace/remove), the 2:3 crop step (pan/zoom/keys), save to lists, Library row
 * fan, picker and Collection header, reload, replace, remove, errors, and the empty `.new` box
 * sharing the 92 × 132 face footprint at 320–390 px with no collision or side scroll.
 */
test.use({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' })

const must = <T>(value: T | null | undefined, what = 'expected a value'): T => {
  if (value == null) throw new Error(what)
  return value
}

let cleanup: (() => Promise<void>) | undefined
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  if (cleanup) await cleanup()
  cleanup = undefined
})

async function newCollection(member: TestMember, name: string) {
  const collections = createCollections(member.client)
  const made = await collections.create(name)
  if (made.error || !made.data) throw new Error(`Collection fixture failed: ${String(made.error)}`)
  const item = made.data
  const cleanupOld = cleanup
  cleanup = async () => {
    await collections.delete(item.id).catch(() => undefined)
    if (cleanupOld) await cleanupOld()
  }
  return { id: item.id, collections }
}

async function imageFile(name: string, format: 'png' | 'jpeg' | 'webp', colour = '#b3392f') {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1600"><rect width="100%" height="100%" fill="${colour}"/><circle cx="400" cy="600" r="320" fill="#f4f0e9"/><rect x="700" y="900" width="400" height="500" fill="#22303f"/></svg>`
  const pipeline = sharp(Buffer.from(svg))
  const buffer = await (format === 'png' ? pipeline.png().toBuffer() : format === 'webp' ? pipeline.webp({ quality: 86 }).toBuffer() : pipeline.jpeg({ quality: 86 }).toBuffer())
  return { name, mimeType: format === 'jpeg' ? 'image/jpeg' : `image/${format}`, buffer }
}

async function coverFile(colour: string): Promise<CollectionCoverFile> {
  const buffer = await sharp({ create: { width: 512, height: 768, channels: 3, background: colour } }).webp({ quality: 80 }).toBuffer()
  return { blob: new Blob([new Uint8Array(buffer)], { type: 'image/webp' }), type: 'image/webp', width: 512, height: 768 }
}

async function seedCover(member: TestMember, collectionId: string, colour: string) {
  const saved = await createCollectionCovers(member.client).save(collectionId, await coverFile(colour))
  if (saved.error || !saved.data) throw new Error(`Cover fixture failed: ${String(saved.error)}`)
  return saved.data.path
}

async function openCoverSheet(page: Page) {
  await page.getByTestId('collection.more').click()
  await expect(page.getByTestId('collectionOptions')).toBeVisible()
  await untilStill(page)
  await page.getByTestId('collectionOptions.cover').click()
  await expect(page.getByTestId('coverSheet')).toBeVisible()
  await untilStill(page)
}

async function pickFile(page: Page, file: { name: string; mimeType: string; buffer: Buffer }, viaKeyboard = false) {
  if (viaKeyboard) {
    const choose = page.getByTestId('coverSheet.choose')
    await choose.focus()
    const chooser = page.waitForEvent('filechooser')
    await page.keyboard.press('Enter')
    await (await chooser).setFiles(file)
  } else {
    await page.getByTestId('cover.file').setInputFiles(file)
  }
  await expect(page.getByTestId('coverSheet.area')).toBeVisible()
  await untilStill(page)
}

async function expectFace(page: Page, testid: string, kind: 'custom' | 'mosaic' | 'book' | 'empty') {
  const face = page.getByTestId(testid)
  await expect(face).toHaveAttribute('data-cover', kind)
  if (kind === 'custom') {
    await expect
      .poll(async () => face.locator('img').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
      .toBe(true)
  }
  return face
}

async function box(locator: Locator) {
  return must(await locator.boundingBox(), 'expected a bounding box')
}

test('covers: options row, crop, save, faces everywhere, reload, replace, remove, WebP', async ({ page }) => {
  test.setTimeout(180_000)
  const member = await signedIn(page)
  const shelf = await newCollection(member, 'Cover flow')
  await goto(page, `/collections/${shelf.id}`)
  await expect(page.getByTestId('collection.title')).toHaveText('Cover flow')
  await expect(page.getByTestId('collection.emptyTitle')).toBeVisible()
  await expect(page.getByTestId('collection.cover')).toHaveCount(0)

  // The options sheet has Cover, opening the cover sheet on the mosaic preview of an empty Collection.
  await page.getByTestId('collection.more').click()
  await expect(page.getByTestId('collectionOptions')).toBeVisible()
  await untilStill(page)
  await expect(page.getByTestId('collectionOptions.cover')).toContainText(en.collection.cover)
  await expectAccessible(page, 'Collection options sheet with the Cover row')
  await page.getByTestId('collectionOptions.cover').click()
  await expect(page.getByTestId('collectionOptions')).toBeHidden()
  await expect(page.getByTestId('coverSheet')).toBeVisible()
  await untilStill(page)
  await expect(page.getByTestId('cover.file')).toHaveAttribute('accept', 'image/*')
  await expect(page.getByTestId('cover.file')).toHaveAttribute('aria-label', en.collectionCover.file)
  await expectFace(page, 'coverSheet.preview', 'mosaic')
  await expect(page.getByTestId('coverSheet.choose')).toHaveText(en.collectionCover.choose)
  await expect(page.getByTestId('coverSheet.remove')).toHaveCount(0)
  await expectAccessible(page, 'Collection cover sheet')

  // PNG through the real file chooser, opened by keyboard from Choose image.
  const png = await imageFile('cover.png', 'png')
  await pickFile(page, png, true)

  // The 2:3 crop: frame ratio, keys, slider, buttons and pointer pan all move it.
  const area = page.getByTestId('coverSheet.area')
  const frame = await box(area)
  expect(Math.abs(frame.width / frame.height - 2 / 3)).toBeLessThan(0.01)
  await expect(area).toHaveAttribute('role', 'group')
  await expect(area).toHaveAttribute('tabindex', '0')
  await expect(page.getByTestId('coverSheet.picture')).toHaveCount(1)
  const before = await page.getByTestId('coverSheet.picture').evaluate((el) => getComputedStyle(el).transform)
  await area.focus()
  await page.keyboard.press('ArrowRight')
  await expect
    .poll(async () => page.getByTestId('coverSheet.picture').evaluate((el) => getComputedStyle(el).transform))
    .not.toBe(before)
  const afterArrow = await page.getByTestId('coverSheet.picture').evaluate((el) => getComputedStyle(el).transform)
  await page.keyboard.press('+')
  await expect(page.getByTestId('coverSheet.zoom')).toHaveValue('1.25')
  const zoomed = await page.getByTestId('coverSheet.picture').evaluate((el) => getComputedStyle(el).transform)
  expect(zoomed).not.toBe(afterArrow)
  await page.keyboard.press('-')
  await expect(page.getByTestId('coverSheet.zoom')).toHaveValue('1')
  const zoomIn = page.getByTestId('coverSheet.zoomIn')
  const zoomOut = page.getByTestId('coverSheet.zoomOut')
  await expect(zoomOut).toBeDisabled()
  await zoomIn.click()
  await expect(page.getByTestId('coverSheet.zoom')).toHaveValue('1.25')
  await expect(zoomOut).toBeEnabled()
  await zoomOut.click()
  await expect(page.getByTestId('coverSheet.zoom')).toHaveValue('1')
  await page.getByTestId('coverSheet.zoom').focus()
  await page.keyboard.press('ArrowRight')
  expect(Number(await page.getByTestId('coverSheet.zoom').inputValue())).toBeGreaterThan(1)
  await page.getByTestId('coverSheet.zoom').fill('1')
  const beforeDrag = await page.getByTestId('coverSheet.picture').evaluate((el) => getComputedStyle(el).transform)
  await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height / 2)
  await page.mouse.down()
  await page.mouse.move(frame.x + frame.width / 2 + 24, frame.y + frame.height / 2 + 12, { steps: 5 })
  await page.mouse.up()
  expect(await page.getByTestId('coverSheet.picture').evaluate((el) => getComputedStyle(el).transform)).not.toBe(beforeDrag)
  await expectAccessible(page, 'Collection cover crop step')

  // Save: the sheet closes, the status announces it, and the face shows on the Collection page.
  await page.getByTestId('coverSheet.action').click()
  await expect(page.getByTestId('coverSheet')).toBeHidden()
  await untilStill(page)
  await expect(page.getByTestId('coverSheet.status')).toHaveText(en.collectionCover.saved)
  await expect(page.getByTestId('collection.emptyTitle')).toBeVisible()
  const headerFace = await expectFace(page, 'collection.cover', 'custom')
  const headerBox = await box(headerFace)
  expect(headerBox.width).toBeCloseTo(92, 0)
  expect(headerBox.height).toBeCloseTo(132, 0)
  const titleBox = await box(page.getByTestId('collection.title'))
  expect(headerBox.x + headerBox.width).toBeLessThanOrEqual(titleBox.x + 0.5)

  // Lists, the Library row fan and the picker show the same custom face.
  await goto(page, '/collections')
  await expect(page.getByTestId('collections.itemName')).toContainText('Cover flow')
  await expectFace(page, 'collections.itemCover', 'custom')
  await expectAccessible(page, 'Collections list with a custom cover')
  await goto(page, '/library')
  await expect(page.getByTestId('library.collections')).toBeVisible()
  await expectFace(page, 'library.collectionsFace.0', 'custom')

  const library = createLibrary(member.client)
  const added = await library.addToLibrary(catalogueEdition('Cover picker book'))
  if (added.error || !added.data) throw new Error(`Book fixture failed: ${String(added.error)}`)
  const bookId = added.data.book.id
  const cleanupLibrary = cleanup
  cleanup = async () => {
    await library.removeFromLibrary(added.data.id).catch(() => undefined)
    if (cleanupLibrary) await cleanupLibrary()
  }
  await goto(page, `/book/${bookId}`)
  await page.getByTestId('book.addToCollection').click()
  await expect(page.getByTestId('picker')).toBeVisible()
  await untilStill(page)
  const pickerRow = page.getByTestId('picker.collection').filter({ hasText: 'Cover flow' })
  await expect(pickerRow).toHaveCount(1)
  await expectFace(page, 'picker.collectionCover', 'custom')
  await expectAccessible(page, 'Collection picker with a custom cover')
  await page.getByTestId('picker.close').click()
  await expect(page.getByTestId('picker')).toBeHidden()

  // Reload: the cover persists from the server/cache on the page and in the list.
  await page.getByTestId('book.sheet.close').click()
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await goto(page, `/collections/${shelf.id}`)
  await expectFace(page, 'collection.cover', 'custom')
  await page.reload()
  await untilStill(page)
  await expectFace(page, 'collection.cover', 'custom')
  await goto(page, '/collections')
  await expectFace(page, 'collections.itemCover', 'custom')

  // Replace: the preview shows the old image, Choose has become Replace, and the new image takes over.
  await goto(page, `/collections/${shelf.id}`)
  await expectFace(page, 'collection.cover', 'custom')
  const oldSrc = await page.getByTestId('collection.cover').locator('img').getAttribute('src')
  await openCoverSheet(page)
  await expectFace(page, 'coverSheet.preview', 'custom')
  await expect(page.getByTestId('coverSheet.choose')).toHaveText(en.collectionCover.replace)
  await expect(page.getByTestId('coverSheet.remove')).toBeVisible()
  await pickFile(page, await imageFile('cover.jpg', 'jpeg', '#2f5fb3'))
  await page.getByTestId('coverSheet.action').click()
  await expect(page.getByTestId('coverSheet')).toBeHidden()
  await untilStill(page)
  await expect(page.getByTestId('coverSheet.status')).toHaveText(en.collectionCover.saved)
  const newSrc = await expectFace(page, 'collection.cover', 'custom').then((face) => face.locator('img').getAttribute('src'))
  expect(newSrc).not.toBe(oldSrc)

  // Remove: back to the mosaic on the page, list and picker; the empty Collection keeps its empty state.
  await openCoverSheet(page)
  await expect(page.getByTestId('coverSheet.remove')).toBeVisible()
  await page.getByTestId('coverSheet.remove').click()
  await expect(page.getByTestId('coverSheet')).toBeHidden()
  await untilStill(page)
  await expect(page.getByTestId('coverSheet.status')).toHaveText(en.collectionCover.removed)
  await expect(page.getByTestId('collection.cover')).toHaveCount(0)
  await expect(page.getByTestId('collection.emptyTitle')).toBeVisible()
  await goto(page, '/collections')
  await expectFace(page, 'collections.itemCover', 'mosaic')
  await goto(page, `/book/${bookId}`)
  await page.getByTestId('book.addToCollection').click()
  await expect(page.getByTestId('picker')).toBeVisible()
  await untilStill(page)
  await expectFace(page, 'picker.collectionCover', 'empty')
  await page.getByTestId('picker.close').click()
  await expect(page.getByTestId('picker')).toBeHidden()

  // WebP is accepted too.
  await page.getByTestId('book.sheet.close').click()
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await goto(page, `/collections/${shelf.id}`)
  await openCoverSheet(page)
  await pickFile(page, await imageFile('cover.webp', 'webp', '#3a8a4a'))
  await page.getByTestId('coverSheet.action').click()
  await expect(page.getByTestId('coverSheet')).toBeHidden()
  await untilStill(page)
  await expectFace(page, 'collection.cover', 'custom')
})

test('cover errors: invalid, empty, too large and oversized dimensions stay in the sheet', async ({ page }) => {
  test.setTimeout(120_000)
  const member = await signedIn(page)
  const shelf = await newCollection(member, 'Cover errors')
  await goto(page, `/collections/${shelf.id}`)
  await untilStill(page)
  await openCoverSheet(page)
  const error = page.getByTestId('coverSheet.error')

  await page
    .getByTestId('cover.file')
    .setInputFiles({ name: 'icon.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="15"/></svg>') })
  await expect(error).toHaveText(en.collectionCover.error.invalid_type)
  await expect(page.getByTestId('coverSheet.area')).toHaveCount(0)

  await page.getByTestId('cover.file').setInputFiles({ name: 'empty.png', mimeType: 'image/png', buffer: Buffer.alloc(0) })
  await expect(error).toHaveText(en.collectionCover.error.empty)

  await page.getByTestId('cover.file').setInputFiles({ name: 'huge.png', mimeType: 'image/png', buffer: Buffer.alloc(25 * 1024 * 1024 + 1, 1) })
  await expect(error).toHaveText(en.collectionCover.error.too_large)

  const wide = await sharp({ create: { width: 12001, height: 2, channels: 3, background: { r: 20, g: 30, b: 40 } } }).png().toBuffer()
  await page.getByTestId('cover.file').setInputFiles({ name: 'wide.png', mimeType: 'image/png', buffer: wide })
  await expect(error).toHaveText(en.collectionCover.error.too_large)

  await page.getByTestId('cover.file').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not an image') })
  await expect(error).toHaveText(en.collectionCover.error.invalid_type)

  // A good file clears the error and opens the crop; offline the actions say so and Save is disabled.
  await pickFile(page, await imageFile('fine.png', 'png'))
  await expect(error).toHaveCount(0)
  await page.context().setOffline(true)
  await expect(page.getByTestId('coverSheet.offline')).toHaveText(en.collectionCover.offline)
  await expect(page.getByTestId('coverSheet.action')).toHaveText(en.common.offline)
  await expect(page.getByTestId('coverSheet.action')).toBeDisabled()
  await page.context().setOffline(false)
  await expect(page.getByTestId('coverSheet.action')).toHaveText(en.collectionCover.save)
  await expect(page.getByTestId('coverSheet.action')).toBeEnabled()
  await page.getByTestId('coverSheet.close').click()
  await expect(page.getByTestId('coverSheet')).toBeHidden()

  // Offline in the menu: Choose and (with a cover) Remove are disabled and say Offline; the sheet says why.
  await page.context().setOffline(true)
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false)
  await openCoverSheet(page)
  await expect(page.getByTestId('coverSheet.choose')).toHaveText(en.common.offline)
  await expect(page.getByTestId('coverSheet.choose')).toBeDisabled()
  await expect(page.getByTestId('coverSheet.offline')).toHaveText(en.collectionCover.offline)
  await page.getByTestId('coverSheet.close').click()
  await expect(page.getByTestId('coverSheet')).toBeHidden()
  await page.context().setOffline(false)
})

test('cover faces and the dashed New collection box share 92 × 132 at 320 and 390, with no overflow', async ({ page }) => {
  test.setTimeout(120_000)
  const member = await signedIn(page)
  const collections = createCollections(member.client)
  const library = createLibrary(member.client)
  const ids: string[] = []
  const cleanupIds = cleanup
  cleanup = async () => {
    for (const id of ids) await collections.delete(id).catch(() => undefined)
    if (cleanupIds) await cleanupIds()
  }
  const make = async (name: string) => {
    const made = await collections.create(name)
    if (made.error || !made.data) throw new Error(`Fixture failed: ${String(made.error)}`)
    ids.push(made.data.id)
    return made.data.id
  }
  await make('Face empty')
  const withBook = await make('Face book')
  const custom = await make('Face custom')
  const customEmpty = await make('Face custom empty')
  const added = await library.addToLibrary(catalogueEdition('Face book fixture'))
  if (added.error || !added.data) throw new Error(`Book fixture failed: ${String(added.error)}`)
  const cleanupLibrary = cleanup
  cleanup = async () => {
    await library.removeFromLibrary(added.data.id).catch(() => undefined)
    if (cleanupLibrary) await cleanupLibrary()
  }
  const put = await collections.addEntry(withBook, added.data.book)
  if (put.error) throw new Error(`Entry fixture failed: ${String(put.error)}`)
  await seedCover(member, custom, '#8a6a2f')
  await seedCover(member, customEmpty, '#2f5fb3')

  await goto(page, '/collections')
  await expect(page.getByTestId('collections.item')).toHaveCount(4)
  await untilStill(page)
  const row = (name: string) => page.getByTestId('collections.item').filter({ has: page.getByTestId('collections.itemName').filter({ hasText: new RegExp(`^${name}$`) }) })
  await expect(row('Face custom').getByTestId('collections.itemCover')).toHaveAttribute('data-cover', 'custom')
  await expect(row('Face custom empty').getByTestId('collections.itemCover')).toHaveAttribute('data-cover', 'custom')
  await expect(row('Face book').getByTestId('collections.itemCover')).toHaveAttribute('data-cover', 'mosaic')
  await expect(row('Face empty').getByTestId('collections.itemCover')).toHaveAttribute('data-cover', 'mosaic')
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 800 })
    await untilStill(page)
    await expectNoSideScroll(page, `Collections with cover faces at ${width} px`)
    const faces = page.getByTestId('collections.itemCover')
    const newBox = page.getByTestId('collections.new').locator('.new')
    const reference = await box(newBox)
    const newRadius = await newBox.evaluate((el) => getComputedStyle(el).borderRadius)
    expect(reference.width).toBeCloseTo(92, 0)
    expect(reference.height).toBeCloseTo(132, 0)
    for (let i = 0; i < 4; i++) {
      const face = faces.nth(i)
      const faceBox = await box(face)
      const radius = await face.evaluate((el) => getComputedStyle(el).borderRadius)
      expect(faceBox.width, `face ${i} width at ${width} px`).toBeCloseTo(reference.width, 0)
      expect(faceBox.height, `face ${i} height at ${width} px`).toBeCloseTo(reference.height, 0)
      expect(radius, `face ${i} radius at ${width} px`).toBe(newRadius)
    }
  }

  // The Collection page with a custom cover: header face, no collision, no overflow, both themes.
  await goto(page, `/collections/${custom}`)
  await expectFace(page, 'collection.cover', 'custom')
  await untilStill(page)
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 800 })
      await untilStill(page)
      await expectNoSideScroll(page, `Collection header face (${scheme}) at ${width} px`)
      const face = await box(page.getByTestId('collection.cover'))
      const title = await box(page.getByTestId('collection.title'))
      expect(face.x + face.width).toBeLessThanOrEqual(title.x + 0.5)
      expect(title.x + title.width).toBeLessThanOrEqual(width + 0.5)
    }
  }
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.setViewportSize({ width: 390, height: 844 })
  await untilStill(page)
  await expectAccessible(page, 'Collection page with a custom cover face')
})

test.describe('with motion', () => {
  test.use({ reducedMotion: 'no-preference' })
  test('the cover sheet, crop and save work with motion on', async ({ page }) => {
    test.setTimeout(120_000)
    const member = await signedIn(page)
    const shelf = await newCollection(member, 'Cover motion')
    await goto(page, `/collections/${shelf.id}`)
    await untilStill(page)
    await openCoverSheet(page)
    await pickFile(page, await imageFile('motion.png', 'png'))
    await page.getByTestId('coverSheet.action').click()
    await expect(page.getByTestId('coverSheet')).toBeHidden()
    await untilStill(page)
    await expectFace(page, 'collection.cover', 'custom')
  })
})
