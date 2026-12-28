/**
 * The first-load page entrance (`components/shell/PageReveal.vue`,
 * docs/MOTION.md, Page entrance).
 *
 * One shot for the whole document: only the first signed-in page shown after a
 * fresh document load (hard refresh, deep link, fresh PWA start) gets the
 * stagger. Later tabs, pushes, Back and a layout that mounts again in the same
 * document never do.
 */
import { ref } from 'vue'

let spent = false

/** Whether this document may run the page entrance; true only for the first call. */
export function takePageReveal(): boolean {
  if (spent) return false
  spent = true
  return true
}

/** The most stagger steps an item waits: the eleventh and later items share the last step (600 ms delay). */
export const PAGE_REVEAL_MAX_STEPS = 10

/** The stagger step of an item in the page's order, capped at `PAGE_REVEAL_MAX_STEPS`. */
export function revealStep(index: number): number {
  return Math.min(Math.max(index, 0), PAGE_REVEAL_MAX_STEPS)
}

/**
 * Whether the first-load entrance owns the arrival of the widgets that
 * otherwise play their own entrance (Home's reading-streak stats and the
 * tally's goal caption). True from the first page's mount until the member
 * first touches the page, the route changes or the layout unmounts: anything
 * that arrives before then is tagged by `PageReveal` with the shared timeline
 * and must not run its own animation as well. Once false, those widgets keep
 * their own quiet arrivals for later content (a tab switch, a newly saved goal).
 */
export const pageRevealActive = ref(false)
