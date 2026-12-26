// Finding and applying a new release of the installed app (docs/parity.md, "App update"). Plain
// TypeScript with everything it touches handed in, so Vitest runs it in Node with a stand-in service
// worker registration; the store (stores/appUpdate.ts) and the plugin (plugins/app-update.client.ts)
// put the real browser behind it.
//
// Two independent signals say "there is a new version":
//  1. a service worker that has installed and waits (`registration.waiting`) — what actually has the
//     new files, and what "Update now" activates;
//  2. the build id the server deploys now (`/_nuxt/builds/latest.json`) differing from the one this page
//     was built with. A plain `fetch`, so it does not depend on service worker lifecycle events, which an
//     installed iPhone app resumes without (no navigation, no new check). It also tells the page when the
//     browser's own worker check has not run yet; a hit forces `registration.update()` anyway.

import { describeError, isChunkError } from '../data/errorLog'

/** While the app stays open: how often it looks again. */
export const CHECK_INTERVAL_MS = 30 * 60_000
/** Coming back to the foreground looks again at most this often (a quick app switch is not a visit). */
export const FOREGROUND_GAP_MS = 60_000
/** How long a check waits for a worker that is installing to finish. */
export const INSTALL_WAIT_MS = 15_000
/** The app waits this long for the new controller before requesting its one reload. */
export const RELOAD_FALLBACK_MS = 4_000

export interface WorkerLike {
  state: string
  addEventListener(type: 'statechange', listener: () => void): void
  removeEventListener(type: 'statechange', listener: () => void): void
}

/** What of a `ServiceWorkerRegistration` the logic needs. */
export interface RegistrationLike {
  update(): Promise<unknown>
  readonly waiting: WorkerLike | null
  readonly installing: WorkerLike | null
  /** The worker's address (`/sw.js` in the app); optional for stand-ins. */
  readonly scriptURL?: string
}

/** What of `navigator.serviceWorker` the registration lookup needs. */
export interface ServiceWorkerContainerLike {
  readonly controller: unknown
  getRegistration?(scope?: string): Promise<RegistrationLike | undefined>
  readonly ready: Promise<RegistrationLike>
  addEventListener(type: 'controllerchange', listener: () => void): void
  removeEventListener(type: 'controllerchange', listener: () => void): void
}

/** How long a lookup waits for `navigator.serviceWorker.ready` when there is no registration yet. */
export const REGISTRATION_READY_TIMEOUT_MS = 2_500

/** A real registration of the app's own worker (another scope's worker is not ours). */
export function isAppRegistration(value: unknown): value is RegistrationLike {
  if (!value || typeof value !== 'object') return false
  const registration = value as Partial<RegistrationLike>
  if (typeof registration.update !== 'function') return false
  const script = registration.scriptURL
  return typeof script !== 'string' || !script || /\/sw\.js(?:[?#]|$)/.test(script)
}

/**
 * Finds the page's registration without relying on a removed plugin helper: `getRegistration()` first
 * (a registration that is already there), then `ready` raced with a short timeout (the hook may have
 * been missed and the registration may still be starting). Never throws; returns undefined without
 * service workers or when neither answers.
 */
export async function resolveServiceWorkerRegistration(
  container: ServiceWorkerContainerLike | null | undefined,
  readyTimeoutMs = REGISTRATION_READY_TIMEOUT_MS,
): Promise<RegistrationLike | undefined> {
  if (!container) return undefined
  try {
    const found = await container.getRegistration?.()
    if (isAppRegistration(found)) return found
  } catch {
    // an unreadable lookup falls through to `ready`
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeout = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), readyTimeoutMs)
    })
    const found = await Promise.race([container.ready.then((r) => (isAppRegistration(r) ? r : undefined)), timeout])
    if (isAppRegistration(found)) return found
  } catch {
    // `ready` refused (unsupported or blocked)
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
  return undefined
}

/** The shape of the Nuxt hooks the PWA module calls around registration. */
export interface NuxtHooksLike {
  hook(name: string, handler: (payload?: unknown) => void): void
}

export interface ServiceWorkerHookHandlers {
  onRegistered?: (registration: RegistrationLike) => void
  onActivated?: (registration?: RegistrationLike) => void
}

/** Hooks `service-worker:registered` (and activation) and guards a missing registration or payload. */
export function hookServiceWorkerLifecycle(app: { hooks: NuxtHooksLike }, handlers: ServiceWorkerHookHandlers): void {
  const payloadRegistration = (payload: unknown) => {
    const registration = (payload as { registration?: unknown } | null | undefined)?.registration
    return isAppRegistration(registration) ? registration : undefined
  }
  app.hooks.hook('service-worker:registered', (payload) => {
    const registration = payloadRegistration(payload)
    if (registration) handlers.onRegistered?.(registration)
  })
  app.hooks.hook('service-worker:activated', (payload) => {
    const registration = payloadRegistration(payload)
    if (registration) handlers.onRegistered?.(registration)
    handlers.onActivated?.(registration)
  })
}

/** The build id inside `latest.json` (`{ id, timestamp }`), null for anything else. */
export function parseBuildId(json: unknown): string | null {
  if (!json || typeof json !== 'object') return null
  const id = (json as { id?: unknown }).id
  return typeof id === 'string' && id.trim() ? id.trim() : null
}

/**
 * The deployed build is not the one running. Build ids are random (no order), so any difference counts;
 * an unreadable answer (offline, no file: null) never does, and neither does a page that does not know
 * its own id.
 */
export function isOutdated(running: string, deployed: string | null): boolean {
  return Boolean(running) && deployed !== null && deployed !== running
}

/** Where the build id is served: `<buildAssetsDir>builds/latest.json` (`/_nuxt/builds/latest.json`). */
export function latestBuildUrl(baseURL: string, buildAssetsDir: string): string {
  const join = (a: string, b: string) => `${a.replace(/\/+$/, '')}/${b.replace(/^\/+/, '')}`
  return join(join(baseURL || '/', buildAssetsDir || '/_nuxt/'), 'builds/latest.json')
}

/** A look because the app came back to the foreground: not if one was made a moment ago. */
export function dueForForegroundCheck(now: number, lastCheckAt: number | null, gapMs = FOREGROUND_GAP_MS): boolean {
  return lastCheckAt === null || now - lastCheckAt >= gapMs
}


export interface UpdateCheck {
  /** A new worker has installed and waits for her go. */
  waiting: boolean
  /** The server deploys another build than the one running. */
  outdated: boolean
  /** Nothing could be learned (offline, no worker and no `latest.json`). */
  failed: boolean
}

export interface CheckDeps {
  /** The page's registration; none in dev, in a browser without service workers, or before it registered. */
  registration: RegistrationLike | null | undefined
  /** The build id the server deploys now; null when it cannot be read. */
  fetchDeployedBuildId: () => Promise<string | null>
  /** The id this page was built with. */
  runningBuildId: string
  installWaitMs?: number
}

/** Resolves when `worker` has finished installing (or failed, or the wait is over). */
export function whenInstalled(worker: WorkerLike | null, waitMs = INSTALL_WAIT_MS): Promise<void> {
  if (!worker || worker.state !== 'installing') return Promise.resolve()
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      worker.removeEventListener('statechange', onChange)
      resolve()
    }
    const onChange = () => {
      if (worker.state !== 'installing') done()
    }
    const timer = setTimeout(done, waitMs)
    worker.addEventListener('statechange', onChange)
  })
}

/**
 * Looks now: asks the browser for a newer worker (`registration.update()`, which fetches `sw.js` past
 * every cache), reads the deployed build id, and reports what it found. A worker that installs during the
 * wait is counted, so the caller can answer "you have the latest version" with confidence.
 */
export async function checkForUpdate(deps: CheckDeps): Promise<UpdateCheck> {
  const { registration } = deps
  const swLook = (async () => {
    if (!registration) return false
    try {
      await registration.update()
      await whenInstalled(registration.installing, deps.installWaitMs)
      return true
    } catch {
      return false
    }
  })()
  const deployed = await deps.fetchDeployedBuildId().catch(() => null)
  const swAnswered = await swLook
  const outdated = isOutdated(deps.runningBuildId, deployed)
  // A deployed build the page does not run, with no worker installed for it yet: ask again, it is
  // probably on its way (the file and `latest.json` change together, but the browser may have checked
  // `sw.js` a moment before the deploy finished).
  if (outdated && registration && !registration.waiting && !registration.installing) {
    try {
      await registration.update()
      await whenInstalled(registration.installing, deps.installWaitMs)
    } catch {
      // the id alone already says it
    }
  }
  return {
    waiting: Boolean(registration?.waiting),
    outdated,
    failed: deployed === null && !swAnswered,
  }
}

export interface ApplyDeps {
  registration: RegistrationLike | null | undefined
  /** Re-reads the registration after a look (the hook or navigator may have supplied it then). */
  resolveRegistration?: () => Promise<RegistrationLike | undefined>
  /** vite-pwa's `updateServiceWorker(true)`: posts SKIP_WAITING and lets the new worker take over. */
  activateWaiting: () => Promise<void> | void
  reload: () => void
  /** Automatic recovery rechecks that nothing opened while the worker was taking over. */
  canReload?: () => boolean
  check: () => Promise<UpdateCheck>
  /** Resolves when the new worker controls the page (`controllerchange`) or after the timeout. */
  waitForController?: (timeoutMs: number) => Promise<void>
  reloadFallbackMs?: number
}

/**
 * Profile → "Check for new version": make sure the newest worker waits (look once more if none
 * does), let it take over and reload — but only when a worker waits. Nothing is unregistered
 * or cleared, so her session stays and the registration keeps the caches it owns. With no
 * worker to activate (dev; a deploy the browser has not picked up yet; an outdated build with
 * no waiting worker) it does nothing: reloading the same old shell is the fifty-presses dead
 * end (docs/proposals/app-update-2026-11-18.md). Returns whether it reloaded.
 */
export async function applyUpdate(deps: ApplyDeps): Promise<boolean> {
  const resolve = () => (deps.resolveRegistration ? deps.resolveRegistration() : Promise.resolve(deps.registration ?? undefined))
  let registration = await resolve()
  if (!registration?.waiting) {
    await deps.check()
    // The look may have supplied the registration (or a worker may have started waiting).
    registration = await resolve()
  }
  if (registration?.waiting) {
    if (deps.canReload?.() === false) return false
    await deps.activateWaiting()
    const waitMs = deps.reloadFallbackMs ?? RELOAD_FALLBACK_MS
    if (deps.waitForController) await deps.waitForController(waitMs)
    else await new Promise((resolve) => setTimeout(resolve, waitMs))
    if (deps.canReload?.() === false) return false
    deps.reload()
    return true
  }
  return false
}

// ------------------------------------------------------------------ a lazy chunk gone after a deploy
//
// A page that kept running across a deploy still names the old build's hashed chunks. A lazy import of
// a chunk that was not precached (Regal, the reader, zxing, the Realtime client) then fails, as a 404 or
// the shell's HTML in a script's place. The app cannot bring the old file back; it can install the
// waiting worker and reload into the build that has its files. This path is shared by the places that
// catch such a failure (composables/useChunkRecovery.ts) and the `app:chunkError` hook
// (plugins/app-update.client.ts), and reuses the build identity and worker checks above.
//
// Rules: never for an offline/transient failure or with no newer build/worker known; never for telemetry
// (a Sentry SDK chunk must not reload the app); at most one automatic attempt per build and location (a
// reload loop guard, kept on the device so a reload of the same old shell does not try again); and with
// a sheet, reader or text field open it waits for the member (`offer`), so unsaved input is not reloaded
// away. Nothing is cleared or unregistered: the caches, the device copy and the offline outbox stay.

/** Where one build's automatic chunk-recovery attempts are remembered (`localStorage` in the app). */
export const CHUNK_ATTEMPTS_KEY = 'libellus.chunkUpdateAttempts'

/** The storage the attempt record uses (`localStorage`); the store adds an in-memory fallback. */
export interface ChunkAttemptStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** The message of a chunk failure, or null for any other error. Reuses the error log's definition. */
export function chunkFailureMessage(error: unknown): string | null {
  const { message } = describeError(error)
  if (isChunkError(message)) return message
  // The reader fetches its own build's files before importing them (data/reader/files.ts): a file a
  // release took away rejects as `_nuxt/ebook-reader…: 404`, the same stale-build failure before `import()`.
  if (/(?:^|[\s/])_nuxt\/[\w.-]+\.(?:js|css): 404(?:\s|$)/.test(message)) return message
  return null
}

/** A failed fetch of the telemetry SDK's own chunk: never worth an update, let alone a reload. */
export function isTelemetryChunkError(message: string): boolean {
  return /\bsentry[.-][\w-]+\.js\b/i.test(message)
}

export type ChunkRecoveryDecision = 'ignore' | 'offer' | 'update'

export interface ChunkRecoveryFacts {
  /** A lazy chunk of this build could not be loaded. */
  chunkError: boolean
  /** The failure is the telemetry SDK's chunk. */
  telemetry: boolean
  /** The browser has a connection: an offline failure is not a stale deploy. */
  online: boolean
  /** The id this page was built with; empty in dev. */
  runningBuildId: string
  /** A newer worker waits for SKIP_WAITING. */
  waiting: boolean
  /** A replacement controller already took over this document (another tab applied an update). */
  controllerUpdated?: boolean
  /** The server deploys another build than this page runs. */
  outdated: boolean
  /** An automatic attempt was already made for this build and location. */
  attempted: boolean
  /** A sheet, reader or text field is open: do not reload under unsaved input. */
  busy: boolean
}

/** What to do about a chunk failure: nothing, offer "Update and retry", or perform it once automatically. */
export function chunkRecovery(facts: ChunkRecoveryFacts): ChunkRecoveryDecision {
  if (!facts.chunkError || facts.telemetry || !facts.online || !facts.runningBuildId) return 'ignore'
  if (!facts.waiting && !facts.outdated) return 'ignore'
  if ((facts.waiting || (facts.controllerUpdated && facts.outdated)) && !facts.attempted && !facts.busy) return 'update'
  return 'offer'
}

/** Whether reloading would take away something the member is writing or has open (a sheet or the reader). */
export function reloadWouldInterrupt(active: { tagName?: string; isContentEditable?: boolean } | null, modalShown: boolean): boolean {
  if (modalShown) return true
  if (!active) return false
  return active.isContentEditable === true || /^(INPUT|TEXTAREA|SELECT)$/i.test(active.tagName ?? '')
}

/** The locations already attempted for `buildId` in the stored record (none for another build). */
export function chunkAttempts(raw: string | null, buildId: string): string[] {
  if (!buildId) return []
  try {
    const parsed = JSON.parse(raw ?? '') as { buildId?: unknown; locations?: unknown }
    if (parsed.buildId !== buildId || !Array.isArray(parsed.locations)) return []
    return parsed.locations.filter((location): location is string => typeof location === 'string')
  } catch {
    return []
  }
}

/** Whether this build and location already had its automatic attempt. */
export function hasChunkAttempt(storage: ChunkAttemptStorage | null, buildId: string, location: string): boolean {
  if (!storage) return false
  let raw: string | null = null
  try {
    raw = storage.getItem(CHUNK_ATTEMPTS_KEY)
  } catch {
    return false
  }
  return chunkAttempts(raw, buildId).includes(location)
}

/** Remembers one attempt for `buildId` and `location`, keeping no record of older builds. */
export function markChunkAttempt(storage: ChunkAttemptStorage | null, buildId: string, location: string): void {
  if (!storage || !buildId) return
  let raw: string | null = null
  try {
    raw = storage.getItem(CHUNK_ATTEMPTS_KEY)
  } catch {
    raw = null
  }
  const locations = chunkAttempts(raw, buildId)
  if (locations.includes(location)) return
  try {
    storage.setItem(CHUNK_ATTEMPTS_KEY, JSON.stringify({ buildId, locations: [...locations, location] }))
  } catch {
    // Storage full or blocked: the store remembers this session's attempts in memory too.
  }
}

export type ChunkRecoveryOutcome = 'ignore' | 'offer' | 'updating'

export interface ChunkRecoveryDeps {
  /** Where in the app the failure happened (the route pattern); the unit of the one automatic attempt. */
  location: string
  runningBuildId: string
  online: boolean
  /** Whether reloading now would interrupt the member, asked after the look, once a worker may be ready. */
  busy: () => boolean
  storage: ChunkAttemptStorage | null
  /** Looks for a waiting worker / a newer build, and updates the store's signals. */
  check: () => Promise<{ waiting: boolean; outdated: boolean; controllerUpdated?: boolean }>
  /** Applies a waiting or already active update; resolves whether it did. */
  apply: () => Promise<boolean>
}

/**
 * The shared recovery action after a lazy import failed. `updating` means it is installing a waiting
 * worker and reloading; `offer` means the member should be offered "Update and retry" (a newer build is
 * known but no worker waits yet, or this build/location already had its automatic attempt, or reloading
 * would interrupt); `ignore` means not a chunk failure, offline, telemetry, or no newer build/worker.
 */
export async function recoverChunkFailure(error: unknown, deps: ChunkRecoveryDeps): Promise<ChunkRecoveryOutcome> {
  const message = chunkFailureMessage(error)
  if (!message || isTelemetryChunkError(message) || !deps.online || !deps.runningBuildId) return 'ignore'
  let found: Awaited<ReturnType<ChunkRecoveryDeps['check']>>
  try {
    found = await deps.check()
  } catch {
    return 'ignore'
  }
  const decision = chunkRecovery({
    chunkError: true,
    telemetry: false,
    online: true,
    runningBuildId: deps.runningBuildId,
    waiting: found.waiting,
    controllerUpdated: found.controllerUpdated,
    outdated: found.outdated,
    attempted: hasChunkAttempt(deps.storage, deps.runningBuildId, deps.location),
    busy: deps.busy(),
  })
  if (decision === 'ignore') return 'ignore'
  if (decision === 'offer') return 'offer'
  markChunkAttempt(deps.storage, deps.runningBuildId, deps.location)
  try {
    return (await deps.apply()) ? 'updating' : 'offer'
  } catch {
    return 'offer'
  }
}
