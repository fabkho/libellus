import { test } from './fixtures'
import { epubProseRegression, releaseJourney } from './comicsReleaseJourneys'

/**
 * Manga V1 release journeys: static storefront build + real local stack, Chromium.
 * The same journeys run in WebKit in comics-release-webkit.spec.ts; the real
 * service worker cold/warm/update gates are comics-release-sw.spec.ts and
 * e2e-update/comics-release.spec.ts.
 */
test.use({
  browserName: 'chromium',
  launchOptions: { args: ['--disable-features=LocalNetworkAccessChecks'] },
})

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
