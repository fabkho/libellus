// Web Push in the service worker (docs/plans/push-notifications.md §6.2): social and daily-goal messages plus the
// import job's "Import done". Every push shows a notification (iOS revokes the subscription otherwise); one
// notification per thread, since WebKit ignores `tag` (older ones closed by hand, count carried where it is the
// same news). Taps focus or open an own-origin path; only same-origin paths are ever opened.
;(function (scope) {
  'use strict'

  const FALLBACK_TITLE = 'BetterReads'
  const IMPORT_URL = '/import'
  const FALLBACK_TAG = 'import-job'
  const ICON = '/icon-192.png'
  const BADGE = '/icon-monochrome-512.png'
  const OPEN_MESSAGE = 'libellus:push-open'
  const SHOWN_MESSAGE = 'libellus:push-shown'
  const CLEAR_MESSAGE = 'libellus:push-clear'
  const RESUBSCRIBED_MESSAGE = 'libellus:push-resubscribed'
  const LIST_WAIT_MS = 2000

  /** Same-origin app path only; anything else falls back. */
  function ownPath(value, fallback) {
    if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return fallback
    for (let index = 0; index < value.length; index++) {
      const code = value.charCodeAt(index)
      if (code < 32 || code === 127) return fallback
    }
    return value.slice(0, 200)
  }

  function text(value, max) {
    return typeof value === 'string' ? value.slice(0, max) : ''
  }

  function kindFallback(kind) {
    if (kind === 'follow_request' || kind === 'follow_accepted') return '/friends/people'
    if (kind === 'like' || kind === 'buddy_invite' || kind === 'buddy_reply') return '/friends'
    if (kind === 'reading_goal' || kind === 'note_reply') return '/'
    return IMPORT_URL
  }

  /** The checked message from a push or notification; `undefined` when unreadable or empty. */
  function readMessage(raw) {
    if (raw && typeof raw === 'object') return raw
    if (typeof raw === 'string') {
      try {
        const parsed = JSON.parse(raw)
        return parsed && typeof parsed === 'object' ? parsed : null
      } catch {
        return null
      }
    }
    return null
  }

  function notificationFromPush(raw) {
    const data = readMessage(raw) || {}
    const kind = text(data.kind, 40)
    const fallback = kind ? kindFallback(kind) : IMPORT_URL
    const url = ownPath(data.url, fallback)
    const tag = text(data.tag, 40) || (kind || FALLBACK_TAG)
    return {
      title: text(data.title, 100) || FALLBACK_TITLE,
      options: {
        body: text(data.body, 200),
        icon: ICON,
        badge: BADGE,
        tag,
        lang: data.lang === 'de' ? 'de' : 'en',
        data: { url, thread: tag, kind, count: 1 },
      },
    }
  }

  function threadOfNotification(notification) {
    const data = notification && notification.data
    if (data && typeof data.thread === 'string' && data.thread) return data.thread
    return text(notification && notification.tag, 40) || FALLBACK_TAG
  }

  function notificationsOfThread(notifications, thread) {
    return (notifications || []).filter((one) => threadOfNotification(one) === thread)
  }

  const COUNTED = {
    follow_request: { en: 'new follow requests', de: 'neue Anfragen' },
    like: { en: 'new likes', de: 'neue Likes' },
    note_reply: { en: 'new replies', de: 'neue Antworten' },
    buddy_reply: { en: 'new replies', de: 'neue Antworten' },
  }

  function countedTitle(kind, count, lang) {
    const words = COUNTED[kind]
    if (!words || count <= 1) return null
    return `${count} ${words[lang === 'de' ? 'de' : 'en']}`
  }

  function countIn(notification) {
    const value = notification && notification.data && Number(notification.data.count)
    return Number.isFinite(value) && value > 0 ? value : 1
  }

  function within(promise, fallback) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(fallback), LIST_WAIT_MS)
      promise.then(
        (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        () => {
          clearTimeout(timer)
          resolve(fallback)
        },
      )
    })
  }

  function shownOfThread(thread) {
    const registration = scope.registration
    if (!registration || typeof registration.getNotifications !== 'function') return Promise.resolve([])
    let list
    try {
      list = registration.getNotifications()
    } catch {
      return Promise.resolve([])
    }
    if (!list || typeof list.then !== 'function') return Promise.resolve(notificationsOfThread(list, thread))
    return within(
      list.then((shown) => notificationsOfThread(shown, thread)),
      [],
    )
  }

  function closeQuietly(notification) {
    try {
      notification.close()
    } catch {
      // Old WebKit: nothing to close.
    }
  }

  function closeThread(thread) {
    return shownOfThread(thread).then((shown) => {
      shown.forEach(closeQuietly)
    })
  }

  function tellWindows(message) {
    if (!scope.clients || typeof scope.clients.matchAll !== 'function') return Promise.resolve()
    let list
    try {
      list = scope.clients.matchAll({ type: 'window', includeUncontrolled: true })
    } catch {
      return Promise.resolve()
    }
    return Promise.resolve(list)
      .then((clients) => {
        ;(clients || []).forEach((client) => {
          try {
            if (typeof client.postMessage === 'function') client.postMessage(message)
          } catch {
            // A window on its way out.
          }
        })
      })
      .catch(() => undefined)
  }

  scope.libellusPush = {
    notificationFromPush,
    ownPath,
    threadOfNotification,
    notificationsOfThread,
    countedTitle,
    LIST_WAIT_MS,
    OPEN_MESSAGE,
    SHOWN_MESSAGE,
    CLEAR_MESSAGE,
    RESUBSCRIBED_MESSAGE,
  }

  if (!scope.registration || typeof scope.addEventListener !== 'function') return

  const threadQueues = new Map()
  /** One push at a time per thread, so two quick pushes cannot both count the same old notification. */
  function onThread(thread, work) {
    const previous = threadQueues.get(thread) ?? Promise.resolve()
    const next = previous.then(work, work)
    const settled = next.catch(() => undefined).finally(() => {
      if (threadQueues.get(thread) === settled) threadQueues.delete(thread)
    })
    threadQueues.set(thread, settled)
    return next
  }

  /** Shows one notification; if the full options are refused (WebKit), retries with the minimal iOS-safe options. */
  async function showPush(registration, title, options) {
    try {
      await registration.showNotification(title, options)
    } catch {
      await registration.showNotification(title, {
        body: text(options.body, 200),
        tag: text(options.tag, 40),
        lang: options.lang === 'de' ? 'de' : 'en',
        data: options.data && typeof options.data === 'object' ? options.data : {},
      })
    }
  }

  scope.addEventListener('push', (event) => {
    let raw = null
    if (event.data) {
      try {
        raw = event.data.json()
      } catch {
        try {
          raw = event.data.text()
        } catch {
          raw = null
        }
      }
    }
    const n = notificationFromPush(raw)
    const thread = n.options.data.thread
    const kind = n.options.data.kind
    event.waitUntil(
      onThread(thread, () =>
        shownOfThread(thread)
          .then((shown) => {
            const same = shown.filter((one) => text(one.data && one.data.kind, 40) === kind)
            const before = same.reduce((most, one) => Math.max(most, countIn(one)), 0)
            shown.forEach(closeQuietly)
            n.options.data.count = before + 1
            const title = countedTitle(kind, before + 1, n.options.lang) || n.title
            return showPush(scope.registration, title, n.options)
          })
          .then(() => tellWindows({ type: SHOWN_MESSAGE, thread })),
      ),
    )
  })

  scope.addEventListener('notificationclick', (event) => {
    event.notification.close()
    const data = event.notification.data || {}
    const kind = text(data.kind, 40)
    const path = ownPath(data.url, kind ? kindFallback(kind) : IMPORT_URL)
    const resolved = new URL(path, scope.location.origin)
    const target = resolved.origin === scope.location.origin ? resolved.href : new URL(IMPORT_URL, scope.location.origin).href
    const thread = threadOfNotification(event.notification)
    event.waitUntil(
      Promise.all([
        closeThread(thread),
        scope.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (windows) => {
          for (const client of windows || []) {
            if (new URL(client.url).origin !== scope.location.origin) continue
            try {
              await client.focus()
              if (client.navigate && client.url !== target) {
                const navigated = await client.navigate(target)
                if (navigated === null) {
                  await scope.clients.openWindow(target)
                  return
                }
              }
              if (typeof client.postMessage === 'function') client.postMessage({ type: OPEN_MESSAGE, url: path })
              return
            } catch {
              // This window is gone or would not move: the next one, else a new one.
            }
          }
          await scope.clients.openWindow(target)
        }),
      ]),
    )
  })

  /** The app read a screen / thread: close its notifications (iOS WebKit keeps one per push). */
  scope.addEventListener('message', (event) => {
    const data = event.data
    if (!data || data.type !== CLEAR_MESSAGE) return
    const work = []
    if (Array.isArray(data.threads)) {
      for (const thread of data.threads) if (typeof thread === 'string' && thread) work.push(closeThread(thread))
    }
    if (data.all && typeof scope.registration.getNotifications === 'function') {
      work.push(
        Promise.resolve(scope.registration.getNotifications())
          .then((shown) => (shown || []).forEach(closeQuietly))
          .catch(() => undefined),
      )
    }
    if (Array.isArray(data.kinds) && data.kinds.length && typeof scope.registration.getNotifications === 'function') {
      work.push(
        Promise.resolve(scope.registration.getNotifications())
          .then((shown) => {
            ;(shown || []).forEach((one) => {
              if (data.kinds.includes(one.data && one.data.kind)) closeQuietly(one)
            })
          })
          .catch(() => undefined),
      )
    }
    if (work.length && typeof event.waitUntil === 'function') event.waitUntil(Promise.all(work))
  })

  /** The browser rotated the subscription: renew it with the same key and tell an open window so it can save it. */
  scope.addEventListener('pushsubscriptionchange', (event) => {
    const old = event.oldSubscription
    const key = old && old.options && old.options.applicationServerKey
    if (!key || !scope.registration.pushManager) return
    event.waitUntil(
      scope.registration.pushManager
        .subscribe({ userVisibleOnly: true, applicationServerKey: key })
        .then((subscription) => {
          const json = subscription.toJSON ? subscription.toJSON() : null
          if (!json || !json.endpoint || !json.keys) return
          return tellWindows({
            type: RESUBSCRIBED_MESSAGE,
            ...(typeof old.endpoint === 'string' && old.endpoint ? { oldEndpoint: old.endpoint } : {}),
            subscription: { endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth },
          })
        })
        .catch(() => undefined),
    )
  })
})(self)
