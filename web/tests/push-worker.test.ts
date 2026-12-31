import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'

/**
 * public/sw-push.js (the real file, run on a fake worker scope): a push shows the notification the server made, whatever
 * arrives; a tap opens the app at /import: an open window of the app is brought to the front and sent there, else a new
 * one opens; and nothing but one of the app's own paths is ever opened.
 */

const ORIGIN = 'https://libellus.example'
type Listener = (event: Record<string, unknown>) => void

type FakeWindow = { url: string; focus: () => Promise<void>; navigate?: (url: string) => Promise<void> }

function worker(windows: FakeWindow[] = []) {
  const listeners: Record<string, Listener> = {}
  const shown: { title: string; options: Record<string, unknown> }[] = []
  const opened: string[] = []
  const scope = {
    self: {
      location: { origin: ORIGIN },
      addEventListener: (type: string, listener: Listener) => void (listeners[type] = listener),
      registration: { showNotification: async (title: string, options: Record<string, unknown>) => void shown.push({ title, options }) },
      clients: { matchAll: async () => windows, openWindow: async (url: string) => void opened.push(url) },
    },
    URL,
  } as Record<string, unknown>
  runInNewContext(readFileSync(new URL('../public/sw-push.js', import.meta.url), 'utf8'), scope)
  /** Delivers a push; `data` is what the browser decrypted: JSON text, nothing, or something unreadable. */
  async function push(data: string | null) {
    const waits: Promise<unknown>[] = []
    listeners.push?.({ data: data === null ? null : { json: () => JSON.parse(data) }, waitUntil: (done: Promise<unknown>) => void waits.push(done) })
    await Promise.all(waits)
  }
  async function tap(url: string | undefined) {
    const waits: Promise<unknown>[] = []
    let closed = false
    listeners.notificationclick?.({
      notification: { close: () => void (closed = true), data: url === undefined ? undefined : { url } },
      waitUntil: (done: Promise<unknown>) => void waits.push(done),
    })
    await Promise.all(waits)
    return closed
  }
  return { push, tap, shown, opened, listeners }
}

const message = { title: 'Import done', body: '12 books added to your Library · 4 kept', url: '/import', tag: 'import-job', lang: 'en' }

describe('a push', () => {
  it('shows the notification the server made, and keeps the app\u2019s own icon', async () => {
    const w = worker()
    await w.push(JSON.stringify(message))
    expect(w.shown).toHaveLength(1)
    expect(w.shown[0]?.title).toBe('Import done')
    expect(w.shown[0]?.options).toMatchObject({ body: '12 books added to your Library · 4 kept', tag: 'import-job', lang: 'en', icon: '/icon-192.png', data: { url: '/import' } })
  })

  it('shows one even for a push with no message or one it cannot read (a browser that shows nothing loses the subscription)', async () => {
    const w = worker()
    await w.push(null)
    await w.push('{not json')
    await w.push('"just a string"')
    expect(w.shown.map((one) => one.title)).toEqual(['BetterReads', 'BetterReads', 'BetterReads'])
    expect(w.shown.every((one) => (one.options.data as { url: string }).url === '/import')).toBe(true)
  })

  it('the German message keeps its language, and an address that is not the app\u2019s own becomes /import', async () => {
    const w = worker()
    await w.push(JSON.stringify({ ...message, title: 'Import fertig', lang: 'de', url: 'https://evil.example/phish' }))
    await w.push(JSON.stringify({ ...message, url: '//evil.example/x' }))
    expect(w.shown[0]?.options).toMatchObject({ lang: 'de', data: { url: '/import' } })
    expect(w.shown[1]?.options).toMatchObject({ data: { url: '/import' } })
  })
})

describe('a tap on the notification', () => {
  it('closes it and opens /import in a new window when the app is not open', async () => {
    const w = worker()
    expect(await w.tap('/import')).toBe(true)
    expect(w.opened).toEqual([`${ORIGIN}/import`])
  })

  it('brings an open window of the app to the front and sends it to /import', async () => {
    const calls: string[] = []
    const w = worker([
      { url: 'https://another.example/', focus: async () => void calls.push('other focus') },
      { url: `${ORIGIN}/library`, focus: async () => void calls.push('focus'), navigate: async (url) => void calls.push(`navigate ${url}`) },
    ])
    await w.tap('/import')
    expect(calls).toEqual(['focus', `navigate ${ORIGIN}/import`])
    expect(w.opened).toEqual([])
  })

  it('a window already on /import is only brought to the front; one that cannot navigate too', async () => {
    const calls: string[] = []
    const w = worker([{ url: `${ORIGIN}/import`, focus: async () => void calls.push('focus'), navigate: async () => void calls.push('navigate') }])
    await w.tap('/import')
    const bare = worker([{ url: `${ORIGIN}/library`, focus: async () => void calls.push('bare focus') }])
    await bare.tap('/import')
    expect(calls).toEqual(['focus', 'bare focus'])
    expect(w.opened.concat(bare.opened)).toEqual([])
  })

  it('a window that will not move gives way to a new one', async () => {
    const w = worker([{ url: `${ORIGIN}/library`, focus: async () => Promise.reject(new Error('gone')) }])
    await w.tap('/import')
    expect(w.opened).toEqual([`${ORIGIN}/import`])
  })

  it('a notification without an address, or with one that is not the app\u2019s, opens /import', async () => {
    const w = worker()
    await w.tap(undefined)
    await w.tap('https://evil.example/')
    expect(w.opened).toEqual([`${ORIGIN}/import`, `${ORIGIN}/import`])
  })
})

type StoredNotification = {
  title: string
  options: Record<string, unknown>
  data: Record<string, unknown>
  tag: string
  close: () => void
}

/** A worker whose registration keeps shown notifications (getNotifications/close), as iOS 18.3+ and Android Chrome do. */
function threadWorker(windows: (FakeWindow & { postMessage?: (message: unknown) => void })[] = [], rejectFullOnce = false) {
  const listeners: Record<string, Listener> = {}
  const shown: StoredNotification[] = []
  const opened: string[] = []
  const subscribed: Uint8Array[] = []
  let showCalls = 0
  const scope = {
    self: {
      location: { origin: ORIGIN },
      addEventListener: (type: string, listener: Listener) => void (listeners[type] = listener),
      registration: {
        async showNotification(title: string, options: Record<string, unknown>) {
          if (rejectFullOnce && ++showCalls === 1) throw new TypeError('options refused')
          const data = (options.data ?? {}) as Record<string, unknown>
          const stored: StoredNotification = {
            title,
            options,
            data,
            tag: String(options.tag ?? ''),
            close() {
              const index = shown.indexOf(stored)
              if (index >= 0) shown.splice(index, 1)
            },
          }
          shown.push(stored)
        },
        async getNotifications() {
          return shown
        },
        pushManager: {
          subscribe: async (opts: { applicationServerKey: ArrayBuffer }) => {
            subscribed.push(new Uint8Array(opts.applicationServerKey))
            return {
              toJSON: () => ({
                endpoint: 'https://push.example.test/renewed',
                keys: { p256dh: 'C'.repeat(87), auth: 'n'.repeat(22) },
              }),
            }
          },
        },
      },
      clients: {
        matchAll: async () => windows,
        openWindow: async (url: string) => void opened.push(url),
      },
    },
    URL,
    setTimeout,
    clearTimeout,
  } as Record<string, unknown>
  runInNewContext(readFileSync(new URL('../public/sw-push.js', import.meta.url), 'utf8'), scope)
  async function push(data: Record<string, unknown>) {
    const waits: Promise<unknown>[] = []
    listeners.push?.({ data: { json: () => data, text: () => JSON.stringify(data) }, waitUntil: (done: Promise<unknown>) => void waits.push(done) })
    await Promise.all(waits)
  }
  async function tap(url: string | undefined, extra: Record<string, unknown> = {}) {
    const waits: Promise<unknown>[] = []
    listeners.notificationclick?.({
      notification: { close: () => undefined, data: url === undefined ? extra : { url, ...extra } },
      waitUntil: (done: Promise<unknown>) => void waits.push(done),
    })
    await Promise.all(waits)
  }
  async function message(data: Record<string, unknown>) {
    const waits: Promise<unknown>[] = []
    listeners.message?.({ data, waitUntil: (done: Promise<unknown>) => void waits.push(done) })
    await Promise.all(waits)
  }
  async function subscriptionChange() {
    const waits: Promise<unknown>[] = []
    listeners.pushsubscriptionchange?.({
      oldSubscription: { endpoint: 'https://push.example.test/old', options: { applicationServerKey: new Uint8Array(65).fill(4).buffer } },
      waitUntil: (done: Promise<unknown>) => void waits.push(done),
    })
    await Promise.all(waits)
  }
  return { push, tap, message, subscriptionChange, shown, opened, subscribed, listeners }
}

const LIKE = (tag = 'like:s1', over: Record<string, unknown> = {}) => ({
  kind: 'like',
  title: 'New like',
  body: 'Bea liked your finished book.',
  url: '/friends',
  tag,
  lang: 'en',
  ...over,
})

describe('notifications v2: threads, kinds and deep links', () => {
  it('shows a social push on its own path and replaces the older one in the same thread, counting likes', async () => {
    const w = threadWorker()
    await w.push(LIKE())
    expect(w.shown).toHaveLength(1)
    expect(w.shown[0]).toMatchObject({ title: 'New like', tag: 'like:s1' })
    expect(w.shown[0]?.options).toMatchObject({ body: 'Bea liked your finished book.', lang: 'en', data: { url: '/friends', thread: 'like:s1', kind: 'like', count: 1 } })
    await w.push(LIKE('like:s1', { body: 'Cleo liked your finished book.' }))
    expect(w.shown).toHaveLength(1)
    expect(w.shown[0]?.title).toBe('2 new likes')
    expect(w.shown[0]?.options.data).toMatchObject({ count: 2, thread: 'like:s1', url: '/friends' })
    await w.push(LIKE('like:s2'))
    expect(w.shown).toHaveLength(2)
    expect(w.shown.map((one) => one.tag).sort()).toEqual(['like:s1', 'like:s2'])
  })

  it('retries with minimal iOS-safe options when WebKit refuses the full notification options', async () => {
    const w = threadWorker([], true)
    await w.push(LIKE())
    expect(w.shown).toHaveLength(1)
    expect(w.shown[0]?.title).toBe('New like')
    expect(w.shown[0]?.options).toMatchObject({
      body: 'Bea liked your finished book.',
      tag: 'like:s1',
      lang: 'en',
      data: { url: '/friends', thread: 'like:s1', kind: 'like', count: 1 },
    })
    expect(w.shown[0]?.options.icon).toBeUndefined()
    expect(w.shown[0]?.options.badge).toBeUndefined()
  })

  it('counts German likes and follow requests in the payload language, and keeps single events uncounted', async () => {
    const w = threadWorker()
    await w.push(LIKE('like:s3', { lang: 'de', title: 'Neues Like', body: 'Bea gefällt dein beendetes Buch.' }))
    await w.push(LIKE('like:s3', { lang: 'de', title: 'Neues Like' }))
    expect(w.shown[0]?.title).toBe('2 neue Likes')
    await w.push({ kind: 'follow_request', title: 'Neue Anfrage', body: 'Bea möchte dir folgen.', url: '/friends/people', tag: 'follow-request', lang: 'de' })
    await w.push({ kind: 'follow_request', title: 'Neue Anfrage', body: 'Cleo möchte dir folgen.', url: '/friends/people', tag: 'follow-request', lang: 'de' })
    const request = w.shown.find((one) => one.tag === 'follow-request')
    expect(request?.title).toBe('2 neue Anfragen')
  })

  it('a tap closes the thread and opens the notification’s deep link; invalid links fall back by kind', async () => {
    const calls: string[] = []
    const w = threadWorker([
      { url: `${ORIGIN}/library`, focus: async () => void calls.push('focus'), navigate: async (url) => void calls.push(`navigate ${url}`), postMessage: (message) => void calls.push(`post ${JSON.stringify(message)}`) },
    ])
    await w.push({ kind: 'reading_goal', title: 'Time to read', body: 'Read a few pages?', url: '/', tag: 'reading-goal:2026-06-15', lang: 'en' })
    await w.push({ kind: 'reading_goal', title: 'Time to read', body: 'Read a few pages?', url: '/', tag: 'reading-goal:2026-06-16', lang: 'en' })
    calls.length = 0
    await w.tap('/', { kind: 'reading_goal', thread: 'reading-goal:2026-06-15' })
    expect(calls).toEqual(['focus', `navigate ${ORIGIN}/`, 'post {"type":"libellus:push-open","url":"/"}'])
    expect(w.shown.map((one) => one.tag)).toEqual(['reading-goal:2026-06-16'])
    const bad = threadWorker()
    await bad.tap('https://evil.example/phish', { kind: 'follow_request', thread: 'follow-request' })
    expect(bad.opened).toEqual([`${ORIGIN}/friends/people`])
  })

  it('closing an unknown social link falls back to the kind path, while legacy import pushes still use /import', async () => {
    const w = threadWorker()
    await w.tap(undefined, { kind: 'like' })
    await w.tap(undefined)
    expect(w.opened).toEqual([`${ORIGIN}/friends`, `${ORIGIN}/import`])
  })

  it('the app can close notifications by kind or thread', async () => {
    const w = threadWorker()
    await w.push(LIKE('like:a'))
    await w.push({ kind: 'reading_goal', title: 'Time to read', body: 'Read?', url: '/', tag: 'reading-goal:2026-06-15', lang: 'en' })
    await w.message({ type: 'libellus:push-clear', kinds: ['like'] })
    expect(w.shown.map((one) => one.data.kind)).toEqual(['reading_goal'])
    await w.message({ type: 'libellus:push-clear', threads: ['reading-goal:2026-06-15'] })
    expect(w.shown).toHaveLength(0)
    await w.push(LIKE('like:all'))
    await w.message({ type: 'libellus:push-clear', all: true })
    expect(w.shown).toHaveLength(0)
  })

  it('a renewed subscription from pushsubscriptionchange uses the old key and tells an open window', async () => {
    const posted: unknown[] = []
    const w = threadWorker([{ url: `${ORIGIN}/`, focus: async () => undefined, postMessage: (message) => void posted.push(message) }])
    await w.subscriptionChange()
    expect(w.subscribed).toHaveLength(1)
    expect(w.subscribed[0]?.[0]).toBe(4)
    expect(posted).toEqual([{ type: 'libellus:push-resubscribed', oldEndpoint: 'https://push.example.test/old', subscription: { endpoint: 'https://push.example.test/renewed', p256dh: 'C'.repeat(87), auth: 'n'.repeat(22) } }])
  })


  it('a window whose navigate returns null falls back to opening a new window', async () => {
    const w = threadWorker([{ url: `${ORIGIN}/library`, focus: async () => undefined, navigate: async () => null }])
    await w.tap('/friends', { kind: 'like' })
    expect(w.opened).toEqual([`${ORIGIN}/friends`])
  })

  it('rejects paths that could normalize to another origin', async () => {
    const w = threadWorker()
    await w.tap('/\t/evil.example', { kind: 'like' })
    expect(w.opened).toEqual([`${ORIGIN}/friends`])
  })
})
