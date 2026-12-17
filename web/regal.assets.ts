/**
 * Regal's pieces that the service worker needs (regal.config.ts re-exports these; nuxt.config.ts and
 * sw/runtime-caching.ts import them). In its own module so the service worker can import it without
 * dragging `nuxt/kit` into the bundle.
 */

/** Whether this build has Regal: LIBELLUS_REGAL=1 (or `true`). */
export const REGAL_ENABLED = /^(1|true)$/i.test(process.env.LIBELLUS_REGAL?.trim() ?? '')

/**
 * The published library file Regal shows (NUXT_PUBLIC_REGAL_LIBRARY_SRC; the owner's is the one
 * her portfolio shows, whose CORS allows BetterReads). Empty without Regal.
 */
export const REGAL_LIBRARY_SRC = REGAL_ENABLED ? (process.env.NUXT_PUBLIC_REGAL_LIBRARY_SRC?.trim() ?? '') : ''

/**
 * The service worker's part (nuxt.config.ts, pwa.buildSW): what it leaves out, and how it keeps it
 * once fetched. Without Regal nothing: no chunk, no file, no routes.
 */
export function regalAssets() {
  if (!REGAL_ENABLED) return { globIgnores: [] as string[], runtimeCaching: [] }
  const code = [
    {
      // The chunk, its stylesheet and the fonts, as the shelf asks for them. Cache first: the names carry their hash.
      urlPattern: ({ url }: { url: URL }) => /^\/(_nuxt\/regal(?:-[a-z]+)?\.[^/]+\.(js|css)|_fonts\/[^/]+)$/.test(url.pathname),
      handler: 'CacheFirst' as const,
      // Thirty days since last use: the hash in a name never comes back, so a release's 1.2 MB reel chunk goes once the next one is in use.
      options: { cacheName: 'libellus-shelf-code', expiration: { maxEntries: 60, maxAgeSeconds: 60 * 60 * 24 * 30, purgeOnQuotaError: true } },
    },
    {
      // A member's shelf (built on the device): the covers Regal reads with CORS as textures (the
      // top of the pile, a Book taken out), from the hosts covers come from. Cache first: a cover at
      // an address never changes. Only readable answers (an opaque one could not be a texture).
      urlPattern: ({ request, url }: { request: Request; url: URL }) =>
        request.mode === 'cors' &&
        request.destination === '' &&
        (/(^|\.)mzstatic\.com$/.test(url.hostname) || url.hostname === 'covers.openlibrary.org'),
      handler: 'CacheFirst' as const,
      options: {
        cacheName: 'libellus-shelf-covers',
        cacheableResponse: { statuses: [200] },
        expiration: { maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 180, purgeOnQuotaError: true },
      },
    },
  ]
  const globIgnores = ['**/regal.*.js', '**/regal.*.css', '**/regal-*.js', '**/regal-*.css', '_fonts/**', 'models/**']
  if (!REGAL_LIBRARY_SRC) return { globIgnores, runtimeCaching: code }
  const href = new URL(REGAL_LIBRARY_SRC).href
  const origin = new URL(REGAL_LIBRARY_SRC).origin
  return {
    globIgnores,
    runtimeCaching: [
      ...code,
      {
        // The library file: the newest when there is a connection, the last one seen without.
        urlPattern: ({ url }: { url: URL }) => url.href === href,
        handler: 'NetworkFirst' as const,
        options: { cacheName: 'libellus-shelf-library', networkTimeoutSeconds: 6, expiration: { maxEntries: 2 } },
      },
      {
        // Its images (fronts, Spines, backs, the pile's small copies), read with CORS as WebGL
        // textures, from the file's host. Cache first: a published image keeps its address. Bounded,
        // and the first to go.
        urlPattern: ({ request, url }: { request: Request; url: URL }) =>
          url.origin === origin && request.destination !== 'document' && /\.(webp|jpe?g|png)$/.test(url.pathname),
        handler: 'CacheFirst' as const,
        options: {
          cacheName: 'libellus-shelf-images',
          expiration: { maxEntries: 500, maxAgeSeconds: 60 * 60 * 24 * 90, purgeOnQuotaError: true },
        },
      },
    ],
  }
}
