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
  /** Deep cover-derived tint behind the top of the sheet (dark room). */
  jacket: string
  /** Lighter reflected pool behind the cover (dark room). */
  light: string
  /** Quiet light/sepia-room variants, clamped into a light ink-safe band. */
  jacketQuiet: string
  lightQuiet: string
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

/**
 * The cover-derived atmosphere tones, or null when there is nothing to light
 * (missing/loading/error). Cover `#rrggbb` colours pass through two bounded
 * derivations: saturation capped, then lightness searched into an ink-safe
 * luminance band. The dark room uses ~0.028 (72 % jacket / 56 % glow under
 * light ink); the light/sepia rooms use the quiet ~0.70 variants (26 % tint
 * under dark ink) so ink, ink-muted and ink-faint stay >= 4.5 on every cover,
 * pale or saturated, instead of following the raw cover into the sheet.
 * Placeholder cloth tokens stay CSS tokens; their quiet variant is a
 * mostly-surface color-mix so it also keeps the light ink contrast.
 */
const SHEET_TONE_MAX_SATURATION = 0.6
const SHEET_TONE_MAX_LIGHTNESS = 0.34
const SHEET_TONE_LUMINANCE = 0.028
const SHEET_QUIET_LUMINANCE = 0.7
const SHEET_QUIET_CLOTH_MIX = 20
const HEX_COLOUR = /^#[\da-f]{6}$/i

type Rgb = [number, number, number]

function sheetToneOf(value: string, target: number, maxLightness: number): string {
  if (!HEX_COLOUR.test(value)) return value
  const [hue, saturation, lightness] = rgbToHsl(fromHex(value))
  const sat = Math.min(saturation, SHEET_TONE_MAX_SATURATION)
  const cap = Math.min(lightness, maxLightness)
  const at = (light: number) => hslToRgb(hue, sat, light)
  let resolved = cap
  const current = luminance(at(cap))
  if (Math.abs(current - target) > 0.0005) {
    let low = current > target ? 0 : cap
    let high = current > target ? cap : 1
    for (let step = 0; step < 28; step++) {
      const middle = (low + high) / 2
      if (luminance(at(middle)) < target) low = middle
      else high = middle
    }
    resolved = (low + high) / 2
  }
  return toHex(at(resolved))
}

function quietToneOf(value: string): string {
  if (HEX_COLOUR.test(value)) return sheetToneOf(value, SHEET_QUIET_LUMINANCE, 1)
  return `color-mix(in srgb, ${value} ${SHEET_QUIET_CLOTH_MIX}%, var(--color-surface-sheet))`
}

function sheetLightFrom(dominant: string, secondary: string): BookSheetLight {
  return {
    jacket: sheetToneOf(dominant, SHEET_TONE_LUMINANCE, SHEET_TONE_MAX_LIGHTNESS),
    light: sheetToneOf(secondary, SHEET_TONE_LUMINANCE, SHEET_TONE_MAX_LIGHTNESS),
    jacketQuiet: quietToneOf(dominant),
    lightQuiet: quietToneOf(secondary),
  }
}

export function sheetLightOf(
  colors: { dominant?: string | null; secondary?: string | null } | null | undefined,
  cloth: string | null | undefined,
): BookSheetLight | null {
  const dominant = colors?.dominant?.trim()
  const secondary = colors?.secondary?.trim()
  if (dominant && HEX_COLOUR.test(dominant)) {
    return sheetLightFrom(dominant, secondary && HEX_COLOUR.test(secondary) ? secondary : dominant)
  }
  const clothTone = cloth?.trim()
  if (clothTone && /^var\(--color-cloth\d+\)$/.test(clothTone)) return sheetLightFrom(clothTone, clothTone)
  return null
}

/** Only the top of the jacket, behind the book and glass buttons, can carry
 * strong colour. By the title this has fallen back to the ink-safe tones.
 * Lift even a very dark cover, but never let white or neon art light the
 * entire surface. Cloth already has a guarded token palette. */
export function sheetPoolOf({ jacket, light }: BookSheetLight) {
  const lift = (tone: string, target: number) => HEX_COLOUR.test(tone)
    ? sheetToneOf(tone, target, 1)
    : `color-mix(in srgb, ${tone} 65%, var(--color-accent))`
  return {
    '--book-sheet-pigment': lift(jacket, 0.115),
    '--book-sheet-reflection': lift(light, 0.36),
  }
}

function fromHex(hex: string): Rgb {
  const value = Number.parseInt(hex.slice(1), 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

function toHex(rgb: readonly number[]): string {
  return `#${rgb.map((value) => Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, '0')).join('')}`
}

function rgbToHsl([r, g, b]: Rgb): [number, number, number] {
  const [rr, gg, bb] = [r / 255, g / 255, b / 255]
  const max = Math.max(rr, gg, bb)
  const min = Math.min(rr, gg, bb)
  const light = (max + min) / 2
  if (max === min) return [0, 0, light]
  const d = max - min
  const sat = light > 0.5 ? d / (2 - max - min) : d / (max + min)
  const hue = max === rr ? ((gg - bb) / d + (gg < bb ? 6 : 0)) / 6 : max === gg ? ((bb - rr) / d + 2) / 6 : ((rr - gg) / d + 4) / 6
  return [hue, sat, light]
}

function hslToRgb(hue: number, sat: number, light: number): Rgb {
  if (sat === 0) return [light * 255, light * 255, light * 255]
  const channel = (p: number, q: number, t: number) => {
    const tt = t < 0 ? t + 1 : t > 1 ? t - 1 : t
    if (tt < 1 / 6) return p + (q - p) * 6 * tt
    if (tt < 1 / 2) return q
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6
    return p
  }
  const q = light < 0.5 ? light * (1 + sat) : light + sat - light * sat
  const p = 2 * light - q
  return [channel(p, q, hue + 1 / 3) * 255, channel(p, q, hue) * 255, channel(p, q, hue - 1 / 3) * 255]
}

function luminance([r, g, b]: Rgb): number {
  const channel = (value: number) => {
    const c = value / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}
