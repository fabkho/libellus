<script setup lang="ts">
// The Book's reading progress, on its detail body (issues #39, #68; design round
// #65, direction D): one wrapper in the surface order it has today, around its
// summary (components/book/ProgressSummary.vue: meter, words and figures) and
// its detail (components/book/ProgressDetail.vue: the 21-day chart and last
// time). The one useReadingDays view of the active read is made once by the body
// and passed down; the reading log (ProgressLog.vue) reads the same view, so the
// summary, chart and log never ask a second source or compute a second copy.
// Update progress, which opens the sheet, is the body's own action (DetailActions.vue).
// Cover light (sheet frame): the reading card carries only the compact meter; the
// figures, chart and last time live in the lower reading log, still off that one view.
import type { LibraryEntry } from '~/data/library'
import type { ReadingDays } from '~/composables/useReadingDays'

withDefaults(
  defineProps<{
    /** Her Library entry being read. */
    entry: LibraryEntry
    /** The body's one reading-days view of this active read. */
    view: ReadingDays
    /** Page draws the whole progress block here; sheet keeps only its compact meter in the card. */
    frame?: 'sheet' | 'page'
  }>(),
  { frame: 'page' },
)
</script>

<template>
  <div
    :class="frame === 'sheet' ? 'sheet-progress' : 'mb-ml'"
    data-testid="book.progress"
  >
    <BookProgressSummary
      :entry="entry"
      :view="view"
      :frame="frame"
      :show-figures="frame !== 'sheet'"
    />
    <BookProgressDetail
      v-if="frame !== 'sheet'"
      :entry="entry"
      :view="view"
    />
  </div>
</template>

<style scoped>
.sheet-progress {
  margin-bottom: var(--spacing-inset);
}
</style>
