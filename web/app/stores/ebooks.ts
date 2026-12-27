import { defineStore } from 'pinia'
import {
  createEbooks,
  indexedDbEbookRecords,
  memoryEbookRecords,
  reportOf,
  type Added,
  type EbookFolder,
  type EbookRecord,
  type EbookReport,
  type EbookSource,
  type Ebooks,
} from '~/data/ebooks/ebooks'
import { memberDir, memoryFiles, opfsAvailable, opfsFiles, type EbookFiles } from '~/data/ebooks/files'
import { firstEbookLinked, hasOpenableEbook } from '~/data/reader/prefetch'
import { discardShared, pendingShare, readShared, type PendingShare } from '~/data/ebooks/shared'
import {
  readEbooksComicSnapshot,
  readEbooksSnapshot,
  saveEbooksComicSnapshot,
  saveEbooksSnapshot,
} from '~/data/ebooks/snapshot'
import { clearlyAnotherBook, fileAuthors, fileTitle, findQuery } from '~/data/ebooks/match'
import type { Book, BookSnapshot } from '~/data/books'
import type { LibraryEntry, LibraryErrorCode } from '~/data/library'
import { workKey } from '~/data/merge'
import { SHARED_EBOOKS_CACHE, type DeviceStorage } from '~/data/localData'
import { isLocalId } from '~/data/queuedWrites'
import { useEditionStore } from '~/stores/edition'
import { useLibraryStore } from '~/stores/library'
import { useSearchStore } from '~/stores/search'
import { useSessionStore } from '~/stores/session'
import { useSyncStore } from '~/stores/sync'
import { prefetchReader } from '~/utils/readerChunks'
import { isComicRecord, comicError, type ComicRecord } from '~/data/ebooks/comic'
import { createIndexedDbComicDb, memoryComicDb, type ComicDb } from '~/data/ebooks/comicDb'
import { admitComicStaging } from '~/data/ebooks/comicStage'
import {
  classifyComicError,
  createComicDisposeHooks,
  createComicLibrary,
  createComicSessionFence,
  newComicOwnerId,
  reconcileComicStartup,
  readComicSessionMarker,
  type ComicDisposeHooks,
  type ComicDraft,
  type ComicLibrary,
  type ComicSessionFence,
} from '~/data/ebooks/comicStore'
import { createComicWorkerBridge, type ComicWorkerBridge } from '~/utils/comicIngestWorker'
import { resolveReaderLimits } from '@libellus/reader-engine/limits'
import type { DocumentManifest, FormatAdapter, LocalBytes, LocalImageSet, PageDocument, ReaderErrorCode, ReaderReadiness } from '@libellus/reader-engine/types'
import { comicFailureCode, detectLocalFormat, isComicLocalFormat, imageSetNoticeKey } from '~/data/reader/comicFormat'
import type { LocalFormat } from '~/data/reader/comicFormat'
import { imageSetHandlesForSizes, imageSetOpenInput, imageSetNameOf, isIgnoredImageSetPath } from '~/data/reader/comicImageSet'
import { ComicAssetsError, cachedComicReadiness, comicLoaderFailureState } from '~/data/reader/offlineReadiness'

/** Where a report came from: a share, a scan of the folder. */
export type ReportSource = Extract<EbookSource, 'share' | 'folder'>

/** A file picked for a Book that looks like another book: the member says whether to link it anyway. */
export type PickQuestion = { file: File; entry: LibraryEntry; title: string | null; authors: string[] }

/** How long after Find book an added Book is taken for the file's. */
const FIND_WINDOW_MS = 15 * 60_000

/** How long the note after a link from search offers Undo. */
export const LINK_UNDO_MS = 5000

/**
 * Find book found another edition of a Book in her Library: the file goes to
 * her edition (the default) or her entry changes to the edition found and the
 * file goes with it. The sheet asking it (components/ebooks/EditionChoiceSheet.vue).
 */
export type EditionChoice = { record: EbookRecord; entry: LibraryEntry; book: Book | BookSnapshot }

/** A link made from search, while its note shows: the Book, and the record as it was before when Undo can put it back. */
export type LinkUndo = { before: EbookRecord | null; title: string; bookId: string }

/** A file for a Book that has an ebook already: replace that one with it, or keep the one there (the file is ignored). */
export type LocalFile = EbookRecord | ComicRecord

/** Whether a device record is a comic/PDF record (D1 partition) rather than an EPUB record. */
export const isComicFile = (record: LocalFile): record is ComicRecord => isComicRecord(record)

/** The error shown for the last picker/action: stable codes only (never raw parser strings). */
export type EbooksError =
  | 'not_epub'
  | 'storage'
  | 'folder'
  | ReaderErrorCode
  | 'cold_offline'
  | 'missing_assets'
  | 'missing_copy'
  | 'update_required'
  | 'storage_unavailable'

export type CopyQuestion = { record: LocalFile; entry: LibraryEntry; current: LocalFile; fromSearch: boolean }
export type ComicImportFormat = 'pdf' | 'cbz' | 'images'

export interface ComicAdapterModule {
  readonly pdfAdapter?: FormatAdapter<LocalBytes>
  readonly cbzAdapter?: FormatAdapter<LocalBytes>
  readonly imageSetAdapter?: FormatAdapter<LocalImageSet>
  readonly default?: FormatAdapter<LocalBytes>
  readonly createImageSetAdapter?: (options: { ordering: 'incoming' }) => FormatAdapter<LocalImageSet>
  readonly createImageSetCover?: (input: LocalImageSet, options: { ordering: 'incoming'; signal?: AbortSignal }) => Promise<{ blob: Blob }>
  readonly imageSetOrderFrame?: (manifest: DocumentManifest) => Uint8Array
  readonly IMAGE_SET_MAX_IMAGES?: number
  readonly IMAGE_SET_MAX_TOTAL_BYTES?: number
}

export interface PendingImageSetItem {
  readonly handle: string
  readonly name: string
  readonly file: File
  readonly thumbnailUrl: string | null
}

export interface PendingImageSet {
  readonly entry: LibraryEntry
  readonly items: readonly PendingImageSetItem[]
  readonly notice: { readonly key: string; readonly tone?: 'error' | 'limit' } | null
  readonly busy: boolean
}


type DirectoryPicker = (options?: { id?: string; mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>
type PermissionHandle = FileSystemDirectoryHandle & {
  queryPermission?: (options: { mode: 'read' }) => Promise<PermissionState>
  requestPermission?: (options: { mode: 'read' }) => Promise<PermissionState>
}

/**
 * Ebook files on this device, linked to Books (issue #131, phase 1;
 * data/ebooks/). The member's records, which copies are missing, the picked
 * folder, the last share's or scan's report, and the actions the screens
 * offer: take shared files in, add a file for one Book (with a question when
 * it is clearly another book), scan the folder (asking for the permission
 * only on her tap), pick a Book for a waiting file (a candidate, or Find book:
 * search opens with its title and author, and the Book she adds is linked to
 * it), unlink, ignore.
 *
 * Nothing leaves the device; the server never hears about any of it. Another
 * member, or nobody, empties it; signing out deletes the records and copies
 * (stores/session.ts, `forgetDevice`).
 */
export const useEbooksStore = defineStore('ebooks', () => {
  const session = useSessionStore()
  const library = useLibraryStore()
  const sync = useSyncStore()
  const search = useSearchStore()

  /** The browser can keep copies (the origin private file system): without it nothing ebook-related is offered. */
  const supported = import.meta.client && typeof navigator !== 'undefined' && typeof navigator.storage?.getDirectory === 'function'
  /** The browser can pick a folder (Chrome on Android and desktop; not Safari or Firefox). */
  const folderSupported = supported && typeof (window as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function'

  const records = shallowRef<readonly EbookRecord[]>([])
  const missing = shallowRef<ReadonlySet<string>>(new Set())
  const loaded = ref(false)
  const folder = shallowRef<EbookFolder | null>(null)
  /**
   * The records shown come from the device's snapshot (data/ebooks/snapshot.ts)
   * until IndexedDB answers: the page's first frame is complete, and the read
   * then reconciles it.
   */
  const restored = ref(false)
  /** The folder as the snapshot remembers it (no handle), until the real one is read. */
  const rememberedFolder = shallowRef<Pick<EbookFolder, 'name' | 'pickedAt' | 'scannedAt'> | null>(null)
  /** The folder to show: the picked one, else the remembered one. */
  const folderShown = computed(() => folder.value ?? (loaded.value ? null : rememberedFolder.value))
  /** Whether the lists can be shown: read, or restored from the snapshot. */
  const known = computed(() => loaded.value || restored.value || comicLoadedRef.value || comicRestored.value)
  /** A share or a scan is being taken in: how far. */
  const busy = ref<{ source: ReportSource | 'picker'; done: number; total: number } | null>(null)
  /** What the last share or scan did ("3 ebooks · 2 linked · 1 needs you"), until another replaces it. */
  const report = shallowRef<(EbookReport & { source: ReportSource }) | null>(null)
  /** The file the candidate sheet is about. */
  const choosing = shallowRef<LocalFile | null>(null)
  /**
   * The waiting file whose Book the member is looking for (Find book): the next
   * Book she adds (from the search, or from a result's page) is linked to it,
   * within `FIND_WINDOW_MS`. Coming back to the ebooks page ends it.
   */
  const finding = shallowRef<LocalFile | null>(null)
  let findingSince = 0
  /** The edition question after Find book found another edition of one of her Books. */
  const editionChoice = shallowRef<EditionChoice | null>(null)
  /** Why switching the edition for a file failed (it stays unlinked). */
  const editionError = ref<LibraryErrorCode | null>(null)
  const editionBusy = ref(false)
  /** The question about another copy of a Book that has an ebook already. */
  const copyQuestion = shallowRef<CopyQuestion | null>(null)
  /** The last link made from search, while Undo is on offer. */
  const linkUndo = shallowRef<LinkUndo | null>(null)
  let undoTimer: ReturnType<typeof setTimeout> | undefined
  /** The question for a file picked for a Book that is clearly another book. */
  const question = shallowRef<PickQuestion | null>(null)
  /** Why the last action failed: not an EPUB, no room, or a folder that could not be read. */
  const error = ref<EbooksError | null>(null)
  /** The entry the last Add ebook was for, so its page alone says how it went. */
  const pickedFor = ref<string | null>(null)

  // ---------------------------------------------------------------- comics (I1, D1 partition)
  const comicRecords = shallowRef<readonly ComicRecord[]>([])
  const comicMissing = shallowRef<ReadonlySet<string>>(new Set())
  const comicReadinessState = reactive(new Map<string, ReaderReadiness>())
  const comicPrepareBusy = ref<string | null>(null)
  const comicPrepareError = ref<EbooksError | null>(null)
  const comicRestored = ref(false)
  const comicLoadedRef = ref(false)
  /** Bumped when the comic member session is lost (cross-tab sign-out/owner switch): open readers close. */
  const comicEpoch = ref(0)
  /** Loose image set picked for a Book, waiting for its explicit order confirmation. */
  const pendingImageSet = shallowRef<PendingImageSet | null>(null)
  interface ComicRepository {
    readonly memberId: string
    readonly db: ComicDb
    readonly files: EbookFiles
    readonly storage: DeviceStorage
    readonly hooks: ComicDisposeHooks
    readonly fence: ComicSessionFence
    readonly bridge: ComicWorkerBridge
    readonly library: ComicLibrary
    readonly detachFence: () => void
  }
  let comicRepository: { memberId: string; promise: Promise<ComicRepository> } | null = null
  let comicTeardown: Promise<void> | null = null
  let deviceForgetting = false

  const linked = computed<LocalFile[]>(() => [...records.value.filter((record) => record.state === 'linked'), ...comicRecords.value.filter((record) => record.state === 'linked')])
  const waiting = computed<LocalFile[]>(() => [...records.value.filter((record) => record.state === 'unlinked'), ...comicRecords.value.filter((record) => record.state === 'unlinked')])
  const linkedComics = computed(() => comicRecords.value.filter((record) => record.state === 'linked'))
  /**
   * The waiting files that are another copy of a Book with an ebook already
   * (matching found that one Book, and it has a file): the page shows them
   * apart and quietly, with Replace and Keep the current one.
   */
  const copies = computed(() => waiting.value.filter((record) => copyOf(record) !== null))
  /** The waiting files that need her to say which Book they are. */
  const unmatched = computed(() => waiting.value.filter((record) => !isComicFile(record) && copyOf(record) === null))

  /** The entry a waiting file is another copy for, and the file linked to it now; null when it is not one. */
  function copyOf(record: LocalFile): { entry: LibraryEntry; current: LocalFile } | null {
    if (record.state !== 'unlinked') return null
    if (isComicFile(record)) {
      if (record.conflict?.kind !== 'link_taken') return null
      const entry = (record.conflict.entryId ? library.entryById(record.conflict.entryId) : null) ?? (record.conflict.bookId ? library.entryForBook(record.conflict.bookId) : null)
      const current = entry ? linkFor(entry) : null
      return entry && current && current.id !== record.id ? { entry, current } : null
    }
    if (record.candidates.length !== 1) return null
    const entry = library.entryForBook(record.candidates[0]!)
    const current = entry ? linkFor(entry) : null
    return entry && current && current.id !== record.id ? { entry, current } : null
  }

  let repository: { memberId: string; ebooks: Ebooks } | null = null
  async function repo(): Promise<Ebooks | null> {
    const memberId = session.member?.id
    if (!supported || !memberId) return null
    if (repository?.memberId === memberId) return repository.ebooks
    const useOpfs = await opfsAvailable()
    if (session.member?.id !== memberId) return null
    if (repository?.memberId === memberId) return repository.ebooks
    const dir = memberDir(memberId)
    const files = useOpfs ? opfsFiles() : memoryFiles()
    const ingest = useOpfs
      ? workerIngest(dir)
      : (file: Blob) => import('~/data/ebooks/ingest').then(({ ingestEbook }) => ingestEbook(file, { dir, files }))
    repository = {
      memberId,
      ebooks: createEbooks({
        memberId,
        records: typeof indexedDB === 'undefined' ? memoryEbookRecords() : indexedDbEbookRecords(indexedDB),
        files,
        ingest,
      }),
    }
    return repository.ebooks
  }

  /** Local storage for the comic session marker/snapshot; a memory stand-in outside a browser. */
  function comicStorage(): DeviceStorage {
    if (typeof localStorage !== 'undefined') return localStorage as unknown as DeviceStorage
    const items = new Map<string, string>()
    return {
      getItem: (key) => items.get(key) ?? null,
      setItem: (key, value) => void items.set(key, value),
      removeItem: (key) => void items.delete(key),
      get length() {
        return items.size
      },
      key: (index) => [...items.keys()][index] ?? null,
    }
  }

  function comicFiles(): EbookFiles {
    return typeof navigator !== 'undefined' && typeof navigator.storage?.getDirectory === 'function' ? opfsFiles() : memoryFiles()
  }

  function revokePendingImages(pending: PendingImageSet | null): void {
    if (!pending) return
    for (const item of pending.items) {
      if (item.thumbnailUrl) {
        try {
          URL.revokeObjectURL(item.thumbnailUrl)
        } catch {
          // already gone
        }
      }
    }
  }

  function resetComicState() {
    comicRecords.value = []
    comicMissing.value = new Set()
    comicReadinessState.clear()
    comicLoadedRef.value = false
    comicRestored.value = false
    comicPrepareBusy.value = null
    comicPrepareError.value = null
    revokePendingImages(pendingImageSet.value)
    pendingImageSet.value = null
  }

  function teardownComicRepository(reason: 'owner_switch' | 'signed_out'): Promise<void> {
    const existing = comicRepository
    comicRepository = null
    resetComicState()
    const previous = comicTeardown
    const run = (async () => {
      if (previous) await previous.catch(() => undefined)
      if (!existing) return
      let repo: ComicRepository | null = null
      try {
        repo = await existing.promise
        repo.detachFence()
        await repo.hooks.disposeAll().catch(() => undefined)
        const storage = comicStorage()
        const marker = readComicSessionMarker(storage)
        if (marker?.memberId === existing.memberId) await repo.fence.forget(reason)
        else await repo.fence.handleStorageEvent(null)
        await repo.library.cleanup().catch(() => undefined)
      } catch {
        // failed startup or already closed
      } finally {
        if (repo) {
          try {
            await repo.db.close?.()
          } catch {
            // already closed
          }
        }
      }
    })()
    comicTeardown = run
    void run
      .finally(() => {
        if (comicTeardown === run) comicTeardown = null
      })
      .catch(() => undefined)
    return run
  }

  /** Stops any comic repository work and closes its database before the device forgets the member. */
  async function prepareDeviceForget(): Promise<void> {
    deviceForgetting = true
    await teardownComicRepository('signed_out')
    while (comicTeardown) {
      const current = comicTeardown
      await current.catch(() => undefined)
      if (comicTeardown === current) break
    }
  }

  async function buildComicRepository(memberId: string): Promise<ComicRepository> {
    const files = comicFiles()
    const db = typeof indexedDB === 'undefined' ? memoryComicDb().db : createIndexedDbComicDb(indexedDB)
    try {
      const storage = comicStorage()
      const limits = resolveReaderLimits()
      // Startup recovery runs before adopting a fresh marker: absent/other-member comic data is cleaned, EPUB data never.
      await reconcileComicStartup({ db, files, storage, limits })
      const ownerId = newComicOwnerId()
      const hooks = createComicDisposeHooks()
      const fence = createComicSessionFence({ storage, memberId, ownerId })
      const library = createComicLibrary({ memberId, db, files, storage, ownerId, fence, hooks })
      const bridge = createComicWorkerBridge()
      const detachFence = fence.attach(typeof window !== 'undefined' ? (window as unknown as { addEventListener?: (type: string, fn: (event: { key: string | null }) => void) => void; removeEventListener?: (type: string, fn: (event: { key: string | null }) => void) => void }) : undefined)
      fence.onLost(async () => {
        await hooks.disposeAll().catch(() => undefined)
        comicEpoch.value += 1
        if (comicRepository?.memberId === memberId) {
          comicRepository = null
          resetComicState()
          await library.cleanup().catch(() => undefined)
          try {
            await db.close?.()
          } catch {
            // already closed
          }
        }
      })
      await library.reconcile()
      await library.drainGc().catch(() => undefined)
      return { memberId, db, files, storage, hooks, fence, bridge, library, detachFence }
    } catch (failure) {
      try {
        await db.close?.()
      } catch {
        // failed open or already closed
      }
      throw failure
    }
  }

  async function comicRepo(): Promise<ComicRepository | null> {
    if (!supported || deviceForgetting || session.isDeviceForgetPending?.()) return null
    const memberId = session.member?.id
    if (!memberId) return null
    if (!(await opfsAvailable())) return null
    for (;;) {
      if (deviceForgetting || session.isDeviceForgetPending?.() || session.member?.id !== memberId) return null
      if (comicRepository?.memberId === memberId) return comicRepository.promise
      if (comicRepository) {
        await teardownComicRepository(session.member ? 'owner_switch' : 'signed_out')
        continue
      }
      const activeTeardown = comicTeardown
      if (activeTeardown) {
        await activeTeardown.catch(() => undefined)
        continue
      }
      const promise = buildComicRepository(memberId)
      const entry = { memberId, promise }
      comicRepository = entry
      try {
        return await promise
      } catch (failure) {
        if (comicRepository === entry) comicRepository = null
        throw failure
      }
    }
  }

  async function refreshComicReadiness(record: ComicRecord): Promise<void> {
    if (record.state === 'ignored') return
    const present = !comicMissing.value.has(record.id)
    if (!isComicLocalFormat(record.format)) {
      comicReadinessState.set(record.id, { state: 'unsupported', copyPresent: present, offlineReady: false })
      return
    }
    const online = isOnline()
    const update = (readiness: ReaderReadiness) => {
      if (session.member?.id && comicRecords.value.some((item) => item.id === record.id)) comicReadinessState.set(record.id, readiness)
    }
    if (!(await opfsAvailable())) {
      update({ state: 'storage_unavailable', copyPresent: present, offlineReady: false })
      return
    }
    // Always-precached eviction check first: the lazy manifest/loader chunk may be gone offline.
    const fast = await cachedComicReadiness(record.format, { copyPresent: present, online })
    if (fast.definitive) {
      update(fast.readiness)
      return
    }
    try {
      const { readComicReadiness } = await import('~/utils/comicChunks')
      const readiness = await readComicReadiness(record.format, { copyPresent: present, online })
      update(readiness)
    } catch {
      const state = await comicLoaderFailureState(record.format, { copyPresent: present, online })
      update({ state, copyPresent: present, offlineReady: false })
    }
  }

  async function loadComics(): Promise<void> {
    const memberId = session.member?.id
    if (!memberId || deviceForgetting || session.isDeviceForgetPending?.()) return
    let repo: ComicRepository | null = null
    try {
      repo = await comicRepo()
    } catch {
      return
    }
    if (!repo || deviceForgetting || session.isDeviceForgetPending?.() || memberId !== session.member?.id) {
      if (!repo && !deviceForgetting && !session.isDeviceForgetPending?.() && memberId === session.member?.id && comicRecords.value.length) {
        for (const record of comicRecords.value) {
          if (record.state === 'ignored') continue
          comicReadinessState.set(record.id, { state: 'storage_unavailable', copyPresent: !comicMissing.value.has(record.id), offlineReady: false })
        }
      }
      return
    }
    const [list, gone] = await Promise.all([repo.library.list(), repo.library.missing()])
    if (deviceForgetting || session.isDeviceForgetPending?.() || memberId !== session.member?.id) return
    comicRecords.value = list
    comicMissing.value = new Set(gone)
    comicLoadedRef.value = true
    saveEbooksComicSnapshot(repo.storage, memberId, { records: list, missing: new Set(gone) })
    const linkedNow = list.filter((record) => record.state !== 'ignored')
    await Promise.all(linkedNow.map((record) => refreshComicReadiness(record)))
  }

  let reads: Promise<void> = Promise.resolve()
  /**
   * Reads the member's records and which copies are gone. Reads queue: each
   * starts after the one before, so one asked for after a change sees it, and
   * one for the member signed in now is never answered by the last one's.
   */
  function load(): Promise<void> {
    const read = async () => {
      const ebooks = await repo()
      const memberId = session.member?.id
      const [list, picked] = ebooks ? await Promise.all([ebooks.list(), ebooks.folder()]) : [[], null] as const
      const gone = ebooks ? await ebooks.missing(list) : new Set<string>()
      if (memberId !== session.member?.id) return
      if (ebooks) {
        records.value = list
        missing.value = gone
        // A folder that could not be stored stays for the session.
        folder.value = picked ?? folder.value
        loaded.value = true
        if (memberId && typeof localStorage !== 'undefined') saveEbooksSnapshot(localStorage, memberId, { records: list, missing: gone, folder: folder.value })
      }
      await loadComics().catch(() => undefined)
    }
    reads = reads.then(read, read)
    return reads
  }

  /** The EPUB file linked to an entry's Book (through the entry, so a change of edition keeps it). */
  function epubLinkFor(entry: Pick<LibraryEntry, 'id' | 'book'> | null | undefined): EbookRecord | null {
    if (!entry) return null
    return records.value.find((record) => record.state === 'linked' && (record.entryId === entry.id || record.bookId === entry.book.id)) ?? null
  }

  /** The comic (PDF) copy linked to an entry's Book. */
  function comicLinkFor(entry: Pick<LibraryEntry, 'id' | 'book'> | null | undefined): ComicRecord | null {
    if (!entry) return null
    return comicRecords.value.find((record) => record.state === 'linked' && (record.entryId === entry.id || record.bookId === entry.book.id)) ?? null
  }

  /** The file linked to an entry's Book: EPUB or PDF (one link per Book, across both partitions). */
  function linkFor(entry: Pick<LibraryEntry, 'id' | 'book'> | null | undefined): LocalFile | null {
    return epubLinkFor(entry) ?? comicLinkFor(entry)
  }

  /** Whether a linked record's copy is gone from the device (EPUB or PDF). */
  function missingOf(record: LocalFile): boolean {
    return isComicFile(record) ? comicMissing.value.has(record.id) : missing.value.has(record.id)
  }

  /** The readiness of a linked PDF copy (missing copy, missing assets/code, cold offline, storage); null for EPUB. */
  function comicReadinessOf(record: LocalFile, { online }: { online?: boolean } = {}): ReaderReadiness | null {
    if (!isComicFile(record)) return null
    const known = comicReadinessState.get(record.id)
    if (known && online === undefined) return known
    if (!record || record.state === 'ignored' || (online === false && comicMissing.value.has(record.id))) return { state: 'missing_copy', copyPresent: false, offlineReady: false }
    return known ?? null
  }

  async function refreshComicReadinessOf(record: ComicRecord): Promise<ReaderReadiness | null> {
    await refreshComicReadiness(record)
    return comicReadinessState.get(record.id) ?? null
  }

  /** Reads the D1 stored manifest for a comic copy (bounded, validated against the record identity). */
  async function comicManifestOf(record: ComicRecord): Promise<DocumentManifest> {
    const repo = await comicRepo()
    if (!repo) throw comicError('storage_unavailable')
    if (!record.indexPath) throw comicError('corrupt')
    let file: File | null
    try {
      file = await repo.files.read(record.indexPath)
    } catch (failure) {
      throw classifyComicError(failure, 'unavailable')
    }
    if (!file) throw comicError('missing_assets')
    let parsed: { version?: number; identity?: { sha256?: string; size?: number; orderVersion?: number }; manifest?: DocumentManifest } | null = null
    try {
      parsed = JSON.parse(await file.text()) as typeof parsed
    } catch {
      throw comicError('corrupt')
    }
    const identity = parsed?.identity
    const manifest = parsed?.manifest
    if (!isComicLocalFormat(record.format) || parsed?.version !== 1 || !manifest || manifest.version !== 1 || manifest.format !== record.format) throw comicError('corrupt')
    if (identity?.sha256 !== record.hash || identity?.size !== record.size || identity?.orderVersion !== record.orderVersion) throw comicError('corrupt')
    if (!Number.isInteger(manifest.orderVersion) || manifest.orderVersion < 1) throw comicError('corrupt')
    if (manifest.pageCount !== record.pageCount) throw comicError('corrupt')
    return manifest
  }

  /** Opens the bounded page document for a linked copy through B1's lazy format loader and the format adapter (PDF, CBZ, images). */
  async function openComicDocument(record: ComicRecord): Promise<PageDocument> {
    const repo = await comicRepo()
    if (!repo) throw comicError('storage_unavailable')
    const token = repo.fence.capture()
    if (!token) throw comicError('canceled')
    const format = record.format
    if (!isComicLocalFormat(format)) throw comicError('unsupported')
    const manifest = await comicManifestOf(record)
    const bytes = repo.library.localBytes(record)
    const online = isOnline()
    const fast = await cachedComicReadiness(format, { copyPresent: true, online })
    if (fast.definitive && (fast.readiness.state === 'cold_offline' || fast.readiness.state === 'storage_unavailable' || fast.readiness.state === 'missing_copy')) {
      throw new ComicAssetsError(fast.readiness.state)
    }
    let chunks: typeof import('~/utils/comicChunks')
    try {
      chunks = await import('~/utils/comicChunks')
    } catch {
      const state = await comicLoaderFailureState(format, { copyPresent: true, online })
      throw new ComicAssetsError(state)
    }
    let module: ComicAdapterModule
    try {
      module = await chunks.loadComicFormat<ComicAdapterModule>(format, { signal: token.signal })
    } catch (failure) {
      if (failure instanceof ComicAssetsError || (failure as { name?: string } | null)?.name === 'ReaderError') throw failure
      const state = await comicLoaderFailureState(format, { copyPresent: true, online })
      throw new ComicAssetsError(state)
    }
    const context = { limits: resolveReaderLimits(), signal: token.signal, assets: chunks.comicAssetMap(format) }
    if (format === 'images') {
      if (!module.imageSetAdapter || !module.imageSetOrderFrame) throw comicError('unsupported')
      let input: LocalImageSet
      try {
        const frameLength = module.imageSetOrderFrame(manifest).byteLength
        input = imageSetOpenInput(manifest, bytes, frameLength)
      } catch {
        throw comicError('corrupt')
      }
      return module.imageSetAdapter.open(input, manifest, context)
    }
    const adapter = format === 'cbz' ? (module.cbzAdapter ?? module.default) : (module.pdfAdapter ?? module.default)
    if (!adapter) throw comicError('unsupported')
    return adapter.open(bytes, manifest, context)
  }

  /** Explicit Prepare offline (or after a missing asset/cold offline state): warms only the copy's format group and rechecks readiness. */
  async function prepareComicOffline(record: ComicRecord): Promise<boolean> {
    if (comicPrepareBusy.value) return false
    if (!isComicLocalFormat(record.format)) {
      comicPrepareError.value = 'unsupported'
      return false
    }
    comicPrepareBusy.value = record.id
    comicPrepareError.value = null
    try {
      if (!(await opfsAvailable())) {
        comicPrepareError.value = 'storage_unavailable'
        await refreshComicReadiness(record)
        return false
      }
      let ensureComicAssets: typeof import('~/utils/comicChunks')['ensureComicAssets']
      try {
        ;({ ensureComicAssets } = await import('~/utils/comicChunks'))
      } catch {
        const state = await comicLoaderFailureState(record.format, { copyPresent: !comicMissing.value.has(record.id), online: isOnline() })
        comicPrepareError.value = state
        await refreshComicReadiness(record)
        return false
      }
      await ensureComicAssets(record.format)
      await refreshComicReadiness(record)
      return true
    } catch (failure) {
      comicPrepareError.value = comicErrorState(failure)
      await refreshComicReadiness(record)
      return false
    } finally {
      comicPrepareBusy.value = null
    }
  }

  /** Registers the open reader's close hook so D1 calls it before unlink/ignore/replacement. */
  async function registerComicDispose(record: ComicRecord, dispose: () => void | Promise<void>): Promise<() => void> {
    const repo = await comicRepo()
    if (!repo) return () => undefined
    return repo.hooks.register(record.id, dispose)
  }

  /**
   * The member's Library as matching sees it: read again when there is a
   * connection (a Book added on another device, or since this device saved its
   * copy), else the device's copy (offline, linking works all the same).
   */
  async function entries(): Promise<LibraryEntry[]> {
    if (!library.loaded || isOnline()) await library.load()
    // An entry still waiting to sync (added from search, optimistic) has no id the database knows: a link kept on the device would name it.
    return [...library.reading, ...library.wantToRead, ...library.finished].filter((entry) => !isLocalId(entry.id))
  }

  /** Ask the browser to keep the copies under storage pressure, once there is one worth keeping. */
  let persistAsked = false
  function persist() {
    if (persistAsked || !(linked.value.length || comicRecords.value.some((record) => record.state === 'linked'))) return
    persistAsked = true
    void navigator.storage?.persist?.().catch(() => false)
  }

  async function refresh() {
    await load()
    persist()
  }

  /** Takes in files that arrived together (a share), linking what fits; the report says what happened. One batch at a time. */
  let batches: Promise<unknown> = Promise.resolve()
  function addFiles(files: readonly File[], source: ReportSource): Promise<EbookReport | null> {
    const next = batches.then(
      () => takeIn(files, source),
      () => takeIn(files, source),
    )
    batches = next
    return next
  }

  async function takeIn(files: readonly File[], source: ReportSource): Promise<EbookReport | null> {
    const ebooks = await repo()
    if (!ebooks || !files.length) return null
    busy.value = { source, done: 0, total: files.length }
    try {
      const all = await entries()
      const results: Added[] = []
      for (const file of files) {
        results.push(await ebooks.add(file, { source, name: file.name, lastModified: file.lastModified }, all))
        busy.value = { source, done: results.length, total: files.length }
      }
      const done = { ...reportOf(results), source }
      report.value = done
      await refresh()
      return done
    } finally {
      busy.value = null
    }
  }

  /** The cache of shared files, or null where there is none (an insecure context) or no member to take them in. */
  async function sharedCache() {
    return typeof caches === 'undefined' ? null : await caches.open(SHARED_EBOOKS_CACHE)
  }

  /**
   * What waits under one share's id (public/sw-share.js), for the confirmation on /share: the
   * names and sizes. Every other share waiting in the cache is deleted: what nobody confirmed
   * does not pile up, and only the one the member is looking at can be taken. Null: nothing
   * (valid and recent) under that id.
   */
  async function pendingShared(id: string): Promise<PendingShare | null> {
    const cache = await sharedCache().catch(() => null)
    if (!cache) return null
    await discardShared(cache, { keep: id })
    return await pendingShare(cache, id)
  }

  /**
   * The member's tap on "Add": takes in the files of the share `id` (and no other), then deletes
   * it from the cache. Taking in nothing without this call is the point (security round F4:
   * a cross-site POST can leave files in the cache, never in the Library). One that could not be
   * taken in (no member, no storage) stays for the next try.
   */
  async function takeShared(id: string): Promise<EbookReport | null> {
    const cache = await sharedCache()
    if (!cache || !(await repo())) return null
    const files = await readShared(cache, id)
    const done = files.length ? await addFiles(files, 'share') : null
    if (done || !files.length) await discardShared(cache, { only: id })
    return done
  }

  /** "Not now" on the confirmation: the share is deleted, nothing taken. */
  async function dropShared(id: string): Promise<void> {
    const cache = await sharedCache().catch(() => null)
    if (cache) await discardShared(cache, { only: id })
  }

  // ---------------------------------------------------------------- one Book

  /**
   * A file picked for a Book (Add ebook, Replace file): linked to it at once,
   * unless it clearly is another book (its ISBN or title differs): then the
   * member is asked (`question`) and `confirmPick` links it anyway.
   */
  async function addForBook(file: File, entry: LibraryEntry, { checked = false } = {}): Promise<boolean> {
    // State first, then the whole header/detection/dispatch prologue inside try/catch: an unreadable
    // File (revoked permission, deleted content URI, cloud placeholder: `NotReadableError`, `NotFoundError`)
    // must resolve false with a safe error code, never reject or leave the picker spinner stuck.
    error.value = null
    pickedFor.value = entry.id
    busy.value = { source: 'picker', done: 0, total: 1 }
    try {
      // Format dispatch happens before any replacement of the Book's linked file: PDF and CBZ go the lazy
      // comic path, loose images open the explicit order sheet, EPUB keeps the existing repository/ingest path.
      // Structural header first (cheap, no whole-file read); ZIP containers are classified by package markers.
      let header: Uint8Array
      try {
        header = new Uint8Array(await file.slice(0, 1024).arrayBuffer())
      } catch (failure) {
        throw classifyComicError(failure, 'unavailable')
      }
      let format: LocalFormat | null = detectLocalFormat({ header, name: file.name, mime: file.type })
      const looksZip = header.length >= 2 && header[0] === 0x50 && header[1] === 0x4b
      const mime = (file.type ?? '').toLowerCase()
      const lowerName = file.name.toLowerCase()
      if (format === 'epub' && looksZip) {
        const likelyEpub = mime === 'application/epub+zip' || lowerName.endsWith('.epub')
        if (!likelyEpub) {
          let zipKind: 'epub' | 'cbz' | 'unknown' | null = null
          try {
            const { classifyComicZip } = await import('~/utils/comicChunks')
            zipKind = await classifyComicZip(fileBytes(file, null))
          } catch {
            zipKind = null
          }
          if (zipKind) format = detectLocalFormat({ header, name: file.name, mime: file.type, zipKind })
          else if (mime === 'application/vnd.comicbook+zip' || mime === 'application/x-cbz' || lowerName.endsWith('.cbz') || lowerName.endsWith('.zip')) format = 'cbz'
        }
      }
      if (format === 'pdf' || format === 'cbz') return await addComicForBook(file, entry, format)
      if (format === 'images') {
        pickImageSet([file], entry)
        return false
      }
      const ebooks = await repo()
      if (!ebooks) return false
      if (!checked) {
        const metadata = await peek(file)
        if (metadata === 'not_epub') {
          error.value = 'not_epub'
          return false
        }
        if (metadata && clearlyAnotherBook(metadata, entry.book)) {
          question.value = { file, entry, title: fileTitle(metadata), authors: fileAuthors(metadata) }
          return false
        }
      }
      const added = await ebooks.addForBook(file, { source: 'picker', name: file.name, lastModified: file.lastModified }, entry)
      if (!added.ok) {
        error.value = added.error
        return false
      }
      await refresh()
      return true
    } catch (failure) {
      error.value = comicErrorState(failure)
      return false
    } finally {
      busy.value = null
    }
  }

  /** Ids for the comic import transactions (inspect -> stage -> publish-before-retire). */
  function comicJobId(format: ComicImportFormat): string {
    const uuid = (globalThis.crypto as { randomUUID?: () => string } | undefined)?.randomUUID?.()
    return `${format}-${uuid ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`}`
  }

  function comicErrorState(failure: unknown): EbooksError {
    const candidate = failure as { name?: string; state?: string; code?: string } | null
    if (candidate?.name === 'ComicAssetsError') return comicFailureCode(failure)
    const typed = classifyComicError(failure)
    // Whitelisted stable code only (unknown/raw codes never reach a locale key).
    return comicFailureCode({ name: 'ReaderError', code: typed.code })
  }

  function fileBytes(file: Blob, record: ComicRecord | null): LocalBytes {
    void record
    return {
      size: file.size,
      async slice(start: number, end: number, signal?: AbortSignal): Promise<Uint8Array> {
        if (signal?.aborted) throw comicError('canceled')
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > file.size) throw comicError('bad_range')
        let bytes: Uint8Array
        try {
          bytes = new Uint8Array(await file.slice(start, end).arrayBuffer())
        } catch (failure) {
          throw classifyComicError(failure, 'unavailable')
        }
        if (signal?.aborted) throw comicError('canceled')
        if (bytes.byteLength !== end - start) throw comicError('bad_range')
        return bytes
      },
    }
  }

  async function comicChunksFor(format: ComicImportFormat): Promise<typeof import('~/utils/comicChunks')> {
    try {
      return await import('~/utils/comicChunks')
    } catch {
      const state = await comicLoaderFailureState(format, { copyPresent: true, online: isOnline() })
      throw new ComicAssetsError(state)
    }
  }

  async function comicModuleFor(format: ComicImportFormat, signal: AbortSignal): Promise<ComicAdapterModule> {
    const chunks = await comicChunksFor(format)
    try {
      return await chunks.loadComicFormat<ComicAdapterModule>(format, { signal })
    } catch (failure) {
      if (failure instanceof ComicAssetsError || (failure as { name?: string } | null)?.name === 'ReaderError') throw failure
      const state = await comicLoaderFailureState(format, { copyPresent: true, online: isOnline() })
      throw new ComicAssetsError(state)
    }
  }

  /**
   * PDF or CBZ picked for a Book: warm/load only that format group and its adapter, inspect the file
   * (bounded manifest; encrypted/corrupt/unsupported refuse before anything is stored), admit quota,
   * stage through the D1 worker (hash + immutable OPFS object), then publish in one D1 transaction
   * (publish-before-retire). A replacement that fails leaves the old linked copy untouched.
   */
  async function addComicForBook(file: File, entry: LibraryEntry, format: 'pdf' | 'cbz'): Promise<boolean> {
    error.value = null
    comicPrepareError.value = null
    pickedFor.value = entry.id
    busy.value = { source: 'picker', done: 0, total: 1 }
    let repo: ComicRepository | null = null
    let lease: Awaited<ReturnType<ComicLibrary['acquireLease']>> | null = null
    let heartbeat: ReturnType<typeof setInterval> | undefined
    try {
      repo = await comicRepo()
      if (!repo) {
        error.value = 'storage_unavailable'
        return false
      }
      const token = repo.fence.capture()
      if (!token) {
        error.value = 'canceled'
        return false
      }
      const limits = resolveReaderLimits()
      const chunks = await comicChunksFor(format)
      const module = await comicModuleFor(format, token.signal)
      const adapter = (format === 'cbz' ? (module.cbzAdapter ?? module.default) : (module.pdfAdapter ?? module.default)) as FormatAdapter<LocalBytes> | undefined
      if (!adapter) throw comicError('unsupported')
      const bytes = fileBytes(file, null)
      const context = { limits, signal: token.signal, assets: chunks.comicAssetMap(format) }
      // PDF keeps the structural detect (and its refusal); CBZ classification/inspect refuses EPUB and unsupported containers.
      if (format === 'pdf' && adapter.detect && !(await adapter.detect(bytes, context))) throw comicError('corrupt')
      const manifest = await adapter.inspect(bytes, context)
      if (manifest.format !== format || manifest.version !== 1 || !Number.isInteger(manifest.pageCount) || manifest.pageCount < 1) throw comicError('corrupt')

      const current = linkFor(entry)
      const oldCopyBytes = current?.size ?? 0
      await admitComicStaging({
        estimate: () => navigator.storage?.estimate?.() as Promise<{ quota?: number; usage?: number } | undefined>,
        fileBytes: file.size,
        oldCopyBytes,
        limits,
      })

      const jobId = comicJobId(format)
      lease = await repo.library.acquireLease(jobId)
      const activeLease = lease
      heartbeat = setInterval(() => {
        void repo?.library.heartbeatLease(activeLease).catch(() => undefined)
      }, Math.max(250, Math.floor(limits.leaseHeartbeatMs)))
      const staged = await repo.bridge.stage(
        {
          memberId: repo.memberId,
          jobId,
          format,
          file,
          expectedBytes: file.size,
          lease: activeLease,
          manifest,
          limits,
        },
        { signal: token.signal, timeoutMs: 120_000 },
      )
      repo.fence.check(token)
      const draft: ComicDraft = {
        jobId: staged.job.jobId,
        identity: staged.identity,
        manifest: staged.staged.manifest,
        path: staged.path,
        coverPath: staged.coverPath,
        indexPath: staged.indexPath,
        metadata: staged.staged.manifest.metadata,
        pageCount: staged.staged.manifest.pageCount,
        format: staged.staged.manifest.format,
        orderVersion: staged.staged.manifest.orderVersion,
      }
      const published = await repo.library.publish(draft, {
        lease: activeLease,
        fenceToken: token,
        target: { bookId: entry.book.id, entryId: entry.id },
        policy: 'ask',
      })
      await repo.library.releaseLease(activeLease).catch(() => undefined)
      lease = null
      await refresh()
      if (published.outcome === 'conflict') {
        const existing = current ?? linkFor(entry)
        if (existing && existing.id !== published.record.id) copyQuestion.value = { record: published.record, entry, current: existing, fromSearch: false }
        else error.value = 'conflict'
        return false
      }
      return published.outcome === 'published' || published.outcome === 'duplicate'
    } catch (failure) {
      const state = comicErrorState(failure)
      error.value = state === 'canceled' ? null : state
      return false
    } finally {
      if (heartbeat) clearInterval(heartbeat)
      if (lease && repo) await repo.library.releaseLease(lease).catch(() => undefined)
      busy.value = null
    }
  }

  // ---------------------------------------------------------------- loose image sets

  /** The picker's image files for a Book: shown in the explicit order sheet before anything is stored. */
  function pickImageSet(files: readonly File[], entry: LibraryEntry): void {
    error.value = null
    comicPrepareError.value = null
    pickedFor.value = entry.id
    revokePendingImages(pendingImageSet.value)
    const selected = files
      .map((file) => ({ file, name: imageSetNameOf(file) }))
      .filter(({ name }) => !isIgnoredImageSetPath(name))
    if (!selected.length) {
      pendingImageSet.value = { entry, items: [], notice: { key: 'comics.imageSet.error.empty', tone: 'error' }, busy: false }
      return
    }
    const items: PendingImageSetItem[] = selected.map(({ file, name }, index) => {
      let thumbnailUrl: string | null = null
      try {
        thumbnailUrl = URL.createObjectURL(file)
      } catch {
        thumbnailUrl = null
      }
      return { handle: `img-${index}`, name, file, thumbnailUrl }
    })
    pendingImageSet.value = { entry, items, notice: null, busy: false }
  }

  function cancelImageSet(): void {
    revokePendingImages(pendingImageSet.value)
    pendingImageSet.value = null
  }

  async function importImageSetForBook(items: readonly { file: File; name: string }[], entry: LibraryEntry): Promise<{ ok: boolean; noticeKey?: string }> {
    error.value = null
    comicPrepareError.value = null
    pickedFor.value = entry.id
    busy.value = { source: 'picker', done: 0, total: 1 }
    let repo: ComicRepository | null = null
    let lease: Awaited<ReturnType<ComicLibrary['acquireLease']>> | null = null
    let heartbeat: ReturnType<typeof setInterval> | undefined
    const count = items.length
    const totalBytes = items.reduce((sum, item) => sum + item.file.size, 0)
    let maxImages: number | undefined
    let maxTotalBytes: number | undefined
    try {
      if (!count) throw comicError('unsupported')
      repo = await comicRepo()
      if (!repo) return { ok: false, noticeKey: comicErrorKeyFor('storage_unavailable') }
      const token = repo.fence.capture()
      if (!token) return { ok: false, noticeKey: comicErrorKeyFor('canceled') }
      const limits = resolveReaderLimits()
      const chunks = await comicChunksFor('images')
      const module = await comicModuleFor('images', token.signal)
      maxImages = module.IMAGE_SET_MAX_IMAGES
      maxTotalBytes = Math.min(module.IMAGE_SET_MAX_TOTAL_BYTES ?? limits.maxFileBytes, limits.maxFileBytes)
      const adapter = module.createImageSetAdapter ? module.createImageSetAdapter({ ordering: 'incoming' }) : module.imageSetAdapter
      if (!adapter || !module.imageSetOrderFrame) throw comicError('unsupported')
      let layout: ReturnType<typeof imageSetHandlesForSizes>
      try {
        layout = imageSetHandlesForSizes(items.map((item) => item.file.size))
      } catch {
        throw comicError('corrupt')
      }
      const input: LocalImageSet = {
        kind: 'image-set',
        images: items.map((item, ordinal) => ({
          handle: layout.handles[ordinal]!,
          bytes: fileBytes(item.file, null),
          nameHint: item.name,
        })),
      }
      const context = { limits, signal: token.signal, assets: chunks.comicAssetMap('images') }
      const manifest = await adapter.inspect(input, context)
      if (
        manifest.format !== 'images' ||
        manifest.version !== 1 ||
        !Number.isInteger(manifest.orderVersion) ||
        manifest.orderVersion < 1 ||
        manifest.pageCount !== count ||
        !Array.isArray(manifest.pages) ||
        manifest.pages.length !== count ||
        manifest.pages.some((page, ordinal) => page.ordinal !== ordinal || page.handle !== layout.handles[ordinal])
      ) {
        throw comicError('corrupt')
      }
      const frame = module.imageSetOrderFrame(manifest)
      if (!(frame instanceof Uint8Array)) throw comicError('corrupt')
      const packed = new Blob([frame, ...items.map((item) => item.file)], { type: 'application/octet-stream' })
      const expectedBytes = frame.byteLength + layout.totalBytes
      if (packed.size !== expectedBytes) throw comicError('corrupt')

      // Local cover from the first ordered page; a cover failure alone keeps a neutral placeholder.
      let cover: Blob | null = null
      if (module.createImageSetCover) {
        try {
          const generated = await module.createImageSetCover(input, { ordering: 'incoming', signal: token.signal })
          if (generated?.blob && generated.blob.size > 0) cover = generated.blob
        } catch (failure) {
          if (token.signal.aborted || comicErrorState(failure) === 'canceled') throw comicError('canceled')
        }
      }
      if (token.signal.aborted) throw comicError('canceled')

      const current = linkFor(entry)
      await admitComicStaging({
        estimate: () => navigator.storage?.estimate?.() as Promise<{ quota?: number; usage?: number } | undefined>,
        fileBytes: packed.size,
        oldCopyBytes: current?.size ?? 0,
        limits,
      })

      const jobId = comicJobId('images')
      lease = await repo.library.acquireLease(jobId)
      const activeLease = lease
      heartbeat = setInterval(() => {
        void repo?.library.heartbeatLease(activeLease).catch(() => undefined)
      }, Math.max(250, Math.floor(limits.leaseHeartbeatMs)))
      const staged = await repo.bridge.stage(
        {
          memberId: repo.memberId,
          jobId,
          format: 'images',
          file: packed,
          expectedBytes: packed.size,
          lease: activeLease,
          manifest,
          ...(cover ? { cover } : {}),
          limits,
        },
        { signal: token.signal, timeoutMs: 120_000 },
      )
      repo.fence.check(token)
      const draft: ComicDraft = {
        jobId: staged.job.jobId,
        identity: staged.identity,
        manifest: staged.staged.manifest,
        path: staged.path,
        coverPath: staged.coverPath,
        indexPath: staged.indexPath,
        metadata: staged.staged.manifest.metadata,
        pageCount: staged.staged.manifest.pageCount,
        format: staged.staged.manifest.format,
        orderVersion: staged.staged.manifest.orderVersion,
      }
      const published = await repo.library.publish(draft, {
        lease: activeLease,
        fenceToken: token,
        target: { bookId: entry.book.id, entryId: entry.id },
        policy: 'ask',
      })
      await repo.library.releaseLease(activeLease).catch(() => undefined)
      lease = null
      await refresh()
      if (published.outcome === 'conflict') {
        const existing = current ?? linkFor(entry)
        if (existing && existing.id !== published.record.id) copyQuestion.value = { record: published.record, entry, current: existing, fromSearch: false }
        return { ok: true }
      }
      return { ok: published.outcome === 'published' || published.outcome === 'duplicate' }
    } catch (failure) {
      const code = comicErrorState(failure)
      if (code === 'canceled') return { ok: false, noticeKey: 'comics.imageSet.error.canceled' }
      return { ok: false, noticeKey: imageSetNoticeKey(code, { count, totalBytes, maxImages, maxTotalBytes }) }
    } finally {
      if (heartbeat) clearInterval(heartbeat)
      if (lease && repo) await repo.library.releaseLease(lease).catch(() => undefined)
      busy.value = null
    }
  }

  function comicErrorKeyFor(code: string): string {
    return imageSetNoticeKey(code)
  }

  async function confirmImageSet(handles: readonly string[]): Promise<boolean> {
    const pending = pendingImageSet.value
    if (!pending || pending.busy) return false
    const byHandle = new Map(pending.items.map((item) => [item.handle, item]))
    const ordered: PendingImageSetItem[] = []
    const seen = new Set<string>()
    for (const handle of handles) {
      const item = byHandle.get(handle)
      if (!item || seen.has(handle)) {
        pendingImageSet.value = { ...pending, notice: { key: 'comics.imageSet.error.duplicate', tone: 'error' } }
        return false
      }
      seen.add(handle)
      ordered.push(item)
    }
    if (ordered.length !== pending.items.length) {
      pendingImageSet.value = { ...pending, notice: { key: 'comics.imageSet.error.duplicate', tone: 'error' } }
      return false
    }
    pendingImageSet.value = { ...pending, busy: true, notice: null }
    const result = await importImageSetForBook(
      ordered.map((item) => ({ file: item.file, name: item.name })),
      pending.entry,
    )
    if (result.ok) {
      cancelImageSet()
      return true
    }
    const current = pendingImageSet.value
    if (current) pendingImageSet.value = { ...current, busy: false, notice: { key: result.noticeKey ?? 'comics.imageSet.error.unavailable', tone: 'error' } }
    return false
  }

  /** The file's metadata without keeping it (the check before linking it to a Book). */
  async function peek(file: File) {
    try {
      const { readEpub } = await import('~/data/ebooks/epub')
      return readEpub(new Uint8Array(await file.arrayBuffer()), { cover: false })
    } catch (failure) {
      return (failure as { name?: string }).name === 'EpubError' ? ('not_epub' as const) : null
    }
  }

  async function confirmPick(): Promise<boolean> {
    const asked = question.value
    if (!asked) return false
    question.value = null
    try {
      return await addForBook(asked.file, asked.entry, { checked: true })
    } catch {
      // addForBook already contains its own safe boundary; this is the last-resort call-site guard.
      pickedFor.value = asked.entry.id
      error.value = 'unavailable'
      busy.value = null
      return false
    }
  }

  function cancelPick() {
    question.value = null
  }

  async function link(record: LocalFile, entry: LibraryEntry) {
    error.value = null
    if (isComicFile(record)) {
      const repo = await comicRepo()
      if (!repo) return
      try {
        await repo.library.link(record.id, { bookId: entry.book.id, entryId: entry.id }, 'replace')
      } catch (failure) {
        error.value = comicErrorState(failure)
        return
      }
      choosing.value = null
      await refresh()
      return
    }
    const ebooks = await repo()
    if (!ebooks) return
    await ebooks.link(record, entry)
    choosing.value = null
    await refresh()
  }

  async function unlink(record: LocalFile) {
    error.value = null
    if (isComicFile(record)) {
      const repo = await comicRepo()
      if (!repo) return
      try {
        await repo.library.unlink(record.id)
      } catch (failure) {
        error.value = comicErrorState(failure)
        return
      }
      revoke(record.id)
      await load()
      return
    }
    const ebooks = await repo()
    if (!ebooks) return
    await ebooks.unlink(record)
    revoke(record.id)
    await load()
  }

  async function ignore(record: LocalFile) {
    error.value = null
    if (isComicFile(record)) {
      const repo = await comicRepo()
      if (!repo) return
      try {
        await repo.library.ignore(record.id)
      } catch (failure) {
        error.value = comicErrorState(failure)
        return
      }
      revoke(record.id)
      await load()
      return
    }
    const ebooks = await repo()
    if (!ebooks) return
    await ebooks.ignore(record)
    await load()
  }

  /** The Books a waiting file could be, as the Library has them now. */
  function candidatesOf(record: LocalFile): LibraryEntry[] {
    return record.candidates.map((bookId) => library.entryForBook(bookId)).filter((entry): entry is LibraryEntry => entry !== null)
  }

  function choose(record: LocalFile) {
    if (isComicFile(record)) return
    choosing.value = record
  }

  /**
   * Find book: search opens with the file's title and first author, linking
   * (`search.linking`): her own Books come first and a tap links the file to
   * one (`linkFound`), another edition of one asks which (`chooseEdition`),
   * and the Book she adds next is linked to the file.
   */
  function find(record: LocalFile) {
    if (isComicFile(record)) return
    finding.value = record
    findingSince = Date.now()
    search.open({ linking: true })
    search.query = findQuery(record.metadata, record.name)
  }

  /** The file being found, as it is now: null when it was linked or ignored meanwhile. */
  async function sought(): Promise<EbookRecord | null> {
    const record = finding.value
    if (!record || isComicFile(record)) return null
    return (await (await repo())?.list() ?? []).find((r) => r.id === record.id && r.state === 'unlinked') ?? null
  }

  /**
   * Links the file being found to one of her entries (a tap in search's "In
   * your Library"); search closes, Undo is offered. An entry with an ebook
   * already asks first (`copyQuestion`): replace it, or keep it.
   */
  async function linkFound(entry: LibraryEntry): Promise<boolean> {
    const record = await sought()
    if (!record) return false
    const current = linkFor(entry)
    if (current && current.id !== record.id) {
      copyQuestion.value = { record, entry, current, fromSearch: true }
      return false
    }
    await link(record, entry)
    finding.value = null
    search.close()
    offerUndo(record, entry)
    return true
  }

  /** Another copy of a linked Book, from its row on the page: the same question as from search. */
  function askCopy(record: LocalFile) {
    const copy = copyOf(record)
    if (copy) copyQuestion.value = { record, ...copy, fromSearch: false }
  }

  /** Replace: this file is the Book's ebook now; the one linked before goes from the device (record and copy). */
  async function replaceCopy() {
    const asked = copyQuestion.value
    if (!asked) return
    copyQuestion.value = null
    await link(asked.record, asked.entry)
    if (asked.fromSearch) {
      finding.value = null
      search.close()
    }
    // The old copy is gone: nothing to undo to, the note only says where it went.
    offerUndo(null, asked.entry)
  }

  /** Keep the current one: this file is ignored (its copy deleted, never offered again). */
  async function keepCurrent() {
    const asked = copyQuestion.value
    if (!asked) return
    copyQuestion.value = null
    await ignore(asked.record)
    if (asked.fromSearch) {
      finding.value = null
      search.close()
    }
  }

  /** Another edition of one of her Books, tapped while finding a file's Book: the sheet asks which edition the file is. */
  function chooseEdition(book: Book | BookSnapshot, known: readonly LibraryEntry[] = []) {
    const record = finding.value
    const work = workKey(book)
    // Her entry for that book: from what search read (`known`), else as this device has the Library.
    const entry = [...known, ...library.reading, ...library.wantToRead, ...library.finished].find((e) => workKey(e.book) === work)
    if (!record || !entry) return
    editionError.value = null
    editionChoice.value = { record, entry, book }
  }

  /**
   * The answer: `mine` links the file to her edition; `switch` changes her
   * entry to the edition found first (#41, one call) and links the file to it.
   */
  async function settleEdition(answer: 'mine' | 'switch'): Promise<boolean> {
    const asked = editionChoice.value
    if (!asked || editionBusy.value) return false
    editionBusy.value = true
    editionError.value = null
    try {
      let entry = asked.entry
      if (answer === 'switch') {
        const edition = useEditionStore()
        const changed = await edition.changeTo(entry, asked.book)
        if (!changed) {
          editionError.value = edition.error ?? 'unknown'
          return false
        }
        entry = changed
      }
      editionChoice.value = null
      return await linkFound(entry)
    } finally {
      editionBusy.value = false
    }
  }

  function offerUndo(before: EbookRecord | null, entry: LibraryEntry) {
    clearTimeout(undoTimer)
    linkUndo.value = { before, title: entry.book.title, bookId: entry.book.id }
    undoTimer = setTimeout(() => (linkUndo.value = null), LINK_UNDO_MS)
  }

  /** Undo: the file waits again as it did before the link. */
  async function undoLink() {
    const undo = linkUndo.value
    const ebooks = await repo()
    clearTimeout(undoTimer)
    linkUndo.value = null
    if (!undo?.before || !ebooks) return
    await ebooks.restore(undo.before)
    await load()
  }

  // The Book she added while finding is the file's; any other add may be the Book a waiting file is.
  library.$onAction(({ name, args, after }) => {
    if (name === 'confirmAdd') {
      after(async (entry) => {
        if (!entry) return
        // Not synced yet (added from search, optimistic): a waiting file is matched once it has (below).
        if (isLocalId((entry as LibraryEntry).id)) return
        const sought = Date.now() - findingSince < FIND_WINDOW_MS ? finding.value : null
        finding.value = null
        // As it is now: ignored or linked meanwhile, it is not hers to link any more.
        const record = sought ? ((await (await repo())?.list() ?? []).find((r) => r.id === sought.id && r.state === 'unlinked') ?? null) : null
        if (record) await link(record, entry as LibraryEntry)
        else if (waiting.value.length) {
          await (await repo())?.rematch(await entries())
          await refresh()
        }
      })
    }
    if (name === 'editionChanged') {
      const entry = args[0] as LibraryEntry
      after(async () => {
        await (await repo())?.followEdition(entry)
        await load()
      })
    }
  })

  // -------------------------------------------------------------------- covers

  /** The linked file itself, for the reader (#131 phase 2); null when the copy is gone. */
  async function fileOf(record: EbookRecord): Promise<File | null> {
    return (await (await repo())?.read(record)) ?? null
  }

  /** Object URLs of the files' own cover images, made once per file (EPUB covers, local comic previews). */
  const coverUrls = reactive(new Map<string, string>())
  function coverOf(record: LocalFile): string | null {
    if (!record.coverPath) return null
    const known = coverUrls.get(record.id)
    if (known !== undefined) return known || null
    coverUrls.set(record.id, '')
    if (isComicFile(record)) {
      const coverPath = record.coverPath
      void comicRepo()
        .then((comic) => comic?.files.read(coverPath) ?? null)
        .then((blob) => {
          if (!blob || !coverUrls.has(record.id)) return
          coverUrls.set(record.id, URL.createObjectURL(blob))
        })
        .catch(() => undefined)
      return null
    }
    void repo()
      .then(async (ebooks) => {
        const blob = ebooks ? await ebooks.cover(record as EbookRecord) : null
        if (blob) coverUrls.set(record.id, URL.createObjectURL(blob))
      })
      .catch(() => undefined)
    return null
  }
  function revoke(id: string) {
    const url = coverUrls.get(id)
    if (url) URL.revokeObjectURL(url)
    coverUrls.delete(id)
  }

  // -------------------------------------------------------------------- folder

  /** Picks the ebook folder (the platform's folder picker, then its permission dialog). Null when she cancelled. */
  async function pickFolder(): Promise<EbookFolder | null> {
    const ebooks = await repo()
    const picker = (window as { showDirectoryPicker?: DirectoryPicker }).showDirectoryPicker
    if (!ebooks || !picker) return null
    error.value = null
    let handle: FileSystemDirectoryHandle
    try {
      handle = await picker({ id: 'libellus-ebooks', mode: 'read' })
    } catch {
      return null
    }
    const picked: EbookFolder = { handle, name: handle.name, pickedAt: new Date().toISOString(), scannedAt: null }
    try {
      await ebooks.setFolder(picked)
    } catch {
      // A handle the browser cannot store (DataCloneError): kept for this session only.
    }
    folder.value = picked
    return picked
  }

  /**
   * Scans the folder. Called from the member's tap: Android forgets the
   * permission when the app restarts, and asking for it again needs a tap
   * (`requestPermission`), so it is only ever asked for here, never unasked.
   * Where the handle cannot be stored (a stand-in), `handle` is the folder itself.
   */
  async function scan(handle?: FileSystemDirectoryHandle): Promise<EbookReport | null> {
    const ebooks = await repo()
    const root = (handle ?? folder.value?.handle) as PermissionHandle | undefined
    if (!ebooks || !root || busy.value) return null
    error.value = null
    try {
      const state = (await root.queryPermission?.({ mode: 'read' })) ?? 'granted'
      if (state !== 'granted' && (await root.requestPermission?.({ mode: 'read' })) !== 'granted') {
        error.value = 'folder'
        return null
      }
    } catch {
      error.value = 'folder'
      return null
    }
    busy.value = { source: 'folder', done: 0, total: 0 }
    try {
      const { report: done } = await ebooks.scan(root, await entries(), (count, total) => (busy.value = { source: 'folder', done: count, total }))
      report.value = { ...done, source: 'folder' }
      // Kept with the folder by the repository; a folder kept for this session only learns it here.
      if (folder.value) folder.value = { ...folder.value, scannedAt: new Date().toISOString() }
      await refresh()
      return report.value
    } catch {
      error.value = 'folder'
      return null
    } finally {
      busy.value = null
    }
  }

  /** Whether the folder can be scanned without asking (the permission is still there this session). */
  async function folderGranted(): Promise<boolean> {
    const root = folder.value?.handle as PermissionHandle | undefined
    try {
      return Boolean(root) && (await root!.queryPermission?.({ mode: 'read' })) === 'granted'
    } catch {
      return false
    }
  }

  /** When this app session began: a scan from before it may have missed files added since (the hint on the page). */
  const openedAt = Date.now()

  function clearReport() {
    report.value = null
  }

  function stopFinding() {
    finding.value = null
  }

  /** The page as the device last showed it, at once (data/ebooks/snapshot.ts). */
  function restore(memberId: string) {
    if (!supported || typeof localStorage === 'undefined') return
    const snapshot = readEbooksSnapshot(localStorage, memberId)
    if (snapshot) {
      records.value = snapshot.records
      missing.value = new Set(snapshot.missing)
      rememberedFolder.value = snapshot.folder
      restored.value = true
    }
    const comics = readEbooksComicSnapshot(localStorage, memberId)
    if (comics) {
      comicRecords.value = comics.records
      comicMissing.value = new Set(comics.missing)
      comicRestored.value = true
    }
  }

  function reset() {
    for (const id of [...coverUrls.keys()]) revoke(id)
    records.value = []
    missing.value = new Set()
    folder.value = null
    rememberedFolder.value = null
    restored.value = false
    report.value = null
    choosing.value = null
    finding.value = null
    editionChoice.value = null
    editionError.value = null
    copyQuestion.value = null
    clearTimeout(undoTimer)
    linkUndo.value = null
    question.value = null
    error.value = null
    pickedFor.value = null
    loaded.value = false
    repository = null
    persistAsked = false
    resetComicState()
    comicRepository = null
    comicEpoch.value += 1
  }

  // The reader is fetched ahead for a member who uses ebooks on this device (data/reader/prefetch.ts): at once when
  // she links her first one, so it is there before her first Read now. Later starts: plugins/reader-prefetch.client.ts.
  watch(
    () => hasOpenableEbook({ records: records.value, missing: missing.value }),
    (now, before) => {
      if (firstEbookLinked(before, now, loaded.value)) prefetchReader()
    },
  )

  // What was added from search while the outbox held it may be a Book a waiting file is: matched now it is synced.
  watch(
    () => sync.pending,
    async (now, before) => {
      if (now !== 0 || !before || !waiting.value.length) return
      await (await repo())?.rematch(await entries())
      await refresh()
    },
  )

  // A linked comic asks B1 for its lazy format group ahead on idle (online, no Save-Data); never for an EPUB-only member.
  watch(
    () => comicRecords.value.filter((record) => record.state === 'linked' && isComicLocalFormat(record.format)).map((record) => `${record.id}:${record.format}`).sort().join(','),
    (now, before) => {
      if (!now || now === before) return
      const formats = [...new Set(comicRecords.value.filter((record) => record.state === 'linked' && isComicLocalFormat(record.format)).map((record) => record.format))]
      void import('~/utils/comicChunks')
        .then(({ prefetchComic }) => formats.forEach((format) => prefetchComic(format)))
        .catch(() => undefined)
    },
  )

  watch(
    () => session.member?.id,
    (now, before) => {
      if (now === before) return
      if (now) deviceForgetting = false
      void teardownComicRepository(before ? (now ? 'owner_switch' : 'signed_out') : 'signed_out')
      reset()
      // Never a scan unasked (owner, #131): the page hints at Scan again instead.
      if (now) {
        restore(now)
        void load()
      }
    },
    { immediate: true },
  )

  return {
    supported,
    folderSupported,
    records,
    missing,
    loaded,
    known,
    comicRecords,
    comicMissing,
    comicReadinessState,
    comicPrepareBusy,
    comicPrepareError,
    comicEpoch,
    pendingImageSet,
    pickImageSet,
    confirmImageSet,
    cancelImageSet,
    linkedComics,
    missingOf,
    comicLinkFor,
    comicReadinessOf,
    comicReadinessFor: comicReadinessOf,
    refreshComicReadinessOf,
    prepareComicOffline,
    registerComicDispose,
    comicManifestOf,
    openComicDocument,
    isComicFile,
    folder,
    folderShown,
    busy,
    report,
    choosing,
    finding,
    editionChoice,
    copyQuestion,
    editionError,
    editionBusy,
    linkUndo,
    question,
    error,
    pickedFor,
    linked,
    waiting,
    copies,
    unmatched,
    copyOf,
    askCopy,
    replaceCopy,
    keepCurrent,
    load,
    linkFor,
    addFiles,
    pendingShared,
    takeShared,
    dropShared,
    addForBook,
    confirmPick,
    cancelPick,
    link,
    unlink,
    ignore,
    candidatesOf,
    choose,
    find,
    linkFound,
    chooseEdition,
    settleEdition,
    undoLink,
    coverOf,
    fileOf,
    pickFolder,
    scan,
    folderGranted,
    openedAt,
    clearReport,
    stopFinding,
    prepareDeviceForget,
    reset,
  }
})
