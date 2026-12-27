import { useAppUpdateStore } from '~/stores/appUpdate'
import { CHECK_INTERVAL_MS, hookServiceWorkerLifecycle } from '~/utils/appUpdate'

/**
 * Looks for a new release of the installed app (stores/appUpdate.ts; docs/parity.md "App update"). It no
 * longer raises anything: an update installs itself and the member can read what changed on a later start in
 * Settings → Version · What's new (composables/useWhatsNew.ts). The owner's decision, 2026-11-18 — the sheet was a dead end he
 * had to press fifty times (docs/proposals/app-update-2026-11-18.md).
 *
 * - at the start of the app (once it is ready),
 * - whenever it comes back to the foreground (`visibilitychange`, and `pageshow` for a page the browser
 *   kept in its back/forward cache): an installed iPhone app resumes without a navigation, which is the
 *   only moment the browser looks for a new worker by itself,
 * - when the connection comes back, and every 30 minutes while it stays open.
 *
 * A worker that installed and waits (`$pwa.needRefresh`) counts at once. Nothing is offered and nothing is
 * drawn: with `skipWaiting` off the worker waits for the page to be replaced, and that happens on a later
 * start, silently. Looking and recovering a lazy chunk that is gone after a deploy
 * (`app:chunkError` → stores/appUpdate.ts recoverFromChunkFailure) is all this plugin does.
 */
export default defineNuxtPlugin({
  name: 'libellus:app-update',
  dependsOn: ['vite-pwa:nuxt:client:plugin'],
  setup(nuxtApp) {
    const store = useAppUpdateStore()
    const router = useRouter()

    // The PWA module reports its registration after it registers; keep it, guarded against a missing
    // payload, and refresh/clear waiting when the controller changes (a waiting worker took over).
    hookServiceWorkerLifecycle(nuxtApp, {
      onRegistered: (registration) => store.setRegistration(registration),
      onActivated: () => store.onControllerChange(),
    })
    const pwa = nuxtApp.$pwa
    if (import.meta.client && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        // A peer can stay on this document across several updates. Rearm the waiting hint
        // without dismissing the PWA client's separate offline-ready state.
        if (pwa?.needRefresh) pwa.needRefresh = false
        store.onControllerChange()
      })
    }
    if (pwa) {
      watch(
        () => pwa.needRefresh,
        (needed) => {
          if (needed) store.markWaiting()
        },
        { immediate: true },
      )
    }

    // A lazy chunk that is gone after a deploy (utils/appUpdate.ts recoverChunkFailure): the app-wide
    // half of the places' own catch (composables/useChunkRecovery.ts), with the same route-pattern location.
    nuxtApp.hook('app:chunkError', ({ error }) => {
      const route = router.currentRoute.value
      const location = route.matched.at(-1)?.path ?? route.path
      void store.recoverFromChunkFailure(error, location)
    })

    // ------------------------------------------------------------------ when to look
    onNuxtReady(() => void store.check())
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void store.check({ foreground: true })
    })
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) void store.check({ foreground: true })
    })
    window.addEventListener('online', () => void store.check({ foreground: true }))
    setInterval(() => {
      if (document.visibilityState === 'visible') void store.check()
    }, CHECK_INTERVAL_MS)
  },
})
