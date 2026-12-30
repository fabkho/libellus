/**
 * The tap-time capture handed from a Book link to the shell's Book sheet
 * (docs/MOTION.md, Book sheet): a WeakMap keyed by the tapped link, so the
 * request carries only the ordinary trigger element and no DOM copy crosses
 * reactive state or serialization. A pager source (the ordered list keys) and
 * the tapped cover source are recorded synchronously before `controller.take`.
 */
import type { BookPagerContext } from '~/utils/bookSheet'
import { captureCoverSource, type CapturedCoverSource } from '~/utils/bookSheetCover'
import { findCoverForTrigger, sanitizePagerKeys } from '~/utils/bookSheetPager'

export type BookSheetTriggerCapture = {
  pager?: BookPagerContext
  cover?: CapturedCoverSource
}

const captures = new WeakMap<HTMLElement, BookSheetTriggerCapture>()

export type PagerSnapshotSource = {
  id: string
  keys: () => readonly unknown[] | null | undefined
}

/** Capture the list context and cover source for a handled Book link tap. */
export function captureBookSheetTrigger(trigger: HTMLElement, pagerSource?: PagerSnapshotSource | null): void {
  const capture: BookSheetTriggerCapture = {}
  if (pagerSource) {
    const keys = sanitizePagerKeys(pagerSource.keys())
    if (keys.length) capture.pager = { listId: pagerSource.id, keys }
  }
  const cover = findCoverForTrigger(trigger)
  if (cover) {
    const captured = captureCoverSource(cover)
    if (captured) capture.cover = captured
  }
  if (capture.pager || capture.cover) captures.set(trigger, capture)
}

/** What the tap captured for this trigger, once (undefined when nothing was captured). */
export function takeBookSheetTrigger(trigger: unknown): BookSheetTriggerCapture | null {
  if (typeof HTMLElement === 'undefined' || !(trigger instanceof HTMLElement)) return null
  return captures.get(trigger) ?? null
}

/** Drop a capture (tests, or a trigger released without opening). */
export function forgetBookSheetTrigger(trigger: HTMLElement): void {
  captures.delete(trigger)
}
