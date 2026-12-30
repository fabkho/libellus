<script setup lang="ts">
// A raised, rounded panel lit by a Book's cover (Home's Your circle, Profile's year cards and Your reviews):
// `UiAmbient` in the cover's colours, or the Placeholder's cloth. It is the panel only; layout is the slot's.
// Props colors (cover's), title (Book's: picks the cloth); `onFallback` tells a Placeholder.
import type { CoverColors } from '~/utils/cover'

const props = defineProps<{ colors: CoverColors | null; title: string }>()

const placeholder = ref(false)
const cloth = computed(() => (placeholder.value ? `var(--color-cloth${clothOf(props.title)})` : null))
</script>

<template>
  <div class="relative overflow-hidden rounded-lg bg-surface-raised shadow-raised edge-faint">
    <UiAmbient
      :colors="colors"
      :cloth="cloth"
      shape="card"
    />
    <slot :on-fallback="(now: boolean) => (placeholder = now)" />
  </div>
</template>
