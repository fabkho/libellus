<script setup lang="ts">
// The pair of section rows under a Book's About text (V4, docs/plans/book-actions.md; docs/parity.md): Notes (components/notes/BookSection.vue or BookButton.vue) and Read together (components/together/BookRow.vue) in one container. The group owns the box (spacing, fill, radius, hairlines); rows draw none, and a silent part draws nothing, never an empty row.
</script>

<template>
  <div
    class="relative px-ml pt-xl"
    data-testid="book.actionPair"
  >
    <div class="divide-y divide-hairline overflow-hidden rounded-md bg-fill edge-faint">
      <slot />
    </div>
  </div>
</template>
