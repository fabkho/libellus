/** LTR: positive exposure slides the content left, revealing the trailing action. */
export const SWIPE_HYSTERESIS = 10
export const SWIPE_FLICK = 110
export const SWIPE_ACTION_WIDTH = 80
export const SWIPE_COMMIT_AT = 0.6
export const SWIPE_RESISTANCE = 0.55
export const SWIPE_DECEL = 0.998

export function swipeIntent(dx: number, dy: number, hyst = SWIPE_HYSTERESIS): 'pending' | 'swipe' | 'scroll' {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < hyst) return 'pending'
  return Math.abs(dx) > Math.abs(dy) ? 'swipe' : 'scroll'
}

export function projectVelocity(velocity: number, decel = SWIPE_DECEL): number {
  return ((velocity / 1000) * decel) / (1 - decel)
}

export type SwipeSample = readonly [timestampMs: number, exposed: number]

export function swipeVelocityOf(samples: readonly SwipeSample[]): number {
  const first = samples[0]
  const last = samples.at(-1)
  if (!first || !last) return 0
  const elapsed = last[0] - first[0]
  if (elapsed <= 0) return 0
  return ((last[1] - first[1]) / elapsed) * 1000
}

export function settleTarget({ exposed, velocity, actionWidth = SWIPE_ACTION_WIDTH }: {
  exposed: number
  velocity: number
  actionWidth?: number
}): number {
  const open = Math.abs(velocity) >= SWIPE_FLICK ? velocity > 0 : exposed + projectVelocity(velocity) > actionWidth / 2
  return open ? actionWidth : 0
}

export function commitPoint(width: number, actionWidth = SWIPE_ACTION_WIDTH, commitAt = SWIPE_COMMIT_AT): number {
  return Math.max(commitAt * width, actionWidth + actionWidth / 2)
}

export function canCommit(width: number, actionWidth = SWIPE_ACTION_WIDTH, commitAt = SWIPE_COMMIT_AT): boolean {
  return commitPoint(width, actionWidth, commitAt) <= width
}

/** `travel` is the pointer's raw travel past the hysteresis, so a full swipe commits at ~60% of the row width however resistance maps it. */
export function shouldCommit(travel: number, width: number, actionWidth = SWIPE_ACTION_WIDTH, commitAt = SWIPE_COMMIT_AT): boolean {
  return canCommit(width, actionWidth, commitAt) && travel >= commitPoint(width, actionWidth, commitAt)
}

const clampResistance = (value: number) => Math.min(1, Math.max(0.05, value))

export function swipeRubberBand(overshoot: number, dimension: number, resistance = SWIPE_RESISTANCE): number {
  const c = clampResistance(resistance)
  return (overshoot * dimension * c) / (dimension + c * Math.abs(overshoot))
}

function unband(exposed: number, dimension: number, c: number): number {
  return (exposed * dimension) / (c * Math.max(1, dimension - Math.abs(exposed)))
}

type SwipeOptions = { actionWidth?: number; commitAt?: number; resistance?: number }

/** Follow 1:1 to the button, then with resistance to the commit point, then rubber-band. */
export function swipeMap(raw: number, width: number, options: SwipeOptions = {}): number {
  const { actionWidth = SWIPE_ACTION_WIDTH, commitAt, resistance = SWIPE_RESISTANCE } = options
  const c = clampResistance(resistance)
  if (raw < 0) return swipeRubberBand(raw, width, c)
  if (raw <= actionWidth) return raw
  const point = commitPoint(width, actionWidth, commitAt)
  if (point > width) return actionWidth + swipeRubberBand(raw - actionWidth, width, c)
  const knee = actionWidth + (point - actionWidth) / c
  return raw <= knee ? actionWidth + c * (raw - actionWidth) : point + swipeRubberBand(raw - knee, width, c)
}

/** Recover finger travel when grabbing a row partway through its settle. */
export function swipeInverse(exposed: number, width: number, options: SwipeOptions = {}): number {
  const { actionWidth = SWIPE_ACTION_WIDTH, commitAt, resistance = SWIPE_RESISTANCE } = options
  const c = clampResistance(resistance)
  if (exposed < 0) return unband(exposed, width, c)
  if (exposed <= actionWidth) return exposed
  const point = commitPoint(width, actionWidth, commitAt)
  if (point > width) return actionWidth + unband(exposed - actionWidth, width, c)
  const knee = actionWidth + (point - actionWidth) / c
  return exposed <= point ? actionWidth + (exposed - actionWidth) / c : knee + unband(exposed - point, width, c)
}
