import type { RouterConfig } from '@nuxt/schema'
import { START_LOCATION, type RouteLocationNormalized } from 'vue-router'
import { useNuxtApp, useRouter } from '#imports'
import { bookPageOf } from '~/utils/bookPageKey'
import { isBookPath } from '~/utils/flight'
import { keepPlace, tabPlaces, untilReachable, type HeldPage, type ScrollPlace } from '~/utils/tabPlaces'
import { knownSignedOut, signedOutDestination } from '~/utils/signedOutRoute'

// Where pages open: back/forward restore; tabs and shell pages return to remembered places (utils/tabPlaces.ts,
// written on the way out since scrollBehavior runs after swap). Remembered wins over browser save on non-tab
// Back; pushes open top; waits until reachable and carries `data-moving` from navigation until placed.

/** The document, as `untilReachable` watches it. */
const documentWatch: HeldPage = {
  top: () => window.scrollY,
  scrollTo: (top) => window.scrollTo({ left: 0, top, behavior: 'instant' }),
  maxTop: () => document.documentElement.scrollHeight - document.documentElement.clientHeight,
  onResize(changed) {
    const observer = new ResizeObserver(() => changed())
    observer.observe(document.body)
    return () => observer.disconnect()
  },
  onMember(took) {
    const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
    for (const event of events) window.addEventListener(event, took, { capture: true, passive: true })
    return () => {
      for (const event of events) window.removeEventListener(event, took, { capture: true })
    }
  },
}

/** The navigation whose scroll is on its way; a newer one cancels it. */
let landing: { cancel(): void } | null = null
/** The page that has landed on its place, holding it for a moment against rows that come in after (`keepPlace`). */
let holding: (() => void) | null = null

export default {
  // A known-signed-out device is sent to sign-in by beforeEnter on the first navigation, before Home's
  // chunk loads ahead of auth middleware (docs/perf/bundle.md F1); only when knownSignedOut (no session,
  // offline Library or code in flight). Other starts use the middleware, and Nuxt's own replace still runs it once.
  routes: (routes) => {
    const early = (to: RouteLocationNormalized, from: RouteLocationNormalized) => {
      if (from !== START_LOCATION || typeof window === 'undefined') return
      let storage: Storage
      try {
        storage = window.localStorage
      } catch {
        return
      }
      if (!knownSignedOut(storage)) return
      return signedOutDestination(to, { pending: false, storage })
    }
    return routes.map((route) => ({ ...route, beforeEnter: [early, ...(route.beforeEnter ? [route.beforeEnter].flat() : [])] }))
  },
  // No `history` here: the shared UI base's router.options.ts brings Nuxt's history with Back-dismiss
  // listening before the router, so a Back off another layer passes it by (useBackDismiss). Nuxt merges
  // base first; a second history here would add a second Back listener.
  scrollBehavior(to, from, savedPosition) {
    // Same page (a query or hash change): stay put.
    if (to.path === from.path) return false
    // The same book page, following its entry to another edition (utils/bookPageKey.ts): stays put too.
    if (isBookPath(to.path) && isBookPath(from.path) && bookPageOf(String(to.params.key)) === bookPageOf(String(from.params.key)))
      return false
    const place = () => {
      // A push/replace sets the new entry's `back` to the page it came from; a pop lands on an entry
      // whose `back` is the entry before it, so anything else is Back/Forward (or a first navigation after
      // sign-out) and lands at her remembered place, else the shell's top.
      const pop = from !== START_LOCATION && history.state?.back !== from.fullPath
      return tabPlaces.arrive({ to: to.path, fromShell: from.meta.layout === 'tabs', saved: savedPosition ?? null, pushed: Boolean(to.meta.pushed), pop })
    }
    if (from === START_LOCATION) return place()
    const nuxtApp = useNuxtApp()
    const router = useRouter()
    const current = () => router.currentRoute.value.fullPath === to.fullPath
    landing?.cancel()
    holding?.()
    holding = null
    return new Promise<ScrollPlace | false>((resolve) => {
      let stopWaiting = () => { /* noop */ }
      const self = {
        cancel() {
          stopWaiting()
          land(false)
        },
      }
      // Cleared before the router scrolls, in the same task: nothing can look in between.
      function land(position: ScrollPlace | false) {
        if (landing === self) {
          landing = null
          document.documentElement.removeAttribute('data-moving')
        }
        resolve(position)
      }
      landing = self
      document.documentElement.setAttribute('data-moving', '')

      const scroll = () =>
        requestAnimationFrame(() => {
          void (async () => {
            if (landing !== self || !current()) return land(false)
            const position = place()
            const wait = untilReachable(position, documentWatch)
            stopWaiting = wait.cancel
            const reach = await wait.reached
            // The member scrolled herself meanwhile, or another page took over: no jump.
            const lands = (reach === 'reachable' || reach === 'patience') && current()
            land(lands ? position : false)
            // The router scrolls in the microtask after this; from the frame after that the place is held.
            if (lands && position.top > 0)
              requestAnimationFrame(() => {
                if (landing === null && current()) holding = keepPlace(position, documentWatch)
              })
          })()
        })
      nuxtApp.hooks.hookOnce('page:loading:end', () => {
        const transition = (nuxtApp as { '~transitionPromise'?: Promise<void> })['~transitionPromise']
        if (transition) void transition.then(scroll)
        else scroll()
      })
    })
  },
} satisfies RouterConfig
