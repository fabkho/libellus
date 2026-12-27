import { expect, type Page } from '@playwright/test'
import en from '../i18n/locales/en.json' with { type: 'json' }
import {
  cbz,
  closeComic,
  comicRecords,
  finishExplicitly,
  image,
  imageFixture,
  localFiles,
  localPlace,
  openBook,
  openComic,
  openImageSetPicker,
  openOptions,
  outboxFor,
  pdf,
  pdfFixture,
  pickFile,
  placeKey,
  progressReceipts,
  rasterFixture,
  recordShell,
  shelveReading,
  showControls,
  threePageCbz,
  unlinkComic,
  type LocalFileInput,
} from './comicsRelease'
import { keepShell } from './offlineShell'
import { openReader, shelve, withEbook } from './readerSupport'
import { recordedApple, signedIn } from './support'

export type ReleaseFormat = 'pdf' | 'cbz' | 'images'

const FORMAT_LINE = {
  pdf: en.bookEbook.pdfLine,
  cbz: en.bookEbook.cbzLine,
  images: en.bookEbook.imagesLine,
} as const

/** The EPUB prose regression for the release journey files: no comic/PDF.js requests at all. */
export async function epubProseRegression(page: Page) {
  await recordedApple(page)
  const comicRequests: string[] = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/_nuxt/comic-') || path.startsWith('/pdfjs/')) comicRequests.push(path)
  })
  const member = await signedIn(page)
  const entry = await shelve(member, 'Metamorphosis', 'reading')
  await withEbook(page, entry)
  const reader = await openReader(page)
  await expect(reader).toHaveAttribute('data-ready', 'true')
  await expect(page.getByTestId('reader.page')).toBeVisible()
  expect(comicRequests).toEqual([])
}

function fixtureFor(format: ReleaseFormat) {
  if (format === 'pdf') return pdf('release.pdf', pdfFixture('linearized.pdf'))
  if (format === 'cbz') return cbz('release.cbz', threePageCbz())
  return [
    image('01-tiny.png', rasterFixture('tiny.png')),
    image('02-wide.png', imageFixture('wide-page.png')),
    image('03-tiny.webp', rasterFixture('tiny.webp'), 'image/webp'),
  ]
}

/** Picker -> link -> warm -> read -> offline exact resume -> one progress sync -> explicit Finish -> unlink. */
export async function releaseJourney(page: Page, baseURL: string, format: ReleaseFormat) {
  await recordedApple(page)
  const network = await keepShell(page, baseURL)
  const requests: string[] = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/_nuxt/comic-') || path.startsWith('/pdfjs/')) requests.push(path)
  })
  const member = await signedIn(page)
  const title = `Release ${format}`
  const entry = await shelveReading(member, title, 3)
  await openBook(page, entry)
  await expect(page.getByTestId('book.ebook')).toHaveCount(0)
  // An unlinked Book requests no comic assets.
  expect(requests).toEqual([])

  const file = fixtureFor(format)
  if (format === 'images') {
    await openImageSetPicker(page, entry, file as LocalFileInput[])
    await page.getByTestId('comicImageSet.confirm').click()
    await expect(page.getByTestId('book.ebook')).toContainText(FORMAT_LINE.images, { timeout: 25_000 })
  } else {
    await pickFile(page, 'bookOptions.addEbook', file as LocalFileInput)
    await expect(page.getByTestId('book.ebook')).toContainText(FORMAT_LINE[format], { timeout: 20_000 })
  }
  await expect(page.getByTestId('book.ebookReadiness')).toHaveText(en.comics.readiness.ready, { timeout: 25_000 })

  // Only the shared surface and the picked format's lazy group were requested.
  expect(requests.some((path) => path.includes('/_nuxt/comic-shared'))).toBe(true)
  if (format === 'pdf') {
    expect(requests.some((path) => path.includes('/_nuxt/comic-pdf') || path.startsWith('/pdfjs/'))).toBe(true)
    expect(requests.some((path) => path.includes('/_nuxt/comic-cbz') || path.includes('/_nuxt/comic-images'))).toBe(false)
  } else {
    expect(requests.some((path) => path.includes(`/_nuxt/comic-${format}`))).toBe(true)
    expect(requests.some((path) => path.startsWith('/pdfjs/') || path.includes('/_nuxt/comic-pdf'))).toBe(false)
    expect(requests.some((path) => path.includes(format === 'cbz' ? '/_nuxt/comic-images' : '/_nuxt/comic-cbz'))).toBe(false)
  }
  expect((await comicRecords(page)).filter((record) => record.state === 'linked')).toHaveLength(1)
  expect((await localFiles(page)).some((path) => path.includes('/comics/objects/'))).toBe(true)

  // Explicit Prepare offline warms the linked group and returns to the idle row.
  await openOptions(page)
  await expect(page.getByTestId('bookOptions.prepareOffline')).toBeVisible()
  await page.getByTestId('bookOptions.prepareOffline').click()
  await expect(page.getByTestId('bookOptions.prepareOffline')).toContainText(en.bookOptions.prepareOffline)
  await page.getByTestId('bookOptions.cancel').click()
  await expect(page.getByTestId('bookOptions')).toBeHidden()

  // Read online, turn to page 2, close: exact local place saved, ordinary Library progress written once.
  await openComic(page, 3)
  await showControls(page)
  await page.getByTestId('comic.next').click()
  await expect(page.getByTestId('comic.pageIndicator')).toHaveText('Page 2 of 3')
  const key = placeKey(member.id, entry.id)
  await expect.poll(async () => (await localPlace(page, key))?.page ?? null).toBe(1)
  await closeComic(page)
  await expect.poll(async () => (await recordShell(member.email, title))[0]?.progress_page ?? null).toBe(2)
  const receiptsOnline = await progressReceipts(member.id)

  // Offline (same document, no reload): reopen from the exact local place, turn to the end.
  await network.goOffline()
  await page.getByTestId('book.read').click()
  await expect(page.getByTestId('comic.reader')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('comic.pageIndicator')).toHaveText('Page 2 of 3', { timeout: 20_000 })
  await showControls(page)
  await page.getByTestId('comic.next').click()
  await expect(page.getByTestId('comic.pageIndicator')).toHaveText('Page 3 of 3')
  await expect.poll(async () => (await localPlace(page, key))?.page ?? null).toBe(2)
  await closeComic(page)
  // The offline progress queues in the outbox once; the server still has page 2.
  await expect.poll(async () => (await outboxFor(page, member.id)).map((item) => item.action)).toEqual(['update_progress'])
  await expect.poll(async () => (await outboxFor(page, member.id))[0]?.args?.p_entry_id).toBe(entry.id)
  expect((await recordShell(member.email, title))[0]?.progress_page ?? null).toBe(2)
  expect(await progressReceipts(member.id)).toBe(receiptsOnline)

  // Back online: the ordinary Library progress syncs exactly once and the outbox drains.
  await network.goOnline()
  await expect.poll(async () => (await outboxFor(page, member.id)).length, { timeout: 15_000 }).toBe(0)
  await expect.poll(async () => (await recordShell(member.email, title))[0]?.progress_page ?? null).toBe(3)
  await expect.poll(() => progressReceipts(member.id)).toBe(receiptsOnline + 1)

  // Finish is explicit; unlink removes the device copy and record.
  await finishExplicitly(page)
  await expect.poll(async () => (await recordShell(member.email, title))[0]?.outcome ?? null).toBe('finished')
  await unlinkComic(page)
}
