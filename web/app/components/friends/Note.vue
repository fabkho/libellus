<script setup lang="ts">
// The one quiet message of the social pages (social v1.1): centred title and/or line plus the one way
// on in the slot; used for empty lists, load errors, missing member/year and dead follow links. With
// `heading` its title (else line) is the page h1; otherwise a plain paragraph. Attributes land on root.
const props = defineProps<{ title?: string; text?: string; heading?: boolean }>()
const titleIsHeading = computed(() => props.heading && !!props.title)
</script>

<template>
  <div class="relative flex flex-col items-center gap-xs px-xl py-xl text-center">
    <component
      :is="titleIsHeading ? 'h1' : 'p'"
      v-if="title"
      class="book-title text-callout"
    >
      {{ title }}
    </component>
    <component
      :is="heading && !title ? 'h1' : 'p'"
      v-if="text"
      class="text-subhead font-normal text-ink-muted"
    >
      {{ text }}
    </component>
    <div
      v-if="$slots.default"
      class="mt-ms flex flex-col items-center empty:hidden"
    >
      <slot />
    </div>
  </div>
</template>
