/**
 * The comic reading session (I1): exact local place, gated Library progress and
 * lifecycle fences for a PDF in the existing Book lifecycle.
 *
 * - Exact place (comicPlace.ts) is saved after settled navigation and on
 *   background/close, keyed to the member, entry and full copy identity. Only
 *   the same copy resumes there; another copy starts at page one.
 * - Library progress reuses the prose `ProgressWriter` (same idle 10 s / minimum
 *   60 s cadence and close flush) and the Library's own `saveProgress`
 *   (`updateProgress`, the outbox while offline). Only deliberate forward
 *   reading — a settled page turn or vertical scroll that advances the furthest
 *   visible logical page — counts. Opening, restoring, jumping, mode/zoom/
 *   rotation changes, resizes and backward turns never write progress by
 *   themselves. The page count used is the Library's own (`pageCountOf`);
 *   approximations are labelled when the file's page count differs.
 * - No server place, CFI, highlight sync, upload or schema. Disposing or losing
 *   the member session stops all writes.
 *
 * `createComicSession` is framework-free (tests drive it with fake timers and a
 * memory storage); `useComicSession` wires it to the app's stores.
 */
import type { LibraryEntry } from '~/data/library'
import type { ComicRecord } from '~/data/ebooks/comic'
import { pageCountOf, progressOf, type ProgressValue } from '~/data/progress'
import { ProgressWriter, type ProgressPolicy, type Timers } from '~/data/reader/progress'
import {
  comicPlaceMatches,
  readComicPlace,
  writeComicPlace,
  clearComicPlace,
  type ComicPlaceIdentity,
  type ComicPlaceLayout,
  type ComicPlaceRecord,
} from '~/data/reader/comicPlace'
import type { DeviceStorage } from '~/data/localData'

export type ComicSettledReason =
  | 'open'
  | 'restore'
  | 'turn'
  | 'jump'
  | 'mode'
  | 'direction'
  | 'pairing'
  | 'fit'
  | 'zoom'
  | 'rotation'
  | 'resize'
  | 'scroll'
  | 'close'

/** The subset of U1's settled event this session consumes (kept structural so no comic module is statically imported). */
export interface ComicSettledLike {
  readonly reason: ComicSettledReason
  readonly ordinal: number
  readonly pageCount: number
  readonly furthestVisible: number
  readonly offsetFraction?: number
  readonly coverOffset?: 0 | 1 | null
  readonly pairing?: 'cover' | 'offset' | null
  readonly mode?: 'paged' | 'vertical'
  readonly fit?: 'page' | 'width'
  readonly direction?: 'ltr' | 'rtl'
  readonly rotation?: 0 | 90 | 180 | 270
  readonly atStart?: boolean
  readonly atEnd?: boolean
}

export interface ComicSessionRecord extends ComicPlaceIdentity {
  readonly id: string
  readonly pageCount: number
  readonly format?: string
}

export interface ComicSessionResume {
  readonly page: number
  readonly offsetFraction: number
  readonly layout?: ComicPlaceLayout
  /** True only when the saved local place matched this member, entry and exact copy. */
  readonly exact: boolean
  /** A clearly marked approximate jump from the Library fraction, when no exact place matches (never auto-applied). */
  readonly approximate: { readonly page: number; readonly fraction: number } | null
}

export interface ComicSessionProgress {
  current: () => ProgressValue | null
  /** The Library's page count (edition/override), or null for percent. */
  pageCount: () => number | null
  /** Only a read under way (Currently reading) gets progress. */
  enabled: () => boolean
  save: (value: ProgressValue) => void | Promise<void>
}

export interface ComicSessionOptions {
  readonly memberId: string
  readonly entryId: string
  readonly record: ComicSessionRecord
  readonly storage?: Pick<DeviceStorage, 'getItem' | 'setItem' | 'removeItem'>
  readonly progress: ComicSessionProgress
  readonly timers?: Timers
  readonly policy?: ProgressPolicy
  readonly now?: () => number
  /** Lifecycle fence: false on owner switch, sign-out or disposal. Writes stop at once. */
  readonly isActive?: () => boolean
  readonly onPlace?: (place: ComicPlaceRecord) => void
}

export interface ComicSession {
  readonly record: ComicSessionRecord
  readonly resume: ComicSessionResume
  /** The 0-based page furthest counted (or restored) in this open. */
  furthest(): number
  /** Whether the file page count differs from the Library's own page count (progress is approximate). */
  approximateProgress(): boolean
  /** Applies one settled navigation/state event: saves the exact place; only deliberate forward reading counts as progress. */
  settled(event: ComicSettledLike): boolean
  /** The reader closed: save the place and flush pending progress now. */
  close(): void
  /** Background/hidden: save the place and flush pending progress, without tearing down the session. */
  background(): void
  /** Unmount/route change/owner switch: flush what may be written once, then stop the writer. */
  dispose(): void
  /** In-memory place for tests/diagnostics. */
  place(): ComicPlaceRecord | null
}

const clamp01 = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0)
const clampPage = (page: number, count: number) => Math.min(Math.max(0, count - 1), Math.max(0, Math.round(page)))

export {
  comicErrorKey,
  comicReadinessKey,
  comicOfflineReady,
  detectLocalFormat,
  comicProgressApproximate,
  approximateComicPage,
  comicLibraryFraction,
  comicFormatKeys,
  isComicLocalFormat,
  imageSetNoticeKey,
  IMAGE_SET_NOTICE_KEYS,
  type ComicReadinessState,
  type ComicLocalFormat,
  type LocalFormat,
} from '~/data/reader/comicFormat'
import { comicLibraryFraction, approximateComicPage, comicProgressApproximate, isComicLocalFormat } from '~/data/reader/comicFormat'

export function createComicSession(options: ComicSessionOptions): ComicSession {
  const { memberId, entryId, record } = options
  const storage = options.storage
  const now = options.now ?? (() => Date.now())
  const active = () => !disposed && (options.isActive ? options.isActive() : true)
  const count = Math.max(1, Number.isFinite(record.pageCount) ? record.pageCount : 1)
  const identity: ComicPlaceIdentity = { sha256: record.hash, size: record.size, orderVersion: record.orderVersion }

  const saved = storage ? readComicPlace(storage, memberId, entryId) : null
  const exact = comicPlaceMatches(saved, { memberId, entryId, copy: identity, pageCount: count })
  const resumePage = exact ? clampPage(saved.page, count) : 0
  const resumeOffset = exact ? saved.offsetFraction : 0
  const resumeLayout = exact ? saved.layout : undefined

  const libraryFraction = comicLibraryFraction(options.progress.current(), options.progress.pageCount())
  const approximate = exact || !libraryFraction ? null : approximateComicPage(libraryFraction, count)
  const resume: ComicSessionResume = {
    page: resumePage,
    offsetFraction: resumeOffset,
    ...(resumeLayout ? { layout: resumeLayout } : {}),
    exact,
    approximate: approximate === null ? null : { page: approximate, fraction: libraryFraction },
  }

  let furthestSeen = resumePage
  let disposed = false
  let closed = false
  let lastEvent: ComicSettledLike | null = null
  let lastPlace: ComicPlaceRecord | null = exact ? saved : null

  const writer = new ProgressWriter({
    current: () => options.progress.current(),
    pageCount: () => options.progress.pageCount(),
    enabled: () => active() && options.progress.enabled(),
    write: (value) => {
      void options.progress.save(value)
    },
    ...(options.policy ? { policy: options.policy } : {}),
    ...(options.timers ? { timers: options.timers } : {}),
  })

  function layoutFor(event: ComicSettledLike): ComicPlaceLayout | undefined {
    const previous = lastPlace?.layout ?? saved?.layout
    const layout: Record<string, unknown> = {}
    if (event.mode === 'paged' || event.mode === 'vertical') layout.mode = event.mode
    if (event.fit === 'page' || event.fit === 'width') layout.fit = event.fit
    if (event.direction === 'ltr' || event.direction === 'rtl') layout.direction = event.direction
    if (event.rotation === 0 || event.rotation === 90 || event.rotation === 180 || event.rotation === 270) layout.rotation = event.rotation
    if (event.coverOffset === 0 || event.coverOffset === 1 || event.coverOffset === null) layout.coverOffset = event.coverOffset
    else if (previous?.coverOffset !== undefined) layout.coverOffset = previous.coverOffset
    if (event.pairing === 'cover' || event.pairing === 'offset' || event.pairing === null) layout.pairing = event.pairing
    else if (previous?.pairing !== undefined) layout.pairing = previous.pairing
    return Object.keys(layout).length ? (layout as ComicPlaceLayout) : previous
  }

  function persistPlace(event: ComicSettledLike | null): ComicPlaceRecord | null {
    if (!active()) return lastPlace
    const ordinal = clampPage(event ? event.ordinal : lastEvent?.ordinal ?? resumePage, count)
    const offsetFraction = clamp01(event ? event.offsetFraction : lastEvent?.offsetFraction ?? resumeOffset)
    const layout = event ? layoutFor(event) : lastPlace?.layout ?? resumeLayout
    if (!storage) {
      lastPlace = {
        version: 1,
        memberId,
        entryId,
        copy: identity,
        page: ordinal,
        offsetFraction,
        ...(layout ? { layout } : {}),
        updatedAt: new Date(now()).toISOString(),
      }
      options.onPlace?.(lastPlace)
      return lastPlace
    }
    const written = writeComicPlace(storage, {
      memberId,
      entryId,
      copy: identity,
      page: ordinal,
      offsetFraction,
      ...(layout ? { layout } : {}),
      updatedAt: new Date(now()).toISOString(),
    })
    if (written) {
      lastPlace = written
      options.onPlace?.(written)
    }
    return written
  }

  /** The ordered `furthestVisible` of an event, clamped to the file's page range. */
  const furthestOf = (event: ComicSettledLike) =>
    clampPage(Number.isFinite(event.furthestVisible) ? event.furthestVisible : event.ordinal, count)

  function settled(event: ComicSettledLike): boolean {
    if (!active()) return false
    if (event.pageCount !== count && Number.isFinite(event.pageCount)) return false
    // A stale event from an older open cannot be told apart here; the caller owns the surface and
    // disposes its session before another opens.
    lastEvent = event
    persistPlace(event)
    const furthest = furthestOf(event)
    const deliberate = event.reason === 'turn' || event.reason === 'scroll'
    if (deliberate) {
      writer.reading()
      if (furthest > furthestSeen) {
        furthestSeen = furthest
        writer.saw((furthest + 1) / count)
      }
    } else {
      // Restores, opens, jumps, mode/zoom/rotation/fit/resize changes and backwards turns set the
      // baseline for later turns but never write progress by themselves.
      furthestSeen = Math.max(furthestSeen, furthest)
    }
    return true
  }

  function flushProgress() {
    if (active()) writer.flush()
  }

  function background() {
    if (!active()) return
    persistPlace(null)
    flushProgress()
  }

  function close() {
    if (closed) return
    closed = true
    if (!active()) {
      writer.dispose()
      return
    }
    persistPlace(lastEvent)
    flushProgress()
  }

  function dispose() {
    if (disposed) return
    close()
    disposed = true
    writer.dispose()
  }

  return {
    record,
    resume,
    furthest: () => furthestSeen,
    approximateProgress: () => comicProgressApproximate(count, options.progress.pageCount()),
    settled,
    close,
    background,
    dispose,
    place: () => lastPlace,
  }
}

/**
 * App wiring for the Book route: one active comic session per `open(record, entry)`.
 * The caller mounts `ComicReader` with the returned `resume` (initial page/offset/
 * layout), forwards `settled` events to `session.settled(event)`, and calls
 * `close`/`release` on close/unmount. Backgrounding (`visibilitychange` hidden)
 * saves the place and flushes pending progress without relying on unload.
 */
export function useComicSession() {
  const sessionStore = useSessionStore()
  const readerStore = useReaderStore()
  let current: ComicSession | null = null
  let detach: (() => void) | null = null

  const storage = import.meta.client && typeof window !== 'undefined' ? window.localStorage : undefined

  function open(record: ComicRecord, entry: LibraryEntry): ComicSession | null {
    const memberId = sessionStore.member?.id
    if (!memberId || !isComicLocalFormat(record.format)) return null
    release()
    const session = createComicSession({
      memberId,
      entryId: entry.id,
      record: {
        id: record.id,
        hash: record.hash,
        size: record.size,
        orderVersion: record.orderVersion,
        pageCount: record.pageCount,
        format: record.format,
      },
      ...(storage ? { storage } : {}),
      progress: {
        current: () => progressOf((readerStore.current(entry.id) ?? entry).latestSession),
        pageCount: () => {
          const live = readerStore.current(entry.id) ?? entry
          return pageCountOf(live)
        },
        enabled: () => (readerStore.current(entry.id) ?? entry).status === 'reading',
        save: (value) => {
          const live = readerStore.current(entry.id) ?? entry
          void readerStore.saveProgress(live, value)
        },
      },
      isActive: () => sessionStore.member?.id === memberId,
    })
    current = session
    if (import.meta.client && typeof document !== 'undefined') {
      const onVisibility = () => {
        if (document.visibilityState === 'hidden') current?.background()
      }
      const onPageHide = () => current?.background()
      document.addEventListener('visibilitychange', onVisibility)
      window.addEventListener('pagehide', onPageHide)
      detach = () => {
        document.removeEventListener('visibilitychange', onVisibility)
        window.removeEventListener('pagehide', onPageHide)
      }
    }
    return session
  }

  function close() {
    current?.close()
    current = null
    detach?.()
    detach = null
  }

  function release() {
    current?.dispose()
    current = null
    detach?.()
    detach = null
  }

  return { open, close, release, current: () => current }
}

export { clearComicPlace }
