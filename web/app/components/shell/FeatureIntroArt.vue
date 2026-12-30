<script setup lang="ts">
import { computed } from 'vue'
import { featureIntroDrawing } from './featureIntroDrawings'

const props = defineProps<{ art: string }>()

const drawing = computed(() => featureIntroDrawing(props.art))
</script>

<template>
  <component
    :is="drawing"
    v-if="drawing"
    :data-art="art"
    data-testid="featureIntro.artDrawing"
  />
  <UiIcon
    v-else
    name="book"
    :size="24"
    aria-hidden="true"
    :data-art="art"
    data-testid="featureIntro.artFallback"
  />
</template>
