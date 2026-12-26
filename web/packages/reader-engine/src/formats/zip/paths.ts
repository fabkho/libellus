/**
 * ZIP entry path decoding and canonicalization.
 *
 * Paths are decoded per the archive flags (UTF-8 when bit 11 is set, CP437 otherwise), NFC
 * normalized, and validated: no absolute/drive paths, no backslashes, no traversal or dot
 * segments, no empty segments, no NUL/control characters and no percent-encoded separators.
 * Archive parsing rejects duplicate canonical paths (including NFC collisions).
 */
import { readerError } from './errors'

const UTF8 = new TextEncoder()

// CP437 code points 0x80..0xFF (ZIP spec default filename encoding).
const CP437_HIGH = [
  '\u00c7', '\u00fc', '\u00e9', '\u00e2', '\u00e4', '\u00e0', '\u00e5', '\u00e7',
  '\u00ea', '\u00eb', '\u00e8', '\u00ef', '\u00ee', '\u00ec', '\u00c4', '\u00c5',
  '\u00c9', '\u00e6', '\u00c6', '\u00f4', '\u00f6', '\u00f2', '\u00fb', '\u00f9',
  '\u00ff', '\u00d6', '\u00dc', '\u00a2', '\u00a3', '\u00a5', '\u20a7', '\u0192',
  '\u00e1', '\u00ed', '\u00f3', '\u00fa', '\u00f1', '\u00d1', '\u00aa', '\u00ba',
  '\u00bf', '\u2310', '\u00ac', '\u00bd', '\u00bc', '\u00a1', '\u00ab', '\u00bb',
  '\u2591', '\u2592', '\u2593', '\u2502', '\u2524', '\u2561', '\u2562', '\u2556',
  '\u2555', '\u2563', '\u2551', '\u2557', '\u255d', '\u255c', '\u255b', '\u2510',
  '\u2514', '\u2534', '\u252c', '\u251c', '\u2500', '\u253c', '\u255e', '\u255f',
  '\u255a', '\u2554', '\u2569', '\u2566', '\u2560', '\u2550', '\u256c', '\u2567',
  '\u2568', '\u2564', '\u2565', '\u2559', '\u2558', '\u2552', '\u2553', '\u256b',
  '\u256a', '\u2518', '\u250c', '\u2588', '\u2584', '\u258c', '\u2590', '\u2580',
  '\u03b1', '\u00df', '\u0393', '\u03c0', '\u03a3', '\u03c3', '\u00b5', '\u03c4',
  '\u03a6', '\u0398', '\u03a9', '\u03b4', '\u221e', '\u03c6', '\u03b5', '\u2229',
  '\u2261', '\u00b1', '\u2265', '\u2264', '\u2320', '\u2321', '\u00f7', '\u2248',
  '\u00b0', '\u2219', '\u00b7', '\u221a', '\u207f', '\u00b2', '\u25a0', '\u00a0',
]

export function decodeZipName(bytes: Uint8Array, utf8Flag: boolean): string {
  if (utf8Flag) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      throw readerError('corrupt', 'zip-name-utf8')
    }
  }
  let out = ''
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i]!
    out += byte < 0x80 ? String.fromCharCode(byte) : CP437_HIGH[byte - 0x80]!
  }
  return out
}

const ENCODED_SEPARATOR = /%(?:2f|5c|00)/i

export interface CanonicalZipPath {
  readonly path: string
  readonly directoryMarker: boolean
}

export function canonicalizeZipPath(raw: string, maxPathBytes: number): CanonicalZipPath {
  if (raw.length === 0) throw readerError('corrupt', 'zip-path-empty')
  if (raw.indexOf('\\') !== -1) throw readerError('corrupt', 'zip-path-backslash')
  if (raw.startsWith('/')) throw readerError('corrupt', 'zip-path-absolute')
  if (/^[A-Za-z]:/.test(raw)) throw readerError('corrupt', 'zip-path-drive')
  if (ENCODED_SEPARATOR.test(raw)) throw readerError('corrupt', 'zip-path-encoded-separator')
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) throw readerError('corrupt', 'zip-path-control')
  }
  const directoryMarker = raw.endsWith('/')
  const body = directoryMarker ? raw.slice(0, -1) : raw
  if (body.length === 0) throw readerError('corrupt', 'zip-path-empty')
  const normalized = body.normalize('NFC')
  if (normalized.length > maxPathBytes || UTF8.encode(normalized).length > maxPathBytes) {
    throw readerError('too_large', 'zip-path')
  }
  const segments = normalized.split('/')
  for (const segment of segments) {
    if (segment.length === 0 || segment === '.' || segment === '..') {
      throw readerError('corrupt', 'zip-path-traversal')
    }
  }
  return { path: segments.join('/'), directoryMarker }
}
