import { describe, expect, it, vi } from 'vitest'
import {
  approximateComicPage,
  comicErrorKey,
  comicLibraryFraction,
  comicOfflineReady,
  comicProgressApproximate,
  comicReadinessKey,
  detectLocalFormat,
  type ComicSettledLike,
  type ComicSessionRecord,
} from '@/composables/useComicSession'
import {
  COMIC_PLACE_VERSION,
  clearAllComicPlaces,
  clearComicPlace,
  clearComicPlacesForMember,
  comicPlaceMatches,
  readComicPlace,
  writeComicPlace,
  type ComicPlaceIdentity,
} from '@/data/reader/comicPlace'
import { createComicSession, type ComicSessionOptions } from '@/composables/useComicSession'
import type { DeviceStorage } from '@/data/localData'
import type { ProgressValue } from '@/data/progress'
import type { ReaderReadiness } from '@libellus/reader-engine/types'
import type { Timers } from '@/data/reader/progress'

/**
 * Comic reading session (I1): versioned local place keyed to the exact copy,
 * gated Library progress via the prose ProgressWriter, approximate/percent
 * handling, one-page path, lifecycle fences and safe error/readiness keys.
 * Pure Node, fake timers/storage.
 */

const MEMBER = 'member-1'
const ENTRY = 'entry-1'
const HASH = 'a'.repeat(64)

function memoryStorage(): DeviceStorage & { keys(): string[]; dump(): Map<string, string> } {
  const items = new Map<string, string>()
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
    get length() {
      return items.size
    },
    key: (index) => [...items.keys()][index] ?? null,
    keys: () => [...items.keys()].sort(),
    dump: () => new Map(items),
  }
}

function clock(start = 0) {
  let now = start
  const queue: { at: number; fn: () => void; handle: object }[] = []
  const timers: Timers = {
    set: (fn, ms) => {
      const handle = {}
      queue.push({ at: now + ms, fn, handle })
      return handle
    },
    clear: (handle) => {
      const index = queue.findIndex((entry) => entry.handle === handle)
      if (index >= 0) queue.splice(index, 1)
    },
    now: () => now,
  }
  return {
    timers,
    now: () => now,
    advance(ms: number) {
      now += ms
      for (const entry of [...queue].sort((a, b) => a.at - b.at)) {
        if (entry.at <= now) {
          const index = queue.findIndex((item) => item.handle === entry.handle)
          if (index >= 0) queue.splice(index, 1)
          entry.fn()
        }
      }
    },
  }
}

function record(overrides: Partial<ComicSessionRecord> = {}): ComicSessionRecord {
  return { id: 'copy-1', hash: HASH, size: 2075, orderVersion: 1, pageCount: 5, format: 'pdf', ...overrides }
}

function sessionOptions(overrides: Partial<ComicSessionOptions> & { storage?: DeviceStorage } = {}): {
  options: ComicSessionOptions
  writes: ProgressValue[]
  storage: DeviceStorage
  clock: ReturnType<typeof clock>
} {
  const storage = (overrides.storage as DeviceStorage | undefined) ?? memoryStorage()
  const writes: ProgressValue[] = []
  const time = clock()
  const options: ComicSessionOptions = {
    memberId: MEMBER,
    entryId: ENTRY,
    record: record(),
    storage,
    timers: time.timers,
    now: time.now,
    progress: {
      current: () => null,
      pageCount: () => 300,
      enabled: () => true,
      save: (value) => void writes.push(value),
    },
    ...overrides,
  }
  return { options, writes, storage, clock: time }
}

function settled(overrides: Partial<ComicSettledLike> = {}): ComicSettledLike {
  return { reason: 'open', ordinal: 0, pageCount: 5, furthestVisible: 0, offsetFraction: 0, mode: 'paged', fit: 'page', direction: 'ltr', rotation: 0, ...overrides }
}

describe('comic local place (versioned, exact copy)', () => {
  it('round-trips a v1 place with page, offset and per-copy layout under the libellus prefix', () => {
    const storage = memoryStorage()
    const copy: ComicPlaceIdentity = { sha256: HASH, size: 2075, orderVersion: 1 }
    const written = writeComicPlace(storage, {
      memberId: MEMBER,
      entryId: ENTRY,
      copy,
      page: 2,
      offsetFraction: 0.4,
      layout: { mode: 'vertical', fit: 'width', direction: 'rtl', coverOffset: 1, pairing: 'cover', rotation: 90 },
      updatedAt: '2026-12-26T10:00:00.000Z',
    })
    expect(written?.version).toBe(COMIC_PLACE_VERSION)
    expect(storage.keys()).toEqual([`libellus.comic.place.${MEMBER}.${ENTRY}`])
    const read = readComicPlace(storage, MEMBER, ENTRY)
    expect(read).toEqual(written)
    expect(read?.page).toBe(2)
    expect(read?.offsetFraction).toBe(0.4)
    expect(read?.layout?.direction).toBe('rtl')
    expect(comicPlaceMatches(read, { memberId: MEMBER, entryId: ENTRY, copy, pageCount: 5 })).toBe(true)
  })

  it('matches only the same member, entry and full copy identity (hash, size, order version)', () => {
    const storage = memoryStorage()
    writeComicPlace(storage, { memberId: MEMBER, entryId: ENTRY, copy: { sha256: HASH, size: 2075, orderVersion: 1 }, page: 3, offsetFraction: 0 })
    const place = readComicPlace(storage, MEMBER, ENTRY)
    expect(comicPlaceMatches(place, { memberId: MEMBER, entryId: ENTRY, copy: { sha256: HASH, size: 2075, orderVersion: 1 }, pageCount: 5 })).toBe(true)
    expect(comicPlaceMatches(place, { memberId: MEMBER, entryId: ENTRY, copy: { sha256: 'b'.repeat(64), size: 2075, orderVersion: 1 }, pageCount: 5 })).toBe(false)
    expect(comicPlaceMatches(place, { memberId: MEMBER, entryId: ENTRY, copy: { sha256: HASH, size: 2076, orderVersion: 1 }, pageCount: 5 })).toBe(false)
    expect(comicPlaceMatches(place, { memberId: MEMBER, entryId: ENTRY, copy: { sha256: HASH, size: 2075, orderVersion: 2 }, pageCount: 5 })).toBe(false)
    expect(comicPlaceMatches(place, { memberId: 'other', entryId: ENTRY, copy: { sha256: HASH, size: 2075, orderVersion: 1 }, pageCount: 5 })).toBe(false)
    expect(comicPlaceMatches(place, { memberId: MEMBER, entryId: ENTRY, copy: { sha256: HASH, size: 2075, orderVersion: 1 }, pageCount: 2 })).toBe(false)
  })

  it('ignores bad JSON, wrong versions and clamped invalid offsets; clearing removes libellus keys', () => {
    const storage = memoryStorage()
    storage.setItem(`libellus.comic.place.${MEMBER}.${ENTRY}`, '{oops')
    expect(readComicPlace(storage, MEMBER, ENTRY)).toBeNull()
    storage.setItem(`libellus.comic.place.${MEMBER}.${ENTRY}`, JSON.stringify({ version: 99, memberId: MEMBER, entryId: ENTRY }))
    expect(readComicPlace(storage, MEMBER, ENTRY)).toBeNull()
    writeComicPlace(storage, { memberId: MEMBER, entryId: ENTRY, copy: { sha256: HASH, size: 1, orderVersion: 1 }, page: 1, offsetFraction: 4 })
    expect(readComicPlace(storage, MEMBER, ENTRY)?.offsetFraction).toBe(1)
    clearComicPlace(storage, MEMBER, ENTRY)
    expect(storage.keys()).toEqual([])
    writeComicPlace(storage, { memberId: MEMBER, entryId: 'a', copy: { sha256: HASH, size: 1, orderVersion: 1 }, page: 0, offsetFraction: 0 })
    writeComicPlace(storage, { memberId: MEMBER, entryId: 'b', copy: { sha256: HASH, size: 1, orderVersion: 1 }, page: 0, offsetFraction: 0 })
    clearComicPlacesForMember(storage, MEMBER)
    expect(storage.keys()).toEqual([])
    writeComicPlace(storage, { memberId: 'other', entryId: 'a', copy: { sha256: HASH, size: 1, orderVersion: 1 }, page: 0, offsetFraction: 0 })
    clearAllComicPlaces(storage)
    expect(storage.keys()).toEqual([])
  })

  it('resumes the exact saved page/offset/layout for the matching copy only; other copies start at page one', () => {
    const storage = memoryStorage()
    writeComicPlace(storage, {
      memberId: MEMBER,
      entryId: ENTRY,
      copy: { sha256: HASH, size: 2075, orderVersion: 1 },
      page: 3,
      offsetFraction: 0.75,
      layout: { mode: 'paged', fit: 'width', direction: 'rtl' },
    })
    const first = createComicSession(sessionOptions({ storage, progress: { current: () => ({ page: 120 }), pageCount: () => 300, enabled: () => true, save: () => { /* no-op */ } } }).options)
    expect(first.resume).toMatchObject({ page: 3, offsetFraction: 0.75, exact: true })
    expect(first.resume.layout).toMatchObject({ mode: 'paged', fit: 'width', direction: 'rtl' })
    expect(first.resume.approximate).toBeNull()

    const otherCopy = createComicSession(
      sessionOptions({
        storage,
        record: record({ hash: 'b'.repeat(64) }),
        progress: { current: () => ({ page: 120 }), pageCount: () => 300, enabled: () => true, save: () => { /* no-op */ } },
      }).options,
    )
    expect(otherCopy.resume).toMatchObject({ page: 0, offsetFraction: 0, exact: false })
    // A clearly marked approximate jump is offered from the Library fraction, never applied automatically.
    expect(otherCopy.resume.approximate?.page).toBe(1)
    expect(otherCopy.resume.approximate?.fraction).toBeCloseTo(0.4)
  })
})

describe('gated Library progress (no progress from restore/jump/zoom/rotation/backwards)', () => {
  it('writes nothing for open, restore, jump, mode/direction/pairing/fit/zoom/rotation, resize or a backwards turn', () => {
    const { options, writes, clock: time } = sessionOptions({ progress: { current: () => null, pageCount: () => 300, enabled: () => true, save: (value) => void writes.push(value) } })
    const session = createComicSession(options)
    session.settled(settled({ reason: 'open' }))
    session.settled(settled({ reason: 'restore', ordinal: 1, furthestVisible: 1 }))
    session.settled(settled({ reason: 'jump', ordinal: 2, furthestVisible: 2 }))
    session.settled(settled({ reason: 'mode', ordinal: 2, furthestVisible: 2, mode: 'vertical' }))
    session.settled(settled({ reason: 'direction', ordinal: 2, furthestVisible: 2, direction: 'rtl' }))
    session.settled(settled({ reason: 'pairing', ordinal: 2, furthestVisible: 2 }))
    session.settled(settled({ reason: 'fit', ordinal: 2, furthestVisible: 2, fit: 'width' }))
    session.settled(settled({ reason: 'zoom', ordinal: 2, furthestVisible: 2 }))
    session.settled(settled({ reason: 'rotation', ordinal: 2, furthestVisible: 2, rotation: 90 }))
    session.settled(settled({ reason: 'resize', ordinal: 2, furthestVisible: 2 }))
    // Backwards turn (furthest below the baseline set by the jump).
    session.settled(settled({ reason: 'turn', ordinal: 1, furthestVisible: 1 }))
    time.advance(120_000)
    session.close()
    expect(writes).toEqual([])
  })

  it('counts one settled forward turn after the baseline, then respects the idle 10 s / minimum 60 s cadence', () => {
    const { options, writes, clock: time } = sessionOptions()
    const session = createComicSession(options)
    session.settled(settled({ reason: 'jump', ordinal: 2, furthestVisible: 2 }))
    // Turn back below the jump baseline: no write.
    session.settled(settled({ reason: 'turn', ordinal: 1, furthestVisible: 1 }))
    // Turn forward but still not past the baseline: no write.
    session.settled(settled({ reason: 'turn', ordinal: 2, furthestVisible: 2 }))
    time.advance(120_000)
    expect(writes).toEqual([])
    // Past the baseline: (3 + 1) / 5 = 0.8 of the Library's 300 pages = 240.
    session.settled(settled({ reason: 'turn', ordinal: 3, furthestVisible: 3 }))
    expect(writes).toEqual([])
    time.advance(9_999)
    expect(writes).toEqual([])
    time.advance(1)
    expect(writes).toEqual([{ page: 240 }])
    // Next forward page: idle 10 s, minimum 60 s since the last write (50 s away).
    session.settled(settled({ reason: 'turn', ordinal: 4, furthestVisible: 4 }))
    time.advance(59_999)
    expect(writes).toEqual([{ page: 240 }])
    time.advance(1)
    expect(writes).toEqual([{ page: 240 }, { page: 300 }])
    session.close()
    expect(writes).toEqual([{ page: 240 }, { page: 300 }])
  })

  it('counts vertical settled scroll only when the window advances; a zoom/rotation does not cancel pending progress', () => {
    const { options, writes, clock: time } = sessionOptions()
    const session = createComicSession(options)
    session.settled(settled({ reason: 'restore', ordinal: 0, furthestVisible: 0, mode: 'vertical' }))
    session.settled(settled({ reason: 'scroll', ordinal: 0, furthestVisible: 0, mode: 'vertical', offsetFraction: 0 }))
    time.advance(10_000)
    expect(writes).toEqual([])
    session.settled(settled({ reason: 'scroll', ordinal: 1, furthestVisible: 1, mode: 'vertical', offsetFraction: 0.2 }))
    session.settled(settled({ reason: 'zoom', ordinal: 1, furthestVisible: 1 }))
    time.advance(10_000)
    // (1 + 1) / 5 = 0.4 -> 120 pages.
    expect(writes).toEqual([{ page: 120 }])
  })

  it('uses percent when the Library has no page count, and labels a page count differing from the file', () => {
    const percent = sessionOptions({ progress: { current: () => null, pageCount: () => null, enabled: () => true, save: (value) => void percent.writes.push(value) } })
    const session = createComicSession(percent.options)
    expect(session.approximateProgress()).toBe(false)
    session.settled(settled({ reason: 'restore', ordinal: 0, furthestVisible: 0 }))
    session.settled(settled({ reason: 'turn', ordinal: 1, furthestVisible: 1 }))
    percent.clock.advance(10_000)
    expect(percent.writes).toEqual([{ percent: 40 }])
    expect(comicProgressApproximate(5, 300)).toBe(true)
    expect(comicProgressApproximate(5, 5)).toBe(false)
    expect(comicProgressApproximate(5, null)).toBe(false)
    expect(comicLibraryFraction({ page: 120 }, 300)).toBeCloseTo(0.4)
    expect(comicLibraryFraction({ percent: 40 }, null)).toBeCloseTo(0.4)
    expect(approximateComicPage(0.4, 5)).toBe(1)
    expect(approximateComicPage(0, 5)).toBeNull()
    expect(approximateComicPage(1, 5)).toBeNull()
  })

  it('one-page volume writes no synthetic progress; a not-reading entry writes none; close flushes a pending write', () => {
    const one = sessionOptions({ record: record({ pageCount: 1 }) })
    const onePage = createComicSession(one.options)
    onePage.settled(settled({ reason: 'restore', ordinal: 0, furthestVisible: 0 }))
    onePage.settled(settled({ reason: 'turn', ordinal: 0, furthestVisible: 0 }))
    one.clock.advance(120_000)
    onePage.close()
    expect(one.writes).toEqual([])

    const want = sessionOptions({ progress: { current: () => null, pageCount: () => 300, enabled: () => false, save: (value) => void want.writes.push(value) } })
    const wantToRead = createComicSession(want.options)
    wantToRead.settled(settled({ reason: 'restore', ordinal: 0, furthestVisible: 0 }))
    wantToRead.settled(settled({ reason: 'turn', ordinal: 1, furthestVisible: 1 }))
    want.clock.advance(120_000)
    wantToRead.close()
    expect(want.writes).toEqual([])

    const close = sessionOptions()
    const pending = createComicSession(close.options)
    pending.settled(settled({ reason: 'restore', ordinal: 0, furthestVisible: 0 }))
    pending.settled(settled({ reason: 'turn', ordinal: 1, furthestVisible: 1 }))
    expect(close.writes).toEqual([])
    pending.close()
    expect(close.writes).toEqual([{ page: 120 }])
  })

  it('saves the exact place after every settled reason, on background and on close', () => {
    const { options, storage, clock: time } = sessionOptions()
    const session = createComicSession(options)
    session.settled(settled({ reason: 'restore', ordinal: 2, offsetFraction: 0.3, mode: 'vertical', direction: 'rtl', fit: 'width' }))
    expect(readComicPlace(storage, MEMBER, ENTRY)).toMatchObject({ page: 2, offsetFraction: 0.3, layout: { mode: 'vertical', direction: 'rtl', fit: 'width' } })
    session.settled(settled({ reason: 'jump', ordinal: 4, offsetFraction: 0 }))
    time.advance(1000)
    expect(readComicPlace(storage, MEMBER, ENTRY)?.page).toBe(4)
    // Background flush writes the place and any pending progress without tearing down.
    session.settled(settled({ reason: 'turn', ordinal: 4, furthestVisible: 4 }))
    // (backwards turn from jump baseline 4, so no pending progress)
    session.background()
    expect(readComicPlace(storage, MEMBER, ENTRY)?.page).toBe(4)
    session.close()
    expect(readComicPlace(storage, MEMBER, ENTRY)?.page).toBe(4)
  })
})

describe('lifecycle fences and safe boundary keys', () => {
  it('stops all writes and place saves once the owner/session fence becomes inactive or the session is disposed', () => {
    let active = true
    const { options, writes, storage, clock: time } = sessionOptions({
      isActive: () => active,
      progress: { current: () => null, pageCount: () => 300, enabled: () => true, save: (value) => void writes.push(value) },
    })
    const session = createComicSession(options)
    session.settled(settled({ reason: 'restore', ordinal: 0, furthestVisible: 0 }))
    session.settled(settled({ reason: 'turn', ordinal: 1, furthestVisible: 1 }))
    active = false
    // Owner switched between scheduling and the timer/close: nothing commits or saves.
    time.advance(120_000)
    expect(session.settled(settled({ reason: 'turn', ordinal: 2, furthestVisible: 2 }))).toBe(false)
    // The place saved by the last deliberate turn stays; the ignored event and timer wrote nothing.
    expect(readComicPlace(storage, MEMBER, ENTRY)?.page).toBe(1)
    session.close()
    session.dispose()
    expect(writes).toEqual([])
  })

  it('disposes the pending writer timer and accepts a settled event only for the session page count', () => {
    const { options, writes, clock: time } = sessionOptions()
    const session = createComicSession(options)
    expect(session.settled(settled({ pageCount: 9 }))).toBe(false)
    session.settled(settled({ reason: 'restore', ordinal: 0, furthestVisible: 0 }))
    session.settled(settled({ reason: 'turn', ordinal: 1, furthestVisible: 1 }))
    // Leaving/unmounting flushes what was already read once, then stops the timer.
    session.dispose()
    expect(writes).toEqual([{ page: 120 }])
    time.advance(120_000)
    expect(writes).toEqual([{ page: 120 }])
    session.dispose()
  })

  it('maps stable error/readiness keys and classifies local formats structurally', () => {
    expect(comicErrorKey('protected')).toBe('comics.error.protected')
    expect(comicReadinessKey('missing_copy')).toBe('comics.readiness.missing_copy')
    const ready: ReaderReadiness = { state: 'ready', copyPresent: true, offlineReady: true }
    const cold: ReaderReadiness = { state: 'cold_offline', copyPresent: true, offlineReady: false }
    expect(comicOfflineReady(ready)).toBe(true)
    expect(comicOfflineReady(cold)).toBe(false)
    const encode = (text: string) => new TextEncoder().encode(text)
    expect(detectLocalFormat({ header: encode('%PDF-1.7\n') })).toBe('pdf')
    expect(detectLocalFormat({ header: encode('PK\x03\x04'), name: 'book.bin' })).toBe('epub')
    expect(detectLocalFormat({ header: encode('hello, not a pdf') })).toBeNull()
    // A ZIP container keeps the EPUB attempt (the EPUB reader refuses CBZ with not_epub).
    expect(detectLocalFormat({ header: encode('PK\x03\x04'), name: 'book.cbz' })).toBe('epub')
    expect(detectLocalFormat({ name: 'book.cbz', mime: 'application/vnd.comicbook+zip' })).toBeNull()
    expect(detectLocalFormat({ name: 'cover.jpg', mime: 'image/jpeg' })).toBeNull()
    expect(detectLocalFormat({ name: 'volume.pdf', mime: '' })).toBe('pdf')
    expect(detectLocalFormat({ name: 'book.epub', mime: 'application/epub+zip' })).toBe('epub')
    // An EPUB-looking extension never beats the PDF structure.
    expect(detectLocalFormat({ header: encode('%PDF-1.4'), name: 'misnamed.epub', mime: 'application/epub+zip' })).toBe('pdf')
  })

  it('accepts an injectable save spy without the progress writer leaking timers', () => {
    const save = vi.fn()
    const time = clock()
    const session = createComicSession(
      sessionOptions({
        timers: time.timers,
        progress: { current: () => null, pageCount: () => 300, enabled: () => true, save },
      }).options,
    )
    session.settled(settled({ reason: 'restore', ordinal: 0, furthestVisible: 0 }))
    session.settled(settled({ reason: 'turn', ordinal: 1, furthestVisible: 1 }))
    time.advance(10_000)
    expect(save).toHaveBeenCalledWith({ page: 120 })
  })
})

describe('pairing and cover offset persistence from settled events', () => {
  it('restores pairing/coverOffset captured from events for the same copy and rejects another copy', () => {
    const storage = memoryStorage()
    const first = createComicSession(sessionOptions({ storage }).options)
    first.settled(settled({ reason: 'pairing', coverOffset: 1, pairing: null }))
    expect(first.place()?.layout).toMatchObject({ coverOffset: 1, pairing: null })
    first.settled(settled({ reason: 'pairing', coverOffset: 0, pairing: 'cover' }))
    expect(first.place()?.layout).toMatchObject({ coverOffset: 0, pairing: 'cover' })

    const restored = createComicSession(sessionOptions({ storage }).options)
    expect(restored.resume.exact).toBe(true)
    expect(restored.resume.layout).toMatchObject({ coverOffset: 0, pairing: 'cover' })

    const other = createComicSession(sessionOptions({ storage, record: record({ hash: 'b'.repeat(64) }) }).options)
    expect(other.resume.exact).toBe(false)
    expect(other.resume.layout).toBeUndefined()
    expect(other.place()).toBeNull()
  })

  it('keeps previous values for omitted fields, lets null clear, and leaves absent defaults out', () => {
    const fresh = createComicSession(sessionOptions().options)
    fresh.settled(settled({ reason: 'open' }))
    expect(fresh.place()?.layout).not.toHaveProperty('coverOffset')
    expect(fresh.place()?.layout).not.toHaveProperty('pairing')

    const storage = memoryStorage()
    const session = createComicSession(sessionOptions({ storage }).options)
    session.settled(settled({ reason: 'pairing', coverOffset: 1, pairing: 'offset' }))
    session.settled(settled({ reason: 'mode', mode: 'vertical' }))
    expect(session.place()?.layout).toMatchObject({ coverOffset: 1, pairing: 'offset', mode: 'vertical' })
    expect(session.place()?.layout).toHaveProperty('coverOffset', 1)
    expect(session.place()?.layout).toHaveProperty('pairing', 'offset')

    session.settled(settled({ reason: 'pairing', mode: 'vertical', coverOffset: null, pairing: null }))
    expect(session.place()?.layout).toHaveProperty('coverOffset', null)
    expect(session.place()?.layout).toHaveProperty('pairing', null)

    const restored = createComicSession(sessionOptions({ storage }).options)
    expect(restored.resume.exact).toBe(true)
    expect(restored.resume.layout).toMatchObject({ coverOffset: null, pairing: null, mode: 'vertical' })
  })
})
