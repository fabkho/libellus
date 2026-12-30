<script setup lang="ts">
// Author portrait (#167): initials underneath (never empty while photo decodes), photo fading in once decoded.
// Shared by the author page hero and Book page's "More from the author", same ring size; decorative (name always beside it).
// `testid` prefixes ids: `<testid>.initials`, `<testid>.photo`.
import type { AuthorHero } from '~/data/enrich'

const props = withDefaults(defineProps<{ author: Pick<AuthorHero, 'name' | 'photo'>; testid?: string }>(), { testid: 'author' })

const initials = computed(() => authorInitials(props.author.name))
const photoShown = ref(false)
watch(
  () => props.author.photo?.url,
  () => (photoShown.value = false),
)
</script>

<template>
  <span
    class="ring figures relative flex shrink-0 items-center justify-center overflow-hidden rounded-pill bg-surface-raised text-title text-ink-muted shadow-cover"
    aria-hidden="true"
  >
    <span :data-testid="`${testid}.initials`">{{ initials }}</span>
    <img
      v-if="author.photo?.url"
      :src="author.photo.url"
      alt=""
      draggable="false"
      decoding="async"
      class="photo absolute inset-0 size-full object-cover"
      :class="photoShown && 'shown'"
      :data-testid="`${testid}.photo`"
      @load="photoShown = true"
    >
    <span class="pointer-events-none absolute inset-0 rounded-pill edge" />
  </span>
</template>

<style scoped>
.ring {
  width: var(--size-cover-md);
  height: var(--size-cover-md);
}

/* The portrait fades in over the initials once decoded. */
.photo {
  opacity: 0;
  transition: opacity var(--duration-standard) var(--ease-standard);
}
.photo.shown {
  opacity: 1;
}
</style>
