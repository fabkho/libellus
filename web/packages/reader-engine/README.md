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
  "./geometry": "./src/geometry.ts"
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

Future format owners add their own subpaths (each must exist before adding the export):
P1 `./pdf` + `./pdf/worker`; R1 `./raster`; R2 `./zip`; F1 `./cbz`; F2 `./images`.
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

Tests live in `tests/contract.test.ts` and import the package subpaths (source TS).
