/**
 * Whether the one-time feature introduction may be shown to a member
 * (docs/parity.md, "Feature intro on Home"): only a fully set up member (at
 * least one Book in her Library, in any Status) whose account is at least a day
 * old. A missing or unreadable account date fails closed, so a new or unknown
 * account never sees the tips.
 */

/** How old a member's account must be before the tips may show: 24 hours. */
export const FEATURE_INTRO_MIN_ACCOUNT_AGE_MS = 24 * 60 * 60 * 1000

export type FeatureIntroEligibility = {
  /** The auth account's server-side `created_at` (ISO), as carried on `Member`. */
  createdAt: string | null | undefined
  /** The instant to compare against (milliseconds since the epoch); defaults to now. */
  now?: number
  /** Whether her Library has at least one Book, in any Status. */
  hasBooks: boolean
}

export function featureIntroEligible({ createdAt, now = Date.now(), hasBooks }: FeatureIntroEligibility): boolean {
  if (!hasBooks || typeof createdAt !== 'string' || !createdAt.trim()) return false
  const created = Date.parse(createdAt)
  if (!Number.isFinite(created)) return false
  return now - created >= FEATURE_INTRO_MIN_ACCOUNT_AGE_MS
}
