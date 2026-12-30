/**
 * Deterministic natural path ordering and safe relative path validation for comic pages.
 *
 * Ordering is locale-independent: Unicode code points (not UTF-16 units or collation) with
 * embedded ASCII decimal runs compared numerically. No normalization or case folding is applied,
 * so the same inputs always produce the same order on every device and browser.
 */
import { rasterError } from './errors'

const MAX_PATH_BYTES = 1024
const MAX_SEGMENT_BYTES = 255
const encoder = new TextEncoder()

function isDigitCode(code: number): boolean {
  return code >= 0x30 && code <= 0x39
}

const hasControl = (text: string): boolean =>
  [...text].some((char) => char.charCodeAt(0) < 0x20 || char.charCodeAt(0) === 0x7f)

/**
 * Validate a relative comic page path (e.g. `chapter 02/07.jpg`).
 * Rejects empty/absolute paths, traversal segments, drive prefixes, backslashes, control
 * characters and over-long paths; returns the path unchanged on success.
 */
export function validateRasterPath(path: string): string {
  if (typeof path !== 'string' || path.length === 0) throw rasterError('unsupported', 'invalid-path')
  if (path.startsWith('/') || path.endsWith('/') || path.includes('\\')) {
    throw rasterError('unsupported', 'invalid-path')
  }
  if (encoder.encode(path).length > MAX_PATH_BYTES) throw rasterError('unsupported', 'invalid-path')
  const segments = path.split('/')
  for (const segment of segments) {
    if (segment.length === 0 || segment === '.' || segment === '..') {
      throw rasterError('unsupported', 'invalid-path')
    }
    if (/^[A-Za-z]:/.test(segment)) throw rasterError('unsupported', 'invalid-path')
    if (hasControl(segment)) throw rasterError('unsupported', 'invalid-path')
    if (encoder.encode(segment).length > MAX_SEGMENT_BYTES) {
      throw rasterError('unsupported', 'invalid-path')
    }
  }
  return path
}

const SUPPORTED_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'] as const

/**
 * Extension allowlist hint only; format classification always comes from header bytes
 * (`probeRasterBytes`), never a filename.
 */
export function isSupportedRasterName(name: string): boolean {
  const lower = name.toLowerCase()
  return SUPPORTED_EXTENSIONS.some((extension) => lower.endsWith(extension))
}

function codePointAt(text: string, index: number): { code: number; next: number } {
  const code = text.codePointAt(index)
  if (code === undefined) throw new Error('index out of range')
  return { code, next: index + (code > 0xffff ? 2 : 1) }
}

function compareNumericRuns(a: string, aStart: number, aEnd: number, b: string, bStart: number, bEnd: number): number {
  const aFirst = a.slice(aStart, aEnd)
  const bFirst = b.slice(bStart, bEnd)
  let aSignificant = 0
  while (aSignificant < aFirst.length - 1 && aFirst.charCodeAt(aSignificant) === 0x30) aSignificant++
  let bSignificant = 0
  while (bSignificant < bFirst.length - 1 && bFirst.charCodeAt(bSignificant) === 0x30) bSignificant++
  const aDigits = aFirst.slice(aSignificant)
  const bDigits = bFirst.slice(bSignificant)
  if (aDigits.length !== bDigits.length) return aDigits.length < bDigits.length ? -1 : 1
  if (aDigits !== bDigits) return aDigits < bDigits ? -1 : 1
  // Same numeric value: shorter raw run (fewer leading zeros) sorts first.
  if (aFirst.length !== bFirst.length) return aFirst.length < bFirst.length ? -1 : 1
  return 0
}

/** Deterministic natural comparison of two relative paths. */
export function compareRasterPaths(a: string, b: string): number {
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    const ca = codePointAt(a, i)
    const cb = codePointAt(b, j)
    if (isDigitCode(ca.code) && isDigitCode(cb.code)) {
      let aEnd = i + 1
      while (aEnd < a.length && isDigitCode(a.charCodeAt(aEnd))) aEnd++
      let bEnd = j + 1
      while (bEnd < b.length && isDigitCode(b.charCodeAt(bEnd))) bEnd++
      const runResult = compareNumericRuns(a, i, aEnd, b, j, bEnd)
      if (runResult !== 0) return runResult
      i = aEnd
      j = bEnd
      continue
    }
    if (ca.code !== cb.code) return ca.code < cb.code ? -1 : 1
    i = ca.next
    j = cb.next
  }
  if (i < a.length) return 1
  if (j < b.length) return -1
  return 0
}

/**
 * Return a new array of the given paths sorted in stable natural order.
 * Every path is validated first so an unsafe input refuses the whole batch.
 */
export function sortRasterPaths<T extends string>(paths: readonly T[]): T[] {
  for (const path of paths) validateRasterPath(path)
  return paths
    .map((path, index) => ({ path, index }))
    .sort((left, right) => {
      const result = compareRasterPaths(left.path, right.path)
      return result !== 0 ? result : left.index - right.index
    })
    .map((entry) => entry.path)
}
