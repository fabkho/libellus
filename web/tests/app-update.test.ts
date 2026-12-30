import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { computed, ref } from 'vue'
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
  hookServiceWorkerLifecycle,
  isAppRegistration,
  resolveServiceWorkerRegistration,
  type ChunkAttemptStorage,
  type ServiceWorkerContainerLike,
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

  it('lets the waiting worker take over, then reloads (after the fallback, if the controller does not change first)', async () => {
    const d = deps(registration({ waiting: true }))
    const done = applyUpdate(d)
    await vi.advanceTimersByTimeAsync(10)
    expect(d.calls).toEqual(['skipWaiting'])
    await vi.advanceTimersByTimeAsync(4_000)
    await done
    expect(d.calls).toEqual(['skipWaiting', 'reload'])
    expect(d.check).not.toHaveBeenCalled()
  })

  it('does not reload when a draft opens during automatic activation', async () => {
    const d = deps(registration({ waiting: true }))
    let canReload = true
    const done = applyUpdate({
      ...d,
      canReload: () => canReload,
      waitForController: async () => { canReload = false },
    })
    expect(await done).toBe(false)
    expect(d.calls).toEqual(['skipWaiting'])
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
    expect(chunkRecovery({ ...base, waiting: false, outdated: true, controllerUpdated: true })).toBe('update')
    expect(chunkRecovery({ ...base, waiting: false, outdated: false, controllerUpdated: true })).toBe('ignore')
    expect(chunkRecovery({ ...base, waiting: false, outdated: true, controllerUpdated: true, busy: true })).toBe('offer')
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
    ]) {
      const source = read(path)
      expect(source, path).toContain('useChunkRecovery()')
      expect(source, path).toMatch(/void recover\(/)
      expect(source, path).toContain("t('common.updateAndRetry')")
    }
    // The Book page's recovery lives in the shared detail body and its setup.
    const bookOwner = `${read('../app/components/book/DetailBody.vue')}\n${read('../app/components/book/DetailActions.vue')}\n${read('../app/composables/useBookDetailContent.ts')}`
    expect(bookOwner, 'book detail').toContain('useChunkRecovery()')
    expect(bookOwner, 'book detail').toMatch(/void recover\(/)
    expect(bookOwner, 'book detail').toContain("t('common.updateAndRetry')")
    // Sentry's SDK chunk stays non-fatal: its plugin still swallows the import failure, and recovery ignores it.
    expect(read('../app/plugins/sentry.client.ts')).toContain('.catch(() => undefined)')
  })
})

describe('the service worker setup', () => {
  const config = read('../nuxt.config.ts')
  // The worker is built from sw/sw.js (`pwa.buildSW.swSrc`), which importScripts the feature scripts.
  const sw = read('../sw/sw.js')

  it('asks before an update takes over: prompt mode, conditional SKIP_WAITING only, and the first install claims the page', () => {
    expect(config).toMatch(/registerType:\s*'prompt'/)
    expect(sw).toMatch(/clientsClaim\(\)/)
    // Comments mention skipWaiting; the code must call it only from the explicit message listener.
    const code = sw.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(code).not.toMatch(/^\s*self\.skipWaiting\(\)/m)
    expect(code).toMatch(/self\.addEventListener\('message',\s*\(event\)\s*=>\s*\{/)
    const skipLines = code.split('\n').filter((line) => line.includes('self.skipWaiting()'))
    expect(skipLines).toHaveLength(1)
    expect(skipLines[0]).toMatch(/if\s*\(event\.data(?:\?\.| && event\.data\.)type === 'SKIP_WAITING'\)\s*self\.skipWaiting\(\)/)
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
      const rule = rules[current]
      if (!rule || !name) throw new Error(`_headers line outside a section: ${line}`)
      rule[name.trim()] = value.join(':').trim()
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

type FakeRegistration = RegistrationLike & {
  update: ReturnType<typeof vi.fn>
  waiting: WorkerLike | null
  installing: WorkerLike | null
  scriptURL?: string
}

/** A registration stand-in with a controllable update() and scriptURL. */
function fakeRegistration(opts: { waiting?: WorkerLike | null; scriptURL?: string; update?: () => Promise<unknown> } = {}): FakeRegistration {
  const reg: FakeRegistration = {
    waiting: opts.waiting ?? null,
    installing: null,
    scriptURL: opts.scriptURL ?? 'https://app.test/sw.js',
    update: vi.fn(async () => {
      if (opts.update) await opts.update()
    }),
  }
  return reg
}

/** navigator.serviceWorker stand-in: getRegistration, ready, controllerchange listeners. */
function fakeContainer(opts: { found?: RegistrationLike | null; ready?: Promise<RegistrationLike> } = {}) {
  const listeners = new Set<() => void>()
  let controller: unknown = 'old'
  const container = {
    get controller() {
      return controller
    },
    getRegistration: vi.fn(async () => opts.found ?? undefined),
    ready: opts.ready ?? new Promise<RegistrationLike>(() => undefined),
    addEventListener: (_type: 'controllerchange', fn: () => void) => void listeners.add(fn),
    removeEventListener: (_type: 'controllerchange', fn: () => void) => void listeners.delete(fn),
    fire() {
      controller = 'new'
      for (const fn of [...listeners]) fn()
    },
  }
  return container
}

function browserStorage(): Storage {
  const items = new Map<string, string>()
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, String(value)),
    removeItem: (key) => void items.delete(key),
    clear: () => items.clear(),
    key: (index) => [...items.keys()][index] ?? null,
    get length() {
      return items.size
    },
  }
}

describe('the registration adapter (the removed $pwa.getSWRegistration)', () => {
  it('hooks service-worker:registered with {url, registration}, guards the payload, and ignores another worker', () => {
    const handlers: Record<string, (payload?: unknown) => void> = {}
    const app = { hooks: { hook: (name: string, handler: (payload?: unknown) => void) => void (handlers[name] = handler) } }
    const seen: RegistrationLike[] = []
    const activated = vi.fn()
    hookServiceWorkerLifecycle(app, { onRegistered: (registration) => void seen.push(registration), onActivated: activated })

    const reg = fakeRegistration()
    handlers['service-worker:registered']?.({ url: '/sw.js', registration: reg })
    handlers['service-worker:registered']?.({ url: '/sw.js' })
    handlers['service-worker:registered']?.(undefined)
    handlers['service-worker:registered']?.({ url: '/other-sw.js', registration: fakeRegistration({ scriptURL: 'https://app.test/other-sw.js' }) })
    expect(seen).toEqual([reg])
    expect(activated).not.toHaveBeenCalled()

    handlers['service-worker:activated']?.({ url: '/sw.js', registration: reg })
    expect(seen).toEqual([reg, reg])
    expect(activated).toHaveBeenCalledTimes(1)
  })

  it('resolves through getRegistration, then ready with a short timeout, and never throws', async () => {
    const found = fakeRegistration()
    const viaGet = fakeContainer({ found })
    await expect(resolveServiceWorkerRegistration(viaGet)).resolves.toBe(found)
    expect(viaGet.getRegistration).toHaveBeenCalledTimes(1)

    const viaReady = fakeRegistration()
    const readyContainer = fakeContainer({ ready: Promise.resolve(viaReady) })
    await expect(resolveServiceWorkerRegistration(readyContainer)).resolves.toBe(viaReady)

    const other = fakeRegistration({ scriptURL: 'https://app.test/other.js' })
    await expect(resolveServiceWorkerRegistration(fakeContainer({ found: other }))).resolves.toBeUndefined()
    await expect(resolveServiceWorkerRegistration(null)).resolves.toBeUndefined()

    const rejecting = { ...fakeContainer(), ready: Promise.reject(new Error('blocked')) }
    await expect(resolveServiceWorkerRegistration(rejecting)).resolves.toBeUndefined()
    expect(isAppRegistration(found)).toBe(true)
    expect(isAppRegistration(other)).toBe(false)
    expect(isAppRegistration(null)).toBe(false)
  })

  it('gives up on navigator.serviceWorker.ready after the short timeout', async () => {
    vi.useFakeTimers()
    try {
      const container = fakeContainer({ ready: new Promise<RegistrationLike>(() => undefined) })
      const resolving = resolveServiceWorkerRegistration(container, 2_500)
      let settled = false
      void resolving.then(() => void (settled = true))
      await vi.advanceTimersByTimeAsync(2_499)
      expect(settled).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      await expect(resolving).resolves.toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the app update store uses the live registration', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  async function setupStore(
    opts: {
      container?: ServiceWorkerContainerLike | null
      pwa?: { updateServiceWorker?: (reloadPage?: boolean) => Promise<void> | void }
      deployedId?: string | null
      fetch?: ReturnType<typeof vi.fn>
    } = {},
  ) {
    const reload = vi.fn()
    const fakeWindow = { location: { reload }, localStorage: browserStorage() }
    const pwa = opts.pwa ?? { updateServiceWorker: vi.fn(async () => undefined) }
    vi.stubGlobal('ref', ref)
    vi.stubGlobal('computed', computed)
    vi.stubGlobal('useNuxtApp', () => ({ $pwa: pwa }))
    vi.stubGlobal('useRuntimeConfig', () => ({ app: { baseURL: '/', buildAssetsDir: '/_nuxt/', buildId: 'old' } }))
    vi.stubGlobal('useModalShown', () => ref(false))
    vi.stubGlobal('window', fakeWindow)
    const navigatorMock: Record<string, unknown> = { onLine: true }
    if (opts.container) navigatorMock.serviceWorker = opts.container
    vi.stubGlobal('navigator', navigatorMock)
    const fetchMock =
      opts.fetch ??
      vi.fn(async () => ({ ok: opts.deployedId !== null, json: async () => ({ id: opts.deployedId ?? 'old' }) }))
    vi.stubGlobal('fetch', fetchMock)
    setActivePinia(createPinia())
    const { useAppUpdateStore } = await import('~/stores/appUpdate')
    const store = useAppUpdateStore()
    return { store, reload, pwa, fetchMock }
  }

  it('uses the registration stored by the hook to call update() and see the waiting worker', async () => {
    const reg = fakeRegistration()
    reg.update.mockImplementation(async () => {
      reg.waiting = worker('installed')
    })
    const container = fakeContainer({ found: reg })
    const { store } = await setupStore({ container })
    const handlers: Record<string, (payload?: unknown) => void> = {}
    hookServiceWorkerLifecycle(
      { hooks: { hook: (name, handler) => void (handlers[name] = handler) } },
      { onRegistered: (registration) => store.setRegistration(registration) },
    )
    handlers['service-worker:registered']?.({ url: '/sw.js', registration: reg })

    expect(await store.check({ manual: true })).toBe('available')
    expect(store.waiting).toBe(true)
    expect(reg.update).toHaveBeenCalledTimes(1)
    expect(container.getRegistration).not.toHaveBeenCalled()
  })

  it('falls back to navigator.serviceWorker.getRegistration() and ready when no hook fired', async () => {
    const reg = fakeRegistration({ waiting: worker('installed') })
    const container = fakeContainer({ found: reg })
    const { store } = await setupStore({ container })
    expect(await store.check({ manual: true })).toBe('available')
    expect(store.waiting).toBe(true)
    expect(container.getRegistration).toHaveBeenCalledTimes(1)

    const readyReg = fakeRegistration({ waiting: worker('installed') })
    const readyContainer = fakeContainer({ ready: Promise.resolve(readyReg) })
    const second = await setupStore({ container: readyContainer })
    expect(await second.store.check({ manual: true })).toBe('available')
    expect(second.store.waiting).toBe(true)
  })

  it('works without service workers (SSR/no-SW guards): the build id alone still answers', async () => {
    const { store } = await setupStore({ container: null, deployedId: 'old' })
    expect(await store.check({ manual: true })).toBe('current')
    expect(store.waiting).toBe(false)
    expect(await store.apply()).toBe(false)
  })

  it('clears sticky waiting when the registration no longer has a waiting worker', async () => {
    const reg = fakeRegistration({ waiting: worker('installed') })
    const container = fakeContainer({ found: reg })
    const { store } = await setupStore({ container })
    await store.check({ manual: true })
    expect(store.waiting).toBe(true)
    reg.waiting = null
    await store.check({ manual: true })
    expect(store.waiting).toBe(false)
    expect(store.result).toBe('current')
  })

  it('treats needRefresh as a hint and does not claim ready without a waiting worker', async () => {
    const reg = fakeRegistration()
    const container = fakeContainer({ found: reg })
    const { store } = await setupStore({ container })
    store.markWaiting()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(store.waiting).toBe(false)
    expect(store.result).not.toBe('available')

    reg.waiting = worker('installed')
    store.markWaiting()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(store.waiting).toBe(true)
    expect(store.result).toBe('available')
  })

  it('clears waiting and reconciles when the controller changes', async () => {
    const reg = fakeRegistration({ waiting: worker('installed') })
    const container = fakeContainer({ found: reg })
    const { store } = await setupStore({ container })
    await store.check({ manual: true })
    reg.waiting = null
    store.onControllerChange()
    expect(store.waiting).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(store.waiting).toBe(false)
    expect(store.result).toBe('current')
  })

  it('activates a waiting worker once and reloads on controllerchange (no double reload)', async () => {
    const reg = fakeRegistration({ waiting: worker('installed') })
    const container = fakeContainer({ found: reg })
    const updateServiceWorker = vi.fn(async () => {
      container.fire()
    })
    const { store, reload } = await setupStore({ container, pwa: { updateServiceWorker } })
    expect(await store.apply()).toBe(true)
    expect(updateServiceWorker).toHaveBeenCalledWith(true)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(store.applying).toBe(false)
  })

  it('falls back to a reload after the timeout when the controller does not change', async () => {
    vi.useFakeTimers()
    const reg = fakeRegistration({ waiting: worker('installed') })
    const container = fakeContainer({ found: reg })
    const updateServiceWorker = vi.fn(async () => undefined)
    const { store, reload } = await setupStore({ container, pwa: { updateServiceWorker } })
    const applied = store.apply()
    await vi.advanceTimersByTimeAsync(4_000)
    await expect(applied).resolves.toBe(true)
    expect(reload).toHaveBeenCalledTimes(1)
    expect(store.applying).toBe(false)
  })

  it('reloads nothing when no worker waits, and reports an update on its way instead of ready', async () => {
    const reg = fakeRegistration()
    const container = fakeContainer({ found: reg })
    const updateServiceWorker = vi.fn(async () => undefined)
    const { store, reload } = await setupStore({
      container,
      pwa: { updateServiceWorker },
      deployedId: 'new',
    })
    expect(await store.apply()).toBe(false)
    expect(updateServiceWorker).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
    expect(store.waiting).toBe(false)
    expect(store.outdated).toBe(true)
    expect(store.result).toBe('available')
    expect(store.installable).toBe(false)
  })

  it('guards a double press while applying', async () => {
    const reg = fakeRegistration({ waiting: worker('installed') })
    const container = fakeContainer({ found: reg })
    let release!: () => void
    const updateServiceWorker = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        }),
    )
    const { store, reload } = await setupStore({ container, pwa: { updateServiceWorker } })
    const first = store.apply()
    expect(store.applying).toBe(true)
    expect(await store.apply()).toBe(false)
    await vi.waitFor(() => expect(updateServiceWorker).toHaveBeenCalledTimes(1))
    container.fire()
    release()
    await expect(first).resolves.toBe(true)
    expect(updateServiceWorker).toHaveBeenCalledTimes(1)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('updates the store to failed when activation throws and retry returns an offer', async () => {
    const reg = fakeRegistration({ waiting: worker('installed') })
    const container = fakeContainer({ found: reg })
    const updateServiceWorker = vi.fn(async () => {
      throw new Error('activation failed')
    })
    const { store, reload } = await setupStore({ container, pwa: { updateServiceWorker } })
    expect(await store.apply()).toBe(false)
    expect(store.result).toBe('failed')
    expect(store.applying).toBe(false)
    expect(reload).not.toHaveBeenCalled()
    expect(await store.retryChunkUpdate()).toBe('offer')
    expect(store.result).toBe('failed')
  })

  it('does not depend on the removed getSWRegistration and hooks the PWA lifecycle', () => {
    const store = read('../app/stores/appUpdate.ts')
    const plugin = read('../app/plugins/app-update.client.ts')
    expect(store).not.toContain('getSWRegistration')
    expect(plugin).not.toContain('getSWRegistration')
    expect(plugin).toContain('hookServiceWorkerLifecycle')
    expect(plugin).toContain("addEventListener('controllerchange'")
  })
})
