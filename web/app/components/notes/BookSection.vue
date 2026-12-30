<script setup lang="ts">
// Notes rows of the Book page (docs/plans/book-notes.md part 5; docs/parity.md, Notes): ActionPair rows
// From friends / Public from `notes_summary` (never her own or the words), via stores/notesSummary.ts,
// each link to the Notes page; absent at 0, else plain Notes row. Manual or uncatalogued Book: off/nothing.
import type { Book, BookSnapshot } from '~/data/books'
import { friendsNameParts } from '~/utils/friendsNames'
import { notesPath } from '~/utils/notesRoute'
import { summaryRows } from '~/utils/notesSummary'
import { useNotesSummaryStore } from '~/stores/notesSummary'

const props = defineProps<{ book: Book | BookSnapshot }>()
const { t } = useI18n()
const store = useNotesSummaryStore()

const bookId = computed(() => ('id' in props.book && props.book.source !== 'manual' ? props.book.id : null))
const rows = computed(() => summaryRows(store.of(bookId.value)))
/** Something of her friends' or the public's to count: the two rows, and the section's heading. */
const hasRows = computed(() => Boolean(bookId.value) && Boolean(rows.value.friends || rows.value.public))

watch(bookId, (id) => id && void store.load(id), { immediate: true })

const friendsLine = computed(() => {
  const f = rows.value.friends
  if (!f) return ''
  const names = friendsNameParts(f.authors.map((a) => a.name?.trim() || t('member.someone')), Math.max(0, f.authorCount - f.authors.length))
  const where = f.first === null || f.last === null ? '' : f.first === f.last ? t('notes.section.chapter', { n: f.first }) : t('notes.section.chapters', { from: f.first, to: f.last })
  return [t(`social.friends.names.${names.key}`, names.args, names.count), t('notes.section.notes', { count: f.count }, f.count), where].filter(Boolean).join(t('notes.section.dot'))
})
const publicLine = computed(() => {
  const p = rows.value.public
  return p ? t('notes.section.publicLine', { notes: t('notes.section.notes', { count: p.count }, p.count), members: t('notes.section.members', { count: p.authorCount }, p.authorCount) }) : ''
})
const faceCard = (a: { id: string; name: string | null; photo: string | null }) => a
</script>

<template>
  <!-- The rows in the pair's one box (components/book/ActionPair.vue, which owns the fill, the radius and the hairline edge), above
       Read together and separated from it by that box's hairline; the section is here for the name (*Notes*) and the test id. -->
  <section
    v-if="hasRows && bookId"
    class="divide-y divide-hairline"
    :aria-label="t('notes.title')"
    data-testid="book.notes.section"
  >
    <NuxtLink
      v-if="rows.friends"
      :to="notesPath(bookId)"
      class="flex min-h-(--size-row) w-full items-center gap-ms px-inset py-xs text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent active:bg-fill-strong"
      data-testid="book.notes.friends"
    >
      <span
        class="flex shrink-0 -space-x-2"
        aria-hidden="true"
      ><FriendsAvatar
        v-for="a in rows.friends.authors"
        :key="a.id"
        :card="faceCard(a)"
      /></span>
      <span class="min-w-0 flex-1">
        <span class="block text-body">{{ t('notes.section.friends') }}</span>
        <span class="block text-subhead text-ink-muted wrap-anywhere">{{ friendsLine }}</span>
      </span>
      <UiIcon
        name="chevron"
        :size="15"
        bold
        class="text-ink-ghost"
      />
    </NuxtLink>
    <NuxtLink
      v-if="rows.public"
      :to="notesPath(bookId)"
      class="flex min-h-(--size-row) w-full items-center gap-ms px-inset py-xs text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent active:bg-fill-strong"
      data-testid="book.notes.public"
    >
      <span
        class="flex w-(--size-avatar) shrink-0 justify-center text-ink-faint"
        aria-hidden="true"
      ><UiIcon
        name="globe"
        :size="22"
      /></span>
      <span class="min-w-0 flex-1">
        <span class="block text-body">{{ t('notes.section.public') }}</span>
        <span class="block text-subhead text-ink-muted wrap-anywhere">{{ publicLine }}</span>
      </span>
      <UiIcon
        name="chevron"
        :size="15"
        bold
        class="text-ink-ghost"
      />
    </NuxtLink>
  </section>
  <!-- Nothing counted yet, or a Manual book: the one plain Notes row is the way in (and says why when it is off). A search result that is
       not in the Catalogue yet has no Notes page and draws nothing — the pair's box then holds Read together alone. -->
  <NotesBookButton
    v-else
    :book="book"
  />
</template>
