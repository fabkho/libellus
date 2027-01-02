<script setup lang="ts">
// Goodreads' community rating in the hero's chip row (#69), linking to its reviews there; asked
// once the page shows (stores/goodreads.ts) and faded in. A rating the Book already carried (Library,
// offline too) shows at once; hidden while unknown, or with no ratings and no ISBN/author.
import type { Book, BookSnapshot } from '~/data/books'
import { goodreadsKey, goodreadsUrl, showsRating } from '~/data/goodreads'
import { useGoodreadsStore } from '~/stores/goodreads'
import { numberFormat } from '~/utils/intl'

const props = defineProps<{
  book: Book | BookSnapshot
}>()

const { t, locale } = useI18n()
const goodreads = useGoodreadsStore()

// A rating that arrives late waits for the cover's flight (useAfterMotion); one the Book carried is there in the first frame.
const rating = useAfterMotion(() => {
  const found = goodreads.rating(props.book)
  return showsRating(found) ? found : null
})

// After the page has rendered, so the line never holds the page up.
if (!useBookPeek()) onMounted(() => watch(() => goodreadsKey(props.book), () => void goodreads.load(props.book), { immediate: true }))

const compact = computed(() => numberFormat(locale.value, { notation: 'compact', maximumFractionDigits: 1 }))
/** "138K ratings", then "6.1K reviews" when Goodreads said; the last one ends "on Goodreads". */
const counts = computed(() => {
  const r = rating.value
  if (!r) return []
  const format = (key: string, n: number) => t(key, { count: compact.value.format(n) }, n)
  return [
    { testid: 'book.goodreadsRatings', text: format('book.goodreads.ratings', r.ratingsCount) },
    ...(r.reviewsCount ? [{ testid: 'book.goodreadsReviews', text: format('book.goodreads.reviews', r.reviewsCount) }] : []),
  ]
})

/** The sheet's pill keeps two decimals, as the mock does. */
const chipRating = computed(() =>
  rating.value
    ? numberFormat(locale.value, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(rating.value.rating)
    : '',
)
</script>

<template>
  <Transition name="book-detail">
    <div
      v-if="rating"
      class="sheet-goodreads"
      data-testid="book.goodreads"
    >
      <!-- The whole pill is the Goodreads link, as the mock's chip is one target; the counts stay in the DOM and the accessible reading. -->
      <a
        :href="goodreadsUrl(rating.goodreadsId)"
        target="_blank"
        rel="noopener noreferrer"
        class="sheet-goodreads-chip"
        data-testid="book.goodreadsLink"
      >
        <UiIcon
          name="star"
          :size="15"
          class="sheet-goodreads-star"
          aria-hidden="true"
        />
        <span
          class="figures sheet-goodreads-value"
          :aria-label="t('book.goodreads.ratingLabel', { rating: chipRating })"
          data-testid="book.goodreadsRating"
        >{{ chipRating }}</span>
        <span class="sheet-goodreads-name">{{ t('book.goodreads.name') }}</span>
      </a>
      <span class="sr-only">
        <span
          v-for="count in counts"
          :key="count.testid"
          :data-testid="count.testid"
        >{{ count.text }}</span>
      </span>
    </div>
  </Transition>
</template>

<style scoped>
.sheet-goodreads {
  display: inline-flex;
}
.sheet-goodreads-chip {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: calc(var(--spacing-xs) + var(--spacing-xxs));
  height: var(--size-button-sm);
  padding-inline: var(--spacing-ms);
  border-radius: var(--radius-pill);
  color: var(--color-ink-muted);
  font-size: var(--text-caption);
  background: color-mix(in srgb, var(--color-ink) 5%, transparent);
  box-shadow: inset 0 0 0 var(--stroke-hairline) color-mix(in srgb, var(--color-accent) 34%, transparent);
  text-decoration: none;
}
.sheet-goodreads-star {
  flex: none;
  color: var(--color-star);
  fill: currentColor;
  font-size: var(--text-body-large);
}
.sheet-goodreads-value {
  color: var(--color-ink);
  font-size: var(--text-footnote);
  font-weight: var(--font-weight-medium);
}
.sheet-goodreads-name {
  color: color-mix(in srgb, var(--color-ink) 84%, transparent);
}
.sheet-goodreads-chip::after {
  content: '';
  position: absolute;
  inset: 50% 0 auto;
  height: var(--size-touch);
  transform: translateY(-50%);
}
</style>
