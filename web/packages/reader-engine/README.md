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
  "./cbz": "./src/formats/cbz/index.ts",
  "./raster": "./src/formats/raster/index.ts",
  "./zip": "./src/formats/zip/index.ts",
  "./images": "./src/formats/images/index.ts"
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
- `./cbz` — lazy `cbzAdapter: FormatAdapter<LocalBytes>` (CBZ + bounded ComicInfo; uses `./zip` and
  `./raster`; see "CBZ adapter (F1)" below).
- `./raster` — shared bounded raster pipeline for static JPEG/PNG/WebP: probe/orientation,
  natural paths, decode lease/budget manager, cover hook; see "Raster pipeline (R1)" below.
  No container, OPFS, UI or Book imports.
- `./zip` — bounded ZIP probe/resource (`createZipResource`, `classifyZipContainer`,
  `classifyZipInput`, `parseZipArchive`, limits/errors/path helpers; no app/Foliate/prose imports).
- `./images` — loose image-set / ordered folder-volume `FormatAdapter<LocalImageSet>` (`createImageSetAdapter`,
  `imageSetAdapter`, `createImageSetCover`, ordering/framing helpers); see "Image-set adapter (F2)" below.

P1 added `./pdf` + `./pdf/worker`; R1 added `./raster`; R2 added `./zip`; F1 added `./cbz`; F2 added
`./images`. No V1 format exports remain reserved beyond deferred FXL/archive variants.
Format modules are opened dynamically by the app; never import a format subpath from the package root.

## Runtime dependencies (pinned in `web/package.json`, as in S0)

- `pdfjs-dist` **6.5.438** exactly (Apache-2.0; artifact/license inventory in `NOTICES.md`).
- `@noble/hashes` **2.5.1** exactly (MIT; maintained, audited incremental SHA-256 via `@noble/hashes/sha2.js`;
  used by D1 staging while hashing 4 MiB slices).
- No build scripts on either package; pnpm `allowBuilds` stays esbuild-only.
- `./zip` reuses the existing app dependency `fflate` (`^0.8.4` in `web/package.json`, MIT; already
  used by the app and tests) for incremental raw Deflate decompression. No new dependency or lockfile
  change was made by R2.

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

## CBZ adapter (F1)

`cbzAdapter` in `./cbz` implements `FormatAdapter<LocalBytes>` for CBZ only (also exports
`CBZ_ORDER_VERSION = 1`, `CBZ_MAX_PAGES = 4096`, `CbzLimits`/`CbzLimitOverrides`/`CbzRuntime` types;
`createCbzAdapter({ runtime?, limits? })` lives in `src/formats/cbz/adapter.ts` as the Node test seam).
No app/Vue/route/store/locale imports, no dependency or lockfile change, no separate worker entry.

- **Detection:** `detect` probes the ZIP container structurally through R2 (`createZipResource` +
  `classifyZipContainer`), never by filename/MIME; EPUB markers and non-ZIP/unreadable input return
  `false`, and a non-EPUB archive with story candidates returns `true` (`inspect` still validates bytes
  and caps so unsupported archives fail closed).
- **Inspect:** opens a bounded R2 resource, rejects EPUB (`unsupported`) and contradictory EPUB markers
  (`corrupt`), then classifies entries. Ignored: directories, macOS/junk (`__MACOSX`, hidden dot
  segments/`.DS_Store`, `Thumbs.db`, `desktop.ini`, `ehthumbs.db`), `ComicInfo.xml` (case-insensitive
  basename; metadata only) and non-image sidecar extensions (`txt/xml/nfo/json/...`). Every other
  non-directory entry is treated as story content and must validate as static JPEG/PNG/WebP through R1;
  unsupported story entries (`.gif`/`.svg`/`.html`/`.avif`, markup or animated/dynamic bytes even under a
  `.jpg`/`.png`/`.webp` name) are refused `unsupported`, never silently dropped. All story candidates are
  checked before publishing, then sorted with R1 `sortRasterPaths` (Unicode code point + numeric digit
  runs; `orderVersion: 1`). At most `CBZ_MAX_PAGES` (4096) story pages; a valid, non-EPUB archive with no
  story entries refuses `unsupported`. Image headers are probed through R1 over a bounded R2 entry
  stream prefix (`maxHeaderBytes` 512 KiB; entries larger than the prefix stop after it without full
  extraction, smaller entries complete so R2 verifies size/CRC). Manifest v1:
  `pageCount`, `pages` descriptors `{ ordinal, width: uprightWidth, height: uprightHeight, intrinsicRotation: 0 }`,
  bounded `metadata`, `hints` (`direction` null unless authored, optional `coverPage`/`widePages`) and
  `orderVersion`; UTF-8 JSON manifest bytes are capped at `limits.maxManifestBytes` (`too_large`).
- **ComicInfo.xml:** read only when exactly one candidate exists (root or nested basename); multiple
  candidates are ambiguous and ignored. Entry declared size over `maxComicInfoBytes` (default
  `min(limits.maxManifestBytes, 256 KiB)`) is skipped before any read. UTF-8 fatal decode; a hand-written
  bounded scanner (no DOMParser/HTML/markup renderer/network) accepts a bounded subset: `Title`,
  `Series`, `Number`, comma-separated `Writers`, `Publisher`, `PageCount`, `Manga`/`ReadingDirection`
  (`YesAndRightToLeft`/`RightToLeft`/`Yes` → `rtl`, `LeftToRight`/`No` → `ltr`, `Unknown`/conflicts →
  unset), `Pages`/`Page` attributes `Image` (zero-based), `Type` (`FrontCover`/`Cover`), `DoublePage`,
  `Width`/`Height` (also `ImageWidth`/`ImageHeight`). DTD/ENTITY declarations, unknown entities, malformed
  XML, invalid UTF-8 and oversized metadata are ignored safely (metadata absent, pages unaffected; never
  required); cancellation propagates `canceled`. Strings are clamped to `maxMetadataStringLength` (512
  code points), arrays to `maxMetadataArrayLength` (16). `PageCount` inconsistent with the actual page
  count discards page hints; duplicate/conflicting/out-of-range/missing `Image` references are ignored;
  `widePages` comes from `DoublePage=true` or landscape `Width > Height`; a single unique cover ref sets
  `coverPage`. Namespaced tags are matched by local name only; namespace URIs and entity
  declarations are never trusted.
- **Open:** validates `manifest.format === 'cbz'`/`version === 1`/`pageCount` and revalidates ZIP
  structure, EPUB markers, story paths and page count (`conflict` on mismatch), returning a
  `PageDocument`; page payloads are validated lazily by `describePage`/`preparePage` (no payload read at
  open). `prepareText` is omitted. `close()` is idempotent, cancels in-flight ops with `canceled`,
  releases leases/bitmaps/canvases, closes the R1 decode manager and closes the R2 `ZipResource`.
- **Geometry:** `describePage(ordinal, signal?)` validates the ordinal (`unavailable` out of range,
  `canceled` after close) and returns C1 `PageGeometry` in the upright basis:
  `viewBox: [0, 0, uprightWidth, uprightHeight]`, `userUnit: 1`, `intrinsicRotation: 0`,
  `sourceWidth/sourceHeight = upright` dimensions, `aspect`. Dimensions come from the R1-probed manifest
  descriptors when present, else from a bounded R1 header probe over the selected R2 entry. EXIF
  orientation is applied at draw time from the R1 decode lease (`lease.orientation`) and is not encoded
  into `intrinsicRotation`.
- **Prepare/lease:** `preparePage(ordinal, request, signal?)` validates `request.viewport` against C1
  DPR/side/pixel/`maxSurfaceBytes` caps and `maxConcurrentRenderTasks` (`busy`), reads only the selected
  entry through R2 `readBytes` bounded by `min(raster.maxImageBytes, zip.maxEntryBytes)`, probes complete
  bytes with R1, decodes through the bounded R1 manager (`maxActiveDecodes` 2, aggregate
  `maxDecodedBytes` 128 MiB; `busy`/`too_large`), and draws the selected page into a canvas sized
  `viewport.pixelWidth × viewport.pixelHeight` using `backing * viewport.transform * orientationMatrix`
  (orientation from R1 lease), so the returned `PageRenderLease` matches P1/U1 expectations: canvas
  surface (`kind: 'canvas'`, surface width/height = CSS box), `width`/`height` = CSS box, `pixelWidth`/
  `pixelHeight` = backing canvas size, `transform` = `viewport.transform`, `generation` echoed. The
  lease owns its R1 bitmap/canvas: `release()`/`cancel()` are idempotent, close the `ImageBitmap`, zero
  the canvas and drop the lease; an aborted/canceled prepare rejects `canceled` promptly and closes any
  late bitmap/partial canvas. `visibleSource` is validated (`bad_range`) but the full bounded viewport is
  rendered (partial tile clipping deferred, same as P1). Runtime seam `CbzRuntime` defaults to R1
  `createImageBitmap` (`imageOrientation: 'none'`) + `OffscreenCanvas` with detached-canvas fallback
  (`unavailable` when neither exists); no object URLs, `<img>`, HTML parser or network request.
- **Error/limits summary:** stable C1 `ReaderError` codes only (`unsupported`, `protected` for
  encrypted/AES, `corrupt`, `too_large`, `canceled`, `busy`, `unavailable`, `bad_range`, `render_failed`,
  `conflict`); no filename/path/raw parser strings in errors. R2 caps enforced at open
  (`maxFileBytes` from C1 `ReaderLimits`, `maxEntries`, central/entry/total/ratio/path/read caps;
  ZIP64/multipart/encrypted/patched/non-stored-or-Deflate refused); R1 caps enforced per image and
  decode budget; CBZ adds `maxPages` 4096, optional `maxComicInfoBytes` and manifest byte cap.
  `resolveCbzLimits(readerLimits, overrides)` merges provisional overrides without mutating frozen
  defaults. No full-archive extraction: inspect reads only bounded page headers (plus ignored metadata
  reads), `preparePage` reads only the selected entry; repeated prepares of the same large entries count
  against R2's cumulative `maxTotalUncompressedBytes` (provisional cap; re-read/caching trade-off left to
  device measurements).
- **Byte stats (Node fixture measurements):** commentless ZIP cold open = 42-byte tail + central
  directory (2 slices); a 5-entry 34,220-byte fixture cold-opens in 311 bytes, and `preparePage` for a
  Deflate page reads only 30-byte local header + 7-byte name + 249-byte compressed payload (3 slices,
  286 bytes), never other entries; inspect of a stored 600 KiB entry reads a 512 KiB header prefix
  (`524,288` payload bytes) rather than the full 600 KiB payload, and ignores a 32-64 KiB sidecar's
  bytes. Browser smoke (Chromium + WebKit via Playwright over an esbuild `./cbz` bundle) decoded
  JPEG/PNG/EXIF-6 JPEG pages through the real browser runtime, produced upright canvases with pixels,
  released to 0×0 and closed with `canceled`; bundle closure is `./cbz` + R2 (`fflate`) + R1
  probe/decode/orientation/sort + C1 geometry/limits (~129 KiB unminified test bundle), no PDF.js, no
  cover encoder, no worker and no app dependency.

## Raster pipeline (R1)

`./raster` (`src/formats/raster/`) is the shared bounded raster pipeline for F1/F2/reader/local storage; it owns no container parsing, OPFS, UI or Book code.

- **Probe/header:** `probeRasterBytes(bytes, { limits?, signal? })` and `probeRasterImage(source, { limits?, signal? })` (`LocalBytes` or `Uint8Array`). The source path enforces `maxImageBytes` first, then reads at most `min(size, maxHeaderBytes)` bytes. Returns `RasterProbe` (`format`, `mimeType`, `encodedBytes`, coded `width`/`height`, EXIF `orientation`, upright `uprightWidth`/`uprightHeight`, `pixels`, `decodedBytes`). Accepts only static JPEG (SOF0/SOF1/SOF2, bounded EXIF orientation), PNG (IHDR + CRC, APNG/acTL refused) and WebP (VP8/VP8L/VP8X without animation flag/ANIM). GIF, SVG/HTML/markup, AVIF/unknown, animated, truncated, corrupt and oversized/over-area input refuses with typed C1 `ReaderError` codes (`unsupported`, `corrupt`, `too_large`, `canceled`, `unavailable`). Markup is never parsed or rendered.
- **Paths:** `validateRasterPath(path)` refuses empty/absolute/backslash/control/traversal/drive/over-long UTF-8 paths (`unsupported`); `compareRasterPaths(a, b)` and `sortRasterPaths(paths)` sort by Unicode code point with numeric digit runs (locale-independent, stable); `isSupportedRasterName(name)` is an extension hint only (format comes from header bytes).
- **Decode/budget:** `createRasterDecodeManager({ limits?, runtime? })` probes first, then reserves count/byte budget before calling the browser decoder seam `createImageBitmap(blob, { imageOrientation: 'none' })` (replaceable `runtime` for tests/workers). Never decodes unsupported/corrupt/over-limit input. `decode(source, { signal?, probe?, runtime? })` returns `RasterDecodeLease` (`bitmap`, upright `width`/`height`, actual `intrinsicWidth`/`intrinsicHeight`, `orientation` still to apply, `byteSize`, `probe`, `limits`); `release()`/`cancel()` are idempotent and close the `ImageBitmap` (`close()`; no object URLs); `manager.close()` cancels in-flight and active decodes. `decodeRasterImage()` is a one-shot convenience. Caps: `maxActiveDecodes` (2 → `busy`) and aggregate `maxDecodedBytes` (128 MiB → `too_large`). Cancellation races `LocalBytes.slice` and `createImageBitmap` so a late bitmap is closed.
- **Cover hook:** `createRasterCover(lease, { mimeType?, quality?, signal?, runtime?, limits? })` draws the active lease into a side/pixel-capped orientation-corrected canvas (`computeRasterCoverSize`, `rasterOrientationMatrix`), encodes via `OffscreenCanvas`/detached canvas (`createBrowserRasterCoverRuntime`) and refuses output over `maxCoverBytes` (`too_large`). The cover never takes ownership of the decoded lease.
- **Provisional budgets (`formats/raster/limits.ts`, `DEFAULT_RASTER_LIMITS`, `resolveRasterLimits`):** encoded image 64 MiB, header prefix 512 KiB, source side 8192, source pixels 16,000,000, active decodes 2, decoded RGBA aggregate 128 MiB, cover side 1024 / pixels 1,048,576 / bytes 2 MiB. All are provisional (not measured product caps), overridable per manager/probe/cover.
- **Gaps:** browser decode/cover smoke ran in Chromium and WebKit; real-device peak memory, 100-turn memory plateau and 20/100/300 MiB performance measurements remain pending.

## ZIP adapter (R2)

`./zip` exposes the shared bounded ZIP probe/resource for F1 CBZ and future F3 FXL preflight/loading.
It contains no story/OPF/image-codec policy and does not change the prose/Foliate reader.

- `createZipResource(input: LocalBytes, options?: ZipOpenOptions): Promise<ZipResource>` probes only
  the EOCD tail (42 bytes for a commentless archive; a 42-byte fast probe plus an up-to-65,577-byte
  search window when a comment is present) and the bounded central directory. No entry payload is
  read until requested; the archive is never unpacked as a whole.
- `ZipResource`: `entries` (archive order; directories included with `directory: true`, canonical paths
  without trailing `/`), `entry(path)`, `has(path)`, `getSize(path): number | null` (declared
  uncompressed size, `null` if missing), `readBytes(path, { signal?, maxBytes? }): Promise<Uint8Array | null>`,
  `streamEntry(path, onChunk, { signal?, maxBytes? })`, `loadText(path, { signal?, maxBytes? }): Promise<string | null>`
  (fatal UTF-8 decode), `loadBlob(path, type?, { signal?, maxBytes? }): Promise<Blob | null>` (caller
  supplies type; no content sniffing), `stats(): ZipReadStats`, `isClosed()`, `close()` (idempotent;
  aborts in-flight reads; later reads refuse `canceled`/`zip-closed`). Missing paths return `null`;
  failures are typed `ReaderError` (`protected`, `unsupported`, `corrupt`, `too_large`, `canceled`,
  `bad_range`, `unavailable`). `onStats` receives snapshots; cold-open bytes = tail + central
  directory, and a seek adds local header + name/extra + that entry's bounded compressed chunks.
- Each entry read validates the local header signature/method/flags/sizes/CRC/name/extra/extra fields
  against the central directory, streams only that entry's compressed bytes in `readChunkBytes`
  slices, inflates Deflate incrementally with `fflate` raw `Inflate`, caps actual output at
  declared/`maxBytes`/`maxEntryBytes`/aggregate total, and verifies length + CRC-32 on the actual
  output before returning. Stored entries require `compressedSize === uncompressedSize`.
- Probe refuses ZIP64 markers (EOCD sentinels, locator, extra id `0x0001`), multi-disk archives,
  encrypted/AES entries (flags bits 0/6/13, extra `0x9901`), patched flag, methods other than stored
  (0) and Deflate (8), symlink/special Unix entries, directories with data, and absolute/drive/
  traversal/backslash/encoded-separator (`%2f`/`%5c`/`%00`)/control/empty/duplicate NFC-normalized
  paths. Names decode UTF-8 (flag bit 11, fatal) or CP437, NFC-normalize and cap by raw and NFC UTF-8
  bytes.
- Classification: `classifyZipContainer(resource, options?)` / `classifyZipInput(input, options?)`
  returns `{ kind: 'epub' | 'cbz' | 'unknown', hasEpubMimetype, hasEpubContainer, imageEntries, entryCount }`.
  EPUB requires `mimetype` content `application/epub+zip` plus `META-INF/container.xml`; missing or
  contradictory markers throw `corrupt`. Otherwise CBZ when image-like entries (`jpg`/`jpeg`/`png`/`webp`
  baseline path hint, replaceable via `isImagePath`) exist, else `unknown`. No OPF/container parsing;
  F3 owns FXL/OPF/encryption policy.
- Limits (`ZIP_*`, override per resource via `limits` / C1 `readerLimits.maxFileBytes`):
  `maxFileBytes` 512 MiB; `maxEntries` 4096; `maxCentralDirectoryBytes` 4 MiB; `maxEntryBytes` 64 MiB;
  `maxTotalUncompressedBytes` 512 MiB (declared sum and cumulative actual output budget per resource);
  `maxCompressionRatio` 100 (declared, above 4096 bytes); `maxPathBytes` 1024; `readChunkBytes` 64 KiB;
  `maxTotalReadBytes` 640 MiB (file cap plus 128 MiB header/directory headroom); EPUB mimetype cap 64.
  All provisional. `resolveZipLimits()` / `DEFAULT_ZIP_LIMITS` are exported.
- **F1/F3 contract:** open through `createZipResource` with C1 limits/signal; use `loadText`/`loadBlob`/
  `getSize` for the Foliate loader shape (`getSize` returns `null` for missing; F3 adapts Foliate's
  number expectation) or `readBytes`/`streamEntry` for CBZ pages; close on teardown and after
  classification. R1/F1 validate actual image headers, dimensions, ordering and decode limits; F3
  inspects `META-INF/container.xml`, OPF, spine and encryption itself. `formats/zip` has no
  `FormatAdapter`, registry or route wiring.

## Image-set adapter (F2)

`./images` adapts a `LocalImageSet` (explicit multi-file or directory batch of opaque per-image
handles; see C1 `LocalInput`) as one loose-image volume. It owns no OPFS, persistence, UI, Book,
locale or remote-fetch code: D1/I2 own staged copies, hashing and route wiring. No dependency or
lockfile change; it reuses R1 `probeRasterImage`/decode/cover manager and C1 geometry.

- **Input/order model:** `createImageSetAdapter({ ordering?, rasterLimits?, imageSetLimits?, decodeRuntime?, createCanvas? })`
  returns a C1 `FormatAdapter<LocalImageSet>` (`format: 'images'`); `imageSetAdapter` is the default
  natural-order instance. Every image needs a non-empty opaque `handle` and a safe relative `nameHint`
  validated by R1 `validateRasterPath`; duplicate handles, duplicate exact/NFC-colliding names, unsafe
  paths, missing names and empty sets refuse (`conflict`/`unsupported`). `ordering` accepts:
  - `'natural'` (default): deterministic locale-independent natural order via R1 `sortRasterPaths`
    (Unicode code points + numeric runs, leading zeros tie-break), deterministic across devices;
  - `'incoming'`: preserve the caller's explicit order (needed after UI correction or when D1 supplies
    an already-ordered set);
  - `'reverse'`: reverse the natural order;
  - `{ handles: string[] }`: explicit opaque handle order; must contain every input handle exactly once
    (duplicates/omissions/unknowns refuse `conflict`; no page loss).
  `orderImageSet(input, spec)`, `orderedImageSetHandles(input, spec)` and `orderImageSetEntries` expose
  the same pure model for preview/UI; `IMAGE_SET_ORDER_VERSION = 1` is the manifest `orderVersion`.
  `validateImageSetEntries` validates without reordering.
- **Inspect:** probes every ordered image header with R1 (`probeRasterImage`). Accepts static JPEG/PNG/WebP
  only; refuses SVG/HTML/GIF/AVIF/other markup, animated WebP/APNG, corrupt/truncated/CRC-broken and
  oversized/over-area images with typed C1 codes (`unsupported`, `corrupt`, `too_large`, `canceled`,
  `unavailable`). Per image uses the R1 limits; batch caps `IMAGE_SET_MAX_IMAGES = 4096` and
  `IMAGE_SET_MAX_TOTAL_BYTES = 512 MiB` (also bounded by C1 `limits.maxFileBytes`), overridable via
  `resolveImageSetLimits()`. Vertical strips within R1 limits pass (`maxSourceSide` 8192 / 16M pixels);
  an over-limit single strip refuses `too_large` — UI copy should advise splitting it locally (not a
  full-size canvas workaround). The manifest has `format: 'images'`, `orderVersion: 1`, `pageCount`,
  ordered `pages` descriptors `{ ordinal, handle, width: uprightWidth, height: uprightHeight,
  intrinsicRotation: 0 }`, `hints: { coverPage: 0, pairing: 'cover', widePages }` (first logical page is
  the default cover; wide pages are upright aspect > 1.2; no direction guess), and empty `metadata`
  (`{}`). Raw filename hints are never put into the manifest or errors; only opaque handles leave inspect.
- **Page document:** `open(input, manifest, context)` resolves pages by the manifest's opaque handles
  (extra/missing/duplicate handles or mismatched format/orderVersion/page count refuse; no silent page
  loss or reorder). `describePage` returns upright C1 `PageGeometry` from manifest descriptors, or lazily
  probes the image when descriptors omit dimensions. `preparePage` validates ordinal/request viewport
  caps like P1, probes on demand (cached per ordinal), decodes through one R1 decode manager (max 2
  active leases / 128 MiB aggregate; next refuses `busy`), and returns a `PageRenderLease` with
  `width/height = CSS`, `pixelWidth/pixelHeight` and `transform` from `request.viewport`, generation,
  and an upright `bitmap` surface (or bounded `canvas` surface when EXIF orientation must be applied
  client-side). `release()`/`cancel()` are idempotent and close the bitmap; in-flight decodes cancel
  promptly even if `LocalBytes.slice` ignores the signal; `close()` is idempotent, releases leases and
  closes the manager; later calls refuse `canceled`. `prepareText` is omitted (image pages have no
  text layer). `visibleSource` is validated but not partially clipped (same policy as P1); `size` is
  read through R1's bounded single-slice decode (still capped by `maxImageBytes`).
- **Cover/digest hooks:** `createImageSetCover(input, { ordering?, handle?, ... })` decodes the first
  ordered page (or explicit handle) through R1 and returns a bounded `RasterCover` (always releases the
  lease). `orderedImageHandles(manifest)` and `imageSetOrderFrame(manifest)` return the ordered opaque
  handles and a deterministic framing (magic `libellus.image-set.order.v1\0`, big-endian orderVersion,
  page count, then length-prefixed UTF-8 handles) for D1 to hash ordered manifest + staged bytes with
  unambiguous framing; no names/paths enter the frame. No persistence happens in the adapter.
- **Component keys for I2:** `web/app/components/comics/ImageSetOrder.vue` is isolated (no
  Book/store/locales/network/file writes) and takes `words`/`notice` props. Declare these
  `comics.imageSet.*` keys in `i18n/locales/{en,de}.json` (constants in `imageSetOrder.ts`):
  `comics.imageSet.{label,hint,keyboardHint,natural,reverse,moveUp,moveDown,count,empty,announce}`
  (`moveUp`/`moveDown` use `{page}`, `count` uses `{count}`, `announce` uses `{page} {position} {count}`)
  and errors `comics.imageSet.error.{empty,duplicate,unsafeName,unsupported,corrupt,tooLarge,stripTooLarge,tooMany,totalTooLarge,unavailable,canceled}`;
  `IMAGE_SET_ERROR_NOTICE_KEYS` maps stable C1 codes to notice keys (I2 chooses `stripTooLarge` for a
  single over-limit strip). Component emits `update:modelValue` (ordered items) and `ordered`
  (`{ handles, items }`), supports natural/reverse/move up/down and Alt+Arrow/Home/End reordering with
  focus retained on the moved page, 44px targets, visible focus, polite live announcements and a
  responsive mobile/desktop layout.
- **F2 risks/gaps:** browser `createImageBitmap` EXIF orientation on real devices is covered by R1's
  smoke; the orientation-canvas fallback is not exercised in Node tests (inject `createCanvas` seam) and
  needs Chromium/WebKit/device checks. Event-level input/picker affordances, iOS directory-handle
  behavior, real-device memory/scroll on long strips and screen-reader/VoiceOver/TalkBack passes are
  pending Q1/Q2; no full e2e/browser run was done here. No persistence/staging means D1/I2 must stage
  generated names and hash the ordered manifest+bytes; handles must stay opaque.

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
- **R2 (ZIP):** delivered `formats/zip/` (`./zip`): bounded central-directory probe, stored/Deflate
  streaming over `LocalBytes` slices, actual-output caps, CRC, EPUB/CBZ classification; owns the
  `ZipResource` library interface for F1/F3; no Foliate/prose changes (see "ZIP adapter (R2)").
  F1 must not add story/OPF policy to this module.
- **F1/F2:** F1 delivered `formats/cbz/` (`./cbz`) using `FormatAdapter<LocalBytes>`,
  `DocumentManifest`, R1/R2 and bounded ComicInfo; F2 delivered `formats/images/` (`./images`) with
  `FormatAdapter<LocalImageSet>` and the isolated order component (see "Image-set adapter (F2)"); no
  shared registry edits.
- **I1 (Book/session):** use `ReaderReadiness` to distinguish cold offline/missing copy/missing
  assets/storage unavailable/corrupt/unsupported; exact place keyed by `CopyIdentity`; Library
  progress via existing `ProgressWriter`; no new schema/RPC/upload/sync; map errors to member copy
  without raw detail; close/release before unlink/update.

## Tests

Package-local vitest (no app/Supabase global setup):

```sh
cd web && pnpm exec vitest run --config packages/reader-engine/vitest.config.ts
```

<<<<<<< HEAD
Tests live in `tests/contract.test.ts`, `tests/pdf.test.ts`, `tests/raster.test.ts`, `tests/comic-zip.test.ts` and
`tests/comic-image-set.test.ts`, importing the package subpaths (source TS). `tests/comic-image-set.test.ts` covers
natural/Unicode/leading-zero ordering, incoming/reverse/explicit handle correction, duplicate/unsafe/unsupported/
animated/corrupt/oversized/strip refusals, geometry/hints, decode lease/busy/cancel/release/close, safe errors, cover
hook and ordered framing; `web/tests/comic-image-set.test.ts` mounts `app/components/comics/ImageSetOrder.vue` in
jsdom (keyboard/focus/reorder/44px/notice keys/isolation) and compiles the SFC. `tests/comic-zip.test.ts` builds synthetic ZIP fixtures in memory (stored/
||||||| 778b2194
Tests live in `tests/contract.test.ts`, `tests/pdf.test.ts`, `tests/raster.test.ts` and `tests/comic-zip.test.ts`, importing the
package subpaths (source TS). `tests/comic-zip.test.ts` builds synthetic ZIP fixtures in memory (stored/
=======
Tests live in `tests/contract.test.ts`, `tests/pdf.test.ts`, `tests/raster.test.ts`, `tests/comic-zip.test.ts` and `tests/comic-cbz.test.ts`, importing the
package subpaths (source TS). `tests/comic-zip.test.ts` builds synthetic ZIP fixtures in memory (stored/
>>>>>>> origin/feat/manga-cbz
Deflate, data descriptors, Unicode/CP437/nested/leading-zero paths, malformed/ZIP64/multipart/encrypted/
path attacks, caps, CRC/inflate failures, cancellation/close, cold/seek byte stats and EPUB/CBZ
classification). The PDF tests use tiny synthetic fixtures in `fixtures/pdf/` (regenerate with
`python3 fixtures/make-pdf-fixtures.py`, requires qpdf 12.x) and the pinned `pdfjs-dist` legacy build plus
the already-pinned optional `@napi-rs/canvas` as the Node runtime seam (`createPdfAdapter` is internal;
shipped `pdfAdapter` always uses `createBrowserPdfRuntime()`). The raster tests use tiny synthetic
JPEG/PNG/WebP fixtures in `fixtures/raster/` (regenerate with `node fixtures/make-raster-fixtures.mjs`,
requires ImageMagick 7 `magick` and `cwebp`) with injected decoder/cover runtime seams in Node; actual
Chromium/WebKit `createImageBitmap`/cover smoke was run manually (Playwright against an esbuild bundle of
`./raster`), not in the Node test env. `tests/comic-cbz.test.ts` builds synthetic CBZ archives in memory
from those raster fixtures (stored/Deflate, data descriptors, junk/sidecars, malformed/oversized/ambiguous
ComicInfo, EPUB/encrypted/ZIP64/multipart/unsupported pages, header-prefix/no-full-extraction byte stats,
per-page leases, cancellation/close and busy caps) with injected `CbzRuntime` decode/canvas seams; a
Chromium/WebKit `./cbz` browser smoke was also run manually against an esbuild bundle. The image-set tests
reuse `fixtures/raster/` plus `fixtures/images/` (`tall-strip.png`, `wide-page.png`, `strip-too-tall.png`;
regenerate with `node fixtures/images/make-image-set-fixtures.mjs`, requires ImageMagick 7 `magick`).
