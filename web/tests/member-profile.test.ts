import { describe, expect, it } from 'vitest'
import type { StatsRead } from '../app/data/stats'
import type { MemberProfile, SocialBook, SocialSections } from '../app/data/socialShapes'
import { FINISHED_SHOWN, bookPathOf, figuresWithRatings, libraryLine, linkOf, memberBlocks, profileAfter, yearIn, type VisibleProfile } from '../app/utils/memberProfile'

// What another member's profile shows (social v1, U4): pure, no stack needed.

const ON: SocialSections = {
  reading: true,
  want: true,
  finished: true,
  ratings: true,
  reviews: true,
  abandoned: true,
  year: true,
  progress: true,
  follows: true,
}

function book(id: string, manual = false): SocialBook {
  return { id, title: id, authors: [], year: null, coverUrl: null, coverThumbhash: null, coverColors: null, manual }
}

function profile(
  over: { sections?: Partial<SocialSections>; counts?: VisibleProfile['counts']; want?: number; follows?: VisibleProfile['follows'] } = {},
): VisibleProfile {
  const base: MemberProfile = {
    member: { id: 'm', name: 'Anna', photo: null },
    private: true,
    state: 'following',
    visible: true,
    followsYou: false,
    sections: { ...ON, ...over.sections },
    follows: over.follows === undefined ? { following: 5, followers: 7 } : over.follows,
    since: '2025-03-01',
    counts: over.counts ?? { read: 4, reading: 1, want: 3 },
    reading: [{ book: book('r1'), startedOn: '2026-10-03', progress: null }],
    want: Array.from({ length: over.want ?? 3 }, (_, i) => ({ book: book(`w${i}`), addedOn: '2026-10-01' })),
    finished: [{ book: book('f1'), endedOn: '2026-10-09', rating: 18, review: null }],
  }
  return base as VisibleProfile
}

function read(entry: string, endedOn: string | null, outcome: StatsRead['outcome'] = 'finished'): StatsRead {
  return { sessionId: `${entry}-${endedOn}`, entryId: entry, book: book(entry) as never, startedOn: null, endedOn, outcome, rating: null, pages: null, days: null, nth: 1 }
}

describe('the blocks her switches leave', () => {
  const record = { reads: [read('a', '2026-03-02'), read('b', '2025-06-01')] }

  it('shows every block when everything is on and her record is in', () => {
    expect(memberBlocks(profile(), record, false)).toEqual({
      reading: true,
      progressCards: true,
      readingLog: true,
      want: true,
      wantAll: false,
      figures: true,
      ratings: true,
      finished: true,
      finishedAll: false,
      yearCards: true,
      follows: true,
    })
  })

  it('opens the progress cards and log gate with Progress, covers without it, and the follows row only when counts are present', () => {
    expect(memberBlocks(profile({ sections: { progress: false } }), record, false)).toMatchObject({
      reading: true,
      progressCards: false,
      readingLog: false,
    })
    expect(memberBlocks(profile({ sections: { reading: false } }), record, false)).toMatchObject({
      reading: false,
      progressCards: false,
      readingLog: true,
    })
    expect(memberBlocks(profile({ sections: { follows: false } }), record, false).follows).toBe(false)
    expect(memberBlocks(profile({ follows: null }), record, false).follows).toBe(false)
    const empty = { ...profile(), reading: [] } as VisibleProfile
    expect(memberBlocks(empty, record, false)).toMatchObject({ reading: false, progressCards: false })
  })

  it('drops Currently reading and Want to read with their switches, and an empty list', () => {
    expect(memberBlocks(profile({ sections: { reading: false } }), record, false).reading).toBe(false)
    expect(memberBlocks(profile({ sections: { want: false } }), record, false)).toMatchObject({ want: false, wantAll: false })
    const none = { ...profile(), reading: [], want: [], finished: [] } as VisibleProfile
    expect(memberBlocks(none, record, false)).toMatchObject({ reading: false, want: false, finished: false })
  })

  it('offers See all only when she has more Want to read than the profile carries', () => {
    expect(memberBlocks(profile({ counts: { read: 4, reading: 1, want: 12 }, want: 12 }), record, false).wantAll).toBe(false)
    expect(memberBlocks(profile({ counts: { read: 4, reading: 1, want: 17 }, want: 12 }), record, false).wantAll).toBe(true)
  })

  it('offers See all under Recently finished only above the newest FINISHED_SHOWN (3)', () => {
    const finished = (n: number) => Array.from({ length: n }, (_, i) => ({ book: book(`f${i}`), endedOn: '2026-10-09', rating: null, review: null }))
    const withFinished = (n: number, over: Parameters<typeof profile>[0] = {}) => ({ ...profile(over), finished: finished(n) }) as VisibleProfile
    expect(FINISHED_SHOWN).toBe(3)
    expect(memberBlocks(withFinished(3), record, false)).toMatchObject({ finished: true, finishedAll: false })
    expect(memberBlocks(withFinished(4), record, false)).toMatchObject({ finished: true, finishedAll: true })
    expect(memberBlocks(withFinished(12), record, false).finishedAll).toBe(true)
    expect(memberBlocks(withFinished(12, { sections: { finished: false } }), record, false).finishedAll).toBe(false)
    expect(memberBlocks(withFinished(0), record, false).finishedAll).toBe(false)
  })

  it('closes her figures without the year switch or without Finished, whatever the record holds', () => {
    expect(memberBlocks(profile({ sections: { year: false } }), null, false)).toMatchObject({ figures: false, ratings: false, yearCards: false })
    expect(memberBlocks(profile({ sections: { finished: false } }), record, false)).toMatchObject({ figures: false, yearCards: false, finished: false })
  })

  it('closes Ratings with its own switch and keeps the rest of her figures', () => {
    expect(memberBlocks(profile({ sections: { ratings: false } }), record, false)).toMatchObject({ figures: true, ratings: false, yearCards: true })
  })

  it('stands the figures as placeholders while the record is on its way, for a member who has finished something', () => {
    expect(memberBlocks(profile(), null, true)).toMatchObject({ figures: true, ratings: true, yearCards: false })
    expect(memberBlocks(profile({ counts: { read: 0, reading: 0, want: 0 } }), null, true).figures).toBe(false)
    expect(memberBlocks(profile(), null, false).figures).toBe(false)
  })

  it('closes the figures and the year cards for a record with nothing finished', () => {
    const quiet = { reads: [read('x', '2026-02-02', 'abandoned')] }
    expect(memberBlocks(profile(), quiet, false)).toMatchObject({ figures: false, yearCards: false })
  })
})

describe('the Library line', () => {
  const template = (m: { read: string; reading: string; want: string }) => `${m.read} read · ${m.reading} reading · ${m.want} want`

  it('says all three counts she shows', () => {
    expect(libraryLine({ read: 42, reading: 2, want: 17 }, template)).toBe('42 read · 2 reading · 17 want')
  })

  it('takes a hidden count away with its part, never a zero', () => {
    expect(libraryLine({ read: null, reading: 2, want: 17 }, template)).toBe('2 reading · 17 want')
    expect(libraryLine({ read: 42, reading: null, want: null }, template)).toBe('42 read')
  })

  it('says nothing when every count is hidden', () => {
    expect(libraryLine({ read: null, reading: null, want: null }, template)).toBeNull()
  })

  it('formats the counts', () => {
    expect(libraryLine({ read: 1200, reading: 0, want: 3 }, template, (n) => `<${n}>`)).toBe('<1200> read · <0> reading · <3> want')
  })
})

describe('a Book on her profile', () => {
  it('opens its page, except a Manual book, which opens nothing', () => {
    expect(bookPathOf({ id: 'abc', manual: false })).toBe('/book/abc')
    expect(bookPathOf({ id: 'abc', manual: true })).toBeNull()
  })

  it('in the Profile\'s blocks, a Manual book is shut only on her page, never on the own Profile', () => {
    expect(bookPathOf(linkOf({ id: 'abc', source: 'manual' }, true))).toBeNull()
    expect(bookPathOf(linkOf({ id: 'abc', source: 'manual' }, false))).toBe('/book/abc')
    expect(bookPathOf(linkOf({ id: 'abc', source: 'apple' }, true))).toBe('/book/abc')
  })
})

describe('the year in the pills', () => {
  const reads = [read('a', '2026-03-02'), read('b', '2025-06-01'), read('c', '2024-01-01', 'abandoned')]

  it('keeps All and a year she has finished a read in, else goes back to All', () => {
    expect(yearIn('all', reads)).toBe('all')
    expect(yearIn(2025, reads)).toBe(2025)
    expect(yearIn(2024, reads)).toBe('all')
    expect(yearIn(2020, [])).toBe('all')
  })
})

describe('her figures without her Ratings', () => {
  it('drops the "not rated yet" line, which she did not say, and keeps the rest', () => {
    expect(figuresWithRatings({ unrated: 8, books: 8 }, false)).toEqual({ unrated: 0, books: 8 })
    expect(figuresWithRatings({ unrated: 8, books: 8 }, true)).toEqual({ unrated: 8, books: 8 })
  })
})

describe('her profile after the caller changed the relation', () => {
  const card = { id: 'm', name: 'Anna', photo: null }
  const closed = (state: 'none' | 'requested'): MemberProfile => ({ member: card, private: true, state, visible: false })

  it('leaves nobody to show after Block', () => {
    expect(profileAfter(profile(), { kind: 'block' })).toBeNull()
    expect(profileAfter(closed('none'), { kind: 'block' })).toBeNull()
  })

  it('gives a private account its closed card after Unfollow, and a public one its Follow button', () => {
    expect(profileAfter(profile(), { kind: 'unfollow' })).toEqual(closed('none'))
    const open = { ...profile(), private: false }
    expect(profileAfter(open, { kind: 'unfollow' })).toEqual({ ...open, state: 'none', follows: { following: 5, followers: 6 } })
  })

  it('takes the state a follow answered, on a profile she may see or a card that asks', () => {
    const open = { ...profile(), private: false, state: 'none' as const }
    expect(profileAfter(open, { kind: 'follow', state: 'following' })).toMatchObject({ visible: true, state: 'following' })
    expect(profileAfter(closed('none'), { kind: 'follow', state: 'requested' })).toEqual(closed('requested'))
    // A card cannot become a profile without a read: it is left for the read to settle.
    expect(profileAfter(closed('none'), { kind: 'follow', state: 'following' })).toEqual(closed('none'))
  })

  it('takes a withdrawn request back to none, and ends "follows you" on Remove as follower', () => {
    expect(profileAfter(closed('requested'), { kind: 'withdraw' })).toEqual(closed('none'))
    expect(profileAfter({ ...profile(), followsYou: true }, { kind: 'removeFollower' })).toMatchObject({ followsYou: false, state: 'following' })
    expect(profileAfter(closed('none'), { kind: 'removeFollower' })).toEqual(closed('none'))
  })

  it('moves the counts an accepted follow or unfollow changed, and leaves them on a request', () => {
    const open = { ...profile(), private: false, state: 'none' as const }
    expect(profileAfter(open, { kind: 'follow', state: 'following' })).toMatchObject({
      state: 'following',
      follows: { following: 5, followers: 8 },
    })
    expect(profileAfter(open, { kind: 'follow', state: 'requested' })).toMatchObject({
      state: 'requested',
      follows: { following: 5, followers: 7 },
    })
    const following = { ...profile(), private: false, state: 'following' as const }
    expect(profileAfter(following, { kind: 'follow', state: 'following' }).follows).toEqual({ following: 5, followers: 7 })
    expect(profileAfter(following, { kind: 'unfollow' })).toMatchObject({ state: 'none', follows: { following: 5, followers: 6 } })
    expect(
      profileAfter(
        { ...profile(), followsYou: true, follows: { following: 0, followers: 7 } },
        { kind: 'removeFollower' },
      ),
    ).toMatchObject({ followsYou: false, follows: { following: 0, followers: 7 } })
    expect(profileAfter({ ...profile(), follows: null }, { kind: 'follow', state: 'following' }).follows).toBeNull()
  })

  it('has nothing to patch without a profile', () => {
    expect(profileAfter(null, { kind: 'unfollow' })).toBeNull()
  })
})
