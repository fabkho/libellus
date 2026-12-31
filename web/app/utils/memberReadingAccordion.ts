/**
 * The read-only Accordion preview's selection rules (`components/friends/MemberReadingAccordion.vue`):
 * which book opens, which slice of the row shows, and how a key, a drag or a flick moves it. Pure and
 * framework-free so the component only draws and a test pins the boundaries; Home's own gallery rules
 * stay in `utils/readingGallery.ts`.
 */

export type MemberAccordionKey = 'ArrowLeft' | 'ArrowRight' | 'Home' | 'End'

/** A book index inside the row (0..count-1); an empty row is 0. */
export function memberAccordionClamp(index: number, count: number): number {
  if (count <= 0) return 0
  return Math.max(0, Math.min(index, count - 1))
}

/**
 * The first book in the three-book window. The open book is centred when there is a spine on each side
 * and pinned to an edge at either end, so one open jacket plus up to two spines always shows in one row.
 */
export function memberAccordionShift(active: number, count: number): number {
  if (count <= 0) return 0
  return Math.max(0, Math.min(memberAccordionClamp(active, count) - 1, count - 3))
}

/** More than three books adds Home's picker; three or fewer are all in the row. */
export function memberAccordionHasPicker(count: number): boolean {
  return count > 3
}

/** The opened book for a key, or null when the key does not move the row. */
export function memberAccordionKeyTarget(key: string, active: number, count: number): number | null {
  if (count <= 0) return null
  const targets: Record<string, number> = {
    ArrowLeft: active - 1,
    ArrowRight: active + 1,
    Home: 0,
    End: count - 1,
  }
  const target = targets[key]
  return target === undefined ? null : memberAccordionClamp(target, count)
}

/** The next book for a step of `direction` (-1 or 1), clamped at the ends. */
export function memberAccordionNext(active: number, direction: number, count: number): number {
  return memberAccordionClamp(active + Math.sign(direction), count)
}

/** How far a horizontal drag pulls the row, -1..1: a full pull is ~62% of the stage wide. */
export function memberAccordionDragOffset(dx: number, stageWidth: number): number {
  if (!stageWidth) return 0
  return Math.max(-1, Math.min(1, -dx / (stageWidth * 0.62)))
}

/** The direction a released drag steps (-1, 0 or 1): a quick flick or a pull past a third of the stage. */
export function memberAccordionSwipeDirection(offset: number, velocity: number, elapsed: number): -1 | 0 | 1 {
  if (elapsed < 90 && Math.abs(velocity) > 0.39) return Math.sign(velocity) as -1 | 0 | 1
  if (Math.abs(offset) > 0.33) return Math.sign(offset) as -1 | 0 | 1
  return 0
}

/** The open weights of a settled row: 1 for the open book, 0 for its spines. */
export function memberAccordionWeights(active: number, count: number): number[] {
  const open = memberAccordionClamp(active, count)
  return Array.from({ length: Math.max(0, count) }, (_, index) => (index === open ? 1 : 0))
}
