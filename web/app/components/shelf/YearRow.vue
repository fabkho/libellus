<script setup lang="ts">
// A year in review's Books as Regal's row (#23), every member's own (stores/shelf.ts): shelf Books finished that year from January left, with sheet/month separators in a card under months.
// Scrolls sideways while page scrolls; tapped Book breaks out full screen (ShelfRow); Show all opens that year's Stack (`/profile/shelf?year=`, #214).
// Before the library file comes it stands without count and with plain surface, like Profile's.
import type { ShelfBook } from '~/data/shelf'

import type { MemberShelfBookSheet } from '~/data/memberShelf'

defineProps<{ year: number; books: readonly ShelfBook[]; bookSheet?: MemberShelfBookSheet | null }>()
const { t } = useI18n()
const { count } = useFigures()
</script>

<template>
  <section
    id="shelf"
    :aria-label="t('shelf.year.title')"
    class="flex flex-col gap-md"
    data-testid="yearInReview.shelf"
  >
    <div class="flex h-(--size-button-sm) items-center justify-between gap-md">
      <h2 class="eyebrow">
        {{ t('shelf.year.title') }}
        <span
          v-if="books.length"
          class="figures ml-xs text-ink-faint"
          data-testid="yearInReview.shelfCount"
        >{{ count(books.length) }}</span>
      </h2>
      <UiSeeAll
        v-if="books.length"
        :to="`/profile/shelf?year=${year}`"
        :aria-label="t('shelf.year.allLabel', { year, count: count(books.length) }, books.length)"
        data-testid="yearInReview.shelfAll"
      >
        {{ t('shelf.card.all') }}
      </UiSeeAll>
    </div>
    <ShelfRowCard
      :year="year"
      :label="t('shelf.year.rowLabel', { year })"
      :book-sheet="bookSheet ?? null"
      data-testid="yearInReview.shelfRow"
    />
  </section>
</template>
