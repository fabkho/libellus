<script setup lang="ts">
// The *Notes* rows of a Book's page (docs/plans/book-notes.md part 5; docs/plans/book-actions.md, V4; docs/parity.md, *Notes, the Book page section*),
// **in the pair under the About text**: the rows of components/book/ActionPair.vue, the one box they share with Read together (which owns the fill, the
// radius, the hairline edge and the line between the two halves; the Notes eyebrow went with the coupling — the mock's `.secrows` has no heading, and one
// heading over a box that also holds Read together would name the wrong thing — so the section keeps its name for a screen reader (`notes.title`)):
// **From friends** (up to three faces, "Ben and Jo · 14 notes · chapters 1–9") and **Public** (a pen, "6 notes from 3 members"), each a link to the Notes
// page. A row is absent when its count is 0, and with both absent the section gives way to the plain **Notes** row (components/notes/BookButton.vue,
// `book.notes`), so the way in is always here; a Manual book's row is off, with the one line why. A search result that is not in the Catalogue yet has no
// Notes page: nothing at all.
//
// The numbers are `notes_summary(book)`: only what she may see, never her own, nothing of the words. Read when the page opens, fresh each time through the
// small store (stores/notesSummary.ts: no chat layer, no Realtime; tests/notes-entry.test.ts). Test ids: `book.notes.section` (the section, only when it has
// a row), `book.notes.friends`, `book.notes.public`; the plain row's are BookButton.vue's.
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
      class="sheet-row flex min-h-(--size-row) w-full items-center gap-ms px-inset py-xs text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent active:bg-fill-strong"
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
        <span class="row-detail block text-subhead text-ink-muted wrap-anywhere">{{ friendsLine }}</span>
      </span>
      <UiIcon
        name="chevron"
        :size="15"
        bold
        class="row-chevron text-ink-ghost"
      />
    </NuxtLink>
    <NuxtLink
      v-if="rows.public"
      :to="notesPath(bookId)"
      class="sheet-row flex min-h-(--size-row) w-full items-center gap-ms px-inset py-xs text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent active:bg-fill-strong"
      data-testid="book.notes.public"
    >
      <span
        class="row-icon flex w-(--size-avatar) shrink-0 justify-center text-ink-faint"
        aria-hidden="true"
      ><UiIcon
        name="pencil"
        :size="22"
      /></span>
      <span class="min-w-0 flex-1">
        <span class="block text-body">{{ t('notes.section.public') }}</span>
        <span class="row-detail block text-subhead text-ink-muted wrap-anywhere">{{ publicLine }}</span>
      </span>
      <UiIcon
        name="chevron"
        :size="15"
        bold
        class="row-chevron text-ink-ghost"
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
