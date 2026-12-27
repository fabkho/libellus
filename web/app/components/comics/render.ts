/**
 * Bounded render lifecycle for the comic reader surface (U1).
 *
 * One mounted page owns at most one lease. Requests are generation-coded: a visual change
 * (viewport/fit/zoom/rotation/mode/direction) bumps the generation, obsolete in-flight work is
 * aborted, and late results for another generation or another visible window are cancelled and
 * released instead of shown. Evicted pages and `close()` release their leases; errors cross this
 * boundary only as stable `ReaderErrorCode` values (never raw parser messages/details).
 *
 * A window may include lower-priority prefetch targets (`visible: false`) and may retain the
 * previously displayed leases (`retain`) until the replacing spread is ready. The decoded-surface
 * budget evicts those non-visible leases first and never evicts pinned visible pages.
 */
import type { PageDocument, PageRenderLease, PageRenderRequest } from '@libellus/reader-engine/types'
import { isCanceledError, safeComicError, type ComicSurfaceError } from './surface'

/** Default decoded-surface budget (~96 MiB) for retained and prefetched page surfaces. */
export const DEFAULT_MAX_DECODED_BYTES = 96 * 1024 * 1024

export interface ComicRenderTarget {
  readonly ordinal: number
  readonly request: PageRenderRequest
  /** Visible (pinned) pages are never evicted by the decoded-byte budget; prefetched neighbours are. Defaults true. */
  readonly visible?: boolean
}

export interface ComicSetWindowOptions {
  /** Ordinals whose already-prepared leases stay alive until the next window/commit (no blank flash on turns). */
  readonly retain?: readonly number[]
}

export interface ComicRenderState {
  readonly generation: number
  readonly targets: readonly number[]
  readonly leases: readonly number[]
  readonly inFlight: readonly number[]
  readonly queued: readonly number[]
  readonly prepared: number
  readonly released: number
  readonly canceled: number
  readonly staleDiscarded: number
  readonly errors: number
  readonly peakLeases: number
  /** Sum of currently held surfaces in bytes (pixelWidth * pixelHeight * 4). */
  readonly decodedBytes: number
}

export interface ComicRenderCoordinator {
  readonly generation: number
  setWindow(targets: readonly ComicRenderTarget[], options?: ComicSetWindowOptions): void
  leaseOf(ordinal: number): PageRenderLease | null
  /** Whether the wanted request for `ordinal` already has a committed lease (not a retained old one). */
  isReady(ordinal: number): boolean
  stats(): ComicRenderState
  flush(): Promise<void>
  /** Resolves once every currently desired visible page has a lease or has failed. */
  flushVisible(): Promise<void>
  close(): Promise<void>
}

interface Task {
  ordinal: number
  key: string
  request: PageRenderRequest
  controller: AbortController
  canceled: boolean
  generation: number
}

interface LeaseEntry {
  lease: PageRenderLease
  key: string
  generation: number
  visible: boolean
  retained: boolean
  order: number
}

interface DesiredEntry {
  request: PageRenderRequest
  key: string
  generation: number
  visible: boolean
}

interface InternalOptions {
  document: PageDocument
  maxConcurrent?: number
  maxDecodedBytes?: number
  onError?: (error: ComicSurfaceError) => void
  onChange?: (state: ComicRenderState) => void
}

export function requestSignature(request: PageRenderRequest): string {
  const v = request.viewport
  const vs = request.visibleSource
  return JSON.stringify([
    request.generation ?? 0,
    v.cssWidth,
    v.cssHeight,
    v.scale,
    v.pixelWidth,
    v.pixelHeight,
    v.rotation,
    request.maxCanvasSide ?? 0,
    request.maxCanvasPixels ?? 0,
    request.maxSurfaceBytes ?? 0,
    vs ? [vs.x, vs.y, vs.width, vs.height] : null,
  ])
}

function surfaceBytes(lease: PageRenderLease): number {
  const width = Number.isFinite(lease.pixelWidth) && lease.pixelWidth > 0 ? lease.pixelWidth : lease.surface.width
  const height = Number.isFinite(lease.pixelHeight) && lease.pixelHeight > 0 ? lease.pixelHeight : lease.surface.height
  if (!Number.isFinite(width) || !Number.isFinite(height)) return 0
  return Math.max(0, width * height * 4)
}

export function createComicRenderCoordinator(options: InternalOptions): ComicRenderCoordinator {
  const { document: doc } = options
  const maxConcurrent = Math.max(1, Math.trunc(options.maxConcurrent ?? 2))
  const maxDecodedBytes = options.maxDecodedBytes ?? DEFAULT_MAX_DECODED_BYTES
  const pageCount = Math.max(0, Math.trunc(doc.pageCount()))
  const desired = new Map<number, DesiredEntry>()
  const leases = new Map<number, LeaseEntry>()
  const tasks = new Set<Task>()
  const activeTasks = new Map<number, Task>()
  const queue: Task[] = []
  const flushWaiters: Array<() => void> = []
  const visibleWaiters: Array<() => void> = []
  /** Failed requests by ordinal, so a first-open wait resolves and a prefetch error only surfaces when it becomes visible. */
  const failed = new Map<number, { key: string; error: ComicSurfaceError; reported: boolean }>()
  let generation = 0
  let closed = false
  let closePromise: Promise<void> | null = null
  let prepared = 0
  let released = 0
  let canceled = 0
  let staleDiscarded = 0
  let errors = 0
  let peakLeases = 0
  let orderSeq = 0

  const state = (): ComicRenderState => {
    let decodedBytes = 0
    for (const entry of leases.values()) decodedBytes += surfaceBytes(entry.lease)
    return {
      generation,
      targets: [...desired.keys()].sort((a, b) => a - b),
      leases: [...leases.keys()].sort((a, b) => a - b),
      inFlight: [...activeTasks.keys()].sort((a, b) => a - b),
      queued: [...new Set(queue.map((task) => task.ordinal))].sort((a, b) => a - b),
      prepared,
      released,
      canceled,
      staleDiscarded,
      errors,
      peakLeases,
      decodedBytes,
    }
  }

  const pinnedSettled = () => {
    for (const [ordinal, wanted] of desired) {
      if (!wanted.visible) continue
      const entry = leases.get(ordinal)
      if (entry && entry.key === wanted.key && !entry.retained) continue
      if (failed.get(ordinal)?.key === wanted.key) continue
      return false
    }
    return true
  }

  const resolveVisibleWaiters = () => {
    if (!pinnedSettled()) return
    while (visibleWaiters.length) visibleWaiters.shift()?.()
  }

  const notify = () => {
    options.onChange?.(state())
    resolveVisibleWaiters()
  }

  const releaseLease = (entry: { lease: PageRenderLease }) => {
    released += 1
    try {
      const result = entry.lease.release()
      if (result && typeof (result as Promise<void>).catch === 'function') void (result as Promise<void>).catch(() => undefined)
    } catch {
      // Release errors are contained at the lease boundary; the page is already gone.
    }
  }

  const cancelLateLease = (lease: PageRenderLease, stale: boolean) => {
    if (stale) staleDiscarded += 1
    else canceled += 1
    try {
      const cancel = lease.cancel()
      if (cancel && typeof (cancel as Promise<void>).catch === 'function') void (cancel as Promise<void>).catch(() => undefined)
    } catch {
      // late cancellation is best-effort
    }
    releaseLease({ lease })
  }

  /** Evicts oldest non-visible (retained first, then prefetched) leases over the decoded-byte budget. */
  const enforceBudget = () => {
    if (!(maxDecodedBytes > 0)) return
    let total = 0
    for (const entry of leases.values()) total += surfaceBytes(entry.lease)
    if (total <= maxDecodedBytes) return
    const candidates = [...leases.entries()]
      .filter(([, entry]) => !entry.visible)
      .sort((a, b) => Number(b[1].retained) - Number(a[1].retained) || a[1].order - b[1].order)
    for (const [ordinal, entry] of candidates) {
      if (total <= maxDecodedBytes) break
      total -= surfaceBytes(entry.lease)
      leases.delete(ordinal)
      releaseLease(entry)
      const wanted = desired.get(ordinal)
      if (wanted && wanted.key === entry.key && !wanted.visible) desired.delete(ordinal)
    }
  }

  const isIdle = () => tasks.size === 0 && queue.length === 0
  const resolveWaiters = () => {
    if (!isIdle()) return
    while (flushWaiters.length) flushWaiters.shift()?.()
  }

  const runTask = (task: Task) => {
    if (closed || task.canceled) {
      const staleIndex = queue.indexOf(task)
      if (staleIndex !== -1) queue.splice(staleIndex, 1)
      resolveWaiters()
      return
    }
    const index = queue.indexOf(task)
    if (index !== -1) queue.splice(index, 1)
    tasks.add(task)
    activeTasks.set(task.ordinal, task)
    let promise: Promise<PageRenderLease>
    try {
      promise = doc.preparePage(task.ordinal, task.request, task.controller.signal)
    } catch (error) {
      promise = Promise.reject(error)
    }
    void promise.then(
      (lease) => {
        const current = desired.get(task.ordinal)
        const stale =
          closed ||
          task.canceled ||
          !current ||
          current.key !== task.key ||
          (lease.generation !== undefined && task.request.generation !== undefined && lease.generation !== task.request.generation)
        tasks.delete(task)
        if (activeTasks.get(task.ordinal) === task) activeTasks.delete(task.ordinal)
        if (stale) {
          cancelLateLease(lease, !closed)
        } else {
          const previous = leases.get(task.ordinal)
          if (previous) {
            leases.delete(task.ordinal)
            releaseLease(previous)
          }
          leases.set(task.ordinal, {
            lease,
            key: task.key,
            generation: task.generation,
            visible: current.visible,
            retained: false,
            order: ++orderSeq,
          })
          failed.delete(task.ordinal)
          prepared += 1
          peakLeases = Math.max(peakLeases, leases.size)
          enforceBudget()
        }
        pump()
        notify()
        resolveWaiters()
      },
      (error: unknown) => {
        tasks.delete(task)
        if (activeTasks.get(task.ordinal) === task) activeTasks.delete(task.ordinal)
        if (closed || task.canceled || task.controller.signal.aborted || isCanceledError(error)) {
          canceled += 1
        } else {
          errors += 1
          const current = desired.get(task.ordinal)
          const safe = safeComicError(error, task.ordinal)
          if (!closed && !task.canceled && current && current.key === task.key) {
            const reported = current.visible
            failed.set(task.ordinal, { key: task.key, error: safe, reported })
            if (reported) options.onError?.(safe)
          } else {
            options.onError?.(safe)
          }
        }
        pump()
        notify()
        resolveWaiters()
      },
    )
  }

  const pump = () => {
    if (closed) return
    while (tasks.size < maxConcurrent && queue.length) {
      const next = queue.shift()!
      if (next.canceled) continue
      runTask(next)
    }
  }

  const cancelQueued = (task: Task) => {
    task.canceled = true
    const index = queue.indexOf(task)
    if (index !== -1) queue.splice(index, 1)
  }

  const setWindow = (targets: readonly ComicRenderTarget[], setOptions: ComicSetWindowOptions = {}) => {
    if (closed) return
    const nextDesired = new Map<number, DesiredEntry>()
    for (const target of targets) {
      if (!Number.isInteger(target.ordinal) || target.ordinal < 0 || target.ordinal >= pageCount) continue
      const key = requestSignature(target.request)
      const taskGeneration = target.request.generation ?? generation
      nextDesired.set(target.ordinal, {
        request: target.request,
        key,
        generation: taskGeneration,
        visible: target.visible !== false,
      })
    }
    generation = Math.max(generation, ...[...nextDesired.values()].map((entry) => entry.generation))
    const retain = new Set(setOptions.retain ?? [])

    // Keep wanted leases, keep retained old leases until the replacing spread commits, evict the rest.
    for (const [ordinal, entry] of [...leases.entries()]) {
      const wanted = nextDesired.get(ordinal)
      if (wanted && wanted.key === entry.key) {
        entry.visible = wanted.visible
        entry.retained = false
        entry.order = ++orderSeq
        continue
      }
      if (!wanted && retain.has(ordinal)) {
        entry.visible = true
        entry.retained = true
        continue
      }
      leases.delete(ordinal)
      releaseLease(entry)
    }

    for (const [ordinal, entry] of [...failed.entries()]) {
      const wanted = nextDesired.get(ordinal)
      if (!wanted || wanted.key !== entry.key) failed.delete(ordinal)
      else if (wanted.visible && !entry.reported) {
        entry.reported = true
        options.onError?.(entry.error)
      }
    }

    // Cancel queued/in-flight work that is obsolete.
    for (const task of tasks) {
      const wanted = nextDesired.get(task.ordinal)
      if (!wanted || wanted.key !== task.key) {
        task.canceled = true
        if (!task.controller.signal.aborted) task.controller.abort()
        if (activeTasks.get(task.ordinal) === task) activeTasks.delete(task.ordinal)
      }
    }
    for (const task of [...queue]) {
      const wanted = nextDesired.get(task.ordinal)
      if (!wanted || wanted.key !== task.key) cancelQueued(task)
    }

    // Queue missing pages; priority follows the target order (visible before prefetch/retain).
    for (const [ordinal, wanted] of nextDesired) {
      const existing = leases.get(ordinal)
      if (existing && existing.key === wanted.key && !existing.retained) continue
      const pending = [...tasks, ...queue].find((task) => task.ordinal === ordinal && !task.canceled && task.key === wanted.key)
      if (pending) continue
      if (failed.get(ordinal)?.key === wanted.key) continue
      queue.push({
        ordinal,
        key: wanted.key,
        request: wanted.request,
        controller: new AbortController(),
        canceled: false,
        generation: wanted.generation,
      })
    }

    desired.clear()
    for (const [ordinal, wanted] of nextDesired) desired.set(ordinal, wanted)
    enforceBudget()
    pump()
    notify()
    resolveWaiters()
  }

  const leaseOf = (ordinal: number): PageRenderLease | null => leases.get(ordinal)?.lease ?? null

  const isReady = (ordinal: number): boolean => {
    const wanted = desired.get(ordinal)
    const entry = leases.get(ordinal)
    return Boolean(wanted && entry && entry.key === wanted.key && !entry.retained)
  }

  const flush = (): Promise<void> => {
    if (isIdle()) return Promise.resolve()
    return new Promise<void>((resolve) => flushWaiters.push(resolve))
  }

  const flushVisible = (): Promise<void> => {
    if (pinnedSettled()) return Promise.resolve()
    return new Promise<void>((resolve) => visibleWaiters.push(resolve))
  }

  const close = (): Promise<void> => {
    if (closePromise) return closePromise
    closed = true
    for (const task of [...queue]) cancelQueued(task)
    for (const task of tasks) {
      task.canceled = true
      if (!task.controller.signal.aborted) task.controller.abort()
    }
    for (const [ordinal, entry] of [...leases.entries()]) {
      leases.delete(ordinal)
      releaseLease(entry)
    }
    desired.clear()
    failed.clear()
    resolveVisibleWaiters()
    closePromise = (async () => {
      await Promise.allSettled([...tasks].map((task) => flushOne(task)))
      // Any late lease released inside the task handler is already counted; close the document last.
      try {
        await doc.close()
      } catch {
        // Teardown failure is contained; the surface is already gone.
      }
      notify()
      resolveWaiters()
    })()
    return closePromise
  }

  const flushOne = (task: Task): Promise<void> =>
    new Promise<void>((resolve) => {
      const check = () => {
        if (!tasks.has(task)) resolve()
        else setTimeout(check, 0)
      }
      check()
    })

  return {
    get generation() {
      return generation
    },
    setWindow,
    leaseOf,
    isReady,
    stats: state,
    flush,
    flushVisible,
    close,
  }
}
