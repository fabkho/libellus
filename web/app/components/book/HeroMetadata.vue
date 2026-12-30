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
const online = useOnline().value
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
</script>

<template>
  <div
    class="metadata w-full"
    :class="{ 'with-series': reserveSeries, 'sheet-metadata': frame === 'sheet' }"
  >
    <div :class="{ 'genres-slot': reserveGenres }">
      <div class="series-slot">
        <SeriesLine
          :book-id="catalogueId"
          :entry="entry"
          :preview="preview?.series ?? null"
        />
      </div>
      <BookGenres
        v-if="book"
        :book="book"
        :entry="entry"
      />
    </div>
    <div :class="{ 'rating-slot': reserveRating }">
      <BookGoodreads
        v-if="book"
        :book="book"
      />
    </div>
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
/* Cover light (sheet frame only): the hero's chips borrow the cover's warm edge. */
.sheet-metadata {
  margin-top: var(--spacing-sm);
}
.sheet-metadata :deep([data-testid='book.genres']) .chip {
  padding-inline: var(--spacing-ms);
  color: var(--color-ink-muted);
  background: color-mix(in srgb, var(--color-accent) 8%, transparent);
  box-shadow: inset 0 0 0 var(--stroke-hairline) color-mix(in srgb, var(--color-accent-ink) 28%, var(--color-hairline-strong));
}
.sheet-metadata :deep([data-testid='book.goodreads']) p {
  gap: var(--spacing-xs);
  padding: var(--spacing-xs) var(--spacing-ms);
  font-size: var(--text-caption);
  color: var(--color-ink-muted);
  background: color-mix(in srgb, var(--color-accent) 8%, transparent);
  border-radius: var(--radius-pill);
  box-shadow: inset 0 0 0 var(--stroke-hairline) color-mix(in srgb, var(--color-accent-ink) 28%, var(--color-hairline-strong));
}
</style>
