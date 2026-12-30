<script setup lang="ts">
// Goodreads' community rating under the book page's facts (issue #69):
// "4.3 ★ · 138K ratings · 6.1K reviews on Goodreads", small and quiet, the
// word Goodreads linking to the book's reviews there. Asked for once the page
// shows (stores/goodreads.ts); it fades into its place when the answer
// comes. A rating the Book already carried (a Library copy, offline too) shows
// at once. Hidden while nothing is known, when Goodreads does not know the
// Book, when it has no ratings, and for a Book with neither an ISBN nor an author.
import type { Book, BookSnapshot } from '~/data/books'
import { goodreadsKey, goodreadsUrl, showsRating } from '~/data/goodreads'
import { useGoodreadsStore } from '~/stores/goodreads'
import { numberFormat } from '~/utils/intl'

const props = defineProps<{
  book: Book | BookSnapshot
  /** Page keeps the quiet rating line; sheet draws the mock's clickable Goodreads pill. */
  frame?: 'sheet' | 'page'
}>()

const { t, locale } = useI18n()
const goodreads = useGoodreadsStore()

// A rating that arrives late waits for the cover's flight (useAfterMotion); one the Book carried is there in the first frame.
const rating = useAfterMotion(() => {
  const found = goodreads.rating(props.book)
  return showsRating(found) ? found : null
})

// After the page has rendered, so the line never holds the page up.
onMounted(() => watch(() => goodreadsKey(props.book), () => void goodreads.load(props.book), { immediate: true }))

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
const average = computed(() =>
  rating.value
    ? numberFormat(locale.value, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(rating.value.rating)
    : '',
)

/** The sheet's pill keeps two decimals, as the mock does; the page line stays one decimal. */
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
      data-testid="book.goodreads"
      :class="frame === 'sheet' && 'sheet-goodreads'"
    >
      <p
        v-if="frame !== 'sheet'"
        class="figures flex flex-wrap items-center justify-center gap-x-sm pt-ms text-meta text-ink-faint"
      >
        <span
          class="text-ink-muted"
          :aria-label="t('book.goodreads.ratingLabel', { rating: average })"
          data-testid="book.goodreadsRating"
        >
          {{ average }}<span
            class="star text-star"
            aria-hidden="true"
          >★</span>
        </span>
        <template
          v-for="(count, i) in counts"
          :key="count.testid"
        >
          <span
            class="dot text-ink-ghost"
            aria-hidden="true"
          />
          <span :data-testid="count.testid">
            {{ count.text }}
            <i18n-t
              v-if="i === counts.length - 1"
              keypath="book.goodreads.on"
              tag="span"
              scope="global"
            >
              <template #goodreads>
                <a
                  :href="goodreadsUrl(rating.goodreadsId)"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="link text-ink-muted"
                  data-testid="book.goodreadsLink"
                >{{ t('book.goodreads.name') }}</a>
              </template>
            </i18n-t>
          </span>
        </template>
      </p>
      <template v-else>
        <!-- The whole pill is the Goodreads link, as the mock's chip is one target; the counts stay in the DOM and the accessible reading. -->
        <a
          :href="goodreadsUrl(rating.goodreadsId)"
          target="_blank"
          rel="noopener noreferrer"
          class="sheet-goodreads-chip"
          data-testid="book.goodreadsLink"
        >
          <span
            class="sheet-goodreads-star"
            aria-hidden="true"
          >★</span>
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
      </template>
    </div>
  </Transition>
</template>

<style scoped>
.dot {
  width: var(--spacing-xxs);
  height: var(--spacing-xxs);
  border-radius: var(--radius-pill);
  background: currentColor;
}

.star {
  margin-left: var(--spacing-xxs);
}

.link {
  position: relative;
  text-decoration: underline;
  text-decoration-color: var(--color-hairline-strong);
  text-underline-offset: var(--spacing-xxs);
}

/* The touch target is the size of a fingertip, not of the 11px word. */
.link::after {
  content: '';
  position: absolute;
  inset: 50% calc(-1 * var(--spacing-sm)) auto;
  height: var(--size-touch);
  transform: translateY(-50%);
}

/* Sheet frame (Cover light): the mock's clickable Goodreads pill — star, rating, name — with the
   accent hairline of the hero chips and a finger-sized target around the 32 px pill. */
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
  background: color-mix(in srgb, var(--color-accent) 8%, transparent);
  box-shadow: inset 0 0 0 var(--stroke-hairline) color-mix(in srgb, var(--color-accent-ink) 28%, var(--color-hairline-strong));
  text-decoration: none;
}
.sheet-goodreads-star {
  flex: none;
  color: var(--color-star);
  font-size: var(--text-body-large);
}
.sheet-goodreads-value {
  color: var(--color-ink);
  font-size: var(--text-footnote);
  font-weight: var(--font-weight-medium);
}
.sheet-goodreads-name {
  color: var(--color-ink-muted);
}
.sheet-goodreads-chip::after {
  content: '';
  position: absolute;
  inset: 50% 0 auto;
  height: var(--size-touch);
  transform: translateY(-50%);
}

</style>
