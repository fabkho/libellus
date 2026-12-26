import type { ReaderErrorCode } from '@libellus/reader-engine/types'
import { comicError } from '../data/ebooks/comic'
import type { ComicWorkerReply, ComicWorkerRequest, ComicStageRequest, ComicStageResult } from '../data/ebooks/comicStage'

/**
 * Worker bridge for comic staging (D1). One dedicated worker; no main-thread
 * fallback (a missing worker refuses with `unavailable`). Promises reject on
 * abort, timeout, worker error and explicit terminate — a terminated worker
 * never leaves a waiter pending (S1 finding).
 */

export type ComicWorkerLike = {
  postMessage(message: unknown): void
  terminate(): void
  onmessage: ((event: MessageEvent<ComicWorkerReply>) => void) | null
  onerror: ((event: unknown) => void) | null
}

export type ComicWorkerFactory = () => ComicWorkerLike

export type ComicStageCallOptions = {
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
}

export type ComicWorkerBridge = {
  stage(request: ComicStageRequest, options?: ComicStageCallOptions): Promise<ComicStageResult>
  cancel(id: number): void
  terminate(reason?: ReaderErrorCode): void
  readonly pending: number
}

type Pending = {
  readonly id: number
  settled: boolean
  resolve(value: ComicStageResult): void
  reject(error: unknown): void
  cleanup(): void
}

const defaultFactory: ComicWorkerFactory = () =>
  new Worker(new URL('../data/ebooks/comicWorker.ts', import.meta.url), { type: 'module', name: 'libellus-comics' }) as unknown as ComicWorkerLike

export function createComicWorkerBridge({ factory = defaultFactory }: { factory?: ComicWorkerFactory } = {}): ComicWorkerBridge {
  let worker: ComicWorkerLike | null = null
  let nextId = 0
  const waiting = new Map<number, Pending>()

  const settle = (call: Pending, fn: () => void) => {
    if (call.settled) return
    call.settled = true
    call.cleanup()
    fn()
  }

  const rejectAll = (code: ReaderErrorCode, except?: Pending) => {
    for (const call of [...waiting.values()]) {
      if (call === except) continue
      settle(call, () => call.reject(comicError(code)))
    }
  }

  const dropWorker = (code: ReaderErrorCode, except?: Pending) => {
    const current = worker
    worker = null
    if (current) {
      current.onmessage = null
      current.onerror = null
      try {
        current.terminate()
      } catch {
        // already gone
      }
    }
    rejectAll(code, except)
  }

  const ensureWorker = (): ComicWorkerLike | null => {
    if (worker) return worker
    try {
      const started = factory()
      started.onmessage = (event: MessageEvent<ComicWorkerReply>) => {
        const reply = event.data
        if (!reply || typeof reply !== 'object') return
        const call = waiting.get(reply.id)
        if (!call) return
        settle(call, () => {
          if (reply.ok) call.resolve(reply.result)
          else call.reject(comicError(reply.error.code))
        })
      }
      started.onerror = (event: unknown) => {
        ;(event as { preventDefault?: () => void } | null)?.preventDefault?.()
        dropWorker('unavailable')
      }
      worker = started
      return worker
    } catch {
      worker = null
      return null
    }
  }

  const stage = (request: ComicStageRequest, options: ComicStageCallOptions = {}): Promise<ComicStageResult> => {
    if (options.signal?.aborted) return Promise.reject(comicError('canceled'))
    const active = ensureWorker()
    if (!active) return Promise.reject(comicError('unavailable'))
    const id = ++nextId
    return new Promise<ComicStageResult>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const call: Pending = {
        id,
        settled: false,
        resolve,
        reject,
        cleanup: () => {
          waiting.delete(id)
          options.signal?.removeEventListener('abort', onAbort)
          if (timer !== undefined) clearTimeout(timer)
        },
      }
      const postCancel = () => {
        try {
          active.postMessage({ type: 'cancel', id } satisfies ComicWorkerRequest)
        } catch {
          // worker already gone
        }
      }
      const onAbort = () => {
        postCancel()
        settle(call, () => reject(comicError('canceled')))
      }
      if (options.signal) options.signal.addEventListener('abort', onAbort, { once: true })
      if (options.timeoutMs !== undefined && options.timeoutMs > 0) {
        timer = setTimeout(() => {
          postCancel()
          settle(call, () => reject(comicError('timed_out')))
          // A worker stuck in a sync handle write cannot be trusted to stop on its own.
          dropWorker('canceled', call)
        }, options.timeoutMs)
        const handle = timer as unknown as { unref?: () => void }
        handle.unref?.()
      }
      waiting.set(id, call)
      try {
        active.postMessage({ type: 'stage', id, request } satisfies ComicWorkerRequest)
      } catch {
        settle(call, () => reject(comicError('unavailable')))
        dropWorker('unavailable')
      }
    })
  }

  const cancel = (id: number) => {
    try {
      worker?.postMessage({ type: 'cancel', id } satisfies ComicWorkerRequest)
    } catch {
      // worker already gone
    }
  }

  const terminate = (reason: ReaderErrorCode = 'canceled') => {
    dropWorker(reason)
  }

  return {
    stage,
    cancel,
    terminate,
    get pending() {
      return waiting.size
    },
  }
}
