import { nextTick, watch } from 'vue'

/**
 * Resets the Book sheet's single scrolling body to its top when a different
 * Book replaces the current one in place (Book A → Book B from Series or More
 * from the author). The parent `[data-sheet-body]` outlives the keyed body,
 * so its `scrollTop` has to be cleared after the new body is in the DOM. An
 * edition change (same request id, new key) keeps its place; a same-route
 * close/reopen keeps the base sheet's own lifecycle.
 */
export function resetBookSheetScroll(root: HTMLElement | null, top = 0): void {
  if (!root) return
  if (typeof root.scrollTo === 'function') root.scrollTo({ top })
  else root.scrollTop = top
}

export interface BookSheetScrollResetOptions {
  /** The current request id; a different Book always gets a fresh id (an edition change keeps it). */
  id: () => string | null | undefined
  /** The sheet's `[data-sheet-body]` scroller. */
  root: () => HTMLElement | null
  /** Called synchronously before the next-tick scroll (the flight aborts with `target-changed`). */
  onTargetChanged?: () => void
  /** Where to put a restored sheet back (default the top). */
  scroll?: () => number | undefined
}

export function useBookSheetScrollReset(options: BookSheetScrollResetOptions): void {
  watch(options.id, (id, before) => {
    if (!id || !before || id === before) return
    options.onTargetChanged?.()
    void nextTick(() => resetBookSheetScroll(options.root(), options.scroll?.() ?? 0))
  })
}
