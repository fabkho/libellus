<script setup lang="ts">
// The buddy read row on a Book's page (docs/parity.md, *Buddy read, the Book page action*; V4, docs/plans/book-actions.md): the second half of the pair, under the Notes rows and below About, on every Book page in her Library or not — not a button in the action area any more. It reads her buddy list (`my_buddy_reads()`, once on open, via stores/buddyInvites.ts: no chat layer, no Realtime) and says one of three things: **Open the buddy read** (whole row a link to the room) with the unread count in a pill and "N readers · Section 4" as the one summary line; **Read together**, opening the setup sheet (the Book not in her Library is added as Currently reading on create, the sheet says so; nothing added on cancel; no summary line until there is a read); or, for a Manual book (no work to read together), the row disabled with the one line why under it.
// The setup sheet (with it the big store and chat layer) is built on first press, not with the page; the row has no caption (`together.entry.hint` and `together.entry.adds` are not drawn here).
// Props: `book` (the page's Book), `entry` (her Library entry of it, or null), `withMember` (the friend a "Potential buddy reads" cover named, `?with=`, passed explicitly by the page/body, nothing read from the route). Test ids: `book.together`, `book.together.start`, `book.together.open`, `book.together.summary`, `book.together.unavailable`, and the sheet's `buddySetup`.
import type { Book, BookSnapshot } from '~/data/books'
import type { LibraryEntry } from '~/data/library'
import { useBuddyInvitesStore } from '~/stores/buddyInvites'
import { roomPath } from '~/utils/buddyRoute'
import { bookEntryAction, bookEntryRow, whereWords } from '~/utils/buddyEntry'

const props = defineProps<{ book: Book | BookSnapshot; entry: LibraryEntry | null; withMember?: unknown }>()

const { t } = useI18n()
const invites = useBuddyInvitesStore()

const action = computed(() => bookEntryAction(props.book, !!props.entry, invites.reads))
/** What the row says and where it goes, for that state (utils/buddyEntry.ts, `bookEntryRow`). */
const row = computed(() => bookEntryRow(action.value))
const read = computed(() => (action.value?.kind === 'open' ? action.value.read : null))
const where = computed(() => (read.value ? whereWords(read.value.where) : null))
const readers = computed(() => (read.value ? t('together.count.readers', { count: read.value.memberCount }, read.value.memberCount) : ''))
const whereText = computed(() => (where.value ? t(where.value.key, where.value.values) : ''))

// The sheet is built open when she first presses the row (it initialises itself on mounting), and then kept.
const open = ref(false)
const asked = ref(false)
/** The friend a "Potential buddy reads" cover named (`?with=`), passed in by the page/body as `withMember`; the sheet checks it (utils/buddyPreselect.ts) and ticks her. */
const friend = ref<unknown>(null)
function start() {
  friend.value = props.withMember
  asked.value = true
  open.value = true
}

// Once when the page opens, and again for another Book on the same page; the store reads it only when it is not fresh.
onMounted(() => void invites.load({ force: true }))
</script>

<template>
  <!-- The pair's second half (components/book/ActionPair.vue owns the box: the fill, the radius, the hairline edge, and the hairline between
       this and the Notes rows above), a section of its own for its test id and the one line why when it is off. -->
  <section data-testid="book.together">
    <!-- One row, in the same language as the Notes rows above it (components/notes/BookSection.vue): the icon, the label, one line of what it says,
         the chevron at the end. In a read it is a link to the room; not in one, a press that opens the setup sheet; a Manual book, a disabled row. -->
    <NuxtLink
      v-if="row?.kind === 'open' && read"
      :to="roomPath(read.id)"
      class="flex min-h-(--size-row) w-full items-center gap-ms px-inset py-xs text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent active:bg-fill-strong"
      data-testid="book.together.open"
    >
      <span
        class="flex w-(--size-avatar) shrink-0 justify-center text-ink-faint"
        aria-hidden="true"
      ><UiIcon
        name="chat"
        :size="22"
      /></span>
      <span class="min-w-0 flex-1">
        <span class="block text-body">{{ t('together.entry.openRoom') }}</span>
        <span
          class="block text-subhead text-ink-muted wrap-anywhere"
          data-testid="book.together.summary"
        >
          {{ readers }}<span aria-hidden="true"> · </span><span class="sr-only">, </span>{{ whereText }}
        </span>
      </span>
      <TogetherUnreadBadge
        :count="read.unread"
        :label="t('together.entry.unread', { count: read.unread })"
      />
      <UiIcon
        name="chevron"
        :size="15"
        bold
        class="text-ink-ghost"
      />
    </NuxtLink>
    <button
      v-else-if="row?.kind === 'start'"
      type="button"
      class="flex min-h-(--size-row) w-full items-center gap-ms px-inset py-xs text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent active:bg-fill-strong"
      aria-haspopup="dialog"
      data-testid="book.together.start"
      @click="start"
    >
      <span
        class="flex w-(--size-avatar) shrink-0 justify-center text-ink-faint"
        aria-hidden="true"
      ><UiIcon
        name="chat"
        :size="22"
      /></span>
      <span class="min-w-0 flex-1">
        <span class="block text-body">{{ t('together.entry.start') }}</span>
      </span>
      <UiIcon
        name="chevron"
        :size="15"
        bold
        class="text-ink-ghost"
      />
    </button>
    <button
      v-else-if="row?.kind === 'unavailable'"
      type="button"
      class="flex min-h-(--size-row) w-full items-center gap-ms px-inset py-xs text-left"
      disabled
      aria-describedby="book-together-why"
      data-testid="book.together.start"
    >
      <span
        class="flex w-(--size-avatar) shrink-0 justify-center text-ink-faint"
        aria-hidden="true"
      ><UiIcon
        name="chat"
        :size="22"
      /></span>
      <span class="min-w-0 flex-1">
        <span class="block text-body text-ink-faint">{{ t('together.entry.start') }}</span>
      </span>
    </button>
    <p
      v-if="row?.kind === 'unavailable'"
      id="book-together-why"
      class="px-inset pb-sm text-caption text-ink-muted"
      data-testid="book.together.unavailable"
    >
      {{ t('together.entry.unavailable') }}
    </p>
    <LazyTogetherSetupSheet
      v-if="asked"
      v-model:open="open"
      :entry="entry"
      :book="book"
      :friend="friend"
    />
  </section>
</template>
