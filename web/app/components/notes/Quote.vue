<script setup lang="ts">
// Quote over a note in one place (PageRef.vue is the chip beside it): base `UiQuote` for a message that exists (name, first words, tap jumps), quiet block saying "A note you can't see" or "Note removed" when not.
// Same `#quote` slot and `UiBubble` body slot host both branches. Gone quote has no tap/button, just stripe/text; `mine` uses on-ink type; `testid` names screen (`notesThread` → `notesThread.quote`, `.quotePreview`; UiQuote's `quote`/`quoteName` share name).
import type { BubbleQuote } from '#layers/ui/app/utils/chat/message'

withDefaults(
  defineProps<{
    /** What the note answers: its id and first words as the server gave them; the words are what the app says for a quote it may not read. */
    quote: BubbleQuote
    /** The bubble it sits on is ink (her own), so the type is on-ink. */
    mine?: boolean
    /** The test ids' start: `notesThread` → `notesThread.quote`. */
    testid?: string
  }>(),
  { mine: false, testid: 'notesThread' },
)

const emit = defineEmits<{
  /** A tap on a quote that still has a message, with its id and the event (the thread jumps to it and lights it up). */
  tap: [id: string, event: Event]
}>()

/** A tap on the base's quote, handed on: the thread's jump needs the id, and the event says whether a gesture ended in it. */
const tapped = (id: string, event: Event) => emit('tap', id, event)
</script>

<template>
  <UiQuote
    v-if="quote.id"
    class="mb-xs not-italic"
    :quote="quote"
    :mine="mine"
    :testid="testid"
    @tap="tapped"
  />
  <span
    v-else
    class="quote mb-xs flex w-full min-w-0 items-center gap-sm rounded-sm px-sm py-xs"
    :class="mine ? 'bg-on-ink/10' : 'bg-fill'"
    data-deleted="true"
    :data-testid="`${testid}.quote`"
  >
    <span
      class="w-(--stroke-focus) shrink-0 self-stretch rounded-pill bg-accent"
      aria-hidden="true"
    />
    <span
      class="text-caption italic"
      :class="mine ? 'text-on-ink opacity-70' : 'text-ink-muted'"
      :data-testid="`${testid}.quotePreview`"
    >{{ quote.preview }}</span>
  </span>
</template>

<style scoped>
/* The block keeps its two lines' height whatever the words are, so a thread does not move when a quote arrives or is removed. */
.quote {
  min-height: calc(var(--text-caption--line-height) * 2);
}
</style>
