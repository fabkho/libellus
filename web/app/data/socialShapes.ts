import type { Book } from './books'
import { ownCopy } from '../utils/ownCoverPath'

/**
 * Social v1 (docs/proposals/social-v1-contract.md): the shapes the social repositories share
 * (data/social.ts, data/feed.ts, data/memberStats.ts), and how the database's JSON becomes them.
 * Framework-free, like every repository here; a native port copies it 1:1.
 *
 * The database answers with snake_case keys and every key present (null where there is no
 * value); the app reads camelCase. Nothing here talks to the database.
 */

/** What a social call can refuse, as the database raises it (contract §1.1), plus the client's own. */
export type SocialErrorCode =
  | 'offline'
  | 'not_signed_in'
  | 'not_found'
  | 'follow_self'
  | 'follow_limit'
  | 'rate_limited'
  | 'social_sections_invalid'
  | 'people_list_invalid'
  | 'entry_not_found'
  | 'unknown'

export type SocialResult<T> = { data: T; error: null } | { data: null; error: SocialErrorCode }

const RAISED: readonly SocialErrorCode[] = [
  'not_signed_in',
  'not_found',
  'follow_self',
  'follow_limit',
  'rate_limited',
  'social_sections_invalid',
  'people_list_invalid',
  'entry_not_found',
]

/** A refusal as the database worded it, as a code. An id that is no id finds nobody. */
export function mapSocialError(failure: { message?: string; code?: string }): SocialErrorCode {
  const message = failure.message ?? ''
  const raised = RAISED.find((code) => message === code)
  if (raised) return raised
  if (failure.code === '22P02') return 'not_found'
  return 'unknown'
}

/** A member as others see her: never her address. `photo`: her avatar's path, when the caller may see it. */
export type MemberCard = { id: string; name: string | null; photo: string | null }

type CardJson = { id: string; name: string | null; photo: string | null }

export function cardFromJson(json: CardJson): MemberCard {
  return { id: json.id, name: json.name ?? null, photo: json.photo ?? null }
}

/** A Book as the social answers carry it. `manual`: a Manual book, which a follower cannot open. */
export type SocialBook = Pick<Book, 'id' | 'title' | 'authors' | 'year' | 'coverUrl' | 'coverThumbhash' | 'coverColors' | 'coverKey' | 'coverWidths'> & {
  manual: boolean
  /** One the server check could not confirm: no title, authors or cover (utils/unverifiedBook.ts). */
  unverified: boolean
}

type BookJson = {
  id: string
  title: string | null
  authors: string[] | null
  published_year: number | null
  cover_url: string | null
  cover_thumbhash: string | null
  cover_dominant: string | null
  cover_secondary: string | null
  /** Our stored copy of the cover, gated as the cover is (null: hidden, not stored, or an older answer without them). */
  cover_key?: string | null
  cover_widths?: number[] | null
  manual: boolean
  unverified?: boolean | null
}

export function socialBookFromJson(json: BookJson): SocialBook {
  const copy = ownCopy(json.cover_key, json.cover_widths)
  return {
    id: json.id,
    title: json.title ?? '',
    authors: json.authors ?? [],
    year: json.published_year ?? null,
    coverUrl: json.cover_url ?? null,
    coverThumbhash: json.cover_thumbhash ?? null,
    coverColors:
      json.cover_dominant && json.cover_secondary ? { dominant: json.cover_dominant, secondary: json.cover_secondary } : null,
    // Always both, null without a usable copy: a social answer is never read as "not asked".
    coverKey: copy?.coverKey ?? null,
    coverWidths: copy?.coverWidths ?? null,
    manual: Boolean(json.manual),
    unverified: Boolean(json.unverified),
  }
}

/** A Book as `member_finished` carries it: the friend shelf's drawn back also prints these. */
export type ShelfBook = SocialBook & {
  description?: string | null
  isbn13?: string | null
  publisher?: string | null
  genre?: string | null
}

export type ShelfBookJson = BookJson & {
  description?: string | null
  isbn13?: string | null
  publisher?: string | null
  genre?: string | null
}

/** Only `member_finished` answers carry the back-cover fields; other social Book JSON never keeps them. */
export function shelfBookFromJson(json: ShelfBookJson): ShelfBook {
  return {
    ...socialBookFromJson(json),
    ...(json.description ? { description: json.description } : {}),
    ...(json.isbn13 ? { isbn13: json.isbn13 } : {}),
    ...(json.publisher ? { publisher: json.publisher } : {}),
    ...(json.genre ? { genre: json.genre } : {}),
  }
}

/**
 * Social v2a, the review's flag (contract §1.1), on every answer that hands another member's review out.
 * `spoilers`: the author flagged it (false when the review is not shown at all); `folded`: it is
 * flagged and the caller has not finished the same Book, so the client hides it behind "Show anyway"
 * (the review is still in the answer). Her own answers are never folded.
 */
export type ReviewFlags = { spoilers: boolean; folded: boolean }

type ReviewFlagsJson = { spoilers?: boolean | null; folded?: boolean | null }

export function reviewFlagsFromJson(json: ReviewFlagsJson): ReviewFlags {
  return { spoilers: Boolean(json.spoilers), folded: Boolean(json.folded) }
}

/**
 * Social v2a, likes (contract §1.2), on a finished read of another member: `sessionId` is the read a like
 * is on (null on a row that is no finished read), `likes` the count of the likes the database still
 * allows, `liked` whether the caller gave one.
 */
export type LikeFields = { sessionId: string | null; likes: number; liked: boolean }

type LikeFieldsJson = { sessionId?: string | null; likes?: number | null; liked?: boolean | null }

export function likeFieldsFromJson(json: LikeFieldsJson): LikeFields {
  return { sessionId: json.sessionId ?? null, likes: Number(json.likes ?? 0), liked: Boolean(json.liked) }
}

/** What `like` and `unlike` answer: the count now, and whether the caller likes it. */
export type LikeResult = { likes: number; liked: boolean }

/** Home's "Your friends": one of her reads that was liked lately. `at`: the newest like (ISO). */
export type RecentLike = { session: string; book: SocialBook; likers: MemberCard[]; count: number; at: string }

type BookJsonOf = Parameters<typeof socialBookFromJson>[0]

export type RecentLikeJson = { session: string; book: BookJsonOf; likers: CardJson[]; count: number; at: string }

export function recentLikeFromJson(json: RecentLikeJson): RecentLike {
  return {
    session: json.session,
    book: socialBookFromJson(json.book),
    likers: json.likers.map(cardFromJson),
    count: Number(json.count),
    at: json.at,
  }
}

/** One side of "You both read": a rating in quarters (null: none, or hers not shown) and the day it ended. */
export type ReadOf = { rating: number | null; endedOn: string | null }

/** A Book the caller and a member both finished: her edition, and each side's latest finished read. */
export type BothRead = { book: SocialBook; mine: ReadOf; hers: ReadOf }

export type BothReadJson = {
  book: BookJsonOf
  mine: { rating: number | null; endedOn: string | null }
  hers: { rating: number | null; endedOn: string | null }
}

export function bothReadFromJson(json: BothReadJson): BothRead {
  const side = (read: BothReadJson['mine']): ReadOf => ({ rating: read.rating ?? null, endedOn: read.endedOn ?? null })
  return { book: socialBookFromJson(json.book), mine: side(json.mine), hers: side(json.hers) }
}

/** The members she follows who read (or want to read) the same Book as hers: three cards at most, and how many more. */
export type CircleBook = { book: string; members: MemberCard[]; more: number }

export type CircleBookJson = { book: string; members: CardJson[]; more: number }

export function circleBookFromJson(json: CircleBookJson): CircleBook {
  return { book: json.book, members: json.members.map(cardFromJson), more: Number(json.more) }
}

/**
 * Social v2a, Readers on a Book's page (contract §1.5): one followed member who holds the Book's work, with
 * the one state of hers that is most relevant and only what her profile shows the caller. `day`: the day of
 * the state (the read's end, its start, the day it was put down, the day it was added); `rating` and `review`
 * only where her switches show them; `sessionId`, `likes`, `liked` of the finished read (null / 0 / false
 * on any other state), `spoilers` and `folded` as the feed's.
 */
export type ReaderState = 'finished' | 'reading' | 'abandoned' | 'want'

export type BookReader = LikeFields &
  ReviewFlags & { member: MemberCard; state: ReaderState; day: string | null; rating: number | null; review: string | null }

export type BookReaderJson = {
  member: CardJson
  state: ReaderState
  day: string | null
  rating?: number | null
  review?: string | null
  spoilers?: boolean | null
  folded?: boolean | null
  sessionId?: string | null
  likes?: number | null
  liked?: boolean | null
}

export function bookReaderFromJson(json: BookReaderJson): BookReader {
  return {
    member: cardFromJson(json.member),
    state: json.state,
    day: json.day ?? null,
    rating: json.rating ?? null,
    review: json.review ?? null,
    ...reviewFlagsFromJson(json),
    ...likeFieldsFromJson(json),
  }
}

/** The keyset the next page of readers starts after (opaque to the screen: the database's `next`). */
export type ReadersCursor = { rank: number; day: string; member: string }

/** One page of a Book's readers: how many in all, this page's rows, and where the next page starts (null: the end). */
export type BookReadersPage = { total: number; items: BookReader[]; next: ReadersCursor | null }

export type BookReadersPageJson = { total: number; items: BookReaderJson[]; next: ReadersCursor | null }

export function bookReadersPageFromJson(json: BookReadersPageJson): BookReadersPage {
  return { total: Number(json.total), items: json.items.map(bookReaderFromJson), next: json.next ?? null }
}

/**
 * The keyset the next page of a member's finished history starts after (opaque to the screen: the database's
 * `next`): the read's end (`day`, the sentinel `0001-01-01` when it has none), when its row was written (`at`),
 * and the Library entry's id — the three keys `member_finished` orders by, so no row is repeated or skipped.
 */
export type FinishedCursor = { day: string; at: string; entry: string }

/** One page of a member's finished history, as her shelf's stack reads it (`member_finished`). */
export type MemberFinishedPage = { total: number; items: MemberFinished[]; next: FinishedCursor | null }

type FinishedCursorJson = FinishedCursor
type MemberFinishedPageJson = {
  total: number
  items: (Parameters<typeof reviewFlagsFromJson>[0] &
    Parameters<typeof likeFieldsFromJson>[0] & {
      book: ShelfBookJson
      endedOn: string | null
      rating: number | null
      review: string | null
    })[]
  next: FinishedCursorJson | null
}

/** One of her finished rows, as `member_profile` and `member_finished` carry it (the same mapping both ways). */
export function memberFinishedFromJson(json: MemberFinishedPageJson['items'][number]): MemberFinished {
  return {
    book: shelfBookFromJson(json.book),
    endedOn: json.endedOn ?? null,
    rating: json.rating ?? null,
    review: json.review ?? null,
    ...reviewFlagsFromJson(json),
    ...likeFieldsFromJson(json),
  }
}

export function memberFinishedPageFromJson(json: MemberFinishedPageJson): MemberFinishedPage {
  return { total: Number(json.total), items: json.items.map(memberFinishedFromJson), next: json.next ?? null }
}

/** Reading progress of a friend's open read, as `member_profile` carries it (null when her progress switch is off). */
export type MemberProgress = { page: number | null; percent: number | null; total: number | null }

type ProgressJson = { page?: number | null; percent?: number | null; total?: number | null }

export function memberProgressFromJson(json: ProgressJson | null | undefined): MemberProgress | null {
  if (!json) return null
  return { page: json.page ?? null, percent: json.percent ?? null, total: json.total ?? null }
}

/** Her accepted, unblocked connections; null when her follows switch is off or an older server sent none. */
export type MemberFollowCounts = { following: number; followers: number }

type FollowCountsJson = { following?: number | null; followers?: number | null }

export function memberFollowCountsFromJson(json: FollowCountsJson | null | undefined): MemberFollowCounts | null {
  if (!json) return null
  // `member_profile` keeps the follows key with both counts null when her Follows switch is off.
  if (json.following === null && json.followers === null) return null
  return { following: Number(json.following ?? 0), followers: Number(json.followers ?? 0) }
}

/** The two connection lists of a member's follow graph (`member_follows`). */
export type FollowsList = 'following' | 'followers'

/** The keyset the next page of `member_follows` starts after. */
export type FollowsCursor = { at: string; id: string }

/** One row of `member_follows`: her card and where the caller stands with her. */
export type MemberFollow = MemberCard & { at: string; following: boolean; requested: boolean; followsYou: boolean }

type MemberFollowJson = CardJson & { at: string; following?: boolean | null; requested?: boolean | null; followsYou?: boolean | null }

export function memberFollowFromJson(json: MemberFollowJson): MemberFollow {
  return {
    ...cardFromJson(json),
    at: json.at,
    following: Boolean(json.following),
    requested: Boolean(json.requested),
    followsYou: Boolean(json.followsYou),
  }
}

/** One row of `member_reading_log`: a day a Book moved (or a finished read's finish-day event), in the stored unit and the effective page total. */
export type MemberReadingLogRow = {
  day: string
  book: SocialBook
  startPage: number | null
  startPercent: number | null
  endPage: number | null
  endPercent: number | null
  total: number | null
  /** True when the read finished (a progress day of a finished read or a finish-day event). */
  finished: boolean
}

export type MemberReadingLogRowJson = {
  day: string
  book: BookJsonOf
  startPage?: number | null
  startPercent?: number | null
  endPage?: number | null
  endPercent?: number | null
  total?: number | null
  /** Optional for tolerance with an older server that sends no finished flag. */
  finished?: boolean | null
}

export function memberReadingLogRowFromJson(json: MemberReadingLogRowJson): MemberReadingLogRow {
  return {
    day: json.day,
    book: socialBookFromJson(json.book),
    startPage: json.startPage ?? null,
    startPercent: json.startPercent ?? null,
    endPage: json.endPage ?? null,
    endPercent: json.endPercent ?? null,
    total: json.total ?? null,
    finished: json.finished === true,
  }
}

/** Rows `member_follows` asks for (the database's limit too); fewer rows back is the end of the list. */
export const MEMBER_FOLLOWS_PAGE = 30
/** The database's ceiling for a `member_follows` page. */
export const MEMBER_FOLLOWS_MAX = 50
/** Days of a member's reading log the profile asks for (`member_reading_log`). */
export const MEMBER_LOG_DAYS = 7
/** The database's ceiling for `member_reading_log`'s day window. */
export const MEMBER_LOG_MAX_DAYS = 30
/** Rows a member's reading log asks for (the database's default limit). */
export const MEMBER_LOG_LIMIT = 60
/** The database's ceiling for `member_reading_log`'s rows. */
export const MEMBER_LOG_MAX_LIMIT = 100

/** Her section switches as the app reads them: keys an older server does not send are off. */
type SectionsJson = Partial<Record<SocialSection, boolean | null>> | null | undefined

export function sectionsFromJson(json: SectionsJson): SocialSections {
  return Object.fromEntries(SOCIAL_SECTIONS.map((key) => [key, Boolean(json?.[key])])) as SocialSections
}

/** The most Books `circleReading` / `circleWant` look at in one call (the database's limit too). */
export const CIRCLE_BOOKS_MAX = 50

/** What her followers see, section by section; all on by default. */
export const SOCIAL_SECTIONS = ['reading', 'want', 'finished', 'ratings', 'reviews', 'abandoned', 'year', 'progress', 'follows'] as const
export type SocialSection = (typeof SOCIAL_SECTIONS)[number]
export type SocialSections = Record<SocialSection, boolean>

/** Where the caller stands with a member. */
export type FollowState = 'self' | 'none' | 'requested' | 'following'

/** One of a member's finished Books on her profile: her latest finished read of it. */
export type MemberFinished = LikeFields &
  ReviewFlags & { book: ShelfBook; endedOn: string | null; rating: number | null; review: string | null }

/** Another member's profile (contract §1.5, member_profile). `visible` false: the card of a private account. */
export type MemberProfile =
  | { member: MemberCard; private: boolean; state: FollowState; visible: false }
  | {
      member: MemberCard
      private: boolean
      state: FollowState
      visible: true
      followsYou: boolean
      sections: SocialSections
      /** Accepted, non-blocked connection counts; null when her follows switch is off (or an older server sent none). */
      follows: MemberFollowCounts | null
      /** The earliest day of a read she shows; null with none. */
      since: string | null
      /** Entries, not reads; a count whose section is off is null. */
      counts: { read: number | null; reading: number | null; want: number | null }
      /** Her open reads, newest started first; `progress` is null when her progress switch is off (or an older server). */
      reading: { book: SocialBook; startedOn: string | null; progress: MemberProgress | null }[]
      want: { book: SocialBook; addedOn: string }[]
      finished: MemberFinished[]
    }
