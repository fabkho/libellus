<script setup lang="ts">
// Keep the focus and reading order the same as the visual order: activity below Collections.
defineSlots<{
  log(): unknown
  collections(): unknown
}>()
</script>

<template>
  <slot name="collections" />
  <slot name="log" />
</template>
