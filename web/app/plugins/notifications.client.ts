import type { PushKeys } from '~/data/pushSubscription'
import { notificationsAllowed } from '~/utils/notificationsFlag'
import { pushKindsForPath } from '~/utils/notificationsRoute'

/**
 * Push notifications in the app shell (docs/plans/push-notifications.md §6.2): renews or confirms this device's
 * subscription on start and whenever the app returns to the foreground (never asking for permission), re-reads the
 * device's permission state when the page returns or the browser reports a permission change (Chrome in the Android
 * TWA updates its delegated permission asynchronously, and Android Settings changes it while the app is paused), saves
 * a subscription the worker renewed on `pushsubscriptionchange`, follows `libellus:push-open` taps from a notification,
 * and tells the worker to close the notifications of the screen the member just opened. Gated by the
 * NUXT_PUBLIC_NOTIFICATIONS rollout flag for the general feature; import push keeps its own path.
 */
export default defineNuxtPlugin(() => {
  const session = useSessionStore()
  const notifications = useNotificationsStore()
  const router = useRouter()
  const config = useRuntimeConfig().public as { notifications?: unknown; shelfOwnerId?: unknown }

  const allowed = computed(() => notificationsAllowed(config.notifications, session.member?.id, config.shelfOwnerId))

  function resync() {
    if (allowed.value && session.member && isOnline()) void notifications.resync()
  }

  function refreshDevice() {
    if (!allowed.value || !session.member) return
    void notifications.checkDevice()
    resync()
  }

  function clearFromRoute(path: string) {
    if (typeof navigator === 'undefined' || !navigator.serviceWorker?.controller) return
    const kinds = pushKindsForPath(path)
    if (kinds.length) navigator.serviceWorker.controller.postMessage({ type: 'libellus:push-clear', kinds })
  }

  watch(
    () => session.member?.id,
    (id) => {
      if (!id) return
      refreshDevice()
    },
    { immediate: true },
  )

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') refreshDevice()
    })
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) refreshDevice()
    })
    window.addEventListener('online', refreshDevice)
  }

  if (typeof navigator !== 'undefined' && typeof navigator.permissions?.query === 'function') {
    navigator.permissions.query({ name: 'notifications' }).then((status) => {
      status.addEventListener('change', refreshDevice)
    }).catch(() => {
      // The browser has no queryable notification permission: foreground checks still run.
    })
  }

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (event) => {
      const data = event.data as { type?: unknown; url?: unknown; subscription?: unknown; oldEndpoint?: unknown } | null
      if (!data || typeof data.type !== 'string') return
      if (data.type === 'libellus:push-open') {
        const path = data.url
        if (typeof path === 'string' && path.startsWith('/') && !path.startsWith('//') && !path.includes('\\')) void router.push(path.slice(0, 200))
        return
      }
      if (data.type === 'libellus:push-resubscribed' && allowed.value) {
        const sub = data.subscription as Partial<PushKeys> | null | undefined
        if (sub && typeof sub.endpoint === 'string' && typeof sub.p256dh === 'string' && typeof sub.auth === 'string') {
          const oldEndpoint = typeof data.oldEndpoint === 'string' ? data.oldEndpoint : null
          void notifications.resubscribed({ endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth }, oldEndpoint)
        }
      }
    })
  }

  router.afterEach((to) => {
    clearFromRoute(to.path)
  })
})
