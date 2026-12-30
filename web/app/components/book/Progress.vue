<script setup lang="ts">
// The Book's reading progress on its detail body (issues #39, #68; design round #65, direction D): one wrapper in today's surface order around its summary (ProgressSummary.vue: meter, words and figures) and detail (ProgressDetail.vue: 21-day chart and last time).
// The one useReadingDays view of the active read is made once by the body and passed down; the reading log (ProgressLog.vue) reads the same view, so summary, chart and log never ask a second source or compute a second copy. Update progress, opening the sheet, is the body's own action (DetailActions.vue).
import type { LibraryEntry } from '~/data/library'
import type { ReadingDays } from '~/composables/useReadingDays'

defineProps<{
  /** Her Library entry being read. */
  entry: LibraryEntry
  /** The body's one reading-days view of this active read. */
  view: ReadingDays
}>()
</script>

<template>
  <div
    class="mb-ml"
    data-testid="book.progress"
  >
    <BookProgressSummary
      :entry="entry"
      :view="view"
    />
    <BookProgressDetail
      :entry="entry"
      :view="view"
    />
  </div>
</template>
