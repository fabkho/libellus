/**
 * Pure geometry and palette helpers for the Book detail sheet's Cover light
 * shell (components/book/DetailSheet.vue, DetailBody.vue): pure so Vitest
 * drives them in plain Node/ jsdom without a DOM layout engine.
 *
 * - `headerInsetOf` measures how far the sheet header overlaps the body from
 *   the two elements' viewport rects: with the standard `fixed` sibling header
 *   it is 0; an overlay header (restored/expanded or future shell) is its
 *   measured height. Never a guessed constant.
 * - `compactAtGeometry` is the compact-header rule: the sentinel at the end of
 *   the hero title has scrolled above the body's top plus the measured header
 *   inset (the title cleared the bar). A sentinel still below the top or below
 *   the viewport is not compact.
 * - `sheetLightOf` picks the two cover-derived tones for the atmosphere: the
 *   cover's precomputed dominant/secondary colours, else the Placeholder
 *   cloth colour, else none (the sheet stays the plain surface).
 */
export interface BookSheetLight {
  /** Deep cover-derived tint behind the top of the sheet. */
  jacket: string
  /** Lighter reflected pool behind the cover. */
  light: string
}

export interface CompactGeometry {
  /** Body viewport top (getBoundingClientRect().top). */
  bodyTop: number
  /** Sentinel top at the end of the hero title. */
  sentinelTop: number
  /** Measured header overlap into the body, from headerInsetOf(). */
  headerInset?: number
  /** Raw header bottom, used when headerInset is omitted. */
  headerBottom?: number
  /** Rounding slack; default 0.5 px. */
  epsilon?: number
}

export const COMPACT_EPSILON = 0.5

/** How far the header covers the top of the body, in CSS px (never negative). */
export function headerInsetOf(bodyTop: number, headerBottom: number): number {
  if (!Number.isFinite(bodyTop) || !Number.isFinite(headerBottom)) return 0
  return Math.max(0, headerBottom - bodyTop)
}

/** Whether the hero title has cleared the sheet header bar at these measurements. */
export function compactAtGeometry(input: CompactGeometry): boolean {
  const { bodyTop, sentinelTop } = input
  if (!Number.isFinite(bodyTop) || !Number.isFinite(sentinelTop)) return false
  const inset = input.headerInset ?? headerInsetOf(bodyTop, input.headerBottom ?? bodyTop)
  return sentinelTop <= bodyTop + inset + (input.epsilon ?? COMPACT_EPSILON)
}

/** The cover-derived atmosphere tones, or null when there is nothing to light (missing/loading/error). */
export function sheetLightOf(
  colors: { dominant?: string | null; secondary?: string | null } | null | undefined,
  cloth: string | null | undefined,
): BookSheetLight | null {
  const dominant = colors?.dominant?.trim()
  const secondary = colors?.secondary?.trim()
  if (dominant && secondary) return { jacket: dominant, light: secondary }
  if (dominant) return { jacket: dominant, light: dominant }
  if (cloth?.trim()) return { jacket: cloth, light: cloth }
  return null
}
