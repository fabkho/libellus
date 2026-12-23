import { expect, type Page } from '@playwright/test'
import { readPrecacheManifest } from '../perf/precache'
import { test } from './fixtures'
import { shelve } from './readerSupport'
import { goto, signedIn } from './support'

// Keep the real worker enabled: a copied shell or a Playwright route would not test Workbox.
test.use({ browserName: 'chromium', serviceWorkers: 'allow' })

const latest = '/_nuxt/builds/latest.json'

async function fromShell(page: Page, path: string, testId: string) {
  const response = await page.goto(path)
  expect(response?.status(), path).toBe(200)
  expect(response?.fromServiceWorker(), path).toBe(true)
  await expect(page.getByTestId(testId)).toBeVisible()
}

test('one cached document opens the app at unvisited routes offline', async ({ context, page, request, baseURL }) => {
  const failed: string[] = []
  context.on('requestfailed', (req) => {
    if (req.serviceWorker()) failed.push(new URL(req.url()).pathname)
  })
  context.on('response', (res) => {
    if (res.request().serviceWorker() && res.status() >= 400) failed.push(`${res.status()} ${new URL(res.url()).pathname}`)
  })

  const first = await page.goto('/sign-in')
  expect(first?.status()).toBe(200)
  expect(first?.fromServiceWorker()).toBe(false)
  await expect(page.getByTestId('signIn.email')).toBeVisible()
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state)).toBe('activated')

  const metadata = await request.get(latest)
  expect(metadata.ok()).toBe(true)
  const { id } = await metadata.json() as { id: string }
  const versioned = `/_nuxt/builds/meta/${id}.json`
  const script = await request.get('/sw.js')
  expect(script.ok()).toBe(true)
  const expectedPaths = readPrecacheManifest(await script.text())
    .map(({ url }) => new URL(url, baseURL))
    .filter((url) => url.href !== new URL(latest, baseURL).href)
    .map((url) => url.pathname)
  expect(expectedPaths).toContain(versioned)

  const actual = await page.evaluate(async () => {
    const names = (await caches.keys()).filter((name) => name.startsWith('workbox-precache-'))
    const entries = []
    for (const name of names) {
      const cache = await caches.open(name)
      for (const key of await cache.keys()) {
        const response = await cache.match(key)
        entries.push({
          path: new URL(key.url).pathname,
          html: response?.headers.get('content-type')?.startsWith('text/html') ?? false,
          status: response?.status,
        })
      }
    }
    return entries
  })
  expect(actual.map(({ path }) => path).sort()).toEqual(expectedPaths.sort())
  expect(actual.filter(({ html }) => html).map(({ path }) => path)).toEqual(['/'])
  expect(actual.filter(({ status }) => status !== 200)).toEqual([])
  expect(failed).toEqual([])

  // A new install without a member's device copy can still open the cached sign-in screen.
  await context.setOffline(true)
  await fromShell(page, '/sign-in', 'signIn.email')
  await context.setOffline(false)

  const member = await signedIn(page)
  const entry = await shelve(member, 'The Windup Library', 'reading')
  await goto(page, '/')
  await expect(page.getByTestId('home.entryTitle')).toHaveText(entry.book.title)

  // A Function still answers under /r/ even when a worker controls the page.
  const missing = await page.goto('/r/not-a-token')
  expect(missing?.status()).toBe(404)
  expect(missing?.fromServiceWorker()).toBe(false)

  // Close the live document. These hard navigations can't use a Nuxt route we warmed in memory.
  await page.close()
  await context.setOffline(true)
  const reopened = await context.newPage()
  await fromShell(reopened, '/', 'home.entryTitle')
  await expect(reopened.getByTestId('home.entryTitle')).toHaveText(entry.book.title)
  await fromShell(reopened, '/library', 'library.segment.reading')
  await fromShell(reopened, '/library/', 'library.segment.reading')
  await fromShell(reopened, '/profile', 'profile.settings')
  await fromShell(reopened, `/book/${entry.book.id}`, 'book.title')
  await expect(reopened.getByTestId('book.title')).toHaveText(entry.book.title)
  await fromShell(reopened, '/collections', 'collections.title')
  await fromShell(reopened, '/friends/people', 'people.title')
  await fromShell(reopened, '/?search=1', 'search.query')

  expect(await reopened.evaluate(async (path) => {
    const response = await fetch(path)
    return response.ok && (await response.json()).id
  }, versioned)).toBe(id)
  expect(await reopened.evaluate(async () => (await fetch('/icon-192.png?v=4')).ok)).toBe(true)
})
