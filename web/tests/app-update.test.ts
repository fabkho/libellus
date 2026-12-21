import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyUpdate,
  checkForUpdate,
  dueForForegroundCheck,
  isOutdated,
  latestBuildUrl,
  parseBuildId,
  whenInstalled,
  CHUNK_ATTEMPTS_KEY,
  chunkAttempts,
  chunkFailureMessage,
  chunkRecovery,
  hasChunkAttempt,
  isTelemetryChunkError,
  markChunkAttempt,
  recoverChunkFailure,
  reloadWouldInterrupt,
  type ChunkAttemptStorage,
  type RegistrationLike,
  type WorkerLike,
} from '../app/utils/appUpdate'

/**
 * A new release of the installed app (docs/parity.md "App update"): when the page counts a build as
 * outdated, when it may raise the sheet, what a look and "Update now" do with the service worker
 * registration, and the setup the whole thing rests on. Pure rules with a stand-in registration, no stack
 * (the data-layer suite's conventions, docs/TESTING.md).
 */

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')

/** A worker whose state can be driven; `statechange` listeners are kept. */
function worker(state: string): WorkerLike & { move(to: string): void } {
  const listeners = new Set<() => void>()
  const w = {
    state,
    addEventListener: (_: 'statechange', fn: () => void) => void listeners.add(fn),
    removeEventListener: (_: 'statechange', fn: () => void) => void listeners.delete(fn),
    move(to: string) {
      w.state = to
      for (const fn of [...listeners]) fn()
    },
  }
  return w
}

/** A registration that, on `update()`, finds `next` (a worker that is installing, waiting, or nothing). */
function registration(opts: { next?: 'installing' | 'waiting' | null; fails?: boolean; waiting?: boolean } = {}) {
  const reg = {
    waiting: opts.waiting ? worker('installed') : (null as WorkerLike | null),
    installing: null as (WorkerLike & { move(to: string): void }) | null,
    updates: 0,
    async update() {
      reg.updates++
      if (opts.fails) throw new Error('offline')
      if (opts.next === 'waiting') reg.waiting = worker('installed')
      if (opts.next === 'installing') {
        const w = worker('installing')
        reg.installing = w
        // the worker finishes installing a moment later and then waits for her go
        setTimeout(() => {
          reg.waiting = w
          reg.installing = null
          w.move('installed')
        }, 50)
      }
    },
  }
  return reg
}

const deployed = (id: string | null) => async () => id

describe('the build id', () => {
  it('reads the id of Nuxt’s latest.json and nothing else', () => {
    expect(parseBuildId({ id: '6fd96ab7-802f', timestamp: 1 })).toBe('6fd96ab7-802f')
    expect(parseBuildId({ id: ' x ' })).toBe('x')
    for (const bad of [null, undefined, 'x', 3, {}, { id: '' }, { id: 7 }]) expect(parseBuildId(bad)).toBeNull()
  })

  it('counts any other deployed id as outdated, an unreadable answer or an unknown own id never', () => {
    expect(isOutdated('a', 'b')).toBe(true)
    expect(isOutdated('a', 'a')).toBe(false)
    expect(isOutdated('a', null)).toBe(false)
    expect(isOutdated('', 'b')).toBe(false)
  })

  it('finds latest.json under the build assets directory', () => {
    expect(latestBuildUrl('/', '/_nuxt/')).toBe('/_nuxt/builds/latest.json')
    expect(latestBuildUrl('/app/', '/_nuxt')).toBe('/app/_nuxt/builds/latest.json')
    expect(latestBuildUrl('', '')).toBe('/_nuxt/builds/latest.json')
  })
})

describe('when the app looks and when it may ask', () => {
  it('looks again on the foreground only after a minute', () => {
    expect(dueForForegroundCheck(1_000_000, null)).toBe(true)
    expect(dueForForegroundCheck(1_000_000, 1_000_000 - 30_000)).toBe(false)
    expect(dueForForegroundCheck(1_000_000, 1_000_000 - 60_000)).toBe(true)
  })
})

describe('whenInstalled', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('returns at once for a worker that is not installing', async () => {
    await expect(whenInstalled(worker('installed'))).resolves.toBeUndefined()
    await expect(whenInstalled(null)).resolves.toBeUndefined()
  })

  it('waits for the install to end, and gives up after the wait', async () => {
    const done = worker('installing')
    const spy = vi.fn()
    void whenInstalled(done, 1_000).then(spy)
    await vi.advanceTimersByTimeAsync(10)
    expect(spy).not.toHaveBeenCalled()
    done.move('installed')
    await vi.advanceTimersByTimeAsync(0)
    expect(spy).toHaveBeenCalled()

    const stuck = worker('installing')
    const gaveUp = vi.fn()
    void whenInstalled(stuck, 1_000).then(gaveUp)
    await vi.advanceTimersByTimeAsync(1_001)
    expect(gaveUp).toHaveBeenCalled()
  })
})

describe('checkForUpdate', () => {
  it('finds a worker that installs while it looks (and waits for it)', async () => {
    const reg = registration({ next: 'installing' })
    const found = await checkForUpdate({ registration: reg, fetchDeployedBuildId: deployed('same'), runningBuildId: 'same' })
    expect(found).toEqual({ waiting: true, outdated: false, failed: false })
    expect(reg.updates).toBe(1)
  })

  it('reports a worker that already waits', async () => {
    const found = await checkForUpdate({
      registration: registration({ waiting: true }),
      fetchDeployedBuildId: deployed('same'),
      runningBuildId: 'same',
    })
    expect(found.waiting).toBe(true)
  })

  it('has nothing to report when the worker and the build are current', async () => {
    const found = await checkForUpdate({ registration: registration(), fetchDeployedBuildId: deployed('same'), runningBuildId: 'same' })
    expect(found).toEqual({ waiting: false, outdated: false, failed: false })
  })

  it('catches a new build by its id alone, and asks the browser once more for the worker', async () => {
    const reg = registration()
    const found = await checkForUpdate({ registration: reg, fetchDeployedBuildId: deployed('new'), runningBuildId: 'old' })
    expect(found).toEqual({ waiting: false, outdated: true, failed: false })
    expect(reg.updates).toBe(2)
  })

  it('works without a registration (dev, no service worker): the id still says it', async () => {
    const found = await checkForUpdate({ registration: undefined, fetchDeployedBuildId: deployed('new'), runningBuildId: 'old' })
    expect(found).toEqual({ waiting: false, outdated: true, failed: false })
  })

  it('has learned nothing offline: failed, and neither signal set', async () => {
    const found = await checkForUpdate({
      registration: registration({ fails: true }),
      fetchDeployedBuildId: async () => {
        throw new Error('offline')
      },
      runningBuildId: 'old',
    })
    expect(found).toEqual({ waiting: false, outdated: false, failed: true })
  })

  it('is not failed when only one of the two answered', async () => {
    const found = await checkForUpdate({ registration: registration({ fails: true }), fetchDeployedBuildId: deployed('old'), runningBuildId: 'old' })
    expect(found.failed).toBe(false)
  })
})

describe('applyUpdate', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const deps = (reg: RegistrationLike | undefined) => {
    const calls: string[] = []
    return {
      calls,
      registration: reg,
      activateWaiting: vi.fn(() => void calls.push('skipWaiting')),
      reload: vi.fn(() => void calls.push('reload')),
      check: vi.fn(async () => {
        calls.push('check')
        return { waiting: false, outdated: false, failed: false }
      }),
    }
  }

  it('lets the waiting worker take over, then reloads (after the fallback, if the worker does not reload first)', async () => {
    const d = deps(registration({ waiting: true }))
    const done = applyUpdate(d)
    await vi.advanceTimersByTimeAsync(10)
    expect(d.calls).toEqual(['skipWaiting'])
    await vi.advanceTimersByTimeAsync(4_000)
    await done
    expect(d.calls).toEqual(['skipWaiting', 'reload'])
    expect(d.check).not.toHaveBeenCalled()
  })

  it('looks once more when no worker waits, and activates the one it finds', async () => {
    const reg = registration()
    const d = deps(reg)
    d.check.mockImplementation(async () => {
      d.calls.push('check')
      reg.waiting = worker('installed')
      return { waiting: true, outdated: true, failed: false }
    })
    const done = applyUpdate(d)
    await vi.advanceTimersByTimeAsync(5_000)
    await done
    expect(d.calls).toEqual(['check', 'skipWaiting', 'reload'])
  })

  // The owner's fifty presses (2026-11-18, docs/proposals/app-update-2026-11-18.md): with `outdated` true and no
  // waiting worker, "Update now" used to reload into the SAME old shell, so every press was a no-op and the sheet
  // re-raised. This is that state, encoded: pressing again and again activates nothing and reloads nothing, and it
  // says so (`false`) so the Profile row can tell the truth instead of pretending. Restoring the old
  // expectation (['check', 'reload']) is restoring the bug.
  it('reloads nothing when no worker waits — fifty presses are fifty no-ops, and it says so', async () => {
    const d = deps(undefined)
    expect(await applyUpdate(d)).toBe(false)
    expect(d.calls).toEqual(['check'])
    expect(d.activateWaiting).not.toHaveBeenCalled()
    expect(d.reload).not.toHaveBeenCalled()
    // And again: nothing accumulates, nothing gets closer.
    expect(await applyUpdate(d)).toBe(false)
    expect(d.reload).not.toHaveBeenCalled()
  })

  it('reloads into the new build only once a worker is actually waiting', async () => {
    const reg = registration({ waiting: true })
    const d = deps(reg)
    const done = applyUpdate(d)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await done).toBe(true)
    expect(d.reload).toHaveBeenCalledTimes(1)
  })
})

describe('a lazy chunk gone after a deploy', () => {
  const chunk = new Error('Failed to fetch dynamically imported module: https://app.test/_nuxt/regal-reel.a.js')
  const telemetry = new Error('Failed to fetch dynamically imported module: https://app.test/_nuxt/sentry.AbC123.js')

  /** In-memory localStorage stand-in for the attempt record. */
  function attemptStorage() {
    const map = new Map<string, string>()
    const store: ChunkAttemptStorage = {
      getItem: (key) => map.get(key) ?? null,
      setItem: (key, value) => void map.set(key, value),
    }
    return { store, map }
  }

  function recovery(over: Partial<Parameters<typeof recoverChunkFailure>[1]> = {}) {
    const { store } = attemptStorage()
    const check = vi.fn(async () => ({ waiting: true, outdated: false }))
    const apply = vi.fn(async () => true)
    return {
      check,
      apply,
      deps: {
        location: '/profile/shelf',
        runningBuildId: 'build-a',
        online: true,
        busy: () => false,
        storage: store,
        check,
        apply,
        ...over,
      },
    }
  }

  it('recognizes a chunk failure through the error log’s rules, also the reader’s own gone-file rejection', () => {
    expect(chunkFailureMessage(chunk)).toBe(chunk.message)
    expect(chunkFailureMessage('_nuxt/ebook-reader-entry.a.js: 404')).toBe('_nuxt/ebook-reader-entry.a.js: 404')
    expect(chunkFailureMessage(new Error('NetworkError when attempting to fetch resource.'))).toBeNull()
    expect(chunkFailureMessage(undefined)).toBeNull()
  })

  it('never treats the Sentry SDK chunk as a reason to force an update', () => {
    expect(isTelemetryChunkError(telemetry.message)).toBe(true)
    expect(isTelemetryChunkError(chunk.message)).toBe(false)
  })

  it('decides nothing, an offer, or one automatic update from the build and worker facts', () => {
    const base = {
      chunkError: true,
      telemetry: false,
      online: true,
      runningBuildId: 'build-a',
      waiting: true,
      outdated: false,
      attempted: false,
      busy: false,
    }
    expect(chunkRecovery(base)).toBe('update')
    expect(chunkRecovery({ ...base, waiting: false, outdated: false })).toBe('ignore')
    expect(chunkRecovery({ ...base, waiting: false, outdated: true })).toBe('offer')
    expect(chunkRecovery({ ...base, attempted: true })).toBe('offer')
    expect(chunkRecovery({ ...base, busy: true })).toBe('offer')
    expect(chunkRecovery({ ...base, online: false })).toBe('ignore')
    expect(chunkRecovery({ ...base, telemetry: true })).toBe('ignore')
    expect(chunkRecovery({ ...base, chunkError: false })).toBe('ignore')
    expect(chunkRecovery({ ...base, runningBuildId: '' })).toBe('ignore')
  })

  it('keeps a reload away from a sheet, the reader or a field she is typing in', () => {
    expect(reloadWouldInterrupt(null, true)).toBe(true)
    expect(reloadWouldInterrupt({ tagName: 'textarea' }, false)).toBe(true)
    expect(reloadWouldInterrupt({ tagName: 'input' }, false)).toBe(true)
    expect(reloadWouldInterrupt({ tagName: 'div', isContentEditable: true }, false)).toBe(true)
    expect(reloadWouldInterrupt({ tagName: 'button' }, false)).toBe(false)
    expect(reloadWouldInterrupt(null, false)).toBe(false)
  })

  it('remembers attempts per build and location, forgets older builds, and survives blocked storage', () => {
    const { store, map } = attemptStorage()
    expect(hasChunkAttempt(store, 'build-a', '/profile/shelf')).toBe(false)
    markChunkAttempt(store, 'build-a', '/profile/shelf')
    expect(hasChunkAttempt(store, 'build-a', '/profile/shelf')).toBe(true)
    expect(hasChunkAttempt(store, 'build-a', '/book/[key]')).toBe(false)
    expect(hasChunkAttempt(store, 'build-b', '/profile/shelf')).toBe(false)
    markChunkAttempt(store, 'build-b', '/profile/shelf')
    expect(chunkAttempts(map.get(CHUNK_ATTEMPTS_KEY) ?? null, 'build-a')).toEqual([])
    expect(chunkAttempts(map.get(CHUNK_ATTEMPTS_KEY) ?? null, 'build-b')).toEqual(['/profile/shelf'])
    expect(chunkAttempts('not json', 'build-a')).toEqual([])
    const broken: ChunkAttemptStorage = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
    }
    expect(hasChunkAttempt(broken, 'build-a', '/profile/shelf')).toBe(false)
    expect(() => markChunkAttempt(broken, 'build-a', '/profile/shelf')).not.toThrow()
  })

  it('performs one automatic update per build and location, then only offers it', async () => {
    const h = recovery()
    expect(await recoverChunkFailure(chunk, h.deps)).toBe('updating')
    expect(h.check).toHaveBeenCalledTimes(1)
    expect(h.apply).toHaveBeenCalledTimes(1)
    expect(hasChunkAttempt(h.deps.storage, 'build-a', '/profile/shelf')).toBe(true)
    // Same build and place again: no second automatic reload.
    expect(await recoverChunkFailure(chunk, h.deps)).toBe('offer')
    expect(h.apply).toHaveBeenCalledTimes(1)
    // Another place, and a newer build, each get their own one automatic attempt.
    expect(await recoverChunkFailure(chunk, { ...h.deps, location: '/book/[key]' })).toBe('updating')
    expect(await recoverChunkFailure(chunk, { ...h.deps, runningBuildId: 'build-b' })).toBe('updating')
    expect(h.apply).toHaveBeenCalledTimes(3)
  })

  it('ignores offline, telemetry, other errors and a build that is current', async () => {
    for (const [error, over] of [
      [chunk, { online: false }],
      [telemetry, {}],
      [new Error('TypeError: x is undefined'), {}],
      [chunk, { check: vi.fn(async () => ({ waiting: false, outdated: false })) }],
    ] as const) {
      const h = recovery(over)
      expect(await recoverChunkFailure(error, h.deps)).toBe('ignore')
      expect(h.apply).not.toHaveBeenCalled()
    }
  })

  it('offers without reloading when only the server is newer, when a look throws, or when a reload would interrupt', async () => {
    const newer = recovery({ check: vi.fn(async () => ({ waiting: false, outdated: true })) })
    expect(await recoverChunkFailure(chunk, newer.deps)).toBe('offer')
    expect(newer.apply).not.toHaveBeenCalled()

    const throwing = recovery({
      check: vi.fn(async () => {
        throw new Error('offline')
      }),
    })
    expect(await recoverChunkFailure(chunk, throwing.deps)).toBe('ignore')
    expect(throwing.apply).not.toHaveBeenCalled()

    let busy = true
    const interrupted = recovery({ busy: () => busy })
    expect(await recoverChunkFailure(chunk, interrupted.deps)).toBe('offer')
    expect(interrupted.apply).not.toHaveBeenCalled()
    expect(hasChunkAttempt(interrupted.deps.storage, 'build-a', '/profile/shelf')).toBe(false)
    busy = false
    expect(await recoverChunkFailure(chunk, interrupted.deps)).toBe('updating')
    expect(interrupted.apply).toHaveBeenCalledTimes(1)
  })

  it('does not record an attempt twice when applying a waiting worker did not reload', async () => {
    const apply = vi.fn(async () => false)
    const h = recovery({ apply })
    expect(await recoverChunkFailure(chunk, h.deps)).toBe('offer')
    expect(apply).toHaveBeenCalledTimes(1)
    expect(hasChunkAttempt(h.deps.storage, 'build-a', '/profile/shelf')).toBe(true)
    expect(await recoverChunkFailure(chunk, h.deps)).toBe('offer')
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it('is wired through the app-wide chunk hook and the places that catch a chunk, and never clears the caches', () => {
    const plugin = read('../app/plugins/app-update.client.ts')
    expect(plugin).toMatch(/nuxtApp\.hook\('app:chunkError'/)
    expect(plugin).toContain('recoverFromChunkFailure')
    const store = read('../app/stores/appUpdate.ts')
    expect(store).toContain('recoverChunkFailure(error, {')
    expect(store).not.toMatch(/caches\.delete|caches\.clear|serviceWorker\.unregister|localStorage\.clear/)
    for (const path of [
      '../app/components/shelf/RowCard.vue',
      '../app/pages/profile/shelf.vue',
      '../app/pages/friends/[member]/shelf.vue',
      '../app/components/friends/BothRead.vue',
      '../app/pages/book/[key].vue',
    ]) {
      const source = read(path)
      expect(source, path).toContain('useChunkRecovery()')
      expect(source, path).toMatch(/void recover\(/)
      expect(source, path).toContain("t('common.updateAndRetry')")
    }
    // Sentry's SDK chunk stays non-fatal: its plugin still swallows the import failure, and recovery ignores it.
    expect(read('../app/plugins/sentry.client.ts')).toContain('.catch(() => undefined)')
  })
})

describe('the service worker setup', () => {
  const config = read('../nuxt.config.ts')
  // The worker is built from sw/sw.js (`pwa.buildSW.swSrc`), which importScripts the feature scripts.
  const sw = read('../sw/sw.js')

  it('asks before an update takes over: prompt mode, no skipWaiting on install, and the first install claims the page', () => {
    expect(config).toMatch(/registerType:\s*'prompt'/)
    expect(sw).toMatch(/clientsClaim\(\)/)
    expect(sw).not.toMatch(/skipWaiting/)
  })

  it('leaves Nuxt’s own hourly outdated-build reload off: it would land on the old cached shell', () => {
    expect(config).toMatch(/checkOutdatedBuildInterval:\s*false/)
  })

  it('keeps background sync, the share target and Web Push in the generated worker', () => {
    expect(config).toMatch(/strategies:\s*'buildSW'/)
    expect(sw).toContain("importScripts('/sw-sync.js', '/sw-share.js', '/sw-push.js')")
    expect(read('../public/sw-sync.js')).toContain("addEventListener('sync'")
    expect(read('../public/sw-push.js')).toContain("addEventListener('push'")
  })

  it('keeps the reader’s chunks out of the precache (#341: they are fetched, and guarded, when they are needed)', () => {
    expect(config).toMatch(/globIgnores:.*'\*\*\/ebook-reader\*\.js'/)
  })
})

describe('the Cloudflare Pages headers (public/_headers)', () => {
  /** `{ '/sw.js': { 'Cache-Control': 'no-cache' } }` */
  const rules: Record<string, Record<string, string>> = {}
  let current = ''
  for (const raw of read('../public/_headers').split('\n')) {
    const line = raw.trimEnd()
    if (!line.trim() || line.trim().startsWith('#')) continue
    if (!/^\s/.test(line)) rules[(current = line.trim())] = {}
    else {
      const [name, ...value] = line.trim().split(':')
      rules[current]![name!.trim()] = value.join(':').trim()
    }
  }

  // The worker and the scripts it imports have fixed names, and `importScripts` goes through the HTTP
  // cache: without `no-cache` a change to one of them could take hours to be seen, and the app would
  // never learn that a release is waiting (docs/parity.md "App update"). Live on libellus.fabkho.dev,
  // read 2026-10-14: `curl -sI https://libellus.fabkho.dev/sw.js` answers `cache-control: no-cache`.
  it('revalidates the worker, what it imports and the manifest every time', () => {
    for (const path of ['/sw.js', '/sw-sync.js', '/sw-share.js', '/sw-push.js', '/manifest.webmanifest']) {
      expect(rules[path]?.['Cache-Control'], path).toBe('no-cache')
    }
  })

  it('sends no Referer from a buddy read link’s page (the token is in the path), and takes the platform’s default off first', () => {
    expect(rules['/t/*']?.['Referrer-Policy']).toBe('no-referrer')
    expect(Object.keys(rules['/t/*'] ?? {})).toContain('! Referrer-Policy')
    // The catch-all keeps what it says; a second value for the same header on /t/* is the platform's merge, which `!` avoids.
    expect(rules['/*']?.['Referrer-Policy']).toBeUndefined()
  })

  // A voice message in a buddy read: the recorder asks the browser for the microphone (a policy that says `microphone=()` refuses it before the
  // member is asked), and the player loads the sound from Supabase Storage by a signed URL (the recording she just made is a blob). The policy
  // only reports for now: it must stay a report (a Content-Security-Policy that blocked would break the page), and say what the app loads.
  it('lets BetterReads itself record and play a voice message, and only that', () => {
    const policy = rules['/*']?.['Permissions-Policy'] ?? ''
    expect(policy).toContain('microphone=(self)')
    expect(policy).toContain('camera=(self)')
    for (const denied of ['geolocation=()', 'payment=()', 'usb=()']) expect(policy).toContain(denied)
    const csp = rules['/*']?.['Content-Security-Policy-Report-Only'] ?? ''
    expect(rules['/*']?.['Content-Security-Policy']).toBeUndefined()
    expect(csp).toMatch(/media-src 'self' blob: https:\/\/\*\.supabase\.co(;|$)/)
    // The upload and the signing are asks of the same origin the rest of the app uses.
    expect(csp).toMatch(/connect-src [^;]*https:\/\/\*\.supabase\.co/)
    // Reporting goes to the Pages Function (issue #142), still report-only; the endpoint is the production address.
    expect(csp).toContain('report-to csp-endpoint')
    expect(csp).toContain('report-uri /csp-report')
    expect(rules['/*']?.['Reporting-Endpoints']).toBe('csp-endpoint="https://betterreads.de/csp-report"')
  })

  it('leaves every /_nuxt/ answer, and with it the cache, to Nitro’s Cloudflare preset', () => {
    // The preset appends its own rules for the hashed chunks and for `builds/*`; Pages merges the values
    // of rules that match one URL, so a `Cache-Control` of ours on the catch-all would fight them.
    expect(Object.keys(rules).filter((path) => path.startsWith('/_nuxt'))).toEqual([])
    expect(rules['/*']?.['Cache-Control']).toBeUndefined()
  })
})
