# Composer rail: page references and tools in the Notes composer

Status: **implemented, shipped-ready** (plan 2026-12-17; implementation finished 2026-12-18). The approved visual/interaction mock is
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
- **Photo, GIF and Spoiler are enabled for Notes in this task.** The tools work end to end for Notes:
  backend, client store, rendering, visibility, replies, quotes, reports, delete/remove, and offline queue.
  The **Scan page** chip is deliberately left to the OCR task.
- The buddy-read composer and message list are not changed by this task; the rail component is built so a
  future Scan page chip (and a buddy-read composer) can reuse it.

## What shipped

1. **Rail UI** (`NotesComposerRail.vue`, in the new-note composer only; the compact edit bar
   stays compact): ref chips + Photo / GIF / Spoiler chips in one 34 px horizontally scrollable row,
   trailing fade, keyboard reachable, stable chip identity while typing, animated enter/leave/move, live
   announcement of recognised references retained from the former preview strip.
2. **Shared photo preparation**: `web/app/data/photo.ts` wraps `@fabkho/chat` `preparePhoto` through
   `#layers/chat/app/utils/photo`. Every new pick becomes a **prepared JPEG at most 2 MB**, at most
   **1600 px on the long edge**, with EXIF/other metadata stripped and orientation applied. A gallery GIF is
   refused as `photo_type`; GIF notes have one route, the KLIPY picker. Existing JPEG/PNG/WebP rows remain
   readable, but new uploads are JPEG.
3. **Photo notes**: picker chip opens `input[type=file]`; the prepared bytes produce the optimistic bubble
   and upload, with retry/discard and the offline queue. The object lives in the private **2 MB `note-photo`
   bucket**, viewers get five-minute signed URLs (reused while fresh and signed again on failure), and open
   full screen in `UiMediaViewer`. Delete, owner removal, account deletion and the orphan sweep remove the
   object. An unstored prepared copy is memory-only; a stored photo waits at most four hours in the queue,
   ahead of the sweep's six-hour orphan window.
4. **GIF notes**: GIF chip opens the base `UiGifPicker`, using the shared KLIPY constants/normaliser from
   `#layers/chat/app/utils/klipy` and the authenticated **`klipy-gif` edge function**. `KLIPY_API_KEY` stays
   server-side. The function applies the strict `content_filter=high`, asks for WebP, twelve results a page,
   and returns normalised GIF metadata; the note stores only the validated `static*.klipy.com` CDN URL and
   dimensions, not an uploaded copy. Attribution is **Powered by KLIPY**, the search placeholder is
   **Search KLIPY**, and missing-key/upstream/offline states are words in the picker, never a crash. No ads,
   member id, `customer_id`, device identifier or share ping is sent.
5. **Feeds, topics and locales**: the Notes picker currently offers **Trending** plus search. With empty
   search words the function also maps `booktok` → `booktok`, `lesen` → `reading`, `buecher` → `books`, and
   `trending`/empty/unknown → KLIPY trending; explicit words beat the feed. Queries are trimmed to 50
   characters. English maps to KLIPY locale `us`, another valid two-letter locale passes through, and an
   absent/invalid locale defaults to `de`.
6. **Spoiler notes**: Spoiler chip toggles a per-draft flag (`aria-pressed`, visible active state), sent as
   `p_spoiler` on text/photo/GIF notes (and as job state offline); rows return `spoiler`; the bubble draws
   the base veil (`UiBubble` `veiled` + "Spoiler · Show anyway", content out of sight and out of the
   accessibility tree) until revealed on the device; a spoiler photo/GIF is not signed/fetched before
   reveal; quotes of spoiler notes do not leak the words or media label (say "Spoiler").
7. **Backend**: one additive migration (`room_messages` gains seven nullable photo/GIF columns and widened
   shape checks; `kind` text/voice/photo/gif; `post_note_photo`, `post_note_gif`; `note_json`/`note_quote`
   carry media/spoiler; tombstones and moderation clear media and queue photo objects; `edit_note` only
   text; storage bucket/policies; sweep extended to `note-photo`), schema snapshot regenerated, pgTAP tests.
   Photo/GIF replies follow **`post_note`**: any live visible parent in the same chapter, never wider than
   the parent. Client ids remain idempotent across kinds and chapters.
8. **Limits**: photo + GIF share the `private.note_rate` media ledger, **30/min and 200/day** (`media` and
   `media_day`), on top of the existing notes counters (30/min, 300/day) and the public-post budget. The
   `klipy-gif` function separately limits each member to 30 calls/min. Photo objects are at most 2 MB.
9. **Docs/tests**: parity, `docs/plans/page-refs.md` + this plan, i18n en/de, unit tests for data/store/
   parser identity, pgTAP, edge-function tests, and e2e for the rail and photo/GIF/spoiler flows.

## Out of scope

- The OCR / page-scan flow and its Scan page chip: follow-up plan `docs/plans/page-scan.md`.
- Buddy-read composer tools and buddy-read photo support; buddy-read behavior is unchanged.
- Edits to applied migrations (a new migration only), full typecheck, production.
