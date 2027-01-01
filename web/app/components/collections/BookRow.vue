<script setup lang="ts">
// The Book's Collections: on the page, the Collections as chips (each opens its Collection), then "Add to collection";
// in the Book sheet, one whole-row button with the Collections' names as its summary, opening the picker. Shown for every
// Book, also one not in the Library yet (putting it on a Collection adds it to Want to read). Owns its sheet.
import type { Book, BookSnapshot } from '~/data/books'
import type { LibraryEntry } from '~/data/library'
import { useCollectionsStore } from '~/stores/collections'

const props = defineProps<{ book: Book | BookSnapshot; entry: LibraryEntry | null; bookKey: string; frame?: 'page' | 'sheet' }>()

const { t } = useI18n()
const collections = useCollectionsStore()
// Putting a Book from the Library on a Collection works offline too: it waits to
// sync (#93). One that is not in the Library would be added as well, which needs
// the connection: offline the chip says so instead (#15).
const online = useOnline()
const pickOffline = computed(() => !online.value && !props.entry)

const chips = computed(() => collections.collectionsOf(props.entry?.id))
const addLabel = computed(() => (pickOffline.value ? t('common.offline') : t('collections.addTo')))
/** The line under the title: the Collections' names (the mock's subtitle), or what the trigger says. */
const summaryLine = computed(() => (chips.value.length ? chips.value.map((collection) => collection.name).join(t('notes.section.dot')) : addLabel.value))

watch(
  () => props.entry?.id,
  (entryId) => {
    if (!entryId) return
    void collections.loadMemberships(entryId)
    if (!collections.loaded) void collections.loadList()
  },
  { immediate: true },
)
</script>

<template>
  <section
    class="collections-card relative px-ml pt-xl"
    data-testid="book.collections"
  >
    <button
      v-if="frame === 'sheet'"
      type="button"
      class="collections-row min-h-(--size-touch) w-full text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent active:bg-fill-strong disabled:opacity-50"
      :disabled="pickOffline"
      aria-haspopup="dialog"
      data-testid="book.addToCollection"
      @click="collections.openPicker(book, entry, bookKey)"
    >
      <span
        class="collections-icon"
        aria-hidden="true"
      ><UiIcon
        name="library"
        :size="22"
      /></span>
      <span class="collections-copy">
        <span class="collections-title eyebrow">
          {{ t('collections.title') }}
        </span>
        <span class="collections-summary">
          {{ summaryLine }}
        </span>
      </span>
      <UiIcon
        class="add-chevron"
        name="chevron"
        :size="15"
        bold
        aria-hidden="true"
      />
    </button>
    <template v-else>
      <span
        class="collections-icon"
        aria-hidden="true"
      ><UiIcon
        name="library"
        :size="22"
      /></span>
      <div class="collections-copy">
        <h2 class="collections-title eyebrow mb-ms">
          {{ t('collections.title') }}
        </h2>
        <p class="collections-summary">
          {{ summaryLine }}
        </p>
      </div>
      <div
        v-if="chips.length"
        class="collections-chips flex flex-wrap gap-sm"
      >
        <NuxtLink
          v-for="collection in chips"
          :key="collection.id"
          :to="`/collections/${collection.id}`"
          :title="collection.name"
          class="collection-chip chip inline-flex h-(--size-button-sm) max-w-full min-w-0 items-center rounded-pill bg-fill px-ms text-caption text-ink edge"
          data-testid="book.collection"
        >
          <span class="truncate whitespace-nowrap">{{ collection.name }}</span>
        </NuxtLink>
      </div>
      <button
        type="button"
        class="collections-add collection-chip chip inline-flex h-(--size-button-sm) items-center gap-xs rounded-pill px-ms text-caption text-ink-muted edge disabled:opacity-50"
        :disabled="pickOffline"
        :aria-label="addLabel"
        data-testid="book.addToCollection"
        @click="collections.openPicker(book, entry, bookKey)"
      >
        <template v-if="!pickOffline">
          <UiIcon
            class="add-icon"
            name="plus"
            :size="14"
            bold
          />
          <span class="add-label">{{ t('collections.addTo') }}</span>
        </template>
        <template v-else>
          <UiIcon
            class="add-icon"
            name="offline"
            :size="14"
          />
          <span class="add-label">{{ t('common.offline') }}</span>
        </template>
        <UiIcon
          class="add-chevron"
          name="chevron"
          :size="15"
          bold
          aria-hidden="true"
        />
      </button>
    </template>
    <CollectionsPickerSheet />
  </section>
</template>

<style scoped>
/* The drawn chip is 32 px; the touch target stays 44. */
.chip {
  position: relative;
}

.chip::after {
  position: absolute;
  inset: 50% 0 auto;
  height: var(--size-touch);
  content: '';
  transform: translateY(-50%);
}

/* Page frame: eyebrow then the inline chips. */
.collections-card {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  column-gap: var(--spacing-sm);
  row-gap: var(--spacing-sm);
}
.collections-icon,
.collections-summary,
.add-chevron {
  display: none;
}
.collections-copy,
.collections-chips {
  display: contents;
}
.collections-title {
  flex-basis: 100%;
  margin-bottom: calc(var(--spacing-ms) - var(--spacing-sm));
}

/* Sheet frame: DetailSheet owns the card's outer margin, fill, radius and shadow; the card is
   one whole-row button (icon, title and summary, chevron), no separate chip links. */
.book-sheet-surface .collections-card {
  display: block;
  padding: 0;
}
.book-sheet-surface .collections-card .collections-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  column-gap: var(--spacing-ms);
  min-height: calc(var(--size-row) + var(--spacing-lg));
  padding: var(--spacing-inset) 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--color-ink);
  cursor: pointer;
}
.book-sheet-surface .collections-card .collections-row:disabled {
  cursor: default;
}
.book-sheet-surface .collections-card .collections-icon {
  display: flex;
  grid-column: 1;
  grid-row: 1;
  align-items: center;
  justify-content: center;
  width: auto;
  color: var(--color-accent);
}
.book-sheet-surface .collections-card .collections-copy {
  display: block;
  grid-column: 2;
  grid-row: 1;
  min-width: 0;
}
.book-sheet-surface .collections-card .collections-title {
  display: block;
  margin-bottom: 0;
  font-family: var(--font-sans);
  font-size: var(--text-body);
  font-weight: var(--font-weight-regular);
  line-height: var(--text-body--line-height);
  letter-spacing: var(--text-body--letter-spacing);
  color: var(--color-ink);
  text-transform: none;
}
.book-sheet-surface .collections-card .collections-summary {
  display: block;
  margin-top: var(--spacing-xs);
  font-size: var(--text-caption);
  line-height: var(--text-caption--line-height);
  color: var(--color-ink-muted);
  overflow-wrap: anywhere;
}
.book-sheet-surface .collections-card .add-chevron {
  display: inline-flex;
  grid-column: 3;
  grid-row: 1;
  color: var(--color-ink-faint);
}
</style>
