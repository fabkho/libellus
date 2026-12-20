/**
 * The press state of the hero flip cover (`components/ui/FlipCover.vue`): a pointer down on the
 * cover is a tap (flips) or a drag (never flips, and swallows the click its release would send).
 * Pure and framework-free, so Vitest drives the gesture in plain Node, including the drag path
 * with Reduce Motion on: Reduce Motion gates the lean (`#layers/ui/app/utils/coverTilt.ts`'s
 * `mayLean`), never whether a drag suppresses the click.
 */

/** How far a finger or pointer may move (px) before its press is a drag, not a tap. */
export const DRAG_THRESHOLD = 6

export type CoverPress = {
  /** The pointer id that went down. */
  id: number
  x: number
  y: number
  /** It moved past the drag threshold: release must not become a flip. */
  moved: boolean
}

export type CoverGesture = {
  /** The pointer down on the cover, if any. */
  press: CoverPress | null
  /** The pointer whose drag still owns the click that follows its release. */
  suppress: { id: number } | null
}

export function idleGesture(): CoverGesture {
  return { press: null, suppress: null }
}

/** A pointer goes down. An older drag's pending suppression is kept: a second pointer does not erase it. */
export function pressStart(gesture: CoverGesture, id: number, x: number, y: number): CoverGesture {
  return { ...gesture, press: { id, x, y, moved: false } }
}

/** The pointer moves: past `DRAG_THRESHOLD` the press is a drag. Other pointers are ignored. */
export function pressMove(gesture: CoverGesture, id: number, x: number, y: number): CoverGesture {
  const press = gesture.press
  if (!press || press.id !== id || press.moved) return gesture
  if (Math.hypot(x - press.x, y - press.y) <= DRAG_THRESHOLD) return gesture
  return { ...gesture, press: { ...press, moved: true } }
}

/**
 * The pointer lifts or the browser cancels it (`cancelled`: pointercancel, scroll takeover): the
 * press ends. Only a completed drag owns the click that follows; a cancelled press owns nothing.
 */
export function pressEnd(
  gesture: CoverGesture,
  id: number,
  cancelled: boolean,
): { gesture: CoverGesture; suppressClick: boolean } {
  const press = gesture.press
  if (!press || press.id !== id) return { gesture, suppressClick: false }
  const suppressClick = !cancelled && press.moved
  return {
    gesture: { ...gesture, press: null, suppress: suppressClick ? { id } : gesture.suppress },
    suppressClick,
  }
}

/**
 * A click arrives: swallow it only when it belongs to the suppressed pointer (a click with no
 * pointer id, or 0, is the one that follows the press in browsers that omit it). Once consumed the
 * suppression is gone, so a later synthetic click from assistive technology flips again.
 */
export function consumeClick(gesture: CoverGesture, pointerId?: number): { gesture: CoverGesture; suppressed: boolean } {
  const suppress = gesture.suppress
  if (!suppress) return { gesture, suppressed: false }
  if (pointerId !== undefined && pointerId !== 0 && pointerId !== suppress.id) return { gesture, suppressed: false }
  return { gesture: { ...gesture, suppress: null }, suppressed: true }
}

/** Drop a suppression whose click never came (released outside): called after its turn, for its pointer only. */
export function clearSuppression(gesture: CoverGesture, pointerId?: number): CoverGesture {
  if (!gesture.suppress || (pointerId !== undefined && gesture.suppress.id !== pointerId)) return gesture
  return { ...gesture, suppress: null }
}
