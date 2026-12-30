<script setup lang="ts">
// Regal's row (the layer's RegalBooksRow, #23): the Stack turned on its side,
// one horizontal row of Spines for a card (the Profile's Your shelf, a year in
// review). Like `ShelfStage`, only ever loaded through `LazyShelfRow`, so it
// and Regal stay in the `regal` chunk (regal.config.ts) that only the shelf's
// screens fetch; it brings Regal's fonts with it. `library`: a member's own
// shelf, handed to Regal as a document (nothing fetched); none: the owner's
// published file.
//
// The row scrolls sideways under the finger and lets the page scroll up and
// down. A Book tapped on the two opted-in rows (Profile's own shelf and a friend's profile,
// `bookSheet` prop; data/memberShelf.ts) goes through R2's selection delegate to the
// owner-gated Book detail sheet, holding the mesh until it closes; other rows, non-owners and
// inaccessible items keep Regal's own breakout: it comes to the middle of the whole screen,
// its details in Regal's sheet (a phone) or card (wider), over the header and
// the tab bar (`--regal-row-z-index` below), and lands back in the row on
// BookSheet's Done, Escape, a tap beside it, a drag of the sheet's grabber or
// the system's Back, which Regal answers with a history entry of its own
// (useBackDismiss keeps the router out of it). Regal's round Back is off
// (`:back-button="false"`): Done is the one way the sheet shows. It fills the
// box it is put in (a positioned one). Without WebGL/with a renderer error the
// opted-in rows show a labelled 2D list of the same authorized Books instead.
//
// It wears the app's theme, light or dark, as the card it stands in does:
// `regal-themed` maps Regal's `--regal-*` tokens onto D's, and `theme="auto"`
// follows the nearest `data-theme` (the app's), also for the parts Regal moves
// to <body> when a Book breaks out. The details' meta line and actions are
// D's own (BookSheet, through Regal's `#detail` slot): a quieter cousin of the
// app's sheets, where the shelf page's Stack (ShelfStage) uses D's pills.
import '#build/nuxt-fonts-global.css'
import '~/assets/css/regal-themed.css'
import { Timer } from 'three'
import type { RegalLibraryFile } from '~/data/export/regalLibraryFile'
import type { MemberShelfBookSheet } from '~/data/memberShelf'
import { useBookDetail } from '~/composables/useBookDetail'
import { createShelfRowBridge, type ShelfRowBookHost } from '~/utils/shelfRowBridge'
import { guardTimerVisibility } from '~/utils/threeTimer'

// Three's `Timer`, which TresJS drives the canvas's loop with, leaks its `visibilitychange` listener and then throws
// from inside it (utils/threeTimer.ts: the whole defect). Guarded before Regal's component renders below, so every
// canvas the app builds is covered. Delete with the util once TresJS balances its own connect/disconnect.
guardTimerVisibility(Timer)

const props = defineProps<{
  /** Only the Books finished in this year, starting at January; null for the newest of all. */
  year?: number | null
  /** Only the newest this many Books; null for all of them. */
  limit?: number | null
  /** What the row is, for assistive technology. */
  label?: string
  /** A member's own shelf, built on the device (stores/shelf.ts `document`); null: the published file. */
  library?: RegalLibraryFile | null
  /**
   * Explicit opt-in to the owner-gated Book detail sheet from this row (`data/memberShelf.ts`:
   * the Profile's own shelf or a friend's profile only). Absent keeps Regal's old breakout.
   */
  bookSheet?: MemberShelfBookSheet | null
}>()

// A row mounted again after a failed read (the Profile's Try again) reads the file afresh: Regal
// never keeps a failed load (fabkho/regal#78), so nothing to reset here.
const { error } = useLibrary()
// Regal could not show the Library (its own read of the file): worth a report, unless offline.
// The Stack and the row share one Library, so they say it in the same words, counted as one.
watch(error, (problem) => {
  if (problem && isOnline()) reportError('shelf', `Regal: ${problem.message}${problem.details[0] ? ` ${problem.details[0]}` : ''}`)
})

// The R2 bridge: Regal's selection delegate opens the owner-gated Book sheet before its old
// breakout/history and holds the selected mesh until the sheet closes (or an invalidation releases it).
const controller = useBookDetail()
const host: ShelfRowBookHost | null = controller
  ? {
      canOpen: (to) => controller.canOpen(to),
      openBook: (to, context) => controller.openBook(to, context),
    }
  : null
const bridge = createShelfRowBridge({
  sheet: () => props.bookSheet ?? null,
  controller: () => host,
})
const selection = bridge.selection
// The flight releases the open hold at its handoff and reacquires one for the reverse;
// the bridge's own idempotent release waits until the sheet has fully left (phase idle),
// so it never drops the reverse hold while the return animation is still running.
if (controller) watch(
  [() => controller.open.value, () => controller.phase.value],
  ([open, phase]) => {
    if (!open && phase === 'idle') bridge.release()
  },
)
onBeforeUnmount(() => bridge.release())

/** The 2D fallback uses the same authorized target map; an inaccessible Book stays plain text. */
function fallbackHref(id: string): string | null {
  return props.bookSheet?.targets[id] ?? null
}
function fallbackAuthors(book: { author: string | null; additionalAuthors?: readonly string[] }): string {
  return [book.author, ...(book.additionalAuthors ?? [])].filter((name): name is string => Boolean(name)).join(', ')
}
</script>

<template>
  <RegalBooksRow
    class="shelf-row regal-themed"
    theme="auto"
    inspect="viewport"
    :year="props.year ?? null"
    :limit="props.limit ?? null"
    :label="props.label ?? ''"
    :library="props.library ?? null"
    :back-button="false"
    rotate="turntable"
    :selection="selection"
  >
    <!-- The whole details, BetterReads' own (BookSheet): Regal keeps the container, its fade and the Book's gestures. -->
    <template #detail="{ book, close, flip, face, sheet }">
      <ShelfBookSheet
        :book="book"
        :face="face"
        :sheet="sheet"
        @close="close"
        @flip="flip"
      />
    </template>
    <!-- R2's labelled 2D fallback, only for the rows that opted into the owner-gated Book sheet; other rows keep Regal's default status. -->
    <template
      v-if="props.bookSheet"
      #fallback="{ books, reason }"
    >
      <div
        class="flex h-full min-h-0 items-stretch gap-sm overflow-x-auto px-md py-md"
        role="list"
        :aria-label="props.label || undefined"
        :data-reason="reason"
        data-testid="shelfRow.fallback"
      >
        <div
          v-for="fallbackBook in books"
          :key="fallbackBook.id"
          role="listitem"
          class="shrink-0"
        >
          <BookLink
            v-if="fallbackHref(fallbackBook.id)"
            :to="fallbackHref(fallbackBook.id)!"
            :origin="props.bookSheet.origin"
            :flight="false"
            class="block rounded-md bg-surface px-md py-sm text-ink"
            data-testid="shelfRow.fallbackBook"
          >
            <span class="book-title block">{{ fallbackBook.title }}</span>
            <span
              v-if="fallbackAuthors(fallbackBook)"
              class="block text-footnote text-ink-muted"
            >{{ fallbackAuthors(fallbackBook) }}</span>
          </BookLink>
          <span
            v-else
            class="block rounded-md px-md py-sm"
            data-testid="shelfRow.fallbackInaccessible"
          >
            <span class="book-title block">{{ fallbackBook.title }}</span>
            <span
              v-if="fallbackAuthors(fallbackBook)"
              class="block text-footnote text-ink-muted"
            >{{ fallbackAuthors(fallbackBook) }}</span>
          </span>
        </div>
      </div>
    </template>
  </RegalBooksRow>
</template>

<style scoped>
/* It fills the box its card gives it. Doubled class: Regal's own rule for its
   root (a minimum height) is as specific and may load later. */
.shelf-row.shelf-row {
  position: absolute;
  inset: 0;
  min-height: 0;
}

/* A Book broken out of the row is drawn in a box Regal moves to <body>, over
   the whole screen: above the header and the tab bar (z 20), the search (30,
   40) and a cover's flight (45), under the barcode scanner (80), which never
   opens over the Profile. Regal carries the token to <body> with the box.
   A row inside a sheet (z 50; Home's "Read in 2026") has to break out above
   it: the sheet sets `--shelf-row-z` (55, under a dialog's 60) and the row
   takes it, as the sheet's content inherits it. */
.shelf-row {
  --regal-row-z-index: var(--shelf-row-z, 50);
}
</style>
