import { hasOpenableEbook } from '~/data/reader/prefetch'
import { readEbooksSnapshot } from '~/data/ebooks/snapshot'
import { useSessionStore } from '~/stores/session'
import { onIdle } from '~/utils/idle'
import { prefetchReader } from '~/utils/readerChunks'
import { startReaderPrefetchWarmup } from '~/utils/readerPrefetchWarmup'

/**
 * Fetches the ebook reader ahead for a member who has an ebook on this device (data/reader/prefetch.ts): on
 * idle, a moment after the app has painted, so the Home and Library requests go first. Read now then opens
 * the reader from memory, with no loading step. Nothing is fetched for a member without an ebook, and a Book
 * page (or the Book sheet's body) with one asks again on its own. The watcher lives in its own effect scope
 * (utils/readerPrefetchWarmup.ts): a member change or sign-out cancels the pending timer and the idle
 * callback, so nothing is warmed for a member who left. Route changes do not re-arm it.
 */
export default defineNuxtPlugin((nuxtApp) => {
  const session = useSessionStore()
  let stop: (() => void) | null = null
  nuxtApp.hook('app:mounted', () => {
    stop?.()
    stop = startReaderPrefetchWarmup({
      memberId: () => session.member?.id,
      hasOpenable: (memberId) => hasOpenableEbook(readEbooksSnapshot(window.localStorage, memberId)),
      scheduleIdle: (run) => onIdle(run, { timeout: 5000, fallback: 1000 }),
      prefetch: prefetchReader,
    })
  })
  if (import.meta.hot) import.meta.hot.dispose(() => {
    stop?.()
    stop = null
  })
})
