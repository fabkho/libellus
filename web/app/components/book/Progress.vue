<script setup lang="ts">
// The Book's reading progress in the reading card: one wrapper around the compact meter (components/book/ProgressSummary.vue) off the body's one useReadingDays view; the figures, chart and log live in the lower reading log (ProgressLog.vue).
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
    class="sheet-progress"
    data-testid="book.progress"
  >
    <BookProgressSummary
      :entry="entry"
      :view="view"
      :show-figures="false"
    />
  </div>
</template>

<style scoped>
.sheet-progress {
  margin-bottom: var(--spacing-inset);
}
</style>
