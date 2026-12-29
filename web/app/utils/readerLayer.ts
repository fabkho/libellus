/**
 * Ordered stacking contexts for the reader's custom layers (Reader, ComicReader
 * and the comic loading room), matching the shared UI base's layer ranks
 * (`@fabkho/ui`: Sheet scrim `40 + level * 20`, panel `50 + level * 20`;
 * Confirm `60/70 + level * 20`).
 *
 * A custom modal surface at stack slot `level` sits where a sheet panel would
 * (`50 + level * 20`), its inert cover-flight sibling sits just above it
 * (`+4`, still below the next child scrim at `60 + level * 20`). The comic
 * loading room is not a layer of its own: it covers the Book host it belongs to
 * (above that host's panel, below the next layer's scrim), and keeps the page's
 * historical `60` when there is no host layer.
 *
 * No second stacking system: Reader/ComicReader read `level` from their
 * `useModalLayer`, so opening a reader over a Book sheet (or a Book sheet over
 * Search) orders them without arbitrary higher z-index constants.
 */
export const LAYER_SCRIM_BASE = 40
export const LAYER_PANEL_BASE = 50
export const LAYER_STEP = 20
export const LAYER_FLIGHT_OFFSET = 4
/** The legacy page loader top (no modal layer below it). */
export const PAGE_LOADER_Z = 60

export function layerRank(level: number): number {
  return Math.max(0, Number.isFinite(level) ? level : 0)
}

/** The modal surface's z index for its 0-based stack slot (same as a sheet panel). */
export function layerSurfaceZ(level: number): number {
  return LAYER_PANEL_BASE + layerRank(level) * LAYER_STEP
}

/** The reader's own pointer-none flight layer: above its surface, below the next child's scrim. */
export function layerFlightZ(level: number): number {
  return layerSurfaceZ(level) + LAYER_FLIGHT_OFFSET
}

/**
 * The comic loading room covering the Book host (`depth` = modal layers on
 * screen, including the host when it is a sheet). A page with no layer keeps
 * the legacy `60`; a Book sheet's panel is `50 + hostLevel * 20`, so the room
 * sits `+4` above it and below the next layer's scrim.
 */
export function layerLoaderZ(depth: number): number {
  if (depth <= 0) return PAGE_LOADER_Z
  return layerSurfaceZ(depth - 1) + LAYER_FLIGHT_OFFSET
}
