<script setup lang="ts">
// The list context a Home Currently reading row hands to its Book links (composables/useBookPagerSource), so the
// Book sheet opened from it pages through the Books being read in the same order.
import { provideBookPagerSource } from '~/composables/useBookPagerSource'

const props = defineProps<{ keys: readonly string[] }>()
provideBookPagerSource(() => props.keys)
</script>

<template>
  <slot />
</template>
