import type { People } from '~/data/social'
import type { FollowsList, MemberCard, MemberFollow, MemberFollowCounts } from '~/data/socialShapes'

/**
 * What People and the member sheet decide (social v1, U3), apart from the screens so a test pins it and
 * a native port copies it. Nothing here talks to anything.
 */

export type PeopleSegment = 'following' | 'followers' | 'requests'

/** The segments, in order: Requests only while a request waits (or a row she just answered still shows). */
export function peopleSegments(requestsShown: boolean): PeopleSegment[] {
  return requestsShown ? ['following', 'followers', 'requests'] : ['following', 'followers']
}

/** The segment the page opens on: Requests when one waits, else Following. */
export function startSegment(requestsShown: boolean): PeopleSegment {
  return requestsShown ? 'requests' : 'following'
}

/** What a member's sheet offers, in order. Block is always there; Unfollow and Remove by what she knows of the relation. */
export type MemberAction = 'unfollow' | 'remove' | 'block'

export function memberActions(relation: { following: boolean; follower: boolean }): MemberAction[] {
  const actions: MemberAction[] = []
  if (relation.following) actions.push('unfollow')
  if (relation.follower) actions.push('remove')
  actions.push('block')
  return actions
}

/** What a Follow back answered, or what she asked before: shown at once, whatever the lists still say. */
export type FollowBack = 'following' | 'requested'

/** Follow back's face on a follower row: the button, the word Requested, or nothing. */
export type FollowBackFace = 'offer' | 'requested' | null

/**
 * A follower she does not follow back gets Follow back, unless she asked already (then Requested); what
 * she answered on this page (`answered`) wins over the list, which is read again only afterwards.
 */
export function followBackFace(
  member: { id: string; followsBack: boolean },
  asked: ReadonlySet<string>,
  answered: ReadonlyMap<string, FollowBack>,
): FollowBackFace {
  const reply = answered.get(member.id)
  if (reply) return reply === 'requested' ? 'requested' : null
  if (member.followsBack) return null
  return asked.has(member.id) ? 'requested' : 'offer'
}

/** A request row: waiting for her answer, or answered Accept on this page (and what Follow back said since). */
export type RequestState = 'asked' | 'accepted' | FollowBack
export type RequestItem = MemberCard & { askedAt: string; state: RequestState }

/**
 * The Requests segment: the requests waiting, plus the ones she accepted here, which stay (saying they
 * follow her now, with Follow back) until she leaves the page; newest ask first, as the database
 * lists them. Declined ones are gone at once (`gone`).
 */
export function requestRows(
  waiting: People['requests'],
  accepted: ReadonlyMap<string, RequestItem>,
  gone: ReadonlySet<string>,
): RequestItem[] {
  const rows = new Map<string, RequestItem>()
  for (const request of waiting) if (!gone.has(request.id)) rows.set(request.id, { ...request, state: 'asked' })
  for (const item of accepted.values()) rows.set(item.id, item)
  return [...rows.values()].sort((a, b) => Date.parse(b.askedAt) - Date.parse(a.askedAt))
}

/** What her row in another member's following/followers sheet shows (social follow graph). */
export type FollowListFace = 'you' | 'offer' | 'requested' | 'following'

export type FollowListRowActions = {
  self: boolean
  /** `you`: non-link, no actions; `offer`: Follow; `requested`: Requested; `following`: no Follow button. */
  face: FollowListFace
  /** ⋯ opens the MemberSheet actions (never on her own row). */
  more: boolean
  /** What the MemberSheet gets: `following` and `follower` from the row payload. */
  relation: { following: boolean; follower: boolean }
}

/**
 * A `member_follows` row as the follow-list sheet draws it: herself is "You" (non-link, nothing to do); someone
 * she follows has no Follow button but keeps ⋯; anyone else gets Follow, or Requested when she already asked.
 */
export function followListRowActions(
  row: Pick<MemberFollow, 'id' | 'following' | 'requested' | 'followsYou'>,
  viewerId: string | null,
): FollowListRowActions {
  if (viewerId !== null && row.id === viewerId) {
    return { self: true, face: 'you', more: false, relation: { following: false, follower: false } }
  }
  return {
    self: false,
    face: row.following ? 'following' : row.requested ? 'requested' : 'offer',
    more: true,
    relation: { following: row.following, follower: row.followsYou },
  }
}

/** One side of her follows counts row: the list it opens and whether it is a button (count > 0). */
export type FollowCountSide = { list: FollowsList; count: number; interactive: boolean }

/**
 * The hero's follows counts row, or null when it must not stand: only a visible profile whose *Follows*
 * switch is on and whose counts are present (an older server sends none). A zero count is a quiet span,
 * never a dead button.
 */
export function followCountSides(
  counts: MemberFollowCounts | null,
  visible: boolean,
  follows: boolean,
): { following: FollowCountSide; followers: FollowCountSide } | null {
  if (!visible || !follows || !counts) return null
  return {
    following: { list: 'following', count: counts.following, interactive: counts.following > 0 },
    followers: { list: 'followers', count: counts.followers, interactive: counts.followers > 0 },
  }
}
