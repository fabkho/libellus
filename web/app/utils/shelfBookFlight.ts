/**
 * M1: the shelf Book's live 3D volume and the pure geometry/flip kernel behind
 * it (docs/plans/book-detail-sheet-implementation.md, "M1 volume").
 *
 * Plain arithmetic and state only: no DOM, no Vue, no Three/TresJS/Regal and
 * no WebGL. M2's `useShelfBookFlight` orchestrates the measured transition;
 * this module freezes the geometry, threshold, pose/identity matching,
 * cancellation and flip behaviour it and `book/DetailVolume.vue` share, so all
 * of it is testable in plain Node.
 *
 * Handle contract: R2's `ShelfRowBookHandle` (`utils/shelfRowBridge.ts`) is the
 * one typed handle the sheet carries on `BookOpen.shelf`. This module imports
 * its types only (type-only import, nothing from R2 runs here) and narrows the
 * `unknown` slot with `isShelfRowBookHandle`. R2's `measure()`/`initial`
 * snapshot supplies the measured mesh pose, projected face corners, camera,
 * canvas rect and clip; the helpers below never guess from a DOM rectangle, a
 * card box or a row index.
 */
import type {
  ShelfRowBookHandle,
  ShelfRowCorners,
  ShelfRowFace,
  ShelfRowInvalidation,
  ShelfRowOrigin,
  ShelfRowPoint,
  ShelfRowRect,
  ShelfRowSelectionMeasure,
  ShelfRowTrigger,
} from './shelfRowBridge'

/** Flight durations from the plan (ms): ordinary origin about 600, return about 480, scroll-to-hero 170, flip settle about 450. */
export const SHELF_OPEN_MS = 600
export const SHELF_RETURN_MS = 480
export const SHELF_RETURN_SCROLL_MS = 170
export const SHELF_FLIP_SETTLE_MS = 450
/** Reduced motion / fallback: short fade, at most 6 px, instant restore. */
export const SHELF_FADE_MS = 140
export const SHELF_FADE_TRAVEL_PX = 6

/** A projected face smaller than this, or less visible than this fraction of its measured rect, is not a usable origin (2D instead). */
export const SHELF_MIN_VISIBLE_PX = 24
export const SHELF_MIN_VISIBLE_RATIO = 0.25

/** Pose/identity tolerances: world metres (position/size), unit-quaternion components. */
export const SHELF_POSE_EPSILON = { position: 1e-3, quaternion: 1e-4, size: 1e-4 } as const
/** Handoff tolerance between the measured face corners and the live hero anchor, in viewport CSS px. */
export const SHELF_HANDOFF_EPSILON_PX = 1.5

/** The live volume's horizontal turn: 0° front, 180° back. */
export const SHELF_TURN_MAX_DEG = 180
/** The live volume's vertical tilt clamp (degrees). */
export const SHELF_TILT_MAX_DEG = 8
/** A finger/pointer has to move this far before a press is a drag, not a tap. */
export const SHELF_DRAG_THRESHOLD_PX = 6
/** A flick settles the turn past the midpoint when its turn velocity reaches this (degrees/ms). */
export const SHELF_FLIP_VELOCITY_DEG_PER_MS = 0.5
/** Samples older than this do not count as a release flick (the sheet's 100 ms touch velocity window). */
export const SHELF_VELOCITY_WINDOW_MS = 100

const ROW_FACES: readonly ShelfRowFace[] = ['front', 'back', 'spine', 'fore', 'head', 'tail']

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

function finitePoint(point: unknown): point is ShelfRowPoint {
  return Array.isArray(point) && point.length === 2 && finite(point[0]) && finite(point[1])
}

function finiteRect(rect: unknown): rect is ShelfRowRect {
  if (!rect || typeof rect !== 'object') return false
  const r = rect as ShelfRowRect
  return finite(r.left) && finite(r.top) && finite(r.width) && finite(r.height) && r.width >= 0 && r.height >= 0
}

function finiteVec3(value: unknown): value is [number, number, number] {
  return Array.isArray(value) && value.length === 3 && value.every(finite)
}

function finiteQuat(value: unknown): value is [number, number, number, number] {
  return Array.isArray(value) && value.length === 4 && value.every(finite)
}

/** The four corners of a rect in R1's face order: bottom-left, bottom-right, top-right, top-left. */
export function shelfRectCorners(rect: ShelfRowRect): [ShelfRowPoint, ShelfRowPoint, ShelfRowPoint, ShelfRowPoint] {
  const right = rect.left + rect.width
  const bottom = rect.top + rect.height
  return [
    [rect.left, bottom],
    [right, bottom],
    [right, rect.top],
    [rect.left, rect.top],
  ]
}

/** Whether `value` is a real R2 row handle (`kind: 'shelf-row'` with its plain-data callbacks). */
export function isShelfRowBookHandle(value: unknown): value is ShelfRowBookHandle {
  if (!value || typeof value !== 'object') return false
  const h = value as Record<string, unknown>
  return (
    h.kind === 'shelf-row' &&
    typeof h.bookId === 'string' &&
    h.bookId.length > 0 &&
    typeof h.origin === 'string' &&
    typeof h.provenance === 'string' &&
    typeof h.trigger === 'string' &&
    typeof h.activation === 'string' &&
    typeof h.measure === 'function' &&
    typeof h.hold === 'function' &&
    typeof h.release === 'function' &&
    typeof h.onInvalidate === 'function'
  )
}

/** Narrow the N1 `BookOpen.shelf` slot (`unknown` in utils/bookSheet.ts) to the frozen R2 handle, or null. */
export function shelfBookHandleOf(open: { shelf?: unknown } | null | undefined): ShelfRowBookHandle | null {
  const shelf = open?.shelf
  return isShelfRowBookHandle(shelf) ? shelf : null
}

export type ShelfMeasureProblem =
  | 'missing'
  | 'identity'
  | 'non-finite'
  | 'empty'
  | 'corners'
  | 'canvas'
  | 'camera'
  | 'pose'

/**
 * Checks a R1 measurement snapshot before any geometry uses it: finite, non-empty
 * and for the expected Book. Returns null when usable.
 */
export function shelfMeasureProblem(
  measure: ShelfRowSelectionMeasure | null | undefined,
  expectedBookId?: string,
): ShelfMeasureProblem | null {
  if (!measure) return 'missing'
  if (typeof measure.bookId !== 'string' || !measure.bookId) return 'identity'
  if (expectedBookId !== undefined && measure.bookId !== expectedBookId) return 'identity'
  if (measure.face !== 'front' && measure.face !== 'back') return 'identity'
  if (!finiteRect(measure.rect)) return 'non-finite'
  if (measure.clip !== null && !finiteRect(measure.clip)) return 'non-finite'
  if (!finiteRect(measure.canvas?.rect)) return 'canvas'
  if (!finite(measure.canvas.cssWidth) || measure.canvas.cssWidth <= 0) return 'canvas'
  if (!finite(measure.canvas.cssHeight) || measure.canvas.cssHeight <= 0) return 'canvas'
  if (!finite(measure.canvas.pixelRatio) || measure.canvas.pixelRatio <= 0) return 'canvas'
  const camera = measure.camera
  if (
    !camera ||
    !finite(camera.fov) ||
    camera.fov <= 0 ||
    !finite(camera.aspect) ||
    camera.aspect <= 0 ||
    !finiteVec3(camera.position) ||
    !finiteQuat(camera.quaternion)
  ) {
    return 'camera'
  }
  if (camera.viewOffset) {
    const vo = camera.viewOffset
    if (
      !finite(vo.fullWidth) ||
      vo.fullWidth <= 0 ||
      !finite(vo.fullHeight) ||
      vo.fullHeight <= 0 ||
      !finite(vo.x) ||
      !finite(vo.y) ||
      !finite(vo.width) ||
      vo.width <= 0 ||
      !finite(vo.height) ||
      vo.height <= 0
    ) {
      return 'camera'
    }
  }
  const pose = measure.pose
  if (
    !pose ||
    !finiteVec3(pose.position) ||
    !finiteQuat(pose.quaternion) ||
    !finite(pose.thickness) ||
    pose.thickness <= 0 ||
    !finite(pose.height) ||
    pose.height <= 0 ||
    !finite(pose.depth) ||
    pose.depth <= 0
  ) {
    return 'pose'
  }
  if (measure.rect.width <= 0 || measure.rect.height <= 0) return 'empty'
  const corners = measure.corners as ShelfRowCorners | null | undefined
  if (!corners || typeof corners !== 'object') return 'corners'
  for (const face of ROW_FACES) {
    const quad = corners[face]
    if (!Array.isArray(quad) || quad.length !== 4 || !quad.every(finitePoint)) return 'corners'
  }
  if (!finite(measure.time)) return 'non-finite'
  return null
}

/** Intersection of two viewport boxes, or null when they do not overlap. */
export function intersectShelfRect(a: ShelfRowRect, b: ShelfRowRect): ShelfRowRect | null {
  const left = Math.max(a.left, b.left)
  const top = Math.max(a.top, b.top)
  const right = Math.min(a.left + a.width, b.left + b.width)
  const bottom = Math.min(a.top + a.height, b.top + b.height)
  if (!(right > left) || !(bottom > top)) return null
  return { left, top, width: right - left, height: bottom - top }
}

export type ShelfBookViewport = {
  width: number
  height: number
}

/** The part of the measured row visible both in its canvas clip and in the viewport, in viewport CSS px. */
export function shelfVisibleRect(
  measure: ShelfRowSelectionMeasure,
  viewport: ShelfBookViewport,
): ShelfRowRect | null {
  if (!finiteRect(measure.rect) || !measure.clip) return null
  if (!finite(viewport.width) || !finite(viewport.height) || viewport.width <= 0 || viewport.height <= 0) return null
  const inViewport = intersectShelfRect(measure.rect, { left: 0, top: 0, width: viewport.width, height: viewport.height })
  if (!inViewport) return null
  const clipped = intersectShelfRect(inViewport, measure.clip)
  return clipped && clipped.width > 0 && clipped.height > 0 ? clipped : null
}

export type ShelfVisibilityReason = 'off-screen' | 'too-small' | 'clipped'

export type ShelfMeasureVisibility = {
  visible: ShelfRowRect | null
  /** Visible area / measured AABB area, 0–1. */
  ratio: number
  width: number
  height: number
  reason: ShelfVisibilityReason | null
}

/**
 * Threshold check: the measured row must be on screen, in the visible canvas
 * clip and in the viewport, at least `SHELF_MIN_VISIBLE_PX` across and at least
 * `SHELF_MIN_VISIBLE_RATIO` of its measured area visible. Otherwise M2 stays 2D.
 */
export function shelfMeasureVisibility(
  measure: ShelfRowSelectionMeasure,
  viewport: ShelfBookViewport,
): ShelfMeasureVisibility {
  const visible = shelfVisibleRect(measure, viewport)
  if (!visible) return { visible: null, ratio: 0, width: 0, height: 0, reason: 'off-screen' }
  const measuredArea = measure.rect.width * measure.rect.height
  const ratio = measuredArea > 0 ? (visible.width * visible.height) / measuredArea : 0
  const width = visible.width
  const height = visible.height
  if (width < SHELF_MIN_VISIBLE_PX || height < SHELF_MIN_VISIBLE_PX) {
    return { visible, ratio, width, height, reason: 'too-small' }
  }
  if (ratio < SHELF_MIN_VISIBLE_RATIO) return { visible, ratio, width, height, reason: 'clipped' }
  return { visible, ratio, width, height, reason: null }
}

/** The AABB of one projected face quad, in viewport CSS px. */
export function shelfFaceBox(measure: ShelfRowSelectionMeasure, face: ShelfRowFace): ShelfRowRect | null {
  const quad = measure.corners?.[face]
  if (!Array.isArray(quad) || quad.length !== 4 || !quad.every(finitePoint)) return null
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (const [x, y] of quad) {
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x)
    bottom = Math.max(bottom, y)
  }
  return { left, top, width: right - left, height: bottom - top }
}

/** The face quad in R1 order (bottom-left, bottom-right, top-right, top-left), copied. */
export function shelfFaceQuad(
  measure: ShelfRowSelectionMeasure,
  face: ShelfRowFace,
): [ShelfRowPoint, ShelfRowPoint, ShelfRowPoint, ShelfRowPoint] | null {
  const quad = measure.corners?.[face]
  if (!Array.isArray(quad) || quad.length !== 4 || !quad.every(finitePoint)) return null
  return [
    [quad[0][0], quad[0][1]],
    [quad[1][0], quad[1][1]],
    [quad[2][0], quad[2][1]],
    [quad[3][0], quad[3][1]],
  ]
}

function closeEnough(a: number, b: number, epsilon: number): boolean {
  return Math.abs(a - b) <= epsilon
}

function sameVec(a: readonly number[], b: readonly number[], epsilon: number): boolean {
  return a.length === b.length && a.every((value, index) => closeEnough(value, b[index] ?? Number.NaN, epsilon))
}

function sameQuat(a: readonly number[], b: readonly number[], epsilon: number): boolean {
  if (a.length !== 4 || b.length !== 4) return false
  const same = a.every((value, index) => closeEnough(value, b[index] ?? Number.NaN, epsilon))
  if (same) return true
  // q and -q are the same rotation.
  return a.every((value, index) => closeEnough(value, -(b[index] ?? Number.NaN), epsilon))
}

/** Whether two measurements describe the same camera (position, orientation, fov, aspect, view offset). */
export function sameShelfCamera(a: ShelfRowSelectionMeasure, b: ShelfRowSelectionMeasure, epsilon = SHELF_POSE_EPSILON): boolean {
  if (!sameVec(a.camera.position, b.camera.position, epsilon.position)) return false
  if (!sameQuat(a.camera.quaternion, b.camera.quaternion, epsilon.quaternion)) return false
  if (!closeEnough(a.camera.fov, b.camera.fov, epsilon.quaternion)) return false
  if (!closeEnough(a.camera.aspect, b.camera.aspect, epsilon.quaternion)) return false
  const av = a.camera.viewOffset
  const bv = b.camera.viewOffset
  if (!av !== !bv) return false
  if (av && bv) {
    if (!closeEnough(av.fullWidth, bv.fullWidth, epsilon.position)) return false
    if (!closeEnough(av.fullHeight, bv.fullHeight, epsilon.position)) return false
    if (!closeEnough(av.x, bv.x, epsilon.position)) return false
    if (!closeEnough(av.y, bv.y, epsilon.position)) return false
    if (!closeEnough(av.width, bv.width, epsilon.position)) return false
    if (!closeEnough(av.height, bv.height, epsilon.position)) return false
  }
  return true
}

/**
 * Pose matching between two snapshots of the same row Book (e.g. R2's
 * `initial` before hold and a later live `measure()`): book id, face, world
 * pose/dimensions and camera must agree within tolerance. A stale pose never
 * flies.
 */
export function sameShelfPose(
  a: ShelfRowSelectionMeasure,
  b: ShelfRowSelectionMeasure,
  epsilon = SHELF_POSE_EPSILON,
): boolean {
  if (a.bookId !== b.bookId || a.face !== b.face) return false
  if (!sameVec(a.pose.position, b.pose.position, epsilon.position)) return false
  if (!sameQuat(a.pose.quaternion, b.pose.quaternion, epsilon.quaternion)) return false
  if (!closeEnough(a.pose.thickness, b.pose.thickness, epsilon.size)) return false
  if (!closeEnough(a.pose.height, b.pose.height, epsilon.size)) return false
  if (!closeEnough(a.pose.depth, b.pose.depth, epsilon.size)) return false
  return sameShelfCamera(a, b, epsilon)
}

/** Largest corner distance (viewport CSS px) between the measured face and a target hero box. */
export function shelfHandoffMismatchPx(
  measure: ShelfRowSelectionMeasure,
  target: ShelfRowRect,
  face: ShelfRowFace = measure.face,
): number {
  const quad = shelfFaceQuad(measure, face)
  if (!quad || !finiteRect(target)) return Infinity
  const corners = shelfRectCorners(target)
  let worst = 0
  for (let i = 0; i < 4; i++) {
    const point = quad[i]
    const corner = corners[i]
    if (!point || !corner) return Infinity
    const dx = point[0] - corner[0]
    const dy = point[1] - corner[1]
    const distance = Math.hypot(dx, dy)
    if (!Number.isFinite(distance)) return Infinity
    worst = Math.max(worst, distance)
  }
  return worst
}

/** Whether the measured face matches the live hero anchor box within the handoff tolerance. */
export function poseMatchesTarget(
  measure: ShelfRowSelectionMeasure,
  target: ShelfRowRect,
  epsilonPx = SHELF_HANDOFF_EPSILON_PX,
): boolean {
  if (!rectFiniteWithSize(target)) return false
  return shelfHandoffMismatchPx(measure, target) <= epsilonPx
}

function rectFiniteWithSize(rect: unknown): rect is ShelfRowRect {
  return finiteRect(rect) && rect.width > 0 && rect.height > 0
}

/** A row's measured source for the sheet's flight: the validated handle and its pre-hold snapshot. */
export type ShelfFlightSource = {
  readonly kind: 'shelf-row'
  readonly handle: ShelfRowBookHandle
  readonly bookId: string
  readonly face: ShelfRowSelectionMeasure['face']
  readonly measure: ShelfRowSelectionMeasure
}

/** The handle's identity, initial snapshot and expected Book id lined up, or null for 2D. */
export function shelfSourceFromHandle(
  handle: ShelfRowBookHandle | null | undefined,
  expectedBookId: string,
): ShelfFlightSource | null {
  if (!isShelfRowBookHandle(handle)) return null
  if (!expectedBookId || handle.bookId !== expectedBookId) return null
  if (!handle.initial) return null
  if (shelfMeasureProblem(handle.initial, expectedBookId)) return null
  return { kind: 'shelf-row', handle, bookId: expectedBookId, face: handle.initial.face, measure: handle.initial }
}

export type ShelfFlightFallbackReason =
  | 'reduced-motion'
  | 'no-handle'
  | 'invalid-handle'
  | 'identity-mismatch'
  | 'no-measure'
  | 'invalid-measure'
  | 'pose-mismatch'
  | 'off-screen'
  | 'too-small'
  | 'clipped'

export type ShelfFlightReadinessInput = {
  /** `BookOpen.shelf` (unknown) or an already narrowed handle. */
  handle: unknown
  bookId: string
  viewport: ShelfBookViewport
  reducedMotion?: boolean
  /** The live hero's measured anchor box (viewport CSS px); when given, the pose must match it. */
  target?: ShelfRowRect | null
}

export type ShelfFlightReadiness = {
  ok: boolean
  reason: ShelfFlightFallbackReason | null
  source: ShelfFlightSource | null
  visible: ShelfRowRect | null
  ratio: number
  handle: ShelfRowBookHandle | null
  origin: ShelfRowOrigin | null
  trigger: ShelfRowTrigger | null
  activation: ShelfRowOrigin | null
}

/**
 * The gate before any shelf flight: a valid, same-Book R2 handle with a valid
 * pre-hold measurement, visible above threshold in the viewport/clip and (when
 * a hero anchor is given) matching that anchor's pose. Reduced motion never
 * flies. Every false result tells M2 to stay on the 2D sheet/fade.
 */
export function shelfFlightReadiness(input: ShelfFlightReadinessInput): ShelfFlightReadiness {
  const base = {
    source: null,
    visible: null,
    ratio: 0,
    handle: null,
    origin: null,
    trigger: null,
    activation: null,
  }
  if (input.reducedMotion) return { ...base, ok: false, reason: 'reduced-motion' }
  if (!input.handle) return { ...base, ok: false, reason: 'no-handle' }
  if (!isShelfRowBookHandle(input.handle)) return { ...base, ok: false, reason: 'invalid-handle' }
  const handle = input.handle
  const ids = { handle, origin: handle.origin, trigger: handle.trigger, activation: handle.activation }
  if (!input.bookId || handle.bookId !== input.bookId) {
    return { ...base, ...ids, ok: false, reason: 'identity-mismatch' }
  }
  const source = shelfSourceFromHandle(handle, input.bookId)
  if (!source) {
    const problem = shelfMeasureProblem(handle.initial, input.bookId)
    return { ...base, ...ids, ok: false, reason: problem === 'missing' || !handle.initial ? 'no-measure' : 'invalid-measure' }
  }
  const visibility = shelfMeasureVisibility(source.measure, input.viewport)
  const withSource = { ...base, ...ids, source, visible: visibility.visible, ratio: visibility.ratio }
  if (visibility.reason) return { ...withSource, ok: false, reason: visibility.reason }
  if (input.target && !poseMatchesTarget(source.measure, input.target)) {
    return { ...withSource, ok: false, reason: 'pose-mismatch' }
  }
  return { ...withSource, ok: true, reason: null }
}

/** The transition whose fallback is always the short 2D fade/instant restore (see the plan's reduced/no-WebGL/restored rule). */
export function shelfFallbackMotion(): { mode: '2d-fade'; durationMs: number; travelPx: number } {
  return { mode: '2d-fade', durationMs: SHELF_FADE_MS, travelPx: SHELF_FADE_TRAVEL_PX }
}

/** `3d` only for an ok readiness, else `2d`. */
export function shelfFlightMode(readiness: ShelfFlightReadiness): '3d' | '2d' {
  return readiness.ok ? '3d' : '2d'
}

/* ------------------------------------------------------------------ projection */

/** Row-major 3×3 homography (last component fixed at 1) mapping (x, y) to (u, v, 1). */
export type ShelfMatrix3 = [number, number, number, number, number, number, number, number, number]

/** Element local corners in the same order as a face quad: bottom-left, bottom-right, top-right, top-left. */
export function shelfLocalCorners(width: number, height: number): [ShelfRowPoint, ShelfRowPoint, ShelfRowPoint, ShelfRowPoint] {
  return [
    [0, height],
    [width, height],
    [width, 0],
    [0, 0],
  ]
}

/**
 * Solve the 2D projective homography taking four `from` points to four `to`
 * points (same order). Gaussian elimination with partial pivoting; null for a
 * degenerate quad. Pure arithmetic, no DOM.
 */
export function solveShelfHomography(
  from: readonly ShelfRowPoint[],
  to: readonly ShelfRowPoint[],
): ShelfMatrix3 | null {
  if (from.length !== 4 || to.length !== 4) return null
  const rows: number[][] = []
  for (let i = 0; i < 4; i++) {
    const source = from[i]
    const dest = to[i]
    if (!source || !dest) return null
    const [x, y] = source
    const [u, v] = dest
    if (!finite(x) || !finite(y) || !finite(u) || !finite(v)) return null
    rows.push([x, y, 1, 0, 0, 0, -x * u, -y * u, u])
    rows.push([0, 0, 0, x, y, 1, -x * v, -y * v, v])
  }
  const rowAt = (index: number): number[] => {
    const row = rows[index]
    if (!row) throw new Error('shelf homography row missing')
    return row
  }
  const cellAt = (row: number[], index: number): number => {
    const value = row[index]
    if (value === undefined) throw new Error('shelf homography cell missing')
    return value
  }
  for (let col = 0; col < 8; col++) {
    let pivot = col
    for (let row = col + 1; row < 8; row++) {
      if (Math.abs(cellAt(rowAt(row), col)) > Math.abs(cellAt(rowAt(pivot), col))) pivot = row
    }
    if (Math.abs(cellAt(rowAt(pivot), col)) < 1e-12) return null
    if (pivot !== col) {
      const swap = rowAt(col)
      rows[col] = rowAt(pivot)
      rows[pivot] = swap
    }
    const pivotRow = rowAt(col)
    const divisor = cellAt(pivotRow, col)
    for (let c = col; c < 9; c++) pivotRow[c] = cellAt(pivotRow, c) / divisor
    for (let row = 0; row < 8; row++) {
      if (row === col) continue
      const targetRow = rowAt(row)
      const factor = cellAt(targetRow, col)
      if (factor === 0) continue
      for (let c = col; c < 9; c++) targetRow[c] = cellAt(targetRow, c) - factor * cellAt(pivotRow, c)
    }
  }
  const solution = rows.map((row) => cellAt(row, 8))
  if (!solution.every(finite)) return null
  return [cellAt(solution, 0), cellAt(solution, 1), cellAt(solution, 2), cellAt(solution, 3), cellAt(solution, 4), cellAt(solution, 5), cellAt(solution, 6), cellAt(solution, 7), 1]
}

/** Apply a homography to a 2D point; null when the point is on the line at infinity. */
export function applyShelfHomography(
  matrix: ShelfMatrix3,
  point: ShelfRowPoint,
): ShelfRowPoint | null {
  const [x, y] = point
  const [a, b, c, d, e, f, g, h] = matrix
  const divisor = g * x + h * y + 1
  if (Math.abs(divisor) < 1e-12) return null
  return [(a * x + b * y + c) / divisor, (d * x + e * y + f) / divisor]
}

function formatMatrixComponent(value: number): string {
  const rounded = Math.round((value === 0 ? 0 : value) * 1e6) / 1e6
  return Object.is(rounded, -0) ? '0' : `${rounded}`
}

/** The CSS `matrix3d(...)` string for a homography, ready for `transform-origin: 0 0`. */
export function shelfHomographyCss(matrix: ShelfMatrix3): string {
  const [a, b, c, d, e, f, g, h] = matrix
  const values = [a, d, 0, g, b, e, 0, h, 0, 0, 1, 0, c, f, 0, 1]
  return `matrix3d(${values.map(formatMatrixComponent).join(', ')})`
}

/** Whether a homography is the identity within tolerance. */
export function isIdentityShelfHomography(matrix: ShelfMatrix3, epsilon = 1e-9): boolean {
  const identity: ShelfMatrix3 = [1, 0, 0, 0, 1, 0, 0, 0, 1]
  return matrix.every((value, index) => closeEnough(value, identity[index] ?? Number.NaN, epsilon))
}

export type ShelfFaceTransform = {
  /** Projective map from the target element's local box to the measured face quad relative to the target's origin. */
  matrix: ShelfMatrix3
  /** CSS transform (`none` when the measured face is exactly the target box). */
  css: string
  identity: boolean
  /** The measured face quad in viewport CSS px (copied). */
  quad: [ShelfRowPoint, ShelfRowPoint, ShelfRowPoint, ShelfRowPoint]
  target: ShelfRowRect
}

/**
 * The transform an element laid out at `target` (e.g. the live hero anchor)
 * needs so its corners land on the measured row face: the projective pose
 * match between the row's actual projected face and the hero box. `null` for
 * an invalid target or degenerate corners. An identity result (`css: 'none'`)
 * means the hero is already at the row's pose.
 */
export function shelfFaceTransform(
  measure: ShelfRowSelectionMeasure,
  face: ShelfRowFace,
  target: ShelfRowRect,
): ShelfFaceTransform | null {
  if (!rectFiniteWithSize(target)) return null
  const quad = shelfFaceQuad(measure, face)
  if (!quad) return null
  const source = shelfLocalCorners(target.width, target.height)
  const shifted: ShelfRowPoint[] = quad.map(([x, y]) => [x - target.left, y - target.top])
  const matrix = solveShelfHomography(source, shifted)
  if (!matrix) return null
  const identity = isIdentityShelfHomography(matrix)
  return { matrix, css: identity ? 'none' : shelfHomographyCss(matrix), identity, quad, target }
}

export type ShelfFlightFrame = {
  /** Clamped progress: 0 the measured row face, 1 the hero target box. */
  progress: number
  matrix: ShelfMatrix3
  css: string
  identity: boolean
}

/**
 * The in-between projective pose at `progress` (0–1) for an element laid out at
 * `target`: 0 is the measured row face relative to the target, 1 is the
 * element's own untransformed box (identity). Coefficients interpolate
 * linearly between the two homographies; progress is clamped and non-finite
 * progress falls back to 0.
 */
export function shelfFlightFrame(
  measure: ShelfRowSelectionMeasure,
  face: ShelfRowFace,
  target: ShelfRowRect,
  progress: number,
): ShelfFlightFrame | null {
  const start = shelfFaceTransform(measure, face, target)
  if (!start) return null
  const t = clamp01(progress)
  if (t <= 0) return { progress: 0, matrix: start.matrix, css: start.css, identity: start.identity }
  if (t >= 1) return { progress: 1, matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1], css: 'none', identity: true }
  const identity: ShelfMatrix3 = [1, 0, 0, 0, 1, 0, 0, 0, 1]
  const mix = 1 - t
  const matrix = identity.map((value, index) => value + ((start.matrix[index] ?? Number.NaN) - value) * mix) as ShelfMatrix3
  // Both ends have the last coefficient at 1; the lerp keeps it there.
  matrix[8] = 1
  const identityFrame = isIdentityShelfHomography(matrix)
  return {
    progress: t,
    matrix,
    css: identityFrame ? 'none' : shelfHomographyCss(matrix),
    identity: identityFrame,
  }
}

/* ------------------------------------------------------------------ clamping */

/** Clamp to [0, 1]; non-finite becomes 0. */
export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return value <= 0 ? 0 : value >= 1 ? 1 : value
}

/** Clamp flight progress to [0, 1] (same as clamp01; named for the transition contract). */
export function clampShelfProgress(value: number): number {
  return clamp01(value)
}

/** Clamp a turn angle to [0, 180]. */
export function clampShelfTurn(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(SHELF_TURN_MAX_DEG, Math.max(0, value)) + 0
}

/** Clamp a tilt angle to [-8, 8]. */
export function clampShelfTilt(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(SHELF_TILT_MAX_DEG, Math.max(-SHELF_TILT_MAX_DEG, value)) + 0
}

/* ------------------------------------------------------------------ cancellation */

export type ShelfFlightAbortReason =
  | ShelfRowInvalidation
  | 'edition-changed'
  | 'image-error'
  | 'motion-change'
  | 'navigation'
  | 'logout'
  | 'target-changed'
  | 'cancel'

export type ShelfFlightLease = {
  readonly handle: ShelfRowBookHandle
  /** True until the flight finished, aborted or was disposed. */
  readonly active: boolean
  readonly done: boolean
  readonly aborted: ShelfFlightAbortReason | null
  /** Cancel from the current state; notifies the listener, unsubscribes and releases once. */
  abort: (reason: ShelfFlightAbortReason) => void
  /** Normal handoff/end; releases once and returns true only if still active (late completions are ignored). */
  finish: () => boolean
  /** Teardown without an abort reason; idempotent, releases once. */
  dispose: () => void
}

/**
 * One lease per flight request: subscribes to R2's invalidation signal, keeps
 * release idempotent and ignores late completions. Any R1 invalidation
 * (`context-lost`, `removed`, `source-changed`, `resize`, `layout`,
 * `reduced-motion`, `unmount`) aborts the flight and reveals 2D; the caller can
 * abort for an edition swap, image error, motion change, navigation/logout or
 * simply unmount, and `finish()` is the normal handoff.
 */
export function createShelfFlightLease(
  handle: ShelfRowBookHandle,
  onAbort?: (reason: ShelfFlightAbortReason) => void,
): ShelfFlightLease {
  let active = true
  let done = false
  let aborted: ShelfFlightAbortReason | null = null
  let released = false
  let unsubscribe: (() => void) | null = null

  const releaseOnce = () => {
    if (released) return
    released = true
    try {
      handle.release()
    } catch {
      // A failed release must never leak a listener or throw out of cleanup.
    }
  }

  const stopListening = () => {
    const current = unsubscribe
    unsubscribe = null
    if (current) {
      try {
        current()
      } catch {
        // ignore teardown errors
      }
    }
  }

  const abort = (reason: ShelfFlightAbortReason) => {
    if (!active) return
    active = false
    aborted = reason
    stopListening()
    releaseOnce()
    onAbort?.(reason)
  }

  const finish = (): boolean => {
    if (!active) return false
    active = false
    done = true
    stopListening()
    releaseOnce()
    return true
  }

  const dispose = () => {
    if (!active) {
      stopListening()
      releaseOnce()
      return
    }
    active = false
    stopListening()
    releaseOnce()
  }

  try {
    unsubscribe = handle.onInvalidate((reason) => abort(reason))
  } catch {
    unsubscribe = null
  }
  if (!unsubscribe) {
    // No invalidation subscription: still a usable lease, released on finish/abort/dispose.
  }

  return {
    handle,
    get active() {
      return active
    },
    get done() {
      return done
    },
    get aborted() {
      return aborted
    },
    abort,
    finish,
    dispose,
  }
}

/* ------------------------------------------------------------------ flip state machine */

export type ShelfVolumeFace = 'front' | 'back'
export type ShelfFlipPhase = 'idle' | 'dragging' | 'settling'

export type ShelfFlipPointer = {
  pointerId: number
  x: number
  y: number
  /** Event timestamp (ms); optional so a tap/drag without time still works. */
  time?: number
}

/** The live volume's flip state: committed face, current turn/tilt, drag/settle phase and drag samples. */
export type ShelfFlipState = {
  face: ShelfVolumeFace
  /** Current turn in degrees, 0 (front) to 180 (back). */
  turn: number
  /** Current tilt in degrees, clamped to ±SHELF_TILT_MAX_DEG. */
  tilt: number
  phase: ShelfFlipPhase
  pointerId: number | null
  startX: number
  startY: number
  startTurn: number
  startTilt: number
  lastX: number
  lastTime: number
  /** Turn velocity in degrees/ms from the last drag sample. */
  velocity: number
  /** The current drag passed the threshold (a real drag, never a tap). */
  moved: boolean
  reduced: boolean
}

export function shelfFaceTurn(face: ShelfVolumeFace): number {
  return face === 'back' ? SHELF_TURN_MAX_DEG : 0
}

export function shelfFaceOfTurn(turn: number): ShelfVolumeFace {
  return clampShelfTurn(turn) >= SHELF_TURN_MAX_DEG / 2 ? 'back' : 'front'
}

/** A fresh flip state: front or back, resting, reduced motion if asked. */
export function createShelfFlipState(face: ShelfVolumeFace = 'front', reduced = false): ShelfFlipState {
  const turn = shelfFaceTurn(face)
  return {
    face,
    turn,
    tilt: 0,
    phase: 'idle',
    pointerId: null,
    startX: 0,
    startY: 0,
    startTurn: turn,
    startTilt: 0,
    lastX: 0,
    lastTime: 0,
    velocity: 0,
    moved: false,
    reduced,
  }
}

/**
 * Reduce Motion: no animated turn/tilt; snap to the committed face, drop any
 * drag and stay idle. Turning it off keeps the current face at rest.
 */
export function shelfFlipSetReduced(state: ShelfFlipState, reduced: boolean): ShelfFlipState {
  if (!reduced) {
    if (!state.reduced) return state
    return { ...state, reduced: false }
  }
  return {
    ...state,
    reduced: true,
    turn: shelfFaceTurn(state.face),
    tilt: 0,
    phase: 'idle',
    pointerId: null,
    velocity: 0,
    moved: false,
  }
}

/** Show a specific face: instant with Reduce Motion, a ~450 ms settle otherwise. */
export function shelfFlipShowFace(state: ShelfFlipState, face: ShelfVolumeFace): ShelfFlipState {
  const turn = shelfFaceTurn(face)
  if (state.reduced) {
    if (state.face === face && state.turn === turn && state.phase === 'idle') return state
    return { ...state, face, turn, tilt: 0, phase: 'idle', pointerId: null, velocity: 0, moved: false }
  }
  if (state.face === face && state.turn === turn && state.tilt === 0 && state.phase === 'idle') return state
  return { ...state, face, turn, tilt: 0, phase: 'settling', pointerId: null, velocity: 0, moved: false }
}

/** Tap / native keyboard activation: toggle to the other face. */
export function shelfFlipToggle(state: ShelfFlipState): ShelfFlipState {
  return shelfFlipShowFace(state, state.face === 'front' ? 'back' : 'front')
}

/**
 * Arrow keys show the face they name (ArrowLeft front, ArrowRight back);
 * Enter/Space are the native button's click (shelfFlipToggle). Handled is false
 * for any other key so the host keeps its own behaviour.
 */
export function shelfFlipKey(state: ShelfFlipState, key: string): { state: ShelfFlipState; handled: boolean } {
  if (key === 'ArrowLeft') return { state: shelfFlipShowFace(state, 'front'), handled: true }
  if (key === 'ArrowRight') return { state: shelfFlipShowFace(state, 'back'), handled: true }
  return { state, handled: false }
}

/** Pointer press on the turn surface: begin a drag from the current pose (interrupting a settle). */
export function shelfFlipPress(state: ShelfFlipState, pointer: ShelfFlipPointer): ShelfFlipState {
  if (state.reduced || !finite(pointer.x) || !finite(pointer.y) || !finite(pointer.pointerId)) return state
  if (state.phase === 'dragging' && state.pointerId !== null) return state
  const time = finite(pointer.time) ? pointer.time : 0
  return {
    ...state,
    phase: 'dragging',
    pointerId: pointer.pointerId,
    startX: pointer.x,
    startY: pointer.y,
    startTurn: state.turn,
    startTilt: state.tilt,
    lastX: pointer.x,
    lastTime: time,
    velocity: 0,
    moved: false,
  }
}

/**
 * Pointer move while dragging: past the 6 px threshold the horizontal travel
 * turns the volume across its width (clamped to 0–180°), the vertical travel
 * tilts it (clamped to ±8°) and a smoothed sample velocity is kept for release.
 */
export function shelfFlipMove(
  state: ShelfFlipState,
  pointer: ShelfFlipPointer,
  widthPx: number,
): ShelfFlipState {
  if (state.reduced || state.phase !== 'dragging' || state.pointerId === null || pointer.pointerId !== state.pointerId) {
    return state
  }
  if (!finite(pointer.x) || !finite(pointer.y)) return state
  const dx = pointer.x - state.startX
  const dy = pointer.y - state.startY
  if (!state.moved && Math.hypot(dx, dy) <= SHELF_DRAG_THRESHOLD_PX) return state
  const width = finite(widthPx) && widthPx > 0 ? widthPx : 1
  const turn = clampShelfTurn(state.startTurn - (dx / width) * SHELF_TURN_MAX_DEG)
  const tilt = clampShelfTilt(state.startTilt - (dy / width) * 45)
  const time = finite(pointer.time) ? pointer.time : state.lastTime
  const dt = time - state.lastTime
  let velocity = state.velocity
  if (dt > 0) {
    const sample = (-(pointer.x - state.lastX) / width) * SHELF_TURN_MAX_DEG / dt
    if (!Number.isFinite(sample)) return state
    velocity = state.moved || state.velocity !== 0 ? state.velocity * 0.5 + sample * 0.5 : sample
  }
  return {
    ...state,
    moved: true,
    turn,
    tilt,
    velocity,
    lastX: pointer.x,
    lastTime: time > state.lastTime ? time : state.lastTime,
  }
}

export type ShelfFlipReleaseResult = {
  state: ShelfFlipState
  outcome: 'flip' | 'stay' | 'ignored'
  /** True when the press became a drag (a click that follows must not toggle too). */
  moved: boolean
}

/** Which face a release settles to: past 90°, or a flick in its direction within the velocity window. */
export function shelfFlipTargetFace(turn: number, velocity: number): ShelfVolumeFace {
  if (finite(velocity)) {
    if (velocity >= SHELF_FLIP_VELOCITY_DEG_PER_MS) return 'back'
    if (velocity <= -SHELF_FLIP_VELOCITY_DEG_PER_MS) return 'front'
  }
  return shelfFaceOfTurn(turn)
}

/**
 * Pointer release: a real drag settles to the face at/past the midpoint (or
 * the flick's direction), otherwise back to the committed face; a release that
 * never crossed the threshold stays put and lets the browser click toggle (so
 * taps never double-flip). Settles over ~450 ms unless Reduce Motion.
 */
export function shelfFlipRelease(
  state: ShelfFlipState,
  pointer: ShelfFlipPointer,
): ShelfFlipReleaseResult {
  if (state.phase !== 'dragging' || state.pointerId === null || pointer.pointerId !== state.pointerId) {
    return { state, outcome: 'ignored', moved: false }
  }
  const moved = state.moved
  if (!moved) {
    return {
      state: { ...state, phase: 'idle', pointerId: null, velocity: 0, moved: false },
      outcome: 'stay',
      moved: false,
    }
  }
  const time = finite(pointer.time) ? pointer.time : state.lastTime
  const stale = state.lastTime > 0 && time - state.lastTime > SHELF_VELOCITY_WINDOW_MS
  const velocity = stale ? 0 : state.velocity
  const face = shelfFlipTargetFace(state.turn, velocity)
  const flipped = face !== state.face
  return {
    state: {
      ...state,
      face,
      turn: shelfFaceTurn(face),
      tilt: 0,
      phase: state.reduced ? 'idle' : 'settling',
      pointerId: null,
      velocity: 0,
      moved: false,
    },
    outcome: flipped ? 'flip' : 'stay',
    moved: true,
  }
}

/**
 * Pointer cancel / lost capture (a vertical scroll took the gesture, or the
 * browser cancelled): settle back to the committed face without changing it,
 * no history or flip. Idempotent when not dragging.
 */
export function shelfFlipCancel(state: ShelfFlipState): ShelfFlipState {
  if (state.phase !== 'dragging' && state.pointerId === null) return state
  return {
    ...state,
    turn: shelfFaceTurn(state.face),
    tilt: 0,
    phase: state.reduced ? 'idle' : 'settling',
    pointerId: null,
    velocity: 0,
    moved: false,
  }
}

/** Transition end / settle timer: back to idle (no pose change). */
export function shelfFlipSettleEnd(state: ShelfFlipState): ShelfFlipState {
  if (state.phase !== 'settling') return state
  return { ...state, phase: 'idle', velocity: 0 }
}

/** The accessible control names the face activation will show. */
export function shelfVolumeFlipLabelOf(
  face: ShelfVolumeFace,
  copies: { showFront: string; showBack: string },
): string {
  return face === 'front' ? copies.showBack : copies.showFront
}

/** The polite accessible summary for the current face (front/back summaries are supplied by the host copy). */
export function shelfVolumeSummaryOf(
  face: ShelfVolumeFace,
  copies: { front: string; back: string },
): string {
  return face === 'back' ? copies.back : copies.front
}
