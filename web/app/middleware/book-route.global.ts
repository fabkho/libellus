import { useSessionStore } from '~/stores/session'
import { parseBookTarget } from '~/utils/bookSheet'
import { BOOK_ROUTE_HOME, bookRouteOrigin, canHostBookOver } from '~/utils/bookRouteHost'
import { queueBookRoute } from '~/composables/useBookRouteHost'

/**
 * `/book/<key>` has no page of its own: the signed-in route host lands on Home
 * (or the safe page underneath when the history remembers one) and queues the
 * Book sheet for the shell. A valid target keeps the layer address
 * `/book/<key>[?with=]`; an invalid key or unsupported query lands with the
 * missing-Book notice. The signed-out path stays auth middleware's.
 */
export default defineNuxtRouteMiddleware((to, from) => {
  if (!import.meta.client) return
  const path = to.path.length > 1 ? to.path.replace(/\/+$/, '') : to.path
  if (!/^\/book\/[^/]+$/.test(path)) return

  const session = useSessionStore()
  if (session.status !== 'signedIn') return

  const target = parseBookTarget(path, to.query)
  if (target.kind === 'other') return

  const state = window.history.state as { back?: unknown; position?: unknown } | null
  const remembered = bookRouteOrigin(state?.back)
  const stepBack = remembered !== null && typeof state?.position === 'number' && state.position > 0
  const origin = remembered ?? BOOK_ROUTE_HOME

  // An in-app link from the signed-in shell opens over the page the member is on, without a route change.
  if (canHostBookOver(from)) {
    if (target.kind === 'sheet') queueBookRoute({ kind: 'open', href: target.href, key: target.key, withMember: target.withMember, stepBack: false })
    else queueBookRoute({ kind: 'missing', href: to.fullPath, stepBack: false })
    return false
  }

  // Cold load or a page outside the shell: replace this entry with the origin page, then the shell opens the sheet.
  if (target.kind === 'sheet') {
    queueBookRoute({ kind: 'open', href: target.href, key: target.key, withMember: target.withMember, stepBack })
  } else {
    queueBookRoute({ kind: 'missing', href: to.fullPath, stepBack: false })
  }
  return navigateTo(origin, { replace: true })
})
