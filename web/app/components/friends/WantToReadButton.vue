<script setup lang="ts">
// *Want to read* on a friend's Book (social v2a, contract §3; layout B): an icon in the right-edge column (FriendsRowActions) above the heart, in three states (`wantState`, utils/wantToRead.ts). A Book not in her Library is a bookmark-plus that adds it as Want to read at once (`addWantToRead`, waiting in the outbox offline once the Book is known; offline with an unknown Book it is faint, `aria-disabled`, named "Offline").
// A Book she has in any list is a filled bookmark that opens the Book, named with where it stands ("On your Want to read", "Reading", "Read", "Not finished"); nothing for a Manual book or a check it could not confirm. After an add it becomes the filled bookmark with focus on it, and a live region (`role=status`, mounted from the start) says "Added to Want to read"; the friend is not told.
// A refusal turns the icon to the error colour and says so as `role=alert` (tapping again tries again); Busy and Offline are `aria-disabled`, not `disabled`, so focus stays. Props: `book` (SocialBook), `testid` (`<testid>` button or link, `<testid>.error`).
import type { SocialBook } from '~/data/socialShapes'
import { useBookStore } from '~/stores/book'
import { useLibraryStore } from '~/stores/library'
import { wantState } from '~/utils/wantToRead'

const props = defineProps<{ book: SocialBook; testid: string }>()

const { t } = useI18n()
const library = useLibraryStore()
const books = useBookStore()
const online = useOnline()

const state = computed(() => wantState(props.book, library.entryForBook(props.book.id)))
const busy = ref(false)
const failed = ref(false)
// *Added to Want to read*, said once to a screen reader after the add landed.
const said = ref(false)
let hide: ReturnType<typeof setTimeout> | undefined
onBeforeUnmount(() => clearTimeout(hide))
// The control: the button, or (a component) the link, whose element is `$el`.
const control = ref<HTMLElement | { $el: HTMLElement } | null>(null)
// Offline, an add can wait only for a Book the device already holds (a page it has opened).
const known = () => {
  const held = books.page(props.book.id)?.book
  return held && 'id' in held ? held : null
}
const offline = computed(() => !online.value && !known())

async function add() {
  if (busy.value || offline.value) return
  busy.value = true
  failed.value = false
  const result = await library.addWantToRead(props.book.id, known())
  busy.value = false
  failed.value = 'error' in result && result.error !== 'already_in_library'
  if ('entry' in result) {
    said.value = true
    clearTimeout(hide)
    hide = setTimeout(() => (said.value = false), 2200)
    // The button is a link now: focus goes with it.
    await nextTick()
    const c = control.value
    ;(c && '$el' in c ? c.$el : c)?.focus()
  }
}
</script>

<template>
  <button
    v-if="state?.kind === 'add'"
    ref="control"
    type="button"
    class="icon-action"
    :class="failed ? 'text-error' : offline ? 'text-ink-faint' : 'text-accent-ink'"
    :aria-disabled="busy || offline"
    :aria-busy="busy"
    :data-testid="testid"
    @click="add"
  >
    <UiIcon
      name="bookmarkPlus"
      :size="18"
    />
    <span class="sr-only">{{ t('social.wantToRead.label', { title: book.title }) }}<template v-if="offline">. {{ t('common.offline') }}</template></span>
  </button>
  <BookLink
    v-else-if="state?.kind === 'have'"
    ref="control"
    :to="`/book/${book.id}`"
    class="icon-action text-ink-faint"
    :data-testid="testid"
    @press="books.prefetch(book.id, book)"
  >
    <UiIcon
      name="bookmark"
      :size="18"
      class="fill-current"
    />
    <span class="sr-only">{{ t('social.wantToRead.inLabel', { title: book.title, where: t(`social.state.${state.where}`) }) }}</span>
  </BookLink>
  <span
    v-if="failed && state?.kind === 'add'"
    class="sr-only"
    role="alert"
    :data-testid="`${testid}.error`"
  >{{ t('social.wantToRead.error') }}</span>
  <!-- Mounted from the start, so a screen reader announces what lands in it (a region that arrives with its text is skipped). -->
  <span
    class="sr-only"
    role="status"
    aria-live="polite"
  >{{ said ? t('social.wantToRead.added') : '' }}</span>
</template>
