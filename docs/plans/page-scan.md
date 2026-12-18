# Scanning a book page into a note (OCR): findings and follow-up plan

Status: **mocked and decided; not implemented** (findings/plan recorded 2026-12-17). The prototype files
and screenshots live under `docs/prototypes/page-scan/` on the `fabkho/scan-mocks` branch (excluded from
releases until merged; prototype commits `f4ff2152`, `d391b115`, `9738d807`, `9858a2ce`, `2e490eba`,
`7774e248`). OCR itself is hard-coded in the mocks (invented German page "Der Salzgarten", Kapitel 5, S. 87);
they settle the flow and selection interaction only.

## Findings from the mock pass

- Three directions were built, each light/dark, EN/DE UI strings, with the same states (composer entry,
  camera choice, capture, processing, pick/transcript, insert, sent):
  - **A — lens** (`lens.html`): photo stays full screen, OCR word boxes over the photo, tap/drag selection.
  - **B — text first** (`text.html`): photo shrinks to a header; the transcript is the screen as selectable
    paragraphs narrowing to line then word by tap, with the reader's ink selection bubble and drag handles.
  - **C — pick then refine** (`pick.html`): detected paragraph regions first, then word-level refine.
- **Owner chose B** (text first) as the direction to build.
- **Insert in B**: the selected passage is pasted as real text into the composer field (plain textarea stays
  plain); the recognised page reference shows as a `PageRef`-style chip above the capsule through the shared
  rail (same matcher, `S. 87`). Quote styling belongs to the sent note bubble, not the composer: state F
  (`text-sent.png`) keeps the passage in the member's bubble with the quote header "Der Salzgarten ·
  Kapitel 5" and a plain `S. 87` line underneath in the quote header's own type — no bordered tag.
- **Selection / actions**: Copy and Insert live only in the e-reader-style ink selection bubble
  (`web/app/components/reader/SelectionMenu.vue` language; the reader's `engine.ts`/`geometry.ts` tap-narrowing
  and drag-handle model is the template). Retake and Discard stay in the bottom bar; Discard confirms.
- **Composer entry**: the mock mirrors the real `UiComposer` (glass tool chips above the capsule, audience
  in the split send button, `@fabkho/ui` 0.13.3 icon-only tab); **Scan page sits in the same shared 34 px
  rail as Photo/GIF/Spoiler, after them** (the rail is implemented; see `docs/plans/composer-rail.md`; OCR itself remains this follow-up).
- **Technical direction from the assessment**: on-device OCR with Tesseract.js (`deu+eng` shown in the
  mock's progress line), camera still via `input[capture]` / the native still capture sheet — the reliable
  path on the installed iOS PWA — with the existing barcode scanner's camera handling as reference. No
  server OCR and no page photo upload in the planned flow.
- No app code, migrations or tests were touched by the mock task.

## Follow-up plan (slices)

1. **Rail entry + capture**: add the Scan page chip via the rail's tools extension; camera choice/upload
   still sheet (`input[capture=environment]` with a library file fallback), permission/denied/no-camera
   states, one photo at a time, no image persisted beyond the OCR session. i18n en/de, e2e for entry and
   cancel/discard.
2. **OCR on-device**: lazy-load Tesseract.js and its `deu+eng` trained data from the app's own origin
   (never the main bundle or the precache; no CDN; CSP-checked), Web Worker, progress/reading state,
   timeout/cancel/cleanup of worker and memory; OCR failure/empty-page/retake states; bundle-budget entry.
   Update `docs/THIRD-PARTY.md` (Tesseract.js licence, trained data source) and HOSTING/TESTING notes.
3. **Transcript and selection (direction B)**: transcript screen with photo header; tap-narrow
   paragraph → line → word replicating the reader's selection language and drag handles; ink selection
   bubble Copy / Insert; paragraph/line geometry without overlays; states from `docs/prototypes/page-scan/`;
   Reduce Motion still.
4. **Insert into the note**: paste passage as real text at the composer cursor (preserve selection/undo,
   max 2000), inject the recognised page reference (`S. n`) into the draft so the rail chip appears
   immediately, keep the draft editable; define how the quote header ("title · chapter", page line) is
   represented in the sent note without breaking plain-text body compatibility — decide between structured
   quote metadata in the note payload and a rendered convention; ensure old clients/database stay sane.
5. **Persistence, privacy, verification**: decide whether the scanned photo is discarded immediately after
   OCR (planned) and document it; do not store OCR photos; tests for OCR/selection helpers in unit tests,
   e2e with a fixture image and stubbed OCR where deterministic, real-device/PWA still capture notes;
   parity/plans updates when built.

## Open items to settle when starting the OCR task

- How the recognised page number is obtained/corrected (OCR header detection versus an editable page field
  before Insert); the mock assumes S. 87.
- Persisted shape of the quoted passage's source header (structured metadata versus body convention).
- Exact OCR worker/model asset sizes and whether `deu+eng` both ship initially.
- Whether OCR handles only one page per note or supports a retake replacing the same selection.
