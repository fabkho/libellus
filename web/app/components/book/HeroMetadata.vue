<script setup lang="ts">
// Size the chips once, from the card and the device, before the first paint. The answers
// update the children, not these reservations. A different edition gets a new plan.
import { parseBookKey, type Book, type BookSnapshot } from '~/data/books'
import { showsRating } from '~/data/goodreads'
import type { LibraryEntry } from '~/data/library'
import { useGenresStore } from '~/stores/genres'
import { useGoodreadsStore } from '~/stores/goodreads'
import { useSeriesStore } from '~/stores/series'
import type { BookPreview } from '~/utils/bookPreview'

const props = defineProps<{
  pageKey: string
  book: Book | BookSnapshot | null
  entry: LibraryEntry | null
  preview: BookPreview | null
}>()

const catalogueId = computed(() => (props.book && 'id' in props.book ? props.book.id : null))
// A catalogue address can tell us the shape, but only the Book can enable an action.
const address = parseBookKey(props.pageKey)
const id = catalogueId.value ?? (!props.book && address?.kind === 'catalogue' ? address.id : null)
const series = useSeriesStore()
const genres = useGenresStore()
const goodreads = useGoodreadsStore()
const onlineRef = useOnline()
const online = onlineRef.value
const asksCatalogue = !!id && online && props.book?.source !== 'manual'
const liveSeries = computed(() => (id ? series.ofBook(id) : undefined))
const liveGenres = computed(() => (id ? genres.lookup(id) : undefined))
// Once the row carried a series, keep its slot while the Book's own series is read: the line stays in its place.
const seriesSeen = ref(!!props.preview?.series || !!liveSeries.value?.series.length)
watch(
  [() => props.preview?.series, liveSeries],
  () => {
    if (props.preview?.series || liveSeries.value?.series.length) seriesSeen.value = true
  },
  { immediate: true },
)
const sheetSeries = computed(() => seriesSeen.value)
const sheetGenres = computed(() => !!props.entry || (liveGenres.value ? liveGenres.value.length > 0 : asksCatalogue))
const sheetRating = computed(() =>
  props.book
    ? showsRating(goodreads.rating(props.book)) || (onlineRef.value && !goodreads.checked(props.book))
    // A Book outside her Library shows the rating chip only when it has one: no speculative slot while it loads.
    : false,
)
</script>

<template>
  <div class="metadata sheet-metadata w-full">
    <div
      class="sheet-series"
      :class="{ 'sheet-series-slot': sheetSeries }"
    >
      <div>
        <SeriesLine
          :book-id="catalogueId"
          :entry="entry"
          :preview="preview?.series ?? null"
        />
      </div>
    </div>
    <div :class="{ 'sheet-chips': sheetRating || sheetGenres }">
      <BookGoodreads
        v-if="book"
        :book="book"
      />
      <BookGenres
        v-if="book"
        :book="book"
        :entry="entry"
      />
    </div>
  </div>
</template>

<style scoped>
.metadata :deep(.book-detail-enter-active) {
  transition: opacity var(--duration-standard) var(--ease-standard);
}
.metadata :deep(.book-detail-leave-active) {
  transition: opacity var(--duration-exit) var(--ease-exit);
}
.metadata :deep(.book-detail-enter-from),
.metadata :deep(.book-detail-leave-to) {
  opacity: 0;
}
.sheet-metadata {
  margin-top: 0;
}
.sheet-series {
  display: grid;
  grid-template-rows: 0fr;
}
.sheet-series > div {
  min-height: 0;
  overflow: clip;
}
.sheet-series-slot {
  grid-template-rows: 1fr;
  margin-top: var(--spacing-sm);
}
@media (prefers-reduced-motion: no-preference) {
  .sheet-series {
    transition: grid-template-rows var(--duration-standard) var(--ease-standard), margin-top var(--duration-standard) var(--ease-standard);
  }
}
.sheet-chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: calc(var(--spacing-xs) + var(--spacing-xxs));
  min-height: var(--size-button-sm);
  margin-top: var(--spacing-md);
}
</style>
