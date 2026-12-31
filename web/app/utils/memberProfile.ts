import type { MemberProfile, SocialBook } from '../data/socialShapes'
import { yearsOf, type StatsRead, type StatsYear } from '../data/stats'

/**
 * What another member's profile shows (social v1, U4), decided apart from the screen so a test pins
 * it and a native port copies it: which blocks her switches leave, and the Library line with only
 * the counts she shows. Nothing here talks to anything.
 */

/** A profile the caller may see (`visible`): the other shape is a private account's card. */
export type VisibleProfile = Extract<MemberProfile, { visible: true }>

/** How many of her Want to read the profile carries (the newest); the rest is behind *See all*. */
export const WANT_SHOWN = 12

/** How many of her finished Books the section shows (the newest): a glance, as Home's Your friends shows 3; the rest is behind *See all*. */
export const FINISHED_SHOWN = 3

/** The blocks of her profile, in the order they stand; each is on or off. */
export type MemberBlocks = {
  /** Currently reading: covers. */
  reading: boolean
  /** Currently reading as read-only progress cards (Accordion preview): reading and progress on, with a read to show. */
  progressCards: boolean
  /** The reading log's gate (her *Progress* switch); the section is absent when no row moved in the window. */
  readingLog: boolean
  /** Want to read: the newest covers. */
  want: boolean
  /** *See all* under it: she has more than the profile carries. */
  wantAll: boolean
  /** The year pills, the four figures, By year / By month, Records and Authors: her figures. */
  figures: boolean
  /** Ratings, a block of the figures that follows her Ratings switch too. */
  ratings: boolean
  /** Recently finished. */
  finished: boolean
  /** *See all* beside it: she has more than the section shows. */
  finishedAll: boolean
  /** Years in review: the cards to her year pages. */
  yearCards: boolean
  /** Her follows counts row: her *Follows* switch and connection counts (absent on an older server). */
  follows: boolean
}

/**
 * Which blocks her switches leave. `record`: her reading record, null while it is not in (`loading`)
 * or when it is not for the caller (her *Year in review and figures* switch is off). Her figures
 * need that switch and *Finished* (without it the record holds only what she put down, which is no
 * year in review); a record with nothing finished closes them. While the record is on its way they
 * stand as placeholders for a member who has finished something (`counts.read`).
 */
export function memberBlocks(profile: VisibleProfile, record: { reads: readonly StatsRead[] } | null, loading: boolean): MemberBlocks {
  const s = profile.sections
  const figuresOn = s.year && s.finished
  const years = record ? yearsOf(record.reads as StatsRead[]) : []
  const figures = figuresOn && (record ? years.length > 0 : loading && profile.counts.read !== 0)
  return {
    reading: s.reading && profile.reading.length > 0,
    progressCards: s.reading && s.progress && profile.reading.length > 0,
    readingLog: s.progress,
    want: s.want && profile.want.length > 0,
    wantAll: s.want && (profile.counts.want ?? 0) > profile.want.length,
    figures,
    ratings: figures && s.ratings,
    finished: s.finished && profile.finished.length > 0,
    finishedAll: s.finished && profile.finished.length > FINISHED_SHOWN,
    yearCards: figures && years.length > 0,
    follows: Boolean(s.follows && profile.follows),
  }
}

/**
 * The Library line under her name, with only the counts she shows ("12 read · 1 reading · 4 want"):
 * a count her switch hides (null) takes its part of the line with it, never a made-up zero. `template`
 * is the message with `{read}`, `{reading}` and `{want}`, its parts divided by " · ". Null with nothing to say.
 */
export function libraryLine(
  counts: { read: number | null; reading: number | null; want: number | null },
  template: (marks: { read: string; reading: string; want: string }) => string,
  format: (count: number) => string = String,
): string | null {
  const keys = ['read', 'reading', 'want'] as const
  const mark = (key: (typeof keys)[number]) => `\u0001${key}\u0001`
  const parts = template({ read: mark('read'), reading: mark('reading'), want: mark('want') })
    .split(' · ')
    .filter((part) => keys.every((key) => !part.includes(mark(key)) || counts[key] !== null))
    .map((part) =>
      keys.reduce((line, key) => {
        const n = counts[key]
        return line.replace(mark(key), n === null ? '' : format(n))
      }, part),
    )
  return parts.length ? parts.join(' · ') : null
}

/** A Book of hers the member can open: a Manual book is not in the Catalogue, so it opens nothing. */
export function bookPathOf(book: Pick<SocialBook, 'id' | 'manual'> & { unverified?: boolean }): string | null {
  return book.manual || book.unverified ? null : `/book/${book.id}`
}

/**
 * The Book as `FriendsMemberBookLink` takes it, from a Profile block: on a member's page (`foreign`) a
 * Manual book (`source` 'manual') is her own and not in the Catalogue, so it opens nothing; on the own
 * Profile every Book opens, her own Manual ones included.
 */
export function linkOf(book: { id: string; source: string; unverified?: boolean }, foreign: boolean): Pick<SocialBook, 'id' | 'manual'> & { unverified?: boolean } {
  return { id: book.id, manual: foreign && book.source === 'manual', unverified: foreign && Boolean(book.unverified) }
}

/** The year pills' value after her years changed: the one in view if she still has it, else All. */
export function yearIn(year: StatsYear, reads: readonly StatsRead[]): StatsYear {
  return year === 'all' || yearsOf(reads as StatsRead[]).includes(year) ? year : 'all'
}

/**
 * Her figures as her Ratings switch allows: with it off her stars come through as nothing, so "N not rated
 * yet" under the Average would tell something that is not true (she may have rated them all). The line goes.
 */
export function figuresWithRatings<T extends { unrated: number }>(figures: T, ratingsOn: boolean): T {
  return ratingsOn ? figures : { ...figures, unrated: 0 }
}

/** What happened to the relation with her, as the action answered (stores/social.ts). */
export type RelationChange =
  | { kind: 'follow'; state: 'following' | 'requested' }
  | { kind: 'withdraw' }
  | { kind: 'unfollow' }
  /** She no longer follows the caller. */
  | { kind: 'removeFollower' }
  | { kind: 'block' }

/**
 * Her profile after the caller changed the relation, from the action's own answer (not from a read that
 * may fail): Block leaves nobody to show (null), Unfollow gives a public account its Follow button and
 * a private one its closed card, a follow or a withdrawal sets the state the database returned, Remove as
 * follower ends "follows you". A shape a change cannot reach is left as it is; the next read settles it.
 */
export function profileAfter(profile: MemberProfile | null, change: RelationChange): MemberProfile | null {
  if (!profile || change.kind === 'block') return null
  switch (change.kind) {
    case 'unfollow':
      if (!(profile.visible && !profile.private)) return { member: profile.member, private: true, state: 'none', visible: false }
      return { ...followCountAfter(profile, 'followers', profile.state === 'following' ? -1 : 0), state: 'none' }
    case 'removeFollower':
      return profile.visible ? { ...followCountAfter(profile, 'following', profile.followsYou ? -1 : 0), followsYou: false } : profile
    case 'withdraw':
      return profile.visible ? profile : { ...profile, state: 'none' }
    case 'follow':
      if (!profile.visible) return change.state === 'requested' ? { ...profile, state: 'requested' } : profile
      return {
        ...followCountAfter(profile, 'followers', change.state === 'following' && profile.state !== 'following' ? 1 : 0),
        state: change.state,
      }
  }
}

/** Her connection counts after an accepted follow or unfollow moved one of them (never below zero). */
function followCountAfter(profile: VisibleProfile, field: 'following' | 'followers', delta: number): VisibleProfile {
  if (!profile.follows || delta === 0) return profile
  return { ...profile, follows: { ...profile.follows, [field]: Math.max(0, profile.follows[field] + delta) } }
}
