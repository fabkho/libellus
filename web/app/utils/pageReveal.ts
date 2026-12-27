/**
 * The first-load page entrance (`components/shell/PageReveal.vue`,
 * docs/MOTION.md, Page entrance).
 *
 * One shot for the whole document: only the first signed-in page shown after a
 * fresh document load (hard refresh, deep link, fresh PWA start) gets the
 * stagger. Later tabs, pushes, Back and a layout that mounts again in the same
 * document never do.
 */

let spent = false

/** Whether this document may run the page entrance; true only for the first call. */
export function takePageReveal(): boolean {
  if (spent) return false
  spent = true
  return true
}

/** The most stagger steps a block waits: the seventh and later blocks share the last step. */
export const PAGE_REVEAL_MAX_STEPS = 6

/** The stagger step of a block in the page's top-level order, capped at `PAGE_REVEAL_MAX_STEPS`. */
export function revealStep(index: number): number {
  return Math.min(Math.max(index, 0), PAGE_REVEAL_MAX_STEPS)
}
