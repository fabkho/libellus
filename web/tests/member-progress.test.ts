import { describe, expect, it } from 'vitest'
import {
  defaultMemberLogDay,
  memberLogAmountKey,
  memberLogDayTitles,
  memberLogDays,
  memberLogEndOf,
  memberLogEntryOf,
  memberLogRole,
  memberLogView,
  memberProgressOf,
  memberProgressPageCount,
  memberProgressValue,
} from '../app/data/memberProgress'
import {
  memberFollowCountsFromJson,
  memberFollowFromJson,
  memberProgressFromJson,
  sectionsFromJson,
} from '../app/data/socialShapes'
import type { MemberProgress, MemberReadingLogRow, SocialBook } from '../app/data/socialShapes'

// A friend's read-only progress and Days reading log, and the old-server defaults of the new profile keys.

const book = (id: string, title = id): SocialBook => ({
  id,
  title,
  authors: [],
  year: null,
  coverUrl: null,
  coverThumbhash: null,
  coverColors: null,
  coverKey: null,
  coverWidths: null,
  manual: false,
  unverified: false,
})

const row = (day: string, over: Partial<MemberReadingLogRow> = {}, id = 'b1'): MemberReadingLogRow => ({
  day,
  book: book(id),
  startPage: 10,
  startPercent: null,
  endPage: 24,
  endPercent: null,
  total: 300,
  finished: false,
  ...over,
})

describe('her open read progress', () => {
  it('maps a page and its total to Home\'s progress pieces', () => {
    expect(memberProgressOf({ page: 126, percent: null, total: 300 })).toEqual({
      value: { page: 126 },
      pageCount: 300,
      fraction: 0.42,
      percent: 42,
      atEnd: false,
      started: true,
    })
    expect(memberProgressOf({ page: 300, percent: null, total: 300 })).toMatchObject({
      value: { page: 300 },
      fraction: 1,
      percent: 100,
      atEnd: true,
      started: true,
    })
  })

  it('maps a percent-only read, and lets the total convert it when there is one', () => {
    expect(memberProgressOf({ page: null, percent: 45, total: null })).toEqual({
      value: { percent: 45 },
      pageCount: null,
      fraction: 0.45,
      percent: 45,
      atEnd: false,
      started: true,
    })
    expect(memberProgressOf({ page: null, percent: 100, total: 300 })).toMatchObject({
      value: { percent: 100 },
      pageCount: 300,
      fraction: 1,
      percent: 100,
      atEnd: true,
    })
  })

  it('keeps a page with no page count at its fallback (no fraction or percent)', () => {
    expect(memberProgressOf({ page: 126, percent: null, total: null })).toMatchObject({
      value: { page: 126 },
      pageCount: null,
      fraction: 0,
      percent: null,
      atEnd: false,
      started: true,
    })
  })

  it('treats untracked, missing (old server) and switched-off progress as no value', () => {
    expect(memberProgressOf({ page: null, percent: null, total: 300 })).toEqual({
      value: null,
      pageCount: 300,
      fraction: 0,
      percent: null,
      atEnd: false,
      started: false,
    })
    expect(memberProgressOf(null)).toEqual({
      value: null,
      pageCount: null,
      fraction: 0,
      percent: null,
      atEnd: false,
      started: false,
    })
    expect(memberProgressOf(undefined)).toEqual(memberProgressOf(null))
    expect(memberProgressValue({ page: null, percent: 5, total: 300 })).toEqual({ percent: 5 })
    expect(memberProgressPageCount({ page: 1, percent: null, total: 200 })).toBe(200)
  })
})

describe('old-server defaults for the new keys', () => {
  it('reads missing progress and follows section switches as off', () => {
    const old = {
      reading: true,
      want: true,
      finished: true,
      ratings: true,
      reviews: true,
      abandoned: true,
      year: true,
    }
    expect(sectionsFromJson(old)).toEqual({ ...old, progress: false, follows: false })
    expect(sectionsFromJson(undefined)).toEqual({
      reading: false,
      want: false,
      finished: false,
      ratings: false,
      reviews: false,
      abandoned: false,
      year: false,
      progress: false,
      follows: false,
    })
    expect(sectionsFromJson({ ...old, progress: true, follows: true })).toEqual({ ...old, progress: true, follows: true })
  })

  it('reads a missing progress object, follow counts and follow row booleans safely', () => {
    expect(memberProgressFromJson(undefined)).toBeNull()
    expect(memberProgressFromJson(null)).toBeNull()
    expect(memberProgressFromJson({ page: 12, percent: null, total: 300 })).toEqual({ page: 12, percent: null, total: 300 })
    expect(memberProgressFromJson({})).toEqual({ page: null, percent: null, total: null })
    expect(memberFollowCountsFromJson(undefined)).toBeNull()
    expect(memberFollowCountsFromJson({ following: 12, followers: 34 })).toEqual({ following: 12, followers: 34 })
    expect(memberFollowCountsFromJson({})).toEqual({ following: 0, followers: 0 })
    expect(memberFollowCountsFromJson({ following: null, followers: null })).toBeNull()

    const follow = memberFollowFromJson({ id: 'm1', name: 'M', photo: null, at: '2026-12-01T10:00:00Z' })
    expect(follow).toEqual({
      id: 'm1',
      name: 'M',
      photo: null,
      at: '2026-12-01T10:00:00Z',
      following: false,
      requested: false,
      followsYou: false,
    })
    expect(
      memberFollowFromJson({ id: 'm2', name: null, photo: 'avatars/x', at: '2026-12-01T10:00:00Z', following: true, requested: true, followsYou: true }),
    ).toMatchObject({ id: 'm2', name: null, photo: 'avatars/x', following: true, requested: true, followsYou: true })
  })
})

describe('her reading log: rows, amounts and fallbacks', () => {
  it('uses the existing day rules: pages when a total exists, else percent, and a quiet negative for a back step', () => {
    expect(memberLogEntryOf(row('2026-12-31', { startPage: 10, endPage: 24, total: 300 }))).toMatchObject({
      day: '2026-12-31',
      amount: 14,
      size: 14,
      back: false,
      end: 24,
      unit: 'page',
    })
    expect(memberLogEntryOf(row('2026-12-30', { startPercent: 40, endPercent: 45, startPage: null, endPage: null, total: null }, 'p1'))).toMatchObject({
      amount: 5,
      size: 5,
      back: false,
      end: 45,
      unit: 'percent',
    })
    expect(memberLogEntryOf(row('2026-12-29', { startPage: 200, endPage: 194, total: 300 }))).toMatchObject({
      amount: -6,
      size: 6,
      back: true,
      end: 194,
      unit: 'page',
    })
  })

  it('converts a percent row through a total when there is one, and leaves out a row that moved nothing', () => {
    expect(memberLogEntryOf(row('2026-12-31', { startPercent: 10, endPercent: 20, startPage: null, endPage: null, total: 300 }))).toMatchObject({
      amount: 30,
      end: 60,
      unit: 'page',
    })
    expect(memberLogEntryOf(row('2026-12-31', { startPage: 50, endPage: 50, total: 300 }))).toBeNull()
    expect(memberLogEntryOf(row('2026-12-31', { startPage: 10, endPage: 20, total: null }))).toBeNull()
  })

  it('keeps a finished day with no movement and its end, and hides an absent end', () => {
    const finishEvent = memberLogEntryOf(row('2026-12-31', { startPage: 135, endPage: 135, total: 300, finished: true }, 'done'))
    expect(finishEvent).toMatchObject({ amount: 0, size: 0, back: false, end: 135, unit: 'page', finished: true })
    const trimMovement = memberLogEntryOf(row('2026-12-30', { startPage: 10, endPage: 24, total: 300, finished: true }, 'done'))
    expect(trimMovement).toMatchObject({ amount: 14, size: 14, end: 24, finished: true })
    const noEnd = memberLogEntryOf({
      day: '2026-12-29',
      book: book('done'),
      startPage: null,
      startPercent: null,
      endPage: null,
      endPercent: null,
      total: 300,
      finished: true,
    })
    expect(noEnd).toMatchObject({ amount: 0, size: 0, end: null, finished: true })
    expect(memberLogEntryOf(row('2026-12-28', { startPage: 50, endPage: 50, total: 300, finished: false }, 'quiet'))).toBeNull()
  })

  it('counts a day that only has a finished book as activity and selects it', () => {
    const today = '2026-12-31'
    const onlyFinished = [
      row('2026-12-31', { startPage: 135, endPage: 135, total: 300, finished: true }, 'done'),
      row('2026-12-30', { startPage: null, startPercent: null, endPage: null, endPercent: null, total: null, finished: true }, 'unknown'),
    ]
    const view = memberLogView(onlyFinished, today)
    expect(view.hasActivity).toBe(true)
    expect(view.busyDays).toBe(2)
    expect(view.selected).toBe(today)
    expect(view.entries.map((entry) => [entry.book.id, entry.finished, entry.end])).toEqual([['done', true, 135]])
  })

  it('names the copy keys for amount and end', () => {
    const page = memberLogEntryOf(row('2026-12-31', { startPage: 10, endPage: 24, total: 300 }))
    const pages = memberLogEntryOf(row('2026-12-31', { startPage: 24, endPage: 10, total: 300 }))
    const percent = memberLogEntryOf(row('2026-12-31', { startPercent: 40, endPercent: 45, startPage: null, endPage: null, total: null }))
    const lossPercent = memberLogEntryOf(row('2026-12-31', { startPercent: 45, endPercent: 40, startPage: null, endPage: null, total: null }))
    if (!page || !pages || !percent || !lossPercent) throw new Error('expected entries')
    expect(memberLogAmountKey(page)).toBe('book.progress.gainPages')
    expect(memberLogAmountKey(pages)).toBe('book.progress.lossPages')
    expect(memberLogAmountKey(percent)).toBe('book.progress.gainPercent')
    expect(memberLogAmountKey(lossPercent)).toBe('book.progress.lossPercent')
    expect(memberLogEndOf(page)).toEqual({ key: 'book.progress.logEnd', field: 'page', value: 24 })
    expect(memberLogEndOf(percent)).toEqual({ key: 'book.progress.percent', field: 'percent', value: 45 })
    expect(memberLogEndOf({ ...page, end: null })).toBeNull()
  })
})

describe('her reading log: the seven-day week strip', () => {
  const today = '2026-12-31'
  const rows = [
    row('2026-12-31', { startPage: 10, endPage: 34, total: 300 }, 'today-book'),
    row('2026-12-29', { startPercent: 40, endPercent: 45, startPage: null, endPage: null, total: null }, 'percent-book'),
    row('2026-12-29', { startPage: 100, endPage: 124, total: 300 }, 'third-book'),
    row('2026-12-28', { startPage: 200, endPage: 194, total: 300 }, 'back-book'),
    row('2026-12-31', { startPage: 10, endPage: 10, total: 300 }, 'quiet-book'),
    row('2026-12-24', { startPage: 1, endPage: 5, total: 300 }, 'too-old'),
    row('2027-01-02', { startPage: 1, endPage: 5, total: 300 }, 'future'),
  ]

  it('builds exactly seven calendar dates ending on today, quiet days included, oldest first', () => {
    const days = memberLogDays(rows, today)
    expect(days.map((day) => day.day)).toEqual([
      '2026-12-25',
      '2026-12-26',
      '2026-12-27',
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
    ])
    expect(days.map((day) => day.role)).toEqual(['past', 'past', 'past', 'past', 'past', 'yesterday', 'today'])
    expect(days[0]?.entries).toEqual([])
    expect(days[3]?.entries.map((entry) => entry.book.id)).toEqual(['back-book'])
    expect(days[4]?.entries.map((entry) => entry.book.id)).toEqual(['percent-book', 'third-book'])
    expect(days[5]?.entries).toEqual([])
    expect(days[6]?.entries.map((entry) => entry.book.id)).toEqual(['today-book'])
  })

  it('selects the newest busy day by default, and keeps a tapped quiet day selected with no entries', () => {
    const view = memberLogView(rows, today)
    expect(view.selected).toBe('2026-12-31')
    expect(view.hasActivity).toBe(true)
    expect(view.busyDays).toBe(3)
    expect(view.entries.map((entry) => entry.book.id)).toEqual(['today-book'])

    const quiet = memberLogView(rows, today, '2026-12-30')
    expect(quiet.selected).toBe('2026-12-30')
    expect(quiet.entries).toEqual([])

    const earlier = memberLogView(rows, today, 'not-in-window')
    expect(earlier.selected).toBe('2026-12-31')

    const onlyEarlier = memberLogView([row('2026-12-28', {}, 'earlier')], today)
    expect(onlyEarlier.selected).toBe('2026-12-28')
    expect(defaultMemberLogDay(memberLogDays([row('2026-12-28', {}, 'earlier')], today))).toBe('2026-12-28')

    const empty = memberLogView([], today)
    expect(empty.hasActivity).toBe(false)
    expect(empty.busyDays).toBe(0)
    expect(empty.selected).toBe('2026-12-31')
    expect(empty.days).toHaveLength(7)
  })

  it('names the days and lists the titles for accessible names', () => {
    expect(memberLogRole('2026-12-31', today)).toBe('today')
    expect(memberLogRole('2026-12-30', today)).toBe('yesterday')
    expect(memberLogRole('2026-12-25', today)).toBe('past')
    const days = memberLogDays(rows, today)
    expect(memberLogDayTitles(days[6] ?? { day: today, role: 'today', entries: [] })).toEqual(['today-book'])
    expect(memberLogDayTitles(days[0] ?? { day: '2026-12-25', role: 'past', entries: [] })).toEqual([])
  })

  it('keeps a row with a percent end and no total in its own unit', () => {
    const entry = memberLogEntryOf({
      day: '2026-12-31',
      book: book('p'),
      startPage: null,
      startPercent: null,
      endPage: null,
      endPercent: 42,
      total: null,
    })
    expect(entry).toMatchObject({ amount: 42, size: 42, end: 42, unit: 'percent' })
  })

  it('handles the MemberProgress type shape directly', () => {
    const progress: MemberProgress = { page: null, percent: 50, total: 200 }
    expect(memberProgressOf(progress).percent).toBe(50)
  })
})
