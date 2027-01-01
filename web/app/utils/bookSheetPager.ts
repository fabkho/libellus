/**
 * Pure rules and small DOM lookups for the Book sheet's horizontal pager
 * (docs/MOTION.md, Book sheet pager): list key normalisation, the axis lock,
 * rubber-band travel at the ends and the release decision. No Vue, no DOM
 * writes; Vitest drives it in Node/jsdom (tests/book-sheet-pager.test.ts).
 */

import { findBookSheetCoverOnPage, isSearchOriginContext, pathOfHref, validateBookSheetCover } from './bookSheetCloseTarget'
import type { Box } from './flight'

/** How far the finger has to move before its axis is read (px). */
export const PAGER_SLOP = 4
/** Horizontal travel has to dominate the vertical one by this much at lock. */
export const PAGER_DOMINANCE = 1.5
/** Share of the card width a drag has to cover to commit a page move. */
export const PAGER_COMMIT_RATIO = 0.28
/** The least travel that commits a page move (px). */
export const PAGER_COMMIT_MIN = 56
/** A flick faster than this (px/ms) commits after a short travel. */
export const PAGER_FLICK_VELOCITY = 0.35
/** The least travel for a flick to count (px). */
export const PAGER_FLICK_MIN = 16
/** Over-drag past the first/last Book: the asymptote as a share of the card width. */
export const PAGER_RESISTANCE = 0.9

export type PagerAxis = 'horizontal' | 'vertical' | null
export type PagerDirection = 'next' | 'prev'

/** Ordered, non-empty, unique Book keys (order and first occurrence kept). */
export function sanitizePagerKeys(keys: readonly unknown[] | null | undefined): string[] {
  if (!keys?.length) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const key of keys) {
    if (typeof key !== 'string') continue
    const trimmed = key.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}

/**
 * Keys kept at open, extended by keys the origin list has loaded since (an
 * appended page): the snapshot's order and filter stay, new keys join at the
 * end once each; a key gone from the source snapshot stays, so a sheet never
 * loses its neighbours while it is open.
 */
export function mergePagerKeys(snapshot: readonly string[] | null | undefined, live: readonly string[] | null | undefined): string[] {
  const base = sanitizePagerKeys(snapshot)
  const extra = sanitizePagerKeys(live)
  if (!extra.length) return base
  const seen = new Set(base)
  const merged = [...base]
  for (const key of extra) {
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(key)
  }
  return merged
}

/** Index of a Book in the pager's ordered keys, or -1 when it is not part of the list. */
export function pagerIndex(keys: readonly string[], key: string | null | undefined): number {
  if (!key) return -1
  return keys.indexOf(key)
}

/** The Book a step from `index` in `direction`, or null at the ends (never wraps). */
export function pagerNeighbour(keys: readonly string[], index: number, direction: PagerDirection): string | null {
  if (index < 0 || index >= keys.length) return null
  const at = index + (direction === 'next' ? 1 : -1)
  return keys[at] ?? null
}

/**
 * Keys to warm when a swipe commits toward `direction`: the target Book itself and
 * the neighbour that will peek behind it once the target becomes active.
 */
export function pagerPrefetchKeys(keys: readonly string[], index: number, direction: PagerDirection): string[] {
  if (index < 0 || index >= keys.length) return []
  const delta = direction === 'next' ? 1 : -1
  const found: string[] = []
  for (const at of [index + delta, index + 2 * delta]) {
    const key = keys[at]
    if (key && !found.includes(key)) found.push(key)
  }
  return found
}

/** Which axis a movement belongs to once it passes the slop; horizontal needs a clear dominance. */
export function pagerAxis(dx: number, dy: number, slop = PAGER_SLOP, dominance = PAGER_DOMINANCE): PagerAxis {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < slop) return null
  return Math.abs(dx) >= Math.abs(dy) * dominance ? 'horizontal' : 'vertical'
}

/** Damped travel past the first or last Book (px, same sign as `dx`). */
export function rubberBandOffset(dx: number, span: number, resistance = PAGER_RESISTANCE): number {
  if (!Number.isFinite(dx) || dx === 0) return 0
  const limit = Math.max(1, span) * Math.max(0.1, resistance)
  return dx / (1 + Math.abs(dx) / limit)
}

/**
 * Where a released horizontal drag settles: 'next' on a left swipe, 'prev' on
 * a right one, or null to snap back. `velocity` is the finger's horizontal
 * speed in px/ms (positive rightwards).
 */
export function pagerSettle(dx: number, velocity: number, step: number): PagerDirection | null {
  if (!Number.isFinite(dx) || Math.abs(dx) < 1) return null
  const distance = Math.abs(dx)
  const threshold = Math.max(PAGER_COMMIT_MIN, Math.max(1, step) * PAGER_COMMIT_RATIO)
  const direction: PagerDirection = dx < 0 ? 'next' : 'prev'
  const flick = distance >= PAGER_FLICK_MIN && Math.abs(velocity) >= PAGER_FLICK_VELOCITY && (velocity < 0) === (dx < 0)
  if (distance >= threshold || flick) return direction
  return null
}

/** The Book page key an element's nearest keyed wrapper/link or href carries, if any. */
function keyOfElement(element: Element): string | null {
  const keyed = element.closest('[data-book-cover-key]')?.getAttribute('data-book-cover-key')
  if (keyed) return keyed
  const anchor = element.matches('a[href]') ? element : element.closest('a[href]')
  const path = pathOfHref(anchor?.getAttribute('href') ?? element.getAttribute('href'))
  const match = path ? /^\/book\/([^/]+)$/.exec(path) : null
  return match?.[1] ?? null
}

/**
 * A cover sheet (`data-cover`) on the origin page for a triggered link: the
 * tapped link's own cover first, else the nearest valid same-key cover.
 */
export function findCoverForTrigger(trigger: Element, doc: Document = trigger.ownerDocument): HTMLElement | null {
  if (!doc) return null
  const key = keyOfElement(trigger)
  if (!key) return null
  const direct = trigger.matches('[data-cover]') ? trigger : trigger.querySelector<HTMLElement>('[data-cover]')
  const insideSearch = Boolean((direct ?? trigger).closest('[data-testid="search.overlay"]'))
  if (direct) {
    const box = validateBookSheetCover(direct, key, { document: doc, searchOrigin: insideSearch })
    return box ? direct : null
  }
  return findBookSheetCoverOnPage(key, { document: doc, reference: trigger, searchOrigin: insideSearch })?.cover ?? null
}

function referenceCenterOf(reference: Element | Box | null | undefined, doc: Document): { x: number; y: number } {
  if (reference) {
    if ('getBoundingClientRect' in reference && typeof reference.getBoundingClientRect === 'function') {
      const rect = (reference as Element).getBoundingClientRect()
      if ([rect.left, rect.top, rect.width, rect.height].every(Number.isFinite) && rect.width > 0 && rect.height > 0) {
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      }
    } else if (typeof reference === 'object') {
      const box = reference as Box
      if ([box.left, box.top, box.width, box.height].every(Number.isFinite) && box.width > 0 && box.height > 0) {
        return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
      }
    }
  }
  const win = doc.defaultView
  return { x: (win?.innerWidth || 390) / 2, y: (win?.innerHeight || 844) / 2 }
}

/**
 * The visible link on the origin page whose address is `/book/<key>`: where
 * closing focus returns and where a paged close collapses. Prefers a valid
 * covered link nearest to the reference, then a bare link on screen; never an
 * arbitrary first DOM match.
 */
export function findBookPagerTrigger(
  key: string,
  doc: Document | undefined = typeof document === 'undefined' ? undefined : document,
  reference?: Element | Box | null,
  originContext?: string,
): HTMLElement | null {
  if (!doc || !key) return null
  const covered = findBookSheetCoverOnPage(key, { document: doc, reference, originContext })
  if (covered) return covered.trigger
  const searchOrigin = isSearchOriginContext(originContext)
  const ref = referenceCenterOf(reference, doc)
  const candidates: { trigger: HTMLElement; distance: number }[] = []
  for (const anchor of doc.querySelectorAll<HTMLElement>('a[href]')) {
    if (pathOfHref(anchor.getAttribute('href')) !== `/book/${key}`) continue
    const box = validateBookSheetCover(anchor, key, { document: doc, window: doc.defaultView, searchOrigin })
    if (!box) continue
    const distance = Math.hypot(box.left + box.width / 2 - ref.x, box.top + box.height / 2 - ref.y)
    candidates.push({ trigger: anchor, distance })
  }
  candidates.sort((a, b) => {
    if (a.distance !== b.distance) return a.distance - b.distance
    return a.trigger.compareDocumentPosition(b.trigger) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
  })
  return candidates[0]?.trigger ?? null
}

/** The valid cover a Book's row shows on the origin page (for paging/return), or null. */
export function findBookPagerCover(
  key: string,
  doc: Document | undefined = typeof document === 'undefined' ? undefined : document,
  reference?: Element | Box | null,
  originContext?: string,
): { trigger: HTMLElement; cover: HTMLElement } | null {
  if (!doc) return null
  const target = findBookSheetCoverOnPage(key, { document: doc, reference, originContext })
  return target ? { trigger: target.trigger, cover: target.cover } : null
}
