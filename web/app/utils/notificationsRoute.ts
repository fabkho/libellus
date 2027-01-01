/** Notification kinds the service worker should clear for an app route (plugins/notifications.client.ts). */
export function pushKindsForPath(path: string): string[] {
  const clean = path.split(/[?#]/, 1)[0] ?? ''
  if (clean === '/friends/people' || clean.startsWith('/friends/people/')) return ['follow_request', 'follow_accepted']
  if (clean === '/friends' || clean === '/friends/') return ['like', 'buddy_invite']
  if (clean === '/') return ['reading_goal']
  if (clean.startsWith('/together/')) return ['buddy_invite', 'buddy_reply']
  if (clean.startsWith('/notes/')) return ['note_reply']
  return []
}
