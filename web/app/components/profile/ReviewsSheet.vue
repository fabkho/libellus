<script setup lang="ts">
// All her reviews (social v2a; *See all* under Your reviews on the Profile): a sheet with the section's rows, newest
// first. A row's Book opens its page (which closes the sheet). Test ids: `profileReviews` (the sheet),
// `profileReviews.row`.
import type { ProfileReview } from '~/utils/profileReviews'
import { provideBookPagerSource } from '~/composables/useBookPagerSource'

const open = defineModel<boolean>('open', { required: true })
const props = defineProps<{ items: readonly ProfileReview[] }>()
provideBookPagerSource(() => props.items.map((item) => item.entry.book.id))

const { t } = useI18n()
</script>

<template>
  <UiSheet
    v-model:open="open"
    header-mode="fixed"
    header-layout="title"
    :title="t('profile.reviews.title')"
    testid="profileReviews"
  >
    <ul class="flex flex-col pb-lg">
      <li
        v-for="item in items"
        :key="item.id"
        class="row"
      >
        <ProfileReviewRow
          :item="item"
          testid="profileReviews.row"
        />
      </li>
    </ul>
  </UiSheet>
</template>

<style scoped>
.row + .row {
  border-top: var(--stroke-hairline) solid var(--color-hairline);
}
</style>
