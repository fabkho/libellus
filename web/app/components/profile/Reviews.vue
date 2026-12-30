<script setup lang="ts">
// Your reviews on the own Profile (social v2a), above years in review: reads with a review, newest first
// (utils/profileReviews.ts, from the device Library), as lit cards in a sideways row of REVIEWS_SHOWN plus a
// "See all {count}" card/button; no reviews hides the section. Test ids `profile.reviews.*`, sheet `profileReviews`.
import { useLibraryStore } from '~/stores/library'
import { profileReviews, REVIEWS_SHOWN } from '~/utils/profileReviews'

const { t } = useI18n()
const { count } = useFigures()
const library = useLibraryStore()
const reviews = computed(() => profileReviews(library.finished))
const shown = computed(() => reviews.value.slice(0, REVIEWS_SHOWN))
const more = computed(() => reviews.value.length > REVIEWS_SHOWN)
const open = ref(false)
</script>

<template>
  <UiReveal :show="reviews.length > 0">
    <section
      class="flex flex-col gap-md pt-xl"
      data-testid="profile.reviews"
    >
      <div class="flex h-(--size-button-sm) items-center justify-between gap-md">
        <h2 class="eyebrow">
          {{ t('profile.reviews.title') }}
        </h2>
        <UiSeeAll
          v-if="more"
          dialog
          :aria-label="t('profile.reviews.allLabel', { count: count(reviews.length) })"
          data-testid="profile.reviews.all"
          @click="open = true"
        >
          {{ t('profile.reviews.all', { count: count(reviews.length) }) }}
        </UiSeeAll>
      </div>
      <ul
        class="scrollbar-none -mx-screen flex snap-x snap-proximity scroll-px-screen gap-ms overflow-x-auto px-screen pb-md"
        data-testid="profile.reviews.row"
      >
        <li
          v-for="(item, index) in shown"
          :key="item.id"
          class="flex snap-start"
        >
          <ProfileReviewCard
            :item="item"
            :eager="index < 2"
            @more="open = true"
          />
        </li>
        <li
          v-if="more"
          class="flex snap-start"
        >
          <button
            type="button"
            class="all flex flex-col items-start justify-end gap-xs rounded-lg bg-surface-raised p-inset text-left shadow-raised edge-faint active:opacity-80"
            :aria-label="t('profile.reviews.allCardLabel', { count: count(reviews.length) })"
            data-testid="profile.reviews.allCard"
            @click="open = true"
          >
            <span class="text-figure tabular-nums">{{ count(reviews.length) }}</span>
            <!-- A space between the count and the words, so the card's name can start with both (WCAG 2.5.3): drawn
                 with nothing between them they read as one word ("7See all"). A white-space-only flex item is not
                 rendered, so the column stays as it is. -->
            {{ ' ' }}
            <span class="flex items-center gap-xs text-subhead text-ink-muted">{{ t('profile.reviews.allCard') }}<UiIcon
              name="chevron"
              :size="13"
            /></span>
          </button>
        </li>
      </ul>
      <ProfileReviewsSheet
        v-model:open="open"
        :items="reviews"
      />
    </section>
  </UiReveal>
</template>

<style scoped>
/* The last card: as tall as the cards beside it, a year card's width. */
.all {
  width: var(--size-cover-xl);
}
</style>
