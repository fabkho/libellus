<script setup lang="ts">
// Her whole Want to read (social v1, U4; *See all* under the covers): a sheet with a row per Book,
// newest first, its cover, title, author and the day she added it. A row opens the Book (which closes
// the sheet); a Manual book opens nothing.
import type { SocialBook } from '~/data/social'
import { provideBookPagerSource } from '~/composables/useBookPagerSource'

// Direct, as this screen asked before own covers: only the Library's row and the reel go through `/cover` (docs/plans/owned-covers.md §5).
const coverHosts = { ...useCoverHosts(), proxy: false }

const open = defineModel<boolean>('open', { required: true })
const props = defineProps<{ title: string; items: readonly { book: SocialBook; addedOn: string }[] }>()
provideBookPagerSource(() => props.items.filter((item) => !item.book.manual && !item.book.unverified).map((item) => item.book.id))

const { t } = useI18n()
const shown = (book: SocialBook) => shownBook(book, t('book.outsideCatalogue'))
const { formatDay } = useDays()
</script>

<template>
  <UiSheet
    v-model:open="open"
    header-mode="fixed"
    header-layout="title"
    :title="title"
    testid="memberWant"
  >
    <ul class="flex flex-col pb-lg">
      <li
        v-for="item in items"
        :key="item.book.id"
        data-testid="memberWant.row"
      >
        <FriendsMemberBookLink
          :book="item.book"
          class="flex items-center gap-inset py-sm active:opacity-80"
          data-testid="memberWant.book"
        >
          <UiBookCover
            decorative
            :title="shown(item.book).title"
            :authors="shown(item.book).authors"
            v-bind="coverImage(shown(item.book), 'sm', coverHosts)"
            :thumbhash="shown(item.book).coverThumbhash"
            :colors="shown(item.book).coverColors"
            size="sm"
          />
          <span class="flex min-w-0 flex-1 flex-col gap-xxs">
            <span class="book-title title-wrap text-callout">{{ shown(item.book).title }}</span>
            <span
              v-if="shown(item.book).authors.length"
              class="truncate text-caption text-ink-muted"
            >{{ formatAuthors(shown(item.book).authors, t('common.etAl')) }}</span>
            <span class="figures text-meta text-ink-faint">{{ formatDay(item.addedOn) }}</span>
          </span>
        </FriendsMemberBookLink>
      </li>
    </ul>
  </UiSheet>
</template>
