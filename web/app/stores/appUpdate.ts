import { defineStore } from 'pinia'
import {
  applyUpdate,
  checkForUpdate,
  dueForForegroundCheck,
  latestBuildUrl,
  parseBuildId,
  type CheckDeps,
  type RegistrationLike,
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
 * an update installs itself in the background and the member is told only afterwards, by "What's new", which
 * is about the version actually running. What is left here is what the app knows (`waiting` worker,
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

  function registration(): RegistrationLike | undefined {
    if (!import.meta.client) return undefined
    return useNuxtApp().$pwa?.getSWRegistration?.() as RegistrationLike | undefined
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

  function deps(): CheckDeps {
    return {
      registration: registration(),
      fetchDeployedBuildId,
      runningBuildId: runningBuildId(),
    }
  }

  function run(): Promise<UpdateCheck> {
    inflight ??= checkForUpdate(deps()).finally(() => {
      inflight = null
    })
    return inflight
  }

  /** The browser told us a worker is waiting (`$pwa.needRefresh`). */
  function markWaiting() {
    waiting.value = true
    if (result.value !== 'checking') result.value = 'available'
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
      waiting.value = found.waiting || waiting.value
      outdated.value = found.outdated
      if (available.value) result.value = 'available'
      else if (!found.failed) result.value = 'current'
      else if (manual) result.value = 'failed'
      else if (result.value === 'checking') result.value = 'idle'
      return result.value
    } finally {
      checking.value = false
    }
  }

  /**
   * The Account row's one press: install a waiting worker and reload into it. With none waiting it does
   * nothing and says so (`false`) — the build is on its way and the next start runs it; reloading the same
   * shell is the dead end the owner reported (fifty presses).
   */
  async function apply(): Promise<boolean> {
    if (applying.value) return false
    applying.value = true
    try {
      return await applyUpdate({
        registration: registration(),
        activateWaiting: () => useNuxtApp().$pwa?.updateServiceWorker(true),
        reload: () => window.location.reload(),
        check: run,
      })
    } finally {
      // The reload normally ends this page first; if it did not, she can try again.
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

  async function recoveryLook(): Promise<{ waiting: boolean; outdated: boolean }> {
    await check()
    return { waiting: waiting.value, outdated: outdated.value }
  }

  const inflightRecovery = new Map<string, Promise<ChunkRecoveryOutcome>>()

  /**
   * A lazy chunk of this build could not be loaded (utils/appUpdate.ts has the rules). Looks for a newer
   * build/worker and, once per build and route location, installs a waiting worker and reloads. Otherwise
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
      apply,
    })
      .catch(() => 'ignore' as const)
      .finally(() => inflightRecovery.delete(key))
    inflightRecovery.set(key, run)
    return run
  }

  /** The member's press on "Update and retry": looks now, installs a waiting worker, reloads when one is there. */
  async function retryChunkUpdate(): Promise<ChunkRecoveryOutcome> {
    if (!import.meta.client || applying.value) return 'offer'
    await check()
    return (await apply()) ? 'updating' : 'offer'
  }

  return {
    waiting,
    outdated,
    checking,
    applying,
    result,
    available,
    installable,
    markWaiting,
    check,
    apply,
    recoverFromChunkFailure,
    retryChunkUpdate,
  }
})
