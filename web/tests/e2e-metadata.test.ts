import { describe, expect, it } from 'vitest'
import { hasMetadata as layerHasMetadata } from '#layers/chat/app/utils/photo'
import { hasMetadata as e2eHasMetadata } from '../e2e/support/metadata'

/** The Playwright copy is only an oracle for stored bytes; these samples pin it to the shared implementation. */
const bytes = (...parts: Array<number[] | string>) => new Uint8Array(parts.flatMap((part) => (typeof part === 'string' ? [...part].map((c) => c.charCodeAt(0)) : part)))
const be32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]
const le32 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff]

const samples: Record<string, [Uint8Array, boolean]> = {
  'a JPEG with an Exif APP1': [bytes([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x08], 'Exif', [0, 0], [0xff, 0xd9]), true],
  'a JPEG with an XMP APP1': [bytes([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x08], 'http', [0, 0], [0xff, 0xd9]), true],
  'a clean JPEG': [bytes([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0, 0, 0xff, 0xda, 0, 0]), false],
  'a PNG with a tEXt chunk': [bytes([0x89], 'PNG', [0x0d, 0x0a, 0x1a, 0x0a], be32(0), 'IHDR', be32(0), be32(2), 'tEXt', be32(0)), true],
  'a clean PNG': [bytes([0x89], 'PNG', [0x0d, 0x0a, 0x1a, 0x0a], be32(0), 'IHDR', be32(0), be32(0), 'IEND', be32(0)), false],
  'a WebP with an EXIF chunk': [bytes('RIFF', le32(20), 'WEBP', 'EXIF', le32(0)), true],
  'a clean WebP': [bytes('RIFF', le32(20), 'WEBP', 'VP8 ', le32(0)), false],
  'something else': [bytes('GIF89a'), false],
}

describe('the e2e copy of hasMetadata', () => {
  for (const [name, [data, expected]] of Object.entries(samples)) {
    it(`answers like the layer's for ${name}`, () => {
      expect(layerHasMetadata(data)).toBe(expected)
      expect(e2eHasMetadata(data)).toBe(expected)
    })
  }
})
