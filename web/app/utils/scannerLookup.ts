/**
 * The barcode scanner's ISBN lookup lifecycle (components/shell/BarcodeScanner.vue):
 * one lookup at a time, aborted on every close/unmount path, and a handoff token
 * that makes a completed lookup stale when the scanner's route, page or Search
 * layer went away before the Book could open (or the miss could replace a later
 * query). Pure so tests drive the close/unmount/route races deterministically.
 */
export interface ScannerLookupTicket {
  readonly controller: AbortController
  readonly generation: number
}

export interface ScannerLookupRunOptions<T> {
  isbn13: string
  online: boolean
  lookup: (isbn13: string, signal: AbortSignal) => Promise<T | null>
  /** Whether the scanner's context (mounted, Search still open) is live. */
  active: () => boolean
  /** Close the scanner and release the camera before the Book can open. */
  dismiss: () => void
  /** Wait for the scanner's close (nextTick) before handing the result to the app. */
  afterClose: () => Promise<void>
  /** Deliver the current hit (or miss) to the app; only reached while the activation is current. */
  deliver: (hit: T | null) => Promise<void> | void
}

export type ScannerLookupOutcome = 'delivered' | 'stale'

export interface ScannerLookup {
  /** Starts a fresh lookup, aborting any earlier one; its signal goes to the ISBN search. */
  begin(): ScannerLookupTicket
  /** Detaches a completed lookup unless it was already aborted, superseded, disposed or invalidated. */
  accept(ticket: ScannerLookupTicket): boolean
  /** Aborts the in-flight lookup only; a handoff token issued after the scanner's own close stays valid. */
  abort(): void
  /** Cancels the in-flight lookup and any pending handoff (explicit close, route or visibility change). */
  cancel(): void
  /** Unmount: aborts and invalidates everything for good. */
  dispose(): void
  /** The current handoff generation, captured just before a post-nextTick handoff waits. */
  snapshot(): number
  /** Whether a captured handoff token is still current (not invalidated/disposed). */
  isCurrent(generation: number): boolean
  /** Runs one lookup from signal to guarded hit/miss delivery. */
  run<T>(options: ScannerLookupRunOptions<T>): Promise<ScannerLookupOutcome>
  readonly disposed: boolean
}

export function createScannerLookup(): ScannerLookup {
  let lookup: AbortController | null = null
  let generation = 0
  let disposed = false

  function abort(): void {
    lookup?.abort()
    lookup = null
  }

  function begin(): ScannerLookupTicket {
    abort()
    generation += 1
    const controller = new AbortController()
    lookup = controller
    return { controller, generation }
  }

  function accept(ticket: ScannerLookupTicket): boolean {
    if (disposed || ticket.generation !== generation || lookup !== ticket.controller) return false
    if (ticket.controller.signal.aborted) return false
    lookup = null
    return true
  }

  function cancel(): void {
    generation += 1
    abort()
  }

  function dispose(): void {
    disposed = true
    generation += 1
    abort()
  }

  function snapshot(): number {
    return generation
  }

  function isCurrent(value: number): boolean {
    return !disposed && value === generation
  }

  async function run<T>(options: ScannerLookupRunOptions<T>): Promise<ScannerLookupOutcome> {
    if (disposed) return 'stale'
    const ticket = begin()
    let hit: T | null = null
    if (options.online) {
      try {
        hit = await options.lookup(options.isbn13, ticket.controller.signal)
      } catch {
        hit = null
      }
    }
    if (!accept(ticket) || !options.active()) return 'stale'
    options.dismiss()
    const handoff = snapshot()
    await options.afterClose()
    if (!isCurrent(handoff) || !options.active()) return 'stale'
    await options.deliver(hit)
    return 'delivered'
  }

  return {
    begin,
    accept,
    abort,
    cancel,
    dispose,
    snapshot,
    isCurrent,
    run,
    get disposed() {
      return disposed
    },
  }
}
