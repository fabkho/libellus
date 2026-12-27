<script setup lang="ts">
// The book page (D's book-new / book-reading / book-finished): the cover
// lights the room. Under it the title, the author, the genres and the Goodreads line and nothing else,
// then the Book's state and the one action it asks for — Add to Library for a
// Book that is not in the Library, Start reading on Want to read, Update
// progress while it is being read (under its progress; Finish and DNF live in
// that sheet, not here), Read again on a finished Book and Start again on an
// abandoned one — and what the Book is about. **The action area holds the
// reading actions and nothing else** (V4, docs/plans/book-actions.md): one
// filled primary, and with an ebook on this device (#131) Read now above it and
// the state's own action stepped back to a quiet one. Notes and Read together are
// not buttons here any more: they are the pair under About, one box with two ways in (components/book/ActionPair.vue: the
// Notes rows of components/notes/BookSection.vue and the Read together row of components/together/BookRow.vue), and the
// reading log comes under it. Opened
// from search (a Catalogue Book by id, or a result that is not in the Catalogue
// yet by its source id) and from the Library. Where a Book came from is never
// shown. Under the action, when the member has linked an ebook file on this
// device (#131), one quiet line says so (BookEbook); with the copy there, Read
// now is the lit action on Want to read and Reading and opens the built-in
// reader over the page, its cover flying from this one (components/reader/Reader.vue).
// How she read it (Read as, #169) is set in the options sheet.
import { parseBookKey, sourceKeys } from '~/data/books'
import { isNotFinished, type LibraryEntry } from '~/data/library'
import { useBookStore } from '~/stores/book'
import { useEditionStore } from '~/stores/edition'
import { isComicFile, useEbooksStore, type LocalFile } from '~/stores/ebooks'
import { useLibraryStore } from '~/stores/library'
import { useSearchStore } from '~/stores/search'
import { useReaderStore } from '~/stores/reader'
import { useSessionStore } from '~/stores/session'
import { useReadingStore } from '~/stores/reading'
import { bookPageKey, followEdition } from '~/utils/bookPageKey'
import { backFaceFields } from '~/utils/backFace'
import { onIdle } from '~/utils/idle'
import { previewOf } from '~/utils/bookPreview'
import { afterMotion } from '#layers/ui/app/utils/motion'
import { loadReader, prefetchReader } from '~/utils/readerChunks'
import { useChunkRecovery } from '~/composables/useChunkRecovery'
import { useComicSession, type ComicSession, type ComicSettledLike } from '~/composables/useComicSession'
import { comicErrorKey, comicFailureCode, isComicLocalFormat } from '~/data/reader/comicFormat'
import type { ComicRecord } from '~/data/ebooks/comic'
import type { ComicPlaceLayout } from '~/data/reader/comicPlace'
import type { PageDocument } from '@libellus/reader-engine/types'
import { defineAsyncComponent, onBeforeUnmount, shallowRef } from 'vue'

// Direct, as this screen asked before own covers: only the Library's row and the reel go through `/cover` (docs/plans/owned-covers.md §5).
const coverHosts = { ...useCoverHosts(), proxy: false }

// One page through a change of edition, though the address changes (utils/bookPageKey.ts).
definePageMeta({ layout: 'tabs', screen: 'book', pushed: true, key: bookPageKey })

const { t, locale } = useI18n()
const route = useRoute()
const router = useRouter()
const books = useBookStore()
const library = useLibraryStore()
const search = useSearchStore()
const reading = useReadingStore()
// Starting, finishing, DNF and reading again work offline too: they wait to
// sync (#93). Adding does for a Book from the Catalogue; a search result (its
// Cover still to resolve) or a Manual book says "Offline" instead (#15).
const online = useOnline()
const addOffline = computed(() => !online.value && !(book.value && 'id' in book.value && book.value.source !== 'manual'))
const { formatDay, dayOfRead } = useDays()

const edition = useEditionStore()

const routeKey = computed(() => String(route.params.key))
// The entry changed to another edition here (#41): the page follows it in the
// same render as the Library learns it (never a frame of the old Book shown
// as not in the Library), until its address catches up (`editionChanged`).
const followed = ref<string | null>(null)
const key = computed(() => followed.value ?? routeKey.value)
watch(routeKey, () => (followed.value = null))
const page = computed(() => books.page(key.value))
// A Book that is not in her Library can show another of its editions (Change edition, read only):
// the page's own Book is what `viewed` stands in for, here and nowhere else (stores/edition.ts, `viewing`).
const viewed = computed(() => edition.viewOf(routeKey.value))
const book = computed(() => viewed.value ?? page.value?.book ?? null)
const entry = computed(() => page.value?.entry ?? null)

// A book opens at once (docs/MOTION.md, "A book opens at once"): while the Book is still being read (a work of a
// series, an author's page, a friend's shelf: a Book this device has not got), the hero shows what the link that
// opened the page already knew of it, handed over on the touch-down (utils/bookPreview.ts). Read once, here, in the
// page's setup, so the first frame has it; the page's own Book replaces it in place (the cover keeps its identity) and
// everything else waits behind skeletons the size of what comes.
const preview = book.value ? null : previewOf(routeKey.value)
/** The hero's title, authors and cover: the Book's, or until it is there the preview's. */
const heroBook = computed(() => book.value ?? (page.value?.phase === 'missing' ? null : preview))
/** The Book is still being read (and nothing says otherwise): its page is a skeleton wherever the preview has not filled it. */
const loading = computed(() => !book.value && page.value?.phase !== 'missing' && page.value?.phase !== 'error')
/** A Placeholder cover's identity stays the preview's through the swap to the Book, so the cover is not started afresh (a flicker). */
const identityOf = (b: NonNullable<typeof book.value>) => b.isbn13 ?? ('id' in b ? b.id : b.title)
const previewIdentity = preview ? (preview.identity ?? preview.title) : null
const identityAlias = shallowRef<{ from: string; to: string } | null>(null)
watch(
  book,
  (now) => {
    if (now && previewIdentity && !identityAlias.value) identityAlias.value = { from: identityOf(now), to: previewIdentity }
  },
  { immediate: true, flush: 'sync' },
)
const heroIdentity = computed(() => {
  const b = book.value
  if (!b) return previewIdentity ?? undefined
  const own = identityOf(b)
  return identityAlias.value?.from === own ? identityAlias.value.to : own
})

// A Library list can paint the whole page except About. Wait only for this read, not
// indefinitely for a missing description (offline, failed refresh or a known empty copy).
const readingBook = shallowRef(false)
watch(key, async (value, _, onCleanup) => {
  let current = true
  onCleanup(() => { current = false })
  readingBook.value = true
  try {
    await books.load(value)
  } finally {
    if (current) readingBook.value = false
  }
}, { immediate: true })
const arriving = useArrival(() => loading.value)
const coldCatalogue = computed(() => parseBookKey(key.value)?.kind === 'catalogue')

// What she looked at is gone with the page, or with the Book it was a view of.
watch(routeKey, () => edition.stopViewing())
onBeforeUnmount(() => edition.stopViewing())
// The edition she looks at is in her Library by now (she added it here, or already had it): the page
// is that entry's, and takes its address as after a change of edition (`editionChanged`).
watch(
  () => {
    const shown = viewed.value
    if (!shown) return null
    for (const bookKey of 'id' in shown ? [shown.id] : sourceKeys(shown)) {
      const held = library.entryForBook(bookKey)
      if (held) return held
    }
    return null
  },
  (held) => {
    if (!held) return
    edition.stopViewing()
    editionChanged(held)
  },
)

// Change edition animates (docs/MOTION.md, Change edition): the old hero is
// copied before the page draws the new Book, then turns into it.
const pageEl = useTemplateRef<HTMLElement>('pageEl')
const heroEl = useTemplateRef<HTMLElement>('heroEl')
const heroWas = useTemplateRef<HTMLElement>('heroWas')
const pageWas = useTemplateRef<HTMLElement>('pageWas')
const editionChange = useEditionChange({ page: pageEl, hero: heroEl, heroWas, pageWas })
watch(
  () => edition.moved,
  (move) => {
    const shown = page.value?.book
    if (!move || !shown || !('id' in shown) || shown.id !== move.from) return
    editionChange.capture()
    followed.value = move.to.book.id
    void nextTick(editionChange.play)
  },
  { flush: 'pre' },
)

// The edition she looks at (a Book that is not in her Library) changes the page the same way.
watch(
  () => edition.viewing,
  (now, before) => {
    if (!now || now === before || !page.value?.book) return
    editionChange.capture()
    void nextTick(editionChange.play)
  },
  { flush: 'pre' },
)

useHead({ title: () => (heroBook.value ? `${heroBook.value.title} · ${t('app.name')}` : t('app.name')) })

/** The Book's id in the Catalogue (none yet for a search result): what its authors and series are asked by. */
const catalogueId = computed(() => (book.value && 'id' in book.value ? book.value.id : null))
const latest = computed(() => entry.value?.latestSession ?? null)
/** Finished because the read was given up, not because the book was done. */
const notFinished = computed(() => (entry.value ? isNotFinished(entry.value) : false))
/** When the state began: added, started (and which day of the read today is), finished. */
const since = computed(() => {
  const e = entry.value
  if (!e) return ''
  if (e.status === 'reading' && latest.value?.startedOn)
    return t('book.since', { date: formatDay(latest.value.startedOn), day: dayOfRead(latest.value.startedOn) })
  if (e.status === 'finished' && latest.value?.endedOn) return formatDay(latest.value.endedOn)
  return t('book.addedOn', { date: t('common.dayMonth', dateParts(new Date(e.addedAt), locale.value)) })
})
/**
 * What the Book is about. A Book from the Library comes from a list, which carries none: the
 * device's copy has it (stores/library.ts, `descriptionOf`). A Catalogue Book's description is the
 * server's to write — only the check reads one at its source (social v2a contract §5) — so until it
 * has, the page shows what the source already told *this* device: the search result it was opened
 * from (stores/search.ts, `seenBook`). Shown, not stored: nothing here writes it anywhere, and a
 * reload without the result asks the source again (stores/book.ts, `resolve`).
 */
const description = computed(() => {
  const shown = book.value
  if (!shown) return ''
  return library.descriptionOf(shown) ?? search.seenBook(key.value)?.description ?? ''
})
/**
 * The back face's summary for assistive technology. It lives outside the flip button (which is
 * `role=button` with its own label, where a descendant would be presentational) and the button
 * names it through `aria-describedby` while the back is showing.
 */
const backSummary = computed(() => {
  const shown = book.value
  if (!shown) return ''
  const fields = backFaceFields(shown, { description: description.value })
  const author = fields.author ? t('book.backSummaryAuthor', { author: fields.author }) : ''
  return [
    t('book.backSummary', { title: fields.title, author }),
    fields.description,
    fields.isbn13 ? t('book.backSummaryIsbn', { isbn: fields.isbn13 }) : '',
  ]
    .filter(Boolean)
    .join(' ')
})
const aboutLoading = computed(() => loading.value || (
  !description.value && readingBook.value && online.value && entry.value &&
  !viewed.value && !library.descriptionKnown(entry.value.book.id)
))
const aboutArriving = useArrival(() => !!aboutLoading.value)
// Long enough to be cut at five lines: then "More" shows the rest.
const long = computed(() => description.value.length > 320 || description.value.split('\n').length > 5)
const expanded = ref(false)
watch(key, () => (expanded.value = false))

// The title is cut at three lines so the actions stay in view; a tap on it
// shows all of it (and again folds it). The full title is also its `title`
// and is in the page for assistive technology, the clamp being only visual.
const titleEl = ref<HTMLElement | null>(null)
const titleOpen = ref(false)
const titleCut = ref(false)
function measureTitle() {
  const el = titleEl.value
  if (el && !titleOpen.value) titleCut.value = el.scrollHeight > el.clientHeight + 1
}
/** A tap on a cut title shows all of it, or folds it again. Bound only then, so an uncut title is no control. */
function toggleTitle() {
  titleOpen.value = !titleOpen.value
  void nextTick(measureTitle)
}
// Measured once the cover has landed (`afterMotion`): it lays out the whole page, which in the tap's
// task held up the flight's start. Being cut only makes the title a control, so nothing moves meanwhile.
const measureTitleLater = () => void afterMotion().then(measureTitle)
watch([key, () => heroBook.value?.title], () => {
  titleOpen.value = false
  void nextTick(measureTitleLater)
})
onMounted(() => {
  measureTitleLater()
  void document.fonts?.ready.then(measureTitleLater)
})

// Whether the cover shows the Placeholder: then the page's light is its cloth's.
const coverFallback = ref(false)
const clothColor = computed(() => (heroBook.value ? `var(--color-cloth${clothOf(heroBook.value.title)})` : null))

// The cover leans and flips to the Book's drawn back on a tap (components/ui/FlipCover.vue).
// Until the Book is here (a preview still loading) there is no back to show, so the cover is
// not flippable yet and the flip resets when the Book or edition changes.
const coverFlipped = ref(false)
watch(key, () => (coverFlipped.value = false))
watch(book, (now) => {
  if (!now) coverFlipped.value = false
})

const optionsOpen = ref(false)

// Read now (#131 phase 2): the linked copy, when it is on this device. A PDF (manga V1) uses the same
// link, readiness line and Read now, and opens the lazy full-page comic reader instead of the prose engine.
const ebooks = useEbooksStore()
const reader = useReaderStore()
const sessionStore = useSessionStore()
const ComicReader = defineAsyncComponent(() => import('~/components/comics/comic-shared').then((module) => module.default))
const CopySheet = defineAsyncComponent(() => import('~/components/ebooks/CopySheet.vue').then((module) => module.default))
const comicSession = useComicSession()
const ebook = computed(() => {
  const record = ebooks.linkFor(entry.value)
  if (!record || ebooks.missingOf(record)) return null
  return record
})
const comicRecord = computed(() => (ebook.value && isComicFile(ebook.value) ? ebook.value : null))
// The PDF reader has its own room (pure black by default), independent of the prose reader's theme.
const comicLoaderTheme = computed<'dark' | 'sepia' | 'light'>(() =>
  reader.settings.comicTheme === 'black' ? 'dark' : reader.settings.comicTheme,
)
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
// With its ebook here, the reader's code is fetched ahead (data/reader/prefetch.ts for EPUB; B1's lazy
// comic group on idle for a linked PDF), so Read now opens it from memory/cache.
watch(
  ebook,
  (record) => {
    if (!record) return
    if (isComicFile(record)) {
      void ebooks.refreshComicReadinessOf(record)
      if (!isComicLocalFormat(record.format)) return
      const format = record.format
      onIdle(
        () =>
          import('~/utils/comicChunks')
            .then(({ prefetchComic }) => prefetchComic(format))
            .catch(() => undefined),
        { timeout: 1500 },
      )
    } else onIdle(prefetchReader, { timeout: 1500 })
  },
  { immediate: true },
)
/**
 * Read now: the reader's code first (a no-op once it is in; a tap before it arrived, or after a failed fetch, loads
 * it), then the reader. The code that cannot come in (offline with nothing cached, or a build left behind by a
 * release) is said out loud: the tap used to do nothing at all, the reader's component being the very code that
 * could not load. A later tap tries again.
 */
const readFailed = ref(false)
const { offered: updateOffered, recovering, recover, updateAndRetry } = useChunkRecovery()
const comicOpening = ref(false)
const comicReadFailed = ref<string | null>(null)
interface OpenComic {
  record: ComicRecord
  entry: LibraryEntry
  document: PageDocument
  session: ComicSession
  initialPage: number
  initialOffsetFraction: number
  layout?: ComicPlaceLayout
  unregister: () => void
}
const openComicState = shallowRef<OpenComic | null>(null)
interface ApproximateOffer {
  readonly page: number
  readonly count: number
}
const approximateOffer = shallowRef<ApproximateOffer | null>(null)
const approximateOpen = computed({
  get: () => approximateOffer.value !== null && openComicState.value !== null,
  set: (value: boolean) => {
    if (!value) closeComic('release')
  },
})
function approximateStart(): void {
  approximateOffer.value = null
}
function approximateJump(): void {
  const state = openComicState.value
  const offer = approximateOffer.value
  if (!state || !offer) return
  openComicState.value = { ...state, initialPage: offer.page, initialOffsetFraction: 0 }
  approximateOffer.value = null
}

async function readComic(record: ComicRecord, target: LibraryEntry): Promise<void> {
  if (comicOpening.value || openComicState.value) return
  comicOpening.value = true
  comicReadFailed.value = null
  readFailed.value = false
  try {
    if (ebooks.missingOf(record)) {
      comicReadFailed.value = 'missing_copy'
      return
    }
    let document: PageDocument
    try {
      document = await ebooks.openComicDocument(record)
    } catch (failure) {
      comicReadFailed.value = comicFailureCode(failure)
      void recover(failure)
      return
    }
    const session = comicSession.open(record, target)
    if (!session) {
      await document.close().catch(() => undefined)
      comicReadFailed.value = 'canceled'
      return
    }
    const resume = session.resume
    const unregister = await ebooks.registerComicDispose(record, () => closeComic('release'))
    openComicState.value = {
      record,
      entry: target,
      document,
      session,
      initialPage: resume.page,
      initialOffsetFraction: resume.offsetFraction,
      ...(resume.layout ? { layout: resume.layout } : {}),
      unregister,
    }
    // Another copy / no exact place with Library progress: offer a clearly marked approximate jump;
    // never apply it automatically and never write Library progress from it.
    if (!resume.exact && resume.approximate && resume.approximate.page > 0) {
      approximateOffer.value = { page: resume.approximate.page, count: record.pageCount }
    }
  } finally {
    comicOpening.value = false
    // A successful recovery read refills the lazy group; a failed one may have deleted a corrupt entry.
    // Re-check readiness either way (precached eviction check first; never blocks the open/error path).
    void ebooks.refreshComicReadinessOf(record)
  }
}

function onComicSettled(event: ComicSettledLike): void {
  openComicState.value?.session.settled(event)
}

function closeComic(mode: 'close' | 'release' = 'close'): void {
  approximateOffer.value = null
  const state = openComicState.value
  if (!state) return
  openComicState.value = null
  state.unregister()
  if (mode === 'close') state.session.close()
  else state.session.dispose()
  void state.document.close().catch(() => undefined)
  comicSession.close()
}

async function read(target: LibraryEntry) {
  const record = ebooks.linkFor(target)
  if (record && isComicFile(record)) {
    await readComic(record, target)
    return
  }
  try {
    await loadReader()
  } catch (error) {
    readFailed.value = true
    void recover(error)
    return
  }
  readFailed.value = false
  reader.open(target)
}
watch(
  () => ebooks.comicEpoch,
  () => closeComic('release'),
)
watch(
  () => sessionStore.member?.id,
  (now, before) => {
    if (now !== before) closeComic('release')
  },
)
onBeforeUnmount(() => {
  comicSession.release()
  closeComic('release')
})
const readerOpen = computed(() => Boolean(entry.value && ebook.value && reader.openEntryId === entry.value.id))

/** The entry now has another Book (#41): the page, showing it already, takes its address in place of the old one. */
function editionChanged(changed: LibraryEntry) {
  followEdition(routeKey.value, changed.book.id)
  void router.replace(`/book/${changed.book.id}`)
}

function back() {
  // Back to where the member came from, with its scroll; a page opened from a
  // link has nowhere to go back to, so it goes to the Library.
  if (window.history.state?.back) router.back()
  else void navigateTo('/library')
}
</script>

<template>
  <div ref="pageEl" class="relative min-h-dvh" :aria-busy="loading || comicOpening || undefined" :inert="comicOpening || undefined">
    <UiAmbient :colors="heroBook?.coverColors ?? null" :cloth="coverFallback ? clothColor : null" />
    <!-- What comes after the first frame is said once, politely: the Book is on its way. -->
    <p class="sr-only" role="status" data-testid="book.loadingStatus">{{ loading ? t('book.loading') : '' }}</p>
    <!-- What the old edition was about, over the new text while a change of edition plays. -->
    <div ref="pageWas" class="pointer-events-none absolute inset-0" aria-hidden="true" inert />
    <UiTopBar :back-label="t('book.back')" back-testid="book.back" @back="back">
      <template v-if="book" #trailing>
        <UiRoundButton icon="more" :label="t('book.options')" data-testid="book.options" @click="optionsOpen = true" />
      </template>
    </UiTopBar>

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
      <TogetherBookRow v-if="book" :book="book" :entry="entry" />
    </BookActionPair>

    <BookProgressLog v-if="entry?.status === 'reading'" :entry="entry" />
    <CollectionsBookRow v-if="book" :book="book" :entry="entry" :book-key="key" />

    <BookHistory v-if="entry" :entry="entry" />
    <BookEditSessionSheet />
    <BookOptionsSheet v-if="book" v-model:open="optionsOpen" :entry="entry" :shown="book" :page="routeKey" @removed="back" />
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
