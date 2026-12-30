/**
 * `hasMetadata` for Playwright: whether bytes carry EXIF or similar metadata. Playwright's loader cannot import the chat layer's
 * TypeScript from node_modules, so this is the e2e copy of `@fabkho/chat/app/utils/photo.ts`; tests/e2e-metadata.test.ts keeps
 * the two answers equal on every format the shared helper knows.
 */
export function hasMetadata(bytes: Uint8Array): boolean {
  const ascii = (at: number, n: number) => String.fromCharCode(...bytes.slice(at, at + n))
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2
    while (i + 4 <= bytes.length && bytes[i] === 0xff) {
      const marker = need(bytes[i + 1])
      if (marker === 0xda || marker === 0xd9) break
      const length = (need(bytes[i + 2]) << 8) | need(bytes[i + 3])
      if (marker === 0xe1) {
        const id = ascii(i + 4, 4)
        if (id === 'Exif' || id === 'http') return true
      }
      i += 2 + length
    }
    return false
  }
  if (bytes[0] === 0x89 && ascii(1, 3) === 'PNG') {
    for (let i = 8; i + 8 <= bytes.length; ) {
      const length = ((need(bytes[i]) << 24) | (need(bytes[i + 1]) << 16) | (need(bytes[i + 2]) << 8) | need(bytes[i + 3])) >>> 0
      const type = ascii(i + 4, 4)
      if (type === 'eXIf' || type === 'tEXt' || type === 'iTXt' || type === 'zTXt') return true
      i += 12 + length
    }
    return false
  }
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') {
    for (let i = 12; i + 8 <= bytes.length; ) {
      const type = ascii(i, 4)
      const length = (need(bytes[i + 4]) | (need(bytes[i + 5]) << 8) | (need(bytes[i + 6]) << 16) | (need(bytes[i + 7]) << 24)) >>> 0
      if (type === 'EXIF' || type === 'XMP ') return true
      i += 8 + length + (length % 2)
    }
  }
  return false
}

function need<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('expected value')
  return value
}
