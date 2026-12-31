import { defineStore } from 'pinia'
import { forgetBothRead, readBothRead, sameBothRead, saveBothRead } from '~/data/bothReadDevice'
import { createMemberStats, type MemberRecord, type MemberStats } from '~/data/memberStats'
import type {
  BothRead,
  FinishedCursor,
  FollowsCursor,
  FollowsList,
  MemberFinished,
  MemberFollow,
  MemberProfile,
  MemberReadingLogRow,
  SocialBook,
  SocialErrorCode,
} from '~/data/social'
import { MEMBER_FOLLOWS_PAGE } from '~/data/social'
import type { StatsYear } from '~/data/stats'
import { defaultRange, type ChartRange } from '~/data/statsChart'
import { useSessionStore } from '~/stores/session'
import { useSocialStore } from '~/stores/social'
import { profileAfter, yearIn, type RelationChange } from '~/utils/memberProfile'
import { isoDay } from '~/utils/dates'
import { createRereads } from '~/utils/rereads'

/** Her whole Want to read, newest first (*See all*). */
export type MemberWant = { book: SocialBook; addedOn: string }[]

/**
 * Her whole finished history, as her shelf's Stack reads it (`social.memberFinished`): the pages read so far,
 * newest first, and the keyset of the page after them (null: the end, or nothing read yet). Kept per member for
 * the session, so scrolling back up the pile costs nothing.
 */
export type MemberShelf = {
  /** The rows read so far, in her profile's order. */
  items: MemberFinished[]
  /** How many finished rows she has in all (her profile's `counts.read`), or null while the first page is on its way. */
  total: number | null
  /** The keyset of the page after these rows; null: the end, or no first page yet. */
  next: FinishedCursor | null
  /** The first page is on its way. */
  loading: boolean
  /** A page after the first is on its way. */
  more: boolean
  /** The last refusal, with the first page still unread: the shelf page says so rather than showing nothing. */
  error: SocialErrorCode | null
  /**
   * Every page is held: `next` was null on the last answer of one whole read (`loadWholeShelf`), so `items` is her
   * whole history and the shelf page may build its document once. Never set by a read that failed or stopped early:
   * a tail that was not fetched is never drawn as if it were all of it.
   */
  whole: boolean
}

const emptyShelf = (): MemberShelf => ({ items: [], total: null, next: null, loading: false, more: false, error: null, whole: false })

/** Her recent reading log (`member_reading_log`), one 7-day answer per member; nothing on the device. */
export type MemberLog = {
  rows: MemberReadingLogRow[]
  /** A request is on its way. */
  loading: boolean
  /** A successful answer came (even empty or a null refusal); a failed read stays false so a later load retries. */
  loaded: boolean
  /** The last refusal; the section stays hidden while it is set. */
  error: SocialErrorCode | null
}

const emptyLog = (): MemberLog => ({ rows: [], loading: false, loaded: false, error: null })

/** One of her follow-graph lists (`member_follows`), a page at a time keyed by member and list. */
export type MemberFollowList = {
  items: MemberFollow[]
  /** The keyset of the page after these rows; null at the end or before the first page. */
  next: FollowsCursor | null
  loading: boolean
  more: boolean
  loaded: boolean
  error: SocialErrorCode | null
  /** The server answered null: her graph is not for the caller (switch off, private, blocked, or an old server). */
  denied: boolean
}

const emptyFollowList = (): MemberFollowList => ({
  items: [],
  next: null,
  loading: false,
  more: false,
  loaded: false,
  error: null,
  denied: false,
})

const emptyFollowLists = (): Record<FollowsList, MemberFollowList> => ({ following: emptyFollowList(), followers: emptyFollowList() })

/** The key of `MemberView.bothRead`: one year, or `all`. */
export const bothReadKey = (year: number | null): string => (year === null ? 'all' : String(year))

/** What the page knows of one member. */
export type MemberView = {
  /** Her profile; `null`: there is nobody to show (a missing member, or one who blocked her). */
  profile: MemberProfile | null
  /** Her reading record (her figures); null while it is on its way, or when it is not for her. */
  record: MemberRecord | null
  /** Whether the record is still being asked for. */
  recordLoading: boolean
  /** The last refusal of reading her record, with none on screen: her figures are missing, not "not for you". */
  recordError: SocialErrorCode | null
  /** Her whole Want to read, once asked for. */
  want: MemberWant | null
  /**
   * The Books she and the member both finished ("You both read"), by `bothReadKey`: all her years, or one.
   * An extra section: never an error, a refusal or being offline leaves what was read, or nothing.
   */
  bothRead: Record<string, BothRead[]>
  /** The answer for "You both read" is on its way and none is held yet: the page holds the section's box meanwhile. */
  bothReadLoading: boolean
  /** The year in the pills. */
  year: StatsYear
  /** The chart's mode and window (data/statsChart.ts): kept while the member opens a book from a bar's sheet and comes back. */
  chart: ChartRange
  /** The last refusal of reading her, with no copy to show instead: `offline`, or something else (a retry). */
  error: SocialErrorCode | null
  /** The first answer has come (the profile, or that there is none). */
  loaded: boolean
  /** A follow or a withdrawal on its way. */
  busy: boolean
  /** The last refusal of a follow or a withdrawal. */
  failed: SocialErrorCode | null
  /** Her finished history, a page at a time: her shelf's Stack, where her profile stops at 12. */
  shelf: MemberShelf
  /** Her last 7 days of progress (`member_reading_log`), read after her profile when *Progress* is on. */
  log: MemberLog
  /** Her follow graph's pages, by list: opened on demand from the hero counts. */
  followLists: Record<FollowsList, MemberFollowList>
}

const fresh = (): MemberView => ({
  profile: null,
  record: null,
  recordLoading: false,
  recordError: null,
  want: null,
  bothRead: {},
  bothReadLoading: false,
  year: 'all',
  chart: defaultRange(isoDay()),
  error: null,
  loaded: false,
  busy: false,
  failed: null,
  shelf: emptyShelf(),
  log: emptyLog(),
  followLists: emptyFollowLists(),
})

/**
 * Another member's profile and her year in review (social v1, U4): per member id her profile (social.profile), her
 * reading record (createMemberStats(...).record), her whole Want to read (social.want, for *See all*) and the year
 * in the pills. Read each time the page shows, online only: offline the last copy this session loaded stays on
 * screen, or the page says it is offline. Nothing of her is kept on the device but the last "You both read" answer
 * per friend (data/bothReadDevice.ts, a whitelist under libellus., this member's, bounded; it goes when her
 * finished section goes off, her profile closes or the relation ends, and with the rest on signing out), drawn at
 * once on a return visit and read afresh behind it. Signing out, or another member signing in, forgets every other
 * copy. An answer can be prefetched before her page opens (prefetchBothRead: a tap on a friend, a row coming into
 * view), one request in flight per friend, held in memory only and shown once her profile says it is hers to show.
 * Read only apart from Follow, Ask to follow and its withdrawal (social store), each followed by a fresh read.
 */
export const useMemberProfileStore = defineStore('memberProfile', () => {
  const nuxtApp = useNuxtApp()
  const backend = useBackend()
  const session = useSessionStore()
  const social = useSocialStore()

  let stats: MemberStats | null = null
  function statsRepo(): MemberStats | null {
    if (!backend) return null
    stats ??= createMemberStats(backend, { online: isOnline, outside: () => nuxtApp.$i18n.t('book.outsideCatalogue') })
    return stats
  }

  /** Members whose follow or withdrawal got no answer: her profile is read again when back online. */
  const rereads = createRereads<string>()

  /**
   * "You both read" asked for ahead of her page (`prefetchBothRead`, or the page's own load, started in parallel with her
   * profile), one answer per friend for `ASKED_FOR_MS`: a tap, a row in view and the page itself all reuse it, so
   * a tap a minute after her row warmed does not fetch it again. Held in this store only (forgotten with the member),
   * a few friends at most; never shown by itself.
   */
  const asked = new Map<string, { at: number; answer: ReturnType<typeof social.bothRead> }>()
  const ASKED_FOR_MS = 3 * 60_000
  const ASKED_KEEP = 12
  /** The answer for all her years: the one asked for lately, else a request of its own (and kept for the next). */
  function askBothRead(id: string) {
    const held = asked.get(id)
    if (held && Date.now() - held.at < ASKED_FOR_MS) return held.answer
    const answer = social.bothRead(id, null)
    // A refusal or a connection that dropped is not kept: the next ask tries again.
    void answer.then((result) => {
      if (result.error && asked.get(id)?.answer === answer) asked.delete(id)
    })
    asked.delete(id)
    asked.set(id, { at: Date.now(), answer })
    while (asked.size > ASKED_KEEP) asked.delete(asked.keys().next().value as string)
    return answer
  }
  /**
   * Starts asking for the Books you both read with her, before her page is open (a tap on her, her row coming into
   * view). Online only; one request per friend however many ask. Resolves with the answer (null: offline or nothing
   * came), which the caller may use to warm what it draws (the reel's covers). Nothing is shown from it by itself.
   */
  async function prefetchBothRead(id: string): Promise<BothRead[] | null> {
    if (!isOnline() || !session.member) return null
    const answer = await askBothRead(id)
    return answer.error ? null : answer.data
  }

  const views = ref<Record<string, MemberView>>({})

  /**
   * Her finished history's pages in flight, one request per page (the shelf page may ask again while it shows,
   * and a scroll or a re-entry must not double it).
   */
  const shelfAsks = new Set<string>()
  /** Log and follow-list requests in flight, so a re-entry or a double tap does not ask twice. */
  const logAsks = new Map<string, Promise<void>>()
  const followAsks = new Set<string>()
  /** Bumped when a member's log or graph caches are dropped: an answer that began before is ignored. */
  const logEpochs = new Map<string, number>()
  const followEpochs = new Map<string, number>()

  /**
   * Her whole finished history, one `SHELF_PAGE` page at a time, for her shelf's Stack: her profile's `finished`
   * stops at 12, the pile must not. The first page is read by the shelf page when it mounts (`loadShelf`), and
   * the pages behind it either as the pile comes near the end of what it holds (`loadMoreShelf`) or, for the Stack,
   * all of them before anything is drawn (`loadWholeShelf`): every page is kept for the session, so going back
   * never asks again.
   *
   * Online only, and refused where it is not hers to show: her profile is what says she may be seen at all and
   * that her *Finished* switch is on, so nothing is asked before it is read, and nothing is kept for a member it
   * would not be (an unfollow, a block).
   */
  function mayReadShelf(id: string): boolean {
    const profile = viewOf(id).profile
    return !!profile && profile.visible && profile.sections.finished
  }

  async function loadShelf(id: string, { again = false }: { again?: boolean } = {}): Promise<void> {
    if (!mayReadShelf(id) || !isOnline()) return
    const had = viewOf(id).shelf
    // Read already (or on its way): a re-entry of the page takes what the session holds, not a second request.
    if (!again && (had.loading || had.total !== null)) return
    const run = generation
    const member = session.member?.id
    const key = `${id}:first`
    if (shelfAsks.has(key)) return
    shelfAsks.add(key)
    patch(id, { shelf: { ...had, loading: true, error: null } })
    const answer = await social.memberFinished(id)
    shelfAsks.delete(key)
    if (run !== generation || member !== session.member?.id) return
    if (answer.error) return patch(id, { shelf: { ...viewOf(id).shelf, loading: false, error: answer.error } })
    // Null: she is not there any more, or her switch went off: nothing of her shelf stays.
    if (!answer.data) return patch(id, { shelf: emptyShelf() })
    // A page that came after this one (a re-read raced a first read) keeps what it added.
    const now = viewOf(id).shelf
    const items = now.items.length > answer.data.items.length ? now.items : answer.data.items
    patch(id, { shelf: { ...now, items, total: answer.data.total, next: answer.data.next, loading: false, error: null, whole: answer.data.next === null && items.length >= answer.data.total } })
  }

  /** The page after the rows held, when the pile comes near their end. Never past the end, never twice. */
  async function loadMoreShelf(id: string): Promise<void> {
    const had = viewOf(id).shelf
    if (!had.next || had.more || had.loading || !isOnline() || !mayReadShelf(id)) return
    const run = generation
    const member = session.member?.id
    const cursor: FinishedCursor = had.next
    const key = `${id}:${cursor.entry}`
    if (shelfAsks.has(key)) return
    shelfAsks.add(key)
    patch(id, { shelf: { ...had, more: true } })
    const answer = await social.memberFinished(id, cursor)
    shelfAsks.delete(key)
    if (run !== generation || member !== session.member?.id) return
    // A refusal leaves the page to the next scroll's ask; the rows already held are hers to show.
    if (answer.error || !answer.data) return patch(id, { shelf: { ...viewOf(id).shelf, more: false } })
    const now = viewOf(id).shelf
    // One row per Book: a page read after her profile's 12 (or after another page) must not repeat one.
    const seen = new Set(now.items.map((item) => item.book.id))
    const items = [...now.items, ...answer.data.items.filter((item) => !seen.has(item.book.id))]
    patch(id, { shelf: { ...now, items, total: answer.data.total, next: answer.data.next, more: false, whole: answer.data.next === null && items.length >= answer.data.total } })
  }

  /**
   * Her whole history in one go, for the shelf's Stack: the first page, then every page behind it until `next` is
   * null, one after the other and never in parallel (the keyset is what says where a page begins, so a page may only
   * be asked for once the one before it has answered). Resolves when the read is over: with `shelf.whole` set, the
   * caller may build its document once and never replace it; with `error` or a `next` still left, the stack page
   * says so above what it holds rather than drawing a partial pile as if it were all of her.
   *
   * Nothing is asked again for a history this session already holds whole: the end of her list does not grow during
   * a session, and re-entering the page must not refetch or rebuild it. A read that stopped early (a refusal) is
   * resumed by the next call, from the cursor it stopped at.
   */
  async function loadWholeShelf(id: string): Promise<void> {
    if (!mayReadShelf(id) || !isOnline()) return
    await loadShelf(id)
    // The first page itself was refused (`shelf.error`); the page above the pile offers the retry.
    while (viewOf(id).shelf.next && !viewOf(id).shelf.loading && !viewOf(id).shelf.more) {
      const before = viewOf(id).shelf
      await loadMoreShelf(id)
      const now = viewOf(id).shelf
      // A page that did not come back (offline, a refusal) ends the walk where it stands; so does a stored cursor
      // that did not move on, which no answer of the database's makes.
      if (!now.next || now.items.length === before.items.length || now.next === before.next) break
    }
  }
  /** Bumped when the member changes: an answer that began before it is thrown away. */
  let generation = 0

  const viewOf = (id: string): MemberView => views.value[id] ?? fresh()
  function patch(id: string, change: Partial<MemberView>) {
    views.value = { ...views.value, [id]: { ...viewOf(id), ...change } }
  }

  // ---------------------------------------------- her reading log and follow graph (progress/follows)

  function mayReadLog(id: string): boolean {
    const profile = viewOf(id).profile
    return !!profile && profile.visible && profile.sections.progress
  }

  function mayReadFollows(id: string): boolean {
    const profile = viewOf(id).profile
    return !!profile && profile.visible && profile.sections.follows && !!profile.follows
  }

  function epochOf(epochs: Map<string, number>, id: string): number {
    return epochs.get(id) ?? 0
  }

  /** Drops her log (a switch off, a closed profile, a relation change): an in-flight answer of it is ignored. */
  function dropLog(id: string) {
    logEpochs.set(id, epochOf(logEpochs, id) + 1)
    logAsks.delete(id)
    if (views.value[id]) patch(id, { log: emptyLog() })
  }

  /** Drops her follow-list pages, and their asks, for both lists. */
  function dropFollowLists(id: string) {
    followEpochs.set(id, epochOf(followEpochs, id) + 1)
    for (const key of [...followAsks]) if (key.startsWith(`${id}:`)) followAsks.delete(key)
    if (views.value[id]) patch(id, { followLists: emptyFollowLists() })
  }

  function dropGraph(id: string) {
    dropLog(id)
    dropFollowLists(id)
  }

  /** The next page's keyset from a page's rows: the last row when the page was full, else null (the end). */
  function nextFollowCursor(rows: readonly MemberFollow[]): FollowsCursor | null {
    if (rows.length < MEMBER_FOLLOWS_PAGE) return null
    const last = rows.at(-1)
    return last ? { at: last.at, id: last.id } : null
  }

  /**
   * Her last 7 days of progress (`member_reading_log`), one answer per member: asked only once her profile is
   * visible and her *Progress* switch is on, never before it, and never for a closed card or a member it is not
   * hers to show. A null answer (switch off / refused) is quiet and leaves no rows; a failed request keeps none
   * either and may be asked again by a later `load` or `loadLog`. One request in flight per member; a re-entry
   * takes the answer held unless `again`.
   */
  async function loadLog(id: string, { again = false }: { again?: boolean } = {}): Promise<void> {
    if (!mayReadLog(id) || !isOnline()) return
    const had = viewOf(id).log
    if (!again && (had.loading || had.loaded)) return logAsks.get(id) ?? Promise.resolve()
    const running = logAsks.get(id)
    if (running) return running
    const run = generation
    const member = session.member?.id
    const epoch = epochOf(logEpochs, id)
    const promise = (async () => {
      patch(id, { log: { ...viewOf(id).log, loading: true, error: null } })
      const answer = await social.memberReadingLog(id)
      if (run !== generation || member !== session.member?.id || epoch !== epochOf(logEpochs, id)) return
      if (!mayReadLog(id)) {
        dropLog(id)
        return
      }
      if (answer.error) {
        patch(id, { log: { rows: [], loading: false, loaded: false, error: answer.error } })
        return
      }
      patch(id, { log: { rows: answer.data ?? [], loading: false, loaded: true, error: null } })
    })()
    logAsks.set(id, promise)
    try {
      await promise
    } finally {
      if (logAsks.get(id) === promise) logAsks.delete(id)
    }
  }

  /**
   * The first page (`MEMBER_FOLLOWS_PAGE`) of her accepted Following or Followers (`member_follows`): asked on
   * demand from the hero counts, only while her profile is visible, her *Follows* switch is on and counts are
   * present (an older server sends none). A null answer is `denied` (switch off / not for the caller), a refusal
   * keeps `error` and leaves the first page unread so a retry asks again.
   */
  async function loadFollows(id: string, list: FollowsList, { again = false }: { again?: boolean } = {}): Promise<void> {
    if (!mayReadFollows(id) || !isOnline()) return
    const had = viewOf(id).followLists[list]
    if (!again && (had.loading || had.loaded)) return
    const key = `${id}:${list}:first`
    if (followAsks.has(key)) return
    followAsks.add(key)
    const run = generation
    const member = session.member?.id
    const epoch = epochOf(followEpochs, id)
    patch(id, {
      followLists: { ...viewOf(id).followLists, [list]: { ...viewOf(id).followLists[list], loading: true, error: null, denied: false } },
    })
    const answer = await social.memberFollows(id, list)
    followAsks.delete(key)
    if (run !== generation || member !== session.member?.id || epoch !== epochOf(followEpochs, id)) return
    if (!mayReadFollows(id)) {
      dropFollowLists(id)
      return
    }
    const now = viewOf(id).followLists[list]
    if (answer.error) {
      patch(id, { followLists: { ...viewOf(id).followLists, [list]: { ...now, loading: false, error: answer.error, denied: false } } })
      return
    }
    if (!answer.data) {
      patch(id, {
        followLists: { ...viewOf(id).followLists, [list]: { ...emptyFollowList(), loading: false, loaded: true, denied: true } },
      })
      return
    }
    patch(id, {
      followLists: {
        ...viewOf(id).followLists,
        [list]: { ...now, items: answer.data, next: nextFollowCursor(answer.data), loading: false, loaded: true, error: null, denied: false },
      },
    })
  }

  /**
   * The next page of her Following or Followers after the last row's keyset. Never past the end, never twice;
   * rows already held are not repeated if the list shifted. A failed page keeps the rows already held; a null
   * answer (switch off / refused mid-page) drops the list as not for the caller.
   */
  async function loadMoreFollows(id: string, list: FollowsList): Promise<void> {
    const had = viewOf(id).followLists[list]
    if (!had.next || had.more || had.loading || !isOnline() || !mayReadFollows(id)) return
    const cursor: FollowsCursor = had.next
    const key = `${id}:${list}:more:${cursor.at}:${cursor.id}`
    if (followAsks.has(key)) return
    followAsks.add(key)
    const run = generation
    const member = session.member?.id
    const epoch = epochOf(followEpochs, id)
    patch(id, { followLists: { ...viewOf(id).followLists, [list]: { ...viewOf(id).followLists[list], more: true, error: null } } })
    const answer = await social.memberFollows(id, list, cursor.at, cursor.id)
    followAsks.delete(key)
    if (run !== generation || member !== session.member?.id || epoch !== epochOf(followEpochs, id)) return
    if (!mayReadFollows(id)) {
      dropFollowLists(id)
      return
    }
    const now = viewOf(id).followLists[list]
    if (answer.error) {
      patch(id, { followLists: { ...viewOf(id).followLists, [list]: { ...now, more: false, error: answer.error } } })
      return
    }
    if (!answer.data) {
      patch(id, {
        followLists: { ...viewOf(id).followLists, [list]: { ...emptyFollowList(), loading: false, loaded: true, denied: true } },
      })
      return
    }
    const seen = new Set(now.items.map((row) => row.id))
    const items = [...now.items, ...answer.data.filter((row) => !seen.has(row.id))]
    patch(id, {
      followLists: {
        ...viewOf(id).followLists,
        [list]: { ...now, items, next: nextFollowCursor(answer.data), more: false, error: null, denied: false },
      },
    })
  }

  /**
   * Her profile, then what it opens (her record, her whole Want to read and the Books you both read) while it shows.
   * `year`: her year page, which wants the Books you both read in that year rather than in all her years.
   */
  async function load(id: string, year: number | null = null): Promise<void> {
    const run = generation
    const member = session.member?.id
    const had = viewOf(id)
    if (!isOnline()) {
      if (!had.loaded) patch(id, { error: 'offline' })
      return
    }
    // Her answer for "You both read" starts with her profile, not after it: the database refuses what is not hers to show
    // (it answers nothing then), and nothing of it is used before her profile says it is (below).
    if (year === null && member) void askBothRead(id)
    const answer = await social.profile(id)
    if (run !== generation || member !== session.member?.id) return
    if (answer.error) {
      // The copy this session holds stays; with none, the page says why.
      if (!had.loaded) patch(id, { error: answer.error })
      return
    }
    const profile = answer.data
    if (!profile) {
      dropGraph(id)
      return patch(id, { ...fresh(), loaded: true })
    }
    const open = profile.visible
    const mine = session.member?.id
    const wantsRecord = open && profile.sections.year && profile.sections.finished
    const wantsAll = open && profile.sections.want && (profile.counts.want ?? 0) > profile.want.length
    const finished = open && profile.sections.finished
    const wantsLog = open && profile.sections.progress
    const asksLog = wantsLog && year === null
    const wantsFollows = open && profile.sections.follows && !!profile.follows
    if (!wantsLog) dropLog(id)
    if (!wantsFollows) dropFollowLists(id)
    // Hers to show only while her finished section is on and the profile open: otherwise her copy on this device goes too.
    if (!finished) asked.delete(id)
    if (!finished && mine && import.meta.client) forgetBothRead(window.localStorage, mine, id)
    // The device's copy of the answer, in the same render as the profile: the section is there at once, read afresh behind it.
    const copy = finished && year === null && !viewOf(id).bothRead[bothReadKey(year)] && mine && import.meta.client ? readBothRead(window.localStorage, mine, id, new Date()) : null
    patch(id, {
      profile,
      error: null,
      loaded: true,
      recordError: null,
      recordLoading: wantsRecord && !had.record,
      // A private account she does not follow has none of it.
      ...(open ? {} : { record: null, want: null }),
      ...(open && !profile.sections.year ? { record: null } : {}),
      ...(open && !wantsAll ? { want: null } : {}),
      // "You both read" is hers to show only while her finished section is on and the profile open (privacy review L4).
      ...(finished ? (copy ? { bothRead: { ...viewOf(id).bothRead, [bothReadKey(year)]: copy } } : {}) : { bothRead: {} }),
      // Pending from the same render as the profile (no frame between), when an answer is asked for and none is held.
      bothReadLoading: finished && !viewOf(id).bothRead[bothReadKey(year)] && !copy,
    })
    await Promise.all([
      wantsRecord ? loadRecord(id, run) : null,
      wantsAll ? loadWant(id, run) : null,
      open && profile.sections.finished ? loadBothRead(id, year, run) : null,
      asksLog ? loadLog(id, { again: true }) : null,
    ])
  }

  /** "You both read" with her, for all her years or one (the year page): online only, nothing shown on a refusal. */
  async function loadBothRead(id: string, year: number | null, run = generation): Promise<void> {
    if (!isOnline()) return patch(id, { bothReadLoading: false })
    const mine = session.member?.id
    const answer = await (year === null ? askBothRead(id) : social.bothRead(id, year))
    if (run !== generation) return
    if (answer.error) {
      // A refusal (not a connection that dropped) says it is not hers to show: nothing stays, here or on the device.
      if (answer.error !== 'offline' && year === null) {
        if (mine && import.meta.client) forgetBothRead(window.localStorage, mine, id)
        return patch(id, { ...(viewOf(id).bothRead.all ? { bothRead: { ...viewOf(id).bothRead, all: [] } } : {}), bothReadLoading: false })
      }
      return patch(id, { bothReadLoading: false })
    }
    const key = bothReadKey(year)
    const held = viewOf(id).bothRead[key]
    if (year === null && mine && import.meta.client && !(held && answer.data && sameBothRead(held, answer.data))) saveBothRead(window.localStorage, mine, id, answer.data ?? [], new Date())
    // The same Books and ratings as the copy on screen: nothing is replaced (the reel keeps its Library, nothing redraws).
    if (held && answer.data && sameBothRead(held, answer.data)) return patch(id, { bothReadLoading: false })
    patch(id, { bothRead: { ...viewOf(id).bothRead, [key]: answer.data }, bothReadLoading: false })
  }

  async function loadRecord(id: string, run: number) {
    const answer = await statsRepo()?.record(id)
    if (run !== generation) return
    // A refusal keeps the record already on screen; without one the figures give way, and the page says why
    // (a record that is "not for her" answers null without an error: only that reads as a dead link).
    const record = answer?.error ? viewOf(id).record : (answer?.data ?? null)
    patch(id, { record, recordError: answer?.error ?? null, recordLoading: false, year: record ? yearIn(viewOf(id).year, record.reads) : 'all' })
  }

  async function loadWant(id: string, run: number) {
    const answer = await social.want(id)
    if (run !== generation || answer.error) return
    patch(id, { want: answer.data })
  }

  /** The year in the pills (All, or a year she has finished a read in). */
  function setYear(id: string, year: StatsYear) {
    patch(id, { year })
  }

  /** The chart's mode and window. */
  function setChart(id: string, chart: ChartRange) {
    patch(id, { chart })
  }

  /** Follow, or ask to: then her profile is read again (a public account opens at once). */
  async function follow(id: string): Promise<boolean> {
    return change(id, () => social.follow(id))
  }

  /** Withdraw a request still waiting. */
  async function withdraw(id: string): Promise<boolean> {
    return change(id, () => social.withdraw(id))
  }

  async function change(id: string, run: () => Promise<{ error: SocialErrorCode | null }>): Promise<boolean> {
    if (viewOf(id).busy) return false
    const generationThen = generation
    patch(id, { busy: true, failed: null })
    const sent = isOnline()
    const result = await run()
    if (generationThen !== generation) return false
    rereads.note(sent, result.error, [id])
    if (result.error) {
      patch(id, { busy: false, failed: result.error })
      return false
    }
    await load(id)
    patch(id, { busy: false })
    return true
  }

  /**
   * The caller changed the relation with her (told by the social store, which makes the change): her view
   * follows the action's answer at once (`profileAfter`), so it is right even when the read after it fails
   * or the connection drops. Nothing to patch where her profile was never read.
   */
  function relationChanged(id: string, change: RelationChange) {
    // Any change of who follows whom can change a row's face in any open follow list, and the changed member's
    // log is not kept stale either: both are dropped and read again on demand.
    for (const other of Object.keys(views.value)) dropFollowLists(other)
    dropLog(id)
    const had = views.value[id]
    if (!had?.loaded) return
    const profile = profileAfter(had.profile, change)
    // She is blocked, unfollowed or no longer follows her: nothing of what was read of her stays (her figures,
    // her Want to read, her year), the view is only what the action's answer makes of her profile.
    if (change.kind === 'block' || change.kind === 'unfollow' || change.kind === 'removeFollower') {
      if (session.member && import.meta.client) forgetBothRead(window.localStorage, session.member.id, id)
      views.value = { ...views.value, [id]: { ...fresh(), loaded: true, profile } }
      return
    }
    if (!profile) return patch(id, { ...fresh(), loaded: true })
    // A closed card has no figures or Want to read of hers to keep.
    patch(id, {
      profile,
      ...(profile.visible ? {} : { record: null, want: null, recordLoading: false }),
      log: emptyLog(),
      followLists: emptyFollowLists(),
    })
  }

  /**
   * Her own settings or a request she answered may have changed what another profile's graph shows (going
   * public settles requests, accepting one makes the asker a follower): drop the cached log/graph pages, one
   * member's or every loaded member's. Profiles and the other sections stay.
   */
  function socialChanged(member?: string) {
    const ids = member ? [member] : Object.keys(views.value)
    for (const id of ids) dropGraph(id)
  }

  function forget() {
    generation++
    views.value = {}
    asked.clear()
    rereads.clear()
    shelfAsks.clear()
    logAsks.clear()
    followAsks.clear()
    logEpochs.clear()
    followEpochs.clear()
  }

  watch(
    () => session.member?.id ?? null,
    (now, before) => now !== before && forget(),
  )

  // Back online with a profile that could not be read, or whose follow got no answer: read it again.
  const online = useOnline()
  watch(online, (now) => {
    if (!now) return
    for (const id of rereads.take()) void load(id)
    for (const [id, view] of Object.entries(views.value)) if (view.error === 'offline' && !view.loaded) void load(id)
  })

  return {
    views,
    viewOf,
    load,
    loadBothRead,
    prefetchBothRead,
    loadShelf,
    loadMoreShelf,
    loadWholeShelf,
    setYear,
    setChart,
    follow,
    withdraw,
    relationChanged,
    socialChanged,
    loadLog,
    loadFollows,
    loadMoreFollows,
    forget,
  }
})
