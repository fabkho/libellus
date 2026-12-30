import { describe, expect, it } from 'vitest'
import type {
  ShelfRowBookHandle,
  ShelfRowInvalidation,
  ShelfRowSelection,
  ShelfRowSelectionMeasure,
} from '../app/utils/shelfRowBridge'
import { createShelfRowHandle } from '../app/utils/shelfRowBridge'
import {
  SHELF_FADE_MS,
  SHELF_FADE_TRAVEL_PX,
  SHELF_HANDOFF_EPSILON_PX,
  SHELF_MIN_VISIBLE_PX,
  SHELF_MIN_VISIBLE_RATIO,
  SHELF_OPEN_MS,
  SHELF_POSE_EPSILON,
  SHELF_RETURN_MS,
  SHELF_RETURN_SCROLL_MS,
  applyShelfHomography,
  clamp01,
  clampShelfProgress,
  clampShelfTilt,
  clampShelfTurn,
  createShelfFlightLease,
  intersectShelfRect,
  isIdentityShelfHomography,
  isShelfRowBookHandle,
  poseMatchesTarget,
  sameShelfCamera,
  sameShelfPose,
  shelfBookHandleOf,
  shelfFaceBox,
  shelfFaceQuad,
  shelfFaceTransform,
  shelfFallbackMotion,
  shelfFlightFrame,
  shelfFlightMode,
  shelfFlightReadiness,
  shelfHandoffMismatchPx,
  shelfHomographyCss,
  shelfLocalCorners,
  shelfMeasureProblem,
  shelfMeasureVisibility,
  shelfRectCorners,
  shelfSourceFromHandle,
  shelfVisibleRect,
  solveShelfHomography,
  type ShelfFlightAbortReason,
  type ShelfFlightFallbackReason,
  type ShelfMatrix3,
} from '../app/utils/shelfBookFlight'

/**
 * M1 volume geometry kernel: the R2 handle contract freeze, measure
 * validation, visibility threshold, pose/identity matching, projective
 * projection and flight frame, clamping and the cancellation lease. Synthetic
 * measurements only; no Regal layer, no WebGL and no stack.
 */

const BOOK = '11111111-1111-4111-8111-111111111111'
const OTHER_BOOK = '22222222-2222-4222-8222-222222222222'
const VIEWPORT = { left: 0, top: 0, width: 390, height: 844 }
const RECT = { left: 100, top: 300, width: 140, height: 210 }
const CLIP = { left: 0, top: 0, width: 390, height: 844 }

function measureOf(over: Partial<ShelfRowSelectionMeasure> = {}): ShelfRowSelectionMeasure {
  const faces = shelfRectCorners(RECT)
  return {
    bookId: BOOK,
    face: 'front',
    rect: RECT,
    clip: CLIP,
    corners: { front: faces, back: faces, spine: faces, fore: faces, head: faces, tail: faces },
    pose: {
      position: [0.858, 0.092, -0.063],
      quaternion: [0, 0, 0, 1],
      thickness: 0.01516,
      height: 0.18432,
      depth: 0.1235,
    },
    camera: {
      fov: 30,
      aspect: 390 / 844,
      position: [0.858, 0.15, 1.2],
      quaternion: [0, 0, 0, 1],
      viewOffset: null,
    },
    canvas: {
      rect: VIEWPORT,
      cssWidth: VIEWPORT.width,
      cssHeight: VIEWPORT.height,
      pixelRatio: 2,
    },
    time: 1234,
    ...over,
  }
}

function makeHarness(over: Partial<{ snapshot: ShelfRowSelectionMeasure | null; bookId: string; hold: boolean }> = {}) {
  const calls: string[] = []
  const listeners = new Set<(reason: ShelfRowInvalidation) => void>()
  const snapshot = over.snapshot === undefined ? measureOf() : over.snapshot
  const id = over.bookId ?? BOOK
  const selection: ShelfRowSelection = {
    id,
    book: { id, title: 'A Book', author: 'A. Writer', additionalAuthors: [] },
    trigger: 'pointer',
    origin: 'canvas',
    measure: () => {
      calls.push('measure')
      return snapshot
    },
    hold: () => {
      calls.push('hold')
      return over.hold ?? true
    },
    release: () => {
      calls.push('release')
    },
    onInvalidate: (listener) => {
      calls.push('subscribe')
      listeners.add(listener)
      return () => {
        calls.push('unsubscribe')
        listeners.delete(listener)
      }
    },
  }
  return {
    selection,
    calls,
    snapshot,
    fire(reason: ShelfRowInvalidation) {
      for (const listener of [...listeners]) listener(reason)
    },
    listenerCount: () => listeners.size,
  }
}

function handleOf(over: Partial<{ snapshot: ShelfRowSelectionMeasure | null; bookId: string }> = {}): ShelfRowBookHandle {
  const harness = makeHarness(over)
  return createShelfRowHandle(harness.selection, {
    origin: 'member-row',
    provenance: 'friend',
    targets: { [harness.selection.id]: `/book/${harness.selection.id}` },
  })
}

describe('M1 timing, threshold and tolerance constants', () => {
  it('freezes the plan durations and fallback motion', () => {
    expect(SHELF_OPEN_MS).toBe(600)
    expect(SHELF_RETURN_MS).toBe(480)
    expect(SHELF_RETURN_SCROLL_MS).toBe(170)
    expect(SHELF_FADE_MS).toBe(140)
    expect(SHELF_FADE_TRAVEL_PX).toBe(6)
    expect(SHELF_MIN_VISIBLE_PX).toBe(24)
    expect(SHELF_MIN_VISIBLE_RATIO).toBe(0.25)
    expect(SHELF_HANDOFF_EPSILON_PX).toBe(1.5)
    expect(SHELF_POSE_EPSILON).toEqual({ position: 1e-3, quaternion: 1e-4, size: 1e-4 })
    expect(shelfFallbackMotion()).toEqual({ mode: '2d-fade', durationMs: 140, travelPx: 6 })
  })
})

describe('R2 handle contract reuse and narrowing', () => {
  it('accepts the real R2 createShelfRowHandle object as the frozen handle', () => {
    const harness = makeHarness()
    const handle = createShelfRowHandle(harness.selection, {
      origin: 'member-row',
      provenance: 'friend',
      targets: { [BOOK]: `/book/${BOOK}` },
    })
    expect(handle.kind).toBe('shelf-row')
    expect(handle.bookId).toBe(BOOK)
    expect(isShelfRowBookHandle(handle)).toBe(true)
    expect(shelfBookHandleOf({ shelf: handle })).toBe(handle)
    expect(shelfSourceFromHandle(handle, BOOK)).toEqual({
      kind: 'shelf-row',
      handle,
      bookId: BOOK,
      face: 'front',
      measure: harness.snapshot,
    })
    // The initial snapshot is the pre-hold reading; measure() stays the live one.
    expect(shelfSourceFromHandle(handle, BOOK)?.measure).toBe(harness.snapshot)
    expect(handle.initial).toBe(harness.snapshot)
  })

  it('rejects anything that is not a R2 handle and the unknown shelf slot safely', () => {
    expect(isShelfRowBookHandle(null)).toBe(false)
    expect(isShelfRowBookHandle(undefined)).toBe(false)
    expect(isShelfRowBookHandle('handle')).toBe(false)
    expect(isShelfRowBookHandle({ kind: 'other' })).toBe(false)
    expect(isShelfRowBookHandle({ ...handleOf(), kind: 'other' })).toBe(false)
    expect(isShelfRowBookHandle({ ...handleOf(), bookId: '' })).toBe(false)
    expect(isShelfRowBookHandle({ ...handleOf(), release: undefined })).toBe(false)
    expect(shelfBookHandleOf(null)).toBeNull()
    expect(shelfBookHandleOf({})).toBeNull()
    expect(shelfBookHandleOf({ shelf: { kind: 'shelf-row' } })).toBeNull()
  })
})

describe('measure validation and identity', () => {
  it('accepts a finite same-Book measurement and names each invalid shape', () => {
    const good = measureOf()
    expect(shelfMeasureProblem(good, BOOK)).toBeNull()
    expect(shelfMeasureProblem(good, OTHER_BOOK)).toBe('identity')
    expect(shelfMeasureProblem(null, BOOK)).toBe('missing')
    expect(shelfMeasureProblem(measureOf({ bookId: '' }), BOOK)).toBe('identity')
    expect(shelfMeasureProblem(measureOf({ rect: { ...RECT, left: Number.NaN } }), BOOK)).toBe('non-finite')
    expect(shelfMeasureProblem(measureOf({ rect: { ...RECT, width: 0 } }), BOOK)).toBe('empty')
    expect(shelfMeasureProblem(measureOf({ clip: { ...CLIP, width: Number.NaN } }), BOOK)).toBe('non-finite')
    expect(shelfMeasureProblem(measureOf({ canvas: { ...good.canvas, cssWidth: 0 } }), BOOK)).toBe('canvas')
    expect(shelfMeasureProblem(measureOf({ canvas: { ...good.canvas, pixelRatio: 0 } }), BOOK)).toBe('canvas')
    expect(shelfMeasureProblem(measureOf({ camera: { ...good.camera, fov: 0 } }), BOOK)).toBe('camera')
    expect(shelfMeasureProblem(measureOf({ camera: { ...good.camera, position: [0, 0, Number.NaN] } }), BOOK)).toBe('camera')
    expect(
      shelfMeasureProblem(measureOf({ camera: { ...good.camera, viewOffset: { fullWidth: 0, fullHeight: 1, x: 0, y: 0, width: 1, height: 1 } } }), BOOK),
    ).toBe('camera')
    expect(shelfMeasureProblem(measureOf({ pose: { ...good.pose, thickness: 0 } }), BOOK)).toBe('pose')
    expect(shelfMeasureProblem(measureOf({ corners: { ...good.corners, front: [[0, 0]] as never } }), BOOK)).toBe('corners')
    expect(shelfMeasureProblem(measureOf({ time: Number.NaN }), BOOK)).toBe('non-finite')
  })

  it('refuses a source handle whose snapshot is missing, invalid or for another Book', () => {
    expect(shelfSourceFromHandle(null, BOOK)).toBeNull()
    expect(shelfSourceFromHandle(handleOf({ bookId: OTHER_BOOK }), BOOK)).toBeNull()
    expect(shelfSourceFromHandle(handleOf({ snapshot: null }), BOOK)).toBeNull()
    expect(shelfSourceFromHandle(handleOf({ snapshot: measureOf({ canvas: { rect: VIEWPORT, cssWidth: 0, cssHeight: 844, pixelRatio: 1 } }) }), BOOK)).toBeNull()
    expect(shelfSourceFromHandle(handleOf(), BOOK)?.bookId).toBe(BOOK)
    expect(shelfSourceFromHandle(handleOf(), '')).toBeNull()
  })
})

describe('visible rect threshold', () => {
  it('intersects the measured rect with the canvas clip and the viewport', () => {
    expect(intersectShelfRect(RECT, { left: 0, top: 0, width: 50, height: 50 })).toBeNull()
    expect(intersectShelfRect(RECT, { left: 0, top: 0, width: 390, height: 844 })).toEqual(RECT)
    const measure = measureOf({ clip: { left: 120, top: 320, width: 200, height: 300 } })
    expect(shelfVisibleRect(measure, VIEWPORT)).toEqual({ left: 120, top: 320, width: 120, height: 190 })
    expect(shelfVisibleRect(measureOf({ clip: null }), VIEWPORT)).toBeNull()
    expect(shelfVisibleRect(measure, { width: 0, height: 844 })).toBeNull()
    // Off screen in the viewport even though the clip is the whole screen.
    expect(shelfVisibleRect(measureOf({ rect: { left: 500, top: 300, width: 140, height: 210 } }), VIEWPORT)).toBeNull()
    expect(shelfVisibleRect(measureOf({ rect: { left: 500, top: 300, width: 140, height: 210 } }), { width: 390, height: 844 })).toBeNull()
  })

  it('gates off-screen, too-small and clipped origins; accepts exactly the threshold', () => {
    expect(shelfMeasureVisibility(measureOf(), VIEWPORT)).toEqual({ visible: RECT, ratio: 1, width: 140, height: 210, reason: null })
    expect(shelfMeasureVisibility(measureOf({ clip: null }), VIEWPORT).reason).toBe('off-screen')
    expect(shelfMeasureVisibility(measureOf({ rect: { left: 500, top: 300, width: 140, height: 210 } }), VIEWPORT).reason).toBe('off-screen')
    const tiny = shelfMeasureVisibility(measureOf({ rect: { left: 100, top: 300, width: 20, height: 20 }, corners: { ...measureOf().corners, front: shelfRectCorners({ left: 100, top: 300, width: 20, height: 20 }) } }), VIEWPORT)
    expect(tiny.reason).toBe('too-small')
    // 35 px of 140 px visible: exactly the 25% ratio and >= 24 px: usable.
    const threshold = shelfMeasureVisibility(measureOf({ clip: { left: 100, top: 300, width: 35, height: 210 } }), VIEWPORT)
    expect(threshold.ratio).toBeCloseTo(0.25, 6)
    expect(threshold.reason).toBeNull()
    // Below 25% ratio but wide enough: clipped.
    const clipped = shelfMeasureVisibility(measureOf({ clip: { left: 100, top: 300, width: 25, height: 210 } }), VIEWPORT)
    expect(clipped.width).toBe(25)
    expect(clipped.ratio).toBeLessThan(0.25)
    expect(clipped.reason).toBe('clipped')
  })

  it('fails the visibility threshold through readiness for off-screen, tiny and clipped', () => {
    const ready = (over: Partial<ShelfRowSelectionMeasure>) =>
      shelfFlightReadiness({ handle: handleOf({ snapshot: measureOf(over) }), bookId: BOOK, viewport: VIEWPORT })
    expect(ready({ clip: null }).reason).toBe('off-screen')
    expect(ready({ rect: { left: 500, top: 300, width: 140, height: 210 } }).reason).toBe('off-screen')
    expect(ready({ clip: { left: 100, top: 300, width: 25, height: 210 } }).reason).toBe('clipped')
  })
})

describe('projection math and pose matching', () => {
  it('solves a homography that maps four corners exactly and rejects degeneracy', () => {
    const from = shelfLocalCorners(100, 150)
    const to: [number, number][] = [
      [10, 160],
      [110, 140],
      [120, 0],
      [0, 20],
    ]
    const matrix = solveShelfHomography(from, to)
    expect(matrix).not.toBeNull()
    for (let i = 0; i < 4; i++) {
      const mapped = applyShelfHomography(need(matrix), need(from[i]))
      expect(need(mapped)[0]).toBeCloseTo(need(to[i])[0], 6)
      expect(need(mapped)[1]).toBeCloseTo(need(to[i])[1], 6)
    }
    expect(solveShelfHomography([[0, 0], [0, 0], [0, 0], [0, 0]], to)).toBeNull()
    expect(solveShelfHomography([[0, 0], [1, 1], [2, 2], [3, 3]], to)).toBeNull()
    expect(solveShelfHomography(from, to.slice(0, 3))).toBeNull()
  })

  it('serialises a homography as a CSS matrix3d and recognises the identity', () => {
    const identity: ShelfMatrix3 = [1, 0, 0, 0, 1, 0, 0, 0, 1]
    expect(shelfHomographyCss(identity)).toBe('matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)')
    expect(isIdentityShelfHomography(identity)).toBe(true)
    expect(isIdentityShelfHomography([1, 0, 0, 0, 1, 0, 0.001, 0, 1])).toBe(false)
    const m: ShelfMatrix3 = [2, 0.5, 3, 0.1, 1.5, -2, 0.001, 0.002, 1]
    const css = shelfHomographyCss(m)
    expect(css.startsWith('matrix3d(')).toBe(true)
    const numbers = css.slice(9, -1).split(',').map((part) => Number(part.trim()))
    expect(numbers).toHaveLength(16)
    // Column-major CSS matrix: m11=a, m12=d, m14=g, m21=b, m22=e, m24=h, m41=c, m42=f.
    expect(numbers[0]).toBe(2)
    expect(numbers[1]).toBe(0.1)
    expect(numbers[3]).toBeCloseTo(0.001, 6)
    expect(numbers[4]).toBe(0.5)
    expect(numbers[5]).toBe(1.5)
    expect(numbers[7]).toBeCloseTo(0.002, 6)
    expect(numbers[12]).toBe(3)
    expect(numbers[13]).toBe(-2)
    expect(numbers[15]).toBe(1)
  })

  it('builds the face box and quad in R1 order without aliasing the snapshot', () => {
    const measure = measureOf()
    expect(shelfRectCorners(RECT)).toEqual([[100, 510], [240, 510], [240, 300], [100, 300]])
    expect(shelfFaceBox(measure, 'front')).toEqual(RECT)
    const quad = need(shelfFaceQuad(measure, 'front'))
    expect(quad).toEqual(shelfRectCorners(RECT))
    quad[0][0] = -999
    expect(measure.corners.front[0]).toEqual([100, 510])
    expect(shelfFaceBox(measure, 'spine')).toEqual(RECT)
  })

  it('returns identity for an element already at the face box and maps local corners onto any other target', () => {
    const measure = measureOf()
    const same = need(shelfFaceTransform(measure, 'front', RECT))
    expect(same.identity).toBe(true)
    expect(same.css).toBe('none')
    expect(isIdentityShelfHomography(same.matrix)).toBe(true)
    expect(shelfFaceTransform(measure, 'front', { ...RECT, width: 0 })).toBeNull()
    expect(shelfFaceTransform(measureOf({ corners: { ...measure.corners, front: [[0, 0], [1, 0], [2, 0], [3, 0]] as never } }), 'front', RECT)).toBeNull()
    const target = { left: 50, top: 120, width: 200, height: 300 }
    const pose = need(shelfFaceTransform(measure, 'front', target))
    expect(pose.identity).toBe(false)
    expect(pose.css.startsWith('matrix3d(')).toBe(true)
    const local = shelfLocalCorners(target.width, target.height)
    for (let i = 0; i < 4; i++) {
      const mapped = need(applyShelfHomography(pose.matrix, need(local[i])))
      expect(mapped[0]).toBeCloseTo(need(shelfRectCorners(RECT)[i])[0] - target.left, 6)
      expect(mapped[1]).toBeCloseTo(need(shelfRectCorners(RECT)[i])[1] - target.top, 6)
    }
  })

  it('interpolates the flight frame from the measured face (0) to identity (1) with clamped progress', () => {
    const measure = measureOf()
    const target = { left: 60, top: 140, width: 180, height: 270 }
    const start = need(shelfFlightFrame(measure, 'front', target, 0))
    const atStart = need(shelfFaceTransform(measure, 'front', target))
    expect(start.progress).toBe(0)
    expect(start.matrix).toEqual(atStart.matrix)
    expect(start.identity).toBe(false)
    expect(start.css.startsWith('matrix3d(')).toBe(true)
    const end = need(shelfFlightFrame(measure, 'front', target, 1))
    expect(end).toMatchObject({ progress: 1, css: 'none', identity: true })
    expect(end.matrix).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1])
    // Clamping: out-of-range and non-finite progress land on the ends, never outside them.
    expect(need(shelfFlightFrame(measure, 'front', target, -4)).progress).toBe(0)
    expect(shelfFlightFrame(measure, 'front', target, 9)).toMatchObject({ progress: 1, identity: true })
    expect(need(shelfFlightFrame(measure, 'front', target, Number.NaN)).progress).toBe(0)
    expect(clampShelfProgress(-1)).toBe(0)
    expect(clampShelfProgress(0.42)).toBe(0.42)
    expect(clampShelfProgress(2)).toBe(1)
    expect(clampShelfProgress(Number.NaN)).toBe(0)
    // Halfway coefficients sit between the two homographies.
    const mid = need(shelfFlightFrame(measure, 'front', target, 0.5))
    expect(mid.matrix[0]).toBeCloseTo((atStart.matrix[0] + 1) / 2, 6)
    expect(mid.matrix[8]).toBe(1)
    expect(shelfFlightFrame(measure, 'front', { ...target, height: 0 }, 0.5)).toBeNull()
  })

  it('clamps turn and tilt (including non-finite and negative zero)', () => {
    expect(clampShelfTurn(-20)).toBe(0)
    expect(clampShelfTurn(240)).toBe(180)
    expect(clampShelfTurn(Number.NaN)).toBe(0)
    expect(Object.is(clampShelfTurn(-0.001), 0)).toBe(true)
    expect(clampShelfTilt(-99)).toBe(-8)
    expect(clampShelfTilt(99)).toBe(8)
    expect(clampShelfTilt(Number.NaN)).toBe(0)
    expect(clamp01(0.5)).toBe(0.5)
  })

  it('matches pose, quaternion sign, dimensions and camera; rejects stale or mismatched snapshots', () => {
    const a = measureOf()
    expect(sameShelfPose(a, measureOf())).toBe(true)
    expect(sameShelfPose(a, measureOf({ pose: { ...a.pose, quaternion: [0, 0, 0, -1] } }))).toBe(true)
    expect(sameShelfPose(a, measureOf({ pose: { ...a.pose, position: [0.8585, 0.092, -0.063] } }))).toBe(true)
    expect(sameShelfPose(a, measureOf({ pose: { ...a.pose, position: [0.861, 0.092, -0.063] } }))).toBe(false)
    expect(sameShelfPose(a, measureOf({ pose: { ...a.pose, quaternion: [0, 0, 0.1, 1] } }))).toBe(false)
    expect(sameShelfPose(a, measureOf({ pose: { ...a.pose, thickness: 0.02 } }))).toBe(false)
    expect(sameShelfPose(a, measureOf({ camera: { ...a.camera, position: [0.9, 0.15, 1.2] } }))).toBe(false)
    expect(sameShelfPose(a, measureOf({ camera: { ...a.camera, fov: 31 } }))).toBe(false)
    expect(sameShelfPose(a, measureOf({ camera: { ...a.camera, viewOffset: { fullWidth: 390, fullHeight: 844, x: 0, y: 0, width: 390, height: 844 } } }))).toBe(false)
    expect(sameShelfCamera(a, measureOf({ camera: { ...a.camera, viewOffset: { fullWidth: 390, fullHeight: 844, x: 0, y: 0, width: 390, height: 844 } } }))).toBe(false)
    expect(sameShelfPose(a, measureOf({ face: 'back' }))).toBe(false)
    expect(sameShelfPose(a, measureOf({ bookId: OTHER_BOOK }))).toBe(false)
  })

  it('matches the measured face to the target hero box within the handoff tolerance', () => {
    const measure = measureOf()
    expect(shelfHandoffMismatchPx(measure, RECT)).toBe(0)
    expect(poseMatchesTarget(measure, RECT)).toBe(true)
    expect(shelfHandoffMismatchPx(measure, { ...RECT, left: RECT.left + 1 })).toBeCloseTo(1, 6)
    expect(poseMatchesTarget(measure, { ...RECT, left: RECT.left + 1 })).toBe(true)
    expect(poseMatchesTarget(measure, { ...RECT, left: RECT.left + 2 })).toBe(false)
    expect(shelfHandoffMismatchPx(measure, { ...RECT, top: RECT.top + 2 })).toBeCloseTo(2, 6)
    expect(poseMatchesTarget(measure, { ...RECT, width: 0 })).toBe(false)
    expect(poseMatchesTarget(measure, { ...RECT, left: Number.NaN })).toBe(false)
  })
})

describe('flight readiness gate', () => {
  it('prefers reduced motion to every flight and reports every fallback reason', () => {
    const handle = handleOf()
    const reduced = shelfFlightReadiness({ handle, bookId: BOOK, viewport: VIEWPORT, reducedMotion: true })
    expect(reduced).toMatchObject({ ok: false, reason: 'reduced-motion', source: null, visible: null, ratio: 0 })
    expect(shelfFlightMode(reduced)).toBe('2d')

    const cases: [unknown, string, ShelfFlightFallbackReason][] = [
      [null, BOOK, 'no-handle'],
      [{ kind: 'shelf-row' }, BOOK, 'invalid-handle'],
      [handle, OTHER_BOOK, 'identity-mismatch'],
      [handleOf({ snapshot: null }), BOOK, 'no-measure'],
      [handleOf({ snapshot: measureOf({ canvas: { ...measureOf().canvas, pixelRatio: 0 } }) }), BOOK, 'invalid-measure'],
      [handleOf({ snapshot: measureOf({ clip: null }) }), BOOK, 'off-screen'],
      [handleOf({ snapshot: measureOf({ clip: { left: 100, top: 300, width: 25, height: 210 } }) }), BOOK, 'clipped'],
    ]
    for (const [candidate, bookId, reason] of cases) {
      const readiness = shelfFlightReadiness({ handle: candidate, bookId, viewport: VIEWPORT })
      expect(readiness.ok, reason).toBe(false)
      expect(readiness.reason, reason).toBe(reason)
      expect(shelfFlightMode(readiness)).toBe('2d')
    }
  })

  it('is ok only for a valid visible same-Book snapshot matching the hero target', () => {
    const ready = shelfFlightReadiness({ handle: handleOf(), bookId: BOOK, viewport: VIEWPORT })
    expect(ready.ok).toBe(true)
    expect(ready.reason).toBeNull()
    expect(ready.visible).toEqual(RECT)
    expect(ready.ratio).toBe(1)
    expect(ready.handle?.bookId).toBe(BOOK)
    expect(ready.origin).toBe('member-row')
    expect(ready.trigger).toBe('pointer')
    expect(ready.activation).toBe('canvas')
    expect(ready.source?.bookId).toBe(BOOK)
    expect(shelfFlightMode(ready)).toBe('3d')

    expect(shelfFlightReadiness({ handle: handleOf(), bookId: BOOK, viewport: VIEWPORT, target: RECT }).ok).toBe(true)
    const mismatch = shelfFlightReadiness({ handle: handleOf(), bookId: BOOK, viewport: VIEWPORT, target: { ...RECT, left: 140 } })
    expect(mismatch).toMatchObject({ ok: false, reason: 'pose-mismatch' })
    expect(mismatch.source?.bookId).toBe(BOOK)
    expect(shelfFlightMode(mismatch)).toBe('2d')
  })
})

describe('cancellation lease and cleanup', () => {
  const reasons: ShelfRowInvalidation[] = ['context-lost', 'removed', 'source-changed', 'resize', 'layout', 'reduced-motion', 'unmount']

  it('aborts on any R1 invalidation, unsubscribes, releases once and ignores late completions', () => {
    for (const reason of reasons) {
      const harness = makeHarness()
      const handle = createShelfRowHandle(harness.selection, {
        origin: 'member-row',
        provenance: 'friend',
        targets: { [BOOK]: `/book/${BOOK}` },
      })
      const aborts: ShelfFlightAbortReason[] = []
      const lease = createShelfFlightLease(handle, (aborted) => aborts.push(aborted))
      expect(lease.active).toBe(true)
      expect(harness.listenerCount()).toBe(1)

      harness.fire(reason)
      expect(lease.active).toBe(false)
      expect(lease.aborted).toBe(reason)
      expect(lease.done).toBe(false)
      expect(aborts).toEqual([reason])
      expect(harness.listenerCount()).toBe(0)
      expect(harness.calls.filter((call) => call === 'release')).toHaveLength(1)
      expect(harness.calls.filter((call) => call === 'unsubscribe')).toHaveLength(1)

      // Late finish / abort / dispose are no-ops and never double-release or double-notify.
      expect(lease.finish()).toBe(false)
      lease.abort('cancel')
      lease.dispose()
      expect(aborts).toEqual([reason])
      expect(harness.calls.filter((call) => call === 'release')).toHaveLength(1)
      expect(harness.calls.filter((call) => call === 'unsubscribe')).toHaveLength(1)
    }
  })

  it('finishes normally once and disposes idempotently without inventing an abort', () => {
    const harness = makeHarness()
    const handle = createShelfRowHandle(harness.selection, {
      origin: 'member-row',
      provenance: 'friend',
      targets: { [BOOK]: `/book/${BOOK}` },
    })
    const lease = createShelfFlightLease(handle)
    expect(lease.finish()).toBe(true)
    expect(lease.done).toBe(true)
    expect(lease.active).toBe(false)
    expect(lease.aborted).toBeNull()
    expect(harness.calls.filter((call) => call === 'release')).toHaveLength(1)
    expect(harness.calls.filter((call) => call === 'unsubscribe')).toHaveLength(1)
    expect(lease.finish()).toBe(false)
    lease.dispose()
    expect(harness.calls.filter((call) => call === 'release')).toHaveLength(1)

    const other = makeHarness()
    const otherHandle = createShelfRowHandle(other.selection, {
      origin: 'member-row',
      provenance: 'friend',
      targets: { [BOOK]: `/book/${BOOK}` },
    })
    const disposed = createShelfFlightLease(otherHandle)
    disposed.dispose()
    expect(disposed.active).toBe(false)
    expect(disposed.done).toBe(false)
    expect(disposed.aborted).toBeNull()
    expect(other.listenerCount()).toBe(0)
    expect(other.calls.filter((call) => call === 'release')).toHaveLength(1)
    disposed.dispose()
    expect(other.calls.filter((call) => call === 'release')).toHaveLength(1)
  })

  it('survives a throwing invalidation subscription or release and still tears down', () => {
    const base = handleOf()
    const throwing: ShelfRowBookHandle = {
      ...base,
      onInvalidate: () => {
        throw new Error('subscribe failed')
      },
      release: () => {
        throw new Error('release failed')
      },
    }
    expect(() => createShelfFlightLease(throwing)).not.toThrow()
    const lease = createShelfFlightLease(throwing)
    expect(lease.active).toBe(true)
    expect(() => lease.abort('edition-changed')).not.toThrow()
    expect(lease.aborted).toBe('edition-changed')
    expect(() => lease.dispose()).not.toThrow()
  })
})

function need<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('expected value')
  return value
}
