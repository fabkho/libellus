/**
 * The app's Content-Security-Policy and its violation-reporting endpoints, in one place.
 *
 * The policy is the same for static answers (`web/public/_headers`, generated from here by
 * `pnpm csp:headers`) and for the Pages Function that answers `/r/` (functions/r/[[path]].js
 * imports these constants): no second hand-maintained copy. It stays report-only for now
 * (`Content-Security-Policy-Report-Only`, issue #142); enforcement is a later rename.
 *
 * Every host the app loads from is listed here: Supabase (API, functions, realtime), Apple and
 * Open Library (search, covers, their thumbhash read with CORS), the owner's shelf
 * (`books.fabkho.dev`, Regal's textures as blobs), a voice message (`media-src`: the recording as
 * a blob, and a message's sound from Supabase Storage; `connect-src` covers the upload and
 * signing), the barcode decoder (WebAssembly), Sentry's EU ingest, Cloudflare Web Analytics,
 * the built-in reader's `blob:` frames and `style-src blob:`, MyMemory (Translate) and Wiktionary
 * (Define). Covers come from any https host (an imported Book keeps its own). `'unsafe-inline'`
 * for scripts is still needed by the theme boot script, the import map and Nuxt's runtime config.
 */
export const CSP_REPORT_GROUP = 'csp-endpoint'
export const CSP_REPORT_PATH = '/csp-report'
/** Absolute: `Reporting-Endpoints` names one address, production's (the alias and previews report here too). */
export const CSP_REPORT_ENDPOINT = `https://betterreads.de${CSP_REPORT_PATH}`

export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://static.cloudflareinsights.com",
  "style-src 'self' 'unsafe-inline' blob:",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https://*.ingest.de.sentry.io https://*.supabase.co wss://*.supabase.co https://books.fabkho.dev https://itunes.apple.com https://openlibrary.org https://covers.openlibrary.org https://*.mzstatic.com https://i.gr-assets.com https://assets.hardcover.app https://cloudflareinsights.com https://api.mymemory.translated.net https://en.wiktionary.org",
  "frame-src 'self' blob:",
  "media-src 'self' blob: https://*.supabase.co",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  `report-to ${CSP_REPORT_GROUP}`,
  `report-uri ${CSP_REPORT_PATH}`,
].join('; ')

/** The two response headers that carry the policy and where its reports go. */
export const CSP_HEADERS = {
  'Reporting-Endpoints': `${CSP_REPORT_GROUP}="${CSP_REPORT_ENDPOINT}"`,
  'Content-Security-Policy-Report-Only': CONTENT_SECURITY_POLICY,
} as const
