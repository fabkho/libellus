import type { PushKeys } from '~/data/pushSubscription'
import { notificationsAllowed } from '~/utils/notificationsFlag'

/**
 * Push notifications in the app shell (docs/plans/push-notifications.md §6.2): renews or confirms this device's
 * subscription on start and whenever the app returns to the foreground (never asking for permission), saves a
 * subscription the worker renewed on `pushsubscriptionchange`, follows `libellus:push-open` taps from a notification,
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

  function clearFromRoute(path: string) {
    if (typeof navigator === 'undefined' || !navigator.serviceWorker?.controller) return
    let kinds: string[] = []
    if (path === '/friends/people' || path.startsWith('/friends/people')) kinds = ['follow_request', 'follow_accepted']
    else if (path === '/friends' || path.startsWith('/friends/?')) kinds = ['like']
    else if (path === '/' || path.startsWith('/?')) kinds = ['reading_goal']
    else if (path.startsWith('/together/')) kinds = ['buddy_invite', 'buddy_reply']
    else if (path.startsWith('/notes/')) kinds = ['note_reply']
    if (kinds.length) navigator.serviceWorker.controller.postMessage({ type: 'libellus:push-clear', kinds })
  }

  watch(
    () => session.member?.id,
    (id) => {
      if (!id) return
      void notifications.checkDevice()
      resync()
    },
    { immediate: true },
  )

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') resync()
    })
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) resync()
    })
    window.addEventListener('online', resync)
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
