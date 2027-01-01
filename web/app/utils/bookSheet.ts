/**
 * The Book detail sheet's target, rollout and clipboard-free helpers: pure so Vitest drives them in plain Node (tests/book-sheet-host.test.ts) and a native port copies them. A Book target is parsed by router-resolved path, never a substring: exact `/book/<key>` whose key `parseBookKey` accepts, no query or only supported `?with=<friend id>` preselection (utils/buddyPreselect.ts); anything else is the normal Book page (kind `page`) or not a Book (kind `other`).
 * Rollout: one runtime flag `runtimeConfig.public.bookSheet` (env `NUXT_PUBLIC_BOOK_SHEET`): `owner` (default, only the member named by `shelfOwnerId` = `NUXT_PUBLIC_SHELF_OWNER_ID`), `all` (later cutover) or `off` (kill switch); unknown values stay `owner`, never `all`. Wide cutoff is 48rem at activation (a resize only reflows the current frame and never creates history). Focus returns to the connected trigger after leave, else the page's stable heading; another active layer keeps its own focus.
 */
import { parseBookKey } from '~/data/books'
import { WITH_PARAM, withParam } from '~/utils/buddyPreselect'
import { isShelfOwner } from '~/utils/shelfOwner'
import type { ShelfRowBookHandle } from './shelfRowBridge'
import type { Router } from 'vue-router'
import type { CapturedCoverSource } from './bookSheetCover'

export type BookOpenOrigin = 'standard' | 'profile-row' | 'member-row'
/** Where the sheet was scrolled when it returns from Notes (no rise or flight replays it). */
export type BookSheetRestore = {
  scroll: number
  /** The About text was expanded when the member left for Notes: restore it before the scroll is applied. */
  aboutExpanded?: boolean
}

/** The ordered list a Book sheet was opened from (pager peeks, swipe and focus/close target). */
export type BookPagerContext = {
  /** The source list's identity, so a live list that loads more keys can extend the snapshot. */
  listId: string
  /** Book keys in the list's display order at open time. */
  keys: string[]
}

export type BookPager = BookPagerContext & {
  /** The originally tapped trigger, the focus fallback once the active Book's own row is gone. */
  originTrigger?: HTMLElement | null
}

/** One request to show a Book in the shell's detail sheet. `id` is session-local, never the Book id. */
export type BookOpen = {
  id: string
  key: string
  withMember?: string
  /** The internal router address shown on the layer (`/book/<key>[?with=<id>]`). */
  href: string
  origin: BookOpenOrigin
  /** The tapped control, kept shallow/non-reactive; focus returns to it when still connected. */
  trigger?: HTMLElement | null
  /** Restored sheet scroll from a Notes return. */
  restore?: BookSheetRestore
  /** The optional R2 shelf handle for the measured flight origin (shallow/non-reactive; type-only contract). */
  shelf?: ShelfRowBookHandle
  /** The ordered list context of a list/library opening (pager peeks and swipe). */
  pager?: BookPager
  /** The tapped cover source captured on the tap, for the 2D cover-origin morph (opening only). */
  cover?: CapturedCoverSource
  /** The active Book's cover captured for return after paging (never used as an enter source). */
  returnCover?: CapturedCoverSource
  /** Origin page context at activation (`bookSheetOriginContext`): route fullPath + Search open state. */
  originContext?: string
  /** Why the sheet is closing; navigation/tab/context reasons force the standard leaf slide-down. */
  closeReason?: string
}

export type BookOpenContext = {
  origin?: BookOpenOrigin
  trigger?: HTMLElement | null
  restore?: BookSheetRestore
  shelf?: ShelfRowBookHandle
  pager?: BookPager
  cover?: CapturedCoverSource
}

export type BookOpenResult = 'opened' | 'navigated' | 'ignored'

export type BookSheetPhase = 'idle' | 'loading' | 'opening' | 'open' | 'closing'

export type BookSheetRollout = 'off' | 'owner' | 'all'

/** The supported query parameters of a Book address. */
const BOOK_QUERY = new Set<string>([WITH_PARAM])

export type BookTarget =
  | { kind: 'sheet'; key: string; withMember?: string; href: string }
  | { kind: 'page'; reason: 'key' | 'query' }
  | { kind: 'other' }

/** The address of a Book's page (or its layer), with the supported `?with=` preselection. */
export function bookOpenHref(key: string, withMember?: string | null): string {
  const id = withParam(withMember)
  if (!id) return `/book/${key}`
  return `/book/${key}?${WITH_PARAM}=${encodeURIComponent(id)}`
}

/**
 * Reads a router-resolved Book address. `path` is the resolved path (never a
 * substring of an href), `query` the resolved query record. A Book path with an
 * unknown key or unsupported query is `page` (fall back to the normal page); a
 * path that is not `/book/<key>` is `other`.
 */
export function parseBookTarget(path: string, query: Record<string, unknown> = {}): BookTarget {
  const match = /^\/book\/([^/]+)$/.exec(path)
  if (!match) return { kind: 'other' }
  const key = match[1] ?? ''
  if (!parseBookKey(key)) return { kind: 'page', reason: 'key' }
  for (const name of Object.keys(query)) if (!BOOK_QUERY.has(name)) return { kind: 'page', reason: 'query' }
  let withMember: string | undefined
  if (Object.prototype.hasOwnProperty.call(query, WITH_PARAM)) {
    const id = typeof query[WITH_PARAM] === 'string' ? withParam(query[WITH_PARAM]) : null
    if (!id) return { kind: 'page', reason: 'query' }
    withMember = id
  }
  return { kind: 'sheet', key, withMember, href: bookOpenHref(key, withMember) }
}

/** A standalone Book page's route (`/book/<key>`, no extra segment): opening a sheet there would make two Book bodies consume the same stores. */
export function isStandaloneBookPath(path: string): boolean {
  return /^\/book\/[^/]+\/?$/.test(path)
}

export const BOOK_SHEET_OWNER_VALUE = 'owner'
export const BOOK_SHEET_ALL_VALUE = 'all'
export const BOOK_SHEET_OFF_VALUE = 'off'

/** The rollout flag's value: `off`, `owner` (default), or `all`; anything unrecognised stays `owner`. */
export function bookSheetRolloutOf(value: unknown): BookSheetRollout {
  if (value === BOOK_SHEET_OFF_VALUE) return 'off'
  if (value === BOOK_SHEET_ALL_VALUE) return 'all'
  return BOOK_SHEET_OWNER_VALUE
}

/**
 * Whether this signed-in member may open a Book sheet under the rollout flag.
 * `owner` needs the member and the build's `shelfOwnerId` (the existing owner
 * identity, utils/shelfOwner.ts); `all` needs a signed-in member; `off` nobody.
 */
export function bookSheetAllowed(
  rollout: unknown,
  memberId: string | null | undefined,
  ownerId: unknown,
): boolean {
  if (!memberId) return false
  const mode = bookSheetRolloutOf(rollout)
  if (mode === 'off') return false
  if (mode === 'all') return true
  return isShelfOwner(memberId, ownerId)
}

/** The minimum viewport width at which a Book opens the normal page instead of the sheet (48rem at 16px). */
export const BOOK_SHEET_WIDE_QUERY = '(min-width: 48rem)'
export const BOOK_SHEET_WIDE_PX = 48 * 16

/**
 * Whether the activation is at the wide (page) side of the 48rem cutoff.
 * Reads the media query first (CSS rem matches the app's root), else the width.
 * Only asked when a tap activates; a resize reflows the open frame.
 */
export function wideViewportForBookSheet(
  viewport: {
    matchMedia?: (query: string) => { matches: boolean }
    innerWidth?: number
  } = typeof window === 'undefined' ? {} : window,
): boolean {
  const query = viewport.matchMedia?.(BOOK_SHEET_WIDE_QUERY)
  if (query) return query.matches
  return (viewport.innerWidth ?? 0) >= BOOK_SHEET_WIDE_PX
}

/** A fresh session-local request id (not a Book id). */
export function newBookRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `book-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/** Whether a trigger is still in the page and can actually take focus (not hidden/disabled/aria-hidden). */
export function canFocusBookTrigger(
  trigger: unknown,
  doc: Document | undefined = typeof document === 'undefined' ? undefined : document,
): trigger is HTMLElement {
  if (!doc || typeof HTMLElement === 'undefined' || !(trigger instanceof HTMLElement)) return false
  if (!trigger.isConnected || typeof trigger.focus !== 'function') return false
  if (trigger.hasAttribute('disabled') || trigger.getAttribute('aria-disabled') === 'true' || trigger.getAttribute('aria-hidden') === 'true') return false
  try {
    const view = doc.defaultView
    for (let node: Element | null = trigger; node && node !== doc.body && node !== doc.documentElement; node = node.parentElement) {
      if (node.hasAttribute('hidden')) return false
      const style = view?.getComputedStyle ? view.getComputedStyle(node) : getComputedStyle(node)
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || style.opacity === '0') return false
    }
  } catch {
    // keep the trigger if style inspection is unavailable
  }
  return true
}

/**
 * After one Book layer has fully left (afterLeave, so the layer stack has been
 * released), put focus back on the trigger the member tapped if it is still in
 * the page; if it is gone (the list changed), on the shell's stable page
 * heading. If another layer or control took focus meanwhile, leave it there.
 */
export function restoreBookFocus(
  trigger: unknown,
  doc: Document | undefined = typeof document === 'undefined' ? undefined : document,
  replaceActive = false,
): void {
  if (!doc) return
  const active = doc.activeElement
  if (!replaceActive && active && active !== doc.body && active !== doc.documentElement) return
  const connected = canFocusBookTrigger(trigger, doc) ? trigger : null
  const target = connected ?? doc.querySelector<HTMLElement>('main h1, main [role="heading"], main [data-testid$=".title"]')
  // A heading is not focusable without a tabindex; make the fallback target programmatically focusable.
  if (target && !connected && !target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1')
  target?.focus({ preventScroll: true })
}

/**
 * Aborts a Book sheet's 3D flight before a real router navigation moves the
 * page (author, Open Library, logout redirect, any other page): a `beforeEach`
 * guard runs before the base sheet's `beforeResolve` close, so the close that
 * follows takes the 2D fade instead of a reverse to a departed row. Same-route
 * closes (✕, Back, edition replace) never move the router and keep their
 * reverse. Returns the unregister function for the sheet's unmount.
 */
export function abortBookFlightOnNavigation(
  router: Pick<Router, 'beforeEach'>,
  abort: (reason: 'navigation') => void,
): () => void {
  return router.beforeEach((to, from) => {
    if (to.fullPath !== from.fullPath) abort('navigation')
  })
}
