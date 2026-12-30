<script setup lang="ts">
// A Book's genres (issue #168), the chips in the Book page's hero, under the series line: up to three,
// hers where she chose them, else the computed ones (stores/genres.ts). Plain chips, not links;
// beside them one quiet word opens the sheet where she sets or corrects them (Add genres, or
// Edit). A Book of her Library always has the row, at the height of a chip, so the chips arriving
// (they are on the device already, usually) move nothing; a Book outside her Library shows
// the row only when it has genres. The page holds its place. Nothing is said
// of where the genres came from.
import type { Book, BookSnapshot } from '~/data/books'
import type { LibraryEntry } from '~/data/library'
import { useGenresStore } from '~/stores/genres'

const props = defineProps<{
  book: Book | BookSnapshot
  entry: LibraryEntry | null
  /** Page keeps the plain genre row; sheet draws the mock's pill chips and Edit pill. */
  frame?: 'sheet' | 'page'
}>()

const { t } = useI18n()
const genres = useGenresStore()
const online = useOnline()

const bookId = computed(() => ('id' in props.book ? props.book.id : null))
watch(bookId, (id) => id && void genres.loadBook(id), { immediate: true })

const list = computed(() => (bookId.value ? genres.lookup(bookId.value) : undefined))
const shown = computed(() => Boolean(props.entry) || Boolean(list.value?.length))
// The Library's row is already mounted with a placeholder, so the row's enter transition won't run.
const arriving = useArrival(() => !!props.entry && list.value === undefined && online.value)
const sheetOpen = ref(false)
// Another Book (a Change edition, the same page): the sheet is closed.
watch(bookId, () => (sheetOpen.value = false))
</script>

<template>
  <Transition name="book-detail">
    <div
      v-if="shown"
      class="flex min-h-(--size-button-sm) items-center justify-center"
      :class="frame === 'sheet' ? 'sheet-genres' : 'pt-ms box-content'"
      data-testid="book.genres"
    >
      <ul
        :class="[frame === 'sheet' && 'sheet-genres-list', { 'chips-arriving': arriving }]"
        class="flex flex-wrap items-center justify-center gap-xs"
        :aria-label="t('genre.book.label')"
      >
        <li
          v-for="id in list ?? []"
          :key="id"
          class="chip edge rounded-pill max-w-full px-md text-caption wrap-anywhere text-ink-muted"
          :class="frame === 'sheet' && 'sheet-chip'"
          :data-genre="id"
          data-testid="book.genre"
        >
          {{ t(`genre.${id}`) }}
        </li>
        <!-- Not yet known (and the device is online): a chip's room, so the row does not grow when they come. -->
        <li
          v-if="entry && list === undefined && online"
          class="chip skeleton wave w-(--size-cover-xl) rounded-pill"
          aria-hidden="true"
        />
        <li v-if="entry && list !== undefined">
          <button
            type="button"
            :class="frame === 'sheet' ? 'sheet-genres-edit' : 'link text-meta text-ink-faint'"
            :aria-label="list.length ? t('genre.book.editLabel') : undefined"
            data-testid="book.genresEdit"
            @click="sheetOpen = true"
          >
            {{ list.length ? t('genre.book.edit') : t('genre.book.add') }}
          </button>
        </li>
      </ul>
    </div>
  </Transition>
  <BookGenreSheet
    v-if="entry"
    v-model:open="sheetOpen"
    :entry="entry"
  />
</template>

<style scoped>
.chips-arriving {
  animation: page-fade-in var(--duration-standard) var(--ease-standard) both;
}
/* A chip is as high as the quiet pills (D's 32 px), the room the row keeps. */
.chip {
  display: inline-flex;
  align-items: center;
  min-height: var(--size-button-sm);
}

.link {
  position: relative;
  padding-inline: var(--spacing-sm);
  text-decoration: underline;
  text-decoration-color: var(--color-hairline-strong);
  text-underline-offset: var(--spacing-xxs);
}

/* The touch target is the size of a fingertip, not of the 11px word. */
.link::after {
  content: '';
  position: absolute;
  inset: 50% 0 auto;
  height: var(--size-touch);
  transform: translateY(-50%);
}

/* Sheet frame (Cover light): the hero's genre pills sit beside the rating chip, with Edit
   as one more pill so the row reads as the mock's single line of chips. */
.sheet-genres {
  padding-top: 0;
}
.sheet-genres-list {
  gap: calc(var(--spacing-xs) + var(--spacing-xxs));
}
.sheet-genres .sheet-chip {
  height: var(--size-button-sm);
  padding-inline: var(--spacing-ms);
  color: var(--color-ink-muted);
  font-size: var(--text-caption);
  background: color-mix(in srgb, var(--color-accent) 8%, transparent);
  box-shadow: inset 0 0 0 var(--stroke-hairline) color-mix(in srgb, var(--color-accent-ink) 28%, var(--color-hairline-strong));
}
.sheet-genres-edit {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: var(--size-button-sm);
  padding-inline: var(--spacing-ms);
  border-radius: var(--radius-pill);
  color: var(--color-ink-muted);
  font-size: var(--text-caption);
  background: color-mix(in srgb, var(--color-accent) 8%, transparent);
  box-shadow: inset 0 0 0 var(--stroke-hairline) color-mix(in srgb, var(--color-accent-ink) 28%, var(--color-hairline-strong));
  text-decoration: none;
}
/* The touch target is the size of a fingertip, not of the pill's 32 px. */
.sheet-genres-edit::after {
  content: '';
  position: absolute;
  inset: 50% 0 auto;
  height: var(--size-touch);
  transform: translateY(-50%);
}
</style>
