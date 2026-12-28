import { describe, expect, it } from 'vitest'
import { PAGE_REVEAL_MAX_STEPS, revealStep, takePageReveal } from '@/utils/pageReveal'

describe('the first-load page entrance', () => {
  it('spends its one shot on the first caller only', () => {
    expect(takePageReveal()).toBe(true)
    expect(takePageReveal()).toBe(false)
    expect(takePageReveal()).toBe(false)
  })

  it('caps the stagger step at ten, with never a negative step', () => {
    expect(PAGE_REVEAL_MAX_STEPS).toBe(10)
    expect(revealStep(0)).toBe(0)
    expect(revealStep(3)).toBe(3)
    expect(revealStep(10)).toBe(10)
    expect(revealStep(11)).toBe(10)
    expect(revealStep(-1)).toBe(0)
  })
})
