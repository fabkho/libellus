import { describe, expect, it } from 'vitest'
import type { BookSnapshot } from '@/data/books'
import { createLibrary, type LibraryEntry } from '@/data/library'
import {
  convertProgress,
  NO_PROGRESS,
  ownTotal,
  pageCountOf,
  PAGE_CEILING,
  progressGain,
  progressIn,
  progressMax,
  progressFraction,
  progressModeFor,
  progressOf,
  progressPercentOf,
  progressReachedEnd,
  progressValueOf,
  sameProgress,
} from '@/data/progress'
import { addDays, isoDay } from '@/utils/dates'
import { signUpMember } from './support/member'

function required<T>(value: T | null | undefined, what: string): T {
  if (value == null) throw new Error(`Fixture failed: no ${what}`)
  return value
}
import { runTitle, TEST_PUBLISHER, uniqueAppleId } from './support/stack'

/**
 * Reading progress (issue #39) through the repository, against the local
 * stack, as real signed-in members: a page or a percent on the open read, the
 * latest value only, the database's refusals as codes, finishing keeps the
 * value on the closed read, Read again starts with none. The pure helpers the
 * sheet and the cards use are checked without the stack.
 */

function book(title: string, pageCount: number | null = 480): BookSnapshot {
  return {
    title: runTitle(title),
    authors: ['Susanna Clarke'],
    isbn13: null,
    isbn10: null,
    pageCount,
    year: 2020,
    language: 'en',
    publisher: TEST_PUBLISHER,
    description: null,
    coverUrl: null,
    coverThumbhash: null,
    coverColors: null,
    source: 'apple',
    appleId: uniqueAppleId(),
    openLibraryEditionKey: null,
    openLibraryWorkKey: null,
  }
}

const today = isoDay()

async function reading(title: string, pageCount: number | null = 480) {
  const member = await signUpMember()
  const library = createLibrary(member.client)
  const added = await library.addToLibrary(book(title, pageCount), { status: 'reading', startedOn: addDays(today, -3) })
  return { member, library, entry: added.data as LibraryEntry }
}

describe('updateProgress', () => {
  it('starts with none, then keeps the page on the open read', async () => {
    const { library, entry } = await reading('Piranesi')
    expect(entry.latestSession).toMatchObject({ progressPage: null, progressPercent: null, progressUpdatedAt: null })

    const { data, error } = await library.updateProgress(entry.id, { page: 212 })

    expect(error).toBeNull()
    expect(data).toMatchObject({
      id: entry.id,
      status: 'reading',
      latestSession: { outcome: null, progressPage: 212, progressPercent: null },
    })
    expect(required(data, 'progress').latestSession?.progressUpdatedAt).toEqual(expect.any(String))
    // What a list loads is the same.
    const listed = required((await library.entries('reading')).data, 'entries').find((e) => e.id === entry.id)
    expect(listed?.latestSession).toMatchObject({ progressPage: 212 })
  })

  it('keeps only the latest value: a new page replaces it, a percent replaces a page', async () => {
    const { library, entry } = await reading('Jonathan Strange')
    await library.updateProgress(entry.id, { page: 120 })
    await library.updateProgress(entry.id, { page: 40 })
    expect(progressOf(required((await library.entry(entry.id)).data, 'entry').latestSession)).toEqual({ page: 40 })

    const { data } = await library.updateProgress(entry.id, { percent: 45 })

    expect(progressOf(required(data, 'progress').latestSession)).toEqual({ percent: 45 })
    expect(required(data, 'progress').latestSession).toMatchObject({ progressPage: null, progressPercent: 45 })
    expect((await library.sessions(entry.id)).data).toHaveLength(1)
  })

  it('takes the last page and page 0, and a percentage on a Book without a page count', async () => {
    const { library, entry } = await reading('Last page')
    expect(required((await library.updateProgress(entry.id, { page: 480 })).data, 'progress').latestSession).toMatchObject({ progressPage: 480 })
    expect(required((await library.updateProgress(entry.id, { page: 0 })).data, 'progress').latestSession).toMatchObject({ progressPage: 0 })

    const bare = await reading('No page count', null)
    const { data } = await bare.library.updateProgress(bare.entry.id, { percent: 30 })
    expect(required(data, 'progress').latestSession).toMatchObject({ progressPercent: 30, progressPage: null })
  })

  it('goes back to none with NO_PROGRESS, not to page 0 (Undo of a first save, #104)', async () => {
    const { library, entry } = await reading('Cleared')
    await library.updateProgress(entry.id, { page: 120 }, undefined, today)

    const { data, error } = await library.updateProgress(entry.id, NO_PROGRESS, undefined, today)

    expect(error).toBeNull()
    expect(required(data, 'progress').latestSession).toMatchObject({ progressPage: null, progressPercent: null, progressUpdatedAt: null })
    expect(progressOf(required(data, 'progress').latestSession)).toBeNull()
    // The same from a percent, and together with her own total.
    await library.updateProgress(entry.id, { percent: 30 }, undefined, today)
    const withTotal = await library.updateProgress(entry.id, NO_PROGRESS, { pageCount: 300 }, today)
    expect(withTotal.data).toMatchObject({ pageCountOverride: 300, latestSession: { progressPage: null, progressPercent: null } })
    // Nothing to clear is no error; a later value is a first value again.
    expect((await library.updateProgress(entry.id, NO_PROGRESS)).error).toBeNull()
    expect(required((await library.updateProgress(entry.id, { page: 5 })).data, 'progress').latestSession).toMatchObject({ progressPage: 5 })
  })

  it('refuses a page past the page count, a percent over 100 and negative numbers', async () => {
    const { library, entry } = await reading('Out of range')
    await library.updateProgress(entry.id, { page: 100 })

    expect((await library.updateProgress(entry.id, { page: 481 })).error).toBe('progress_invalid')
    expect((await library.updateProgress(entry.id, { page: -1 })).error).toBe('progress_invalid')
    expect((await library.updateProgress(entry.id, { percent: 101 })).error).toBe('progress_invalid')
    expect((await library.updateProgress(entry.id, { percent: -1 })).error).toBe('progress_invalid')
    // Nothing of that reached the read.
    expect(progressOf(required((await library.entry(entry.id)).data, 'entry').latestSession)).toEqual({ page: 100 })
  })

  it('is refused without an open read', async () => {
    const member = await signUpMember()
    const library = createLibrary(member.client)
    const want = required((await library.addToLibrary(book('Not started'))).data, 'want entry')
    const done = required((await library.addToLibrary(book('Done'), { status: 'finished', endedOn: today })).data, 'done entry')

    expect((await library.updateProgress(want.id, { page: 10 })).error).toBe('not_reading')
    expect((await library.updateProgress(done.id, { page: 10 })).error).toBe('not_reading')
  })

  it('does not find another member\'s entry', async () => {
    const mine = await reading('Mine')
    const other = await signUpMember()
    const { error } = await createLibrary(other.client).updateProgress(mine.entry.id, { page: 10 })
    expect(error).toBe('entry_not_found')
    expect(required((await mine.library.entry(mine.entry.id)).data, 'entry').latestSession).toMatchObject({ progressPage: null })
  })

  it('is refused offline before anything is sent', async () => {
    const { member, entry } = await reading('Offline')
    const offline = createLibrary(member.client, { online: () => false })
    expect(await offline.updateProgress(entry.id, { page: 10 })).toEqual({ data: null, error: 'offline' })
    const online = createLibrary(member.client)
    expect(required((await online.entry(entry.id)).data, 'entry').latestSession).toMatchObject({ progressPage: null })
  })

  it('stays on the closed read when it is finished or abandoned, and Read again starts with none', async () => {
    const { library, entry } = await reading('Kept')
    await library.updateProgress(entry.id, { page: 300 })

    const finished = await library.finish(entry.id, { endedOn: today })
    expect(required(finished.data, 'finished').latestSession).toMatchObject({ outcome: 'finished', progressPage: 300 })
    expect((await library.updateProgress(entry.id, { page: 310 })).error).toBe('not_reading')

    const again = await library.readAgain(entry.id, today)
    expect(required(again.data, 'again').latestSession).toMatchObject({ outcome: null, progressPage: null, progressPercent: null, progressUpdatedAt: null })

    await library.updateProgress(entry.id, { percent: 60 })
    const abandoned = await library.abandon(entry.id, { endedOn: today })
    expect(required(abandoned.data, 'abandoned').latestSession).toMatchObject({ outcome: 'abandoned', progressPercent: 60 })
    // The earlier read kept its own value.
    const sessions = required((await library.sessions(entry.id)).data, 'sessions')
    expect(sessions.map((s) => s.progressPage ?? s.progressPercent)).toEqual([60, 300])
  })
})

describe('the member\'s own page count (#60)', () => {
  it('starts with none: the entry carries the edition\'s page count as it was', async () => {
    const { entry } = await reading('No total yet')
    expect(entry.pageCountOverride).toBeNull()
    expect(pageCountOf(entry)).toBe(480)
  })

  it('sets a total with the page in one call, and takes pages past the edition\'s', async () => {
    const { library, entry } = await reading('Ebook')
    expect((await library.updateProgress(entry.id, { page: 500 })).error).toBe('progress_invalid')

    const { data, error } = await library.updateProgress(entry.id, { page: 500 }, { pageCount: 560 })

    expect(error).toBeNull()
    expect(data).toMatchObject({ pageCountOverride: 560, book: { pageCount: 480 }, latestSession: { progressPage: 500 } })
    expect(pageCountOf(required(data, 'progress'))).toBe(560)
    // What every list and the entry load carries it too.
    expect(required((await library.entry(entry.id)).data, 'entry').pageCountOverride).toBe(560)
    expect(required((await library.entries('reading')).data, 'entries').find((e) => e.id === entry.id)?.pageCountOverride).toBe(560)
    // Later updates are checked against it without sending it again.
    expect((await library.updateProgress(entry.id, { page: 560 })).error).toBeNull()
    expect((await library.updateProgress(entry.id, { page: 561 })).error).toBe('progress_invalid')
    expect(required((await library.entry(entry.id)).data, 'entry').pageCountOverride).toBe(560)
  })

  it('goes back to the edition\'s with a null total, and a total equal to it is none', async () => {
    const { library, entry } = await reading('Back again')
    await library.updateProgress(entry.id, { page: 100 }, { pageCount: 560 })

    const cleared = await library.updateProgress(entry.id, { page: 100 }, { pageCount: null })
    expect(cleared.data).toMatchObject({ pageCountOverride: null })
    expect((await library.updateProgress(entry.id, { page: 481 })).error).toBe('progress_invalid')

    const same = await library.updateProgress(entry.id, { page: 100 }, { pageCount: 480 })
    expect(same.data).toMatchObject({ pageCountOverride: null })
  })

  it('changes the total alone, keeping the read\'s progress, or cutting it to a lower total', async () => {
    const { library, entry } = await reading('Total alone')
    await library.updateProgress(entry.id, { page: 300 })

    const higher = await library.updateProgress(entry.id, null, { pageCount: 600 })
    expect(higher.data).toMatchObject({ pageCountOverride: 600, latestSession: { progressPage: 300 } })

    const lower = await library.updateProgress(entry.id, null, { pageCount: 250 })
    expect(lower.data).toMatchObject({ pageCountOverride: 250, latestSession: { progressPage: 250 } })

    // Nothing to save is still refused.
    expect((await library.updateProgress(entry.id, null)).error).toBe('progress_invalid')
  })

  it('refuses a page past the total sent with it, a total out of range, and leaves everything as it was', async () => {
    const { library, entry } = await reading('Refused')
    await library.updateProgress(entry.id, { page: 100 }, { pageCount: 560 })

    expect((await library.updateProgress(entry.id, { page: 600 }, { pageCount: 580 })).error).toBe('progress_invalid')
    for (const pageCount of [0, -4, PAGE_CEILING + 1]) {
      expect((await library.updateProgress(entry.id, { page: 10 }, { pageCount })).error).toBe('progress_invalid')
    }
    const now = required((await library.entry(entry.id)).data, 'entry')
    expect(now).toMatchObject({ pageCountOverride: 560, latestSession: { progressPage: 100 } })
  })

  it('gives a Book without a page count one, and counts in pages against it', async () => {
    const { library, entry } = await reading('No count', null)
    expect(pageCountOf(entry)).toBeNull()

    const { data, error } = await library.updateProgress(entry.id, { page: 120 }, { pageCount: 250 })

    expect(error).toBeNull()
    expect(data).toMatchObject({ pageCountOverride: 250, book: { pageCount: null }, latestSession: { progressPage: 120 } })
    expect(pageCountOf(required(data, 'progress'))).toBe(250)
    expect((await library.updateProgress(entry.id, { page: 251 })).error).toBe('progress_invalid')
  })

  it('stays with the entry through Finish and Read again, and cuts every read when it goes down', async () => {
    const { library, entry } = await reading('Every read')
    await library.updateProgress(entry.id, { page: 540 }, { pageCount: 560 })
    await library.finish(entry.id, { endedOn: today })
    const again = await library.readAgain(entry.id, today)
    expect(again.data).toMatchObject({ pageCountOverride: 560, latestSession: { progressPage: null } })
    // The new read is measured against the same total.
    expect((await library.updateProgress(entry.id, { page: 556 })).error).toBeNull()

    await library.updateProgress(entry.id, null, { pageCount: 500 })

    const reads = required((await library.sessions(entry.id)).data, 'sessions')
    expect(reads.map((read) => read.progressPage)).toEqual([500, 500])
  })

  it('is refused without an open read, for another member\'s entry, and offline', async () => {
    const { member, library, entry } = await reading('Not yours')
    const other = await signUpMember()
    expect((await createLibrary(other.client).updateProgress(entry.id, { page: 10 }, { pageCount: 99 })).error).toBe('entry_not_found')
    expect(required((await library.entry(entry.id)).data, 'entry').pageCountOverride).toBeNull()

    expect(await createLibrary(member.client, { online: () => false }).updateProgress(entry.id, null, { pageCount: 99 })).toEqual({
      data: null,
      error: 'offline',
    })

    await library.finish(entry.id, { endedOn: today })
    expect((await library.updateProgress(entry.id, null, { pageCount: 99 })).error).toBe('not_reading')
  })

  it('is what Change edition clamps against, instead of the new edition\'s page count', async () => {
    const { library, entry } = await reading('Moves')
    await library.updateProgress(entry.id, { page: 450 }, { pageCount: 500 })

    const { data } = await library.changeEdition(entry.id, book('Moves (other edition)', 320))

    expect(data).toMatchObject({ pageCountOverride: 500, book: { pageCount: 320 }, latestSession: { progressPage: 450 } })
  expect(pageCountOf(required(data, 'progress'))).toBe(500)

    // Without a total of her own, the new edition's page count cuts, as before.
    const plain = await reading('Moves plain')
    await plain.library.updateProgress(plain.entry.id, { page: 450 })
    const moved = await plain.library.changeEdition(plain.entry.id, book('Moves plain (other edition)', 320))
    expect(moved.data).toMatchObject({ pageCountOverride: null, latestSession: { progressPage: 320 } })
  })
})

describe('progress helpers', () => {
  it('reads a session as a page, a percent or none', () => {
    const none = { progressPage: null, progressPercent: null }
    expect(progressOf(null)).toBeNull()
    expect(progressOf(none as never)).toBeNull()
    expect(progressOf({ progressPage: 0, progressPercent: null } as never)).toEqual({ page: 0 })
    expect(progressOf({ progressPage: null, progressPercent: 45 } as never)).toEqual({ percent: 45 })
    // A cached session from before progress existed has neither field.
    expect(progressOf({} as never)).toBeNull()
  })

  it('draws the bar from the page against the page count, or the percent', () => {
    expect(progressFraction({ page: 120 }, 480)).toBe(0.25)
    expect(progressFraction({ page: 120 }, null)).toBe(0)
    expect(progressFraction({ percent: 45 }, null)).toBe(0.45)
    expect(progressFraction(null, 480)).toBe(0)
    expect(progressFraction({ page: 600 }, 480)).toBe(1)
    expect(progressPercentOf({ page: 212 }, 480)).toBe(44)
    expect(progressPercentOf({ page: 212 }, null)).toBeNull()
    expect(progressPercentOf({ percent: 45 }, 480)).toBe(45)
  })

  it('knows the end: the last page, or 100 %', () => {
    expect(progressReachedEnd({ page: 480 }, 480)).toBe(true)
    expect(progressReachedEnd({ page: 479 }, 480)).toBe(false)
    expect(progressReachedEnd({ page: 480 }, null)).toBe(false)
    expect(progressReachedEnd({ percent: 100 }, null)).toBe(true)
    expect(progressReachedEnd({ percent: 99 }, 480)).toBe(false)
    expect(progressReachedEnd(null, 480)).toBe(false)
  })

  it('starts the sheet in pages when the Book has a page count, unless a percent is set', () => {
    expect(progressModeFor({ pageCount: 480 }, null)).toBe('page')
    expect(progressModeFor({ pageCount: 480 }, { page: 5 })).toBe('page')
    expect(progressModeFor({ pageCount: 480 }, { percent: 5 })).toBe('percent')
    expect(progressModeFor({ pageCount: null }, null)).toBe('percent')
  })

  it('starts the wheel on the stored value, in its mode, converted when it is the other kind', () => {
    expect(progressIn(null, 'page', 480)).toBe(0)
    expect(progressIn({ page: 120 }, 'page', 480)).toBe(120)
    expect(progressIn({ page: 120 }, 'percent', 480)).toBe(25)
    expect(progressIn({ percent: 50 }, 'page', 480)).toBe(240)
    expect(progressIn({ percent: 50 }, 'percent', null)).toBe(50)
    // A page with nothing to convert through is no percent.
    expect(progressIn({ page: 120 }, 'percent', null)).toBe(0)
    expect(progressValueOf(120, 'page')).toEqual({ page: 120 })
    expect(progressValueOf(45, 'percent')).toEqual({ percent: 45 })
  })

  it('tells the same place recorded the same way from a change', () => {
    expect(sameProgress({ page: 3 }, { page: 3 })).toBe(true)
    expect(sameProgress({ page: 3 }, { page: 4 })).toBe(false)
    expect(sameProgress({ page: 50 }, { percent: 50 })).toBe(false)
    expect(sameProgress({ percent: 50 }, { percent: 50 })).toBe(true)
    expect(sameProgress(null, null)).toBe(true)
    expect(sameProgress(null, { page: 0 })).toBe(false)
  })

  it('says how far a save moved the read, in the unit it was saved in', () => {
    expect(progressGain({ page: 212 }, { page: 236 }, 608)).toEqual({ amount: 24, unit: 'page' })
    expect(progressGain({ page: 236 }, { page: 230 }, 608)).toEqual({ amount: -6, unit: 'page' })
    expect(progressGain(null, { page: 40 }, 608)).toEqual({ amount: 40, unit: 'page' })
    expect(progressGain({ percent: 40 }, { percent: 44 }, null)).toEqual({ amount: 4, unit: 'percent' })
    // From a percent to a page: through the page count; without one it cannot be told.
    expect(progressGain({ percent: 50 }, { page: 250 }, 480)).toEqual({ amount: 10, unit: 'page' })
    expect(progressGain({ page: 50 }, { percent: 60 }, null)).toBeNull()
    expect(progressGain({ page: 50 }, { page: 50 }, 480)).toBeNull()
  })

  it('counts against the member\'s own total when she has one, else the edition\'s', () => {
    expect(pageCountOf({ book: { pageCount: 480 }, pageCountOverride: 560 })).toBe(560)
    expect(pageCountOf({ book: { pageCount: 480 }, pageCountOverride: null })).toBe(480)
    expect(pageCountOf({ book: { pageCount: null }, pageCountOverride: 250 })).toBe(250)
    expect(pageCountOf({ book: { pageCount: null }, pageCountOverride: null })).toBeNull()
    // A cached entry from before totals existed has no such field.
    expect(pageCountOf({ book: { pageCount: 480 } })).toBe(480)
    // The bar, the percent and the end follow it.
    expect(progressFraction({ page: 280 }, 560)).toBe(0.5)
    expect(progressPercentOf({ page: 280 }, 560)).toBe(50)
    expect(progressReachedEnd({ page: 560 }, 560)).toBe(true)
    expect(progressModeFor({ pageCount: pageCountOf({ book: { pageCount: null }, pageCountOverride: 250 }) }, null)).toBe('page')
  })

  it('limits pages to the total, or to the ceiling where there is none', () => {
    expect(progressMax('page', 560)).toBe(560)
    expect(progressMax('page', null)).toBe(PAGE_CEILING)
    expect(progressMax('percent', 560)).toBe(100)
  })

  it('stores a total that only repeats the edition\'s page count as none', () => {
    expect(ownTotal(560, 480)).toBe(560)
    expect(ownTotal(480, 480)).toBeNull()
    expect(ownTotal(480, null)).toBe(480)
    expect(ownTotal(null, 480)).toBeNull()
  })

  it('carries the place over when the mode is switched', () => {
    expect(convertProgress(240, 'percent', 480)).toBe(50)
    expect(convertProgress(50, 'page', 480)).toBe(240)
    expect(convertProgress(480, 'percent', 480)).toBe(100)
    expect(convertProgress(100, 'page', 480)).toBe(480)
    expect(convertProgress(50, 'page', null)).toBe(0)
  })
})
