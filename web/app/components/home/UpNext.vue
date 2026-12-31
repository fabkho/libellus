<script setup lang="ts">
// "Want to read" on Home (D's shelf; the key and test ids keep their first name, "upNext"): a short row of covers from Want to read, newest added
// first, with See all leading to the Library. The row scrolls sideways past the
// screen's edge; each cover opens its Book (detail sheet for an eligible owner, page otherwise) from the touch-down.
import type { LibraryEntry } from '~/data/library'
import { useBookStore } from '~/stores/book'
import type { FriendsGroup } from '~/utils/friendsNames'
import { provideBookPagerSource } from '~/composables/useBookPagerSource'

// Direct, as this screen asked before own covers: only the Library's row and the reel go through `/cover` (docs/plans/owned-covers.md §5).
const coverHosts = { ...useCoverHosts(), proxy: false }

/** How many covers the row shows: it is a glance, the Library has the rest. */
const SHOWN = 8

const props = defineProps<{ entries: readonly LibraryEntry[]; friends?: Readonly<Record<string, FriendsGroup>> }>()

const { t } = useI18n()
const books = useBookStore()
const shown = computed(() => props.entries.slice(0, SHOWN))
provideBookPagerSource(() => shown.value.map((entry) => entry.book.id))
</script>

<template>
  <section data-testid="home.upNext">
    <div
      class="flex h-(--size-touch) items-center justify-between"
      data-page-reveal-item
    >
      <h2 class="eyebrow">
        {{ t('home.upNext') }}
      </h2>
      <UiSeeAll
        to="/library"
        data-testid="home.seeAll"
      >
        {{ t('home.seeAll', { count: entries.length }) }}
      </UiSeeAll>
    </div>
    <div
      class="scrollbar-none -mx-screen -mb-lg flex gap-ms overflow-x-auto px-screen pt-sm pb-xl"
      data-testid="home.upNextRow"
    >
      <div
        v-for="(entry, index) in shown"
        :key="entry.id"
        class="relative shrink-0"
        data-page-reveal-item
      >
        <BookLink
          :to="`/book/${entry.book.id}`"
          origin="standard"
          :aria-label="[entry.book.title, ...entry.book.authors].join(' ')"
          class="block"
          data-testid="home.upNextEntry"
          @press="books.prefetch(entry.book.id)"
        >
          <UiBookCover
            :title="entry.book.title"
            :authors="entry.book.authors"
            v-bind="coverImage(entry.book, 'md', coverHosts)"
            :thumbhash="entry.book.coverThumbhash"
            :colors="entry.book.coverColors"
            size="md"
            :eager="index < 5"
          />
        </BookLink>
        <!-- Who else wants it (social v2a): beside the cover's link, on its lower edge. -->
        <FriendsAlsoAvatars
          v-if="friends?.[entry.book.id]?.members.length"
          :members="friends[entry.book.id]!.members"
          :more="friends[entry.book.id]!.more"
          kind="want"
          testid="home.wantWith"
          class="absolute bottom-xs left-1/2 z-10 flex -translate-x-1/2"
        />
      </div>
    </div>
  </section>
</template>
