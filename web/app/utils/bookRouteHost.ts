/**
 * Where a direct `/book/<key>` address lands before its Book sheet opens: the
 * page it came from when that is a safe signed-in screen whose history entry is
 * still underneath (reload of an open sheet, or an ordinary in-app link), else
 * Home. Pure so tests can drive the URL and history-state rules.
 */
const NOT_ORIGIN = ['/sign-in', '/sign-up', '/verify', '/share', '/prototype']

/** The pathname of an internal absolute path, without trailing slash (except `/`). */
export function originPathOf(path: string): string {
  const pathname = path.split(/[?#]/, 1)[0] ?? '/'
  return pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
}

/**
 * The origin page a direct Book address may replace to: an internal path from
 * the entries history remembers (`history.state.back`), never another Book
 * layer, a public reading page, an access screen or the share target.
 */
export function bookRouteOrigin(back: unknown): string | null {
  if (typeof back !== 'string' || !back.startsWith('/') || back.startsWith('//')) return null
  const path = originPathOf(back)
  if (!path || path === '/book' || path.startsWith('/book/')) return null
  if (NOT_ORIGIN.includes(path)) return null
  if (/^\/(?:r|f|t)\//.test(path)) return null
  return back
}

/** The full address of Home, the default origin of a direct Book address. */
export const BOOK_ROUTE_HOME = '/'

export type BookRouteLocation = {
  path: string
  query: Record<string, unknown>
}

/** Whether a navigation is the very first one of this document (cold load or reload). */
export function isInitialBookNavigation(from: { matched?: readonly unknown[] }): boolean {
  return !from.matched || from.matched.length === 0
}

/** Whether the page being left can host the Book sheet directly (signed-in shell). */
export function canHostBookOver(from: { meta?: Record<string, unknown>; matched?: readonly unknown[] }): boolean {
  return !isInitialBookNavigation(from) && from.meta?.layout === 'tabs'
}

export type BookRoutePending =
  | { kind: 'open'; href: string; key: string; withMember?: string; stepBack: boolean }
  | { kind: 'missing'; href: string; stepBack: boolean }
