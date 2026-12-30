<script setup lang="ts">
// The Book reader host: the prose reader (components/reader/Reader.vue), the
// comic surface (components/comics/ComicReader.vue), its loading room and the
// approximate-resume question. Extracted from DetailBody (L1 nested): the body
// keeps the `read` command and the reader/comic stores' lifecycle
// (useBookDetailContent) and hands this host the narrow state it draws plus
// the existing domain events. The reader is another top layer over the Book
// sheet (both teleport to body and order themselves with `useModalLayer`), so
// none of these controls sit inside the sheet's body scroller or swipe target.
import { computed, defineAsyncComponent } from 'vue'
import type { EbookRecord } from '~/data/ebooks/ebooks'
import type { LibraryEntry } from '~/data/library'
import { comicErrorKey } from '~/data/reader/comicFormat'
import { useReaderStore } from '~/stores/reader'
import { isComicFile, type LocalFile } from '~/stores/ebooks'
import type { ComicSettled } from '~/components/comics/surface'
import type { ComicCloseMode, ReaderApproximateOffer, ReaderOpenComic } from '~/utils/bookReader'
import { layerLoaderZ } from '~/utils/readerLayer'

const props = withDefaults(
  defineProps<{
    /** The Book's Library entry (null while absent/removed; no reader then). */
    entry: LibraryEntry | null
    /** The linked copy on this device (EPUB or comic), if any. */
    ebook?: LocalFile | null
    /** The prose reader is open for this entry (`reader.openEntryId`). */
    readerOpen?: boolean
    /** The live hero section on the Book page/sheet (the reader measures its real cover; never a clone). */
    hero?: HTMLElement | null
    /** A comic is opening: the opaque loading room covers the Book host. */
    comicOpening?: boolean
    /** The comic could not be opened; a message key suffix (data/reader/comicFormat). */
    comicReadFailed?: string | null
    /** The open comic surface state (document, resume place, session). */
    openComicState?: ReaderOpenComic | null
    /** A clearly marked approximate page to jump to (another copy/no exact place). */
    approximateOffer?: ReaderApproximateOffer | null
    /** Whether the approximate-resume sheet is open (v-model). */
    approximateOpen?: boolean
  }>(),
  {
    ebook: null,
    readerOpen: false,
    hero: null,
    comicOpening: false,
    comicReadFailed: null,
    openComicState: null,
    approximateOffer: null,
    approximateOpen: false,
  },
)

const emit = defineEmits<{
  /** The prose reader finished closing (the body's `reader.close()`). */
  closed: []
  /** A settled comic place/event (the body's comic session). */
  settled: [event: ComicSettled]
  /** Close or release the open comic (host's body). */
  closeComic: [mode: ComicCloseMode]
  /** The approximate-resume question jumped to its clearly marked page. */
  approximateJump: []
  /** The approximate-resume question started at the beginning instead. */
  approximateStart: []
  'update:approximateOpen': [open: boolean]
}>()

const { t } = useI18n()
const reader = useReaderStore()
const depth = useModalDepth()

// The engine/comic surface stay lazy chunks, as they were in DetailBody.
const ReaderEngine = defineAsyncComponent(() => import('~/components/reader/Reader.vue'))
const ComicReader = defineAsyncComponent(() => import('~/components/comics/comic-shared').then((module) => module.default))

/** The prose copy (EPUB) when the reader is open for this Book; comics take the surface path. */
const proseEntry = computed(() => (props.readerOpen && props.entry && props.ebook && !isComicFile(props.ebook) ? props.entry : null))
const proseRecord = computed<EbookRecord | null>(() => {
  if (!proseEntry.value || !props.ebook || isComicFile(props.ebook)) return null
  return props.ebook as EbookRecord
})

/** The PDF reader's room (pure black by default), independent of the prose reader's theme. */
const comicLoaderTheme = computed<'dark' | 'sepia' | 'light'>(() =>
  reader.settings.comicTheme === 'black' ? 'dark' : reader.settings.comicTheme,
)
/** Above the Book host's panel (or the legacy page 60), below the next layer's scrim. */
const loaderZ = computed(() => layerLoaderZ(depth.value))

const comicWords = computed(() => ({
  readerLabel: t('comics.reader.label'),
  controls: t('comics.controls.label'),
  controlsButton: t('comics.controls.button'),
  close: t('comics.close'),
  back: t('comics.back'),
  previous: t('comics.previous'),
  next: t('comics.next'),
  controlsShow: t('comics.controls.show'),
  controlsHide: t('comics.controls.hide'),
  mode: t('comics.mode.label'),
  modePaged: t('comics.mode.paged'),
  modeVertical: t('comics.mode.vertical'),
  direction: t('comics.direction.label'),
  directionLtr: t('comics.direction.ltr'),
  directionRtl: t('comics.direction.rtl'),
  keepAwake: t('comics.awake'),
  keepAwakeOn: t('comics.awakeOn'),
  keepAwakeOff: t('comics.awakeOff'),
  zoomLabel: t('comics.zoom.label'),
  zoomIn: t('comics.zoom.in'),
  zoomOut: t('comics.zoom.out'),
  zoomReset: t('comics.zoom.reset'),
  zoomLevel: t('comics.zoom.level', { percent: '{percent}' }),
  rotate: t('comics.rotate'),
  scrubDone: t('comics.scrub.done'),
  // The surface formats these templates itself (`formatComicWords`): pass the placeholders literally,
  // not through `t()`'s interpolation (which would turn an omitted parameter into empty text).
  pageRange: t('comics.page.range', { start: '{start}', end: '{end}', count: '{count}' }),
  pageSingle: t('comics.page.single', { page: '{page}', count: '{count}' }),
  pageLabel: t('comics.page.label', { page: '{page}' }),
  pageSlider: t('comics.page.slider'),
  contents: t('comics.contents.label'),
  contentsNone: t('comics.contents.none'),
  contentsPage: t('comics.contents.page', { page: '{page}' }),
  search: t('comics.search.label'),
  searchPlaceholder: t('comics.search.placeholder'),
  searchClose: t('comics.search.close'),
  searchClear: t('comics.search.clear'),
  searchCancel: t('comics.search.cancel'),
  searchIdle: t('comics.search.idle'),
  searchNone: t('comics.search.none'),
  searchNoneDetail: t('comics.search.noneDetail', { query: '{query}' }),
  searchFromStart: t('comics.search.fromStart'),
  searchCount: t('comics.search.count', { count: '{count}' }),
  searchNoText: t('comics.search.noText'),
  searchNoTextDetail: t('comics.search.noTextDetail'),
  room: t('comics.room.label'),
  roomBlack: t('comics.room.black'),
  roomSepia: t('comics.room.sepia'),
  roomLight: t('comics.room.light'),
  cover: t('comics.cover'),
  pairing: t('comics.pairing.label'),
  pairingCover: t('comics.pairing.cover'),
  pairingOffset: t('comics.pairing.offset'),
  jump: t('comics.jump.title'),
  jumpLabel: t('comics.jump.label'),
  jumpPlaceholder: t('comics.jump.placeholder'),
  jumpGo: t('comics.jump.go'),
  jumpInvalid: t('comics.jump.invalid', { count: '{count}' }),
  retry: t('comics.retry'),
  preparing: t('comics.preparing'),
  errorGeneric: t('comics.error.generic'),
  errorByCode: {
    unsupported: t('comics.error.unsupported'),
    protected: t('comics.error.protected'),
    corrupt: t('comics.error.corrupt'),
    too_large: t('comics.error.too_large'),
    no_storage: t('comics.error.no_storage'),
    canceled: t('comics.error.canceled'),
    unavailable: t('comics.error.unavailable'),
    busy: t('comics.error.busy'),
    lease_lost: t('comics.error.lease_lost'),
    incomplete_copy: t('comics.error.incomplete_copy'),
    render_failed: t('comics.error.render_failed'),
    bad_range: t('comics.error.bad_range'),
    timed_out: t('comics.error.timed_out'),
    conflict: t('comics.error.conflict'),
  },
  announceSingle: t('comics.announce.single', { page: '{page}', count: '{count}' }),
  announceRange: t('comics.announce.range', { start: '{start}', end: '{end}', count: '{count}' }),
}))

const approximateModel = computed({
  get: () => props.approximateOpen,
  set: (value: boolean) => emit('update:approximateOpen', value),
})
</script>

<template>
  <!-- The reader, loaded on its first opening (the engine is its own chunk). -->
  <component
    :is="ReaderEngine"
    v-if="proseEntry && proseRecord"
    :entry="proseEntry"
    :record="proseRecord"
    :hero="hero"
    @closed="emit('closed')"
  />
  <Teleport to="body">
    <div
      v-if="comicOpening"
      class="comic-opening bg-surface text-ink"
      :data-room="reader.settings.comicTheme"
      :data-theme="comicLoaderTheme"
      :style="{ zIndex: loaderZ }"
      role="status"
      aria-busy="true"
      data-testid="book.comicOpening"
    >
      <UiSpinner :size="28" />
      <span>{{ t('comics.preparing') }}</span>
    </div>
  </Teleport>
  <p
    v-if="comicReadFailed"
    class="mt-sm text-center text-caption text-error"
    role="alert"
    data-testid="book.comicReadFailed"
  >
    {{ t(comicErrorKey(comicReadFailed)) }}
  </p>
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
    @settled="emit('settled', $event)"
    @theme-change="reader.settings.comicTheme = $event"
    @keep-awake-change="reader.settings.keepAwake = $event"
    @close="emit('closeComic', 'close')"
  />
  <UiSheet
    v-model:open="approximateModel"
    :title="t('bookEbook.approxTitle')"
    testid="book.approxResume"
  >
    <div
      v-if="approximateOffer"
      class="flex flex-col gap-md px-xs pt-xs pb-lg"
    >
      <p
        class="text-subhead text-ink-muted"
        data-testid="book.approxText"
      >
        {{ t('bookEbook.approxText', { page: approximateOffer.page + 1, count: approximateOffer.count }) }}
      </p>
      <UiButton
        tone="secondary"
        block
        data-testid="book.approxJump"
        @click="emit('approximateJump')"
      >
        {{ t('bookEbook.approxJump', { page: approximateOffer.page + 1 }) }}
      </UiButton>
      <UiButton
        tone="quiet"
        block
        data-testid="book.approxStart"
        @click="emit('approximateStart')"
      >
        {{ t('bookEbook.approxStart') }}
      </UiButton>
    </div>
  </UiSheet>
</template>

<style scoped>
.comic-opening {
  position: fixed;
  inset: 0;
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
</style>
