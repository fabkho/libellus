<script setup lang="ts">
// A page or line reference in a note, as a chip (utils/pageRefs.ts; docs/plans/page-refs.md, slice 1; the owner's **direction A** of
// docs/prototypes/page-refs/chips.html, "the figure register"): the marker in the interface face, the figures in the figure face with
// tabular digits, the two joined by the chip's own 2.6 px gap, and a hairline ring when the jump is confirmed.
//
// **The words are the member's.** What the chip shows is the reference's `raw`, cut into its words and its figures and drawn — never
// re-worded from i18n: a chip that silently rewrote what someone typed would be a lie, and `S. 120` and `p. 120` are how two members
// write the same page. i18n words the chip's **accessible name** only ("Seite 120", "page 120", a range, a page and a line), so a
// screen reader says the words instead of spelling out "S.120" (`role="note"`, because a bare span's role is `generic` and ARIA does
// not let a generic element be named; the drawn runs are `aria-hidden`, so the name is said once).
//
// **The join is the chip's, not a font's.** It is an inline-flex `gap`, so the mono space (7.8 px at 13 px, 2.4× a proportional one,
// which is the defect that started this) can never come back, and the space the member typed between `S.` and `120` stays a character
// of the body (collapsed inside its run) instead of becoming the gap.
//
// **It is a label.** Nothing here is a link, a tap or a promise of one: in this slice every chip is drawn unconfirmed (no ring), and
// the thread never passes `confirmed`. Whether a page exists is a reader-side fact (the EPUB's `page-list` and its ISBN live in the
// file on the device; the notes thread has no EPUB), so a later slice supplies it — as that one prop and nothing else.
//
// The chip keeps the body's line height: its box is 16 px of line plus 3 px of padding, and its negative block margin takes that back
// to 16, under the body's 20 px (`--text-body--line-height`), so a note with a reference is exactly as tall as one without.
import type { PageRef, PageRefNumbers } from '~/utils/pageRefs'

const props = withDefaults(
  defineProps<{
    /** The reference as the parser read it out of the note's body; what it matched (`raw`) is what the chip shows. */
    pageRef: PageRef
    /** The jump to this page is confirmed (the Book in hand has it): the hairline ring. Never in this slice. Default: `false`. */
    confirmed?: boolean
  }>(),
  { confirmed: false },
)

const { t } = useI18n()

/**
 * What a figure run starts with: a digit (`isDigit` in the parser is ASCII too), and it keeps the digits, the dash of a range and the
 * academic `f`/`ff` after them. Everything else is a run of words. The two together cover every character exactly once, so
 * `runs.map((run) => run.text).join('')` is `raw` — the body's own text, cut and never rewritten.
 */
const FIGURES = /^\d/

/** The runs of `S. 120–125ff` or `S. 120 Z. 21`: cut where a figure starts, and drawn in the face that run belongs to. */
function cut(raw: string): { text: string; figures: boolean }[] {
  return (raw.match(/\d[\d–—-]*(?:ff|f)?|[^\d]+/g) ?? [raw]).map((text) => ({ text, figures: FIGURES.test(text) }))
}

const runs = computed(() => cut(props.pageRef.raw))

/**
 * One half of a reference said in words: a page or a line, its range, or its `f`/`ff` ("page 120 and the following"). The figure is
 * the number as read (`0120` is 120); what he typed stays in the chip.
 */
function half(kind: 'page' | 'line', numbers: PageRefNumbers | null): string | null {
  if (!numbers) return null
  if (numbers.to !== null) return t(kind === 'page' ? 'notes.pageRef.pages' : 'notes.pageRef.lines', { from: numbers.from, to: numbers.to })
  if (numbers.next === 'f') return t(kind === 'page' ? 'notes.pageRef.pageNext' : 'notes.pageRef.lineNext', { n: numbers.from })
  if (numbers.next === 'ff') return t(kind === 'page' ? 'notes.pageRef.pageNextMany' : 'notes.pageRef.lineNextMany', { n: numbers.from })
  return t(kind === 'page' ? 'notes.pageRef.page' : 'notes.pageRef.line', { n: numbers.from })
}

/** What a screen reader says for this reference: "page 120", "pages 120 to 125", "page 120, line 21". */
const label = computed(() => {
  const page = half('page', props.pageRef.page)
  const line = half('line', props.pageRef.line)
  return page && line ? t('notes.pageRef.pageAndLine', { page, line }) : (page ?? line ?? '')
})
</script>

<template>
  <!-- The words and the figures alternate, and the space the member typed between them stays inside its run: a flex item's own edges
       collapse it, so the join is the 2.6 px gap and not 3.16 px of space plus 2.6. -->
  <span
    class="page-ref"
    :class="confirmed && 'is-confirmed'"
    role="note"
    :aria-label="label"
  >
    <span
      v-for="(run, index) in runs"
      :key="index"
      :class="run.figures ? 'digits' : 'words'"
      aria-hidden="true"
    >{{ run.text }}</span>
  </span>
</template>

<style scoped>
/* The chip of direction A, as the prototype draws it: a 19 px box on the text's baseline whose negative block margin gives the body
   back the 3 px its padding takes, so the line stays 20 px and a note does not grow. Its lengths are measurements of that direction —
   the 2.6 px join, and 1.5/5 px as the ring's room — and no steps of the spacing scale, which has none of them. */
.page-ref {
  display: inline-flex;
  align-items: baseline;
  /* The chip's own join (direction A): never a space of any face. */
  gap: 2.6px;
  /* No wrap inside a chip, and the space between the marker and the number collapses instead of widening the join. */
  white-space: nowrap;
  margin-block: -1.5px;
  /* Nothing sideways while no ring is drawn: the prototype's 5 px is the room the ring needs, and this slice never draws one, so a chip
     that kept it left a hole between the figure and what follows it (`S. 120 : the sentence`). */
  padding: 1.5px 0;
  border-radius: var(--radius-sm);
  font-size: var(--text-caption);
  line-height: 1rem;
  /* The interface's own words are muted beside the body's: the chip is a mark, not a sentence. */
  color: var(--color-ink-muted);
}
.page-ref .words {
  font-family: var(--font-sans);
  font-weight: 500;
}
.page-ref .digits {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-weight: 500;
}
/* Confirmed: the ring, and the room it needs — direction A's 5 px, which is the only thing a confirmation changes. A later slice's one
   prop. */
.page-ref.is-confirmed {
  padding-inline: 5px;
  box-shadow: inset 0 0 0 var(--stroke-hairline) var(--color-hairline-strong);
}
</style>
