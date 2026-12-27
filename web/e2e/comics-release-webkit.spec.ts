import { test } from './fixtures'
import { epubProseRegression, releaseJourney } from './comicsReleaseJourneys'

/**
 * Manga V1 release journeys on the static build + real local stack in WebKit.
 * The EPUB prose regression must hold here as everywhere; the comic journeys
 * assert the full contract and fail on any WebKit gap (see the Q1 report for
 * the current `navigator.storage.getDirectory()` evidence).
 */
test.use({ browserName: 'webkit' })

test('an EPUB still links and opens in the prose reader without any comic or PDF.js request', async ({ page }) => {
  await epubProseRegression(page)
})

test('PDF: picker, link, read, offline exact resume, one progress sync, explicit Finish and unlink', async ({ page, baseURL }) => {
  await releaseJourney(page, baseURL!, 'pdf')
})

test('CBZ: picker, link, read, offline exact resume, one progress sync, explicit Finish and unlink', async ({ page, baseURL }) => {
  await releaseJourney(page, baseURL!, 'cbz')
})

test('loose images: picker with order, link, read, offline exact resume, one progress sync, explicit Finish and unlink', async ({ page, baseURL }) => {
  await releaseJourney(page, baseURL!, 'images')
})
