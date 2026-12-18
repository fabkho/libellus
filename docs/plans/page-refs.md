# Page and line references in a note

Owner's ask (2026): "when I am taking notes for a book I often want to tag the page … I type S for *Seite*, then
the page number, then a colon, then what I want to say about that page. I want to make some kind of tag out of this —
auto-detected." So `S120: the sentence that struck me` is written today and comes out as plain text; a note should
show the reference as a chip and leave the words alone. Lines come too, later: `S120 L21`.

Status: **the parser, the chip in both threads, and the reference recognised in the shared composer rail** (slices 1–3, below; rail details in `docs/plans/composer-rail.md`).
A note's words — and a buddy read's message's — are drawn as they were typed, with each reference a chip
(`components/notes/PageRef.vue`, the owner's direction A of `docs/prototypes/page-refs/chips.html`); it is a **label** — no
tap, no link, and no ring until a reader's EPUB can confirm the page. While she types, the Notes composer's shared
rail (`components/notes/NotesComposerRail.vue`) shows the same chips ahead of its Photo/GIF/Spoiler tools. No database
change and no column for references: the body a note was written in stays the only thing stored, and `utils/pageRefs.ts`
reads references out of it at render time. `tests/page-refs.test.ts` pins every marker and every refusal below;
`tests/page-ref-chip.test.ts` and `e2e/notes-page-ref.spec.ts` pin the chip itself, `e2e/buddy-page-ref.spec.ts` the
same chip in a buddy read, and `tests/page-ref-announce.test.ts` with `e2e/notes-composer-rail.spec.ts` the rail's
announcement, stable identities and enter/leave/move behavior.

## Render time, not a column

A reference is never parsed into a table. The body stays the source of truth exactly as typed, so old notes get
chips the moment a screen calls the parser, nothing needs backfilling, and the parser has no idea how long the Book
is (`S9999` on a 200-page Book is still a reference; showing it is the renderer's business). The parser returns
`{ kind, page, line, raw, start, end }` — numbers and offsets, never words. EN and DE word a chip differently, so
the wording is i18n's and lives in the component.

## Markers (the owner's decision, not to be widened by accident)

- **Pages**: `S` (*Seite*) and `P` (*page*), any case, the dot after the marker optional — `S120`, `S.120`, `s. 120`,
  `P 120`, `p.120`.
- **Ranges**: `S120-125`, `S. 120–125` (hyphen, en dash, em dash), and the German academic `S120f` (this and the next
  page) and `S120ff` (this and the following ones).
- **Lines**: `L21` and `Z21` (*Zeile*), the same dot and range forms.
- **Both**: `S120 L21`, `S. 120 Z. 21` — page first, that order only (`L21 S120` is two references, not one chip).

**Refused on purpose**: `Pos.` / `Loc.` (Kindle positions, which name no page of a printed Book); `K`, `Kap.`,
`chapter` (the chapter is already the thread); `%`; and a bare number — `120` alone is a number, a reference needs a
marker.

## Where it is deliberately quiet

A reference starts at a word boundary, so `BAS120`, `as120` and `PS120` never match. Otherwise the parser prefers
**not matching**: a wrong chip is worse than a missing one. A number glued to a letter (`S120x`, `S120S121`) is no
reference; a thousands separator (`S1.200`, `S1,200`, `S1 200`) is refused rather than read as page 1; `S12%` and
`S-120` are refused. `S120-` is accepted as page 120 with the dash as text, because a dash with no second number is
prose and refusing it would drop `S120—the sentence` too. `S. 120` is accepted although `S.` is also a name's
initial: no digit follows an initial in ordinary prose. All of it, with reasons, is in the module's comment.

## Slices

1. **The chip in the bubble — landed.** `pages/notes/[book]/[chapter].vue` maps `pageRefSegments(item.body)` in
   `UiBubble`'s `#body` slot, taken only for a text note that holds a reference (a voice note, a tombstone and a text
   without one keep the base's body). The chip is direction A of `docs/prototypes/page-refs/chips.html`, and it is a label:
   the ring, the tap and the confirmation from the reader's EPUB come later, as `PageRef.vue`'s one `confirmed` prop.
   **Why the app draws a card at all.** `#body` is the base's *whole* card, not its words: supplying it means drawing the
   wrapper, the ground and the quote, which the page copies from `@fabkho/ui` `app/components/ui/Bubble.vue`'s default body
   (the comment on the slot names them, for a UI bump). The clean fix is upstream — a narrower `words` slot over
   `{{ item.body }}` — and it is not cheap today: `~/code/ui` is mid-migration. Note it for the next `@fabkho/ui` move
   rather than keeping a second copy of the card here.
2. **The chip in a buddy read — landed.** `pages/together/[id]/[section].vue` draws the same chip for a message that holds a
   reference, through the same `#body` slot taken the same way (only a text message with a reference; a voice message, a
   tombstone and a plain text keep the base's body). The card is that same copy of `Bubble.vue`'s default body again — with the
   **base's own `UiQuote`** for the quote it answers: a buddy read's quotes are the base's data (`quoteFor`) and have none of a
   note's "you can't see this" / "removed" words, so `components/notes/Quote.vue` stays the Notes' alone, the notes thread draws
   exactly what it drew (`e2e/notes-page-ref.spec.ts` proves it), and the quote the card draws is byte for byte what the base's
   default body drew before. `components/notes/PageRef.vue` is reused as it is (same label, same accessible names), and her own
   ink message inverts the chip's words as a note's does. `web/e2e/buddy-page-ref.spec.ts` is the flow.
3. **The reference recognised while it is typed — landed in the shared rail.** The approach is the **fixed 34 px rail** over the composer's capsule —
   not a chip inside the field: the chip's own styling moves glyphs, so an overlay mirror cannot draw it, and `@fabkho/ui`
   `Composer.vue` is a `<textarea>` and stays one. `components/notes/NotesComposerRail.vue` reads the draft (`findPageRefs`) and
   draws one `NotesPageRef` per reference — the thread's own chip, no second styling, its localised accessible name for free —
   ahead of the Photo/GIF/Spoiler tools, in the **new-note composer only** (the edit bar is a compact capsule rewriting one
   existing note and gets no rail). The field is never touched: the parser is only read, and nothing goes inside the field.
   The rail is always present because it carries the tools; its height never animates and the capsule never moves. Reference
   and tool chips enter over `standard`, leave over `exit`, and slide with a real FLIP `move` transition; a reference being
   completed keeps one identity while its words grow. Overflow scrolls sideways with a trailing fade, never a second row.
   With Reduce Motion every transition finishes at once and the state still arrives (rule 4; `main.css` cuts them to 1 ms).
   **The announcement** (`role="status"`, `aria-live="polite"`) keeps the former strip's frame: the recognised references in
   words — the same names a chip's `aria-label` carries — speaking only when the **set** changes and after a debounce of about
   half a second, so typing `S. 120` says it once and not for `S.`, `S. 1`, `S. 12`, `S. 120`. The decision is the pure function
   `pageRefSetChanged` in `utils/pageRefAnnounce.ts` (with `pageRefNames` for the words), tested in
   `tests/page-ref-announce.test.ts` without a browser. `e2e/notes-composer-rail.spec.ts` runs the flow twice — under Reduce
   Motion and with motion — and uses atomic before/after drafts for the insertion/removal identity checks so WebKit caret
   differences and temporarily invalid intermediate markers are not mistaken for rail behavior. See
   `docs/plans/composer-rail.md` for the tools and media flows; Scan page/OCR remains `docs/plans/page-scan.md`.
4. **A quiet hairline under the reference, inside the field — optional, not attempted.** A paint-only mirror over the
   textarea (`text-decoration` or a `box-shadow` line, which move no glyph) is the only in-field route that keeps the native
   field; the chip's own styling cannot be mirrored. It ships only if its alignment is measured to be honest, and it is
   dropped otherwise — the shared rail already does the useful part.

## Open questions for the owner

1. **Does the chip count `f`/`ff` out?** "S. 120f" could show "S. 120–121" or stay as written. *My answer: as
   written* — it is what he typed, and `ff` has no fixed number of pages.
2. **Does a chip do anything?** Tap to filter the Book's notes by page, or a label only? *My answer: label first*,
   the interaction is its own slice.
3. **Are the refusals above acceptable?** Especially `S1.200` and `S120S121`, which he may write by accident.
   *My answer: yes* — they are rarer than the false chips they prevent, and the fallback is plain text, not an error.
4. **Line numbers** differ between a print edition and an ebook. Does a line chip need the edition, or is it his own
   note and nothing else? *My answer: his note, no edition, no validation.*
