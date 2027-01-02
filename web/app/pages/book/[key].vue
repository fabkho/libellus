<script setup lang="ts">
// Minimal `/book/<key>` route host: middleware/book-route.global.ts replaces this
// address with Home (or the safe origin underneath) and queues the Book sheet,
// keeping `/book/<key>[?with=]` as the sheet's layer address. No standalone page.
definePageMeta({ layout: false, screen: 'book' })
</script>

<template>
  <div
    class="sr-only"
    aria-hidden="true"
    data-testid="book.routeHost"
  />
</template>
