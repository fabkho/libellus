import { defineStore } from 'pinia'
import {
  applyUpdate,
  checkForUpdate,
  dueForForegroundCheck,
  isAppRegistration,
  latestBuildUrl,
  parseBuildId,
  resolveServiceWorkerRegistration,
  type RegistrationLike,
  type ServiceWorkerContainerLike,
  type UpdateCheck,
  recoverChunkFailure,
  reloadWouldInterrupt,
  type ChunkAttemptStorage,
  type ChunkRecoveryOutcome,
} from '~/utils/appUpdate'

/** What the last look found; `idle` before any. */
export type UpdateResult = 'idle' | 'checking' | 'current' | 'available' | 'failed'

/**
 * A new release of the installed app (utils/appUpdate.ts has the logic, docs/parity.md "App update" the
 * rules). **There is no sheet any more** (the owner, 2026-11-18, docs/proposals/app-update-2026-11-18.md):
 * an update installs itself in the background and the member can read what changed in Settings → Version ·
 * What's new, which is about the version actually running. What is left here is what the app knows (`waiting` worker,
 * `outdated` build) and the one place a member can ask on purpose, the Profile's Account row.
 *
 * `waiting` and `outdated` are deliberately different, because only one of them can be acted on with
 * `skipWaiting` off: a `waiting` worker is an update one press will install; an `outdated` build with no
 * worker is an update on its way, which the browser will fetch and the next start will run. The Account row
 * says which.
 */
export const useAppUpdateStore = defineStore('appUpdate', () => {
  /** A new service worker has installed and waits. */
  const waiting = ref(false)
  /** The server deploys another build than this page runs. */
  const outdated = ref(false)
  const checking = ref(false)
  const applying = ref(false)
  const result = ref<UpdateResult>('idle')

  /** Either kind of news: what the Account row reports. Never something that takes the screen. */
  const available = computed(() => waiting.value || outdated.value)
  /** An update one press will install now (`skipWaiting` off: only a waiting worker can be activated). */
  const installable = computed(() => waiting.value)

  let lastCheckAt: number | null = null
  let inflight: Promise<UpdateCheck> | null = null
  /** The page's one registration, from the PWA hook or the navigator fallback. */
  let cachedRegistration: RegistrationLike | undefined
  let resolvingRegistration: Promise<RegistrationLike | undefined> | null = null

  function serviceWorkerContainer(): ServiceWorkerContainerLike | null {
    if (!import.meta.client || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null
    const serviceWorker = navigator.serviceWorker as unknown as ServiceWorkerContainerLike | undefined
    return serviceWorker ?? null
  }

  let controller = serviceWorkerContainer()?.controller
  let controllerUpdated = false

  function setRegistration(registration: RegistrationLike | null | undefined) {
    if (isAppRegistration(registration)) cachedRegistration = registration
  }

  /**
   * The registration the update logic works with: the one the PWA plugin reported, else
   * `navigator.serviceWorker.getRegistration()`, else `ready` with a short timeout (utils/appUpdate.ts).
   * Never depends on the PWA plugin's removed registration getter.
   */
  async function resolveRegistration(): Promise<RegistrationLike | undefined> {
    if (cachedRegistration) return cachedRegistration
    if (resolvingRegistration) return resolvingRegistration
    const container = serviceWorkerContainer()
    if (!container) return undefined
    resolvingRegistration = resolveServiceWorkerRegistration(container)
      .then((found) => {
        if (found) cachedRegistration = found
        return found
      })
      .finally(() => {
        resolvingRegistration = null
      })
    return resolvingRegistration
  }

  /** The build id the server deploys now: a plain request past every cache, so no worker event is needed. */
  async function fetchDeployedBuildId(): Promise<string | null> {
    const { baseURL, buildAssetsDir } = useRuntimeConfig().app
    try {
      const response = await fetch(`${latestBuildUrl(baseURL, buildAssetsDir)}?t=${Date.now()}`, { cache: 'no-store' })
      return response.ok ? parseBuildId(await response.json()) : null
    } catch {
      return null
    }
  }

  async function run(): Promise<UpdateCheck> {
    if (!inflight) {
      inflight = (async () => {
        const registration = await resolveRegistration()
        return checkForUpdate({
          registration,
          fetchDeployedBuildId,
          runningBuildId: runningBuildId(),
        })
      })().finally(() => {
        inflight = null
      })
    }
    return inflight
  }

  /** Checks the waiting worker itself; `needRefresh` is only a hint to look. */
  async function reconcileWaiting() {
    const registration = await resolveRegistration()
    if (!registration) {
      waiting.value = false
      if (result.value === 'available' && !outdated.value) result.value = 'current'
      return
    }
    waiting.value = Boolean(registration.waiting)
    if (waiting.value) {
      if (result.value !== 'checking' && result.value !== 'failed') result.value = 'available'
    } else if (result.value === 'available' && !outdated.value) {
      result.value = 'current'
    }
  }

  /** The browser told us a worker is waiting (`$pwa.needRefresh`): a hint, verified against the registration. */
  function markWaiting() {
    waiting.value = true
    if (result.value !== 'checking' && result.value !== 'failed') result.value = 'available'
    void reconcileWaiting()
  }

  /** The controller changed (a waiting worker took over, here or in another tab): waiting is over. */
  function onControllerChange() {
    const next = serviceWorkerContainer()?.controller
    if (controller && next && controller !== next) controllerUpdated = true
    controller = next
    waiting.value = false
    if (result.value === 'available' && !outdated.value) result.value = 'current'
    void reconcileWaiting()
  }

  /**
   * Looks now. `manual` (the Account row) always looks and shows the answer; `foreground` (the app came
   * back) skips a look made a moment ago. Never throws: a look that learns nothing is `failed`.
   */
  async function check({ manual = false, foreground = false } = {}): Promise<UpdateResult> {
    if (!import.meta.client) return result.value
    if (foreground && !dueForForegroundCheck(Date.now(), lastCheckAt)) return result.value
    lastCheckAt = Date.now()
    checking.value = true
    if (manual) result.value = 'checking'
    try {
      const found = await run()
      // A registration that exists is the truth about waiting; `needRefresh`/an earlier look never sticks.
      waiting.value = found.waiting
      outdated.value = found.outdated
      if (available.value) result.value = 'available'
      else if (!found.failed) result.value = 'current'
      else if (manual) result.value = 'failed'
      else if (result.value === 'checking' || result.value === 'available') result.value = 'idle'
      return result.value
    } finally {
      checking.value = false
    }
  }

  /** Waits for `controllerchange`, or the timeout; `before` catches a change that happened before the listener. */
  function waitForControllerChange(timeoutMs: number, before: unknown): Promise<void> {
    const container = serviceWorkerContainer()
    if (!container) return new Promise((resolve) => setTimeout(resolve, timeoutMs))
    if (container.controller !== before) return Promise.resolve()
    return new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined = undefined
      const finish = () => {
        if (timer !== undefined) clearTimeout(timer)
        container.removeEventListener('controllerchange', finish)
        resolve()
      }
      container.addEventListener('controllerchange', finish)
      if (container.controller !== before) {
        finish()
        return
      }
      timer = setTimeout(finish, timeoutMs)
    })
  }

  /** The patched PWA client posts SKIP_WAITING but never reloads; the store owns the reload. */
  async function activateWaiting(): Promise<void> {
    const pwa = useNuxtApp().$pwa as { updateServiceWorker?: (reloadPage?: boolean) => Promise<void> | void } | undefined
    if (typeof pwa?.updateServiceWorker === 'function') {
      await pwa.updateServiceWorker(true)
      return
    }
    const registration = await resolveRegistration()
    const worker = registration?.waiting as { postMessage?: (message: unknown) => void } | null | undefined
    if (worker?.postMessage) {
      worker.postMessage({ type: 'SKIP_WAITING' })
      return
    }
    throw new Error('No way to activate the waiting worker')
  }

  /**
   * The Account row's one press: install a waiting worker and reload into it. With none waiting it does
   * nothing and says so (`false`) — the build is on its way and the next start runs it; reloading the same
   * shell is the dead end the owner reported (fifty presses).
   */
  function apply(): Promise<boolean> {
    return applyInTab()
  }

  let reloadRequested = false
  async function applyInTab(recovery?: 'automatic' | 'retry'): Promise<boolean> {
    if (applying.value || reloadRequested) return false
    const canReload = () => recovery !== 'automatic' || (onlineNow() && !busyNow())
    const reload = () => {
      window.location.reload()
      reloadRequested = true
    }
    applying.value = true
    const container = serviceWorkerContainer()
    const controllerAtStart = container?.controller
    try {
      const applied = await applyUpdate({
        registration: await resolveRegistration(),
        resolveRegistration,
        activateWaiting,
        reload,
        canReload,
        check: async () => {
          await check({ manual: true })
          return { waiting: waiting.value, outdated: outdated.value, failed: result.value === 'failed' }
        },
        waitForController: (timeoutMs) => waitForControllerChange(timeoutMs, controllerAtStart),
      })
      // An older document can stay open after a peer applied an update. Only chunk recovery can
      // reload it into a controller we saw replace the original; a newer server build alone can't.
      if (!applied && recovery && controllerUpdated && outdated.value && canReload()) {
        reload()
        return true
      }
      if (!applied && result.value === 'available' && !installable.value && !outdated.value) result.value = 'current'
      return applied
    } catch {
      result.value = 'failed'
      return false
    } finally {
      // Only a failed or deferred reload can be retried in this document.
      applying.value = false
    }
  }

  // ------------------------------------------------------------ a lazy chunk gone after a deploy

  /** `localStorage` when it works, plus this session's memory when it does not (blocked or full). */
  const memoryAttempts = new Map<string, string>()
  const attemptStorage: ChunkAttemptStorage = {
    getItem(key) {
      const remembered = memoryAttempts.get(key)
      if (remembered !== undefined) return remembered
      try {
        if (typeof window !== 'undefined') return window.localStorage.getItem(key)
      } catch {
        // private mode or blocked storage: fall back to memory
      }
      return null
    },
    setItem(key, value) {
      memoryAttempts.set(key, value)
      try {
        if (typeof window !== 'undefined') window.localStorage.setItem(key, value)
      } catch {
        // kept in memory for this session
      }
    },
  }

  function runningBuildId(): string {
    return String(useRuntimeConfig().app.buildId ?? '')
  }

  function onlineNow(): boolean {
    return typeof navigator === 'undefined' || navigator.onLine !== false
  }

  /** A reload must not take away a sheet, the reader or a field she is typing in (utils/appUpdate.ts). */
  function busyNow(): boolean {
    let modal = false
    try {
      modal = useModalShown().value
    } catch {
      // outside the app (a store test without the UI layer)
    }
    const active = typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null)
    return reloadWouldInterrupt(active, modal)
  }

  async function recoveryLook() {
    await check()
    return { waiting: waiting.value, outdated: outdated.value, controllerUpdated }
  }

  const inflightRecovery = new Map<string, Promise<ChunkRecoveryOutcome>>()

  /**
   * A lazy chunk of this build could not be loaded (utils/appUpdate.ts has the rules). Looks for a newer
   * build/worker and tries to reload once per build and route location if the update is usable. Otherwise
   * returns `offer` so the affected place can show "Update and retry". Never throws.
   */
  function recoverFromChunkFailure(error: unknown, location: string): Promise<ChunkRecoveryOutcome> {
    if (!import.meta.client) return Promise.resolve('ignore')
    const buildId = runningBuildId()
    const key = `${buildId}:${location}`
    const running = inflightRecovery.get(key)
    if (running) return running
    const run = recoverChunkFailure(error, {
      location,
      runningBuildId: buildId,
      online: onlineNow(),
      busy: busyNow,
      storage: attemptStorage,
      check: recoveryLook,
      apply: () => applyInTab('automatic'),
    })
      .catch(() => 'ignore' as const)
      .finally(() => inflightRecovery.delete(key))
    inflightRecovery.set(key, run)
    return run
  }

  /** The member's press on "Update and retry": looks now, installs a waiting worker, reloads when one is there. */
  async function retryChunkUpdate(): Promise<ChunkRecoveryOutcome> {
    if (!import.meta.client || applying.value) return 'offer'
    try {
      await check()
      return (await applyInTab('retry')) ? 'updating' : 'offer'
    } catch {
      result.value = 'failed'
      return 'offer'
    }
  }

  return {
    waiting,
    outdated,
    checking,
    applying,
    result,
    available,
    installable,
    setRegistration,
    resolveRegistration,
    onControllerChange,
    markWaiting,
    check,
    apply,
    recoverFromChunkFailure,
    retryChunkUpdate,
  }
})
