/**
 * The service worker's runtime-caching routes (previously `pwa.workbox.runtimeCaching` in
 * nuxt.config.ts; with the `buildSW` strategy the routes live in the worker's own code —
 * sw/sw.js turns these entries into `registerRoute` calls). Regal's part comes from
 * regal.assets.ts, the single source the build config and the worker both read.
 */
import { regalAssets } from '../regal.assets'
import { COMIC_MANIFEST_MARKER, comicAssetRuntimeCaching, comicCacheNames, parseComicManifest } from '../comic.assets'

// The runtime-caching routes: the non-Regal ones always; Regal's part (regal.assets.ts, the single
// source the build config and the worker both read) only when the build has Regal, with the two
// flags injected at build time (`pwa.buildSW.define`, nuxt.config.ts) — `process` does not exist in
// a service worker, and with the flags as plain literals the bundle's dead-code elimination drops
// Regal's rules — and this file's whole Regal branch — from `sw.js` when the build has no Regal
// (the fork build).
declare const __REGAL_ENABLED__: boolean
declare const __REGAL_LIBRARY_SRC__: string

const regalRoutes: ReturnType<typeof regalAssets>['runtimeCaching'] = []
if (__REGAL_ENABLED__) regalRoutes.push(...regalAssets(__REGAL_ENABLED__, __REGAL_LIBRARY_SRC__).runtimeCaching)

// The build injects this build's own comic manifest (comic.build.ts, pwa.buildSW.define.__LIBELLUS_COMIC_MANIFEST__).
// A dev/placeholder value parses to null: no comic routes, no comic fetches.
declare const __LIBELLUS_COMIC_MANIFEST__: string
export const comicManifest = parseComicManifest(
  typeof __LIBELLUS_COMIC_MANIFEST__ === 'string' ? __LIBELLUS_COMIC_MANIFEST__ : COMIC_MANIFEST_MARKER,
)
export const comicCaches = comicCacheNames(comicManifest)
const comicRoutes = comicAssetRuntimeCaching(comicManifest)

export const runtimeCaching = [
  ...regalRoutes,
  ...comicRoutes,
  {
    // The barcode decoder, as the scanner asks for it. Cache first: the file's name carries its hash.
    urlPattern: ({ url }) => /\/_nuxt\/zxing[^/]*\.(js|wasm)$/.test(url.pathname),
    handler: 'CacheFirst',
    options: { cacheName: 'libellus-barcode-decoder', expiration: { maxEntries: 4 } },
  },
  {
    // The ebook reader, as the app fetches it ahead or the Book page asks for it. Cache first: the
    // file's name carries its hash. Two files a release (script, styles): a few releases' worth.
    urlPattern: ({ url }) => /\/_nuxt\/ebook-reader[^/]*\.(js|css)$/.test(url.pathname),
    handler: 'CacheFirst',
    options: { cacheName: 'libellus-reader', expiration: { maxEntries: 6 } },
  },
  {
    // Covers as an <img> asks for them (no-cors: an opaque answer, which
    // is fine to keep and show). A cover read with CORS (its thumbhash
    // while a Book is added) goes to the network, never to an opaque copy
    // it could not read. Cache first: a cover at an address never changes.
    urlPattern: ({ request, url }) =>
      request.destination === 'image' &&
      request.mode === 'no-cors' &&
      (/(^|\.)mzstatic\.com$/.test(url.hostname) ||
        url.hostname === 'covers.openlibrary.org' ||
        url.hostname === 'i.gr-assets.com' ||
        url.hostname === 'assets.hardcover.app'),
    handler: 'CacheFirst',
    options: {
      cacheName: 'libellus-covers',
      // Opaque answers have status 0; keep them, and the real 200s.
      cacheableResponse: { statuses: [0, 200] },
      // Bounded: the oldest covers go first, and everything goes before
      // the browser runs out of room for the rest of the app.
      expiration: { maxEntries: 400, maxAgeSeconds: 60 * 60 * 24 * 180, purgeOnQuotaError: true },
    },
  },
  {
    // Covers through our own cache (`/cover`, functions/cover.js, a Pages Function): same origin, so a real
    // answer (a status 200, readable by a texture's CORS read too), never an opaque one. Cache first: the
    // address names the cover and its width, and the answer never changes. Only a 200 is kept (a 502 is
    // `no-store`, and a Pages deployment without the Function answers the app shell, HTML, which is not an
    // image). Fewer than the host's own: a cover is one entry here at most per width.
    urlPattern: ({ request, url }) => url.pathname === '/cover' && url.origin === self.location.origin && request.destination !== 'document',
    handler: 'CacheFirst',
    options: {
      cacheName: 'libellus-cover-cache',
      cacheableResponse: { statuses: [200], headers: { 'Cache-Control': 'public, max-age=31536000, immutable' } },
      expiration: { maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 180, purgeOnQuotaError: true },
    },
  },
  {
    // Our own stored copies of covers (`/c/<key>/<width>`, functions/c/[[path]].js, docs/plans/owned-covers.md §5): same
    // origin, a real answer (status 200), and content-addressed, so a kept copy is never stale. Only a 200 is kept (a
    // missing object is a 404 `no-store`). At most 1,500 of the ~20 MB the copies take on a device; sign-out empties the
    // cache with the rest of what the member looked at (data/localData.ts, MEMBER_CACHES).
    urlPattern: ({ request, url }) => url.origin === self.location.origin && url.pathname.startsWith('/c/') && request.destination !== 'document',
    handler: 'CacheFirst',
    options: {
      cacheName: 'libellus-own-covers',
      // A 200 that says it is a stored copy (`OWN_COVER_CACHE_CONTROL`, app/utils/ownCoverPath.ts): without the header a
      // deployment without the Function answers the app shell (HTML, a 200) and it would be kept for a year.
      cacheableResponse: { statuses: [200], headers: { 'Cache-Control': 'public, max-age=31536000, immutable' } },
      expiration: { maxEntries: 1500, maxAgeSeconds: 60 * 60 * 24 * 365, purgeOnQuotaError: true },
    },
  },
  {
    // Authors' portraits on their pages (#167, Wikimedia Commons' thumbnails), kept like covers
    // so a page opened before shows its portrait offline too. Fewer: one per author page.
    urlPattern: ({ request, url }) =>
      request.destination === 'image' && request.mode === 'no-cors' && /^(upload|thumb)\.wikimedia\.org$/.test(url.hostname),
    handler: 'CacheFirst',
    options: {
      cacheName: 'libellus-portraits',
      cacheableResponse: { statuses: [0, 200] },
      expiration: { maxEntries: 60, maxAgeSeconds: 60 * 60 * 24 * 180, purgeOnQuotaError: true },
    },
  },
]
