# Page and line references in a note

Owner's ask (2026): "when I am taking notes for a book I often want to tag the page … I type S for *Seite*, then
the page number, then a colon, then what I want to say about that page. I want to make some kind of tag out of this —
auto-detected." So `S120: the sentence that struck me` is written today and comes out as plain text; a note should
show the reference as a chip and leave the words alone. Lines come too, later: `S120 L21`.

Status: **the parser and this plan, nothing user-visible yet.** No database change, no component: the body a note was
written in stays the only thing stored. `utils/pageRefs.ts` reads references out of a body at render time and returns
offsets and numbers; `tests/page-refs.test.ts` pins every marker and every refusal below.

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

## Next slices

1. **The chip in the bubble.** `pages/notes/[book]/[chapter].vue` draws each note with `UiBubble` and already
   overrides `#sender`, `#quote` and `#face`; `#body` is free over a plain `{{ item.body }}`. Map
   `pageRefSegments(item.body)` there — no change to `@fabkho/ui` or `@fabkho/chat`. The chip's look needs a mock-up
   first, and this plan does not design it.
2. **The composer**, which is the risky one: it means reading text while it is being typed, and typed text is the
   member's own. Recognising there should be sold in a mock-up before any code (what happens mid-word, on undo, on
   paste, in a text selection).

## Open questions for the owner

1. **Does the chip count `f`/`ff` out?** "S. 120f" could show "S. 120–121" or stay as written. *My answer: as
   written* — it is what he typed, and `ff` has no fixed number of pages.
2. **Does a chip do anything?** Tap to filter the Book's notes by page, or a label only? *My answer: label first*,
   the interaction is its own slice.
3. **Are the refusals above acceptable?** Especially `S1.200` and `S120S121`, which he may write by accident.
   *My answer: yes* — they are rarer than the false chips they prevent, and the fallback is plain text, not an error.
4. **Line numbers** differ between a print edition and an ebook. Does a line chip need the edition, or is it his own
   note and nothing else? *My answer: his note, no edition, no validation.*
