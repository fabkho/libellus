import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { devices, webkit, type BrowserContext } from '@playwright/test'
import { test as base } from './fixtures'
import { epubProseRegression, releaseJourney } from './comicsReleaseJourneys'

/**
 * Manga V1 release journeys on the static build + real local stack in WebKit.
 * The EPUB prose regression must hold here as everywhere; the comic journeys
 * assert the full contract.
 *
 * Playwright's ephemeral WebKit context has no persistent origin private file
 * system (`navigator.storage.getDirectory()` fails), so these tests run in a
 * persistent WebKit context with a temporary profile, cleaned up afterwards.
 */
const test = base.extend<{ context: BrowserContext }>({
  context: async ({ baseURL }, use) => {
    const { defaultBrowserType: _, ...iphone } = devices['iPhone 15']
    const profile = await mkdtemp(join(tmpdir(), 'libellus-webkit-profile-'))
    try {
      const context = await webkit.launchPersistentContext(profile, {
        ...iphone,
        baseURL,
        reducedMotion: 'reduce',
        serviceWorkers: 'block',
      })
      try {
        await use(context)
      } finally {
        await context.close().catch(() => undefined)
      }
    } finally {
      await rm(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
    }
  },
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
