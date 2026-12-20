/**
 * Geometry and timing for the Finish spark (`components/ui/SparkBurst.vue`).
 * Framework-free so Vitest pins the burst's curve and ray placement without a canvas.
 */

/** One ray of the burst: a unit direction and the distances along it the stroke starts and ends. */
export interface SparkRay {
  cos: number
  sin: number
  from: number
  to: number
}

/** How far through the burst `elapsedMs` is (0–1), clamped; a zero or negative duration is finished. */
export function sparkProgress(elapsedMs: number, durationMs: number): number {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return 1
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return 0
  return Math.min(1, elapsedMs / durationMs)
}

/** Ease-out cubic: fast out of the point, settling at the outer reach. */
export function easeOutCubic(progress: number): number {
  const t = Math.min(1, Math.max(0, progress))
  return 1 - (1 - t) ** 3
}

/** Opacity of the burst at `progress`: full at the start, gone at the end. */
export function sparkOpacity(progress: number): number {
  return 1 - Math.min(1, Math.max(0, progress))
}

/**
 * `count` rays spread evenly around the point, each a stroke `length` long starting at
 * `radius * easeOutCubic(progress)` from the origin. Progress 0 puts every ray at the point;
 * progress 1 puts them on the outer ring (where the burst has faded out).
 */
export function sparkRays(count: number, progress: number, radius: number, length: number): SparkRay[] {
  const rays = Math.max(1, Math.floor(count))
  const reach = Math.max(0, radius) * easeOutCubic(progress)
  const span = Math.max(0, length)
  return Array.from({ length: rays }, (_, index) => {
    const angle = (index / rays) * Math.PI * 2 - Math.PI / 2
    return { cos: Math.cos(angle), sin: Math.sin(angle), from: reach, to: reach + span }
  })
}
