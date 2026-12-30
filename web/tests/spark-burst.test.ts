import { describe, expect, it } from 'vitest'
import { progressAt } from '#layers/ui/app/utils/motion'
import { sparkOpacity, sparkProgress, sparkRays } from '~/utils/sparkBurst'

const defined = <T>(value: T | null | undefined, what = 'expected a value'): T => {
  if (value == null) throw new Error(what)
  return value
}

/** The `standard` easing token (design/tokens.json), the curve the spark runs on. */
const STANDARD = 'cubic-bezier(0.2, 0, 0, 1)'

/**
 * The Finish spark's pure part (docs/MOTION.md, "Finish spark"): a burst twice
 * `standard` long, rays eased on the `standard` curve from the point to the outer ring and fading.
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

  it('eases out fast on the standard curve and settles at the end', () => {
    expect(progressAt(STANDARD, 0)).toBeCloseTo(0, 10)
    expect(progressAt(STANDARD, 0.25)).toBeCloseTo(0.6072204041847284, 10)
    expect(progressAt(STANDARD, 0.5)).toBeCloseTo(0.877833628276039, 10)
    expect(progressAt(STANDARD, 1)).toBeCloseTo(1, 10)
  })

  it('fades from full to gone', () => {
    expect(sparkOpacity(0)).toBe(1)
    expect(sparkOpacity(0.5)).toBe(0.5)
    expect(sparkOpacity(1)).toBe(0)
  })

  it('places the rays at the reach of the given progress', () => {
    const atStart = sparkRays(12, 0, 26, 12)
    expect(atStart).toHaveLength(12)
    for (const ray of atStart) {
      expect(ray.from).toBe(0)
      expect(ray.to).toBe(12)
    }

    const halfway = sparkRays(12, 0.5, 26, 12)
    for (const ray of halfway) {
      expect(ray.from).toBe(13)
      expect(ray.to).toBe(25)
    }

    const atEnd = sparkRays(12, 1, 26, 12)
    for (const ray of atEnd) {
      expect(ray.from).toBe(26)
      expect(ray.to).toBe(38)
    }
  })

  it('spaces the rays evenly with an exact angle step', () => {
    const rays = sparkRays(4, 0, 26, 12)
    expect(rays).toHaveLength(4)
    const angles = rays.map((ray) => Math.atan2(ray.sin, ray.cos))
    const expected = [-Math.PI / 2, 0, Math.PI / 2, Math.PI]
    angles.forEach((angle, index) => expect(angle).toBeCloseTo(defined(expected[index]), 12))
    for (let index = 1; index < angles.length; index++) {
      expect(defined(angles[index]) - defined(angles[index - 1])).toBeCloseTo((Math.PI * 2) / 4, 12)
    }
    expect(rays.map((ray) => ray.cos)).toEqual([0, 1, 0, -1].map((value) => expect.closeTo(value, 12)))
  })

  it('uses one ray at least and never negative reach', () => {
    expect(sparkRays(0, 1, 26, 12)).toHaveLength(1)
    expect(sparkRays(4, 1, -5, -2).every((ray) => ray.from === 0 && ray.to === 0)).toBe(true)
    expect(sparkRays(4, 2, 26, 12).every((ray) => ray.from === 26)).toBe(true)
  })
})
