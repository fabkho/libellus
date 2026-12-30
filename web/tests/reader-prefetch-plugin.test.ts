import { readFileSync } from 'node:fs'
import { nextTick, reactive } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startReaderPrefetchWarmup } from '../app/utils/readerPrefetchWarmup'

/**
 * The reader prefetch plugin's warmup (L1 nested / Book reader loader):
 * one watcher for the signed-in member, a 1500 ms pause then idle work, and
 * cancellation of both the timer and the queued idle callback when the member
 * changes, signs out or the short-lived owner stops. Route changes never re-arm it.
 */
const state = reactive<{ member: string | null; openable: Record<string, boolean> }>({ member: null, openable: {} })
const cancelIdle = vi.fn()
const scheduled: (() => void)[] = []
const scheduleIdle = vi.fn((run: () => void) => {
  scheduled.push(run)
  return cancelIdle
})
const prefetch = vi.fn()

function start(delayMs = 1500) {
  return startReaderPrefetchWarmup({
    memberId: () => state.member,
    hasOpenable: (id) => Boolean(state.openable[id]),
    scheduleIdle,
    prefetch,
    delayMs,
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  state.member = 'm1'
  state.openable = { m1: true }
  scheduled.length = 0
  vi.clearAllMocks()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('startReaderPrefetchWarmup', () => {
  it('waits the delay, then schedules idle work that prefetches once for an openable member', async () => {
    const stop = start()
    expect(scheduleIdle).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1499)
    expect(scheduleIdle).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2)
    expect(scheduleIdle).toHaveBeenCalledTimes(1)
    expect(prefetch).not.toHaveBeenCalled()
    must(scheduled[0])()
    expect(prefetch).toHaveBeenCalledTimes(1)
    stop()
    expect(cancelIdle).toHaveBeenCalledTimes(1)
  })

  it('does nothing for a signed-out member or one with no openable ebook', async () => {
    state.member = null
    const stop = start()
    await vi.advanceTimersByTimeAsync(5000)
    expect(scheduleIdle).not.toHaveBeenCalled()
    state.member = 'm2'
    state.openable = { m2: false }
    await nextTick()
    await vi.advanceTimersByTimeAsync(5000)
    expect(scheduleIdle).not.toHaveBeenCalled()
    stop()
  })

  it('cancels the pending timer on member change or sign-out before it fires', async () => {
    const stop = start()
    await vi.advanceTimersByTimeAsync(1000)
    state.member = null
    await nextTick()
    await vi.advanceTimersByTimeAsync(5000)
    expect(scheduleIdle).not.toHaveBeenCalled()
    expect(prefetch).not.toHaveBeenCalled()
    stop()
  })

  it('cancels the queued idle callback when the member leaves after the timer fired', async () => {
    const stop = start()
    await vi.advanceTimersByTimeAsync(1500)
    expect(scheduleIdle).toHaveBeenCalledTimes(1)
    state.member = 'm2'
    state.openable = { m2: false }
    await nextTick()
    expect(cancelIdle).toHaveBeenCalledTimes(1)
    expect(prefetch).not.toHaveBeenCalled()
    stop()
  })

  it('re-arms for a new openable member and stop() cancels both timer and idle work', async () => {
    const stop = start()
    await vi.advanceTimersByTimeAsync(1500)
    state.member = 'm2'
    state.openable = { m2: true }
    await nextTick()
    expect(cancelIdle).toHaveBeenCalledTimes(1)
    scheduled.length = 0
    await vi.advanceTimersByTimeAsync(1500)
    expect(scheduleIdle).toHaveBeenCalledTimes(2)
    stop()
    expect(cancelIdle).toHaveBeenCalledTimes(2)
    // Idempotent stop and no late timer after stop.
    stop()
    await vi.advanceTimersByTimeAsync(5000)
    expect(scheduleIdle).toHaveBeenCalledTimes(2)
    expect(prefetch).not.toHaveBeenCalled()
  })

  it('plugin uses the scoped warmup on app:mounted and has no route watcher or eager reader import', () => {
    const source = readFileSync(`${process.cwd()}/app/plugins/reader-prefetch.client.ts`, 'utf8')
    expect(source).toContain("import { startReaderPrefetchWarmup } from '~/utils/readerPrefetchWarmup'")
    expect(source).toContain("nuxtApp.hook('app:mounted', () => {")
    expect(source).toContain('startReaderPrefetchWarmup({')
    expect(source).toContain('scheduleIdle: (run) => onIdle(run, { timeout: 5000, fallback: 1000 })')
    expect(source).toContain('import.meta.hot.dispose')
    expect(source).not.toContain('useRoute(')
    expect(source).not.toContain("watch(\n      () => route")
    expect(source).not.toContain('components/reader')
    expect(source).not.toMatch(/comicChunks|prefetchComic|comicAssets|pdfjs/)
  })
})

function must<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('Expected a non-null value')
  return value as T
}
