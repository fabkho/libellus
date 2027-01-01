import { describe, expect, it, vi } from 'vitest'
import {
  applicationServerKey,
  devicePushState,
  disablePush,
  enableDevicePush,
  pushSupport,
  readDeviceEndpoint,
  resyncDevicePush,
  writeDeviceEndpoint,
  type PushEnvironment,
  type PushKeys,
  type PushPort,
} from '@/data/pushSubscription'

/** Shared device push rules and the non-import enable/resync path, with the browser and Supabase stubbed. */

const KEY = 'BLNU2HLFzBoPIM5lorRHGIBkthRYbR6nOlCx6wCKiMx-vhl-igE9WOuu907g0EaDBDAmRsAa0gvBr_un3DPnRkc'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
const KEYS: PushKeys = { endpoint: 'https://push.example.test/phone', p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) }

function storage() {
  const items = new Map<string, string>()
  return {
    items,
    storage: {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key),
    },
  }
}

function browser(permission: NotificationPermission = 'granted', held: PushKeys | null = KEYS) {
  const log = { asked: 0, subscribed: 0, unsubscribed: 0 }
  const state = { permission, held }
  const port: PushPort = {
    permission: () => state.permission,
    requestPermission: async () => {
      log.asked++
      if (state.permission === 'default') state.permission = 'granted'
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
  return { log, state, port }
}

function fakeClient(over: { error?: { message: string } | null; status?: number } = {}) {
  const calls: { name: string; args: Record<string, unknown> }[] = []
  const client = {
    rpc: vi.fn(async (name: string, args: Record<string, unknown> = {}) => {
      calls.push({ name, args })
      return over.error ? { data: null, error: over.error, status: over.status ?? 400 } : { data: name === 'enable_push_general' ? true : null, error: null, status: 204 }
    }),
  }
  return { calls, client: client as never }
}

const env = (over: Partial<PushEnvironment> = {}): PushEnvironment => ({ userAgent: 'Chrome', serviceWorker: true, pushManager: true, notification: true, ...over })

describe('device memory and state', () => {
  it('remembers the endpoint per member under libellus., and another member reads nothing', () => {
    const device = storage()
    expect(readDeviceEndpoint(device.storage, 'ada')).toBeNull()
    writeDeviceEndpoint(device.storage, 'ada', KEYS.endpoint)
    expect(readDeviceEndpoint(device.storage, 'ada')).toBe(KEYS.endpoint)
    expect(readDeviceEndpoint(device.storage, 'bo')).toBeNull()
    expect([...device.items.keys()].every((key) => key.startsWith('libellus.'))).toBe(true)
    writeDeviceEndpoint(device.storage, 'ada', null)
    expect(readDeviceEndpoint(device.storage, 'ada')).toBeNull()
  })

  it('states: unconfigured, unsupported, iPhone install note, blocked, off and on', async () => {
    const device = storage()
    const phone = browser()
    expect(await devicePushState(phone.port, { publicKey: '', support: 'ready', memberId: 'ada', storage: device.storage })).toBe('unconfigured')
    expect(await devicePushState(phone.port, { publicKey: KEY, support: 'unsupported', memberId: 'ada', storage: device.storage })).toBe('unsupported')
    expect(await devicePushState(phone.port, { publicKey: KEY, support: 'install', memberId: 'ada', storage: device.storage })).toBe('install')
    expect(await devicePushState(browser('denied').port, { publicKey: KEY, support: 'ready', memberId: 'ada', storage: device.storage })).toBe('blocked')
    expect(await devicePushState(browser('granted').port, { publicKey: KEY, support: 'ready', memberId: 'ada', storage: device.storage })).toBe('off')
    writeDeviceEndpoint(device.storage, 'ada', KEYS.endpoint)
    expect(await devicePushState(phone.port, { publicKey: KEY, support: 'ready', memberId: 'ada', storage: device.storage })).toBe('on')
    expect(pushSupport(env({ userAgent: IPHONE, platform: 'iPhone', maxTouchPoints: 5, pushManager: false, notification: false }))).toBe('install')
    expect(pushSupport(env({ userAgent: IPHONE, platform: 'iPhone', maxTouchPoints: 5, standalone: true }))).toBe('ready')
  })
})

describe('enable, resync and resubscribe', () => {
  it('enabling asks the browser on the tap, subscribes with the server key and saves the subscription', async () => {
    const { calls, client } = fakeClient()
    const phone = browser('default', null)
    const result = await enableDevicePush(client, phone.port, { publicKey: KEY, locale: 'de' })
    expect(result).toEqual({ result: 'on', endpoint: 'https://push.example.test/new-1' })
    expect(phone.log).toEqual({ asked: 1, subscribed: 1, unsubscribed: 0 })
    expect(calls).toEqual([
      { name: 'save_push_subscription', args: { p_endpoint: 'https://push.example.test/new-1', p_p256dh: KEYS.p256dh, p_auth: KEYS.auth, p_locale: 'de' } },
      { name: 'enable_push_general', args: { p_endpoint: 'https://push.example.test/new-1' } },
    ])
    expect(Array.from(applicationServerKey(KEY))).toHaveLength(65)
  })

  it('denied is blocked, dismissed asks nothing more, an offline save is reported', async () => {
    const { client } = fakeClient()
    const denied = browser('denied')
    expect(await enableDevicePush(client, denied.port, { publicKey: KEY, locale: 'en' })).toEqual({ result: 'blocked', endpoint: null })
    const dismissed = browser('default')
    dismissed.port.requestPermission = async () => {
      dismissed.log.asked++
      return 'default'
    }
    expect(await enableDevicePush(client, dismissed.port, { publicKey: KEY, locale: 'en' })).toEqual({ result: 'dismissed', endpoint: null })
    const offline = fakeClient({ error: { message: 'fetch failed' }, status: 0 })
    expect(await enableDevicePush(offline.client, browser('granted').port, { publicKey: KEY, locale: 'en' })).toEqual({ result: 'offline', endpoint: null })
  })

  it('resync does nothing without a remembered endpoint; with one it confirms, renews and forgets an old endpoint', async () => {
    const device = storage()
    const { calls, client } = fakeClient()
    const phone = browser('granted', KEYS)
    expect(await resyncDevicePush(client, phone.port, { publicKey: KEY, locale: 'en', memberId: 'ada', storage: device.storage })).toBe('off')
    expect(calls).toEqual([])

    writeDeviceEndpoint(device.storage, 'ada', 'https://push.example.test/old')
    expect(await resyncDevicePush(client, phone.port, { publicKey: KEY, locale: 'en', memberId: 'ada', storage: device.storage })).toBe('on')
    expect(calls.map((one) => one.name)).toEqual(['save_push_subscription', 'enable_push_general', 'delete_push_subscription'])
    expect(calls[2]?.args).toEqual({ p_endpoint: 'https://push.example.test/old' })
    expect(readDeviceEndpoint(device.storage, 'ada')).toBe(KEYS.endpoint)

    // The browser dropped its subscription: resync subscribes again with the key and saves the new endpoint.
    const lost = browser('granted', null)
    expect(await resyncDevicePush(client, lost.port, { publicKey: KEY, locale: 'en', memberId: 'ada', storage: device.storage })).toBe('on')
    expect(lost.log.subscribed).toBe(1)
    expect(readDeviceEndpoint(device.storage, 'ada')).toBe('https://push.example.test/new-1')

    // Denied in browser settings: the remembered endpoint is forgotten and reported blocked.
    const denied = browser('denied')
    expect(await resyncDevicePush(client, denied.port, { publicKey: KEY, locale: 'en', memberId: 'ada', storage: device.storage })).toBe('blocked')
    expect(readDeviceEndpoint(device.storage, 'ada')).toBeNull()
  })


  it('a denied permission is blocked even before anything was ever remembered, and resync does not overwrite blocked with off', async () => {
    const device = storage()
    const { calls, client } = fakeClient()
    const denied = browser('denied', null)
    expect(await resyncDevicePush(client, denied.port, { publicKey: KEY, locale: 'en', memberId: 'ada', storage: device.storage })).toBe('blocked')
    expect(calls).toEqual([])

    // A remembered endpoint while the permission is back at 'default' (Android TWA delegation asks again): off, kept.
    writeDeviceEndpoint(device.storage, 'ada', KEYS.endpoint)
    const pending = browser('default', KEYS)
    expect(await resyncDevicePush(client, pending.port, { publicKey: KEY, locale: 'en', memberId: 'ada', storage: device.storage })).toBe('off')
    expect(readDeviceEndpoint(device.storage, 'ada')).toBe(KEYS.endpoint)
  })

  it('disablePush deletes the remembered endpoint even without a browser subscription, and reports an unsubscribe that failed', async () => {
    const { calls, client } = fakeClient()
    const empty = browser('granted', null)
    expect(await disablePush(client, empty.port, 'https://push.example.test/remembered')).toBe(true)
    expect(calls).toEqual([{ name: 'delete_push_subscription', args: { p_endpoint: 'https://push.example.test/remembered' } }])

    const stuck = browser('granted', KEYS)
    stuck.port.unsubscribe = async () => {
      throw new Error('unsubscribe refused')
    }
    const second = fakeClient()
    expect(await disablePush(second.client, stuck.port, KEYS.endpoint)).toBe(false)
    expect(second.calls.map((one) => one.name)).toEqual(['delete_push_subscription'])
  })
})
