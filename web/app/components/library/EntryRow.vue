<script setup lang="ts">
// One Library entry in a list (D's library-want and library-finished rows):
// small cover, serif title, author, and a mono meta line — when it was added
// (Want to read), or its Rating and the day it was finished (Finished; "Not
// rated" when there is none; no year, the list is grouped by it). A Book whose
// latest read was abandoned is dimmed (D's `dnf` row) and says "Not finished"
// The row's link is the book sheet's first opt-in path (components/book/Link.vue):
// the Book opens in the shell's sheet for an eligible member, the normal page
// otherwise (and for every non-opt-in member). A Book whose ebook is on this device has a quiet
// mark beside its author (#131, EbooksMark). Where the Book has a linked
// author (#167) the name is underlined like a link and a tap on it (the name
// itself, not the row's width) opens the author's page (UiPressLink's
// `data-press-to`); the rest of the row opens the Book.
import type { LibraryEntry } from '~/data/library'
import { useAuthorsStore } from '~/stores/authors'
import { useBookStore } from '~/stores/book'
import type { FriendsGroup } from '~/utils/friendsNames'

// Our copies, and `/cover` too: this screen asked through `/cover` before own covers, and still does (docs/plans/owned-covers.md §5).
const coverHosts = useCoverHosts()

// `friends`: on a Want to read row, the followed members who want the same Book (social v2a, FriendsAlsoAvatars), on the cover's lower edge.
const props = defineProps<{ entry: LibraryEntry; eager?: boolean; friends?: FriendsGroup | null }>()

const { t, locale } = useI18n()
const { formatDay } = useDays()
const books = useBookStore()
// What the row shows of the Book and the entry (cover, title, author, shelf state), in the one place they are chosen.
const { cover, title, author, status } = useShelfRow(() => props.entry.book, () => props.entry, 'sm', coverHosts)
const notFinished = computed(() => status.value?.state === 'notFinished')
const added = computed(() => t('common.dayMonth', dateParts(new Date(props.entry.addedAt), locale.value)))
const latest = computed(() => props.entry.latestSession)
const authors = useAuthorsStore()
onMounted(() => authors.want(props.entry.book.id))
const authorKey = computed(() => rowAuthorKey(authors.ofBook(props.entry.book.id)))
</script>

<template>
  <div class="relative">
    <BookLink
      :to="`/book/${entry.book.id}`"
      origin="standard"
      class="row flex items-center gap-inset py-sm"
      data-testid="library.entry"
      @press="books.prefetch(entry.book.id)"
    >
      <UiCover
        decorative
        :title="entry.book.title"
        :authors="entry.book.authors"
        v-bind="cover"
        :thumbhash="entry.book.coverThumbhash"
        :colors="entry.book.coverColors"
        size="sm"
        :eager="eager"
        :class="notFinished && 'dimmed'"
      />
      <span class="flex min-w-0 flex-1 flex-col gap-xxs">
        <span
          class="book-title title-wrap text-body-large"
          :class="notFinished && 'text-ink-muted'"
          data-testid="library.entryTitle"
        >{{ title }}</span>
        <span class="flex min-w-0 items-center gap-xs">
          <span
            class="truncate text-caption"
            :class="[notFinished ? 'text-ink-faint' : 'text-ink-muted', authorKey && 'underline decoration-hairline-strong underline-offset-2']"
            :data-press-to="authorKey ? `/author/${authorKey}` : undefined"
            data-testid="library.entryAuthor"
          >{{ author }}</span>
          <EbooksMark
            :entry="entry"
            testid="library.ebookMark"
          />
        </span>
        <span
          v-if="notFinished"
          class="figures mt-xxs flex items-center gap-xs text-meta text-ink-faint"
          data-testid="library.entryNotFinished"
        >
          <UiIcon
            name="slash"
            :size="11"
          />
          {{ latest?.endedOn ? t('library.notFinishedOn', { date: formatDay(latest.endedOn, { year: false }) }) : t('status.notFinished') }}
        </span>
        <span
          v-else-if="entry.status === 'finished'"
          class="figures mt-xxs flex items-center gap-sm text-meta text-ink-faint"
        >
          <UiStars
            v-if="latest?.rating"
            :quarters="latest.rating"
            data-testid="library.entryRating"
          />
          <span
            v-else
            class="text-ink-faint"
            data-testid="library.entryUnrated"
          >{{ t('rating.none') }}</span>
          <template v-if="latest?.endedOn">
            <span
              class="dot"
              aria-hidden="true"
            /><span data-testid="library.entryEnded">{{ formatDay(latest.endedOn, { year: false }) }}</span>
          </template>
        </span>
        <span
          v-else
          class="figures mt-xxs text-meta text-ink-faint"
        >{{ t('library.added', { date: added }) }}</span>
      </span>
    </BookLink>
    <!-- Beside the row's link, not in it: a button inside a link is not a thing. Centred on the cover's lower edge (the cover is centred in the row). -->
    <FriendsAlsoAvatars
      v-if="friends?.members.length"
      :members="friends.members"
      :more="friends.more"
      kind="want"
      testid="library.wantWith"
      class="avatars absolute z-10 flex"
    />
  </div>
</template>

<style scoped>
/* The avatars sit inside the cover's lower edge, their end at its right edge (a stack of three and "+N" is wider than the
   cover, so it grows to the left, over the page's margin, never over the title). The cover is centred in the row, 3:2 tall. */
.avatars {
  left: var(--size-cover-sm);
  top: calc(50% + var(--size-cover-sm) * 0.75 - var(--spacing-xs));
  transform: translate(calc(-100% + var(--spacing-xs)), -100%);
}

/* An abandoned read: its cover fades back and its words go quiet. */
.dimmed {
  opacity: 0.45;
  filter: grayscale(0.6);
}

/* Pressed (and, with a mouse, hovered): a fill a little wider than the row,
   so the cover does not sit on its edge. Drawn behind the row's content. */
.row {
  position: relative;
  isolation: isolate;
}

.row::after {
  position: absolute;
  inset: 0 calc(-1 * var(--spacing-sm));
  z-index: -1;
  content: '';
  border-radius: var(--radius-md);
}

.row:active::after {
  background: var(--color-fill-strong);
}

@media (hover: hover) {
  .row:hover:not(:active)::after {
    background: var(--color-fill);
  }
}

.row + .row {
  border-top: var(--stroke-hairline) solid var(--color-hairline);
}

.dot {
  width: var(--spacing-xxs);
  height: var(--spacing-xxs);
  border-radius: var(--radius-pill);
  background: currentColor;
}
</style>
