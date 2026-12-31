<script setup lang="ts">
// One of her reviews on her own Profile and its *See all* sheet (social v2a): like a member's Recently finished row (FriendsMemberFinishedRow: small cover, serif title, author, stars, finished day) with her review in serif italic folded at four lines with More (FriendsMemberReview). Never folded for spoilers (it is hers); a flagged one carries a quiet "Spoilers" tag. Cover and title open the Book on touch-down, cover flying into its page (title link for keyboard and screen readers, cover link hidden from both). Test ids: `<testid>` (default `profile.reviews.row`), .cover, .book, .title, .spoilers.
import type { ProfileReview } from '~/utils/profileReviews'

// Direct, as this screen asked before own covers: only the Library's row and the reel go through `/cover` (docs/plans/owned-covers.md §5).
const coverHosts = { ...useCoverHosts(), proxy: false }

const props = withDefaults(defineProps<{ item: ProfileReview; testid?: string }>(), { testid: 'profile.reviews.row' })

const { t } = useI18n()
const { formatDay } = useDays()
const book = computed(() => props.item.entry.book)
const link = computed(() => ({ id: book.value.id, manual: false }))
</script>

<template>
  <div
    class="flex items-start gap-inset py-sm"
    :data-testid="testid"
  >
    <FriendsMemberBookLink
      :book="link"
      class="shrink-0"
      tabindex="-1"
      aria-hidden="true"
      :data-testid="`${testid}.cover`"
    >
      <UiBookCover
        decorative
        :title="book.title"
        :authors="book.authors"
        v-bind="coverImage(book, 'sm', coverHosts)"
        :thumbhash="book.coverThumbhash"
        :colors="book.coverColors"
        size="sm"
      />
    </FriendsMemberBookLink>
    <div class="flex min-w-0 flex-1 flex-col gap-xxs">
      <FriendsMemberBookLink
        :book="link"
        class="flex flex-col gap-xxs"
        :data-testid="`${testid}.book`"
      >
        <span
          class="book-title title-wrap text-callout"
          :data-testid="`${testid}.title`"
        >{{ book.title }}</span>
        <span class="truncate text-caption text-ink-muted">{{ formatAuthors(book.authors, t('common.etAl')) }}</span>
      </FriendsMemberBookLink>
      <div class="mt-xxs flex items-center justify-between gap-md">
        <span class="figures flex min-w-0 items-center gap-sm overflow-hidden text-meta whitespace-nowrap text-ink-faint">
          <UiStars
            v-if="item.rating"
            :quarters="item.rating"
          />
          <span
            v-if="item.rating && item.endedOn"
            class="dot"
            aria-hidden="true"
          />
          <span v-if="item.endedOn">{{ formatDay(item.endedOn) }}</span>
        </span>
        <span
          v-if="item.spoilers"
          class="shrink-0 text-meta text-ink-faint"
          :data-testid="`${testid}.spoilers`"
        >{{ t('profile.reviews.spoilers') }}</span>
      </div>
      <FriendsMemberReview :text="item.review" />
    </div>
  </div>
</template>

<style scoped>
.dot {
  width: var(--spacing-xxs);
  height: var(--spacing-xxs);
  border-radius: var(--radius-pill);
  background: currentColor;
}
</style>
