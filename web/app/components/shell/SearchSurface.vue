<script setup lang="ts">
// Keep the palette and its results in one lazy chunk, for the same first frame of the Search morph.
import SearchOverlay from './SearchOverlay.vue'
import SearchResults from '~/components/search/Results.vue'

const props = defineProps<{ readyForBook?: boolean; deferBack?: boolean }>()
const overlay = useTemplateRef<InstanceType<typeof SearchOverlay>>('overlay')

function focusFromBook() {
  overlay.value?.focusFromBook()
}

defineExpose({ focusFromBook })
</script>

<template>
  <SearchOverlay
    ref="overlay"
    v-bind="props"
  >
    <SearchResults />
  </SearchOverlay>
</template>
