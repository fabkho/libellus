/**
 * CRC-32 (IEEE 802.3, as used by ZIP entry checksums).
 *
 * Small table-driven implementation kept local so the ZIP adapter verifies checksums on the
 * actual decoded output without importing another module or relying on a platform API.
 */

const TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

/** Streaming state: start at 0xffffffff, finalize with `crc32Finish`. */
export function crc32Update(state: number, chunk: Uint8Array): number {
  let c = state >>> 0
  for (let i = 0; i < chunk.length; i++) {
    c = TABLE[(c ^ chunk[i]!) & 0xff]! ^ (c >>> 8)
  }
  return c >>> 0
}

export function crc32Finish(state: number): number {
  return (state ^ 0xffffffff) >>> 0
}

/** One-shot checksum helper (used by tests and small fixtures). */
export function crc32(bytes: Uint8Array): number {
  return crc32Finish(crc32Update(0xffffffff, bytes))
}
