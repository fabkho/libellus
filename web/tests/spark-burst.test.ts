import { describe, expect, it } from 'vitest'
import { easeOutCubic, sparkOpacity, sparkProgress, sparkRays } from '~/utils/sparkBurst'

/**
 * The Finish spark's pure part (docs/MOTION.md, "Finish spark"): a burst twice
 * `standard` long, rays easing out from the point to the outer ring and fading.
 */
describe('spark burst', () => {
  it('runs from 0 to 1 over its duration and clamps outside it', () => {
    expect(sparkProgress(0, 500)).toBe(0)
    expect(sparkProgress(250, 500)).toBe(0.5)
    expect(sparkProgress(500, 500)).toBe(1)
    expect(sparkProgress(900, 500)).toBe(1)
    expect(sparkProgress(-10, 500)).toBe(0)
    expect(sparkProgress(10, 0)).toBe(1)
    expect(sparkProgress(10, Number.NaN)).toBe(1)
  })

  it('eases out fast at the start and settles at the end', () => {
    expect(easeOutCubic(0)).toBe(0)
    expect(easeOutCubic(1)).toBe(1)
    expect(easeOutCubic(0.5)).toBeGreaterThan(0.5)
    expect(easeOutCubic(-1)).toBe(0)
    expect(easeOutCubic(2)).toBe(1)
  })

  it('fades from full to gone', () => {
    expect(sparkOpacity(0)).toBe(1)
    expect(sparkOpacity(0.5)).toBe(0.5)
    expect(sparkOpacity(1)).toBe(0)
  })

  it('places the rays evenly around the point at the awaited reach', () => {
    const atStart = sparkRays(12, 0, 26, 12)
    expect(atStart).toHaveLength(12)
    for (const ray of atStart) {
      expect(ray.from).toBe(0)
      expect(ray.to).toBe(12)
    }

    const atEnd = sparkRays(12, 1, 26, 12)
    for (const ray of atEnd) {
      expect(ray.from).toBeCloseTo(26)
      expect(ray.to).toBeCloseTo(38)
    }

    const angles = atStart.map((ray) => Math.atan2(ray.sin, ray.cos))
    expect(new Set(angles.map((angle) => angle.toFixed(6))).size).toBe(12)
  })

  it('uses one ray at least and never negative reach', () => {
    expect(sparkRays(0, 1, 26, 12)).toHaveLength(1)
    expect(sparkRays(4, 1, -5, -2).every((ray) => ray.from === 0 && ray.to === 0)).toBe(true)
  })
})
