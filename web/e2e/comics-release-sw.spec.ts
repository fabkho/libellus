import { expect, type Page } from '@playwright/test'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { test } from './fixtures'
import {
  builtComicManifest,
  clearComicCaches,
  closeComic,
  comicCacheState,
  comicRecords,
  deleteComicCacheEntries,
  finishExplicitly,
  localFiles,
  localPlace,
  openBook,
  openComic,
  outboxFor,
  pdf,
  pdfFixture,
  pickFile,
  placeKey,
  progressReceipts,
  recordShell,
  shelveReading,
  showControls,
  turnPage,
  unlinkComic,
} from './comicsRelease'
import { openReader, shelve, withEbook } from './readerSupport'
import { goto, recordedApple, signedIn, untilStill } from './support'

/**
 * Manga V1 real service-worker gate, Chromium on the actual generated static build
 * and real local stack: the real Workbox precache and CacheFirst comic routes (no
 * route stubs). Verifies the EPUB-only path requests no comic/PDF.js asset, the comic lazy group's warm/cold/evicted behavior under the worker, exact offline resume and a single queued progress sync,
 * and safe readiness/recovery when a helper or worker is missing. The two-build A -> B
 * update gate is in e2e-update/comics-release.spec.ts.
 */
test.use({
  browserName: 'chromium',
  serviceWorkers: 'allow',
  chunksMayBeMissing: true,
  launchOptions: { args: ['--disable-features=LocalNetworkAccessChecks'] },
})

test.beforeEach(async ({ page }) => {
  await recordedApple(page)
})

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

async function activated(page: Page) {
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state ?? null), { timeout: 20_000 }).toBe('activated')
}


/** Let Home put the Library on the device (so an offline reload has it), then reopen the Book online. */
async function primeForOffline(page: Page, entry: { book: { id: string; title: string } }) {
  await page.getByTestId('book.sheet.close').click()
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await goto(page, '/')
  await expect(page.getByTestId('home.entryTitle')).toContainText(entry.book.title)
  await openBook(page, entry as never)
}

async function controlled(page: Page) {
  await activated(page)
  const response = await page.reload()
  expect(response?.fromServiceWorker()).toBe(true)
  await untilStill(page)
}

test('the EPUB-only path requests no comic/PDF.js asset and the Workbox precache holds none', async ({ page }) => {
  const comicRequests: string[] = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/_nuxt/comic') || path.startsWith('/pdfjs/')) comicRequests.push(path)
  })
  const member = await signedIn(page)
  await activated(page)
  const entry = await shelve(member, 'Metamorphosis', 'reading')
  await withEbook(page, entry)
  const reader = await openReader(page)
  await expect(reader).toHaveAttribute('data-ready', 'true')
  await untilStill(page)
  expect(comicRequests).toEqual([])
  expect(await comicCacheState(page)).toEqual({})
  const precached = await page.evaluate(async () => {
    const paths: string[] = []
    for (const name of await caches.keys()) {
      if (!name.startsWith('workbox-precache-')) continue
      const cache = await caches.open(name)
      for (const key of await cache.keys()) paths.push(new URL(key.url).pathname)
    }
    return paths
  })
  expect(precached.length).toBeGreaterThan(0)
  expect(precached.some((path) => path.startsWith('/_nuxt/comic-') || path.startsWith('/pdfjs/'))).toBe(false)
})

test('the real worker serves the PDF comic group, exact offline resume and one queued progress sync', async ({ page }) => {
  const member = await signedIn(page)
  await controlled(page)
  const title = 'SW PDF'
  const entry = await shelveReading(member, title, 3)
  await openBook(page, entry)
  await pickFile(page, 'bookOptions.addEbook', pdf('sw.pdf', pdfFixture('linearized.pdf')))
  await expect(page.getByTestId('book.ebook')).toContainText(en.bookEbook.pdfLine, { timeout: 20_000 })
  await expect(page.getByTestId('book.ebookReadiness')).toHaveText(en.comics.readiness.ready, { timeout: 25_000 })

  const manifest = builtComicManifest()
  const shared = need(manifest.groups.shared).cacheName
  const pdfGroup = need(manifest.groups.pdf).cacheName
  const caches = await comicCacheState(page)
  expect(Object.keys(caches).sort()).toEqual([pdfGroup, shared].sort())
  expect(caches[pdfGroup]).toEqual([...need(manifest.groups.pdf).files].sort())
  expect(caches[shared]).toEqual([...need(manifest.groups.shared).files].sort())
  expect(need(caches[pdfGroup]).some((path) => path.startsWith('/pdfjs/'))).toBe(true)
  expect(need(caches[pdfGroup]).some((path) => path.includes('/_nuxt/comic-pdf-worker-'))).toBe(true)
  expect(Object.values(caches).flat().some((path) => path.includes('comic-cbz') || path.includes('comic-images'))).toBe(false)
  expect((await comicRecords(page)).filter((record) => record.state === 'linked')).toHaveLength(1)
  expect((await localFiles(page)).some((path) => path.includes('/comics/objects/'))).toBe(true)

  // Read online once to page 2, close: the exact place and Library progress are saved.
  await openComic(page, 3)
  await showControls(page)
  await turnPage(page)
  await expect(page.getByTestId('comic.pageIndicator')).toHaveText('Page 2 of 3')
  const key = placeKey(member.id, entry.id)
  await expect.poll(async () => (await localPlace(page, key))?.page ?? null).toBe(1)
  await closeComic(page)
  await expect.poll(async () => (await recordShell(member.email, title))[0]?.progress_page ?? null).toBe(2)
  const receiptsOnline = await progressReceipts(member.id)

  await primeForOffline(page, entry)
  // Offline hard reload: the real worker serves the shell; the comic group opens from its CacheFirst cache.
  const swComicResponses: string[] = []
  page.on('response', (response) => {
    if (!response.fromServiceWorker()) return
    const path = new URL(response.url()).pathname
    if (path.startsWith('/_nuxt/comic-') || path.startsWith('/pdfjs/')) swComicResponses.push(path)
  })
  await page.context().setOffline(true)
  const reload = await page.reload()
  expect(reload?.status()).toBe(200)
  expect(reload?.fromServiceWorker()).toBe(true)
  await expect(page.getByTestId('book.title')).toContainText(entry.book.title)
  await untilStill(page)
  await expect(page.getByTestId('book.ebook')).toContainText(en.bookEbook.pdfLine)
  await expect(page.getByTestId('book.ebookReadiness')).toHaveText(en.comics.readiness.ready, { timeout: 15_000 })
  await page.getByTestId('book.read').click()
  await expect(page.getByTestId('comic.reader')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('comic.pageIndicator')).toHaveText('Page 2 of 3', { timeout: 20_000 })
  expect(swComicResponses.length, 'comic assets were served by the real service worker offline').toBeGreaterThan(0)
  await showControls(page)
  await turnPage(page)
  await expect(page.getByTestId('comic.pageIndicator')).toHaveText('Page 3 of 3')
  await expect.poll(async () => (await localPlace(page, key))?.page ?? null).toBe(2)
  await closeComic(page)
  await expect.poll(async () => (await outboxFor(page, member.id)).map((item) => item.action)).toEqual(['update_progress'])
  expect((await recordShell(member.email, title))[0]?.progress_page ?? null).toBe(2)
  expect(await progressReceipts(member.id)).toBe(receiptsOnline)

  // Back online: the one queued write syncs exactly once; then Finish and unlink.
  await page.context().setOffline(false)
  await expect.poll(async () => (await outboxFor(page, member.id)).length, { timeout: 15_000 }).toBe(0)
  await expect.poll(async () => (await recordShell(member.email, title))[0]?.progress_page ?? null).toBe(3)
  await expect.poll(() => progressReceipts(member.id)).toBe(receiptsOnline + 1)
  await finishExplicitly(page)
  await expect.poll(async () => (await recordShell(member.email, title))[0]?.outcome ?? null).toBe('finished')
  await unlinkComic(page)
})

async function pdfBook(page: Page, title: string) {
  const member = await signedIn(page)
  await controlled(page)
  const entry = await shelveReading(member, title, 3)
  await openBook(page, entry)
  await pickFile(page, 'bookOptions.addEbook', pdf('recovery.pdf', pdfFixture('linearized.pdf')))
  await expect(page.getByTestId('book.ebook')).toContainText(en.bookEbook.pdfLine, { timeout: 20_000 })
  await expect(page.getByTestId('book.ebookReadiness')).toHaveText(en.comics.readiness.ready, { timeout: 25_000 })
  const manifest = builtComicManifest()
  const pdfGroup = need(manifest.groups.pdf).cacheName
  const helper = need(need(manifest.groups.pdf).files.find((path) => path.startsWith('/pdfjs/cmaps/')))
  const worker = need(need(manifest.groups.pdf).files.find((path) => path.includes('/_nuxt/comic-pdf-worker-')))
  return { member, entry, title, manifest, pdfGroup, helper, worker }
}

test('one evicted helper while offline shows missing readiness and message, then the next online read recovers', async ({ page }) => {
  const { entry, title, helper } = await pdfBook(page, 'SW Evicted')
  await primeForOffline(page, entry)
  await deleteComicCacheEntries(page, [helper])
  await page.context().setOffline(true)
  const evictedReload = await page.reload()
  expect(evictedReload?.fromServiceWorker()).toBe(true)
  await expect(page.getByTestId('book.title')).toContainText(entry.book.title)
  await untilStill(page)
  await expect(page.getByTestId('book.ebookReadiness')).toHaveText(en.comics.readiness.missing_assets, { timeout: 15_000 })
  await page.getByTestId('book.read').click()
  await expect(page.getByTestId('book.comicReadFailed')).toHaveText(en.comics.error.missing_assets, { timeout: 20_000 })
  await expect(page.getByTestId('comic.reader')).toHaveCount(0)
  await page.context().setOffline(false)
  await page.getByTestId('book.read').click()
  await expect(page.getByTestId('comic.reader')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('comic.pageIndicator')).toHaveText('Page 1 of 3', { timeout: 20_000 })
  await closeComic(page)
  expect(title.length).toBeGreaterThan(0)
})

test('readiness re-checks to ready after a missing asset is refilled by a successful read', async ({ page }) => {
  const { entry, helper } = await pdfBook(page, 'SW Readiness')
  await primeForOffline(page, entry)
  await deleteComicCacheEntries(page, [helper])
  await page.context().setOffline(true)
  await page.reload()
  await expect(page.getByTestId('book.ebookReadiness')).toHaveText(en.comics.readiness.missing_assets, { timeout: 15_000 })
  await page.context().setOffline(false)
  await page.getByTestId('book.read').click()
  await expect(page.getByTestId('comic.reader')).toBeVisible({ timeout: 20_000 })
  await closeComic(page)
  // The successful retry refilled the complete group, so the Book's readiness must no longer say missing.
  await expect(page.getByTestId('book.ebookReadiness')).toHaveText(en.comics.readiness.ready, { timeout: 15_000 })
})

test('an empty comic cache offline shows cold-offline readiness and message, then online retry warms and opens', async ({ page }) => {
  const { entry } = await pdfBook(page, 'SW Cold')
  await primeForOffline(page, entry)
  await clearComicCaches(page)
  expect(await comicCacheState(page)).toEqual({})
  await page.context().setOffline(true)
  const coldReload = await page.reload()
  expect(coldReload?.fromServiceWorker()).toBe(true)
  await expect(page.getByTestId('book.title')).toContainText(entry.book.title)
  await untilStill(page)
  await expect(page.getByTestId('book.ebookReadiness')).toHaveText(en.comics.readiness.cold_offline, { timeout: 15_000 })
  await page.getByTestId('book.read').click()
  await expect(page.getByTestId('book.comicReadFailed')).toHaveText(en.comics.error.cold_offline, { timeout: 20_000 })
  await expect(page.getByTestId('comic.reader')).toHaveCount(0)
  await page.context().setOffline(false)
  await page.getByTestId('book.read').click()
  await expect(page.getByTestId('comic.reader')).toBeVisible({ timeout: 20_000 })
  await closeComic(page)
})

test('a cold reloaded page offline says cold_offline for Read now, never unavailable or a blank reader', async ({ page }) => {
  const { entry } = await pdfBook(page, 'SW Cold Read')
  await primeForOffline(page, entry)
  await clearComicCaches(page)
  expect(await comicCacheState(page)).toEqual({})
  await page.context().setOffline(true)
  const reload = await page.reload()
  expect(reload?.fromServiceWorker()).toBe(true)
  await expect(page.getByTestId('book.title')).toContainText(entry.book.title)
  await untilStill(page)
  await page.getByTestId('book.read').click()
  await expect(page.getByTestId('book.comicReadFailed')).toHaveText(en.comics.error.cold_offline, { timeout: 20_000 })
  await expect(page.getByTestId('comic.reader')).toHaveCount(0)
})

test('a missing worker answers update_required (never a blank reader) and the next tap after it returns recovers', async ({ page }) => {
  const { worker } = await pdfBook(page, 'SW Worker Missing')
  await clearComicCaches(page)
  await page.context().route(`**${worker}`, (route) => route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' }))
  await page.getByTestId('book.read').click()
  await expect(page.getByTestId('book.comicReadFailed')).toHaveText(en.comics.error.update_required, { timeout: 20_000 })
  await expect(page.getByTestId('comic.reader')).toHaveCount(0)
  await page.context().unroute(`**${worker}`)
  await page.getByTestId('book.read').click()
  await expect(page.getByTestId('comic.reader')).toBeVisible({ timeout: 20_000 })
  await closeComic(page)
})

test('a missing helper answers update_required (never a blank reader) and the next tap after it returns recovers', async ({ page }) => {
  const { helper } = await pdfBook(page, 'SW Helper Missing')
  await clearComicCaches(page)
  await page.context().route(`**${helper}`, (route) => route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' }))
  await page.getByTestId('book.read').click()
  await expect(page.getByTestId('book.comicReadFailed')).toHaveText(en.comics.error.update_required, { timeout: 20_000 })
  await expect(page.getByTestId('comic.reader')).toHaveCount(0)
  await page.context().unroute(`**${helper}`)
  await page.getByTestId('book.read').click()
  await expect(page.getByTestId('comic.reader')).toBeVisible({ timeout: 20_000 })
  await closeComic(page)
})

test('a corrupt cached helper is deleted and reported offline, and an online read refills the complete group', async ({ page }) => {
  const { entry, manifest, pdfGroup, helper } = await pdfBook(page, 'SW Corrupt Cache')
  await primeForOffline(page, entry)
  await page.evaluate(async ({ path, group }) => {
    const cache = await caches.open(group)
    await cache.put(path, new Response('<html>not a cmap</html>', { status: 200, headers: { 'content-type': 'application/octet-stream' } }))
  }, { path: helper, group: pdfGroup })
  await page.context().setOffline(true)
  const corruptReload = await page.reload()
  expect(corruptReload?.fromServiceWorker()).toBe(true)
  await expect(page.getByTestId('book.title')).toContainText(entry.book.title)
  await untilStill(page)
  await expect(page.getByTestId('book.ebookReadiness')).toHaveText(en.comics.readiness.missing_assets, { timeout: 15_000 })
  await page.getByTestId('book.read').click()
  await expect(page.getByTestId('book.comicReadFailed')).toHaveText(en.comics.error.missing_assets, { timeout: 20_000 })
  await expect(page.getByTestId('comic.reader')).toHaveCount(0)
  await page.context().setOffline(false)
  await page.getByTestId('book.read').click()
  await expect(page.getByTestId('comic.reader')).toBeVisible({ timeout: 20_000 })
  await closeComic(page)
  expect((await comicCacheState(page))[pdfGroup]).toEqual([...need(manifest.groups.pdf).files].sort())
})

function need<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('expected value')
  return value
}
