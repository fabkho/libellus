<script setup lang="ts">
// The shared Book detail body: the hero cover/title/metadata, actions, About, Notes/Read together pair, Collections, reading log, History, sheets and reader host. The page supplies the chrome
// (top bar, back, title, edition address replacement); the sheet calls the same commands from its fixed controls. It renders as a fragment so the page's direct-child coordinate box stays the
// same.
import { computed, defineAsyncComponent, onBeforeUnmount, ref, useSlots, useTemplateRef, watch, type ComponentPublicInstance, type Ref } from 'vue'
import { sheetLightOf, type BookSheetLight } from '~/utils/bookSheetCompact'
import { coverImage } from '~/utils/coverRef'
import { parseBookKey } from '~/data/books'
import { useBookDetailContent, type BookDetailAnchors } from '~/composables/useBookDetailContent'
import type { ShelfVolumeData, ShelfVolumeHero } from '~/composables/useShelfBookFlight'
import BookDetailVolume from '~/components/book/DetailVolume.vue'
import { useSheetCoverFit } from './bookSheetCoverFit'
import { useCoverHandoff } from './bookSheetCoverHandoff'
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
    /** Whether a layer above this host is still shown (a sheet host passes its own above-layer predicate). */
    layersAbove?: Readonly<Ref<boolean>>
    /** The live 3D hero volume of the Book sheet (M2 flight); null keeps the default 2D flip cover. */
    volume?: ShelfVolumeHero | null
    /** A returned Book sheet restores the expanded About before its scroll is applied. */
    restoreAboutExpanded?: boolean
    /** The Book replaced a paged neighbour whose cover was already on screen: hold its copy until this hero's cover is ready. */
    coverInstant?: boolean
    /** The artwork ratio the tapped list cover already showed, so the hero starts at that frame before its own image loads. */
    coverRatio?: number | null
    /** The peek artwork and glow moved over this body until its own cover is accepted and decoded. */
    coverHandoff?: HTMLElement | null
  }>(),
  { withMember: null, scrollRoot: null, layersAbove: undefined, volume: null, restoreAboutExpanded: false, coverInstant: false, coverRatio: null, coverHandoff: null },
)
const emit = defineEmits<{
  replaceKey: [key: string]
  removed: []
  titleChange: [title: string | null]
  anchors: [anchors: BookDetailAnchors]
  /** The cover-derived Cover light tones for the sheet shell (null when no hero is known). */
  coverLight: [light: BookSheetLight | null]
  /** A controlled 3D hero changed its face (tap, arrow key, drag settle). */
  volumeFace: [face: 'front' | 'back']
  /** The hero's own cover (or cloth) is painted and can take over from a held handoff copy. */
  coverReady: []
}>()

/** Page title is the page h1; in the sheet the dialog heading leads and this is subordinate. */
const headingTag = computed(() => (props.frame === 'sheet' ? 'h2' : 'h1'))
// Template refs stay owned here (the body template), passed to the shared setup.
const titleEl = useTemplateRef<HTMLElement>('titleEl')
const heroEl = useTemplateRef<HTMLElement>('heroEl')
const heroWas = useTemplateRef<HTMLElement>('heroWas')
const pageWas = useTemplateRef<HTMLElement>('pageWas')

// The ambient light and the About section are explicit refs for the edition
// change (composables/useEditionChange.ts): no direct-sibling queries.
const ambient = useTemplateRef<ComponentPublicInstance>('ambient')
const ambientEl = computed(() => (ambient.value?.$el as HTMLElement | null | undefined) ?? null)
const detailAbout = useTemplateRef<{ about: HTMLElement | null }>('detailAbout')
const aboutEl = computed(() => detailAbout.value?.about ?? null)
const aboutExpanded = ref(false)

// The lazy copy sheet, kept lazy in this component's template.
const CopySheet = defineAsyncComponent(() => import('~/components/ebooks/CopySheet.vue').then((module) => module.default))

const content = useBookDetailContent({
  pageKey: () => props.pageKey,
  withMember: () => props.withMember,
  frame: props.frame,
  scrollRoot: () => props.scrollRoot,
  layersAbove: props.layersAbove,
  replaceKey: (key) => emit('replaceKey', key),
  titleEl,
  heroEl,
  heroWas,
  pageWas,
  ambientEl,
  aboutEl,
})
const {
  t,
  books,
  routeKey,
  key,
  page,
  viewed,
  book,
  entry,
  readingDays,
  heroBook,
  heroTitle,
  heroIdentity,
  identityOf,
  loading,
  coldCatalogue,
  arriving,
  catalogueId,
  description,
  backSummary,
  aboutLoading,
  aboutArriving,
  titleOpen,
  titleCut,
  toggleTitle,
  coverFallback,
  clothColor,
  coverFlipped,
  optionsOpen,
  ebooks,
  reader,
  ebook,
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
} = content

// The shared content hands over the preview value (a Book's one-shot preview
// for the first frame); the body wraps it in a computed ref so the hero cover
// slot binding (`preview: preview.value`) and the template both read it.
const preview = computed(() => content.preview)

const heroCoverEl = useTemplateRef<HTMLElement>('heroCoverEl')
const sourceKey = computed(() => (coverFallback.value || !heroBook.value ? null : `${heroIdentity.value}\0${heroBook.value.coverUrl ?? ''}`))
const { coverFitStyle, onCoverLoad: applyCoverLoad } = useSheetCoverFit(() => sourceKey.value, heroCoverEl, () => props.coverRatio ?? null)
const coverHandoffHost = useTemplateRef<HTMLElement>('coverHandoffHost')
/** A paged-in body holds the peek artwork and glow until UiCover's own foreground candidate is accepted and decoded. */
const { settled: coverHandoffSettled, notify: notifyCoverHandoff } = useCoverHandoff({
  root: heroCoverEl,
  source: () => sourceKey.value,
  fallback: () => coverFallback.value,
  active: () => Boolean(props.coverInstant && props.coverHandoff),
  onReady: () => emit('coverReady'),
})
const handoffActive = computed(() => Boolean(props.coverInstant && props.coverHandoff) && !coverHandoffSettled.value)
const handoffGlow = computed(() => Boolean(props.coverHandoff?.querySelector('.halo, .pool')))
watch([coverHandoffHost, () => props.coverHandoff, handoffActive], ([host, node, active]) => {
  if (!host) return
  host.replaceChildren()
  if (active && node) host.append(node)
}, { flush: 'post', immediate: true })
function onCoverLoad(event: Event) {
  applyCoverLoad(event)
  notifyCoverHandoff()
}
const slots = useSlots()
// Hero cover slot (Shared Book): a custom hero gets the Book/preview, identity, flip state and
// command, labels, width and description id; default stays the flip cover. Its wrapper is the
// untransformed measurement box (`book.cover`) even when the slot is filled.
const coverDescriptionId = useId()
const coverLabel = computed(() => (coverFlipped.value ? t('book.coverFront') : t('book.coverBack')))
const coverWidth = computed(() => (props.frame === 'sheet' ? 'var(--book-sheet-cover, var(--size-cover-xl))' : 'var(--book-page-cover, var(--size-cover-xl))'))
function flipCover() {
  if (book.value) coverFlipped.value = !coverFlipped.value
}
function setCoverFallback(value: boolean) {
  coverFallback.value = value
}
const coverSlotProps = computed(() => ({
  hero: heroBook.value,
  preview: preview.value,
  book: book.value,
  identity: heroIdentity.value,
  flipped: coverFlipped.value,
  flippable: Boolean(book.value),
  label: coverLabel.value,
  descriptionId: coverDescriptionId,
  flip: flipCover,
  fallback: coverFallback.value,
  setFallback: setCoverFallback,
  width: coverWidth.value,
}))
const customCover = computed(() => Boolean(slots.cover))
/** The cover colours that light the sheet; the Placeholder cloth does its own, so cover colours are not read then. */
const sheetColors = computed(() => (coverFallback.value ? null : (heroBook.value?.coverColors ?? null)))
/** Cover light atmosphere tones: the cover colours, else the Placeholder cloth, else none. */
const coverLight = computed<BookSheetLight | null>(() => sheetLightOf(sheetColors.value, heroBook.value ? clothColor.value : null))
watch(coverLight, (light) => emit('coverLight', light), { immediate: true })

/** The live volume and its flight clone share one copy/art/cloth reading of the hero Book. */
const volumeData = computed<ShelfVolumeData | null>(() => {
  const hero = heroBook.value
  if (!hero) return null
  const art = coverImage(hero, 'xl', coverHosts)
  const isbn13 = book.value?.isbn13 ?? null
  return {
    title: hero.title,
    author: hero.authors[0] ?? null,
    authors: hero.authors,
    description: description.value ?? null,
    isbn13,
    isbnLabel: isbn13 ? t('book.backSummaryIsbn', { isbn: isbn13 }) : null,
    coverSrc: art.src,
    coverSrcset: art.srcset,
    cloth: clothColor.value,
  }
})
const bookId = computed(() => {
  const loaded = book.value?.id
  if (loaded) return loaded
  // Until the catalogue read answers, a seeded preview (the verified row that opened it) still names the
  // Book: its route key is its id and the measured row's handle carries the same id.
  if (!preview.value) return null
  return parseBookKey(key.value)?.kind === 'catalogue' ? key.value : null
})

// Host commands and reactive availability: one shared body, no second store.
defineExpose({
  hasBook: content.hasBook,
  loading: content.loading,
  comicOpening: content.comicOpening,
  collectionsAvailable: content.collectionsAvailable,
  openOptions: content.openOptions,
  openCollections: content.openCollections,
  aboutExpanded,
  bookId,
  volumeData,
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
  emit('coverLight', null)
})
</script>

<template>
  <UiAmbient
    v-if="frame === 'page'"
    ref="ambient"
    :colors="sheetColors"
    :cloth="coverFallback ? clothColor : null"
  />
  <!-- What comes after the first frame is said once, politely: the Book is on its way. -->
  <p
    class="sr-only"
    role="status"
    data-testid="book.loadingStatus"
  >
    {{ loading ? t('book.loading') : '' }}
  </p>
  <!-- What the old edition was about, over the new text while a change of edition plays. -->
  <div
    ref="pageWas"
    class="pointer-events-none absolute inset-0"
    aria-hidden="true"
    inert
  />

  <section
    v-if="heroBook"
    ref="heroEl"
    class="relative flex flex-col items-center px-xl pt-sm text-center"
    :class="frame === 'sheet' && 'sheet-hero'"
    data-flight="hero"
    data-testid="book.hero"
    :data-cover-instant="handoffActive ? '' : undefined"
    :data-cover-handoff-plain="handoffActive && !handoffGlow ? '' : undefined"
  >
    <div
      ref="heroCoverEl"
      class="hero-cover relative"
      :class="frame === 'sheet' && 'sheet-cover-box'"
      :style="coverFitStyle"
      data-testid="book.cover"
      @load.capture="onCoverLoad"
    >
      <span
        v-if="frame === 'sheet'"
        class="pointer-events-none absolute inset-0"
        aria-hidden="true"
        data-testid="book.sheet.heroAnchor"
      />
      <slot
        name="cover"
        v-bind="coverSlotProps"
      >
        <BookDetailVolume
          v-if="volume && frame === 'sheet'"
          :title="heroBook.title"
          :author="heroBook.authors[0] ?? null"
          :authors="heroBook.authors"
          :description="description"
          :isbn13="book?.isbn13 ?? null"
          :cover-src="volumeData?.coverSrc"
          :cover-srcset="volumeData?.coverSrcset"
          :cloth="clothColor"
          :face="volume.face"
          :reduced="volume.reduced"
          @update:face="emit('volumeFace', $event)"
        />
        <UiFlipCover
          v-else
          data-testid="book.coverFlip"
          :width="coverWidth"
          :label="coverFlipped ? t('book.coverFront') : t('book.coverBack')"
          :flipped="coverFlipped"
          :flippable="Boolean(book)"
          @update:flipped="coverFlipped = $event"
        >
          <UiCover
            class="book-sheet-cover-art"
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
          <template
            v-if="book"
            #back
          >
            <BookBackCover
              :book="book"
              :description="description"
              :flipped="coverFlipped"
            />
          </template>
          <template
            v-if="book"
            #description="{ id }"
          >
            <p
              v-if="coverFlipped"
              :id="id"
              class="sr-only"
              role="status"
              data-testid="book.backSummary"
            >
              {{ backSummary }}
            </p>
          </template>
        </UiFlipCover>
      </slot>
      <div
        v-if="handoffActive"
        ref="coverHandoffHost"
        class="cover-handoff absolute inset-0"
        aria-hidden="true"
        data-cover-handoff
      />
      <!-- A custom hero still gets the accessible back summary and its id from the body; the default FlipCover draws its own. -->
      <p
        v-if="customCover && book && coverFlipped"
        :id="coverDescriptionId"
        class="sr-only"
        role="status"
        data-testid="book.backSummary"
      >
        {{ backSummary }}
      </p>
    </div>
    <component
      :is="headingTag"
      ref="titleEl"
      class="book-title mt-ml max-w-full text-headline text-balance wrap-anywhere"
      :class="[!titleOpen && 'line-clamp-3', (titleCut || titleOpen) && 'cursor-pointer', frame === 'sheet' && 'sheet-hero-title']"
      :title="heroBook.title"
      data-testid="book.title"
      v-on="titleCut || titleOpen ? { click: toggleTitle } : {}"
    >
      {{ heroBook.title }}
    </component>
    <!-- The end of the hero title: the sheet observes this sentinel against its body to compact the header only once the title cleared the bar. -->
    <span
      v-if="frame === 'sheet'"
      class="sheet-title-sentinel"
      aria-hidden="true"
      data-sheet-title-sentinel
    />
    <!-- The author line, each linked author a link to her page, and the series line under it (#167). A preview that did
           not carry the authors (a work of a series) holds the line's place in a placeholder until the Book comes. -->
    <AuthorLine
      v-if="heroBook.authors.length || !loading"
      class="mt-xs max-w-full"
      :frame="frame"
      :class="{ 'author-space': preview && !preview.authors.length, arrive: arriving && !preview?.authors.length }"
      :names="heroBook.authors"
      :book-id="catalogueId"
      :work-key="book?.openLibraryWorkKey"
      :author-keys="book?.authorKeys"
    />
    <span
      v-else
      class="line body-line mt-xs w-1/2"
      aria-hidden="true"
      data-testid="book.authorsLoading"
    ><span
      class="skeleton wave w-full"
      :style="{ '--wave': 0.1 }"
    /></span>
    <BookHeroMetadata
      :key="viewed ? identityOf(viewed) : key"
      :page-key="key"
      :book="book"
      :entry="entry"
      :preview="viewed ? null : preview"
      :frame="frame"
    />
    <!-- The old edition, over the new one while a change of edition plays. -->
    <div
      ref="heroWas"
      class="pointer-events-none absolute inset-0"
      data-edition-was
      aria-hidden="true"
      inert
    />
  </section>

  <!-- Nothing known of the Book yet (a link, a reload, a work no list described): the hero's shape in placeholders. The
         box at the cover's place is where a cover flying in lands and waits for the hero (composables/useBookFlight.ts). -->
  <div
    v-else-if="loading"
    class="relative flex flex-col items-center px-xl pt-sm text-center"
    :class="frame === 'sheet' && 'sheet-hero'"
    data-testid="book.loading"
  >
    <span
      class="placeholder relative rounded-cover-lg bg-fill"
      aria-hidden="true"
      data-flight-stand-in
    />
    <!-- The page's one heading while the title is not known: the title's place, read as what is happening. -->
    <component
      :is="headingTag"
      class="line headline-line relative mt-ml w-2/3"
      data-testid="book.loadingTitle"
    >
      <span class="sr-only">{{ t('book.loading') }}</span>
      <span
        class="skeleton wave w-full"
        aria-hidden="true"
        :style="{ '--wave': 0.1 }"
      />
    </component>
    <!-- Two lines split the difference between a short title and the three-line clamp. -->
    <span
      class="line headline-line w-1/2"
      aria-hidden="true"
    ><span
      class="skeleton wave w-full"
      :style="{ '--wave': 0.15 }"
    /></span>
    <span
      class="line body-line mt-xs w-1/2"
      aria-hidden="true"
    ><span
      class="skeleton wave w-full"
      :style="{ '--wave': 0.2 }"
    /></span>
    <span
      v-if="coldCatalogue"
      class="line caption-line mt-xs w-1/3"
      aria-hidden="true"
    ><span
      class="skeleton wave w-full"
      :style="{ '--wave': 0.25 }"
    /></span>
    <span
      v-if="coldCatalogue"
      class="mt-ms h-(--size-button-sm) w-1/3 skeleton wave rounded-pill"
      aria-hidden="true"
      :style="{ '--wave': 0.3 }"
    />
    <span
      class="line meta-line mt-ms w-2/3"
      aria-hidden="true"
    ><span
      class="skeleton wave w-full"
      :style="{ '--wave': 0.35 }"
    /></span>
  </div>

  <BookDetailActions
    :book="book"
    :entry="entry"
    :loading="loading"
    :arriving="arriving"
    :ebook="ebook"
    :read-failed="readFailed"
    :update-offered="updateOffered"
    :recovering="recovering"
    :view="readingDays"
    :frame="frame"
    @read="read"
    @update-and-retry="updateAndRetry"
  />

  <div :class="frame === 'sheet' ? 'book-sheet-page' : 'contents'">
    <BookDetailAbout
      ref="detailAbout"
      :book="book"
      :entry="entry"
      :description="description"
      :about-loading="aboutLoading"
      :about-arriving="aboutArriving"
      :book-key="key"
      :frame="frame"
      :restore-expanded="restoreAboutExpanded"
      @expanded="aboutExpanded = $event"
    />
    <!-- V4 (docs/plans/book-actions.md; docs/parity.md, the Book page's layout): *Notes* and *Read together* are the pair directly under the About text and
           above the reading log — one box with two ways in (components/book/ActionPair.vue owns the fill, the radius, the hairline edge and the hairline
           between its rows), in the order the mock draws them: what she and her friends wrote on the Book first (components/notes/BookSection.vue, or the
           plain row of components/notes/BookButton.vue), then with whom to read it (components/together/BookRow.vue). Each is one link (or, without a read,
           one press that opens the setup sheet) in the same language: the icon, the label, one line of what it says, the chevron. Both carry the same
           `v-if="book"` the group does, so a Book that is not known yet draws no box and no row. -->
    <BookActionPair v-if="book">
      <NotesBookSection
        v-if="book"
        :book="book"
      />
      <TogetherBookRow
        v-if="book"
        :book="book"
        :entry="entry"
        :with-member="withMember"
      />
    </BookActionPair>

    <BookDetailActivity :frame="frame">
      <template #log>
        <BookProgressLog
          v-if="entry?.status === 'reading'"
          :entry="entry"
          :view="readingDays"
          :frame="frame"
        />
      </template>
      <template #collections>
        <CollectionsBookRow
          v-if="book"
          :book="book"
          :entry="entry"
          :book-key="key"
          :frame="frame"
        />
      </template>
    </BookDetailActivity>

    <BookHistory
      v-if="entry"
      :entry="entry"
    />
    <BookEditSessionSheet />
    <BookOptionsSheet
      v-if="book"
      v-model:open="optionsOpen"
      :entry="entry"
      :shown="book"
      :page="routeKey"
      @removed="emit('removed')"
    />
    <component
      :is="CopySheet"
      v-if="ebooks.copyQuestion"
    />
    <BookEditionSheet @changed="editionChanged" />
    <!-- The reader host stays mounted (its approximate-resume sheet needs a closed→open transition); it loads the reader/comic chunks on first opening. -->
    <BookDetailReader
      v-model:approximate-open="approximateOpen"
      :entry="entry"
      :ebook="ebook"
      :reader-open="readerOpen"
      :hero="heroEl"
      :comic-opening="comicOpening"
      :comic-read-failed="comicReadFailed"
      :open-comic-state="openComicState"
      :approximate-offer="approximateOffer"
      @closed="reader.close()"
      @settled="onComicSettled"
      @close-comic="closeComic"
      @approximate-jump="approximateJump"
      @approximate-start="approximateStart"
    />

    <!-- In your friends (social v2a, §1.5): the people she follows who have this Book, under its description and right above More from the author. -->
    <BookReaders
      v-if="book"
      :book="book"
    />

    <BookMoreFromAuthor
      v-if="book"
      :book="book"
      :book-key="key"
    />
  </div>

  <div
    v-if="!book && !loading"
    class="relative px-ml pt-xxl text-center"
    data-testid="book.missing"
  >
    <p class="book-title text-headline">
      {{ t(page?.phase === 'error' ? 'book.errorTitle' : 'book.missingTitle') }}
    </p>
    <p class="mt-sm text-subhead text-ink-muted">
      {{ t(page?.phase === 'error' ? 'book.error' : 'book.missing') }}
    </p>
    <div class="mt-lg flex justify-center">
      <UiButton
        v-if="page?.phase === 'error'"
        tone="secondary"
        size="md"
        data-testid="book.retry"
        @click="books.load(key)"
      >
        {{ t('book.retry') }}
      </UiButton>
    </div>
  </div>
</template>

<style scoped>
.author-space {
  min-height: var(--text-body--line-height);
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
</style>

<style>
/* Shared by the live sheet and its inert neighbours. */
/* Cover light hero: the sheet narrows its larger frame, the page uses the same rule at the token width. */
/* The standalone Book page's flip cover uses the same fit rule as the sheet: keep the token slot height, take the
   artwork's width so tall covers are whole and wider ones keep the standard width and crop. */
.hero-cover {
  --book-page-cover-height: calc(var(--size-cover-xl) * 1.5);
  --book-page-cover: min(var(--size-cover-xl), calc(var(--book-page-cover-height) * var(--book-sheet-cover-ratio, 0.6666667)));
  width: var(--book-page-cover);
  height: var(--book-page-cover-height);
}
.hero-cover .book-sheet-cover-art,
.hero-cover .cover-handoff-art {
  width: 100%;
  height: 100%;
  aspect-ratio: auto;
}
.hero-cover .flip-cover-host,
.hero-cover .flip-cover {
  height: 100%;
}
.hero-cover .flip-cover {
  aspect-ratio: auto;
}
.cover-handoff {
  z-index: 1;
  pointer-events: none;
}
.sheet-hero {
  --book-sheet-cover-max: min(53vw, calc(36.5svh * 2 / 3), calc(var(--size-sheet-cover) * 1.3));
  --book-sheet-cover-height: calc(var(--book-sheet-cover-max) * 1.5);
  --book-sheet-cover: var(--book-sheet-cover-max);
  /* UiCover uses its xl token, the flip surface and live volume use width.
     Scope both to the same reserved box so the art never lands off-centre. */
  --size-cover-xl: var(--book-sheet-cover);
  padding: var(--spacing-ms) var(--spacing-ml) calc(var(--spacing-xs) + var(--spacing-xxs));
}
.sheet-cover-box {
  --book-sheet-cover: min(
    var(--book-sheet-cover-max),
    calc(var(--book-sheet-cover-height) * var(--book-sheet-cover-ratio, 0.6666667))
  );
  --size-cover-xl: var(--book-sheet-cover);
  width: var(--book-sheet-cover);
  height: var(--book-sheet-cover-height);
  max-width: 100%;
}
.sheet-hero .sheet-cover-box .book-sheet-cover-art {
  width: 100%;
  height: 100%;
  aspect-ratio: auto;
}
/* Paint the flip face after the reading controls, under the edition copy.
   Otherwise Chrome layers the genre chip and actions over the promoted halo
   and can drop that entire group when the paged glow changes hands. */
.sheet-hero > [data-edition-was],
.sheet-hero .hero-cover {
  z-index: 1;
}
/* Keep both glows on their owner's layer, not a separate translateZ plane. */
.sheet-hero .hero-cover .halo {
  transform: none;
}
/* A paged Book arrives under a revealed neighbour card whose cover was already
   on screen: skip the cover's own fade and the glow's pool-to-image swap so
   the handover does not flash after the swipe settles. */
.sheet-hero[data-cover-instant] .sheet-cover-box .book-sheet-cover-art img:not(.halo) {
  opacity: 1 !important;
  transition: none !important;
}
/* The held peek copy owns the glow while a paged handover runs; forcing the
   hero's own halo on under it doubled the glow until the copy left. */
.sheet-hero[data-cover-instant]:not([data-cover-handoff-plain]) .sheet-cover-box .book-sheet-cover-art :is(.halo, .pool) {
  visibility: hidden;
  transition: none !important;
}
/* A sheet-only handoff (a cold open from the list cover) carries no glow of its own:
   the hero's own pool and halo keep their normal transition so they do not pop at the end. */
.sheet-hero[data-cover-instant][data-cover-handoff-plain] .sheet-cover-box .book-sheet-cover-art .halo {
  opacity: var(--opacity-halo) !important;
  transition: opacity var(--duration-standard) var(--ease-standard) !important;
}
.sheet-hero[data-cover-instant][data-cover-handoff-plain] .sheet-cover-box .book-sheet-cover-art .halo.out {
  opacity: 0 !important;
}
.sheet-hero[data-cover-instant][data-cover-handoff-plain] .sheet-cover-box .book-sheet-cover-art .pool {
  opacity: var(--opacity-halo) !important;
  transition: opacity var(--duration-standard) var(--ease-standard) !important;
}
.sheet-hero[data-cover-instant][data-cover-handoff-plain] .sheet-cover-box .book-sheet-cover-art .pool.out {
  opacity: 0 !important;
}
/* The held handoff copy already paints the cover's elevation; painting the hero's
   identical shadow under it doubles the dark mode shadow until the copy leaves. */
.sheet-hero[data-cover-instant] .sheet-cover-box .book-sheet-cover-art .sheet {
  box-shadow: none !important;
}
.sheet-hero .sheet-cover-box .flip-cover-host,
.sheet-hero .sheet-cover-box .flip-cover,
.sheet-hero .sheet-cover-box .detail-volume,
.sheet-hero .sheet-cover-box .detail-volume__stage {
  height: 100%;
}
.sheet-hero .sheet-cover-box .flip-cover,
.sheet-hero .sheet-cover-box .detail-volume__stage {
  aspect-ratio: auto;
}
.sheet-hero .sheet-hero-title {
  --text-large-title: var(--text-sheet-title);
  margin-top: var(--spacing-sheet-title-gap);
  font-size: var(--text-large-title);
  line-height: var(--text-sheet-title--line-height);
  letter-spacing: var(--text-sheet-title--letter-spacing);
  color: var(--color-ink);
}
</style>

<style scoped>
/* WebKit can paint the reversed back through the front when the moving sheet
   becomes stationary. Retire that face after the return turn, not mid-flip. */
.hero-cover :deep(.flip-cover__face--back[aria-hidden='true']) {
  visibility: hidden;
}
@media (prefers-reduced-motion: no-preference) {
  .hero-cover :deep(.flip-cover__face--back[aria-hidden='true']) {
    transition: visibility 0s var(--duration-standard);
  }
}
.sheet-hero .placeholder {
  width: var(--book-sheet-cover);
}
.sheet-title-sentinel {
  display: block;
  width: 0;
  height: 0;
  pointer-events: none;
}
</style>
