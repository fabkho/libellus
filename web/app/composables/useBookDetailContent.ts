// The Book detail content: everything under the page's top bar, shared by the
// standalone page and (later) the book detail sheet. Page setup by responsibility,
// not a second store: the existing book, edition, library, search, reading, ebooks
// and session stores keep their ownership. Inputs are getters/refs for the key and
// the friend a "Potential buddy reads" cover preselected, not `useRoute()`: the
// page parses its own route, and a sheet will pass its request's key and withMember.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from 'vue'
import { parseBookKey, sourceKeys } from '~/data/books'
import { isNotFinished, type LibraryEntry } from '~/data/library'
import { useBookStore } from '~/stores/book'
import { useEditionStore } from '~/stores/edition'
import { isComicFile, useEbooksStore } from '~/stores/ebooks'
import { useLibraryStore } from '~/stores/library'
import { useSearchStore } from '~/stores/search'
import { useReaderStore } from '~/stores/reader'
import { useSessionStore } from '~/stores/session'
import { useReadingStore } from '~/stores/reading'
import { useCollectionsStore } from '~/stores/collections'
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

export interface BookDetailAnchors {
  hero: HTMLElement | null
  cover: HTMLElement | null
  title: HTMLElement | null
}

export interface BookDetailContentInputs {
  /** The route's Book key (or the sheet request's), reactive. */
  pageKey: () => string
  /** The `?with=` friend preselection, reactive; passed to the Read together row. */
  withMember: () => unknown
  /** The framing this body renders in; page content scrolls the document. */
  frame: 'sheet' | 'page'
  /** The scroll container for a sheet, or null for the document (a page). */
  scrollRoot?: () => HTMLElement | null
  /** An edition change asks its host to replace the address once. */
  replaceKey: (key: string) => void
  /** The hero's template refs, owned by the body template. */
  titleEl: Readonly<Ref<HTMLElement | null>>
  heroEl: Readonly<Ref<HTMLElement | null>>
  heroWas: Readonly<Ref<HTMLElement | null>>
  pageWas: Readonly<Ref<HTMLElement | null>>
}

/** What a host (page or sheet header) can call or read on the shared body. */
export interface BookDetailHost {
  /** A Book (or preview) is shown: its options are available. */
  hasBook: boolean
  loading: boolean
  comicOpening: boolean
  /** On a Collection may be added: the Book is shown and it is not offline without an entry. */
  collectionsAvailable: boolean
  openOptions: () => void
  openCollections: () => void
}

// Direct, as this screen asked before own covers: only the Library's row and the reel go through `/cover` (docs/plans/owned-covers.md §5).
const coverHosts = { ...useCoverHosts(), proxy: false }

export function useBookDetailContent(inputs: BookDetailContentInputs) {
  const { t, locale } = useI18n()
  const books = useBookStore()
  const library = useLibraryStore()
  const search = useSearchStore()
  const reading = useReadingStore()
  const collections = useCollectionsStore()
  // Starting, finishing, DNF and reading again work offline too: they wait to
  // sync (#93). Adding does for a Book from the Catalogue; a search result (its
  // Cover still to resolve) or a Manual book says "Offline" instead (#15).
  const online = useOnline()
  const edition = useEditionStore()
  const { formatDay, dayOfRead } = useDays()

  // Keep the explicit framing inputs for the sections and reader host that use
  // them in the sheet; the page passes 'page' and null (the document).
  const frame = inputs.frame
  const scrollRoot = inputs.scrollRoot ?? (() => null)

  const routeKey = computed(() => String(inputs.pageKey()))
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
  // The hero is a direct child of the page root (the body renders as a fragment),
  // so its parent is the coordinate root the edition change measures against.
  const coordinateRoot = computed(() => inputs.heroEl.value?.parentElement ?? null)
  const editionChange = useEditionChange({ page: coordinateRoot, hero: inputs.heroEl, heroWas: inputs.heroWas, pageWas: inputs.pageWas })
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
  const titleOpen = ref(false)
  const titleCut = ref(false)
  function measureTitle() {
    const el = inputs.titleEl.value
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
  /** Open the options sheet from the host header (the same sheet the body's ⋯ opens). */
  function openOptions() {
    if (book.value) optionsOpen.value = true
  }
  /** Add to collection from a header +: the same picker and the same offline rule as the row. */
  const collectionsAvailable = computed(() => Boolean(book.value && (online.value || entry.value)))
  function openCollections() {
    const shown = book.value
    if (!shown || !collectionsAvailable.value) return
    collections.openPicker(shown, entry.value, key.value)
  }

  // Read now (#131 phase 2): the linked copy, when it is on this device. A PDF (manga V1) uses the same
  // link, readiness line and Read now, and opens the lazy full-page comic reader instead of the prose engine.
  const ebooks = useEbooksStore()
  const reader = useReaderStore()
  const sessionStore = useSessionStore()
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
    inputs.replaceKey(changed.book.id)
  }

  const withMember = computed(() => inputs.withMember())
  const hasBook = computed(() => Boolean(book.value))
  /** The hero's title for the host's document title (unchanged from the page's own useHead). */
  const heroTitle = computed(() => heroBook.value?.title ?? null)

  return {
    t,
    frame,
    scrollRoot,
    books,
    library,
    search,
    reading,
    collections,
    online,
    edition,
    routeKey,
    followed,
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
    readingBook,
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
    measureTitle,
    toggleTitle,
    coverFallback,
    clothColor,
    coverFlipped,
    optionsOpen,
    openOptions,
    collectionsAvailable,
    openCollections,
    withMember,
    hasBook,
    ebooks,
    reader,
    ebook,
    comicRecord,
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
    editionChange,
    coverHosts,
  }
}
