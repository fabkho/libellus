import { sortSessions, type ReadingSession } from './library.ts'

/** Where a Book goes when the open read is stopped (the confirm's second sentence). */
export type StopDestination = 'only' | 'finished' | 'dnf'

/**
 * Where the entry lands after deleting one read, from the entry's remaining reads (its history, not only
 * the latest session): the only read gone → Want to read; an earlier finished read → Finished; an earlier
 * abandoned read → DNF. Another open read left (or reads not loaded, or the read not among them) → no
 * destination to name. The read being removed is the open one the Update progress sheet offers Stop
 * reading for.
 */
export function stopDestinationOf(reads: readonly ReadingSession[] | null | undefined, removingId: string): StopDestination | null {
  if (!reads?.some((read) => read.id === removingId)) return null
  const remaining = reads.filter((read) => read.id !== removingId)
  if (remaining.length === 0) return 'only'
  const latest = sortSessions(remaining)[0]
  if (!latest) return 'only'
  if (latest.outcome === 'finished') return 'finished'
  if (latest.outcome === 'abandoned') return 'dnf'
  return null
}
