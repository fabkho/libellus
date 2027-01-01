import { createPinia, setActivePinia } from 'pinia'
import { computed, reactive, ref, watch } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readDeviceEndpoint, type PushEnvironment, type PushKeys, type PushPort } from '@/data/pushSubscription'
import { deviceTimezone } from '@/data/notifications'

/**
 * stores/notifications.ts with the browser and the database RPCs stood in: the page load asks nothing, a tap enables
 * and creates the opt-in defaults, categories patch individually, the master switch and reminder times validate,
 * offline refuses writes, disable removes the device, resync only resumes a remembered device, and a worker's
 * renewed subscription is saved. The RPCs themselves are tested against the stack in notifications.test.ts.
 */

const KEY = 'BLNU2HLFzBoPIM5lorRHGIBkthRYbR6nOlCx6wCKiMx-vhl-igE9WOuu907g0EaDBDAmRsAa0gvBr_un3DPnRkc'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
const KEYS: PushKeys = { endpoint: 'https://push.example.test/phone', p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) }

const session = reactive({ member: { id: 'ada' } as { id: string } | null })
const online = ref(true)
const device = { items: new Map<string, string>() }
const storage = {
  getItem: (key: string) => device.items.get(key) ?? null,
  setItem: (key: string, value: string) => void device.items.set(key, value),
  removeItem: (key: string) => void device.items.delete(key),
}
const locale = { current: 'en' as 'en' | 'de' }

vi.mock('~/stores/session', () => ({ useSessionStore: () => session }))
vi.mock('~/stores/locale', () => ({ useLocaleStore: () => locale }))
vi.mock('~/composables/useOnline', () => ({ useOnline: () => online, isOnline: () => online.value }))

let environment: PushEnvironment
let port: PushPort | null
const rpc = vi.fn(async (name: string, _args: Record<string, unknown> = {}) => ({ data: null, error: null, status: 204 }))
vi.mock('@/data/pushSubscription', async (original) => ({
  ...(await original<typeof import('@/data/pushSubscription')>()),
  browserEnvironment: () => environment,
  browserPort: () => port,
}))
vi.mock('~/data/pushSubscription', async (original) => ({
  ...(await original<typeof import('~/data/pushSubscription')>()),
  browserEnvironment: () => environment,
  browserPort: () => port,
}))

type PrefsJson = Record<string, unknown>
const basePrefs = (over: Partial<PrefsJson> = {}): PrefsJson => ({
  configured: true,
  follow_requests: true,
  follow_accepted: true,
  likes: true,
  note_replies: true,
  buddy_invites: true,
  buddy_replies: true,
  reading_goal: true,
  goal_reminder_time: '19:00',
  quiet_start: '21:00',
  quiet_end: '08:00',
  timezone: 'Europe/Berlin',
  has_daily_goal: true,
  updated_at: '2026-12-28T00:00:00Z',
  ...over,
})

function stand(
  answer: NotificationPermission = 'granted',
  start: NotificationPermission = 'granted',
  held: PushKeys | null = KEYS,
) {
  const log = { asked: 0, subscribed: 0, unsubscribed: 0 }
  const state = { permission: start, held }
  port = {
    permission: () => state.permission,
    requestPermission: async () => {
      log.asked++
      if (state.permission === 'default') state.permission = answer
      return state.permission
    },
    subscription: async () => state.held,
    subscribe: async () => {
      log.subscribed++
      state.held = { ...KEYS, endpoint: `https://push.example.test/new-${log.subscribed}` }
      return state.held
    },
    unsubscribe: async () => {
      log.unsubscribed++
      const gone = state.held?.endpoint ?? null
      state.held = null
      return gone
    },
  }
  return { log, state }
}

function rpcWorld(initial: PrefsJson = basePrefs()) {
  let prefs = { ...initial }
  rpc.mockImplementation(async (name: string, args: Record<string, unknown> = {}) => {
    if (name === 'get_notification_prefs') return { data: { ...prefs }, error: null, status: 200 }
    if (name === 'set_notification_prefs') {
      const next = { ...prefs, configured: true, updated_at: '2026-12-28T00:00:00Z' }
      for (const key of ['follow_requests', 'follow_accepted', 'likes', 'note_replies', 'buddy_invites', 'buddy_replies', 'reading_goal']) {
        if (typeof args[`p_${key}`] === 'boolean') next[key] = args[`p_${key}`]
      }
      if (typeof args.p_goal_reminder_time === 'string') next.goal_reminder_time = args.p_goal_reminder_time
      if (typeof args.p_quiet_start === 'string') next.quiet_start = args.p_quiet_start
      if (typeof args.p_quiet_end === 'string') next.quiet_end = args.p_quiet_end
      if (typeof args.p_timezone === 'string') next.timezone = args.p_timezone
      prefs = next
      return { data: { ...prefs }, error: null, status: 200 }
    }
    if (name === 'save_push_timezone') return { data: Boolean(prefs.configured), error: null, status: 200 }
    if (name === 'enable_push_general') return { data: true, error: null, status: 200 }
    return { data: null, error: null, status: 204 }
  })
  return { get prefs() { return prefs } }
}

async function store(over: { key?: string } = {}) {
  environment = { userAgent: 'Chrome', serviceWorker: true, pushManager: true, notification: true }
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('useBackend', () => ({ rpc }))
  vi.stubGlobal('useOnline', () => online)
  vi.stubGlobal('useRuntimeConfig', () => ({ public: { vapidPublicKey: over.key ?? KEY } }))
  vi.stubGlobal('window', { localStorage: storage })
  session.member = { id: 'ada' }
  setActivePinia(createPinia())
  const { useNotificationsStore } = await import('~/stores/notifications')
  return useNotificationsStore()
}

function pushCalls(name: string) {
  return rpc.mock.calls.filter(([called]) => called === name)
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  rpc.mockReset()
  device.items.clear()
  port = null
  online.value = true
  locale.current = 'en'
})

describe('opening the screen', () => {
  it('loads preferences and this device without asking for permission or creating an opt-in', async () => {
    const world = rpcWorld(basePrefs({ configured: false, timezone: null }))
    stand('granted', 'default', null)
    const s = await store()
    await s.refresh()
    expect(pushCalls('get_notification_prefs')).toHaveLength(1)
    expect(s.configured).toBe(false)
    expect(s.prefs?.has_daily_goal).toBe(true)
    expect(s.device).toBe('off')
    expect(s.allOn).toBe(false)
    expect(rpc.mock.calls.some(([name]) => name === 'set_notification_prefs')).toBe(false)
    expect((port as PushPort).permission()).toBe('default')
    void world
  })

  it('an iPhone Safari tab is told to install first; a missing key is unconfigured; no RPC is asked for push state', async () => {
    rpcWorld()
    stand('granted')
    const s = await store()
    environment = { userAgent: IPHONE, platform: 'iPhone', maxTouchPoints: 5, serviceWorker: false, pushManager: false, notification: false }
    await s.refresh()
    expect(s.device).toBe('install')
    const keyless = await store({ key: '' })
    await keyless.refresh()
    expect(keyless.device).toBe('unconfigured')
    expect(rpc.mock.calls.some(([name]) => name === 'save_push_subscription')).toBe(false)
  })

  it('offline reading reports offline and writes are refused before anything is sent', async () => {
    rpcWorld()
    stand()
    const s = await store()
    online.value = false
    await s.refresh()
    expect(s.loadError).toBe('offline')
    expect(await s.toggleCategory('likes', false)).toBe(false)
    expect(await s.setAll(false)).toBe(false)
    await s.enableDevice()
    expect(s.deviceProblem).toBe('offline')
    expect(rpc).not.toHaveBeenCalled()
  })
})

describe('this device', () => {
  it('enabling asks on the tap, saves the subscription, remembers the endpoint and creates the defaults opt-in', async () => {
    const world = rpcWorld(basePrefs({ configured: false, timezone: null, has_daily_goal: false }))
    const browser = stand('granted', 'default', null)
    const s = await store()
    await s.refresh()
    expect(s.device).toBe('off')
    const tz = deviceTimezone()
    await s.enableDevice()
    expect(browser.log).toEqual({ asked: 1, subscribed: 1, unsubscribed: 0 })
    expect(pushCalls('save_push_subscription')).toHaveLength(1)
    expect(device.items.get('libellus.push-device.ada')).toBe('https://push.example.test/new-1')
    expect(s.device).toBe('on')
    expect(s.said).toBe('on')
    expect(s.configured).toBe(true)
    const saved = pushCalls('set_notification_prefs')
    expect(saved).toHaveLength(1)
    expect(saved[0]?.[1]).toMatchObject({ p_timezone: tz })
    expect(world.prefs.likes).toBe(true)
  })

  it('asks permission synchronously inside the tap before serializing or awaiting port setup', async () => {
    rpcWorld(basePrefs({ configured: true, timezone: 'Europe/Berlin' }))
    const browser = stand('granted', 'default', null)
    const s = await store()
    const pending = s.enableDevice()
    expect(browser.log.asked).toBe(1)
    await pending
    expect(browser.log.asked).toBe(1)
    expect(browser.log.subscribed).toBe(1)
  })

  it('a tap while a device operation is busy returns without queueing a later permission request', async () => {
    rpcWorld(basePrefs({ configured: true, timezone: 'Europe/Berlin' }))
    stand('granted', 'default', null)
    const s = await store()
    let asked = 0
    let release!: (value: NotificationPermission) => void
    port = {
      permission: () => 'default',
      requestPermission: () => {
        asked++
        if (asked === 1) return new Promise<NotificationPermission>((resolve) => { release = resolve })
        return Promise.resolve('denied')
      },
      subscription: async () => null,
      subscribe: async () => KEYS,
      unsubscribe: async () => null,
    }
    const first = s.enableDevice()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(s.deviceBusy).toBe(true)
    expect(asked).toBe(1)
    let secondDone = false
    const second = s.enableDevice().then(() => { secondDone = true })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(secondDone).toBe(true)
    release('denied')
    await Promise.all([first, second])
    expect(asked).toBe(1)
    expect(s.device).toBe('blocked')
  })

  it('a blocked browser is shown blocked and saves nothing', async () => {
    rpcWorld()
    stand('denied', 'denied', null)
    const s = await store()
    await s.refresh()
    expect(s.device).toBe('blocked')
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['get_notification_prefs'])
  })

  it('turning this device off unsubscribes, deletes the row, forgets the endpoint and keeps the account choices', async () => {
    rpcWorld()
    device.items.set('libellus.push-device.ada', KEYS.endpoint)
    const browser = stand('granted', 'granted', KEYS)
    const s = await store()
    await s.refresh()
    expect(s.device).toBe('on')
    await s.disableDevice()
    expect(browser.log.unsubscribed).toBe(1)
    expect(pushCalls('delete_push_subscription')[0]?.[1]).toEqual({ p_endpoint: KEYS.endpoint })
    expect(device.items.has('libellus.push-device.ada')).toBe(false)
    expect(s.device).toBe('off')
    expect(s.said).toBe('off')
    expect(s.configured).toBe(true)
  })
})

describe('categories and reminder', () => {
  it('titles toggle individually and the master switch turns all off and on', async () => {
    rpcWorld(basePrefs({ likes: false }))
    stand()
    const s = await store()
    await s.refresh()
    expect(s.allOn).toBe(false)
    expect(await s.toggleCategory('likes', true)).toBe(true)
    expect(pushCalls('set_notification_prefs')[0]?.[1]).toEqual({ p_likes: true })
    expect(s.prefs?.likes).toBe(true)
    expect(s.allOn).toBe(true)
    expect(await s.setAll(false)).toBe(true)
    expect(pushCalls('set_notification_prefs')[1]?.[1]).toMatchObject({
      p_follow_requests: false,
      p_follow_accepted: false,
      p_likes: false,
      p_note_replies: false,
      p_buddy_invites: false,
      p_buddy_replies: false,
      p_reading_goal: false,
    })
    expect(s.allOn).toBe(false)
  })

  it('without an opt-in the master switch creates defaults on; turning it off without one sends nothing', async () => {
    rpcWorld(basePrefs({ configured: false, timezone: null }))
    stand()
    const s = await store()
    await s.refresh()
    expect(await s.setAll(false)).toBe(true)
    expect(pushCalls('set_notification_prefs')).toHaveLength(0)
    expect(await s.toggleCategory('likes', false)).toBe(false)
    expect(await s.setAll(true)).toBe(true)
    expect(pushCalls('set_notification_prefs')[0]?.[1]).toMatchObject({
      p_follow_requests: true,
      p_likes: true,
      p_reading_goal: true,
      p_timezone: deviceTimezone(),
    })
    expect(s.configured).toBe(true)
    expect(s.allOn).toBe(true)
  })

  it('reminder times are validated before the RPC, then saved with the device timezone', async () => {
    rpcWorld(basePrefs({ timezone: 'UTC' }))
    stand()
    const s = await store()
    await s.refresh()
    expect(await s.saveGoalReminder({ time: '22:00', quietStart: '21:00', quietEnd: '08:00' })).toBe(false)
    expect(s.saveError).toBe('quiet_overlap')
    expect(pushCalls('set_notification_prefs')).toHaveLength(0)
    expect(await s.saveGoalReminder({ time: '20:00', quietStart: '21:30', quietEnd: '07:30' })).toBe(true)
    expect(s.prefs).toMatchObject({ goal_reminder_time: '20:00', quiet_start: '21:30', quiet_end: '07:30' })
    expect(pushCalls('set_notification_prefs')[0]?.[1]).toMatchObject({
      p_goal_reminder_time: '20:00',
      p_quiet_start: '21:30',
      p_quiet_end: '07:30',
      p_timezone: deviceTimezone(),
    })
  })
})

describe('resync and renewed subscriptions', () => {
  it('a blocked device stays blocked across foreground resyncs that have no remembered endpoint', async () => {
    rpcWorld()
    const browser = stand('denied', 'denied', null)
    const s = await store()
    await s.refresh()
    expect(s.device).toBe('blocked')
    await s.resync()
    expect(s.device).toBe('blocked')
    expect(readDeviceEndpoint(storage, 'ada')).toBeNull()
    // Once the system permission is allowed (after Chrome refreshed its cached delegation state), the
    // same foreground resync offers Enable again instead of keeping the stale blocked state.
    browser.state.permission = 'granted'
    await s.resync()
    expect(s.device).toBe('off')
    expect(browser.log.asked).toBe(0)
  })

  it('resync resumes only a remembered device, refreshes the timezone and never asks permission', async () => {
    rpcWorld()
    stand('granted', 'granted', KEYS)
    const s = await store()
    await s.resync()
    expect(rpc.mock.calls.some(([name]) => name === 'save_push_subscription')).toBe(false)
    expect(pushCalls('save_push_timezone')).toHaveLength(1)
    device.items.set('libellus.push-device.ada', 'https://push.example.test/old')
    await s.resync()
    expect(pushCalls('save_push_subscription')).toHaveLength(1)
    expect(device.items.get('libellus.push-device.ada')).toBe(KEYS.endpoint)
    expect(s.device).toBe('on')
    expect((port as PushPort).permission()).toBe('granted')
  })

  it('saves the subscription the worker renewed and keeps the endpoint current', async () => {
    rpcWorld()
    stand()
    device.items.set('libellus.push-device.ada', 'https://push.example.test/old')
    const s = await store()
    const renewed = { endpoint: 'https://push.example.test/renewed', p256dh: 'C'.repeat(87), auth: 'n'.repeat(22) }
    expect(await s.resubscribed(renewed, 'https://push.example.test/old')).toBe(true)
    expect(pushCalls('save_push_subscription')[0]?.[1]).toMatchObject({ p_endpoint: renewed.endpoint, p_locale: 'en' })
    expect(pushCalls('delete_push_subscription')[0]?.[1]).toEqual({ p_endpoint: 'https://push.example.test/old' })
    expect(device.items.get('libellus.push-device.ada')).toBe(renewed.endpoint)
    expect(s.device).toBe('on')
  })
})
