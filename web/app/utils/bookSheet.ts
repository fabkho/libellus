/**
 * The Book detail sheet's target and clipboard-free helpers: pure so Vitest drives them in plain Node
 * (tests/book-sheet-host.test.ts) and a native port copies them. A Book target is parsed by router-resolved
 * path, never a substring: exact `/book/<key>` with a valid key, no query or only `?with=<friend id>`; anything
 * else is invalid or not a Book. Every signed-in member opens the sheet at every width; focus returns to the
 * connected trigger after leave, else the page's stable heading; another active layer keeps its own focus.
 */
import { parseBookKey } from '~/data/books'
import { WITH_PARAM, withParam } from '~/utils/buddyPreselect'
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
export type BookOpenResult = 'opened' | 'failed' | 'ignored'
export type BookSheetPhase = 'idle' | 'loading' | 'opening' | 'open' | 'closing'
export type BookSheetFailure = {
  kind: 'chunk' | 'missing'
  key?: string
  href?: string
  withMember?: string
}

/** The supported query parameters of a Book address. */
const BOOK_QUERY = new Set<string>([WITH_PARAM])

export type BookTarget =
  | { kind: 'sheet'; key: string; withMember?: string; href: string }
  | { kind: 'invalid'; reason: 'key' | 'query' }
  | { kind: 'other' }

/** The address of a Book's sheet layer, with the supported `?with=` preselection. */
export function bookOpenHref(key: string, withMember?: string | null): string {
  const id = withParam(withMember)
  if (!id) return `/book/${key}`
  return `/book/${key}?${WITH_PARAM}=${encodeURIComponent(id)}`
}

/**
 * Reads a router-resolved Book address. `path` is the resolved path (never a
 * substring of an href), `query` the resolved query record. A Book path with an
 * unknown key or unsupported query is `invalid`; a path that is not
 * `/book/<key>` is `other`.
 */
export function parseBookTarget(path: string, query: Record<string, unknown> = {}): BookTarget {
  const match = /^\/book\/([^/]+)$/.exec(path)
  if (!match) return { kind: 'other' }
  const key = match[1] ?? ''
  if (!parseBookKey(key)) return { kind: 'invalid', reason: 'key' }
  for (const name of Object.keys(query)) if (!BOOK_QUERY.has(name)) return { kind: 'invalid', reason: 'query' }
  let withMember: string | undefined
  if (Object.prototype.hasOwnProperty.call(query, WITH_PARAM)) {
    // The friend preselection is untrusted: an invalid, repeated or empty value is ignored silently.
    const id = typeof query[WITH_PARAM] === 'string' ? withParam(query[WITH_PARAM]) : null
    if (id) withMember = id
  }
  return { kind: 'sheet', key, withMember, href: bookOpenHref(key, withMember) }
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
