<script setup lang="ts">
// Size the rows once, from the card and the device, before the first paint. The answers
// update the children, not these reservations. A different edition gets a new plan.
import { parseBookKey, type Book, type BookSnapshot } from '~/data/books'
import { showsRating } from '~/data/goodreads'
import type { LibraryEntry } from '~/data/library'
import { useGenresStore } from '~/stores/genres'
import { useGoodreadsStore } from '~/stores/goodreads'
import { useSeriesStore } from '~/stores/series'
import type { BookPreview } from '~/utils/bookPreview'

const props = withDefaults(
  defineProps<{
    pageKey: string
    book: Book | BookSnapshot | null
    entry: LibraryEntry | null
    preview: BookPreview | null
    /** Page keeps its current metadata; sheet draws the Cover light chips. */
    frame?: 'sheet' | 'page'
  }>(),
  { frame: 'page' },
)

const catalogueId = computed(() => (props.book && 'id' in props.book ? props.book.id : null))
// A catalogue address can tell us the shape, but only the Book can enable an action.
const address = parseBookKey(props.pageKey)
const id = catalogueId.value ?? (!props.book && address?.kind === 'catalogue' ? address.id : null)
const series = useSeriesStore()
const genres = useGenresStore()
const goodreads = useGoodreadsStore()
const onlineRef = useOnline()
const online = onlineRef.value
const knownSeries = id ? series.ofBook(id) : undefined
const knownGenres = id ? genres.lookup(id) : undefined
const asksCatalogue = !!id && online && props.book?.source !== 'manual'
const reserveGenres = !!props.entry || (knownGenres ? !!knownGenres.length : asksCatalogue)
// Without a hint of either, a non-Library Book borrows the chip row for a possible
// series rather than keeping two empty rows. In the Library the Edit row is certain.
const expectSeries = asksCatalogue && !!(props.entry || props.book?.isbn13 || knownGenres?.length)
const reserveSeries = !!props.preview?.series || (knownSeries ? !!knownSeries.series.length : expectSeries)
const reserveRating = props.book
  ? showsRating(goodreads.rating(props.book)) || (online && !goodreads.checked(props.book))
  : online && !!(id || props.preview?.series || props.preview?.authors.length || address?.kind === 'isbn')
// Sheet frame: reservations follow the stores, so room is kept while an answer is still
// asked for but a settled Book with no series, genres or rating leaves no empty gap.
const liveSeries = computed(() => (id ? series.ofBook(id) : undefined))
const liveGenres = computed(() => (id ? genres.lookup(id) : undefined))
const sheetSeries = computed(() => !!props.preview?.series || (liveSeries.value ? liveSeries.value.series.length > 0 : expectSeries))
const sheetGenres = computed(() => !!props.entry || (liveGenres.value ? liveGenres.value.length > 0 : asksCatalogue))
const sheetRating = computed(() =>
  props.book
    ? showsRating(goodreads.rating(props.book)) || (onlineRef.value && !goodreads.checked(props.book))
    : onlineRef.value && !!(id || props.preview?.series || props.preview?.authors.length || address?.kind === 'isbn'),
)
</script>

<template>
  <div
    class="metadata w-full"
    :class="{ 'with-series': reserveSeries, 'sheet-metadata': frame === 'sheet' }"
  >
    <template v-if="frame === 'sheet'">
      <div :class="{ 'sheet-series-slot': sheetSeries }">
        <SeriesLine
          :book-id="catalogueId"
          :entry="entry"
          :preview="preview?.series ?? null"
          :frame="frame"
        />
      </div>
      <div :class="{ 'sheet-chips': sheetRating || sheetGenres }">
        <BookGoodreads
          v-if="book"
          :book="book"
          :frame="frame"
        />
        <BookGenres
          v-if="book"
          :book="book"
          :entry="entry"
          :frame="frame"
        />
      </div>
    </template>
    <template v-else>
      <div :class="{ 'genres-slot': reserveGenres }">
        <div class="series-slot">
          <SeriesLine
            :book-id="catalogueId"
            :entry="entry"
            :preview="preview?.series ?? null"
            :frame="frame"
          />
        </div>
        <BookGenres
          v-if="book"
          :book="book"
          :entry="entry"
          :frame="frame"
        />
      </div>
      <div :class="{ 'rating-slot': reserveRating }">
        <BookGoodreads
          v-if="book"
          :book="book"
          :frame="frame"
        />
      </div>
    </template>
  </div>
</template>

<style scoped>
/* Minimums, never clips: wrapped chips, larger type and longer translations still reflow. */
.with-series {
  --series-height: calc(var(--spacing-xs) + var(--text-caption--line-height));
}
.with-series .series-slot {
  min-height: var(--series-height);
}
.genres-slot {
  min-height: calc(var(--series-height, 0px) + var(--spacing-ms) + var(--size-button-sm));
}
.rating-slot {
  min-height: calc(var(--spacing-ms) + var(--text-meta--line-height));
}
/* The review count and link usually wrap under the German ratings on a phone. */
@media (width <= 26rem) {
  .rating-slot:lang(de) {
    min-height: calc(var(--spacing-ms) + 2 * var(--text-meta--line-height));
  }
}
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
/* Cover light (sheet frame only): the hero's series line, rating and genres chips.
   The slot is drawn only while the Book has (or may still be asking for) the answer, so
   a settled Book with none leaves no blank gap; explicit child styles live with each child. */
.sheet-metadata {
  margin-top: 0;
}
.sheet-series-slot {
  min-height: calc(var(--spacing-ms) * 2);
  margin-top: var(--spacing-sm);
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
