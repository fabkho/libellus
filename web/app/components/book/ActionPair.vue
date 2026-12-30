<script setup lang="ts">
// The pair of section rows under a Book's About text (V4, docs/plans/book-actions.md; docs/parity.md): Notes (components/notes/BookSection.vue or BookButton.vue) and Read together (components/together/BookRow.vue) in one container. The group owns the box (spacing, fill, radius, hairlines); rows draw none, and a silent part draws nothing, never an empty row.
</script>

<template>
  <div
    class="action-pair relative px-ml pt-xl"
    data-testid="book.actionPair"
  >
    <div class="divide-y divide-hairline overflow-hidden rounded-md bg-fill edge-faint">
      <slot />
    </div>
  </div>
</template>

<style>
/* Book detail sheet (Cover light): the Notes and Read together rows in the pair take
   the mock's action-row rhythm. Scoped by the sheet surface's pair ancestor, so the
   standalone page keeps its compact rows and outer spacing. */
.book-sheet-surface .action-pair .sheet-row {
  min-height: calc(var(--size-row) + var(--spacing-lg));
  gap: var(--spacing-ms);
  padding: var(--spacing-inset) var(--spacing-sheet-card);
}
.book-sheet-surface .action-pair .sheet-row .row-icon {
  width: auto;
  color: var(--color-accent);
}
.book-sheet-surface .action-pair .sheet-row:disabled .row-icon {
  color: var(--color-ink-faint);
}
.book-sheet-surface .action-pair .sheet-row .row-detail {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  margin-top: var(--spacing-xs);
  font-size: var(--text-caption);
  line-height: var(--text-caption--line-height);
}
.book-sheet-surface .action-pair .sheet-row .row-chevron {
  color: var(--color-ink-faint);
}
.book-sheet-surface .action-pair .sheet-only-detail {
  display: block;
}
.book-sheet-surface .action-pair .row-why {
  margin-top: calc(var(--spacing-xs) - var(--spacing-inset));
  padding: 0 var(--spacing-sheet-card) var(--spacing-inset);
}
</style>
