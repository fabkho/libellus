<script setup lang="ts">
// The search palette and its results, one lazily loaded component
// (layouts/tabs.vue mounts it on the first open): loading both together keeps
// the results in the same frame as the palette's morph instead of arriving after
// it. Search works closed without either chunk.
import SearchOverlay from './SearchOverlay.vue'
import SearchResults from '~/components/search/Results.vue'
</script>

<template>
  <SearchOverlay>
    <SearchResults />
  </SearchOverlay>
</template>
