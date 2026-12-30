<script setup lang="ts">
// The Book page's metadata block, under About (docs/plans/book-hero-metadata.md; the settled mock
// docs/prototypes/book-detail/m5.html, panels A/B/F/C): when the work was first published, which edition this
// is, its format and its page count, in a two-column grid of name over value — no box, no fill, no hairline,
// the grouping done by the grid alone — and the Book's links on a full-width row last, without a label and
// with dots between that wrap.
//
// It took the hero's facts row and the quiet "This edition:" line that used to stand outside About, and it
// shows when it has anything to say: a Book still without a description has an edition to name, and that is
// where the block stands alone (the mock's panel C). Nothing in it repeats the hero: the year here is the
// work's first publication, which the hero no longer says at all.
//
// Cell 2 is `editionLine`'s parts and nothing more — the label above already says "This edition", so the
// sentence's prefix is not said twice — and the parts are joined the way that sentence joined them. Where
// `editionLine` answers nothing (this copy's year is the one cell 1 gives: utils/publishedYear.ts, unchanged)
// the cell falls back to the publisher alone.
import { formatOf, type Book, type BookSnapshot } from '~/data/books'
import type { LibraryEntry } from '~/data/library'
import { useLinkTemplatesStore } from '~/stores/linkTemplates'
import { editionLine, firstPublishedYear } from '~/utils/publishedYear'

const props = withDefaults(
  defineProps<{
    book: Book | BookSnapshot
    entry?: LibraryEntry | null
    /** Page keeps the quiet two-column grid; sheet draws the Cover light facts and external links. */
    frame?: 'sheet' | 'page'
  }>(),
  { frame: 'page' },
)

const { t } = useI18n()
const templates = useLinkTemplatesStore()
// After the page has rendered, so the block never holds the page up; the device's copy shows at once.
onMounted(() => void templates.load())

/** The work's first publication, not this copy's printing: the year the hero used to carry (utils/publishedYear.ts). */
const firstPublished = computed(() => firstPublishedYear(props.book))

/** This edition's publisher and/or year, in the parts `editionLine` keeps apart; the label is the cell's. */
const editionValue = computed(() => {
  const publisher = props.book.publisher?.trim() || null
  const parts = editionLine(props.book)
  // Its year is the one cell 1 gives, or it has none: the publisher alone is what this copy can still say.
  if (!parts) return publisher ?? ''
  return [parts.publisher, String(parts.year ?? '')].filter(Boolean).join(t('common.listSeparator'))
})

/** Her own word on her copy, else what its source said (data/books.ts, `formatOf`). */
const format = computed(() => formatOf(props.book, props.entry?.formatOverride))

type Cell = { testid: string; label: string; value: string; figures?: boolean }

const cells = computed<Cell[]>(() => {
  const year = firstPublished.value
  const pages = props.book.pageCount
  return [
    year ? { testid: 'book.firstPublished', label: t('book.firstPublished'), value: String(year), figures: true } : null,
    editionValue.value ? { testid: 'book.thisEditionCell', label: t('book.thisEditionLabel'), value: editionValue.value } : null,
    format.value ? { testid: 'book.format', label: t('book.formatLabel'), value: t(`book.formatFact.${format.value}`) } : null,
    pages ? { testid: 'book.pages', label: t('book.pagesLabel'), value: String(pages), figures: true } : null,
  ].filter((cell): cell is Cell => cell !== null)
})

/** The store's links for this Book, filled; the page's last row exists when it has one. */
const links = computed(() => templates.linksFor(props.book))
/** The sheet always shows its two external leads (Links.vue draws Goodreads and Open Library even with no templates). */
const hasLinks = computed(() => props.frame === 'sheet' || links.value.length > 0)
</script>

<template>
  <div
    v-if="cells.length || hasLinks"
    class="grid grid-cols-2 gap-x-md gap-y-ms"
    :class="frame === 'sheet' && 'sheet-meta'"
    data-testid="book.thisEdition"
  >
    <div
      v-for="cell in cells"
      :key="cell.testid"
      class="meta-cell flex min-w-0 flex-col gap-px"
    >
      <span class="eyebrow">{{ cell.label }}</span>
      <span
        class="meta-value text-caption text-ink-muted"
        :class="cell.figures && 'figures'"
        :data-testid="cell.testid"
      >{{ cell.value }}</span>
    </div>
    <!-- The links hold both columns: Goodreads and Open Library lead in the sheet, with her and the instance's
         other links below them; the page keeps its quiet dotted row of the store's links alone. -->
    <div
      v-if="hasLinks"
      class="col-span-2 min-w-0"
    >
      <BookLinks
        :book="book"
        :frame="frame"
      />
    </div>
  </div>
</template>

<style scoped>
/* Cover light (sheet frame only): the facts grid is the About card's lower half — the
   mock's wider value column, roomier rows and quieter labels over ink values. */
.sheet-meta {
  grid-template-columns: 1fr 1.18fr;
  gap: var(--spacing-sheet-card) var(--spacing-sm);
}
.sheet-meta .meta-cell {
  gap: var(--spacing-xs);
}
.sheet-meta .eyebrow {
  color: var(--color-ink-muted);
}
.sheet-meta .meta-value {
  color: var(--color-ink);
}
</style>
