<script setup lang="ts">
// The shared Book detail body: the hero cover/title/metadata, actions, About,
// Notes/Read together pair, Collections, reading log, History, sheets and reader
// host, in the page's current surface order and with no cosmetic change. The page
// supplies the chrome (top bar, back, title, edition address replacement); a sheet
// will supply its own header, calling the same openOptions/openCollections commands
// and listening to the same emitted anchors, title and key changes. The component
// renders as a fragment inside its host root so the DOM and the page's direct-child
// coordinate box stay the same.
import { computed, defineAsyncComponent, onBeforeUnmount, useTemplateRef, watch } from 'vue'
import { useBookDetailContent, type BookDetailAnchors } from '~/composables/useBookDetailContent'
// Direct, as this screen asked before own covers: only the Library's row and the reel go through `/cover` (docs/plans/owned-covers.md §5).
const coverHosts = { ...useCoverHosts(), proxy: false }

const props = withDefaults(
  defineProps<{
    /** The Book address key this body shows; an edition change replaces it through the host. */
    pageKey: string
    /** The `?with=` friend preselection, passed explicitly instead of read from the route. */
    withMember?: unknown
    /** Page content scrolls the document; a sheet will pass its own framing and scroll root. */
    frame: 'sheet' | 'page'
    scrollRoot?: HTMLElement | null
  }>(),
  { withMember: null, scrollRoot: null },
)
const emit = defineEmits<{
  replaceKey: [key: string]
  removed: []
  titleChange: [title: string | null]
  anchors: [anchors: BookDetailAnchors]
}>()

// Template refs stay owned here (the body template), passed to the shared setup.
const titleEl = useTemplateRef<HTMLElement>('titleEl')
const heroEl = useTemplateRef<HTMLElement>('heroEl')
const heroWas = useTemplateRef<HTMLElement>('heroWas')
const pageWas = useTemplateRef<HTMLElement>('pageWas')

// The lazy reader chunks, kept lazy in this component's template.
const ComicReader = defineAsyncComponent(() => import('~/components/comics/comic-shared').then((module) => module.default))
const CopySheet = defineAsyncComponent(() => import('~/components/ebooks/CopySheet.vue').then((module) => module.default))

const content = useBookDetailContent({
  pageKey: () => props.pageKey,
  withMember: () => props.withMember,
  frame: props.frame,
  scrollRoot: () => props.scrollRoot,
  replaceKey: (key) => emit('replaceKey', key),
  titleEl,
  heroEl,
  heroWas,
  pageWas,
})
const {
  t,
  books,
  library,
  reading,
  online,
  routeKey,
  key,
  page,
  viewed,
  book,
  entry,
  preview,
  heroBook,
  heroTitle,
  heroIdentity,
  identityOf,
  loading,
  coldCatalogue,
  arriving,
  catalogueId,
  latest,
  notFinished,
  since,
  description,
  backSummary,
  aboutLoading,
  aboutArriving,
  long,
  expanded,
  titleOpen,
  titleCut,
  toggleTitle,
  coverFallback,
  clothColor,
  coverFlipped,
  optionsOpen,
  withMember,
  ebooks,
  reader,
  ebook,
  comicLoaderTheme,
  comicWords,
  readFailed,
  updateOffered,
  recovering,
  updateAndRetry,
  comicOpening,
  comicReadFailed,
  openComicState,
  approximateOffer,
  approximateOpen,
  approximateStart,
  approximateJump,
  read,
  onComicSettled,
  closeComic,
  readerOpen,
  editionChanged,
  coverHosts,
} = content

// Host commands and reactive availability: one shared body, no second store.
defineExpose({
  hasBook: content.hasBook,
  loading: content.loading,
  comicOpening: content.comicOpening,
  collectionsAvailable: content.collectionsAvailable,
  openOptions: content.openOptions,
  openCollections: content.openCollections,
})

/** The hero anchors a sheet/host measures; nulls once the body is gone. */
const anchors = computed<BookDetailAnchors>(() => ({
  hero: heroEl.value,
  cover: heroEl.value?.querySelector<HTMLElement>('[data-testid="book.cover"]') ?? null,
  title: titleEl.value,
}))
watch(anchors, (value) => emit('anchors', value), { immediate: true, flush: 'post' })
watch(heroTitle, (title) => emit('titleChange', title), { immediate: true })
onBeforeUnmount(() => {
  emit('anchors', { hero: null, cover: null, title: null })
  emit('titleChange', null)
})
</script>

<template>
    <UiAmbient :colors="heroBook?.coverColors ?? null" :cloth="coverFallback ? clothColor : null" />
    <!-- What comes after the first frame is said once, politely: the Book is on its way. -->
    <p class="sr-only" role="status" data-testid="book.loadingStatus">{{ loading ? t('book.loading') : '' }}</p>
    <!-- What the old edition was about, over the new text while a change of edition plays. -->
    <div ref="pageWas" class="pointer-events-none absolute inset-0" aria-hidden="true" inert />

    <section v-if="heroBook" ref="heroEl" class="relative flex flex-col items-center px-xl pt-sm text-center" data-flight="hero" data-testid="book.hero">
      <UiFlipCover
        data-testid="book.cover"
        :label="coverFlipped ? t('book.coverFront') : t('book.coverBack')"
        :flipped="coverFlipped"
        :flippable="Boolean(book)"
        @update:flipped="coverFlipped = $event"
      >
        <UiCover
          decorative
          tilt
          :title="heroBook.title"
          :authors="heroBook.authors"
          v-bind="coverImage(heroBook, 'xl', coverHosts)"
          :identity="heroIdentity"
          :thumbhash="heroBook.coverThumbhash"
          :colors="heroBook.coverColors"
          size="xl"
          glow
          eager
          priority
          @fallback="coverFallback = $event"
        />
        <template v-if="book" #back>
          <BookBackCover :book="book" :description="description" :flipped="coverFlipped" />
        </template>
        <template v-if="book" #description="{ id }">
          <p v-if="coverFlipped" :id="id" class="sr-only" role="status" data-testid="book.backSummary">{{ backSummary }}</p>
        </template>
      </UiFlipCover>
      <h1
        ref="titleEl"
        class="book-title mt-ml max-w-full text-headline text-balance wrap-anywhere"
        :class="[!titleOpen && 'line-clamp-3', (titleCut || titleOpen) && 'cursor-pointer']"
        :title="heroBook.title"
        data-testid="book.title"
        v-on="titleCut || titleOpen ? { click: toggleTitle } : {}"
      >
        {{ heroBook.title }}
      </h1>
      <!-- The author line, each linked author a link to her page, and the series line under it (#167). A preview that did
           not carry the authors (a work of a series) holds the line's place in a placeholder until the Book comes. -->
      <AuthorLine
        v-if="heroBook.authors.length || !loading"
        class="mt-xs max-w-full"
        :class="{ 'author-space': preview && !preview.authors.length, arrive: arriving && !preview?.authors.length }"
        :names="heroBook.authors"
        :book-id="catalogueId"
        :work-key="book?.openLibraryWorkKey"
        :author-keys="book?.authorKeys"
      />
      <span v-else class="line body-line mt-xs w-1/2" aria-hidden="true" data-testid="book.authorsLoading"><span class="skeleton wave w-full" :style="{ '--wave': 0.1 }" /></span>
      <BookHeroMetadata
        :key="viewed ? identityOf(viewed) : key"
        :page-key="key"
        :book="book"
        :entry="entry"
        :preview="viewed ? null : preview"
      />
      <!-- The old edition, over the new one while a change of edition plays. -->
      <div ref="heroWas" class="pointer-events-none absolute inset-0" data-edition-was aria-hidden="true" inert />
    </section>

    <!-- Nothing known of the Book yet (a link, a reload, a work no list described): the hero's shape in placeholders. The
         box at the cover's place is where a cover flying in lands and waits for the hero (composables/useBookFlight.ts). -->
    <div v-else-if="loading" class="relative flex flex-col items-center px-xl pt-sm text-center" data-testid="book.loading">
      <span class="placeholder relative rounded-cover-lg bg-fill" aria-hidden="true" data-flight-stand-in />
      <!-- The page's one heading while the title is not known: the title's place, read as what is happening. -->
      <h1 class="line headline-line relative mt-ml w-2/3" data-testid="book.loadingTitle">
        <span class="sr-only">{{ t('book.loading') }}</span>
        <span class="skeleton wave w-full" aria-hidden="true" :style="{ '--wave': 0.1 }" />
      </h1>
      <!-- Two lines split the difference between a short title and the three-line clamp. -->
      <span class="line headline-line w-1/2" aria-hidden="true"><span class="skeleton wave w-full" :style="{ '--wave': 0.15 }" /></span>
      <span class="line body-line mt-xs w-1/2" aria-hidden="true"><span class="skeleton wave w-full" :style="{ '--wave': 0.2 }" /></span>
      <span v-if="coldCatalogue" class="line caption-line mt-xs w-1/3" aria-hidden="true"><span class="skeleton wave w-full" :style="{ '--wave': 0.25 }" /></span>
      <span v-if="coldCatalogue" class="mt-ms h-(--size-button-sm) w-1/3 skeleton wave rounded-pill" aria-hidden="true" :style="{ '--wave': 0.3 }" />
      <span class="line meta-line mt-ms w-2/3" aria-hidden="true"><span class="skeleton wave w-full" :style="{ '--wave': 0.35 }" /></span>
    </div>

    <div v-if="book" class="relative px-ml" :class="{ 'fade-in': arriving }" data-testid="book.actions">
      <!-- The Book's state (D's status line), then the one action it asks for. -->
      <p
        v-if="entry"
        class="mt-ms mb-md flex min-h-(--size-star) flex-wrap items-center justify-center gap-sm text-caption"
        data-testid="book.state"
      >
        <span v-if="entry.status === 'reading'" class="lamp" aria-hidden="true" />
        <UiStars v-if="entry.status === 'finished' && latest?.rating" :quarters="latest.rating" size="md" data-testid="book.rating" />
        <UiIcon v-if="notFinished" name="slash" :size="14" class="text-ink-faint" />
        <span data-testid="book.status">{{ notFinished ? t('status.notFinished') : t(`status.${entry.status}`) }}</span>
        <span class="dot text-ink-ghost" aria-hidden="true" />
        <span class="figures text-meta text-ink-faint" data-testid="book.since">{{ since }}</span>
      </p>
      <p v-else class="mt-ms mb-md text-center text-caption text-ink-faint" data-testid="book.notInLibrary">
        {{ t('book.notInLibrary') }}
      </p>
      <BookProgress v-if="entry?.status === 'reading'" :entry="entry" />

      <UiButton v-if="!entry" block :offline="addOffline" data-testid="book.add" @click="library.openAdd(book)">
        <UiIcon name="plus" :size="18" bold />{{ t('book.add') }}
      </UiButton>
      <!-- With the ebook here, reading it is the action; Start reading or Update progress steps back under it. -->
      <template v-else-if="ebook && (entry.status === 'want_to_read' || entry.status === 'reading')">
        <UiButton block data-testid="book.read" @click="read(entry)">
          <UiIcon name="read" :size="18" />{{ t('book.read') }}
        </UiButton>
        <UiButton v-if="entry.status === 'want_to_read'" class="mt-sm" tone="quiet" block data-testid="book.start" @click="reading.openStart(entry)">
          <UiIcon name="arrow" :size="18" />{{ t('book.start') }}
        </UiButton>
        <UiButton v-else class="mt-sm" tone="quiet" block data-testid="book.updateProgress" @click="reading.openProgress(entry)">
          <UiIcon name="bookmark" :size="18" />{{ t('book.progress.update') }}
        </UiButton>
      </template>
      <UiButton v-else-if="entry.status === 'want_to_read'" block data-testid="book.start" @click="reading.openStart(entry)">
        <UiIcon name="arrow" :size="18" bold />{{ t('book.start') }}
      </UiButton>
      <!-- Being read: moving the bookmark is the action. Finish and DNF wait in its sheet. -->
      <UiButton v-else-if="entry.status === 'reading'" block data-testid="book.updateProgress" @click="reading.openProgress(entry)">
        <UiIcon name="bookmark" :size="18" bold />{{ t('book.progress.update') }}
      </UiButton>
      <!-- Closed: the next read starts a new session; the earlier ones stay. Alone in its state (Read now is only on Want to read and Reading), so it is the filled one. -->
      <UiButton
        v-else
        block
        :data-testid="notFinished ? 'book.startAgain' : 'book.readAgain'"
        @click="reading.openStart(entry)"
      >
        <UiIcon name="repeat" :size="18" />{{ notFinished ? t('book.startAgain') : t('book.readAgain') }}
      </UiButton>
      <!-- Its ebook on this device, when one is linked (#131); a finished or abandoned Book opens in the reader from here. -->
      <BookEbook v-if="entry" :entry="entry" :read="Boolean(ebook) && entry.status !== 'want_to_read' && entry.status !== 'reading'" @read="read(entry)" />
      <!-- The reader's code could not be brought in (docs/perf/bundle.md F6): say so, where a tap used to do nothing. -->
      <p v-if="readFailed" class="mt-sm text-center text-caption text-error" role="alert" data-testid="book.readFailed">{{ t('book.readFailed') }}</p>
      <UiButton v-if="readFailed && updateOffered" class="mt-sm" tone="secondary" size="md" :disabled="recovering" data-testid="book.readFailedUpdate" @click="updateAndRetry">
        {{ recovering ? t('common.updating') : t('common.updateAndRetry') }}
      </UiButton>
    </div>
    <!-- Her state and the one action it asks for come with the Book: in the shape of the commonest (a Book not in her Library:
         its line and a full-width button), so the page under them does not move when they do. -->
    <div v-else-if="loading" class="relative px-ml" aria-hidden="true" data-testid="book.actionsLoading">
      <span class="line caption-line mt-ms mb-md mx-auto w-1/3"><span class="skeleton wave w-full" :style="{ '--wave': 0.4 }" /></span>
      <span class="skeleton wave block h-(--size-button) w-full rounded-pill" :style="{ '--wave': 0.5 }" />
    </div>

    <!-- What the Book is about, and — under its text, inside the same section — the metadata block (the year the work was
         first published, which edition this is, its format, its pages and its links; components/book/Meta.vue, and the settled
         mock docs/prototypes/book-detail/m5.html). The action, About and the pair after them are three sections with room
         between them: 48 above About, 32 above the pair. -->
    <section v-if="description" class="relative px-ml pt-xxl" :class="{ arrive: aboutArriving }" data-testid="book.about">
      <h2 class="eyebrow mb-ms">{{ t('book.about') }}</h2>
      <p class="text-subhead whitespace-pre-line text-ink-muted wrap-anywhere" :class="long && !expanded && 'clamped'" data-testid="book.description">
        {{ description }}
      </p>
      <button
        v-if="long && !expanded"
        type="button"
        class="-ml-sm min-h-(--size-touch) px-sm text-subhead font-medium text-ink"
        data-testid="book.more"
        @click="expanded = true"
      >
        {{ t('book.more') }}
      </button>
      <!-- 16 under the text, or under More's own 44 px box when the button is there (the mock measures the same gap either way). -->
      <BookMeta v-if="book" class="mt-md" :book="book" :entry="entry" />
    </section>
    <section v-else-if="aboutLoading" class="relative px-ml pt-xxl" data-testid="book.aboutLoading">
      <span class="line eyebrow-line mb-ms w-1/4" aria-hidden="true"><span class="skeleton wave w-full" :style="{ '--wave': 0.6 }" /></span>
      <div class="description-space" aria-hidden="true">
        <span v-for="i in 4" :key="i" class="line subhead-line" :class="i === 4 ? 'w-2/3' : 'w-full'"><span class="skeleton wave w-full" :style="{ '--wave': 0.6 + i * 0.1 }" /></span>
      </div>
      <BookMeta v-if="book" class="mt-md" :book="book" :entry="entry" />
    </section>
    <!-- A Book with no description (a Catalogue row the check has not written yet) has no About to head, and still has an
         edition to name: the block stands alone, 12 under the action, where the quiet "This edition:" line used to (the
         mock's panel C, `.cardmeta.alone`). -->
    <BookMeta v-else-if="book" class="relative px-ml mt-ms" :book="book" :entry="entry" />

    <!-- V4 (docs/plans/book-actions.md; docs/parity.md, the Book page's layout): *Notes* and *Read together* are the pair directly under the About text and
         above the reading log — one box with two ways in (components/book/ActionPair.vue owns the fill, the radius, the hairline edge and the hairline
         between its rows), in the order the mock draws them: what she and her friends wrote on the Book first (components/notes/BookSection.vue, or the
         plain row of components/notes/BookButton.vue), then with whom to read it (components/together/BookRow.vue). Each is one link (or, without a read,
         one press that opens the setup sheet) in the same language: the icon, the label, one line of what it says, the chevron. Both carry the same
         `v-if="book"` the group does, so a Book that is not known yet draws no box and no row. -->
    <BookActionPair v-if="book">
      <NotesBookSection v-if="book" :book="book" />
      <TogetherBookRow v-if="book" :book="book" :entry="entry" :with-member="withMember" />
    </BookActionPair>

    <BookProgressLog v-if="entry?.status === 'reading'" :entry="entry" />
    <CollectionsBookRow v-if="book" :book="book" :entry="entry" :book-key="key" />

    <BookHistory v-if="entry" :entry="entry" />
    <BookEditSessionSheet />
    <BookOptionsSheet v-if="book" v-model:open="optionsOpen" :entry="entry" :shown="book" :page="routeKey" @removed="emit('removed')" />
    <component :is="CopySheet" v-if="ebooks.copyQuestion" />
    <BookEditionSheet @changed="editionChanged" />
    <!-- The reader, loaded on its first opening (the engine is its own chunk). -->
    <LazyReader v-if="readerOpen && entry && ebook && !isComicFile(ebook)" :entry="entry" :record="ebook" :hero="heroEl" @closed="reader.close()" />
    <Teleport to="body">
      <div v-if="comicOpening" class="comic-opening bg-surface text-ink" :data-room="reader.settings.comicTheme" :data-theme="comicLoaderTheme" role="status" aria-busy="true" data-testid="book.comicOpening">
        <UiSpinner :size="28" />
        <span>{{ t('comics.preparing') }}</span>
      </div>
    </Teleport>
    <p v-if="comicReadFailed" class="mt-sm text-center text-caption text-error" role="alert" data-testid="book.comicReadFailed">{{ t(comicErrorKey(comicReadFailed)) }}</p>
    <component
      :is="ComicReader"
      v-if="openComicState && !approximateOffer"
      :key="openComicState.record.id"
      :source="openComicState.document"
      :title="openComicState.record.metadata.title ?? entry?.book.title"
      :initial-page="openComicState.initialPage"
      :initial-offset-fraction="openComicState.initialOffsetFraction"
      :initial-rotation="openComicState.layout?.rotation ?? 0"
      :mode="openComicState.layout?.mode"
      :direction="openComicState.layout?.direction ?? null"
      :cover-offset="openComicState.layout?.coverOffset ?? null"
      :pairing="openComicState.layout?.pairing ?? null"
      :words="comicWords"
      :theme="reader.settings.comicTheme"
      :keep-awake="reader.settings.keepAwake"
      @settled="onComicSettled"
      @theme-change="reader.settings.comicTheme = $event"
      @keep-awake-change="reader.settings.keepAwake = $event"
      @close="closeComic('close')"
    />
    <UiSheet v-model:open="approximateOpen" :title="t('bookEbook.approxTitle')" testid="book.approxResume">
      <div v-if="approximateOffer" class="flex flex-col gap-md px-xs pt-xs pb-lg">
        <p class="text-subhead text-ink-muted" data-testid="book.approxText">
          {{ t('bookEbook.approxText', { page: approximateOffer.page + 1, count: approximateOffer.count }) }}
        </p>
        <UiButton tone="secondary" block data-testid="book.approxJump" @click="approximateJump">
          {{ t('bookEbook.approxJump', { page: approximateOffer.page + 1 }) }}
        </UiButton>
        <UiButton tone="quiet" block data-testid="book.approxStart" @click="approximateStart">
          {{ t('bookEbook.approxStart') }}
        </UiButton>
      </div>
    </UiSheet>

    <!-- In your friends (social v2a, §1.5): the people she follows who have this Book, under its description and right above More from the author. -->
    <BookReaders v-if="book" :book="book" />

    <BookMoreFromAuthor v-if="book" :book="book" :book-key="key" />

    <div v-if="!book && !loading" class="relative px-ml pt-xxl text-center" data-testid="book.missing">
      <p class="book-title text-headline">{{ t(page?.phase === 'error' ? 'book.errorTitle' : 'book.missingTitle') }}</p>
      <p class="mt-sm text-subhead text-ink-muted">{{ t(page?.phase === 'error' ? 'book.error' : 'book.missing') }}</p>
      <div class="mt-lg flex justify-center">
        <UiButton v-if="page?.phase === 'error'" tone="secondary" size="md" data-testid="book.retry" @click="books.load(key)">
          {{ t('book.retry') }}
        </UiButton>
      </div>
    </div>
</template>

<style scoped>
.comic-opening {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  background: var(--color-surface);
  color: var(--color-ink);
}
.comic-opening[data-room='black'] {
  --color-surface: #000;
  background: #000;
}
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
.author-space {
  min-height: var(--text-body--line-height);
}
/* Four visible placeholder lines; room for the five-line clamp and More's touch target. */
.description-space {
  min-height: calc(5 * var(--text-subhead--line-height) + var(--size-touch));
}
.clamped {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 5;
}

.placeholder {
  width: var(--size-cover-xl);
  aspect-ratio: 2 / 3;
}

/* A placeholder line at the height of the text it stands for (as the author page's). */
.line {
  display: flex;
  align-items: center;
}
.line > * {
  height: 62%;
}
.headline-line {
  height: var(--text-headline--line-height);
}
.body-line {
  height: var(--text-body--line-height);
}
.subhead-line {
  height: var(--text-subhead--line-height);
}
.caption-line {
  height: var(--text-caption--line-height);
}
.meta-line {
  height: var(--text-meta--line-height);
}
@media (width <= 26rem) {
  .meta-line:lang(de) {
    height: calc(2 * var(--text-meta--line-height));
  }
}
.eyebrow-line {
  height: var(--text-eyebrow--line-height);
}
</style>
