<script setup lang="ts">
// Layout of a public reading page and its Book cards (#171): no tab bar/sheets/chrome, only the layers a cover flies in (components/shell/BookFlight.vue).
// A tapped cover flies into its card's hero and back on Back like a book's cover in the app (composables/useBookFlight.ts, docs/MOTION.md "Push to a book"); layers live here so they stay installed across page swaps.
</script>

<template>
  <div>
    <slot />
    <ShellBookFlight />
  </div>
</template>
