<script setup lang="ts">
// The Book detail body's reading card (components/book/DetailBody.vue): the state
// line (status, since, rating or DNF), the compact reading progress meter
// (components/book/Progress.vue over one shared useReadingDays view, the sheet
// keeping its figures and chart in the lower log), the one action the Book asks
// for — Add to Library, Start reading, Update progress, Read now with the action
// beneath it, Read again or Start again — and its ebook line. **The action area
// holds the reading actions and nothing else** (V4, docs/plans/book-actions.md):
// Notes and Read together are the pair under About (components/book/DetailBody.vue).
// The loading skeleton keeps the shape of a Book not in her Library.
//
// Domain stores stay with their domain: the Library for Add, Reading for Start,
// Update and Read again, Ebooks through the ebook prop and components/book/Ebook.vue.
// The reader itself lives in DetailBody's host (it needs the reader store and
// comic lifecycle): Read and the ebook line ask for it through the `read` event,
// and the chunk recovery state comes from the body through props/events.
import type { Book, BookSnapshot } from '~/data/books'
import { isNotFinished, type LibraryEntry } from '~/data/library'
import type { LocalFile } from '~/stores/ebooks'
import { useLibraryStore } from '~/stores/library'
import { useReadingStore } from '~/stores/reading'
import type { ReadingDays } from '~/composables/useReadingDays'

const props = withDefaults(
  defineProps<{
    /** The Book shown, or null while it is still loading or missing. */
    book: Book | BookSnapshot | null
    /** Her Library entry, or null when the Book is not in her Library. */
    entry: LibraryEntry | null
    /** The Book is still being read: show the action skeleton when there is no Book yet. */
    loading: boolean
    /** The Book arrived: its action area fades in. */
    arriving: boolean
    /** Its ebook on this device, when one is linked. */
    ebook?: LocalFile | null
    /** The reader's code could not be brought in. */
    readFailed: boolean
    /** An update-and-retry is offered for that failure. */
    updateOffered: boolean
    /** The update is being brought in. */
    recovering: boolean
    /** The one reading-days view of the active read, shared with the log. */
    view: ReadingDays
    /** Page keeps its current layout; sheet draws the Cover light reading card. */
    frame?: 'sheet' | 'page'
  }>(),
  { ebook: null, frame: 'page' },
)

const emit = defineEmits<{
  /** Read the Book now: the body opens its reader or comic host. */
  read: [entry: LibraryEntry]
  /** Update the app and try the reader chunk again. */
  updateAndRetry: []
}>()

const { t, locale } = useI18n()
const library = useLibraryStore()
const reading = useReadingStore()
const online = useOnline()
const { formatDay, dayOfRead } = useDays()

// Starting, finishing, DNF and reading again work offline too: they wait to
// sync (#93). Adding does for a Book from the Catalogue; a search result (its
// Cover still to resolve) or a Manual book says "Offline" instead (#15).
const addOffline = computed(() => !online.value && !(props.book && 'id' in props.book && props.book.source !== 'manual'))

const latest = computed(() => props.entry?.latestSession ?? null)
/** Finished because the read was given up, not because the book was done. */
const notFinished = computed(() => (props.entry ? isNotFinished(props.entry) : false))
/** When the state began: added, started (and which day of the read today is), finished. */
const since = computed(() => {
  const e = props.entry
  if (!e) return ''
  if (e.status === 'reading' && latest.value?.startedOn) {
    const date = formatDay(latest.value.startedOn)
    if (props.frame === 'sheet') return t('profile.days.since', { date })
    return t('book.since', { date, day: dayOfRead(latest.value.startedOn) })
  }
  if (e.status === 'finished' && latest.value?.endedOn) return formatDay(latest.value.endedOn)
  return t('book.addedOn', { date: t('common.dayMonth', dateParts(new Date(e.addedAt), locale.value)) })
})

function add() {
  if (props.book) library.openAdd(props.book)
}

function readNow() {
  if (props.entry) emit('read', props.entry)
}

function start() {
  if (props.entry) reading.openStart(props.entry)
}

function updateProgress() {
  if (props.entry) reading.openProgress(props.entry)
}
</script>

<template>
  <div
    v-if="book"
    class="relative px-ml"
    :class="[{ 'fade-in': arriving }, frame === 'sheet' && 'sheet-card sheet-reading-card']"
    data-testid="book.actions"
  >
    <!-- The Book's state (D's status line), then the one action it asks for. -->
    <p
      v-if="entry"
      class="flex min-h-(--size-star) flex-wrap items-center justify-center gap-sm text-caption"
      :class="frame === 'sheet' ? 'sheet-state' : 'mt-ms mb-md'"
      data-testid="book.state"
    >
      <span
        v-if="entry.status === 'reading'"
        class="lamp"
        aria-hidden="true"
      />
      <UiStars
        v-if="entry.status === 'finished' && latest?.rating"
        :quarters="latest.rating"
        size="md"
        data-testid="book.rating"
      />
      <UiIcon
        v-if="notFinished"
        name="slash"
        :size="14"
        class="text-ink-faint"
      />
      <span data-testid="book.status">{{ notFinished ? t('status.notFinished') : t(`status.${entry.status}`) }}</span>
      <span
        class="dot text-ink-ghost"
        aria-hidden="true"
      />
      <span
        :class="frame === 'sheet' ? 'text-caption text-ink-muted' : 'figures text-meta text-ink-faint'"
        data-testid="book.since"
      >{{ since }}</span>
    </p>
    <p
      v-else
      class="text-center text-caption text-ink-faint"
      :class="frame === 'sheet' ? 'sheet-state' : 'mt-ms mb-md'"
      data-testid="book.notInLibrary"
    >
      {{ t('book.notInLibrary') }}
    </p>
    <template v-if="frame === 'page'">
      <BookProgress
        v-if="entry?.status === 'reading'"
        :entry="entry"
        :view="view"
      />
    </template>
    <BookProgress
      v-else-if="entry?.status === 'reading'"
      :entry="entry"
      :view="view"
      :frame="frame"
    />

    <UiButton
      v-if="!entry"
      block
      :offline="addOffline"
      :class="frame === 'sheet' && 'sheet-primary'"
      data-testid="book.add"
      @click="add"
    >
      <UiIcon
        name="plus"
        :size="18"
        bold
      />{{ t('book.add') }}
    </UiButton>
    <!-- With the ebook here, reading it is the action; Start reading or Update progress steps back under it. -->
    <template v-else-if="ebook && (entry.status === 'want_to_read' || entry.status === 'reading')">
      <UiButton
        block
        :class="frame === 'sheet' && 'sheet-primary'"
        data-testid="book.read"
        @click="readNow"
      >
        <UiIcon
          name="read"
          :size="18"
        />{{ t('book.read') }}
      </UiButton>
      <UiButton
        v-if="entry.status === 'want_to_read'"
        class="mt-sm"
        :class="frame === 'sheet' && 'sheet-quiet'"
        tone="quiet"
        block
        data-testid="book.start"
        @click="start"
      >
        <UiIcon
          name="arrow"
          :size="18"
        />{{ t('book.start') }}
      </UiButton>
      <UiButton
        v-else
        class="mt-sm"
        :class="frame === 'sheet' && 'sheet-quiet'"
        tone="quiet"
        block
        data-testid="book.updateProgress"
        @click="updateProgress"
      >
        <UiIcon
          name="bookmark"
          :size="18"
        />{{ t('book.progress.update') }}
      </UiButton>
    </template>
    <UiButton
      v-else-if="entry.status === 'want_to_read'"
      block
      :class="frame === 'sheet' && 'sheet-primary'"
      data-testid="book.start"
      @click="start"
    >
      <UiIcon
        name="arrow"
        :size="18"
        bold
      />{{ t('book.start') }}
    </UiButton>
    <!-- Being read: moving the bookmark is the action. Finish and DNF wait in its sheet. -->
    <UiButton
      v-else-if="entry.status === 'reading'"
      block
      :class="frame === 'sheet' && 'sheet-primary'"
      data-testid="book.updateProgress"
      @click="updateProgress"
    >
      <UiIcon
        name="bookmark"
        :size="18"
        bold
      />{{ t('book.progress.update') }}
    </UiButton>
    <!-- Closed: the next read starts a new session; the earlier ones stay. Alone in its state (Read now is only on Want to read and Reading), so it is the filled one. -->
    <UiButton
      v-else
      block
      :class="frame === 'sheet' && 'sheet-primary'"
      :data-testid="notFinished ? 'book.startAgain' : 'book.readAgain'"
      @click="start"
    >
      <UiIcon
        name="repeat"
        :size="18"
      />{{ notFinished ? t('book.startAgain') : t('book.readAgain') }}
    </UiButton>
    <!-- Its ebook on this device, when one is linked (#131); a finished or abandoned Book opens in the reader from here. -->
    <BookEbook
      v-if="entry"
      :entry="entry"
      :read="Boolean(ebook) && entry.status !== 'want_to_read' && entry.status !== 'reading'"
      :frame="frame"
      @read="readNow"
    />
    <!-- The reader's code could not be brought in (docs/perf/bundle.md F6): say so, where a tap used to do nothing. -->
    <p
      v-if="readFailed"
      class="mt-sm text-center text-caption text-error"
      role="alert"
      data-testid="book.readFailed"
    >
      {{ t('book.readFailed') }}
    </p>
    <UiButton
      v-if="readFailed && updateOffered"
      class="mt-sm"
      tone="secondary"
      size="md"
      :disabled="recovering"
      data-testid="book.readFailedUpdate"
      @click="emit('updateAndRetry')"
    >
      {{ recovering ? t('common.updating') : t('common.updateAndRetry') }}
    </UiButton>
  </div>
  <!-- Her state and the one action it asks for come with the Book: in the shape of the commonest (a Book not in her Library:
       its line and a full-width button), so the page under them does not move when they do. -->
  <div
    v-else-if="loading"
    class="relative px-ml"
    :class="frame === 'sheet' && 'sheet-card sheet-reading-card'"
    aria-hidden="true"
    data-testid="book.actionsLoading"
  >
    <span class="line caption-line mt-ms mb-md mx-auto w-1/3"><span
      class="skeleton wave w-full"
      :style="{ '--wave': 0.4 }"
    /></span>
    <span
      class="skeleton wave block h-(--size-button) w-full rounded-pill"
      :style="{ '--wave': 0.5 }"
    />
  </div>
</template>

<style scoped>
.dot {
  width: var(--spacing-xxs);
  height: var(--spacing-xxs);
  border-radius: var(--radius-pill);
  background: currentColor;
}

/* D's reading lamp: the lit dot of a Book that is being read. */
.lamp {
  width: var(--spacing-sm);
  height: var(--spacing-sm);
  border-radius: var(--radius-pill);
  background: var(--color-accent);
  box-shadow: 0 0 var(--spacing-ms) var(--spacing-xxs) color-mix(in srgb, var(--color-accent) 50%, transparent);
}

.fade-in {
  animation: page-fade-in var(--duration-standard) var(--ease-standard) both;
}

/* A placeholder line at the height of the text it stands for (as the author page's). */
.line {
  display: flex;
  align-items: center;
}

.line > * {
  height: 62%;
}

.caption-line {
  height: var(--text-caption--line-height);
}

/* Cover light (sheet frame only): the reading card is the raised, lit card at the top of the content. */
.sheet-card.sheet-reading-card {
  margin: var(--spacing-md) var(--spacing-ml) 0;
  padding: var(--spacing-sheet-card-top) var(--spacing-md) var(--spacing-inset);
  border-radius: var(--radius-xl);
  background: linear-gradient(
    150deg,
    color-mix(in srgb, var(--color-accent) 12%, var(--color-surface-raised)),
    color-mix(in srgb, var(--color-accent) 4%, var(--color-surface-raised))
  );
  box-shadow:
    var(--shadow-raised),
    inset 0 0 0 var(--stroke-hairline) color-mix(in srgb, var(--color-accent) 20%, var(--color-hairline-strong));
}
.sheet-reading-card .sheet-state {
  margin: 0 0 var(--spacing-md);
}
.sheet-reading-card .sheet-primary,
.sheet-reading-card .sheet-quiet {
  min-height: var(--size-row);
  height: auto;
}
/* Cover light's true amber primary in the sheet (the one lit action); the token keeps its ink legible in every room. */
.sheet-reading-card .sheet-primary {
  background-color: var(--color-accent);
  color: var(--color-on-accent);
  box-shadow: var(--shadow-button);
}
.sheet-reading-card .sheet-quiet {
  background-color: var(--color-fill);
  font-size: var(--text-body);
  line-height: var(--text-body--line-height);
}
</style>
