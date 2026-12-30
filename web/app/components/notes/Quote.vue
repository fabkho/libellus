<script setup lang="ts">
// The quote over a note, in one place (a note answers another; components/notes/PageRef.vue is the chip beside it): the base's `UiQuote`
// for a message that is still there — a name, its first words and a tap that jumps to it — and the app's own quiet block for one that
// says what it is because the message is not: "A note you can't see" (`notes.thread.hiddenQuote`) or "Note removed". This is the one
// home of both branches: the thread's `#quote` slot draws it, and so does the body slot it hands to `UiBubble` for a note with a
// reference (that slot is the base's whole card, so the quote above the words is the app's to draw there).
//
// A quote whose message is gone has nowhere to go: no tap, no button, a stripe and the words. `mine`: the bubble it sits on is her own
// ink, so the type is on-ink. `testid` names the screen (`notesThread` → `notesThread.quote`, `notesThread.quotePreview`; `UiQuote`'s
// own `notesThread.quote` and `notesThread.quoteName` come from the same name).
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
