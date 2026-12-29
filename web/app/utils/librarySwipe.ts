import type { EntryStatus } from '../data/library'
import { SEGMENTS } from './bookStatus'

/**
 * The Library's horizontal swipe between its Status segments (pages/library.vue):
 * a finger or pen moving left shows the next segment (`SEGMENTS` order), right
 * the previous one, and the ends stop. Framework-free so Vitest pins the rules
 * and a native port copies them 1:1; the page owns the DOM listeners and state.
 */

/** How close to either screen edge a swipe may begin and still be the app's (px): the system edge gesture keeps its own. */
export const SWIPE_EDGE = 24
/** How far the finger has to move before its direction is read at all (px). */
export const SWIPE_SLOP = 8
/** How much the horizontal move has to dominate the vertical one, at the lock and at release. */
export const SWIPE_DOMINANCE = 1.5
/** The least horizontal travel of a swipe (px), and the share of the surface width it also has to cover. */
export const SWIPE_DISTANCE = 48
export const SWIPE_DISTANCE_RATIO = 0.12
/** A drag slower than this (ms) or than the minimum average speed (px/ms) is ignored: only a real swipe switches. */
export const SWIPE_MAX_DURATION = 900
export const SWIPE_MIN_VELOCITY = 0.1

/** The direction a swipe asked for, in the order the segments run: left is next, right is previous. */
export type SwipeDirection = 'next' | 'prev'

/** Which way the finger moves, kept once read: a horizontal gesture is a swipe, a vertical one scrolls. */
export type SwipeAxis = 'horizontal' | 'vertical' | null

/** A pointer of a gesture: its id (a second pointer cancels the first), where and when. */
export interface SwipeSample {
  pointerId: number
  x: number
  y: number
  time: number
}

/** A gesture in progress: the pointer that owns it, where it began, and the axis it locked. */
export interface SwipeGesture {
  pointerId: number
  start: SwipeSample
  axis: SwipeAxis
}

/** Whether a contact starts inside the screen's own edge zone, where the system back gesture lives. */
export function isEdgeStart(x: number, viewportWidth: number, edge = SWIPE_EDGE): boolean {
  return viewportWidth <= 0 || x <= edge || x >= viewportWidth - edge
}

/**
 * Which axis a movement belongs to once it passes the slop, or null while it has
 * not: horizontal needs a clear dominance over vertical (`SWIPE_DOMINANCE`), and
 * anything else (a vertical drag, an ambiguous diagonal) is not the Library's.
 */
export function swipeAxis(dx: number, dy: number, slop = SWIPE_SLOP): SwipeAxis {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < slop) return null
  return Math.abs(dx) >= Math.abs(dy) * SWIPE_DOMINANCE ? 'horizontal' : 'vertical'
}

/**
 * A pointer came down: starts a gesture, or null when it must be ignored. A
 * second pointer while one is tracked cancels it (never hijacks a pinch), and a
 * contact in the edge zone is left to the system.
 */
export function downSwipe(
  gesture: SwipeGesture | null,
  sample: SwipeSample,
  viewportWidth: number,
  edge = SWIPE_EDGE,
): SwipeGesture | null {
  if (gesture) return null
  if (isEdgeStart(sample.x, viewportWidth, edge)) return null
  return { pointerId: sample.pointerId, start: sample, axis: null }
}

/**
 * The tracked pointer moved: locks the axis once the movement passes the slop
 * and keeps it. Null means another pointer (multi-touch), which cancels.
 */
export function moveSwipe(gesture: SwipeGesture, sample: SwipeSample): SwipeGesture | null {
  if (sample.pointerId !== gesture.pointerId) return null
  if (gesture.axis !== null) return gesture
  const axis = swipeAxis(sample.x - gesture.start.x, sample.y - gesture.start.y)
  return axis === null ? gesture : { ...gesture, axis }
}

/**
 * The finger let go: which segment move the gesture asks for, or null when it was
 * no swipe (vertical, too short, too slow, or the wrong pointer). Distance is
 * `SWIPE_DISTANCE` or `SWIPE_DISTANCE_RATIO` of the surface width, whichever is
 * more; the gesture has to stay horizontally dominant through release.
 */
export function upSwipe(gesture: SwipeGesture, sample: SwipeSample, viewportWidth: number): SwipeDirection | null {
  if (sample.pointerId !== gesture.pointerId) return null
  const dx = sample.x - gesture.start.x
  const dy = sample.y - gesture.start.y
  const axis = gesture.axis ?? swipeAxis(dx, dy)
  if (axis !== 'horizontal') return null
  if (Math.abs(dx) < Math.abs(dy) * SWIPE_DOMINANCE) return null
  if (Math.abs(dx) < Math.max(SWIPE_DISTANCE, viewportWidth * SWIPE_DISTANCE_RATIO)) return null
  const duration = sample.time - gesture.start.time
  if (duration < 0 || duration > SWIPE_MAX_DURATION) return null
  const velocity = duration > 0 ? Math.abs(dx) / duration : Infinity
  if (velocity < SWIPE_MIN_VELOCITY) return null
  return dx < 0 ? 'next' : 'prev'
}

/** The segment a swipe moves to, clamped at the ends (no wrap): null at the first and last. */
export function swipeSegment(segment: EntryStatus, direction: SwipeDirection): EntryStatus | null {
  const at = SEGMENTS.indexOf(segment)
  if (at < 0) return null
  return SEGMENTS[at + (direction === 'next' ? 1 : -1)] ?? null
}
