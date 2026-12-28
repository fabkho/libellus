import type { Page } from '@playwright/test'
import { readPrecacheManifest } from '../perf/precache'

/**
 * The service worker's part in an offline flow (offline-sync.spec.ts, delete-account-offline.spec.ts): the fixture
 * blocks the service worker (`playwright.config.ts`), so the installed app's precache is mirrored here: every precached
 * file in `/sw.js` is kept and answers the same address offline, and any address opens the app, as the worker's
 * navigateFallback does. With lazy-mounted sheets/search, the precache (not only the files the page happened to load)
 * is what lets them open offline. Supabase is out of reach offline, as on a phone. Chromium only: WebKit's driver cannot
 * answer a page load from a route while the context is offline.
 */
/** The service worker's part (see above). Returns how to go offline and back. */
export async function keepShell(page: Page, baseURL: string) {
  const origin = new URL(baseURL).origin
  type Kept = { status: number; headers: Record<string, string>; body: Buffer }
  const shell = new Map<string, Kept>()
  // Any address opens the app, as the service worker's navigateFallback does.
  let appPage: Kept | undefined
  let offline = false
  await page.route(
    (url) => /^https?:$/.test(url.protocol) && url.origin === origin,
    async (route) => {
      const request = route.request()
      if (offline) {
        const kept = shell.get(request.url()) ?? (request.isNavigationRequest() ? appPage : undefined)
        return kept ? route.fulfill(kept) : route.abort('internetdisconnected')
      }
      const response = await route.fetch()
      const kept = { status: response.status(), headers: response.headers(), body: await response.body() }
      if (request.method() === 'GET') shell.set(request.url(), kept)
      if (request.isNavigationRequest()) appPage = kept
      await route.fulfill(kept)
    },
  )

  // Mirror the real service worker's precache before any flow goes offline: fetch every precached JS/CSS/woff2 file
  // online and keep it, so lazy chunks answer after goOffline just as Workbox's precache does. Failures for entries
  // no offline flow needs are ignored.
  const script = await page.request.get(`${origin}/sw.js`)
  if (script.ok()) {
    const urls = readPrecacheManifest(await script.text())
      .map(({ url }) => new URL(url, `${origin}/`).href)
      .filter((url) => {
        const path = new URL(url).pathname
        return path.startsWith('/_nuxt/') && /\.(?:js|css|woff2)$/.test(path)
      })
    await Promise.all(
      urls.map(async (url) => {
        if (shell.has(url)) return
        try {
          const response = await page.request.get(url)
          if (!response.ok()) return
          shell.set(url, { status: response.status(), headers: response.headers(), body: await response.body() })
        } catch {
          // An entry no offline flow needs.
        }
      }),
    )
  }

  return {
    async goOffline() {
      offline = true
      await page.context().setOffline(true)
    },
    async goOnline() {
      offline = false
      await page.context().setOffline(false)
    },
  }
}
