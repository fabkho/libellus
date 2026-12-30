<script setup lang="ts">
// Keep the focus and reading order the same as the visual order. Until the
// page adopts the sheet design, only the sheet groups activity below Collections.
defineProps<{ frame: 'page' | 'sheet' }>()
defineSlots<{
  log(): unknown
  collections(): unknown
}>()
</script>

<template>
  <slot
    v-if="frame === 'page'"
    name="log"
  />
  <slot name="collections" />
  <slot
    v-if="frame === 'sheet'"
    name="log"
  />
</template>
