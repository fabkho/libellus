import { defineStore } from 'pinia'
import {
  createNotifications,
  deviceTimezone,
  DEFAULT_NOTIFICATION_PREFS,
  NOTIFICATION_CATEGORIES,
  validatePrefsPatch,
  type NotificationCategory,
  type NotificationPrefs,
  type NotificationPrefsError,
  type NotificationPrefsPatch,
} from '~/data/notifications'
import {
  browserEnvironment,
  browserPort,
  devicePushState,
  clearShownNotifications,
  disablePush,
  enableDevicePush,
  pushSupport,
  readDeviceEndpoint,
  resyncDevicePush,
  saveDeviceSubscription,
  writeDeviceEndpoint,
  type DevicePushState,
  type PushKeys,
  type PushPort,
  type PushSupport,
} from '~/data/pushSubscription'
import { useLocaleStore } from '~/stores/locale'
import { useSessionStore } from '~/stores/session'

/**
 * Push notifications on this device and the member's choices (stores/notifications.ts, data/notifications.ts).
 *
 * - Preferences are per member (seven categories, reminder time, quiet hours, timezone), loaded on the Notifications
 *   screen and written one change at a time; everything is refused offline. A member with no row yet (an
 *   import-only subscriber) sees defaults but must opt in explicitly: enabling this device from the screen or
 *   turning "All notifications" on creates the row with all sensible categories on.
 * - Permission is only ever requested from the member's tap on "Enable notifications on this device" (iOS needs
 *   the gesture); page loads and resyncs never prompt.
 * - The device remembers per member which endpoint it turned on (`libellus.push-device.<member>`): another member
 *   signing in on the same browser starts off; sign-out clears and deletes it.
 */
export const useNotificationsStore = defineStore('notifications', () => {
  const backend = useBackend()
  const session = useSessionStore()
  const language = useLocaleStore()
  const online = useOnline()
  const publicKey = String((useRuntimeConfig().public as { vapidPublicKey?: unknown }).vapidPublicKey ?? '').trim()
  const repository = backend ? createNotifications(backend, { online: () => online.value }) : null

  const prefs = ref<NotificationPrefs | null>(null)
  const loading = ref(false)
  const loadError = ref<NotificationPrefsError | null>(null)
  const saving = ref(false)
  const saveError = ref<NotificationPrefsError | null>(null)
  const support = ref<PushSupport>('unsupported')
  const device = ref<DevicePushState>('off')
  const deviceBusy = ref(false)
  const deviceProblem = ref<'failed' | 'offline' | null>(null)
  const said = ref<'on' | 'off' | null>(null)
  const owner = ref<string | null>(null)
  let port: PushPort | null = null
  let deviceQueue: Promise<unknown> = Promise.resolve()
  /** Device subscribe/resync/disable/renew run one after the other, so a background resync cannot undo a disable. */
  function serialize<T>(work: () => Promise<T>): Promise<T> {
    const next = deviceQueue.then(work, work)
    deviceQueue = next.catch(() => undefined)
    return next
  }

  const storage = () => (typeof window === 'undefined' ? null : window.localStorage)
  const effective = computed(() => prefs.value ?? DEFAULT_NOTIFICATION_PREFS)
  const configured = computed(() => prefs.value?.configured === true)
  const allOn = computed(() => configured.value && NOTIFICATION_CATEGORIES.every((key) => prefs.value?.[key] === true))

  function reset() {
    owner.value = session.member?.id ?? null
    prefs.value = null
    loading.value = false
    loadError.value = null
    saving.value = false
    saveError.value = null
    support.value = 'unsupported'
    device.value = 'off'
    deviceBusy.value = false
    deviceProblem.value = null
    said.value = null
    port = null
  }

  async function checkDeviceNow() {
    if (typeof window === 'undefined') return
    if (!publicKey) {
      support.value = 'unsupported'
      device.value = 'unconfigured'
      port = null
      return
    }
    support.value = pushSupport(browserEnvironment())
    if (support.value !== 'ready') {
      port = null
      device.value = support.value === 'install' ? 'install' : 'unsupported'
      return
    }
    port = browserPort()
    if (!port) {
      support.value = 'unsupported'
      device.value = 'unsupported'
      return
    }
    const member = session.member?.id ?? null
    const found = await devicePushState(port, { publicKey, support: support.value, memberId: member, storage: storage() })
    if (member === (session.member?.id ?? null)) device.value = found
  }

  /** Queued with the device operations so a check cannot overwrite a newer resync/blocked state. */
  function checkDevice() {
    return serialize(() => checkDeviceNow())
  }

  async function load(force = false) {
    const member = session.member?.id
    if (!member || !repository) {
      if (!member) prefs.value = null
      return
    }
    if (loading.value && !force) return
    loading.value = true
    loadError.value = null
    const result = await repository.prefs()
    if (member !== session.member?.id) return
    loading.value = false
    if (!result.ok) {
      loadError.value = result.error
      return
    }
    prefs.value = result.data
  }

  async function refresh() {
    await Promise.all([load(true), checkDevice()])
  }

  /** Starts the browser's permission prompt synchronously inside the tap handler (iOS needs the user gesture). */
  function gesturePermission(): NotificationPermission | Promise<NotificationPermission> | null {
    if (typeof window === 'undefined' || deviceBusy.value || !backend || !repository || !online.value) return null
    if (!session.member?.id) return null
    if (!port) {
      if (!publicKey || pushSupport(browserEnvironment()) !== 'ready') return null
      port = browserPort()
      if (!port) return null
    }
    if (port.permission() !== 'default') return port.permission()
    return port.requestPermission()
  }

  async function enableDeviceWork(permission?: NotificationPermission | Promise<NotificationPermission> | null) {
    if (deviceBusy.value || !backend || !repository) return
    if (!online.value) {
      deviceProblem.value = 'offline'
      return
    }
    if (!port) await checkDeviceNow()
    if (!port) return
    const member = session.member?.id
    if (!member) return
    deviceBusy.value = true
    deviceProblem.value = null
    try {
      const { result, endpoint } = await enableDevicePush(backend, port, { publicKey, locale: language.current, permission: permission ?? undefined })
      if (result === 'on' && endpoint) {
        writeDeviceEndpoint(storage(), member, endpoint)
        device.value = 'on'
        said.value = 'on'
        const timezone = deviceTimezone()
        if (!prefs.value?.configured || (timezone && prefs.value.timezone !== timezone)) {
          const patch: NotificationPrefsPatch = timezone ? { timezone } : {}
          const saved = await repository.save(patch)
          if (member === session.member?.id) {
            if (saved.ok) prefs.value = saved.data
            else saveError.value = saved.error
          }
        }
      } else if (result === 'blocked') {
        device.value = 'blocked'
      } else if (result === 'offline') {
        deviceProblem.value = 'offline'
      } else if (result === 'failed' || result === 'unavailable') {
        deviceProblem.value = 'failed'
      }
    } finally {
      deviceBusy.value = false
    }
  }

  function enableDevice() {
    if (deviceBusy.value) return Promise.resolve()
    const permission = gesturePermission()
    return serialize(() => enableDeviceWork(permission))
  }

  async function disableDeviceWork() {
    if (deviceBusy.value || !backend) return
    if (!online.value) {
      deviceProblem.value = 'offline'
      return
    }
    if (!port) await checkDeviceNow()
    const member = session.member?.id
    const remembered = member ? readDeviceEndpoint(storage(), member) : null
    deviceBusy.value = true
    deviceProblem.value = null
    try {
      const ok = port ? await disablePush(backend, port, remembered) : false
      if (!ok) {
        deviceProblem.value = 'failed'
        return
      }
      if (member) writeDeviceEndpoint(storage(), member, null)
      device.value = 'off'
      said.value = 'off'
      clearShownNotifications()
    } finally {
      deviceBusy.value = false
    }
  }

  function disableDevice() {
    return serialize(() => disableDeviceWork())
  }

  async function toggleCategory(key: NotificationCategory, value: boolean): Promise<boolean> {
    if (saving.value || !repository || !online.value || !configured.value) return false
    const member = session.member?.id
    saving.value = true
    saveError.value = null
    const result = await repository.save({ [key]: value })
    if (member !== session.member?.id) return false
    saving.value = false
    if (!result.ok) {
      saveError.value = result.error
      return false
    }
    prefs.value = result.data
    return true
  }

  async function setAll(on: boolean): Promise<boolean> {
    if (saving.value || !repository || !online.value) return false
    if (!configured.value && !on) return true
    const member = session.member?.id
    const patch: NotificationPrefsPatch = {}
    for (const key of NOTIFICATION_CATEGORIES) patch[key] = on
    const timezone = deviceTimezone()
    if (on && !configured.value && timezone) patch.timezone = timezone
    saving.value = true
    saveError.value = null
    const result = await repository.save(patch)
    if (member !== session.member?.id) return false
    saving.value = false
    if (!result.ok) {
      saveError.value = result.error
      return false
    }
    prefs.value = result.data
    return true
  }

  async function saveGoalReminder(settings: { time: string; quietStart: string; quietEnd: string }): Promise<boolean> {
    if (saving.value || !repository || !online.value) return false
    const patch: NotificationPrefsPatch = {
      goal_reminder_time: settings.time,
      quiet_start: settings.quietStart,
      quiet_end: settings.quietEnd,
    }
    const invalid = validatePrefsPatch(patch, effective.value)
    if (invalid) {
      saveError.value = invalid
      return false
    }
    const timezone = deviceTimezone()
    if (timezone) patch.timezone = timezone
    const member = session.member?.id
    saving.value = true
    saveError.value = null
    const result = await repository.save(patch)
    if (member !== session.member?.id) return false
    saving.value = false
    if (!result.ok) {
      saveError.value = result.error
      return false
    }
    prefs.value = result.data
    return true
  }

  async function resyncWork() {
    const member = session.member?.id
    if (!member || !backend || !repository || !online.value || !publicKey) return
    const found = pushSupport(browserEnvironment())
    if (found !== 'ready') return
    await checkDeviceNow()
    const workerPort = port
    if (!workerPort) return
    const result = await resyncDevicePush(backend, workerPort, {
      publicKey,
      locale: language.current,
      memberId: member,
      storage: storage(),
    })
    if (member !== session.member?.id) return
    if (result === 'on') device.value = 'on'
    else if (result === 'blocked') device.value = 'blocked'
    else if (result === 'off') device.value = 'off'
    const timezone = deviceTimezone()
    if (timezone) await repository.saveTimezone(timezone)
  }

  function resync() {
    return serialize(() => resyncWork())
  }

  async function resubscribedWork(keys: PushKeys, oldEndpoint?: string | null): Promise<boolean> {
    const member = session.member?.id
    if (!member || !backend || !repository || !online.value) return false
    const remembered = readDeviceEndpoint(storage(), member)
    if (!remembered) return false
    if (!oldEndpoint ? remembered !== keys.endpoint : remembered !== oldEndpoint && remembered !== keys.endpoint) return false
    const ok = await saveDeviceSubscription(backend, keys, {
      locale: language.current,
      memberId: member,
      storage: storage(),
    })
    if (ok && member === session.member?.id) device.value = 'on'
    return ok
  }

  function resubscribed(keys: PushKeys, oldEndpoint?: string | null) {
    return serialize(() => resubscribedWork(keys, oldEndpoint))
  }

  watch(
    () => session.member?.id,
    () => {
      reset()
      if (session.member?.id) void checkDevice()
    },
  )

  return {
    prefs,
    effective,
    configured,
    allOn,
    loading,
    loadError,
    saving,
    saveError,
    support,
    device,
    deviceBusy,
    deviceProblem,
    said,
    categories: NOTIFICATION_CATEGORIES,
    load,
    refresh,
    checkDevice,
    enableDevice,
    disableDevice,
    toggleCategory,
    setAll,
    saveGoalReminder,
    resync,
    resubscribed,
    clearDeviceProblem: () => (deviceProblem.value = null),
  }
})
