<script setup lang="ts">
import type { NotesGifFeed } from '~/composables/useNotesGifSearch'

// One tab stop, native arrow keys. Neither topic is selected while the search has words.
defineProps<{ labels: Record<NotesGifFeed, string>; chosen: NotesGifFeed | null }>()
const emit = defineEmits<{ choose: [feed: NotesGifFeed] }>()
const topics = ['trending', 'booktok'] as const
const group = useId()
const uiText = useUiText()
</script>

<template>
  <div
    class="topics relative isolate flex rounded-pill"
    role="radiogroup"
    :aria-label="uiText.chat.gifPicker.feedsLabel"
    data-testid="notesThread.gif.gifFeeds"
  >
    <label
      v-for="topic in topics"
      :key="topic"
      class="topic relative flex items-center justify-center rounded-pill text-caption font-medium text-ink-muted"
    >
      <input
        type="radio"
        class="absolute inset-0 size-full cursor-pointer opacity-0"
        :name="group"
        :value="topic"
        :checked="chosen === topic"
        :aria-checked="chosen === topic"
        :data-testid="topic === 'trending' ? 'notesThread.gif.gifFeed' : 'notesThread.gif.gifFeed.booktok'"
        :data-feed="topic"
        @change="emit('choose', topic)"
      >
      <svg
        v-if="topic === 'trending'"
        class="glyph"
        width="14"
        height="14"
        viewBox="0 0 24 24"
        stroke="currentColor"
        stroke-width="1.9"
        fill="none"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="m2 17 7-7 4 4 9-9m-7 0h7v7" />
      </svg>
      <UiIcon
        v-else
        class="glyph"
        name="book"
        :size="14"
        bold
      />
      {{ labels[topic] }}
    </label>
  </div>
</template>

<style scoped>
/* The 34px track and 28px pill sit inside the radio's full touch target. */
.topics {
  padding-inline: calc((var(--spacing-xs) + var(--spacing-xxs)) / 2);
}
.topics::before,
.topic::before {
  content: '';
  position: absolute;
  inset: calc(var(--spacing-bar) / 2) 0;
  z-index: -1;
  border-radius: inherit;
}
.topics::before {
  background: var(--color-fill);
  box-shadow: inset 0 0 0 var(--stroke-hairline) var(--color-hairline);
}
.topic {
  width: max(5.875rem, var(--size-touch));
  min-width: max-content;
  min-height: var(--size-touch);
  padding-inline: var(--spacing-sm);
  gap: calc(var(--spacing-bar) / 2);
  white-space: nowrap;
}
.topic::before {
  inset-block: var(--spacing-sm);
  transition: background-color var(--duration-quick) var(--ease-standard);
}
.topic:has(:checked) {
  color: var(--color-accent-ink);
}
.topic:has(:checked)::before {
  background-color: var(--color-accent-soft);
  box-shadow: inset 0 0 0 var(--stroke-hairline) color-mix(in srgb, var(--color-accent) 28%, transparent);
}
.topic:has(:focus-visible)::before {
  outline: var(--stroke-focus) solid var(--color-accent);
}
@container (width < 22rem) {
  .topic { width: 5.5rem; }
}
@container (width < 21rem) {
  .topic { width: 4.75rem; }
  .glyph { display: none; }
}
@container (width < 19rem) {
  .topic {
    width: max(var(--size-touch), calc(50cqw - 4.625rem));
    font-size: var(--text-meta);
  }
}
</style>
