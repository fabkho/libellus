# `@libellus/reader-engine`

Private workspace source package for the comic/manga reader engine (V1: **PDF core, CBZ and loose images**).
No app, Vue, Nuxt, Pinia, i18n or backend imports; no heavy runtime barrel. The app consumes source
TypeScript through Vite/Nuxt (S0 proved this with a package-owned module worker and no app shim).

**Deferred, not in this package:** fixed-layout EPUB, CBR/CB7/CBT, panel detection/player, ONNX/PanelView.
Do not add their dependencies, parsers or types until a separate qualified task.

## Exports

```json
{
  ".": "./src/index.ts",
  "./types": "./src/types.ts",
  "./limits": "./src/limits.ts",
  "./geometry": "./src/geometry.ts",
  "./pdf": "./src/formats/pdf/index.ts",
  "./pdf/worker": "./src/formats/pdf/comic-pdf-worker.ts",
  "./raster": "./src/formats/raster/index.ts"
}
```

- `.` — pure contracts + geometry + limits (tiny; safe for U1/I1 static use; no PDF.js/decoder imports).
- `./types` — `ReaderErrorCode`, `LocalBytes`, `LocalInput`/`LocalImageSet`, `FormatAdapter`,
  `DocumentManifest`, `PageDocument`, `PageRenderRequest`/`PageRenderLease`, `StagedJob`/`StagedManifest`,
  `CopyIdentity`, `ReaderReadiness`, `ComicFormat`, geometry re-exports.
- `./limits` — named provisional G0/S0/S1 constants, `ReaderLimits`, `resolveReaderLimits()`,
  `stagingHeadroomBytes()`, `stagingAdmission()`.
- `./geometry` — pure page geometry, fit/zoom/rotation/DPR/canvas caps, invertible affine transform,
  `buildSpreads()`/`spreadGeometry()`.
- `./pdf` — lazy `pdfAdapter: FormatAdapter<LocalBytes>` (PDF only; dynamically imports `pdfjs-dist`
  and starts the package module worker). `./pdf/worker` is the worker entry
  (`comic-pdf-worker.ts`, importing `pdfjs-dist/build/pdf.worker.mjs`).
- `./raster` — shared bounded raster pipeline for static JPEG/PNG/WebP: probe/orientation,
  natural paths, decode lease/budget manager, cover hook; see "Raster pipeline (R1)" below.
  No container, OPFS, UI or Book imports.

P1 added `./pdf` + `./pdf/worker`; R1 added `./raster`. Reserved for later owners (each must exist
before adding the export): R2 `./zip`; F1 `./cbz`; F2 `./images`.
Format modules are opened dynamically by the app; never import a format subpath from the package root.

## Runtime dependencies (pinned in `web/package.json`, as in S0)

- `pdfjs-dist` **6.5.438** exactly (Apache-2.0; artifact/license inventory in `NOTICES.md`).
- `@noble/hashes` **2.5.1** exactly (MIT; maintained, audited incremental SHA-256 via `@noble/hashes/sha2.js`;
  used by D1 staging while hashing 4 MiB slices).
- No build scripts on either package; pnpm `allowBuilds` stays esbuild-only.

Notices: `web/packages/reader-engine/NOTICES.md` and `docs/THIRD-PARTY.md` ("Code and assets shipped").

## Worker/entry naming convention (S0 findings)

- A format owns its worker entry next to its adapter: e.g. `src/formats/pdf/comic-pdf-worker.ts`
  started with `new Worker(new URL('./comic-pdf-worker.ts', import.meta.url), { type: 'module' })`.
  Vite emits `_nuxt/comic-pdf-worker-<hash>.js` from the entry basename; the worker must import the
  exact pinned `pdfjs-dist/build/pdf.worker.mjs`. Future workers follow the same convention
  (`comic-cbz-worker.ts` → `comic-cbz-worker-<hash>.js`).
- **Never set a global `vite.worker`/Rolldown `entryFileNames` override.** S0 proved it renames the
  existing OPFS worker (`worker-<hash>.js` → renamed) and drops it from precache. No global Vite worker
  filename override, ever.
- App-side shim is only a documented fallback if a future Vite/Nuxt breaks workspace-package `new URL`
  worker resolution; it has the same naming/carry caveats.
- Asset URLs stay app-supplied (`DocumentAssetLocations.pdf` = `cMapUrl`, `standardFontDataUrl`,
  `iccUrl`, `wasmUrl`); never hard-code paths in the engine or accept content-provided URLs. Only
  CMaps/standard fonts were runtime-verified in S0; WASM/ICC need real-codec fixtures in P1/Q2.

## PDF adapter (P1)

`pdfAdapter` in `./pdf` implements `FormatAdapter<LocalBytes>` for PDF only:

- `detect` reads at most the first 1024 bytes from `LocalBytes` and looks for a structural `%PDF-<digit>` header; it never creates a worker. `inspect` refuses empty files (`corrupt`), files over `limits.maxFileBytes` (`too_large`), non-PDF input (`corrupt`), parse failures (`corrupt`), parsed encryption (`protected`, detail `encrypted:Standard` for empty-user-password files), and password prompts via `onPassword` without submitting a password (`protected`, detail `password-required:reason=N`). It closes its worker before returning the v1 manifest (`pageCount`, bounded plain-text title/creator/language metadata, `hints.direction: null`; page descriptors are lazy). `open` revalidates the input, confirms `pageCount`, and returns a `PageDocument`.
- Range transport uses `LocalBytes` slices with `PDFDataRangeTransport`, `disableStream: true`, `disableAutoFetch: true`, `rangeChunkSize = min(limits.pdfRangeChunkBytes, limits.pdfRangeMaxRequestBytes)`. Single requests over `pdfRangeMaxRequestBytes` or the cumulative `pdfRangeTotalBytesCap` refuse with `too_large`; invalid offsets/short reads refuse with `bad_range`; read failures map to their typed code or `unavailable`; cancel/abort clears the queue and suppresses late chunks. `context.onRange` receives `RangeStats` snapshots; inspect/open cleanup ends with `aborted: true` and `errors: 0` when nothing failed.
- The package starts the real module worker (`comic-pdf-worker.ts` → `comic-pdf-worker-<hash>.js`) through `new Worker(new URL(...), { type: 'module' })` and wraps it with `PDFWorker({ port })`. There is no fake-worker/main-thread fallback: if `Worker` cannot be created or fails to load/emit `error`/`messageerror`, the open refuses with `unavailable` and terminates the port. Open+metadata is bounded by `PDF_OPEN_TIMEOUT_MS` (15 s, provisional); a timeout refuses `timed_out` and destroys/terminates without awaiting a dead worker. `close()` destroys the loading task/worker and terminates the port; every `inspect`/failed `open` also terminates its worker.
- `describePage` reads `viewBox`, intrinsic `/Rotate`, and `/UserUnit` into C1 `PageGeometry`. `preparePage` accepts a C1 `ViewportGeometry` (compute it with `computeViewport` from `./geometry`), enforces the `ReaderLimits` canvas caps (DPR, side, pixels, `maxSurfaceBytes`) and `maxConcurrentRenderTasks`, and returns a `PageRenderLease` whose canvas matches `pixelWidth × pixelHeight` and whose `transform` matches the viewport. `lease.cancel()`/`lease.release()` and document `close()` are idempotent, zero the canvas and clean up the PDF page; aborting the signal or closing the document cancels an in-flight render with `canceled`. `visibleSource` is validated but P1 renders the full bounded viewport (partial tile clipping deferred).
- `prepareText(ordinal, visibleSource, signal?)` returns bounded plain-text runs in upright source coordinates (max 1000 items / 16 000 chars) intersecting `visibleSource`, or `null` when the region has no text (e.g. scans). It never returns HTML, annotations, forms, scripts or URLs; no viewer CSS is shipped.
- **Asset contract for B1:** pass `context.assets.pdf` with same-origin `cMapUrl`, `standardFontDataUrl`, optional `iccUrl`, optional `wasmUrl` (trailing slash as PDF.js expects). The adapter forwards them to `getDocument` (`cMapPacked: true`, `useSystemFonts: false` when standard fonts are supplied) and never hardcodes app paths. No content-provided URLs are used.
- **P1 gaps:** real device/codec fixtures (JBIG2, JPEG2000, CMYK/ICC, vertical Japanese fonts) are not exercised here; WASM/ICC URLs are forwarded but only CMaps/standard fonts were runtime-verified in S0. 20/100/300 MiB hardware measurements remain open.



## Raster pipeline (R1)

`./raster` (`src/formats/raster/`) is the shared bounded raster pipeline for F1/F2/reader/local storage; it owns no container parsing, OPFS, UI or Book code.

- **Probe/header:** `probeRasterBytes(bytes, { limits?, signal? })` and `probeRasterImage(source, { limits?, signal? })` (`LocalBytes` or `Uint8Array`). The source path enforces `maxImageBytes` first, then reads at most `min(size, maxHeaderBytes)` bytes. Returns `RasterProbe` (`format`, `mimeType`, `encodedBytes`, coded `width`/`height`, EXIF `orientation`, upright `uprightWidth`/`uprightHeight`, `pixels`, `decodedBytes`). Accepts only static JPEG (SOF0/SOF1/SOF2, bounded EXIF orientation), PNG (IHDR + CRC, APNG/acTL refused) and WebP (VP8/VP8L/VP8X without animation flag/ANIM). GIF, SVG/HTML/markup, AVIF/unknown, animated, truncated, corrupt and oversized/over-area input refuses with typed C1 `ReaderError` codes (`unsupported`, `corrupt`, `too_large`, `canceled`, `unavailable`). Markup is never parsed or rendered.
- **Paths:** `validateRasterPath(path)` refuses empty/absolute/backslash/control/traversal/drive/over-long UTF-8 paths (`unsupported`); `compareRasterPaths(a, b)` and `sortRasterPaths(paths)` sort by Unicode code point with numeric digit runs (locale-independent, stable); `isSupportedRasterName(name)` is an extension hint only (format comes from header bytes).
- **Decode/budget:** `createRasterDecodeManager({ limits?, runtime? })` probes first, then reserves count/byte budget before calling the browser decoder seam `createImageBitmap(blob, { imageOrientation: 'none' })` (replaceable `runtime` for tests/workers). Never decodes unsupported/corrupt/over-limit input. `decode(source, { signal?, probe?, runtime? })` returns `RasterDecodeLease` (`bitmap`, upright `width`/`height`, actual `intrinsicWidth`/`intrinsicHeight`, `orientation` still to apply, `byteSize`, `probe`, `limits`); `release()`/`cancel()` are idempotent and close the `ImageBitmap` (`close()`; no object URLs); `manager.close()` cancels in-flight and active decodes. `decodeRasterImage()` is a one-shot convenience. Caps: `maxActiveDecodes` (2 → `busy`) and aggregate `maxDecodedBytes` (128 MiB → `too_large`). Cancellation races `LocalBytes.slice` and `createImageBitmap` so a late bitmap is closed.
- **Cover hook:** `createRasterCover(lease, { mimeType?, quality?, signal?, runtime?, limits? })` draws the active lease into a side/pixel-capped orientation-corrected canvas (`computeRasterCoverSize`, `rasterOrientationMatrix`), encodes via `OffscreenCanvas`/detached canvas (`createBrowserRasterCoverRuntime`) and refuses output over `maxCoverBytes` (`too_large`). The cover never takes ownership of the decoded lease.
- **Provisional budgets (`formats/raster/limits.ts`, `DEFAULT_RASTER_LIMITS`, `resolveRasterLimits`):** encoded image 64 MiB, header prefix 512 KiB, source side 8192, source pixels 16,000,000, active decodes 2, decoded RGBA aggregate 128 MiB, cover side 1024 / pixels 1,048,576 / bytes 2 MiB. All are provisional (not measured product caps), overridable per manager/probe/cover.
- **Gaps:** browser decode/cover smoke ran in Chromium and WebKit; real-device peak memory, 100-turn memory plateau and 20/100/300 MiB performance measurements remain pending.

## Contracts and limits (provisional)

- One zero-based logical ordinal per source page. `PageGeometry` is the upright source basis (intrinsic
  rotation applied, `userUnit` applied, scale 1); `viewport` computes the invertible source ↔ CSS map
  from fit/zoom/user rotation/DPR/canvas caps; spreads keep logical order separate from physical
  LTR/RTL placement; cover/offset override and wide pages stay whole. `PageGeometry` is independent of
  DPR/fit/zoom/spread/direction and is the stable coordinate basis for a future V2 panel feature.
- `FormatAdapter.inspect/localBytes` returns a versioned `DocumentManifest` (v1) with bounded metadata,
  optional page descriptors/labels, direction/cover/spread/wide hints and `orderVersion`. `open` returns
  a `PageDocument` (`describePage`, `preparePage`, optional bounded `prepareText`, `close`). Render
  requests carry viewport + optional visible source region + generation + canvas/surface budget; leases
  have idempotent `cancel()`/`release()` and callers ignore stale generations and release on eviction/close.
- Errors/refusals are stable codes only: `unsupported`, `protected`, `corrupt`, `too_large`,
  `no_storage`, `canceled`, `unavailable`, `busy`, `lease_lost`, `incomplete_copy`, `render_failed`,
  `bad_range`, `timed_out`, `conflict`. Never forward parser strings/filenames/hashes/page text.
- All `src/limits.ts` numbers are **provisional**, not measured product caps: worker 4 MiB slices;
  initial max file 512 MiB (20/100/300 MiB are probes only); 256 MiB staging headroom (`max(256 MiB,
  10% quota)` below 2.5 GiB); 1.25× admission; one in-flight composition per member; lease heartbeat
  2.5 s / stale 10 s / GC TTL 30 s; PDF range request ≤4 MiB, in-flight ≤4, 64 KiB chunk, cumulative
  cap 512 MiB; canvas side ≤4096, pixels ≤16M, DPR ≤3, 2 concurrent render tasks; provisional comic
  asset cache 32 MiB; metadata string 512 / array 16 / manifest 256 KiB. Override per task with
  `resolveReaderLimits({...})`; do not mutate `PROVISIONAL_LIMITS`.

## Where each task plugs in / warnings to implement

- **P1 (PDF):** `formats/pdf/` + `./pdf`/`./pdf/worker`. Use bounded `LocalBytes` slices for
  `PDFDataRangeTransport` with `disableStream`/`disableAutoFetch`, `rangeChunkSize = PDF_RANGE_CHUNK_BYTES`,
  enforce per-request, in-flight **and cumulative** caps (S0 asks P1 to add the total cap), validate
  offsets and abort on read error. Refuse encrypted PDFs from parsed signals (`info.EncryptFilterName`,
  `onPassword` reason 1) before publishing; classified `corrupt`/`protected`/`unsupported`. Keep the
  provided-port worker error/messageerror race + bounded open timeout + explicit `terminate()` (PDF.js
  `PDFWorker({ port })` has no error listener/fake fallback; `task.destroy()` can hang). No fake
  worker/main-thread fallback. Return leased canvas renders; cancel task/reclaim canvas on cancel/release;
  `close()` cleans page resources and terminates worker. Prefer verified `.textLayer` CSS subset, not
  full viewer CSS.
- **D1 (local copy/staging):** worker-only OPFS writer (sync access handle slice loop; fallback
  `createWritable`+stream; never main-thread sync handle or whole-buffer). Hash with pinned
  `@noble/hashes` incrementally; `CopyIdentity` = full SHA-256 + size + `orderVersion`. Use
  `stagingAdmission`/`stagingHeadroomBytes` as hints then handle quota errors. Keep DB version 5 and
  same `ebooks` store; comic records use versioned `memberId` namespace `<memberId>#comic` (old clients
  cannot see them; old wipe clears them), snapshot split `libellus.ebooksComic`. **Publish-before-retire**
  link transaction and post-commit GC queue (never delete old copy before commit); reconcile job dirs
  with lease freshness (>=30 s GC TTL) and referenced files. Lease reads must **abort the IDB upgrade**
  (never create an empty DB); no `await` on OPFS inside an IDB tx; worker terminate/tab kill does not
  reject bridge promises (reject waiters on abort/terminate/timeout); cross-tab fence via
  `libellus.comicSession` removal + per-chunk lease checks + publish re-check.
- **B1 (lazy assets/offline):** app-owned `comicAssets` builds `DocumentAssetLocations`; chunk naming
  and precache exclusion (`**/comic-pdf*.js` illustrative) belong to B1 — S0 showed precache includes
  them without ignores. `comic-pdf-worker-<hash>.js` does **not** match existing `carry-assets.mjs`
  regex and fixed `/pdfjs/**` (`.bcmap`, `.pfb`, `.ttf`, `.icc`, `wasm/*.wasm`) is not carried: decide
  carry extension vs stale-build recovery and prove the two-build gate. Keep comic cache separate from
  prose `libellus-reader` (6 entries), bounded per complete build/format group, verify same-origin
  MIME/body before ready. Add `optimizeDeps.include` for `pdfjs-dist`/worker to avoid dev optimize
  reload (S0).
- **U1 (surface):** compute `PageGeometry` → `ViewportRequest` → `ViewportGeometry`; use
  `buildSpreads`/`spreadGeometry`; track generation, cancel obsolete requests and `release()` leases;
  paged RTL/LTR and virtualized width-fit vertical; accessibility/keyboard/Back. Fake page source
  for tests, no Book/store/locale files.
- **R1 (raster):** `formats/raster/` (`./raster`): header allowlist JPEG/PNG/WebP, intrinsic
  orientation, deterministic natural paths, byte/pixel/side/cancel checks, decode leases/revoke;
  never own container parsing or route UI.
- **R2 (ZIP):** `formats/zip/` (`./zip`): bounded central-directory probe, stored/Deflate streaming
  over `LocalBytes` slices, actual-output caps, checksums, EPUB/CBZ classification; own resource
  interface for F1/F3; no Foliate/prose changes.
- **F1/F2:** `formats/cbz/` (`./cbz`) and `formats/images/` (`./images`) use `FormatAdapter`/
  `DocumentManifest`, R1/R2 and local handles (`LocalImageSet`); no shared registry edits.
- **I1 (Book/session):** use `ReaderReadiness` to distinguish cold offline/missing copy/missing
  assets/storage unavailable/corrupt/unsupported; exact place keyed by `CopyIdentity`; Library
  progress via existing `ProgressWriter`; no new schema/RPC/upload/sync; map errors to member copy
  without raw detail; close/release before unlink/update.

## Tests

Package-local vitest (no app/Supabase global setup):

```sh
cd web && pnpm exec vitest run --config packages/reader-engine/vitest.config.ts
```

Tests live in `tests/contract.test.ts`, `tests/pdf.test.ts` and `tests/raster.test.ts`, importing the
package subpaths (source TS). The PDF tests use tiny synthetic fixtures in `fixtures/pdf/` (regenerate
with `python3 fixtures/make-pdf-fixtures.py`, requires qpdf 12.x) and the pinned `pdfjs-dist` legacy
build plus the already-pinned optional `@napi-rs/canvas` as the Node runtime seam (`createPdfAdapter`
is internal; shipped `pdfAdapter` always uses `createBrowserPdfRuntime()`). The raster tests use tiny
synthetic JPEG/PNG/WebP fixtures in `fixtures/raster/` (regenerate with
`node fixtures/make-raster-fixtures.mjs`, requires ImageMagick 7 `magick` and `cwebp`) with
injected decoder/cover runtime seams in Node; actual Chromium/WebKit `createImageBitmap`/cover smoke
was run manually (Playwright against an esbuild bundle of `./raster`), not in the Node test env.
