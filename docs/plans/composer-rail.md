# Composer rail: page references and tools in the Notes composer

Status: **proposed, implementation in progress** (plan, 2026-12-17). The approved visual/interaction mock is
`docs/prototypes/composer-rail/` on the `fabkho/scan-mocks` branch (excluded from releases until merged;
`rail.png`, `rail-a1..a3.png`, `rail-live.png`, `rail.html`).

## Owner decisions

- One shared rail above the Notes composer capsule: page-reference chips lead, tool chips follow
  (Photo, GIF, Spoiler; **Scan page joins this same rail with the OCR task**, not here).
- The rail is always there (it carries the tools), one fixed 34 px row. A reference chip enters at the head
  and pushes its siblings; no reserved slot or placeholder, no step that lifts or lowers the capsule.
- Reference chips are derived from the draft text by the existing matcher (`utils/pageRefs.ts`, read-only:
  the plain textarea is never rewritten). Chip look: the app's `PageRef` language as a quiet fill pill of
  rail height (words sans medium, digits mono, muted ink, no ring); a chip is a **label**, not a tap target
  and has no × — it leaves when its reference is edited out of the draft. Existing parser scope stays as is
  (duplicates included); no parser or database change for references.
- Both references and tools scroll sideways when the row overflows; trailing fade; tools hidden past the
  edge stay reachable by scrolling (never pinned or collapsed).
- **Motion is required in the real build**: a Vue `TransitionGroup` over the rail's children gives enter,
  leave and move transitions (FLIP transform) so a reference animates in, a removed reference animates out,
  and every sibling (other reference chips and the tool chips) slides smoothly instead of snapping.
  A reference being completed stays one chip while its words grow; no per-keystroke chip enter/leave.
  Edit/leave use the motion tokens (`standard` in, `exit` out, `standard` ease); Reduce Motion resolves at
  once through the existing CSS rule. The rail's 34 px height never animates.
- **Photo, GIF and Spoiler are enabled for Notes in this task.** Today the Notes composer only sends text
  and voice (the `room_messages.spoiler` column exists but decision 29 left it unused; `UiComposer`'s
  photo/GIF chips are not passed by the Notes or buddy-read composers). The tools work end to end for Notes:
  backend, client store, rendering, visibility, replies, quotes, reports, delete/remove, and offline queue.
  The **Scan page** chip is deliberately left to the OCR task.
- The buddy-read composer and message list are not changed by this task; the rail component is built so a
  future Scan page chip (and a buddy-read composer) can reuse it.

## What the task delivers

1. **Rail UI** (`NotesComposerRail.vue` or equivalent, in the new-note composer only; the compact edit bar
   stays compact): ref chips + Photo / GIF / Spoiler chips in one 34 px horizontally scrollable row,
   trailing fade, keyboard reachable, stable chip identity while typing, animated enter/leave/move, live
   announcement of recognised references preserved from `PageRefStrip.vue`.
2. **Photo notes**: picker chip opens `input[type=file]` (`image/jpeg,image/png,image/webp`, max 5 MB,
   width/height read from the image), optimistic bubble, upload to the private `note-photo` bucket, signed
   URLs for viewers (5 min, cached/re-signed), open full screen in `UiMediaViewer`, delete/remove sweeps the
   object, failure codes and retry/discard offline queue.
3. **GIF notes**: GIF chip opens the base `UiGifPicker` (KLIPY provider through a new authenticated edge
   function with the key server-side, high content filter, attribution/placeholder, no ads or member ids),
   sends a KLIPY GIF note (`static*.klipy.com` URL + width/height, validated in the database), optimistic
   bubble, offline queue, unavailability/error states. README processor table, THIRD-PARTY, SETUP secret
   (`KLIPY_API_KEY`) and privacy wording are updated.
4. **Spoiler notes**: Spoiler chip toggles a per-draft flag (`aria-pressed`, visible active state), sent as
   `p_spoiler` on text/photo/GIF notes (and as job state offline); rows return `spoiler`; the bubble draws
   the base veil (`UiBubble` `veiled` + "Spoiler · Show anyway", content out of sight and out of the
   accessibility tree) until revealed on the device; a spoiler photo/GIF is not signed/fetched before
   reveal; quotes of spoiler notes do not leak the words (say "Spoiler").
5. **Backend**: one additive migration (`room_messages` gains nullable photo/GIF columns and updated shape
   checks; `kind` text/voice/photo/gif; `post_note_photo`, `post_note_gif`; `note_json`/`note_quote`
   carry media/spoiler; tombstones and moderation clear media and queue photo objects; `edit_note` only
   text; storage bucket/policies; sweep extended to `note-photo`), schema snapshot regenerated, pgTAP tests.
6. **Docs/tests**: parity, `docs/plans/page-refs.md` + `docs/plans/composer-rail.md`, i18n en/de, unit
   tests for data/store/parser identity, pgTAP, e2e for the rail (including mid-flight motion assertions,
   capsule fixed position, overflow scrolling, photo/GIF/spoiler flows), build verification.

## Out of scope

- The OCR / page-scan flow (direction B, `docs/plans/page-scan.md`) and its Scan page chip.
- Buddy-read composer tools and buddy-read photo support.
- Edits to applied migrations (a new migration only), full typecheck, production.
