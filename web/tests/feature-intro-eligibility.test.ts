import { describe, expect, it } from 'vitest'
import { FEATURE_INTRO_MIN_ACCOUNT_AGE_MS, featureIntroEligible } from '@/utils/featureIntro'

/**
 * Feature intro eligibility (docs/parity.md, "Feature intro on Home"): a fully
 * set up member (at least one Book in her Library, in any Status) whose account
 * is at least a day old. Missing or invalid account dates fail closed.
 */

const NOW = Date.parse('2026-12-27T12:00:00Z')
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const ago = (ms: number) => new Date(NOW - ms).toISOString()

describe('feature intro eligibility', () => {
  it('is a day: younger than 24 h is false, 24 h or older is true', () => {
    expect(FEATURE_INTRO_MIN_ACCOUNT_AGE_MS).toBe(DAY)
    expect(featureIntroEligible({ createdAt: ago(DAY - 1), now: NOW, hasBooks: true })).toBe(false)
    expect(featureIntroEligible({ createdAt: ago(DAY), now: NOW, hasBooks: true })).toBe(true)
    expect(featureIntroEligible({ createdAt: ago(DAY + 1), now: NOW, hasBooks: true })).toBe(true)
    expect(featureIntroEligible({ createdAt: ago(30 * DAY), now: NOW, hasBooks: true })).toBe(true)
  })

  it('is false with an empty Library, however old the account is', () => {
    expect(featureIntroEligible({ createdAt: ago(365 * DAY), now: NOW, hasBooks: false })).toBe(false)
  })

  it('fails closed when createdAt is missing or invalid', () => {
    for (const createdAt of [undefined, null, '', '   ', 'not a date', '2026-13-40']) {
      expect(featureIntroEligible({ createdAt, now: NOW, hasBooks: true }), String(createdAt)).toBe(false)
    }
  })

  it('compares against now when given and against the clock otherwise', () => {
    const old = '2020-01-01T00:00:00Z'
    expect(featureIntroEligible({ createdAt: old, hasBooks: true })).toBe(true)
    expect(featureIntroEligible({ createdAt: ago(23 * HOUR), now: NOW, hasBooks: true })).toBe(false)
  })
})
