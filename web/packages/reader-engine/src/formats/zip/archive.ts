/**
 * Bounded ZIP central-directory probe.
 *
 * Reads only the tail needed to locate the end-of-central-directory record (42 bytes fast path
 * for commentless archives, up to 22 + 65535 + 20 bytes when a comment is present) and the
 * bounded central directory. It validates every entry's metadata, rejects ZIP64/multi-disk/
 * encryption/unsupported methods/links/special entries, applies entry/size/aggregate/ratio/path
 * caps, canonicalizes paths and rejects duplicate canonical names. Local headers and payloads
 * are read lazily by the resource adapter.
 */
import { readerError, isReaderError } from './errors'
import type { ZipLimits } from './limits'
import { canonicalizeZipPath, decodeZipName } from './paths'

const EOCD_SIG = 0x06054b50
const CD_SIG = 0x02014b50
const ZIP64_LOCATOR_SIG = 0x07064b50
const EOCD_MIN = 22
const EOCD_MAX_COMMENT = 65535
const ZIP64_LOCATOR_EOCD_BYTES = 42
const EOCD_SEARCH_MAX = EOCD_MIN + EOCD_MAX_COMMENT + 20
const RATIO_MIN_BYTES = 4096

export type ZipCompressionMethod = 0 | 8

export interface ZipEntry {
  readonly path: string
  readonly directory: boolean
  readonly method: ZipCompressionMethod
  readonly compressedSize: number
  readonly uncompressedSize: number
  readonly crc32: number
  readonly localHeaderOffset: number
}

export interface ZipArchive {
  readonly entries: readonly ZipEntry[]
  readonly centralDirectoryOffset: number
  readonly centralDirectorySize: number
}

export interface ParseZipOptions {
  readonly fileSize: number
  readonly limits: ZipLimits
  readonly readRange: (start: number, end: number) => Promise<Uint8Array>
}

function findEocd(tail: Uint8Array): number {
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength)
  for (let i = tail.byteLength - EOCD_MIN; i >= 0; i--) {
    if (view.getUint32(i, true) !== EOCD_SIG) continue
    const commentLength = view.getUint16(i + 20, true)
    if (i + EOCD_MIN + commentLength === tail.byteLength) return i
  }
  return -1
}

export function parseZipExtraFields(extra: Uint8Array, context: string | number = 'entry'): void {
  const view = new DataView(extra.buffer, extra.byteOffset, extra.byteLength)
  let pos = 0
  while (pos < extra.byteLength) {
    if (extra.byteLength - pos < 4) throw readerError('corrupt', 'zip-extra-truncated')
    const id = view.getUint16(pos, true)
    const size = view.getUint16(pos + 2, true)
    pos += 4
    if (size > extra.byteLength - pos) throw readerError('corrupt', 'zip-extra-truncated')
    if (id === 0x0001) throw readerError('unsupported', 'zip64-extra')
    if (id === 0x9901) throw readerError('protected', 'zip-aes')
    pos += size
  }
  if (pos !== extra.byteLength) throw readerError('corrupt', `zip-extra:${context}`)
}

export async function parseZipArchive(options: ParseZipOptions): Promise<ZipArchive> {
  const { fileSize, limits, readRange } = options
  if (!Number.isSafeInteger(fileSize) || fileSize < 0) throw readerError('corrupt', 'zip-size')
  if (fileSize < EOCD_MIN) throw readerError('corrupt', 'zip-truncated')

  let tail: Uint8Array
  let tailStart: number
  let eocdPos: number

  // Fast path: commentless archive, read the 20 bytes before EOCD (possible ZIP64 locator) and
  // the 22-byte EOCD in one bounded slice.
  if (fileSize >= EOCD_MIN) {
    const fastLength = Math.min(fileSize, ZIP64_LOCATOR_EOCD_BYTES)
    const fastStart = fileSize - fastLength
    const fast = await readRange(fastStart, fileSize)
    const fastEocdPos = fastLength - EOCD_MIN
    const fastView = new DataView(fast.buffer, fast.byteOffset, fast.byteLength)
    if (fastLength >= EOCD_MIN && fastView.getUint32(fastEocdPos, true) === EOCD_SIG && fastView.getUint16(fastEocdPos + 20, true) === 0) {
      tail = fast
      tailStart = fastStart
      eocdPos = fastEocdPos
    } else {
      const searchLength = Math.min(fileSize, EOCD_SEARCH_MAX)
      tailStart = fileSize - searchLength
      tail = await readRange(tailStart, fileSize)
      eocdPos = findEocd(tail)
      if (eocdPos < 0) throw readerError('corrupt', 'zip-eocd')
    }
  } else {
    throw readerError('corrupt', 'zip-truncated')
  }

  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength)
  if (eocdPos >= 20 && view.getUint32(eocdPos - 20, true) === ZIP64_LOCATOR_SIG) {
    throw readerError('unsupported', 'zip64')
  }

  const diskNumber = view.getUint16(eocdPos + 4, true)
  const centralDisk = view.getUint16(eocdPos + 6, true)
  const entriesOnDisk = view.getUint16(eocdPos + 8, true)
  const totalEntries = view.getUint16(eocdPos + 10, true)
  const centralSize = view.getUint32(eocdPos + 12, true)
  const centralOffset = view.getUint32(eocdPos + 16, true)

  if (
    diskNumber === 0xffff ||
    centralDisk === 0xffff ||
    entriesOnDisk === 0xffff ||
    totalEntries === 0xffff ||
    centralSize === 0xffffffff ||
    centralOffset === 0xffffffff
  ) {
    throw readerError('unsupported', 'zip64')
  }
  if (diskNumber !== 0 || centralDisk !== 0 || entriesOnDisk !== totalEntries) {
    throw readerError('unsupported', 'zip-multidisk')
  }
  if (totalEntries > limits.maxEntries) throw readerError('too_large', 'zip-entry-count')
  if (centralSize > limits.maxCentralDirectoryBytes) throw readerError('too_large', 'zip-central-directory')

  const eocdOffset = tailStart + eocdPos
  if (centralOffset > eocdOffset) throw readerError('corrupt', 'zip-central-offset')
  if (centralSize > 0 && centralOffset + centralSize > eocdOffset) throw readerError('corrupt', 'zip-central-bounds')
  if (totalEntries === 0) {
    if (centralSize !== 0) throw readerError('corrupt', 'zip-central-empty')
    return { entries: [], centralDirectoryOffset: centralOffset, centralDirectorySize: centralSize }
  }
  if (centralSize < totalEntries * 46) throw readerError('corrupt', 'zip-central-truncated')

  const central = await readRange(centralOffset, centralOffset + centralSize)
  const cd = new DataView(central.buffer, central.byteOffset, central.byteLength)
  const entries: ZipEntry[] = []
  const seen = new Map<string, ZipEntry>()
  let pos = 0
  let totalUncompressed = 0
  let totalCompressed = 0

  for (let index = 0; index < totalEntries; index++) {
    if (pos + 46 > central.byteLength) throw readerError('corrupt', 'zip-cd-truncated')
    if (cd.getUint32(pos, true) !== CD_SIG) throw readerError('corrupt', 'zip-cd-signature')

    const versionMadeBy = cd.getUint16(pos + 4, true)
    const flags = cd.getUint16(pos + 8, true)
    const method = cd.getUint16(pos + 10, true)
    const crc32 = cd.getUint32(pos + 16, true)
    const compressedSize = cd.getUint32(pos + 20, true)
    const uncompressedSize = cd.getUint32(pos + 24, true)
    const nameLength = cd.getUint16(pos + 28, true)
    const extraLength = cd.getUint16(pos + 30, true)
    const commentLength = cd.getUint16(pos + 32, true)
    const diskStart = cd.getUint16(pos + 34, true)
    const externalAttributes = cd.getUint32(pos + 38, true)
    const localHeaderOffset = cd.getUint32(pos + 42, true)

    const headerStart = pos
    const nameStart = headerStart + 46
    const nameEnd = nameStart + nameLength
    const extraEnd = nameEnd + extraLength
    const entryEnd = extraEnd + commentLength
    if (entryEnd > central.byteLength) throw readerError('corrupt', 'zip-cd-truncated')

    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff ||
      diskStart === 0xffff
    ) {
      throw readerError('unsupported', 'zip64')
    }
    if (diskStart !== 0) throw readerError('unsupported', 'zip-multidisk')
    if ((flags & 0x0001) !== 0 || (flags & 0x0040) !== 0 || (flags & 0x2000) !== 0) {
      throw readerError('protected', 'zip-encrypted')
    }
    if ((flags & 0x0020) !== 0) throw readerError('unsupported', 'zip-patched')
    if (method !== 0 && method !== 8) throw readerError('unsupported', 'zip-method')
    if (nameLength === 0) throw readerError('corrupt', 'zip-path-empty')
    if (nameLength > limits.maxPathBytes) throw readerError('too_large', 'zip-path')
    parseZipExtraFields(central.subarray(nameEnd, extraEnd), index)

    const rawName = decodeZipName(central.subarray(nameStart, nameEnd), (flags & 0x0800) !== 0)
    const canonical = canonicalizeZipPath(rawName, limits.maxPathBytes)
    if (rawName.length > limits.maxPathBytes) throw readerError('too_large', 'zip-path')

    const unixLike = versionMadeBy >> 8 === 3 || versionMadeBy >> 8 === 19
    const unixMode = (externalAttributes >>> 16) & 0xffff
    const unixType = unixMode & 0xf000
    let unixDirectory = false
    if (unixLike && unixType !== 0) {
      if (unixType === 0xa000) throw readerError('unsupported', 'zip-symlink')
      if (unixType === 0x4000) unixDirectory = true
      else if (unixType !== 0x8000) throw readerError('unsupported', 'zip-special-entry')
    }
    if (canonical.directoryMarker && unixLike && unixType === 0x8000) {
      throw readerError('corrupt', 'zip-entry-type')
    }
    const dosDirectory = (externalAttributes & 0x10) !== 0
    const directory = canonical.directoryMarker || dosDirectory || unixDirectory
    if (directory && (compressedSize !== 0 || uncompressedSize !== 0)) {
      throw readerError('corrupt', 'zip-directory-size')
    }

    if (uncompressedSize > limits.maxEntryBytes) throw readerError('too_large', 'zip-entry-size')
    if (method === 0 && compressedSize !== uncompressedSize) throw readerError('corrupt', 'zip-stored-size')
    if (method === 8 && compressedSize === 0 && uncompressedSize > 0) throw readerError('corrupt', 'zip-size')
    if (uncompressedSize > 0 && compressedSize === 0) throw readerError('corrupt', 'zip-size')
    if (uncompressedSize > RATIO_MIN_BYTES && compressedSize > 0) {
      if (uncompressedSize > compressedSize * limits.maxCompressionRatio) {
        throw readerError('too_large', 'zip-compression-ratio')
      }
    }

    totalUncompressed += uncompressedSize
    totalCompressed += compressedSize
    if (totalUncompressed > limits.maxTotalUncompressedBytes) throw readerError('too_large', 'zip-total-size')
    if (totalUncompressed > RATIO_MIN_BYTES && totalCompressed > 0 && totalUncompressed > totalCompressed * limits.maxCompressionRatio) {
      throw readerError('too_large', 'zip-compression-ratio')
    }

    if (localHeaderOffset + 30 > centralOffset) throw readerError('corrupt', 'zip-local-offset')
    if (localHeaderOffset + 30 + compressedSize > centralOffset) throw readerError('corrupt', 'zip-local-bounds')

    if (seen.has(canonical.path)) throw readerError('corrupt', 'zip-duplicate-path')
    const entry: ZipEntry = Object.freeze({
      path: canonical.path,
      directory,
      method: method as ZipCompressionMethod,
      compressedSize,
      uncompressedSize,
      crc32,
      localHeaderOffset,
    })
    seen.set(entry.path, entry)
    entries.push(entry)
    pos = entryEnd
  }

  if (pos !== central.byteLength) throw readerError('corrupt', 'zip-cd-trailing')
  return { entries: Object.freeze(entries), centralDirectoryOffset: centralOffset, centralDirectorySize: centralSize }
}
