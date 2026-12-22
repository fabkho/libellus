/**
 * Landing on a Settings row with a short highlight (the feature intro's action): the address carries the row's
 * test id in `?highlight=`, the page hands it to `useRowHighlight`, scrolls the row to the centre and flashes it,
 * then clears the query parameter so a refresh does not replay it. Other navigation is not touched.
 */
export const ROW_HIGHLIGHT_QUERY = 'highlight'
/** How long the row stays highlighted (a pulse with a visible end): ten `standard` beats, 2.5 s. */
export const ROW_HIGHLIGHT_MS = 2500
/** The row the Home intro's action points at (Settings → Account → Daily reading goal). */
export const READING_GOAL_ROW = 'profile.readingGoal'

/** The address that opens `path` with the highlight on `target`. */
export function rowHighlightLocation(path: string, target: string) {
  return { path, query: { [ROW_HIGHLIGHT_QUERY]: target } }
}

/** The row id a route query asks to highlight, or null when the query names none (or has another shape). */
export function highlightTargetOf(query: Record<string, unknown>): string | null {
  const value = query[ROW_HIGHLIGHT_QUERY]
  return typeof value === 'string' && value !== '' ? value : null
}

/** The query without the highlight parameter, keeping every other parameter. */
export function withoutRowHighlightQuery(query: Record<string, unknown>): Record<string, unknown> {
  const { [ROW_HIGHLIGHT_QUERY]: _removed, ...rest } = query
  return rest
}

/** The selector of a row by its test id. */
export function rowHighlightSelector(target: string): string {
  return `[data-testid="${target}"]`
}
