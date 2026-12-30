import { describe, expect, it } from 'vitest'
import type { EntryStatus } from '@/data/library'
import {
  SWIPE_EDGE,
  SWIPE_MAX_DURATION,
  downSwipe,
  isEdgeStart,
  moveSwipe,
  swipeAxis,
  swipeSegment,
  upSwipe,
  type SwipeGesture,
} from '@/utils/librarySwipe'

const WIDTH = 390
const start = (x = 180, y = 300, time = 1000, pointerId = 1) => ({ pointerId, x, y, time })
const move = (dx: number, dy = 0, time = 1100, pointerId = 1) => ({ pointerId, x: 180 + dx, y: 300 + dy, time })
const swipe = (dx: number, dy = 0, duration = 100, width = WIDTH) => {
  const gesture = need(downSwipe(null, start(), width))
  return upSwipe(gesture, { ...start(180 + dx, 300 + dy, 1000 + duration) }, width)
}

describe('Library swipe resolver', () => {
  it('maps left to the next segment and right to the previous one, clamped at the ends', () => {
    expect(swipe(-60)).toBe('next')
    expect(swipe(60)).toBe('prev')
    expect(swipeSegment('want_to_read', 'next')).toBe('reading')
    expect(swipeSegment('reading', 'next')).toBe('finished')
    expect(swipeSegment('reading', 'prev')).toBe('want_to_read')
    expect(swipeSegment('want_to_read', 'prev')).toBeNull()
    expect(swipeSegment('finished', 'next')).toBeNull()
    expect(swipeSegment('nonsense' as EntryStatus, 'next')).toBeNull()
  })

  it('requires a clear horizontal dominance over vertical movement, at lock and at release', () => {
    expect(swipeAxis(6, 0)).toBeNull()
    expect(swipeAxis(8, 0)).toBe('horizontal')
    expect(swipeAxis(-12, 4)).toBe('horizontal')
    expect(swipeAxis(60, 40)).toBe('horizontal')
    expect(swipeAxis(60, 41)).toBe('vertical')
    expect(swipeAxis(4, 12)).toBe('vertical')
    expect(swipeAxis(10, 10)).toBe('vertical')
    expect(swipe(60, 40)).toBe('prev')
    expect(swipe(60, 41)).toBeNull()
    expect(swipe(10, 80)).toBeNull()
    // A gesture that locked horizontal, then curled vertical before release, is not a swipe either.
    const locked: SwipeGesture = { pointerId: 1, start: start(), axis: 'horizontal' }
    expect(upSwipe(locked, { ...start(260, 360, 1100) }, WIDTH)).toBeNull()
    expect(upSwipe({ ...locked, axis: 'vertical' }, { ...start(300, 300, 1100) }, WIDTH)).toBeNull()
  })

  it('needs the distance threshold or 12% of the width, and ignores slow drags', () => {
    expect(swipe(-47)).toBeNull()
    expect(swipe(-48)).toBe('next')
    // A wide surface raises the threshold to 12% of its width.
    expect(swipe(-60, 0, 100, 600)).toBeNull()
    expect(swipe(-72, 0, 100, 600)).toBe('next')
    // A slow drag is ignored; the same travel in time switches.
    expect(swipe(-80, 0, SWIPE_MAX_DURATION + 1)).toBeNull()
    expect(swipe(-80, 0, 850)).toBeNull() // 0.094 px/ms, under the minimum speed
    expect(swipe(-80, 0, 500)).toBe('next')
    expect(swipe(-400, 0, SWIPE_MAX_DURATION + 1, 600)).toBeNull() // fast enough, took too long
    expect(swipe(0, 0, 0)).toBeNull()
  })

  it('ignores gestures that start in the screen edge zone', () => {
    expect(isEdgeStart(SWIPE_EDGE, WIDTH)).toBe(true)
    expect(isEdgeStart(SWIPE_EDGE - 1, WIDTH)).toBe(true)
    expect(isEdgeStart(SWIPE_EDGE + 1, WIDTH)).toBe(false)
    expect(isEdgeStart(WIDTH - SWIPE_EDGE, WIDTH)).toBe(true)
    expect(isEdgeStart(WIDTH - SWIPE_EDGE - 1, WIDTH)).toBe(false)
    expect(isEdgeStart(100, 0)).toBe(true)
    expect(downSwipe(null, start(180), WIDTH)).not.toBeNull()
    expect(downSwipe(null, start(24), WIDTH)).toBeNull()
    expect(downSwipe(null, start(WIDTH - 24), WIDTH)).toBeNull()
  })

  it('cancels on a second pointer instead of taking the gesture over', () => {
    const active = need(downSwipe(null, start(180, 300, 1000, 1), WIDTH))
    // A second finger down cancels: no new gesture starts for it.
    expect(downSwipe(active, start(180, 300, 1010, 2), WIDTH)).toBeNull()
    // Another pointer moving or lifting is never this gesture's.
    const moved = moveSwipe(active, move(20, 0, 1050, 2))
    expect(moved).toBeNull()
    const locked = need(moveSwipe(active, move(-30, 0)))
    expect(locked.axis).toBe('horizontal')
    expect(upSwipe(locked, move(-60, 0, 1100, 2), WIDTH)).toBeNull()
  })

  it('locks the axis once and keeps it through the rest of the gesture', () => {
    const active = need(downSwipe(null, start(), WIDTH))
    expect(need(moveSwipe(active, move(4, 0, 1010))).axis).toBeNull()
    const vertical = need(moveSwipe(active, move(2, 14, 1020)))
    expect(vertical.axis).toBe('vertical')
    expect(need(moveSwipe(vertical, move(-60, 0, 1100))).axis).toBe('vertical')
    const horizontal = need(moveSwipe(active, move(-14, 0, 1020)))
    expect(horizontal.axis).toBe('horizontal')
    expect(need(moveSwipe(horizontal, move(-30, 30, 1060))).axis).toBe('horizontal')
  })
})

function need<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('expected value')
  return value
}
