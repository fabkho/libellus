import { describe, expect, it } from 'vitest'
import { mayLean } from '#layers/ui/app/utils/coverTilt'
import {
  DRAG_THRESHOLD,
  clearSuppression,
  consumeClick,
  idleGesture,
  pressEnd,
  pressMove,
  pressStart,
} from '../app/utils/coverFlip'

/**
 * The hero flip cover's press state (`utils/coverFlip.ts`, used by `components/ui/FlipCover.vue`):
 * a tap flips, a drag suppresses the click its release would send, a cancelled press owns nothing,
 * and with Reduce Motion on a drag still suppresses the click (only the base's lean is gated).
 */
describe('FlipCover press gesture', () => {
  it('treats a press under the threshold as a tap and lets the click flip', () => {
    let gesture = pressStart(idleGesture(), 1, 100, 100)
    gesture = pressMove(gesture, 1, 100 + DRAG_THRESHOLD, 100)
    const ended = pressEnd(gesture, 1, false)
    expect(ended.suppressClick).toBe(false)
    const click = consumeClick(ended.gesture, 1)
    expect(click.suppressed).toBe(false)
    expect(click.gesture.press).toBeNull()
  })

  it('suppresses the click after a drag past the threshold, once, for that pointer only', () => {
    let gesture = pressStart(idleGesture(), 2, 100, 100)
    gesture = pressMove(gesture, 2, 100 + DRAG_THRESHOLD + 1, 100)
    const ended = pressEnd(gesture, 2, false)
    expect(ended.suppressClick).toBe(true)

    // Another pointer's click is not swallowed.
    expect(consumeClick(ended.gesture, 3).suppressed).toBe(false)
    // The dragged pointer's click is swallowed, and the next (assistive tech) click flips again.
    const first = consumeClick(ended.gesture, 2)
    expect(first.suppressed).toBe(true)
    expect(consumeClick(first.gesture, 0).suppressed).toBe(false)
  })

  it('lets a cancelled press (pointercancel or a scroll takeover) flip again', () => {
    let gesture = pressStart(idleGesture(), 4, 100, 100)
    gesture = pressMove(gesture, 4, 160, 100)
    const ended = pressEnd(gesture, 4, true)
    expect(ended.suppressClick).toBe(false)
    expect(consumeClick(ended.gesture, 4).suppressed).toBe(false)
  })

  it('clears a suppression whose click never came, and a second pointerdown does not reset it', () => {
    let gesture = pressStart(idleGesture(), 5, 100, 100)
    gesture = pressMove(gesture, 5, 140, 100)
    gesture = pressEnd(gesture, 5, false).gesture
    // A second pointer lands before the first click: the first drag's suppression stays.
    gesture = pressStart(gesture, 6, 200, 200)
    expect(consumeClick(gesture, 5).suppressed).toBe(true)
    // Released outside: no click came, the turn passes, a later synthetic click flips again.
    expect(consumeClick(gesture, 5).suppressed).toBe(true)
    const stale = pressEnd(pressMove(pressStart(idleGesture(), 7, 0, 0), 7, 20, 0), 7, false).gesture
    expect(consumeClick(clearSuppression(stale, 7), 7).suppressed).toBe(false)
  })

  it('suppresses a reduced-motion drag too: Reduce Motion gates the lean, not the gesture', () => {
    expect(mayLean({ reduced: true, moving: false, hidden: false })).toBe(false)
    let gesture = pressStart(idleGesture(), 8, 100, 100)
    gesture = pressMove(gesture, 8, 130, 100)
    const ended = pressEnd(gesture, 8, false)
    expect(ended.suppressClick).toBe(true)
    expect(consumeClick(ended.gesture, 8).suppressed).toBe(true)
  })

  it('lets a keyboard click with no pointer id flip when no drag is pending', () => {
    expect(consumeClick(idleGesture()).suppressed).toBe(false)
    expect(consumeClick(idleGesture(), undefined).suppressed).toBe(false)
    const stale = pressEnd(pressMove(pressStart(idleGesture(), 9, 0, 0), 9, 20, 0), 9, false).gesture
    expect(consumeClick(clearSuppression(stale, 9), undefined).suppressed).toBe(false)
  })
})
