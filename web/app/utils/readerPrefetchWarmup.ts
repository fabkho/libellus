/**
 * Starts the reader's ahead-of-first-open fetch for a member with an openable
 * ebook on this device (data/reader/prefetch.ts, plugins/reader-prefetch.client.ts):
 * a short wait after the shell paints, then idle work. One watcher in its own
 * effect scope: a member change, sign-out or stop cancels the pending timer and
 * the queued idle callback, so a signed-out member never warms the reader and
 * an idle callback never fires after teardown. Route changes do not re-arm it.
 */
import { effectScope, watch } from 'vue'

export interface ReaderPrefetchWarmupOptions {
  /** The signed-in member id (null / undefined when signed out). */
  memberId: () => string | null | undefined
  /** Whether this member has a linked ebook whose copy is on the device (reads the device snapshot). */
  hasOpenable: (memberId: string) => boolean
  /** Schedules the reader code fetch when the browser is idle; returns its cancel function. */
  scheduleIdle: (run: () => void) => () => void
  /** Runs the fetch (utils/readerChunks.ts's prefetchReader in the app). */
  prefetch: () => void
  /** Delay after app mount before scheduling idle work. Default 1500 ms. */
  delayMs?: number
}

/** Starts the warmup; returns the stop function (idempotent). */
export function startReaderPrefetchWarmup(options: ReaderPrefetchWarmupOptions): () => void {
  const scope = effectScope(true)
  const delay = options.delayMs ?? 1500
  scope.run(() => {
    watch(
      () => options.memberId(),
      (memberId, _before, onCleanup) => {
        if (!memberId || !options.hasOpenable(memberId)) return
        let cancelIdle: (() => void) | null = null
        const timer = setTimeout(() => {
          cancelIdle = options.scheduleIdle(() => options.prefetch())
        }, delay)
        onCleanup(() => {
          clearTimeout(timer)
          cancelIdle?.()
          cancelIdle = null
        })
      },
      { immediate: true },
    )
  })
  return () => scope.stop()
}
