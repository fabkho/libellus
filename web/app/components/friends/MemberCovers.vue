<script setup lang="ts">
// Member profile cover row (social v1, U4): Currently reading and Want to read; covers only, no progress/dates.
// Scrolls sideways under finger while the page still scrolls; each cover flies to its Book (MemberBookLink; Manual opens nothing).
// Each cover's name is its Book title.
import type { SocialBook } from '~/data/social'
import { provideBookPagerSource } from '~/composables/useBookPagerSource'
// Direct, as this screen asked before own covers: only the Library's row and the reel go through `/cover` (docs/plans/owned-covers.md §5).
const coverHosts = { ...useCoverHosts(), proxy: false }

const props = withDefaults(defineProps<{ books: readonly SocialBook[]; size?: 'sm' | 'md'; testid: string }>(), { size: 'md' })
const { t } = useI18n()
const shown = computed(() => props.books.map((b) => shownBook(b, t('book.outsideCatalogue'))))
const width = computed(() => (props.size === 'md' ? 'w-(--size-cover-md)' : 'w-(--size-cover-sm)'))
provideBookPagerSource(() => props.books.filter((book) => !book.manual && !book.unverified).map((book) => book.id))
</script>

<template>
  <ul
    class="scrollbar-none -mx-screen flex snap-x scroll-px-screen gap-ms overflow-x-auto px-screen pt-xs pb-xxl -mb-xl"
    :data-testid="testid"
  >
    <li
      v-for="(book, at) in shown"
      :key="book.id"
      class="shrink-0 snap-start"
      :class="width"
    >
      <FriendsMemberBookLink
        :book="books[at]!"
        class="cover-link block rounded-cover"
        :aria-label="book.title"
        :data-testid="`${testid}.book`"
      >
        <UiBookCover
          :title="book.title"
          :authors="book.authors"
          v-bind="coverImage(book, props.size, coverHosts)"
          :thumbhash="book.coverThumbhash"
          :colors="book.coverColors"
          :size="props.size"
        />
      </FriendsMemberBookLink>
    </li>
  </ul>
</template>

<style scoped>
.cover-link:active {
  opacity: 0.8;
}
</style>
