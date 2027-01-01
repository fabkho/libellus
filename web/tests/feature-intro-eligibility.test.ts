import { describe, expect, it } from 'vitest'
import { FEATURE_INTRO_MIN_ACCOUNT_AGE_MS, featureIntroEligible, nextFeatureIntro } from '@/utils/featureIntro'
import { featureIntroIds, homeFeatureIntroOrder } from '@/copy/featureIntro'
import { notificationsAllowed } from '@/utils/notificationsFlag'

/**
 * Feature intro eligibility and ordering (docs/parity.md, "Feature intros on Home"): a fully
 * set up member (at least one Book in her Library, in any Status) whose account is at least a
 * day old sees Home's intros in release order, one unseen id at a time. Missing or invalid
 * account dates fail closed.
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

describe('the Home intro queue', () => {
  const candidates = [
    { id: 'home-reading-stats-goal-2026-12', eligible: true },
    { id: 'home-customization-2026-12', eligible: true },
    { id: 'friends-page-2026-12', eligible: true },
  ] as const

  it('picks the first eligible unseen intro in release order', () => {
    const seen = new Set<string>()
    expect(nextFeatureIntro(candidates, (id) => seen.has(id))).toBe('home-reading-stats-goal-2026-12')
    seen.add('home-reading-stats-goal-2026-12')
    expect(nextFeatureIntro(candidates, (id) => seen.has(id))).toBe('home-customization-2026-12')
    seen.add('home-customization-2026-12')
    expect(nextFeatureIntro(candidates, (id) => seen.has(id))).toBe('friends-page-2026-12')
    seen.add('friends-page-2026-12')
    expect(nextFeatureIntro(candidates, (id) => seen.has(id))).toBeNull()
  })

  it('keeps an ineligible intro out of the queue without hiding a later eligible one', () => {
    expect(
      nextFeatureIntro(
        [
          { id: 'old', eligible: false },
          { id: 'new', eligible: true },
        ],
        () => false,
      ),
    ).toBe('new')
    expect(nextFeatureIntro(candidates.map((candidate) => ({ ...candidate, eligible: false })), () => false)).toBeNull()
  })
})

describe('the Notifications intro gate', () => {
  const baseEligible = featureIntroEligible({ createdAt: ago(2 * DAY), now: NOW, hasBooks: true })
  const candidates = (memberId: string | null, rollout: unknown, ownerId = 'owner', base = baseEligible) =>
    homeFeatureIntroOrder.map((id) => ({
      id,
      eligible: id === featureIntroIds.notifications ? base && notificationsAllowed(rollout, memberId, ownerId) : true,
    }))

  it('queues the notifications intro after friends', () => {
    expect(featureIntroIds.notifications).toBe('notifications-2027-01')
    const order = [...homeFeatureIntroOrder]
    expect(order.indexOf(featureIntroIds.notifications)).toBe(order.indexOf(featureIntroIds.friendsPage) + 1)
  })

  it('allows it only when the base eligibility and the rollout both allow the member', () => {
    expect(notificationsAllowed('all', 'member', 'owner')).toBe(true)
    expect(notificationsAllowed('off', 'member', 'owner')).toBe(false)
    expect(notificationsAllowed('owner', 'member', 'owner')).toBe(false)
    expect(notificationsAllowed('owner', 'owner', 'owner')).toBe(true)
    expect(notificationsAllowed('all', null, 'owner')).toBe(false)

    const notifications = (list: ReturnType<typeof candidates>) =>
      list.find((candidate) => candidate.id === featureIntroIds.notifications)?.eligible
    expect(notifications(candidates('member', 'all'))).toBe(true)
    expect(notifications(candidates('member', 'off'))).toBe(false)
    expect(notifications(candidates('member', 'owner'))).toBe(false)
    expect(notifications(candidates('owner', 'owner'))).toBe(true)
    expect(notifications(candidates('member', 'all', 'owner', false))).toBe(false)
  })

  it('waits after seen intros and is skipped when the rollout does not allow the member', () => {
    const earlierSeen = new Set<string>([
      featureIntroIds.homeReadingStatsGoal,
      featureIntroIds.homeCustomization,
      featureIntroIds.friendsPage,
    ])
    const seen = (id: string) => earlierSeen.has(id)
    expect(nextFeatureIntro(candidates('member', 'all'), seen)).toBe(featureIntroIds.notifications)
    expect(nextFeatureIntro(candidates('member', 'off'), seen)).toBeNull()
    // An eligible earlier intro still comes first.
    const noneSeen = () => false
    expect(nextFeatureIntro(candidates('member', 'all'), noneSeen)).toBe(featureIntroIds.homeReadingStatsGoal)
  })
})
