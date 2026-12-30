<script setup lang="ts">
// The plain *Notes* row of a Book's page (docs/parity.md; V4, docs/plans/book-actions.md): the way into Notes, placed by components/notes/BookSection.vue when `notes_summary(book)` is empty. A Manual book (her own record, nobody else can open it) has the row off with one line under it saying why; an uncatalogued search result has no row at all. Not half-width beside *Read together*: the action area holds reading actions only. Test ids: `book.notes`, `book.notes.unavailable`.
import type { Book, BookSnapshot } from '~/data/books'
import { notesPath } from '~/utils/notesRoute'

const props = defineProps<{ book: Book | BookSnapshot }>()
const { t } = useI18n()

const manual = computed(() => props.book.source === 'manual')
const id = computed(() => ('id' in props.book ? props.book.id : null))
</script>

<template>
  <!-- One row of the pair's box (components/book/ActionPair.vue), which owns the fill, the radius and the hairline edge; the why line sits
       under the row, inside that box, in the row's own inset so it reads as the row's second line rather than as a new one. -->
  <section v-if="manual || id">
    <button
      v-if="manual"
      type="button"
      class="sheet-row flex min-h-(--size-row) w-full items-center gap-ms px-inset py-xs text-left"
      disabled
      aria-describedby="book-notes-why"
      data-testid="book.notes"
    >
      <span
        class="row-icon flex w-(--size-avatar) shrink-0 justify-center text-ink-faint"
        aria-hidden="true"
      ><UiIcon
        name="pencil"
        :size="22"
      /></span>
      <span class="min-w-0 flex-1 text-body text-ink-faint">{{ t('notes.title') }}</span>
    </button>
    <NuxtLink
      v-else-if="id"
      :to="notesPath(id)"
      class="sheet-row flex min-h-(--size-row) w-full items-center gap-ms px-inset py-xs text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent active:bg-fill-strong"
      data-testid="book.notes"
    >
      <span
        class="row-icon flex w-(--size-avatar) shrink-0 justify-center text-ink-faint"
        aria-hidden="true"
      ><UiIcon
        name="pencil"
        :size="22"
      /></span>
      <span class="min-w-0 flex-1">
        <span class="block text-body">{{ t('notes.title') }}</span>
        <span class="sheet-only-detail row-detail hidden text-ink-muted">{{ t('notes.write') }}</span>
      </span>
      <UiIcon
        name="chevron"
        :size="15"
        bold
        class="row-chevron text-ink-ghost"
      />
    </NuxtLink>
    <p
      v-if="manual"
      id="book-notes-why"
      class="row-why px-inset pb-sm text-caption text-ink-muted"
      data-testid="book.notes.unavailable"
    >
      {{ t('notes.unavailable') }}
    </p>
  </section>
</template>
