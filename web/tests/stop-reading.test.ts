import { createPinia, setActivePinia } from 'pinia'
import { computed, reactive, ref, shallowRef, toRaw, watch } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibraryEntry, LibraryErrorCode, ReadingSession } from '@/data/library'
import { stopDestinationOf } from '@/data/stopReading'

/**
 * Stop reading from the Update progress sheet: the destination sentence comes from the entry's remaining
 * reads (`stopDestinationOf`), and the store action deletes the open read through the same `delete_session`
 * as the Edit read sheet (`stores/history.ts`), without saving the wheel first, closes the sheet on success,
 * and keeps the question open with the reason on a refusal. Finish and DNF still save the wheel first.
 */

const session = reactive({ member: { id: 'ada', email: 'ada@x.test' } as { id: string; email: string } | null })
const changed: LibraryEntry[] = []
const historyLoad = vi.fn(async (_entryId: string) => { /* no-op */ })
const progressDaysRefresh = vi.fn((_sessionId: string | null | undefined) => { /* no-op */ })

let deleteAnswer: () => Promise<{ data: LibraryEntry | null; error: LibraryErrorCode | null }> = async () => ({ data: null, error: null })
let updateAnswer: () => Promise<{ data: LibraryEntry | null; error: LibraryErrorCode | null }> = async () => ({ data: null, error: null })

const repository = {
  deleteSession: vi.fn(async (_entryId: string, _sessionId: string) => deleteAnswer()),
  updateProgress: vi.fn(async (_entryId: string, _value: unknown, _total: unknown, _day: string) => updateAnswer()),
}

vi.mock('~/stores/library', () => ({
  useLibraryStore: () => ({
    library: () => repository,
    entryChanged: (entry: LibraryEntry) => changed.push(entry),
  }),
}))
vi.mock('~/stores/history', () => ({ useHistoryStore: () => ({ load: historyLoad }) }))
vi.mock('~/stores/progressDays', () => ({ useProgressDaysStore: () => ({ refresh: progressDaysRefresh, want: () => { /* no-op */ }, shown: {} }) }))
vi.mock('~/stores/session', () => ({ useSessionStore: () => session }))

const pinias: ReturnType<typeof createPinia>[] = []
function stubNuxt() {
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('reactive', reactive)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('shallowRef', shallowRef)
  vi.stubGlobal('toRaw', toRaw)
  vi.stubGlobal('watch', watch)
  const pinia = createPinia()
  pinias.push(pinia)
  setActivePinia(pinia)
}

const read = (changes: Partial<ReadingSession> = {}): ReadingSession => ({
  id: 'open1',
  startedOn: '2026-10-01',
  endedOn: null,
  outcome: null,
  rating: null,
  review: null,
  reviewSpoilers: false,
  abandonReason: null,
  progressPage: null,
  progressPercent: null,
  progressUpdatedAt: null,
  createdAt: '2026-10-01T00:00:00Z',
  ...changes,
})

const entryOf = (overrides: Partial<LibraryEntry> = {}): LibraryEntry => ({
  id: 'e1',
  status: 'reading',
  addedAt: '2026-10-01T00:00:00Z',
  book: { id: 'b1', title: 'Piranesi', authors: ['Susanna Clarke'], pageCount: 300 } as LibraryEntry['book'],
  pageCountOverride: null,
  formatOverride: null,
  readAs: null,
  hidden: false,
  latestSession: read(),
  ...overrides,
})

const wantEntry = () => entryOf({ status: 'want_to_read', latestSession: null })
const finishedEntry = () =>
  entryOf({ status: 'finished', latestSession: read({ id: 'old1', outcome: 'finished', endedOn: '2026-09-20' }) })
const dnfEntry = () =>
  entryOf({ status: 'finished', latestSession: read({ id: 'old1', outcome: 'abandoned', endedOn: '2026-09-20' }) })

beforeEach(() => {
  session.member = { id: 'ada', email: 'ada@x.test' }
  changed.length = 0
  historyLoad.mockClear()
  progressDaysRefresh.mockClear()
  repository.deleteSession.mockClear()
  repository.updateProgress.mockClear()
  deleteAnswer = async () => ({ data: wantEntry(), error: null })
  updateAnswer = async () => ({ data: finishedEntry(), error: null })
})
afterEach(() => {
  for (const pinia of pinias.splice(0)) pinia._e.stop()
  vi.unstubAllGlobals()
})

async function readingStore() {
  stubNuxt()
  const { useReadingStore } = await import('~/stores/reading')
  return useReadingStore()
}

describe('where the Book goes after Stop reading', () => {
  it('names Want to read when this was the only read', () => {
    expect(stopDestinationOf([read()], 'open1')).toBe('only')
  })

  it('names Finished when an earlier read was finished', () => {
    expect(stopDestinationOf([read(), read({ id: 'old1', outcome: 'finished', endedOn: '2026-09-20' })], 'open1')).toBe('finished')
  })

  it('names DNF when an earlier read was abandoned', () => {
    expect(stopDestinationOf([read(), read({ id: 'old1', outcome: 'abandoned', endedOn: '2026-09-20' })], 'open1')).toBe('dnf')
  })

  it('takes the latest closed read when there are several', () => {
    const reads = [
      read(),
      read({ id: 'old1', outcome: 'abandoned', endedOn: '2026-08-01' }),
      read({ id: 'old2', outcome: 'finished', endedOn: '2026-09-20' }),
    ]
    expect(stopDestinationOf(reads, 'open1')).toBe('finished')
    expect(stopDestinationOf([...reads].reverse(), 'open1')).toBe('finished')
  })

  it('says nothing when another open read remains, or the reads are unknown', () => {
    expect(stopDestinationOf([read(), read({ id: 'other-open' })], 'open1')).toBeNull()
    expect(stopDestinationOf(null, 'open1')).toBeNull()
    expect(stopDestinationOf(undefined, 'open1')).toBeNull()
    // The read being deleted must be among the reads: an empty list is not "the only read".
    expect(stopDestinationOf([], 'open1')).toBeNull()
    expect(stopDestinationOf([read({ id: 'another' })], 'open1')).toBeNull()
  })
})

describe('stopping the open read from the progress sheet (stores/reading.ts, stopReading)', () => {
  it('deletes the open read through delete_session, hands the entry over, reloads its history and closes the sheet', async () => {
    const reading = await readingStore()
    const entry = entryOf()
    const after = wantEntry()
    deleteAnswer = async () => ({ data: after, error: null })
    reading.openProgress(entry)
    reading.progressValue = 120

    const removed = await reading.stopReading()

    expect(removed).toEqual(after)
    expect(repository.deleteSession).toHaveBeenCalledTimes(1)
    expect(repository.deleteSession).toHaveBeenCalledWith('e1', 'open1')
    // Stopping is not saving: the wheel's progress is not written first.
    expect(repository.updateProgress).not.toHaveBeenCalled()
    expect(changed).toEqual([after])
    expect(historyLoad).toHaveBeenCalledWith('e1')
    expect(progressDaysRefresh).toHaveBeenCalledWith(undefined)
    expect(reading.progressing).toBeNull()
    expect(reading.progressBusy).toBe(false)
    expect(reading.progressError).toBeNull()
  })

  it('keeps the entry on an earlier finished read or DNF, and closes the sheet', async () => {
    for (const after of [finishedEntry(), dnfEntry()]) {
      const reading = await readingStore()
      deleteAnswer = async () => ({ data: after, error: null })
      reading.openProgress(entryOf())

      const removed = await reading.stopReading()

      expect(removed).toEqual(after)
      expect(changed.at(-1)).toEqual(after)
      expect(reading.progressing).toBeNull()
    }
  })

  it('stays in the question with the reason on a refusal, and retries', async () => {
    const reading = await readingStore()
    const entry = entryOf()
    deleteAnswer = async () => ({ data: null, error: 'session_not_found' })
    reading.openProgress(entry)

    expect(await reading.stopReading()).toBeNull()
    expect(reading.progressError).toBe('session_not_found')
    expect(reading.progressing).toEqual(entry)
    expect(reading.progressBusy).toBe(false)
    expect(changed).toEqual([])
    expect(historyLoad).not.toHaveBeenCalled()

    deleteAnswer = async () => ({ data: wantEntry(), error: null })
    expect(await reading.stopReading()).toEqual(wantEntry())
    expect(reading.progressing).toBeNull()
  })

  it('keeps an offline refusal as the reason (delete_session is online-only)', async () => {
    const reading = await readingStore()
    deleteAnswer = async () => ({ data: null, error: 'offline' })
    reading.openProgress(entryOf())

    expect(await reading.stopReading()).toBeNull()
    expect(reading.progressError).toBe('offline')
    expect(reading.progressing).not.toBeNull()
  })

  it('guards against double clicks: one delete_session while the first runs', async () => {
    const reading = await readingStore()
    let finish!: (answer: { data: LibraryEntry | null; error: LibraryErrorCode | null }) => void
    deleteAnswer = () => new Promise((resolve) => { finish = resolve })
    reading.openProgress(entryOf())

    const first = reading.stopReading()
    const second = await reading.stopReading()
    expect(second).toBeNull()
    expect(reading.progressBusy).toBe(true)
    expect(repository.deleteSession).toHaveBeenCalledTimes(1)

    finish({ data: wantEntry(), error: null })
    expect(await first).toEqual(wantEntry())
    expect(reading.progressBusy).toBe(false)
    expect(reading.progressing).toBeNull()
  })

  it('is refused on an earlier day and on the total wheel without calling delete_session', async () => {
    const reading = await readingStore()
    reading.openProgress(entryOf(), { day: '2026-10-02' })
    expect(await reading.stopReading()).toBeNull()
    expect(repository.deleteSession).not.toHaveBeenCalled()

    reading.openProgress(entryOf())
    reading.editProgressTotal()
    expect(await reading.stopReading()).toBeNull()
    expect(repository.deleteSession).not.toHaveBeenCalled()
    expect(reading.progressing).not.toBeNull()
  })
})

describe('Finish and DNF keep saving the wheel first', () => {
  it('Finish saves update_progress, opens the Finish sheet and never calls delete_session', async () => {
    const reading = await readingStore()
    const entry = entryOf({ latestSession: read({ progressPage: 100, progressUpdatedAt: '2026-10-02T10:00:00Z' }) })
    const after = entryOf({
      status: 'finished',
      latestSession: read({ id: 'open1', outcome: 'finished', endedOn: '2026-10-03', progressPage: 120 }),
    })
    updateAnswer = async () => ({ data: after, error: null })
    reading.openProgress(entry)
    reading.progressValue = 120

    expect(await reading.finishFromProgress()).toEqual(after)

    expect(repository.updateProgress).toHaveBeenCalledTimes(1)
    expect(repository.updateProgress).toHaveBeenCalledWith('e1', { page: 120 }, undefined, expect.any(String))
    expect(repository.deleteSession).not.toHaveBeenCalled()
    expect(reading.finishing).toEqual(after)
    expect(reading.progressing).toBeNull()
  })

  it('DNF saves update_progress, opens the DNF sheet and never calls delete_session', async () => {
    const reading = await readingStore()
    const entry = entryOf({ latestSession: read({ progressPage: 100, progressUpdatedAt: '2026-10-02T10:00:00Z' }) })
    const after = entryOf({
      status: 'finished',
      latestSession: read({ id: 'open1', outcome: 'abandoned', endedOn: '2026-10-03', progressPage: 120 }),
    })
    updateAnswer = async () => ({ data: after, error: null })
    reading.openProgress(entry)
    reading.progressValue = 120

    expect(await reading.abandonFromProgress()).toEqual(after)

    expect(repository.updateProgress).toHaveBeenCalledTimes(1)
    expect(repository.updateProgress).toHaveBeenCalledWith('e1', { page: 120 }, undefined, expect.any(String))
    expect(repository.deleteSession).not.toHaveBeenCalled()
    expect(reading.abandoning).toEqual(after)
    expect(reading.progressing).toBeNull()
  })
})
