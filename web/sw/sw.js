// The service worker (built by the PWA module's `buildSW` strategy: nuxt.config.ts, pwa.buildSW —
// this file is swSrc, the precache manifest is injected at `self.__WB_MANIFEST` and the bundle is
// emitted as /sw.js). Until @vite-pwa/nuxt 1 the generated worker took these features through the
// `importScripts` generateSW option, which workbox-build 8 removed; now the worker is our own code.
//
// The three feature scripts are importScripts'd, exactly as before (they are public files served at
// fixed addresses, kept fresh by public/_headers):
//   sw-sync.js   Background Sync for the outbox (#93)
//   sw-share.js  the share target's POST (#91, #131)
//   sw-push.js   Web Push ("Import done") and its notification click
importScripts('/sw-sync.js', '/sw-share.js', '/sw-push.js')

import { clientsClaim } from '@vite-pwa/workbox-swkit/core'
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from '@vite-pwa/workbox-swkit/precaching'
import { NavigationRoute, registerRoute } from '@vite-pwa/workbox-swkit/routing'
import { CacheFirst, NetworkFirst } from '@vite-pwa/workbox-swkit/strategies'
import { ExpirationPlugin } from '@vite-pwa/workbox-swkit/expiration'
import { CacheableResponsePlugin } from '@vite-pwa/workbox-swkit/cacheable-response'
import { comicManifest, runtimeCaching } from './runtime-caching'
import { comicCachePlugin, staleComicCacheNames } from '../comic.assets'

// The Nuxt PWA transform adds latest.json even if the glob does not select it. It's the mutable
// deployed-build pointer, not the current build's offline metadata under builds/meta/.
const latestBuild = new URL('/_nuxt/builds/latest.json', self.location).href
const precache = self.__WB_MANIFEST.filter(({ url }) => new URL(url, self.location).href !== latestBuild)

// A first install takes the page over at once (and, after "Update now", the new worker claims it):
// background sync and the app's own caches work without a reload. There is no skip-waiting on
// install, which is what `prompt` is for: a waiting worker only takes over when she says so.
precacheAndRoute(precache, {
  // The icon URLs carry ?v= to make browsers refetch a redrawn icon; the precache holds them without it.
  ignoreURLParametersMatching: [/^v$/],
})
cleanupOutdatedCaches()
clientsClaim()

// Comic asset caches are keyed by build/format group (libellus-comic-<group>-<revision>). A new
// worker drops caches from older revisions; a stale/evicted cache is re-verified by comicChunks.ts.
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    if (!comicManifest) return
    const names = await caches.keys()
    await Promise.all(staleComicCacheNames(names, comicManifest).map((name) => caches.delete(name)))
  })())
})

// The page asks for an update explicitly ("Update now", "Update and retry"): `$pwa.updateServiceWorker(true)`
// posts this message to the waiting worker. Only then does it take over; install never calls skipWaiting on
// its own, so prompt behaviour stays (docs/parity.md "App update").
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting()
})

// A member's public reading page and its Book cards (#171) always come from the network: the
// Pages Function in front of them (functions/r/[[path]].js) puts the link preview's tags into
// the shell and answers a dead link with a 404, which the precached shell would hide.
registerRoute(new NavigationRoute(createHandlerBoundToURL('/'), { denylist: [/^\/r(\/|$)/] }))

// The runtime caches (sw/runtime-caching.ts): the routes are registered after the precache route
// above, so a precached URL is answered from the precache first, as the generated worker did.
const STRATEGIES = { CacheFirst, NetworkFirst }
for (const { urlPattern, handler, options = {} } of runtimeCaching) {
  const { cacheableResponse, expiration, comic, ...strategyOptions } = options
  const plugins = []
  if (cacheableResponse) plugins.push(new CacheableResponsePlugin(cacheableResponse))
  if (expiration) plugins.push(new ExpirationPlugin(expiration))
  if (comic) plugins.push(comicCachePlugin(comicManifest))
  registerRoute(urlPattern, new STRATEGIES[handler]({ ...strategyOptions, plugins }))
}
