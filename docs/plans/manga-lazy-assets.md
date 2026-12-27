# Manga lazy assets and offline gate (B1 contract)

Status: delivered on `feat/manga-lazy-assets`; V1 scope PDF + CBZ + loose images. FXL/CBR/CB7/CBT have
no entries here. Source of truth: `web/comic.assets.ts` (shared pure config), `web/comic.build.ts`
(build emission/manifest/validation), `web/app/utils/comicChunks.ts` (app loader/cache), `web/sw/`
(runtime routes).

> Status note (Dec 2026): the shipped surface was narrowed to EPUB + unencrypted PDF; CBZ and loose
> images are deferred. The design below records the B1 work delivered on `feat/manga-lazy-assets`;
> the `cbz`/`images` groups and shared raster/ZIP chunking are no longer emitted, and the dormant
> reader-engine adapters stay in `packages/reader-engine` without being imported into the app.

## Asset groups and manifest

The build writes one versioned manifest (`version: 1`) into the lazy comic loader chunk
(`__LIBELLUS_COMIC_MANIFEST__` marker replaced in the client build) and into `sw.js` (through
`pwa.buildSW.define.__LIBELLUS_COMIC_MANIFEST__`, serialized after the client bundle is known).

Groups are `shared` (the lazy comic surface and `app/utils/comicChunks.ts` loader), `pdf`, `cbz`,
`images`. Each group has `revision` (hash of build id + PDF.js helper revision + complete file list)
and `cacheName = libellus-comic-<group>-<revision>`; `files` is the complete closure for that group.
The manifest also carries every file's `path`, `group`, `kind`, raw `bytes` (`0` = unknown for a
manifest-bearing chunk/worker asset; MIME/body checks still apply) and, for the fixed PDF helper
tree and text CSS, a SHA-256. `pdf` always contains the pinned same-origin helper map:

- `/pdfjs/cmaps/*.bcmap` (168)
- `/pdfjs/standard_fonts/*.{pfb,ttf}` (14)
- `/pdfjs/iccs/CGATS001Compat-v2-micro.icc`
- `/pdfjs/wasm/{jbig2,openjpeg,qcms_bg}.wasm` and `*_nowasm_fallback.js` (QuickJS and unused
  image decoders excluded)
- `/pdfjs/comic-pdf-text.css` (minimal `.textLayer` subset from `web/comic-pdf-text.css`)

`pdfjs-dist@6.5.438` is emitted from the installed package at build time (not committed); the build
fails if an emitted manifest asset is missing/empty, a group exceeds the C1 `COMIC_ASSET_CACHE_BYTES`
budget (32 MiB), a comic chunk/worker has an unprefixed filename, comic code is emitted without the
loader marker, or Workbox precache contains a manifest file, `/pdfjs/**`, or a precached JS/CSS file
with `PDFDataRangeTransport`/`pdfjsVersion`. The licence/notice files emitted beside `/pdfjs/**`
(`LICENSE`, `cmaps/LICENSE`, `standard_fonts/LICENSE_FOXIT`/`LICENSE_LIBERATION`, `iccs/LICENSE` and the
non-QuickJS `wasm/LICENSE_*` files) stay out of the runtime manifest/cache closure; `validateComicOutput`
fails if any is missing or empty.

## Naming and entry/precache guards

- Package/PDF.js chunks get `_nuxt/comic-<format>.[hash].js` via `chunkFileNames` (S0 approach, no
  global worker filename override). Shared components/loader get `_nuxt/comic-shared.[hash].js`.
- Format workers keep their natural entry basename: `comic-<format>-worker.ts` emits
  `comic-<format>-worker-<hash>.js` (P1 contract below); Nuxt's staging worker `comicWorker-<hash>.js`
  is carried by the same allowlist. The existing OPFS `worker-<hash>.js` and prose
  `ebook-reader*` facades/chunk names are untouched.
- `pwa.globIgnores` includes `comicAssets().globIgnores` (`**/comic-*.js`, `**/comic-*.css`,
  `**/pdfjs/**`). The build validation is the final gate even if a generic filename appears.
- `entry-guard.config.ts` rejects realtime as before **and** comic implementation (`packages/reader-engine/src/formats/`,
  `pdfjs-dist/`, `app/(components/)comics/`, `app/utils/comicChunks.ts`) or a comic-named chunk
  reachable by static imports from entry or from the prose `ebook-reader` closure. Pure contracts/
  geometry/limits root modules remain allowed. Dynamic imports from entry to comic chunks are allowed.
- `reader-prefetch.client.ts`, `readerChunks.ts`, `data/reader/{files,prefetch}.ts` remain EPUB-only and
  contain no comic imports/fetches. `comicChunks.ts` makes no top-level request.

## Service worker cache and app API

Runtime routes are generated from the same manifest in `sw/runtime-caching.ts`: one CacheFirst route
per non-empty group matching exactly the group's manifest same-origin paths, with its own revisioned
`cacheName`, `ExpirationPlugin({ maxEntries: group.files.length, maxAgeSeconds: 30 days, purgeOnQuotaError: true })`,
and `comicCachePlugin(manifest)` which only caches a 200 response whose MIME, body magic/HTML check,
byte length (when known) and SHA-256 (when present) verify. `sw.js` deletes stale `libellus-comic-*`
caches not in the current manifest on activate; `warmComicAssets` also drops stale caches after a
complete successful warm.

`web/app/utils/comicChunks.ts` API for I1/I2:

- `comicAssetMap(format, { origin? })`: same-origin C1 `DocumentAssetLocations`; PDF returns fixed
  `https://<origin>/pdfjs/{cmaps,standard_fonts,iccs,wasm}/`, cross-origin refused. `cbz`/`images`
  return `{}` (no app-supplied helper URLs).
- `comicPdfTextCssUrl(origin?)`: `/pdfjs/comic-pdf-text.css`. `loadComicFormat('pdf')` appends the
  link (once) after preflight; never on an EPUB-only path.
- `warmComicAssets(format, options?)`: preflights and caches the complete shared+format closure,
  verifying every response (rejects HTML 200 with JS MIME, wrong MIME/length/hash; removes corrupt
  cached entries). Throws `ComicAssetsError` with `state` = `cold_offline | missing_assets |
  update_required | storage_unavailable | unsupported` and `missingAssets`. `404/410` or a
  mismatched helper/chunk is `update_required` (stale shell, never cached); offline with nothing
  cached is `cold_offline`; offline after partial eviction is `missing_assets`.
- `missingComicAssets(format, options?)`: cache-only check (no network, does not create caches).
- `readComicReadiness(format, { copyPresent, online?, ...env })`: C1 `ReaderReadiness`
  (`missing_copy` / `cold_offline` / `missing_assets` / `storage_unavailable` / `ready`). Rechecks the
  cache each call (no durable ready flag), so controller changes/eviction are seen.
- `prefetchComic(format)` / `createComicPrefetcher(format, opts)`: background warm only online and
  not Save-Data, retries later on failure; call only for a linked/prepared comic, never EPUB-only.
- `loadComicFormat(format, opts?)`: warms the group first, then dynamically imports
  `packages/reader-engine/src/formats/<format>/index.ts` (globbed); a failed preflight never calls
  `import()`, so the module map is not poisoned. Optional `importer` seam for tests.
- `ensureComicAssets(format)`: joins the warm and resolves when ready (Read now / Prepare offline).

## P1 contract required for PDF

P1 adds (without editing B1 files):

1. `web/packages/reader-engine/src/formats/pdf/index.ts` as the lazy adapter root (the module B1
   imports); it must not import app code/Vue or CSS.
2. `web/packages/reader-engine/src/formats/pdf/comic-pdf-worker.ts` as the worker entry basename
   (imports pinned `pdfjs-dist/build/pdf.worker.mjs`; created with
   `new Worker(new URL('./comic-pdf-worker.ts', import.meta.url), { type: 'module' })`). No global
   Vite worker filename override.
3. `context.assets`/`DocumentAssetLocations.pdf` supplied by I1 from `comicAssetMap('pdf')`; do not
   hard-code URLs in the package. The text-layer CSS subset is linked by `loadComicFormat('pdf')`;
   P1/U1 use class `.textLayer` and its span/transform rules.
4. No CSS imports from format modules (would emit a generic CSS chunk); use the fixed text CSS asset.

## Carry policy (two-build gate)

`scripts/carry-assets.mjs` accepts `_nuxt/comic-<format>-worker-<hash>.js` and
`_nuxt/comicWorker-<hash>.js` alongside hashed chunks/fonts/WASM. The fixed `/pdfjs/**` tree is always emitted fresh and is deliberately **not**
carried; the build-time manifest's byte lengths/hashes detect a changed PDF.js pin in an old shell
and return `update_required` before import/cache. The service worker/manifest/helper routes are
unchanged in output naming; offline never relies on Pages/HTTP cache. Run the existing two-build
fixture (`docs/TESTING.md#pwa-update-two-build-gate`) with a real comic build after P1/U1/I1 merge.
