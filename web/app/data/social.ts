import type { SupabaseClient } from '@supabase/supabase-js'
import { isNoAnswer } from './network'
import {
  CIRCLE_BOOKS_MAX,
  MEMBER_FOLLOWS_MAX,
  MEMBER_FOLLOWS_PAGE,
  MEMBER_LOG_DAYS,
  MEMBER_LOG_LIMIT,
  MEMBER_LOG_MAX_DAYS,
  MEMBER_LOG_MAX_LIMIT,
  bookReadersPageFromJson,
  bothReadFromJson,
  cardFromJson,
  circleBookFromJson,
  mapSocialError,
  memberFinishedFromJson,
  memberFinishedPageFromJson,
  memberFollowCountsFromJson,
  memberFollowFromJson,
  memberProgressFromJson,
  memberReadingLogRowFromJson,
  recentLikeFromJson,
  sectionsFromJson,
  socialBookFromJson,
  type BookReadersPage,
  type BookReadersPageJson,
  type BothRead,
  type BothReadJson,
  type CircleBook,
  type CircleBookJson,
  type FinishedCursor,
  type FollowState,
  type FollowsList,
  type LikeResult,
  type MemberCard,
  type MemberFinishedPage,
  type MemberFinishedPageJson,
  type MemberFollow,
  type MemberProfile,
  type MemberReadingLogRow,
  type ReadersCursor,
  type RecentLike,
  type RecentLikeJson,
  type SocialBook,
  type SocialResult,
  type SocialSection,
  type SocialSections,
} from './socialShapes'

/**
 * Following (social v1, docs/proposals/social-v1-contract.md §2): her own social settings (private or
 * public, what her followers see, her follow link), opening someone's link, asking to follow,
 * answering, unfollowing, blocking, her people, and another member's profile. Every rule is the
 * database's (contract §1.5); this file only calls its functions and reads what they answer.
 *
 * What never leaves the database: a member's address (a card carries a name and a photo path, nothing
 * else), the reading of anyone the caller may not see (a profile of a private account she does not
 * follow is the card alone), and whether an id belongs to a member at all (a stranger, a blocked
 * member and a renewed link all answer the same). Offline, every call is refused with `offline`
 * before anything is sent, as every repository here does.
 *
 * Version 2a (docs/proposals/social-v2a-contract.md §1.2–1.4, §2) adds likes (`like`, `unlike`,
 * `sessionLikers`, `myRecentLikes`), "You both read" (`bothRead`) and who reads or wants the same Book
 * (`circleReading`, `circleWant`). Likes need the connection (offline: `offline`, nothing is queued);
 * so do the others.
 */

export type {
  BookReader,
  BookReadersPage,
  BothRead,
  CircleBook,
  FinishedCursor,
  FollowsCursor,
  FollowsList,
  FollowState,
  LikeFields,
  LikeResult,
  MemberCard,
  MemberFinished,
  MemberFinishedPage,
  MemberFollow,
  MemberFollowCounts,
  MemberProfile,
  MemberProgress,
  MemberReadingLogRow,
  RecentLike,
  ReadersCursor,
  ReaderState,
  ReadOf,
  ReviewFlags,
  SocialBook,
  SocialErrorCode,
  SocialResult,
  SocialSection,
  SocialSections,
} from './socialShapes'
export {
  CIRCLE_BOOKS_MAX,
  MEMBER_FOLLOWS_MAX,
  MEMBER_FOLLOWS_PAGE,
  MEMBER_LOG_DAYS,
  MEMBER_LOG_LIMIT,
  MEMBER_LOG_MAX_DAYS,
  MEMBER_LOG_MAX_LIMIT,
  SOCIAL_SECTIONS,
} from './socialShapes'

/** Her own settings. `link`: the token of her follow link; `requests`: asks waiting for her answer. */
export type MySocial = { private: boolean; sections: SocialSections; link: string; requests: number }

/** What a follow link opens: the member behind it and where the caller stands with her. */
export type FollowTarget = { member: MemberCard; private: boolean; state: FollowState }

/** A row of Following or Followers: `at` is when the follow was accepted, the keyset for the next page. */
export type Followed = MemberCard & { at: string; followsYou: boolean }
export type Follower = MemberCard & { at: string; followsBack: boolean }

/** The lists that come in pages, newest follow first. Requests (at most 20 waiting) and Requested never do. */
export type PeopleList = FollowsList

/** How many rows `people()` and `peoplePage()` ask for; fewer rows back than this is the end of the list. */
export const PEOPLE_PAGE = 30

/**
 * `following` and `followers`: the first page (`PEOPLE_PAGE`) of each; `followingIds`: everyone she follows
 * (150 at most), which what is not paged needs (the feed keeps the entries of people she still follows, a
 * Followers row says whether she follows that member).
 */
export type People = {
  following: Followed[]
  followers: Follower[]
  followingIds: string[]
  requests: (MemberCard & { askedAt: string })[]
  requested: MemberCard[]
}

export type Social = {
  /** Her settings; the first call makes them (private, every section on, a fresh link). */
  mine(): Promise<SocialResult<MySocial>>
  /** Going public accepts the requests waiting and drops the declined ones. */
  setPrivate(on: boolean): Promise<SocialResult<MySocial>>
  /** Switches the sections named; the rest stay. */
  setSections(sections: Partial<SocialSections>): Promise<SocialResult<MySocial>>
  /** A new link; the old one answers null. */
  renewLink(): Promise<SocialResult<MySocial>>
  /** The member behind a link token; null for an unknown, renewed or blocked link. */
  target(token: string): Promise<SocialResult<FollowTarget | null>>
  follow(member: string): Promise<SocialResult<'following' | 'requested'>>
  withdraw(member: string): Promise<SocialResult<void>>
  answer(member: string, accept: boolean): Promise<SocialResult<void>>
  unfollow(member: string): Promise<SocialResult<void>>
  removeFollower(member: string): Promise<SocialResult<void>>
  block(member: string): Promise<SocialResult<void>>
  unblock(member: string): Promise<SocialResult<void>>
  people(): Promise<SocialResult<People>>
  /** The page of Following or Followers after the row `before` (`at` and `id`); fewer than `PEOPLE_PAGE`: the end. */
  peoplePage(list: 'following', before: { at: string; id: string }): Promise<SocialResult<Followed[]>>
  peoplePage(list: 'followers', before: { at: string; id: string }): Promise<SocialResult<Follower[]>>
  blocked(): Promise<SocialResult<MemberCard[]>>
  /** A member's profile; null when she is not reachable (and for herself). */
  profile(member: string): Promise<SocialResult<MemberProfile | null>>
  /** Her whole Want to read (the profile's See all); null when not visible or switched off. */
  want(member: string): Promise<SocialResult<{ book: SocialBook; addedOn: string }[] | null>>
  /** Likes a finished read (`MemberFinished.sessionId`, a feed entry's); idempotent. `not_found` for one she may not see, `rate_limited` past 300 an hour. */
  like(session: string): Promise<SocialResult<LikeResult>>
  /** Takes the like back; idempotent. */
  unlike(session: string): Promise<SocialResult<LikeResult>>
  /** Who liked her own finished read, newest first (anyone else's: `not_found`). */
  sessionLikers(session: string): Promise<SocialResult<MemberCard[]>>
  /** Home's Your friends: her reads liked in the last week, newest like first, five at most. */
  myRecentLikes(): Promise<SocialResult<RecentLike[]>>
  /** The Books she and the member both finished (her editions, newest of hers first); `year`: her reads ended that year. `[]` when she may not see them. */
  bothRead(member: string, year?: number | null): Promise<SocialResult<BothRead[]>>
  /** Of her open reads (Book ids, 50 at most), who she follows reads the same Book now; Books with nobody are left out. */
  circleReading(books: readonly string[]): Promise<SocialResult<CircleBook[]>>
  /** The same for her Want to read and theirs. */
  circleWant(books: readonly string[]): Promise<SocialResult<CircleBook[]>>
  /**
   * Readers on a Book's page (contract §1.5): the members she follows who hold the Book's work, each in her most
   * relevant state and as far as her profile shows it, finished with a review first. `after`: the previous page's
   * `next`; `limit`: at most `READERS_PAGE`. An empty page for a Manual book, one she cannot read, or nobody.
   */
  bookReaders(book: string, after?: ReadersCursor | null, limit?: number): Promise<SocialResult<BookReadersPage>>
  /**
   * Her whole finished history, a page at a time — the read her shelf's full-screen Stack uses, where
   * `profile()` stops at her newest 12 rows. The same rows, in the same order, behind the same guards (who may
   * see her at all, her *Finished* switch, a hidden entry), so a page can be handed straight to the document a
   * shelf is built from (`data/memberShelf.ts`). `after`: the previous page's `next`; `limit`: at most
   * `SHELF_PAGE`. Null when she is not visible or her *Finished* switch is off (nothing may be read then).
   */
  memberFinished(member: string, after?: FinishedCursor | null, limit?: number): Promise<SocialResult<MemberFinishedPage | null>>
  /**
   * One page (`MEMBER_FOLLOWS_PAGE`, at most `MEMBER_FOLLOWS_MAX`) of her accepted, unblocked Following or
   * Followers, newest accepted first. `before` / `beforeId`: the last row's `at` and `id`; null when the
   * caller may not see her graph (private account, her *Follows* switch off, blocked, unknown).
   */
  memberFollows(
    member: string,
    list: FollowsList,
    before?: string | null,
    beforeId?: string | null,
    limit?: number,
  ): Promise<SocialResult<MemberFollow[] | null>>
  /**
   * Her reading log over the last `days` calendar days (`MEMBER_LOG_DAYS`, at most `MEMBER_LOG_MAX_DAYS`),
   * newest day first, at most `MEMBER_LOG_LIMIT` rows. Null when the caller may not see her progress.
   */
  memberReadingLog(member: string, days?: number, limit?: number): Promise<SocialResult<MemberReadingLogRow[] | null>>
}

/** The most readers one `bookReaders` call returns (the database's limit too); the See-all sheet pages by it. */
export const READERS_PAGE = 50

/** The most finished rows one `memberFinished` call returns (the database's limit too, 150): the shelf page's page. */
export const SHELF_PAGE = 100

/** `https://<site>/f/<token>`: the link the share sheet hands out. */
export function followLink(origin: string, token: string): string {
  return `${origin}/f/${token}`
}

// ------------------------------------------------------------- the database's JSON

type CardJson = Parameters<typeof cardFromJson>[0]
type BookJson = Parameters<typeof socialBookFromJson>[0]

type SectionsJson = Partial<Record<SocialSection, boolean | null>> | null | undefined
type ProfileProgressJson = { page?: number | null; percent?: number | null; total?: number | null } | null | undefined
type ProfileFollowsJson = { following?: number | null; followers?: number | null } | null | undefined
type MemberFollowRowJson = Parameters<typeof memberFollowFromJson>[0]
type MemberLogRowJson = Parameters<typeof memberReadingLogRowFromJson>[0]
type MySocialJson = { private: boolean; sections?: SectionsJson; link: string; requests: number }
type FollowTargetJson = { member: CardJson; private: boolean; state: FollowState }
type FollowedJson = CardJson & { at: string; followsYou: boolean }
type FollowerJson = CardJson & { at: string; followsBack: boolean }
type PeopleJson = {
  following: FollowedJson[]
  followers: FollowerJson[]
  followingIds: string[]
  requests: (CardJson & { askedAt: string })[]
  requested: CardJson[]
}
type ProfileJson =
  | { member: CardJson; private: boolean; state: FollowState; visible: false }
  | {
      member: CardJson
      private: boolean
      state: FollowState
      visible: true
      followsYou: boolean
      sections?: SectionsJson
      follows?: ProfileFollowsJson
      since: string | null
      counts: { read: number | null; reading: number | null; want: number | null }
      reading: { book: BookJson; startedOn: string | null; progress?: ProfileProgressJson }[]
      want: { book: BookJson; addedOn: string }[]
      finished: MemberFinishedPageJson['items']
    }

function mySocialFromJson(json: MySocialJson): MySocial {
  return { private: json.private, sections: sectionsFromJson(json.sections), link: json.link, requests: Number(json.requests) }
}

function targetFromJson(json: FollowTargetJson): FollowTarget {
  return { member: cardFromJson(json.member), private: json.private, state: json.state }
}

const followedFromJson = (json: FollowedJson): Followed => ({ ...cardFromJson(json), at: json.at, followsYou: Boolean(json.followsYou) })
const followerFromJson = (json: FollowerJson): Follower => ({ ...cardFromJson(json), at: json.at, followsBack: Boolean(json.followsBack) })

function peopleFromJson(json: PeopleJson): People {
  return {
    following: json.following.map(followedFromJson),
    followers: json.followers.map(followerFromJson),
    followingIds: [...json.followingIds],
    requests: json.requests.map((r) => ({ ...cardFromJson(r), askedAt: r.askedAt })),
    requested: json.requested.map(cardFromJson),
  }
}

function profileFromJson(json: ProfileJson): MemberProfile {
  const member = cardFromJson(json.member)
  if (!json.visible) return { member, private: json.private, state: json.state, visible: false }
  return {
    member,
    private: json.private,
    state: json.state,
    visible: true,
    followsYou: Boolean(json.followsYou),
    sections: sectionsFromJson(json.sections),
    follows: memberFollowCountsFromJson(json.follows),
    since: json.since ?? null,
    counts: { read: json.counts.read ?? null, reading: json.counts.reading ?? null, want: json.counts.want ?? null },
    reading: json.reading.map((r) => ({
      book: socialBookFromJson(r.book),
      startedOn: r.startedOn ?? null,
      progress: memberProgressFromJson(r.progress),
    })),
    want: json.want.map((w) => ({ book: socialBookFromJson(w.book), addedOn: w.addedOn })),
    // The same row `member_finished` hands out, mapped once (socialShapes.ts `memberFinishedFromJson`).
    finished: json.finished.map(memberFinishedFromJson),
  }
}

// ------------------------------------------------------------- the repository

export function createSocial(client: SupabaseClient, { online = () => true }: { online?: () => boolean } = {}): Social {
  /** One call to a database function: offline refused first, a refusal mapped, the answer read by `read`. */
  async function call<J, T>(fn: string, args: Record<string, unknown>, read: (json: J) => T): Promise<SocialResult<T>> {
    if (!online()) return { data: null, error: 'offline' }
    // A request that throws (a navigation cancelled it: WebKit says "Fetch API cannot load … due to access control
    // checks") got no answer: the same as offline, and never a rejection for a caller that did not expect one.
    const answer = await Promise.resolve(client.rpc(fn, args)).catch(() => null)
    if (!answer) return { data: null, error: 'offline' }
    // A connection that answers nothing is offline, not an unknown failure (as memberStats.ts has it).
    if (isNoAnswer(answer)) return { data: null, error: 'offline' }
    if (answer.error) return { data: null, error: mapSocialError(answer.error) }
    return { data: read(answer.data as J), error: null }
  }

  const nothing = () => undefined
  const likeResultOf = (json: LikeResult): LikeResult => ({ likes: Number(json.likes), liked: Boolean(json.liked) })
  const clamp = (value: number, lo: number, hi: number) => Math.min(Math.max(Number.isFinite(value) ? Math.trunc(value) : lo, lo), hi)

  /** `circle_reading` / `circle_want`: the first `CIRCLE_BOOKS_MAX` Books; none to ask about asks nothing. */
  function circle(fn: 'circle_reading' | 'circle_want', books: readonly string[]): Promise<SocialResult<CircleBook[]>> {
    const asked = [...new Set(books)].slice(0, CIRCLE_BOOKS_MAX)
    if (asked.length === 0) return Promise.resolve({ data: [], error: null })
    return call<CircleBookJson[], CircleBook[]>(fn, { p_books: asked }, (j) => j.map(circleBookFromJson))
  }

  return {
    mine: () => call('my_social', {}, mySocialFromJson),
    setPrivate: (on) => call('set_private', { p_private: on }, mySocialFromJson),
    setSections: (sections) => call('set_social_sections', { p_sections: sections }, mySocialFromJson),
    renewLink: () => call('renew_follow_link', {}, mySocialFromJson),

    target: (token) => call<FollowTargetJson | null, FollowTarget | null>('follow_target', { p_token: token }, (j) => (j ? targetFromJson(j) : null)),

    follow: (member) => call<{ state: 'following' | 'requested' }, 'following' | 'requested'>('follow', { p_member: member }, (j) => j.state),
    withdraw: (member) => call('withdraw_request', { p_member: member }, nothing),
    answer: (member, accept) => call('answer_request', { p_member: member, p_accept: accept }, nothing),
    unfollow: (member) => call('unfollow', { p_member: member }, nothing),
    removeFollower: (member) => call('remove_follower', { p_member: member }, nothing),
    block: (member) => call('block', { p_member: member }, nothing),
    unblock: (member) => call('unblock', { p_member: member }, nothing),

    people: () => call('my_people', {}, peopleFromJson),
    peoplePage: ((list: PeopleList, before: { at: string; id: string }) =>
      call<(FollowedJson | FollowerJson)[], (Followed | Follower)[]>(
        'my_people_page',
        { p_list: list, p_before: before.at, p_before_id: before.id, p_limit: PEOPLE_PAGE },
        (j) => j.map((row) => (list === 'following' ? followedFromJson(row as FollowedJson) : followerFromJson(row as FollowerJson))),
      )) as Social['peoplePage'],
    blocked: () => call<CardJson[], MemberCard[]>('my_blocked', {}, (j) => j.map(cardFromJson)),

    profile: (member) => call<ProfileJson | null, MemberProfile | null>('member_profile', { p_member: member }, (j) => (j ? profileFromJson(j) : null)),
    want: (member) =>
      call<{ book: BookJson; addedOn: string }[] | null, { book: SocialBook; addedOn: string }[] | null>(
        'member_want',
        { p_member: member },
        (j) => (j ? j.map((w) => ({ book: socialBookFromJson(w.book), addedOn: w.addedOn })) : null),
      ),

    like: (session) => call<LikeResult, LikeResult>('like', { p_session: session }, likeResultOf),
    unlike: (session) => call<LikeResult, LikeResult>('unlike', { p_session: session }, likeResultOf),
    sessionLikers: (session) => call<CardJson[], MemberCard[]>('session_likers', { p_session: session }, (j) => j.map(cardFromJson)),
    myRecentLikes: () => call<RecentLikeJson[], RecentLike[]>('my_recent_likes', {}, (j) => j.map(recentLikeFromJson)),
    bothRead: (member, year = null) =>
      call<BothReadJson[], BothRead[]>('both_read', { p_member: member, p_year: year }, (j) => j.map(bothReadFromJson)),
    memberFinished: (member, after = null, limit = SHELF_PAGE) =>
      call<MemberFinishedPageJson | null, MemberFinishedPage | null>(
        'member_finished',
        { p_member: member, p_after: after, p_limit: Math.min(Math.max(1, limit), SHELF_PAGE) },
        (j) => (j ? memberFinishedPageFromJson(j) : null),
      ),
    memberFollows: (member, list, before = null, beforeId = null, limit = MEMBER_FOLLOWS_PAGE) =>
      call<MemberFollowRowJson[] | null, MemberFollow[] | null>(
        'member_follows',
        {
          p_member: member,
          p_list: list,
          p_before: before,
          p_before_id: beforeId,
          p_limit: clamp(limit, 1, MEMBER_FOLLOWS_MAX),
        },
        (j) => (j ? j.map(memberFollowFromJson) : null),
      ),
    memberReadingLog: (member, days = MEMBER_LOG_DAYS, limit = MEMBER_LOG_LIMIT) =>
      call<MemberLogRowJson[] | null, MemberReadingLogRow[] | null>(
        'member_reading_log',
        {
          p_member: member,
          p_days: clamp(days, 1, MEMBER_LOG_MAX_DAYS),
          p_limit: clamp(limit, 1, MEMBER_LOG_MAX_LIMIT),
        },
        (j) => (j ? j.map(memberReadingLogRowFromJson) : null),
      ),
    bookReaders: (book, after = null, limit = READERS_PAGE) =>
      call<BookReadersPageJson, BookReadersPage>(
        'book_readers',
        { p_book: book, p_after: after, p_limit: Math.min(Math.max(1, limit), READERS_PAGE) },
        bookReadersPageFromJson,
      ),
    circleReading: (books) => circle('circle_reading', books),
    circleWant: (books) => circle('circle_want', books),
  }
}
