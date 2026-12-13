# The page-reference chip inside a note

A static mock-up for the first slice of [docs/plans/page-refs.md](../../plans/page-refs.md): the chip in a note's
bubble, in place on the Notes page, at 360 px and in both themes. The visual design only. No `.vue`, no test, no
migration; nothing in `web/` imports it.

Open `chips.html` in a browser (it is one file: no build, no server, no request — the faces are embedded).

The page has two controls for reviewing it: **Theme** (Light · Both · Dark, default Both, so every case shows the two
rooms side by side) and **Chip language** (Deutsch · English). Case 6 ignores both and always shows German and
English in both themes, so the wording can be checked without clicking.

The parser the mock is drawn against lives on `fabkho/page-refs` (`web/app/utils/pageRefs.ts`), not yet on `main`.
Nothing here depends on it, but the wording rules below are why it returns numbers, never words.

## What it looks like

A reference is set in **the figure register**: `Geist Mono` 500, 13 px (the `text-caption` size), tabular figures,
`inkMuted` (74 %) — the same quiet the app gives authors and meta lines — sitting on the body's baseline in the 15/20
prose. The chip is inline, `radius-sm`, and it is **not** the lamp colour: the accent is for the one thing that is
lit, and a note with three references must not glow.

The reference is findable because the *register* changes (mono, tabular, one step quieter), not because it shouts.
That is the whole thesis: the note is the member's writing, the chip is an annotation on it.

Two forms, and only one difference:

| | Words | Ring | Rest of it |
|---|---|---|---|
| **Link** (the jump can be honoured) | identical | `inset 0 0 0 0.5px hairlineStrong`, radius `sm` — the app's `edge`, the ring a pill under a book page wears | press fills `fill`, then `fillStrong`; focus is the 2 px `accentInk` ring; a 44 px target under it |
| **Label** (it cannot) | identical | none | nothing to press, nothing to focus, `cursor: text` |

On her own note the bubble is ink, so the chip inverts: `onInk` at 74 % for the words, a 24 % ring, an 8 % ground
while pressed, and the focus ring takes the brighter `accent` (the light-theme `accentInk` is too dark on ink).

The colon he types stays ordinary text and is pulled tight against the ring: a chip followed straight by punctuation
gives back its inner end padding, so it reads `S. 120: der Satz` and not `S. 120 : der Satz`. A component knows this
from the next segment's first character; the mock finds it with a small script.

## The five questions, and what I recommend

### 1. What does the chip look like, so a reference is findable without being louder than the words?

**Mono 13/16, tabular, `inkMuted`, on the text's baseline, `radius-sm`, and no colour.** The register switch does the
finding: a number set in mono inside Geist prose reads as a different kind of thing without being bigger, bolder,
darker or coloured. Nothing about the chip is a new idea — it is the app's own figure treatment (`figures`,
`text-meta`, the mono meta line) applied inline.

Rejected: the lamp amber (`accentInk`) on every reference — it makes chips the loudest thing in the bubble and breaks
principle 2 of `docs/DESIGN.md`; a heavier pill with `surfaceRaised` and a shadow, which turns a note into a list of
tags; and `inkFaint` (62 %), which is one step too quiet to carry a number the member has to read.

### 2. Which words does it show — his marker, or the reader's language?

**The reader's language, from i18n, never from the parser.** The parser returns `{ from, to, next }` numbers and
offsets; the marker he typed (`S`, `P`, `s.`, `p.`) is not carried into the chip's words. A German reader sees
`S. 120` (*Seite*) and `Z. 21` (*Zeile*); an English one sees `p. 120` and `L. 21`. Case 6 shows the four frames;
the English `L.` is a capital so it cannot be read as a one.

Proposed keys (names are the plan's to settle, the shape is this):

| Key | de | en |
|---|---|---|
| `notes.refs.page` | `S. {n}` | `p. {n}` |
| `notes.refs.pageRange` | `S. {from}–{to}` | `p. {from}–{to}` |
| `notes.refs.pageF` / `pageFF` | `S. {n}f` / `S. {n}ff` | `p. {n}f` / `p. {n}ff` |
| `notes.refs.line` / `lineRange` | `Z. {n}` / `Z. {from}–{to}` | `L. {n}` / `L. {from}–{to}` |
| `notes.refs.pageLine` | `{page} {line}` | `{page} {line}` |

A range keeps the en dash the owner typed (it is the typography of `120–125`, not a word), and `ff`/`f` stay as
written — the chip does not count them out (`S. 120ff` is not "120–121"), which answers the plan's first open
question the same way the plan does. The `page-line` form joins the two halves with a space and no comma, as the
parser does.

### 3. Does a tappable chip need an affordance before the tap?

**Yes: the ring. No underline, no chevron, no second colour.** A ring is what this design uses to say "an object you
can touch" (`.edge`, the pills under a book page, the composer's chips), and a half-pixel hairline is as quiet as an
affordance can be while still being one. The underline is taken: in this app it means a link out (`LegalLinks`,
`UiPressLink`), and this chip does not leave the page — it scrolls the reader it is already open on. A chevron inside
a sentence reads as a menu and puts row furniture in prose.

The rest of the affordance is after the tap, where it costs nothing: the ground fills while pressed (`fill`), and the
app's 2 px `accentInk` ring for a keyboard or VoiceOver. Nothing moves, so there is nothing to reduce under
`prefers-reduced-motion` — the only transition is a 100 ms background colour, which `main.css` already flattens to
1 ms.

The 44 px target needs no layout change: the chip is ~18 px tall in a 20 px line, so the target is drawn under it with
a pseudo-element on the inline box, as a pill does. It overlaps the line above and below; those lines hold no other
control, so nothing is stolen from them.

### 4. Is the label visually distinct, or identical?

**Distinct — and the whole difference is the ring.** A reference is equally findable as a link and as a label: the
words, the register and the size are identical. Only the promise differs, and the promise is exactly what the ring
says. That is the honest answer to "why does one tap and the other not": one of them is a box you can press, the
other is figures in a sentence.

The three frames of case 3 are the test. 3a (EPUB 3 with `page-list` / `doc-pagebreak`) has the ring, 3b (an EPUB
without them) has none, 3c has none because `S. 9999` in a 200-page Book is a page that cannot be honoured — the same
label, for the same reason, even though the EPUB could have jumped. Never approximate, never a dead link, never a
disabled style: a label is not a broken button, it is what he wrote.

If the ring alone turns out to be too quiet for a member's eye, the fix is one lever, not a redesign: the label's
figures move to `inkFaint` (still ≥ 4.5:1) so the link's `inkMuted` is a step up as well. I would not do that first —
it makes a Book's notes look different depending on the edition, for a difference in promise rather than in content.

### 5. Inline with the text flow, or on its own line?

**Inline, on the baseline, wrapping with the sentence.** Case 5 is the evidence: a long note with a reference at the
start, one in the middle and one at the end still reads as three sentences. A chip on its own line would break the
sentence it belongs to, and a note with three references would become a list of places with fragments under them —
which is not what he writes and not what the parser's segments describe (they are offsets into a body, i.e. into a
flow of text).

Case 4 is where this costs something: three rings in a short bubble are as loud as the chip ever gets. They are still
quieter than the words (74 % against 100 %, hairlines, no fill), and the third is written `S. 130ff` rather than a
range for exactly that reason — but it is the case to look at twice before the component is written.

## What the mock keeps

- Tokens only: `inkMuted`, `hairlineStrong`, `fill`, `fillStrong`, `onInk`, `accentInk`, `accent`, `radius-sm`,
  `text-caption`, `size-touch`, `duration-instant`. No new colour, no new size, no theme-specific variant.
- The bubble, the sender line with a public note's globe, the avatar and the reaction pill are a copy of
  `UiBubble`, `pages/notes/[book]/[chapter].vue` and `UiReactionBar`'s pill, at 360 px, with the reaction pill on the
  bubble's inner corner as the app draws it (`bottom: -15px`; the app's own holder leaves it `mb-ms`).
- Both themes from `tokens.generated.css`; the stage, the controls and the captions belong to the review harness,
  not to the app.

## What it does not decide

- **What a tap does.** The mock assumes it is honoured and does not draw the jump. Scrolling the reader it is already
  open on is the small version; opening the reader on that page is the bigger one. Not this slice.
- **The composer.** Recognising a reference while it is typed is the plan's risky second slice and is not designed
  here (what happens mid-word, on paste, on undo, in a selection).
- **The i18n key names** above, and whether `page-line` is one key or two joined by the component.
- **Which edition's page list counts.** The plan's fourth question (line numbers differ per edition) is untouched: a
  line reference is his own note, so a line never makes a chip a link on its own; only the page half can.
