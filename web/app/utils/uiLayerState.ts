/**
 * Startup history-state normalization for the shared UI base's modal layers.
 *
 * `@fabkho/ui` `useBackDismiss` marks each open layer's history entry with
 * `history.state.uiLayer` (1, 2 …). When the page is reloaded while such an
 * entry is current, the marker survives in `history.state`; after the reload
 * the base's `reconcile()` treats that stale marker as the page's own state
 * and copies it into the next layer's entry, so a Back lands on an equal-level
 * entry and is spent before closing anything. The marker belongs to live open
 * layers only: on a fresh app start there are none, so it is removed once from
 * the current entry, preserving every other field and the URL unchanged.
 *
 * Startup only, never on `pageshow`/bfcache: a bfcache-restored page can still
 * have its layers open, where the marker is legitimate and removing it would
 * desynchronise the base's depth.
 */

export const UI_LAYER_KEY = 'uiLayer'

export interface WithoutUiLayer {
  /** Whether an own `uiLayer` marker was present and removed. */
  readonly changed: boolean
  /** The stripped state, or the original state when unchanged; null for non-object states. */
  readonly state: Record<string, unknown> | null
}

/** Removes only the `uiLayer` marker from a history state, never mutating the input (it may be frozen). */
export function withoutUiLayer(state: unknown): WithoutUiLayer {
  if (state === null || typeof state !== 'object' || Array.isArray(state)) return { changed: false, state: null }
  const record = state as Record<string, unknown>
  if (!Object.prototype.hasOwnProperty.call(record, UI_LAYER_KEY)) return { changed: false, state: record }
  const { [UI_LAYER_KEY]: _removed, ...rest } = record
  return { changed: true, state: rest }
}

/**
 * Removes a stale `uiLayer` marker from the current history entry. No-op when
 * the state is absent/null or has no marker; every other field and the URL are
 * passed through unchanged. Storage/history refusals at boot leave the page as
 * it was.
 */
export function clearStaleUiLayer(history: Pick<History, 'state' | 'replaceState'>, href: string): boolean {
  let state: unknown
  try {
    state = history.state
  } catch {
    return false
  }
  const next = withoutUiLayer(state)
  if (!next.changed || next.state === null) return false
  try {
    history.replaceState(next.state, '', href)
    return true
  } catch {
    return false
  }
}
