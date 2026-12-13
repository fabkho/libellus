# The page-reference chip: three directions

A static mock-up for the first slice of [docs/plans/page-refs.md](../../plans/page-refs.md) — the chip inside a note's
bubble — with **three directions** to choose between instead of one. The same bodies, the same bubble, the same
tokens; only the reference differs. Visual design only: no `.vue`, no test, no migration, nothing in `web/` imports it.

Open `chips.html` (one file: no build, no server, no request — the faces are embedded). Two controls for reviewing:
**Theme** (Light · Both · Dark, default Both) and **Chip language** (Deutsch · English), and the page measures itself
in your browser and prints every number it argues with.

## What changed since the last round

**The gap was the font, not the padding.** A space in Geist Mono at 13 px is **7.8 px**; in the proportional Geist at
13 px it is **3.16 px** — 2.4× wider, exactly as measured. A chip that keeps a mono space between marker and number
therefore reads `S.` + a hole + `120` at any padding. No direction below uses a font space at all: the marker and the
number are two runs in an inline-flex token and the **join is a CSS `gap` the direction sets** (2.5–3 px), so the mono
space cannot come back by accident. What the member typed still decides whether there is a join at all — `raw` carries
it, and `S.120` renders with `gap: 0`.

**The ring no longer means "an EPUB 3 with print pages".** A ring (A), a rule (B), the filled pill (C) means **"this
jumps, and the edition behind it is confirmed against the member's own"** — ISBN or page count. Where it cannot be
confirmed the reference is a **label**, never a dead or disabled link. Case 3 in each direction shows the same words
in a Book that is confirmed and one that is not.

**The three defects from the last round are fixed, and measured:**

| | `S. 120` | `S. 120–125` | `S. 120ff` | `S. 120 Z. 21` | box height | padding |
|---|---|---|---|---|---|---|
| **A** box / client / scroll | 47.0 / 47 / 47 | 78.2 / 78 / 78 | 62.6 / 63 / 63 | 80.9 / 81 / 81 | 19 px | `1.5px 5px` |
| **B** box / client / scroll | 35.1 / 35 / 35 | 61.5 / 62 / 62 | 48.3 / 48 / 48 | 68.5 / 69 / 69 | 20 px | `0` |
| **C** box / client / scroll | 54.7 / 55 / 55 | 83.5 / 84 / 84 | 69.1 / 69 / 69 | 86.8 / 87 / 87 | 24.2 px | `4px 10px` |

`scrollWidth <= clientWidth` in all twelve (`overflow: no` on the page's own form table). The old direction failed
this because of two things, both gone: the 44 px tap target was drawn with a pseudo-element that extended 4 px past
the box on each side (it now extends vertically only, so it cannot inflate the measurement), and `ref--tight` had cut
the end padding to 1 px. **The padding is not decorative** — at 13 px the widest form (`S. 120 Z. 21`) needs 5 px to
keep its glyphs inside the ring, and the component must not shave it to fit a line.

The colon is ordinary text: A and C leave a **2 px hair outside the box** when punctuation follows straight after
(a margin, not padding — padding is inside the ring and would only move the digits), and B, having no box, lets the
colon follow the figure as it would follow any number.

## The three directions

### A · the figure register, tightened

The number in Geist Mono 500 (tabular), the marker in the interface face at the same 13 px, one token on the prose
baseline, a hairline `hairlineStrong` ring at `radius-sm` when the edition is confirmed and nothing when it is not.
Join 2.6 px (the thin space). **Claims:** an annotation on the writing — the number is a figure, the marker a word.
**Costs:** it is the quietest of the three; without the ring it is almost only type, so it is found by looking rather
than by being told. **Suits** prose notes with a few references, which is how he writes them now.

### B · prose first, no box

The marker keeps the prose face at prose size; the number drops to an 11 px mono figure raised 3.6 px over the
baseline — a footnote inside the line. No box at rest, and no line growth: its box is 20 px in a 20 px line.
A confirmed reference answers hover, press or focus with a 1 px lamp rule under the token (`accentInk`, `accent` on
her ink bubble). **Claims:** a mark inside the sentence; the reference belongs to the prose, not the interface.
**Costs:** no resting affordance — a member cannot see which reference taps until she touches it, and a label and a
link are identical at rest (case 3 shows it). **Suits** long, literary notes with many references, where the prose
must not be interrupted.

### C · the tag, in the app's own pill language

The token the app already uses for pills and chips (the genre chips under a Book page): sans words, mono figures, a
`radius-pill` capsule with `4px 10px` padding, 24.2 px tall. Confirmed is the filled pill (`fillStrong` on `ink`;
`onInk` at 12 % on her own ink bubble), unconfirmed the ringed one (`hairlineStrong` on `inkMuted`). **Claims:** a
tag — the object the plan asked for ("make some kind of tag out of this"). **Costs:** weight, and it is measurable:
the same long note's bubble is **249 px** against A's and B's **236 px**, because every line holding a capsule grows;
three references take over a short note. **Suits** short, list-like notes: a chapter read with a pen.

## The comparison, and what I recommend

| | A · figure register | B · mark in the prose | C · tag |
|---|---|---|---|
| What it claims | an annotation on the writing | a mark inside the sentence | a tag: an object with a shape |
| Confirmed, at rest | a hairline ring around the figure | nothing — a rule on hover, press, focus | the filled pill |
| Not confirmed | the same words, no ring | the same words, identical at rest | the same words in a ringed pill |
| The long note's bubble | 236 px | 236 px | 249 px |
| One `S. 120` | 47.0 px | 35.1 px | 54.7 px |
| What it costs | the quietest; the ring does all the noticing | no resting affordance | weight, and lines grow |
| Body it suits | prose notes with a few references | long, literary notes, many references | short, list-like notes |

**Recommendation: A.** It is the only one of the three that keeps the line at 20 px and still says "reference" at
rest: B's mark is invisible as a reference until it is touched, and C's capsule lengthens every line it sits in — by
13 px on the same long note — and at three references in a short note the pills take over the note. A is also the
smallest step from the direction already approved: the figure register and the hairline ring stay, and the only thing
that changes is the space, which was never a space but a mono cell. If the tag feel is what he wants, **C** is the
honest one — its filled pill is the strongest "this jumps" on the page — and I would spend that weight only on notes
that are mostly references. B is the one to pick if the prose must never be interrupted and he accepts that a
reference is discovered by touching it.

## The five questions, answered once per direction

| Question | A | B | C |
|---|---|---|---|
| How is a reference findable without being louder than the words? | the figure register: mono digits, tabular, one step quieter (`inkMuted`), 13 px inside 15 px prose | the raised small figure — a footnote's mark | the capsule's shape |
| Which words? | i18n, never the parser: `S.`/`Z.` in German, `p.`/`L.` in English, ranges with the en dash he typed, `ff` left as written | same | same |
| Affordance before the tap? | the hairline ring | none at rest; a 1 px lamp rule on interaction | the filled pill against the ringed one |
| Is the label distinct? | yes, by the ring | no, and that is its stated cost | yes: fill against ring |
| Inline or its own line? | inline, on the baseline, in all three — the segments are offsets into a body, i.e. into a flow of text, and the long note stays three sentences instead of a list of places | | |

Proposed i18n keys (the plan settles the names, this is the shape): `notes.refs.page` (`S. {n}` / `p. {n}`),
`pageRange`, `pageF`, `pageFF`, `line`, `lineRange`, `pageLine`. The markers and the join live in the component; the
parser keeps returning numbers and offsets only.

## Motion, accessibility, and what the mock keeps

- **Nothing moves** in any direction: A's pressed state is a 100 ms background colour, B's rule and C's fill are the
  same `duration-instant`; the focus ring is the app's 2 px `accentInk`. Reduce Motion has nothing to flatten.
- The tap target is 44 px high and as wide as the token (35 px for B's `S. 120`, 47 for A's, 55 for C's), drawn under
  the box by a pseudo-element that adds no width — WCAG 2.5.8's 24 px floor is met comfortably; the app's own 44 px
  rule is met in height on all three and in width on A and C.
- Tokens only (`docs/DESIGN.md`): `inkMuted`, `hairlineStrong`, `fill`, `fillStrong`, `onInk`, `accentInk`, `accent`,
  `radius-sm`, `radius-pill`, `text-caption`, `size-touch`. No new colour, no new size, no theme-specific variant.
- Both themes and both languages at 360 px, and the numbers above are from WebKit at DPR 2 with the app's own
  embedded faces: `getBoundingClientRect()` for boxes, `canvas.measureText(' ')` for the space advances (the box
  method rounds to the device pixel and reports 8.0/4.0 instead of the true 7.8/3.16).

## What it does not decide

- **What a tap does**: scrolling the reader it is already open on, or opening it there. Not this slice, in any of the
  three.
- **The composer** — recognising a reference while it is typed (`docs/plans/page-refs.md`, slice 2) is not designed
  here.
- **How confirmation is stored**: the mock only assumes the reader knows the edition's identity (ISBN or page count)
  and that the chip is told, per Book, whether a page can be honoured. That is the next plan's question, not the
  chip's.
