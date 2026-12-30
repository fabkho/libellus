import { defineStore } from 'pinia'
import type { RegalLibraryFile } from '~/data/export/regalLibraryFile'
import { memberShelfDocument } from '~/data/memberShelf'
import { booksReadIn, createShelf, shelfOf, type Shelf, type ShelfError, type ShelfRepository } from '~/data/shelf'
import { genreLabel } from '~/data/enrich/genres'
import { isShelfOwner } from '~/utils/shelfOwner'
import { useGenresStore } from '~/stores/genres'
import { useLibraryStore } from '~/stores/library'
import { useSessionStore } from '~/stores/session'

/**
 * Your shelf (#23, data/shelf.ts): every signed-in member's, in a build with Regal (`LIBELLUS_REGAL=1`,
 * regal.config.ts); nobody's in a build without it.
 *
 * Whose Books, from `source`: **`member`** (everyone) — her own Library, built on device from kept lists
 * (stores/library.ts + device copy, offline too) into a Regal library document (`document`,
 * data/memberShelf.ts) handed as `library`; nothing fetched/written/sent, a member's shelf is never public.
 * **`published`** (owner with `shelfOwnerId`/`regal.librarySrc`) — his portfolio file (paid Spine/back
 * art; `shelf_publish` chain writes it), fetched for count/year/pile; Regal reads it again itself.
 *
 * `shelf` is the same for both: Books as app needs them. Loaded when a shelf screen opens; failed
 * published file keeps last shelf, and if never had falls back to `member` silently (logged once),
 * retried next `load` past browser cache. Signing out/another member forgets it.
 */
/** Longest a member's shelf waits for its blurbs before it shows without them (ms). */
const BLURB_WAIT = 3000

export const useShelfStore = defineStore('shelf', () => {
  const session = useSessionStore()
  const library = useLibraryStore()
  const bookGenres = useGenresStore()
  const config = useRuntimeConfig().public
  /** The published library file (runtimeConfig.public.regal.librarySrc): the owner's. */
  const src = String((config.regal as { librarySrc?: string } | undefined)?.librarySrc ?? '')

  // Only in a build with Regal (LIBELLUS_REGAL=1, regal.config.ts): without it there is nothing to draw the shelf.
  const withRegal = useAppConfig().regal === true

  const published = ref<Shelf | null>(null)
  const publishedError = ref<ShelfError | null>(null)

  /** Whether this member has Your shelf: everyone signed in, in a build with Regal. */
  const available = computed(() => withRegal && !!session.member)
  const hasFile = computed(() => isShelfOwner(session.member?.id, config.shelfOwnerId) && src !== '')
  /**
   * The owner's shelf is his published file; everyone else's is her Library, on the device. When the
   * owner's file fails (and none was had before), his is built from his Library like everyone's:
   * the file failing is no reason to show an error while there is a shelf on the device.
   */
  const source = computed<'published' | 'member'>(() =>
    hasFile.value && !(publishedError.value && !published.value) ? 'published' : 'member',
  )

  // ------------------------------------------------------------ a member's

  /**
   * Her shelf's library document for Regal's `library` prop: built once a shelf screen asks (`load`),
   * and again when a list changes (lists keep identity when nothing changes, so Regal redraws nothing).
   * Each build waits for blurbs first (`ensureDescriptions`: listed without, asked once per device),
   * at most BLURB_WAIT: slow answers come without then once more when blurbs arrive. Until first build
   * there is no document and screens show no row (never the published file in its place).
   */
  const document = shallowRef<RegalLibraryFile | null>(null)
  /** The hosts her shelf's covers are drawn with: direct, as the shelf asked before own covers (docs/plans/owned-covers.md §5). */
  const coverHosts = { ...useCoverHosts(), proxy: false }
  /** A shelf screen asked for it (`load`): until then nothing is built. */
  const wanted = ref(false)
  let builds = 0
  const entryKey = (entry: { id: string; book: { id: string } }) => `${entry.id}:${entry.book.id}`
  const entriesKey = () => [...library.reading, ...library.finished].map(entryKey).join('\n')
  /** The labels of the shelved entries: a genre answer that changes none of them never rebuilds the scene. */
  const genreSignature = computed(() =>
    [...library.reading, ...library.finished]
      .map((entry) => `${entryKey(entry)}:${genreLabel(bookGenres.ofEntry(entry.id)?.[0]) ?? ''}`)
      .join('\n'),
  )
  let builtEntries: string | null = null
  let builtGenres: string | null = null
  function buildDocument(): RegalLibraryFile {
    const entries = [...library.reading, ...library.finished]
    builtEntries = entries.map(entryKey).join('\n')
    builtGenres = genreSignature.value
    return memberShelfDocument(entries, {
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      descriptionOf: (book) => library.descriptionOf(book),
      genreOf: (entry) => genreLabel(bookGenres.ofEntry(entry.id)?.[0]),
      covers: coverHosts,
      origin: useRequestURL().origin,
    })
  }
  watch(
    [available, source, wanted, () => library.loaded, () => library.reading, () => library.finished],
    ([has, from, want, loaded]) => {
      const build = ++builds
      if (!has || from !== 'member' || !want) {
        document.value = null
        builtEntries = null
        builtGenres = null
        return
      }
      if (!loaded) return
      const current = () => build === builds
      const late = setTimeout(() => {
        if (current()) document.value = buildDocument()
      }, BLURB_WAIT)
      // The shelf shows reading and finished Books only: ask for theirs first, the rest of the Library fills on idle.
      // Genres load on their own: a slow genre answer must not hold up the blurbs' deadline or the first draw.
      void bookGenres.load({ ifStale: true }).catch(() => undefined)
      void library
        .ensureDescriptions(['reading', 'finished'])
        .catch(() => undefined)
        .then(() => {
          clearTimeout(late)
          if (current()) document.value = buildDocument()
        })
    },
    { immediate: true },
  )
  // A genre store refresh or correction can change the labels without changing the Library lists.
  // Rebuild only when the labels of the entries already drawn change; a list change is the watch above's job.
  watch(genreSignature, (labels) => {
    if (!available.value || source.value !== 'member' || !wanted.value || !library.loaded) return
    if (!document.value || labels === builtGenres) return
    if (entriesKey() !== builtEntries) return
    document.value = buildDocument()
  })
  const memberShelf = computed<Shelf | null>(() => (document.value ? shelfOf(document.value) : null))

  // ------------------------------------------------------------ the owner's

  let repository: ShelfRepository | null = null
  let pending: Promise<void> | null = null
  /** The failure already reported for this member, so a retry that fails the same way is not logged again. */
  let reported: string | null = null

  /** Fetches the file; after a failure (`publishedError`) past the browser's cache, which may hold the failure. */
  function loadPublished(): Promise<void> {
    pending ??= (async () => {
      repository ??= createShelf({ src, fetch: (...args) => globalThis.fetch(...args), online: isOnline })
      const member = session.member?.id
      const result = await repository.load({ fresh: publishedError.value !== null })
      if (member !== session.member?.id) return
      if (result.error) {
        publishedError.value = result.error
        // Offline is no fault; a file that cannot be had or read is. Logged once: she has her own shelf meanwhile.
        if (result.error !== 'offline' && reported !== result.error) {
          reported = result.error
          reportError('shelf', `library file ${result.error}; showing her own Library's shelf`)
        }
        return
      }
      reported = null
      publishedError.value = null
      published.value = result.data
    })().finally(() => (pending = null))
    return pending
  }

  // ------------------------------------------------------------ either

  const shelf = computed<Shelf | null>(() => {
    if (!available.value) return null
    return source.value === 'published' ? published.value : memberShelf.value
  })
  /** Why there is no shelf yet: the owner's file could not be had; a member's Library could not be loaded. */
  const loadError = computed<ShelfError | null>(() => {
    if (!available.value) return null
    if (source.value === 'published') return null
    if (library.loaded || !library.loadError) return null
    return isOnline() ? 'unreachable' : 'offline'
  })
  /** A `load` on its way: the file's fetch or the Library's lists (a retry's button shows it). */
  const loadsOnTheWay = ref(0)
  const loading = computed(() => loadsOnTheWay.value > 0)

  /**
   * Gets the shelf ready: the owner's file, or a member's Library (unless it is fresh). The owner's
   * file failing falls back to her Library, which is loaded then; the next call tries the file
   * again (the retry), and the shelf stays the Library's until it comes.
   */
  function load(): Promise<void> {
    if (!available.value) return Promise.resolve()
    loadsOnTheWay.value++
    return prepare().finally(() => loadsOnTheWay.value--)
  }

  /**
   * A Profile or a year in review opening: the owner's published file is still asked for at once (his
   * shelf, its count and the retry when the file fails, as before). A member's shelf asks for nothing
   * here: her card loads it when it comes near the viewport (`ShelfRowCard`), and the full-screen shelf
   * screen asks eagerly with `load`.
   */
  function loadOwner(): Promise<void> {
    if (!available.value || !hasFile.value) return Promise.resolve()
    return load()
  }
  function prepare(): Promise<void> {
    if (!hasFile.value) {
      wanted.value = true
      return library.load({ ifStale: true })
    }
    return loadPublished().then(() => {
      if (!publishedError.value) return
      wanted.value = true
      return library.load({ ifStale: true })
    })
  }

  /** The Books finished in a year, newest first (a year in review's stack). */
  const readIn = (year: number) => booksReadIn(shelf.value?.books ?? [], year)

  function reset() {
    wanted.value = false
    document.value = null
    builtEntries = null
    builtGenres = null
    published.value = null
    publishedError.value = null
    reported = null
  }

  watch(
    () => session.member?.id,
    (now, before) => now !== before && reset(),
  )

  // Back online with the owner's file waiting on it: load without a tap (a member's Library reloads itself).
  const online = useOnline()
  watch(online, (now) => {
    if (now && publishedError.value !== null) void load()
  })

  return { available, source, src, document, shelf, loadError, loading, load, loadOwner, readIn, reset }
})
