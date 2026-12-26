# Reader engine — shipped dependency notices (C1 pins)

This file records the exact pins and their upstream licence/notice obligations from the S0
artifact inventory. Keep it in sync when P1/B1 first ship a format's artifacts, and with
`docs/THIRD-PARTY.md` ("Code and assets shipped"). Nothing here claims owner legal review is done.

## `pdfjs-dist@6.5.438` (Apache-2.0)

Pinned exactly in `web/package.json`. `pdfjs-dist` ships `LICENSE` (Apache-2.0); there is no
`NOTICE` file. `build/pdf.mjs` and `build/pdf.worker.mjs` bundle third-party code whose notices
must travel with shipped artifacts (JBIG2/PDFium, OpenJPEG, qcms/Mozilla).

| Artifact (package path) | Shipping status | Licence / notice |
| --- | --- | --- |
| `build/pdf.mjs` (display API) | P1 lazy `./pdf` chunk | Apache-2.0 (`LICENSE`; Mozilla Apache header in bundle) |
| `build/pdf.worker.mjs` | P1 lazy `./pdf/worker` worker | Apache-2.0 (`LICENSE`); includes bundled JBIG2/OpenJPEG/qcms notices |
| `cmaps/*.bcmap` (169 files, 1,167,747 B) | B1 lazy same-origin `/pdfjs/cmaps/` | Adobe Systems BSD-3-Clause-style (`cmaps/LICENSE`) |
| `standard_fonts/` (16 files, 798,046 B: 10 Foxit `.pfb` 200,615 B; 4 Liberation `.ttf` 573,724 B; 4 licence files 23,707 B) | B1 lazy `/pdfjs/standard_fonts/` | Foxit/PDFium BSD-3-Clause (`LICENSE_FOXIT`); Liberation fonts GPLv2 with font-embedding exception (`LICENSE_LIBERATION`) — review notice/source obligations before shipping |
| `iccs/CGATS001Compat-v2-micro.icc` + `LICENSE` | B1 lazy `/pdfjs/iccs/` when used | ICC profile CC0 1.0 (`iccs/LICENSE`) |
| `wasm/jbig2.wasm` + `jbig2_nowasm_fallback.js` | B1 lazy `/pdfjs/wasm/` when JBIG2 used | PDFium BSD-3-Clause (`LICENSE_JBIG2`), Mozilla wrapper Apache-2.0 (`LICENSE_PDFJS_JBIG2`) |
| `wasm/openjpeg.wasm` + `openjpeg_nowasm_fallback.js` | B1 lazy when JPEG2000 used | OpenJPEG BSD-2-Clause (`LICENSE_OPENJPEG`), Mozilla wrapper BSD-2-Clause (`LICENSE_PDFJS_OPENJPEG`) |
| `wasm/qcms_bg.wasm` | B1 lazy when ICC/CMYK conversion used | MIT (qcms + Mozilla; `LICENSE_QCMS`, `LICENSE_PDFJS_QCMS`) |
| `build/pdf.renderer.mjs`, `build/pdf.sandbox.mjs`, `image_decoders/*`, `web/pdf_viewer.css`, `web/pdf_viewer.mjs`, `wasm/quickjs-eval.*` | **Not shipped** by default; do not copy unless a reviewed path needs them (QuickJS eval excluded) | Apache-2.0 / QuickJS MIT + Mozilla MIT |

Only the CMaps and standard-font paths were runtime-verified in S0 (Japanese fixture); WASM/ICC,
JBIG2/JPEG2000/CMYK and vertical/embedded fonts remain P1/Q2 fixtures. Copy the matching licence
files next to any ancillary directory B1 actually serves (e.g. `pdfjs/cmaps/LICENSE`) and update
`docs/THIRD-PARTY.md`.

## `@noble/hashes@2.5.1` (MIT)

Pinned exactly in `web/package.json` for D1/R1 incremental full SHA-256 (`@noble/hashes/sha2.js`,
`sha256.create()`/`update()`/`digest()`). MIT licence; maintained by Paul Miller, audited. No
runtime dependencies and no install/build scripts. Used locally for copy identity; hashes never
leave the device.

## Comic formats (PDF, CBZ, loose images)

No additional third-party package is shipped for I2. PDF uses the `pdfjs-dist@6.5.438` pin above; copy identity uses
the `@noble/hashes@2.5.1` pin above; CBZ uses the browser's built-in `DecompressionStream`; loose JPEG/PNG/WebP images
use the browser's platform image decoding; the bounded ZIP index, raster pipeline and image-set adapters are
BetterReads's own code in this package (`src/formats/zip`, `src/formats/raster`, `src/formats/cbz`,
`src/formats/images`). The generated fixtures under `fixtures/` are test-only and not shipped. No file, cover, hash,
filename or place is uploaded.

## `@libellus/reader-engine`

Project code, MIT (repository `LICENSE`). Private workspace package; no third-party source
vendored here.

## Excluded dependencies

No FXL EPUB, RAR/7z/CBT, ONNX or PanelView package is added by C1. Optional RAR/7z/CBT decoder
pins require the separate serialized follow-up after S2 qualification and owner artifact/licence
approval.
