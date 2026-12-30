<script setup lang="ts">
// A page/line reference in a note as a chip (utils/pageRefs.ts; docs/plans/page-refs.md slice 1, direction A):
// it draws the member's own `raw` words/figures unchanged (i18n only the accessible name, role=note, runs
// aria-hidden), joined by an inline-flex gap. A label only in this slice (no ring, no link, no confirmed prop).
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
