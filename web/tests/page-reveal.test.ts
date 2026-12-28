import { describe, expect, it } from 'vitest'
import { PAGE_REVEAL_MAX_STEPS, revealStep, takePageReveal } from '@/utils/pageReveal'

describe('the first-load page entrance', () => {
  it('spends its one shot on the first caller only', () => {
    expect(takePageReveal()).toBe(true)
    expect(takePageReveal()).toBe(false)
    expect(takePageReveal()).toBe(false)
  })

  it('caps the stagger step at six, with never a negative step', () => {
    expect(PAGE_REVEAL_MAX_STEPS).toBe(6)
    expect(revealStep(0)).toBe(0)
    expect(revealStep(3)).toBe(3)
    expect(revealStep(6)).toBe(6)
    expect(revealStep(7)).toBe(6)
    expect(revealStep(-1)).toBe(0)
  })
})
