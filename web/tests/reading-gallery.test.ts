import { describe, expect, it } from 'vitest'
import { galleryOffset, releaseStep, unfold } from '@/utils/readingGallery'

describe('Currently reading gallery', () => {
  it('shares one open card, even when a direct tap is reversed or interrupted', () => {
    const halfway = unfold([1, 0, 0], 2, 0.5)
    expect(halfway).toEqual([0.5, 0, 0.5])
    expect(unfold(halfway, 0, 0)).toEqual(halfway)
    expect(unfold(halfway, 0, 1)).toEqual([1, 0, 0])
    expect(unfold(halfway, 1, 0.5)).toEqual([0.25, 0.5, 0.25])
  })

  it('keeps the previous jacket just to the left of the first only when looping', () => {
    expect(galleryOffset(5, 0, 6, false)).toBe(5)
    expect(galleryOffset(5, 0, 6, true)).toBe(-1)
    expect(galleryOffset(0, 5.75, 6, true)).toBe(0.25)
    expect(galleryOffset(2, -0.75, 3, true)).toBe(-0.25)
  })

  it('commits one book for a long pull or short flick, not for jitter or a reversal', () => {
    expect(releaseStep(150, 200, 0)).toBe(1)
    expect(releaseStep(-25, 200, -2)).toBe(-1)
    expect(releaseStep(-500, 200, -5)).toBe(-1)
    expect(releaseStep(10, 200, 5)).toBe(0)
    expect(releaseStep(95, 200, -3)).toBe(0)
  })
})
