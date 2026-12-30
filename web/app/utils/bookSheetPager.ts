/**
 * Pure rules and small DOM lookups for the Book sheet's horizontal pager
 * (docs/MOTION.md, Book sheet pager): list key normalisation, the axis lock,
 * rubber-band travel at the ends and the release decision. No Vue, no DOM
 * writes; Vitest drives it in Node/jsdom (tests/book-sheet-pager.test.ts).
 */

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

/** A live origin element: not inside this Book sheet's layers, a child sheet or a non-origin dialog (Search's palette is an origin). */
function isOriginElement(element: Element): boolean {
  if (!element.isConnected) return false
  if (element.closest('[data-flight-layer], .shelf-flight-layer, .book-cover-flight-layer, [data-testid="book.sheet"]')) return false
  const dialog = element.closest('[role="dialog"]')
  if (dialog && !dialog.matches('section.sheet') && dialog.getAttribute('data-testid') !== 'search.overlay') return false
  return true
}

/** Whether an element is clipped away by an ancestor scroller/clip (a horizontal row's off-screen cover, say). */
function clippedAway(element: Element, doc: Document): boolean {
  const rect = element.getBoundingClientRect()
  const win = doc.defaultView
  const width = win?.innerWidth ?? 390
  const height = win?.innerHeight ?? 844
  if (rect.right <= 0 || rect.left >= width || rect.bottom <= 0 || rect.top >= height) return true
  for (let parent = element.parentElement; parent && parent !== doc.body && parent !== doc.documentElement; parent = parent.parentElement) {
    const style = getComputedStyle(parent)
    const clipX = style.overflowX === 'auto' || style.overflowX === 'scroll' || style.overflowX === 'hidden' || style.overflowX === 'clip'
    const clipY = style.overflowY === 'auto' || style.overflowY === 'scroll' || style.overflowY === 'hidden' || style.overflowY === 'clip'
    if (!clipX && !clipY) continue
    const box = parent.getBoundingClientRect()
    if (clipX && (rect.right <= box.left || rect.left >= box.right)) return true
    if (clipY && (rect.bottom <= box.top || rect.top >= box.bottom)) return true
  }
  return false
}

function onScreen(element: Element, doc: Document): boolean {
  const rect = element.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return false
  const win = doc.defaultView
  const width = win?.innerWidth ?? 390
  const height = win?.innerHeight ?? 844
  if (!(rect.top + rect.height > 0 && rect.top < height && rect.left + rect.width > 0 && rect.left < width)) return false
  return !clippedAway(element, doc)
}

function pathOfHref(href: string | null): string | null {
  if (!href) return null
  try {
    return new URL(href, 'http://app.test').pathname
  } catch {
    return null
  }
}

/** A cover sheet (`data-cover`) on the origin page for a link. */
export function findCoverForTrigger(trigger: Element, doc: Document = trigger.ownerDocument): HTMLElement | null {
  const direct = trigger.querySelector<HTMLElement>('[data-cover]')
  if (direct && isOriginElement(direct) && onScreen(direct, doc)) return direct
  const path = pathOfHref(trigger.getAttribute('href'))
  const triggerRect = trigger.getBoundingClientRect()
  const [tx, ty] = [triggerRect.left + triggerRect.width / 2, triggerRect.top + triggerRect.height / 2]
  let best: HTMLElement | null = null
  let distance = Number.POSITIVE_INFINITY
  for (const anchor of doc.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    if (pathOfHref(anchor.getAttribute('href')) !== path) continue
    const cover = anchor.querySelector<HTMLElement>('[data-cover]')
    if (!cover || !isOriginElement(cover) || !onScreen(cover, doc)) continue
    const rect = cover.getBoundingClientRect()
    const d = Math.hypot(rect.left + rect.width / 2 - tx, rect.top + rect.height / 2 - ty)
    if (d < distance) {
      best = cover
      distance = d
    }
  }
  return best
}

/**
 * The visible link on the origin page whose address is `/book/<key>`: where
 * closing focus returns and where a close morph collapses. Prefers a link that
 * carries its Book's cover (the row, not only its title) and stays on screen.
 */
export function findBookPagerTrigger(key: string, doc: Document | undefined = typeof document === 'undefined' ? undefined : document): HTMLElement | null {
  if (!doc || !key) return null
  const path = `/book/${key}`
  let withoutCover: HTMLElement | null = null
  for (const anchor of doc.querySelectorAll<HTMLElement>('a[href]')) {
    if (pathOfHref(anchor.getAttribute('href')) !== path) continue
    if (!isOriginElement(anchor) || !onScreen(anchor, doc)) continue
    const cover = anchor.querySelector<HTMLElement>('[data-cover]')
    if (cover && onScreen(cover, doc)) return anchor
    withoutCover ??= anchor
  }
  return withoutCover
}

/** The cover a Book's row shows on the origin page (for the reverse morph), or null. */
export function findBookPagerCover(key: string, doc: Document | undefined = typeof document === 'undefined' ? undefined : document): { trigger: HTMLElement; cover: HTMLElement } | null {
  if (!doc) return null
  const trigger = findBookPagerTrigger(key, doc)
  if (!trigger) return null
  const cover = findCoverForTrigger(trigger, doc)
  return cover ? { trigger, cover } : null
}
