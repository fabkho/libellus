import { isShelfOwner } from './shelfOwner'

/**
 * Rollout of the Notifications settings screen (NUXT_PUBLIC_NOTIFICATIONS, docs/plans/push-notifications.md):
 * `off` (default; the screen and Settings row are hidden), `owner` (only the member named by
 * NUXT_PUBLIC_SHELF_OWNER_ID), or `all` (every signed-in member). Anything unrecognised stays `off`.
 */
export type NotificationsRollout = 'off' | 'owner' | 'all'

export function notificationsRolloutOf(value: unknown): NotificationsRollout {
  return value === 'all' || value === 'owner' ? value : 'off'
}

export function notificationsAllowed(rollout: unknown, memberId: string | null | undefined, ownerId: unknown): boolean {
  const mode = notificationsRolloutOf(rollout)
  if (mode === 'off' || !memberId) return false
  if (mode === 'all') return true
  return isShelfOwner(memberId, ownerId)
}
