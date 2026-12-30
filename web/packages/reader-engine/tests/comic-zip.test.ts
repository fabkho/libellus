import { deflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import type { LocalBytes, ReaderError } from '@libellus/reader-engine/types'
import {
  classifyZipContainer,
  classifyZipInput,
  createZipResource,
  crc32,
  isImageZipPath,
  type ZipLimits,
} from '@libellus/reader-engine/zip'

// ---------------------------------------------------------------------------
// Independent ZIP fixture builder (raw local headers + central directory + EOCD)
// ---------------------------------------------------------------------------

type Indexed<T> = { readonly [index: number]: T | undefined; readonly length: number }
function at<T>(items: Indexed<T>, index: number): T {
  const item = items[index]
  if (item === undefined) throw new Error(`no item at ${index}`)
  return item
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[i] = c >>> 0
  }
  return table
})()

function fixtureCrc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (const byte of bytes) c = at(CRC_TABLE, (c ^ byte) & 0xff) ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

const LOCAL_SIG = 0x04034b50
const CENTRAL_SIG = 0x02014b50
const EOCD_SIG = 0x06054b50
const ZIP64_LOCATOR_SIG = 0x07064b50
const TEXT = new TextEncoder()

type FixtureEntry = {
  name: string | Uint8Array
  data?: Uint8Array
  method?: 0 | 8
  flags?: number
  utf8?: boolean
  crc?: number
  compressedData?: Uint8Array
  compressedSize?: number
  uncompressedSize?: number
  dataDescriptor?: boolean
  localExtra?: Uint8Array
  centralExtra?: Uint8Array
  externalAttributes?: number
  versionMadeBy?: number
  diskStart?: number
  localMethod?: number
  localFlags?: number
}

type BuiltEntry = {
  localHeaderOffset: number
  localNameOffset: number
  localExtraOffset: number
  dataOffset: number
  compressedLength: number
  dataLength: number
  centralHeaderOffset: number
  centralNameOffset: number
  centralExtraOffset: number
  nameBytes: Uint8Array
  localExtraLength: number
  centralExtraLength: number
}

type BuiltZip = {
  bytes: Uint8Array
  entries: BuiltEntry[]
  centralOffset: number
  centralSize: number
  eocdOffset: number
}

type FixtureOptions = {
  comment?: string | Uint8Array
  zip64Locator?: boolean
  eocd?: Partial<{
    diskNumber: number
    centralDisk: number
    entriesOnDisk: number
    totalEntries: number
    centralSize: number
    centralOffset: number
  }>
}

function bytesOf(value: Uint8Array | string | undefined): Uint8Array {
  if (value === undefined) return new Uint8Array(0)
  return typeof value === 'string' ? TEXT.encode(value) : value
}

function u16(bytes: Uint8Array, offset: number, value: number): void {
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint16(offset, value, true)
}

function u32(bytes: Uint8Array, offset: number, value: number): void {
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint32(offset, value, true)
}

// Central metadata is kept outside BuiltEntry to keep the returned layout type small.
const centralMeta: {
  nameBytes: Uint8Array
  flags: number
  method: number
  crc: number
  compressedSize: number
  uncompressedSize: number
  centralExtra: Uint8Array
  localHeaderOffset: number
  externalAttributes: number
  versionMadeBy: number
  diskStart: number
}[] = []

function buildZip(entries: FixtureEntry[], options: FixtureOptions = {}): BuiltZip {
  const chunks: Uint8Array[] = []
  const built: BuiltEntry[] = []
  let offset = 0

  const push = (part: Uint8Array): void => {
    chunks.push(part)
    offset += part.length
  }

  for (const entry of entries) {
    const data = entry.data ?? new Uint8Array(0)
    const method = entry.method ?? 0
    const compressedData =
      entry.compressedData ?? (method === 8 ? new Uint8Array(deflateRawSync(data)) : data)
    const crc = entry.crc ?? fixtureCrc32(data)
    const compressedSize = entry.compressedSize ?? compressedData.length
    const uncompressedSize = entry.uncompressedSize ?? data.length
    let flags = entry.flags ?? 0
    const autoUtf8 = typeof entry.name === 'string' && /[\u0080-\uffff]/.test(entry.name)
    if (entry.utf8 ?? autoUtf8) flags |= 0x0800
    if (entry.dataDescriptor) flags |= 0x0008
    const nameBytes = typeof entry.name === 'string' ? TEXT.encode(entry.name) : entry.name
    const localFlags = entry.localFlags ?? flags
    const localMethod = entry.localMethod ?? method
    const localExtra = entry.localExtra ?? new Uint8Array(0)
    const centralExtra = entry.centralExtra ?? new Uint8Array(0)
    const descriptor = entry.dataDescriptor ? new Uint8Array(16) : new Uint8Array(0)
    if (entry.dataDescriptor) {
      u32(descriptor, 0, 0x08074b50)
      u32(descriptor, 4, crc)
      u32(descriptor, 8, compressedSize)
      u32(descriptor, 12, uncompressedSize)
    }

    const localHeaderOffset = offset
    const localHeader = new Uint8Array(30)
    u32(localHeader, 0, LOCAL_SIG)
    u16(localHeader, 4, 20)
    u16(localHeader, 6, localFlags)
    u16(localHeader, 8, localMethod)
    u16(localHeader, 10, 0)
    u16(localHeader, 12, 0)
    if (entry.dataDescriptor) {
      u32(localHeader, 14, 0)
      u32(localHeader, 18, 0)
      u32(localHeader, 22, 0)
    } else {
      u32(localHeader, 14, crc)
      u32(localHeader, 18, compressedSize)
      u32(localHeader, 22, uncompressedSize)
    }
    u16(localHeader, 26, nameBytes.length)
    u16(localHeader, 28, localExtra.length)
    push(localHeader)
    const localNameOffset = offset
    push(nameBytes)
    const localExtraOffset = offset
    push(localExtra)
    const dataOffset = offset
    push(compressedData)
    push(descriptor)

    built.push({
      localHeaderOffset,
      localNameOffset,
      localExtraOffset,
      dataOffset,
      compressedLength: compressedData.length,
      dataLength: data.length,
      centralHeaderOffset: 0,
      centralNameOffset: 0,
      centralExtraOffset: 0,
      nameBytes,
      localExtraLength: localExtra.length,
      centralExtraLength: centralExtra.length,
    })
    // Temporary shape retained until central directory offsets are known.
    built[built.length - 1] = {
      ...at(built, built.length - 1),
      nameBytes,
      localExtraLength: localExtra.length,
      centralExtraLength: centralExtra.length,
      localHeaderOffset,
    }
    // Keep per-entry central metadata alongside the layout via closure arrays.
    centralMeta.push({
      nameBytes,
      flags,
      method,
      crc,
      compressedSize,
      uncompressedSize,
      centralExtra,
      localHeaderOffset,
      externalAttributes: entry.externalAttributes ?? 0,
      versionMadeBy: entry.versionMadeBy ?? 0x0314,
      diskStart: entry.diskStart ?? 0,
    })
  }

  const centralOffset = offset
  for (let i = 0; i < built.length; i++) {
    const layout = at(built, i)
    const meta = at(centralMeta, i)
    const centralHeaderOffset = offset
    const centralHeader = new Uint8Array(46)
    u32(centralHeader, 0, CENTRAL_SIG)
    u16(centralHeader, 4, meta.versionMadeBy)
    u16(centralHeader, 6, 20)
    u16(centralHeader, 8, meta.flags)
    u16(centralHeader, 10, meta.method)
    u16(centralHeader, 12, 0)
    u16(centralHeader, 14, 0)
    u32(centralHeader, 16, meta.crc)
    u32(centralHeader, 20, meta.compressedSize)
    u32(centralHeader, 24, meta.uncompressedSize)
    u16(centralHeader, 28, meta.nameBytes.length)
    u16(centralHeader, 30, meta.centralExtra.length)
    u16(centralHeader, 32, 0)
    u16(centralHeader, 34, meta.diskStart)
    u16(centralHeader, 36, 0)
    u32(centralHeader, 38, meta.externalAttributes)
    u32(centralHeader, 42, meta.localHeaderOffset)
    push(centralHeader)
    const centralNameOffset = offset
    push(meta.nameBytes)
    const centralExtraOffset = offset
    push(meta.centralExtra)
    built[i] = { ...layout, centralHeaderOffset, centralNameOffset, centralExtraOffset }
  }
  const centralSize = offset - centralOffset
  const commentBytes = bytesOf(options.comment)
  if (options.zip64Locator) {
    const locator = new Uint8Array(20)
    u32(locator, 0, ZIP64_LOCATOR_SIG)
    push(locator)
  }
  const eocdOffset = offset
  const eocd = new Uint8Array(22)
  u32(eocd, 0, EOCD_SIG)
  const totalEntries = options.eocd?.totalEntries ?? built.length
  u16(eocd, 4, options.eocd?.diskNumber ?? 0)
  u16(eocd, 6, options.eocd?.centralDisk ?? 0)
  u16(eocd, 8, options.eocd?.entriesOnDisk ?? totalEntries)
  u16(eocd, 10, totalEntries)
  u32(eocd, 12, options.eocd?.centralSize ?? centralSize)
  u32(eocd, 16, options.eocd?.centralOffset ?? centralOffset)
  u16(eocd, 20, commentBytes.length)
  push(eocd)
  push(commentBytes)

  const bytes = new Uint8Array(offset)
  let cursor = 0
  for (const chunk of chunks) {
    bytes.set(chunk, cursor)
    cursor += chunk.length
  }
  return { bytes, entries: built, centralOffset, centralSize, eocdOffset }
}

// buildZip is synchronous and never nested, so clear the scratch metadata per call by rebuilding
// it inside a wrapper that resets the array first.
function zip(entries: FixtureEntry[], options: FixtureOptions = {}): BuiltZip {
  centralMeta.length = 0
  return buildZip(entries, options)
}

// ---------------------------------------------------------------------------
// LocalBytes helpers
// ---------------------------------------------------------------------------

type MemoryOptions = {
  calls?: [number, number][]
  onSlice?: (
    start: number,
    end: number,
    signal: AbortSignal | undefined,
    callIndex: number,
  ) => Uint8Array | Promise<Uint8Array> | undefined
}

function abortError(): Error {
  return Object.assign(new Error('aborted'), { name: 'AbortError' })
}

function memoryLocal(bytes: Uint8Array, options: MemoryOptions = {}): LocalBytes {
  let callIndex = 0
  return {
    size: bytes.length,
    async slice(start, end, signal) {
      const index = callIndex++
      options.calls?.push([start, end])
      if (signal?.aborted) throw abortError()
      const custom = options.onSlice?.(start, end, signal, index)
      if (custom !== undefined) return await custom
      return bytes.slice(start, end)
    },
  }
}

async function failure(promise: Promise<unknown>): Promise<ReaderError> {
  try {
    await promise
  } catch (error) {
    return error as ReaderError
  }
  throw new Error('expected a typed rejection')
}

function expectCode(error: unknown, code: ReaderError['code'], detail?: string): void {
  expect(error).toBeInstanceOf(Error)
  expect((error as Error).name).toBe('ReaderError')
  expect((error as ReaderError).code).toBe(code)
  if (detail !== undefined) expect((error as ReaderError).detail).toBe(detail)
}

const smallLimits: Partial<ZipLimits> = {
  maxFileBytes: 64 * 1024 * 1024,
}

// ---------------------------------------------------------------------------
// CRC + basic archive / resource reads
// ---------------------------------------------------------------------------

describe('bounded ZIP resource: CRC and stored/Deflate reads', () => {
  it('computes standard IEEE CRC-32 vectors', () => {
    expect(crc32(TEXT.encode('123456789'))).toBe(0xcbf43926)
    expect(crc32(new Uint8Array(0))).toBe(0)
  })

  it('opens by reading only tail + central directory, not the payload', async () => {
    const payload = new Uint8Array(4096).fill(0x5a)
    const built = zip([
      { name: 'a.jpg', data: payload },
      { name: 'b.png', data: new Uint8Array(16).fill(1), method: 8 },
    ])
    const calls: [number, number][] = []
    const resource = await createZipResource(memoryLocal(built.bytes, { calls }), { limits: smallLimits })
    const stats = resource.stats()
    expect(stats.requests).toBe(2)
    expect(stats.bytesRequested).toBe(42 + built.centralSize)
    expect(stats.bytesRequested).toBeLessThan(built.bytes.length / 10)
    expect(stats.centralDirectoryBytes).toBe(built.centralSize)
    expect(stats.outputBytes).toBe(0)
    expect(resource.entries.map((entry) => entry.path)).toEqual(['a.jpg', 'b.png'])
    expect(calls).toEqual([
      [built.bytes.length - 42, built.bytes.length],
      [built.centralOffset, built.centralOffset + built.centralSize],
    ])
    await resource.close()
  })

  it('finds EOCD behind an archive comment and stays within the search window', async () => {
    const payload = new Uint8Array(200_000).fill(7)
    const built = zip([{ name: 'a.jpg', data: payload }], { comment: 'x'.repeat(100) })
    const resource = await createZipResource(memoryLocal(built.bytes), { limits: smallLimits })
    const stats = resource.stats()
    expect(stats.bytesRequested).toBe(42 + (22 + 65535 + 20) + built.centralSize)
    expect(stats.bytesRequested).toBeLessThan(built.bytes.length)
    const storedBytes = await resource.readBytes('a.jpg')
    if (!storedBytes) throw new Error('no bytes for a.jpg')
    expect(new Uint8Array(storedBytes)).toEqual(payload)
    await resource.close()
  })

  it('reads stored and Deflate entries independently with exact seek bytes', async () => {
    const stored = new Uint8Array(100).map((_, i) => i)
    const deflated = TEXT.encode('manga page '.repeat(200))
    const built = zip([
      { name: 'stored.jpg', data: stored, method: 0 },
      { name: 'deflate.png', data: deflated, method: 8 },
    ])
    const calls: [number, number][] = []
    const resource = await createZipResource(memoryLocal(built.bytes, { calls }), { limits: smallLimits })
    const openStats = resource.stats()

    const storedEntry = at(built.entries, 0)
    const storedBytes = await resource.readBytes('stored.jpg')
    expect(storedBytes).toEqual(stored)
    let delta = resource.stats()
    expect(delta.bytesRequested - openStats.bytesRequested).toBe(30 + 10 + stored.length)
    expect(delta.requests - openStats.requests).toBe(3)
    expect(delta.compressedBytesRead).toBe(stored.length)
    expect(delta.outputBytes).toBe(stored.length)
    expect(delta.entriesRead).toBe(1)
    expect(delta.bytesRequested).toBeLessThan(built.bytes.length)
    expect(calls.some(([start, end]) => start <= storedEntry.localHeaderOffset && end >= storedEntry.dataOffset + stored.length)).toBe(false)

    const deflateEntry = at(built.entries, 1)
    const deflateDeltaStart = resource.stats()
    const deflatedBytes = await resource.readBytes('deflate.png')
    expect(deflatedBytes).toEqual(deflated)
    delta = resource.stats()
    expect(delta.bytesRequested - deflateDeltaStart.bytesRequested).toBe(
      30 + 11 + deflateEntry.compressedLength,
    )
    expect(delta.compressedBytesRead - deflateDeltaStart.compressedBytesRead).toBe(deflateEntry.compressedLength)
    expect(delta.outputBytes - deflateDeltaStart.outputBytes).toBe(deflated.length)
    expect(delta.requests - deflateDeltaStart.requests).toBe(3)
    expect(resource.entries.find((entry) => entry.path === 'deflate.png')?.compressedSize).toBe(
      deflateEntry.compressedLength,
    )
    await resource.close()
  })

  it('streams stored bytes in bounded chunks and reports offsets/output counts', async () => {
    const data = new Uint8Array(40).map((_, i) => i + 1)
    const built = zip([{ name: 'page.jpg', data }])
    const resource = await createZipResource(memoryLocal(built.bytes), {
      limits: { ...smallLimits, readChunkBytes: 8 },
    })
    const chunks: [number, number][] = []
    const stats = await resource.streamEntry('page.jpg', (chunk, offset) => {
      chunks.push([offset, chunk.length])
      expect(chunk.length).toBeLessThanOrEqual(8)
    })
    expect(stats).toMatchObject({
      path: 'page.jpg',
      bytes: 40,
      chunks: 5,
      compressedBytes: 40,
      crc32: fixtureCrc32(data),
    })
    expect(chunks).toEqual([
      [0, 8],
      [8, 8],
      [16, 8],
      [24, 8],
      [32, 8],
    ])
    expect(resource.stats().outputChunks).toBe(5)
    expect(resource.stats().compressedBytesRead).toBe(40)
    await resource.close()
  })

  it('streams Deflate output with small compressed chunks and checks CRC', async () => {
    const data = TEXT.encode('panel '.repeat(300))
    const built = zip([{ name: 'page.png', data, method: 8 }])
    const resource = await createZipResource(memoryLocal(built.bytes), {
      limits: { ...smallLimits, readChunkBytes: 4 },
    })
    const chunks: Uint8Array[] = []
    const stats = await resource.streamEntry('page.png', (chunk) => {
      chunks.push(chunk.slice())
    })
    const joined = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0))
    let cursor = 0
    for (const chunk of chunks) {
      joined.set(chunk, cursor)
      cursor += chunk.length
    }
    expect(joined).toEqual(data)
    expect(stats?.bytes).toBe(data.length)
    expect(stats?.compressedBytes).toBe(at(built.entries, 0).compressedLength)
    expect(resource.stats().compressedBytesRead).toBe(at(built.entries, 0).compressedLength)
    expect(resource.stats().outputBytes).toBe(data.length)
    await resource.close()
  })

  it('supports data descriptors (local sizes zero, central metadata authoritative)', async () => {
    const data = TEXT.encode('descriptor payload')
    const built = zip([{ name: 'd.png', data, method: 8, dataDescriptor: true }])
    const resource = await createZipResource(memoryLocal(built.bytes), { limits: smallLimits })
    expect(await resource.readBytes('d.png')).toEqual(data)
    await resource.close()
  })

  it('reads empty stored and Deflate entries', async () => {
    const built = zip([
      { name: 'empty-stored.txt', data: new Uint8Array(0), method: 0 },
      { name: 'empty-deflate.txt', data: new Uint8Array(0), method: 8 },
    ])
    const resource = await createZipResource(memoryLocal(built.bytes), { limits: smallLimits })
    expect(await resource.readBytes('empty-stored.txt')).toEqual(new Uint8Array(0))
    expect(await resource.readBytes('empty-deflate.txt')).toEqual(new Uint8Array(0))
    expect(resource.stats().outputBytes).toBe(0)
    await resource.close()
  })

  it('handles directories, missing paths, getSize/has, loadText/loadBlob', async () => {
    const built = zip([
      { name: 'chapters/', data: new Uint8Array(0) },
      { name: 'chapters/page.txt', data: TEXT.encode('café ページ') },
      { name: 'cover.png', data: new Uint8Array([1, 2, 3, 4]) },
      { name: 'bad-utf8.txt', data: new Uint8Array([0xff, 0xfe]) },
    ])
    const resource = await createZipResource(memoryLocal(built.bytes), { limits: smallLimits })
    const dir = resource.entry('chapters')
    expect(dir?.directory).toBe(true)
    expect(resource.has('chapters/')).toBe(false)
    expect(resource.getSize('chapters')).toBe(0)
    expect(resource.getSize('missing.jpg')).toBeNull()
    expect(await resource.readBytes('missing.jpg')).toBeNull()
    expect(await resource.streamEntry('missing.jpg', () => undefined)).toBeNull()
    expect(await resource.loadText('missing.jpg')).toBeNull()
    expect(await resource.loadBlob('missing.jpg')).toBeNull()

    expect(await resource.loadText('chapters/page.txt')).toBe('café ページ')
    const blob = await resource.loadBlob('cover.png', 'image/png')
    expect(blob?.type).toBe('image/png')
    expect(blob?.size).toBe(4)
    if (!blob) throw new Error('no blob for cover.png')
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4]))

    const utf8Err = await failure(resource.loadText('bad-utf8.txt'))
    expectCode(utf8Err, 'corrupt', 'zip-text-utf8')
    const capErr = await failure(resource.loadText('chapters/page.txt', { maxBytes: 3 }))
    expect(capErr.code).toBe('too_large')
    await resource.close()
  })

  it('accepts nested, Unicode (UTF-8 and CP437) and leading-zero paths', async () => {
    const cp437Name = Uint8Array.from([
      0x63,
      0x61,
      0x66,
      0x82,
      0x2e,
      0x6a,
      0x70,
      0x67, // "café.jpg" in CP437 (0x82 = é)
    ])
    const built = zip([
      { name: 'chapters/001.jpg', data: new Uint8Array([1]) },
      { name: 'chapters/002.jpg', data: new Uint8Array([2]) },
      { name: 'chapters/010.jpg', data: new Uint8Array([3]) },
      { name: 'café/ページ.png', data: new Uint8Array([4]) },
      { name: cp437Name, data: new Uint8Array([5]), utf8: false },
    ])
    const resource = await createZipResource(memoryLocal(built.bytes), { limits: smallLimits })
    expect(resource.entries.map((entry) => entry.path)).toEqual([
      'chapters/001.jpg',
      'chapters/002.jpg',
      'chapters/010.jpg',
      'café/ページ.png',
      'café.jpg',
    ])
    expect(await resource.readBytes('café/ページ.png')).toEqual(new Uint8Array([4]))
    expect(await resource.readBytes('café.jpg')).toEqual(new Uint8Array([5]))
    await resource.close()
  })

  it('handles an empty archive', async () => {
    const built = zip([])
    const resource = await createZipResource(memoryLocal(built.bytes), { limits: smallLimits })
    expect(resource.entries).toEqual([])
    expect(resource.stats().requests).toBe(1)
    expect(resource.getSize('a.jpg')).toBeNull()
    expect(await resource.readBytes('a.jpg')).toBeNull()
    expect((await classifyZipContainer(resource)).kind).toBe('unknown')
    await resource.close()
  })
})

// ---------------------------------------------------------------------------
// Container discrimination
// ---------------------------------------------------------------------------

describe('ZIP container discrimination (EPUB vs CBZ)', () => {
  it('recognizes EPUB by mimetype content + META-INF/container.xml even with images', async () => {
    const built = zip([
      { name: 'mimetype', data: TEXT.encode('application/epub+zip'), method: 0 },
      { name: 'META-INF/container.xml', data: TEXT.encode('<container/>'), method: 8 },
      { name: 'OEBPS/page.xhtml', data: TEXT.encode('<html/>') },
      { name: 'OEBPS/art.png', data: new Uint8Array([1, 2, 3]) },
    ])
    const result = await classifyZipInput(memoryLocal(built.bytes), { limits: smallLimits })
    expect(result.kind).toBe('epub')
    expect(result.hasEpubMimetype).toBe(true)
    expect(result.hasEpubContainer).toBe(true)
    expect(result.imageEntries).toEqual(['OEBPS/art.png'])
    expect(result.entryCount).toBe(4)
  })

  it('recognizes CBZ by image entries without needing filename or MIME', async () => {
    const built = zip([
      { name: 'ComicInfo.xml', data: TEXT.encode('<ComicInfo/>') },
      { name: 'chapters/001.jpg', data: new Uint8Array([1, 2]) },
      { name: 'chapters/002.WEBP', data: new Uint8Array([3, 4]) },
      { name: 'chapters/notes.txt', data: TEXT.encode('hi') },
    ])
    const result = await classifyZipInput(memoryLocal(built.bytes), { limits: smallLimits })
    expect(result.kind).toBe('cbz')
    expect(result.hasEpubMimetype).toBe(false)
    expect(result.hasEpubContainer).toBe(false)
    expect(result.imageEntries).toEqual(['chapters/001.jpg', 'chapters/002.WEBP'])
  })

  it('classifies archives with no EPUB markers and no images as unknown', async () => {
    const built = zip([{ name: 'readme.txt', data: TEXT.encode('plain') }])
    expect((await classifyZipInput(memoryLocal(built.bytes))).kind).toBe('unknown')
  })

  it('refuses conflicting or incomplete EPUB markers as corrupt', async () => {
    const mimetypeOnly = zip([{ name: 'mimetype', data: TEXT.encode('application/epub+zip') }])
    expectCode(await failure(classifyZipInput(memoryLocal(mimetypeOnly.bytes))), 'corrupt', 'zip-epub-mimetype-without-container')

    const containerOnly = zip([{ name: 'META-INF/container.xml', data: TEXT.encode('<container/>') }])
    expectCode(await failure(classifyZipInput(memoryLocal(containerOnly.bytes))), 'corrupt', 'zip-epub-container-without-mimetype')

    const wrongMimetype = zip([
      { name: 'mimetype', data: TEXT.encode('application/other') },
      { name: 'META-INF/container.xml', data: TEXT.encode('<container/>') },
    ])
    expectCode(await failure(classifyZipInput(memoryLocal(wrongMimetype.bytes))), 'corrupt', 'zip-epub-container-without-mimetype')

    const oversizedMimetype = zip([
      { name: 'mimetype', data: new Uint8Array(200).fill(0x20) },
      { name: 'META-INF/container.xml', data: TEXT.encode('<container/>') },
    ])
    expectCode(await failure(classifyZipInput(memoryLocal(oversizedMimetype.bytes))), 'corrupt', 'zip-epub-container-without-mimetype')
  })

  it('supports custom image predicate and the exported baseline predicate', async () => {
    expect(isImageZipPath('a/b.JPG')).toBe(true)
    expect(isImageZipPath('.jpg')).toBe(false)
    expect(isImageZipPath('nested/page.jpeg')).toBe(true)
    expect(isImageZipPath('a.jpg/')).toBe(false)
    const built = zip([{ name: 'page.avif', data: new Uint8Array([1]) }])
    expect((await classifyZipInput(memoryLocal(built.bytes))).kind).toBe('unknown')
    const custom = await classifyZipInput(memoryLocal(built.bytes), {
      isImagePath: (path) => path.endsWith('.avif'),
    })
    expect(custom.kind).toBe('cbz')
    expect(custom.imageEntries).toEqual(['page.avif'])
  })

  it('classification keeps resource ownership with the caller', async () => {
    const built = zip([{ name: '001.jpg', data: new Uint8Array([1]) }])
    const resource = await createZipResource(memoryLocal(built.bytes), { limits: smallLimits })
    expect((await classifyZipContainer(resource)).kind).toBe('cbz')
    expect(resource.isClosed()).toBe(false)
    await resource.close()
    expectCode(await failure(classifyZipContainer(resource)), 'canceled', 'zip-closed')
  })
})

// ---------------------------------------------------------------------------
// Structural validation: EOCD, ZIP64, multipart, encryption, methods, paths
// ---------------------------------------------------------------------------

describe('bounded ZIP probe validation', () => {
  it('rejects non-ZIP, truncated, and trailing-garbage input', async () => {
    const built = zip([{ name: 'a.jpg', data: new Uint8Array([1, 2, 3]) }])
    expectCode(
      await failure(createZipResource(memoryLocal(TEXT.encode('not a zip at all, just plain bytes '.repeat(2))))),
      'corrupt',
      'zip-eocd',
    )
    expectCode(
      await failure(createZipResource(memoryLocal(TEXT.encode('not a zip')))),
      'corrupt',
      'zip-truncated',
    )
    expectCode(
      await failure(createZipResource(memoryLocal(built.bytes.subarray(0, built.bytes.length - 5)))),
      'corrupt',
      'zip-eocd',
    )
    expectCode(
      await failure(createZipResource(memoryLocal(new Uint8Array(Math.max(22, 1024))))),
      'corrupt',
      'zip-eocd',
    )
    const withGarbage = new Uint8Array(built.bytes.length + 3)
    withGarbage.set(built.bytes)
    withGarbage.fill(0xaa, built.bytes.length)
    expectCode(await failure(createZipResource(memoryLocal(withGarbage))), 'corrupt', 'zip-eocd')
  })

  it('rejects ZIP64 markers (EOCD sentinels, locator and extra field)', async () => {
    const sentinelEntries = zip([{ name: 'a.jpg', data: new Uint8Array([1]) }], {
      eocd: { totalEntries: 0xffff },
    })
    expectCode(await failure(createZipResource(memoryLocal(sentinelEntries.bytes))), 'unsupported', 'zip64')

    const sentinelOffset = zip([{ name: 'a.jpg', data: new Uint8Array([1]) }], {
      eocd: { centralOffset: 0xffffffff },
    })
    expectCode(await failure(createZipResource(memoryLocal(sentinelOffset.bytes))), 'unsupported', 'zip64')

    const locator = zip([{ name: 'a.jpg', data: new Uint8Array([1]) }], { zip64Locator: true })
    expectCode(await failure(createZipResource(memoryLocal(locator.bytes))), 'unsupported', 'zip64')

    const extra = zip([
      {
        name: 'a.jpg',
        data: new Uint8Array([1]),
        centralExtra: Uint8Array.from([0x01, 0x00, 0x00, 0x00]),
      },
    ])
    expectCode(await failure(createZipResource(memoryLocal(extra.bytes))), 'unsupported', 'zip64-extra')

    const patched = zip([{ name: 'a.jpg', data: new Uint8Array([1]) }])
    const bytes = patched.bytes.slice()
    u32(bytes, at(patched.entries, 0).centralHeaderOffset + 20, 0xffffffff)
    expectCode(await failure(createZipResource(memoryLocal(bytes))), 'unsupported', 'zip64')
  })

  it('rejects multi-disk markers', async () => {
    const disk = zip([{ name: 'a.jpg', data: new Uint8Array([1]) }], { eocd: { diskNumber: 1 } })
    expectCode(await failure(createZipResource(memoryLocal(disk.bytes))), 'unsupported', 'zip-multidisk')
    const entriesMismatch = zip([{ name: 'a.jpg', data: new Uint8Array([1]) }], {
      eocd: { totalEntries: 1, entriesOnDisk: 0 },
    })
    expectCode(
      await failure(createZipResource(memoryLocal(entriesMismatch.bytes))),
      'unsupported',
      'zip-multidisk',
    )
    const diskStart = zip([{ name: 'a.jpg', data: new Uint8Array([1]) }])
    const bytes = diskStart.bytes.slice()
    u16(bytes, at(diskStart.entries, 0).centralHeaderOffset + 34, 1)
    expectCode(await failure(createZipResource(memoryLocal(bytes))), 'unsupported', 'zip-multidisk')
  })

  it('rejects encrypted entries and unsupported methods/flags/special entries', async () => {
    const encrypted = zip([{ name: 'a.jpg', data: new Uint8Array([1]), flags: 0x0001 }])
    expectCode(await failure(createZipResource(memoryLocal(encrypted.bytes))), 'protected', 'zip-encrypted')

    const strong = zip([{ name: 'a.jpg', data: new Uint8Array([1]), flags: 0x0040 }])
    expectCode(await failure(createZipResource(memoryLocal(strong.bytes))), 'protected', 'zip-encrypted')

    const aes = zip([
      {
        name: 'a.jpg',
        data: new Uint8Array([1]),
        centralExtra: Uint8Array.from([0x01, 0x99, 0x00, 0x00]),
      },
    ])
    expectCode(await failure(createZipResource(memoryLocal(aes.bytes))), 'protected', 'zip-aes')

    const method = zip([{ name: 'a.jpg', data: new Uint8Array([1]) }])
    const methodBytes = method.bytes.slice()
    u16(methodBytes, at(method.entries, 0).centralHeaderOffset + 10, 99)
    expectCode(await failure(createZipResource(memoryLocal(methodBytes))), 'unsupported', 'zip-method')

    const patched = zip([{ name: 'a.jpg', data: new Uint8Array([1]), flags: 0x0020 }])
    expectCode(await failure(createZipResource(memoryLocal(patched.bytes))), 'unsupported', 'zip-patched')

    const symlink = zip([
      {
        name: 'link.jpg',
        data: new Uint8Array(0),
        externalAttributes: (0xa1ff << 16) >>> 0,
      },
    ])
    expectCode(await failure(createZipResource(memoryLocal(symlink.bytes))), 'unsupported', 'zip-symlink')

    const fifo = zip([
      {
        name: 'special.jpg',
        data: new Uint8Array(0),
        externalAttributes: (0x6000 << 16) >>> 0,
      },
    ])
    expectCode(await failure(createZipResource(memoryLocal(fifo.bytes))), 'unsupported', 'zip-special-entry')
  })

  it('rejects duplicate, absolute, traversal, backslash, encoded-separator, control and unnormalized-duplicate paths', async () => {
    const cases: [FixtureEntry[], string][] = [
      [
        [
          { name: 'a/001.jpg', data: new Uint8Array([1]) },
          { name: 'a/001.jpg', data: new Uint8Array([2]) },
        ],
        'zip-duplicate-path',
      ],
      [
        [
          { name: 'café.jpg', data: new Uint8Array([1]) },
          { name: 'cafe\u0301.jpg', data: new Uint8Array([2]) },
        ],
        'zip-duplicate-path',
      ],
      [[{ name: '/abs.jpg', data: new Uint8Array([1]) }], 'zip-path-absolute'],
      [[{ name: 'C:/drive.jpg', data: new Uint8Array([1]) }], 'zip-path-drive'],
      [[{ name: 'a/../b.jpg', data: new Uint8Array([1]) }], 'zip-path-traversal'],
      [[{ name: './a.jpg', data: new Uint8Array([1]) }], 'zip-path-traversal'],
      [[{ name: 'a\\b.jpg', data: new Uint8Array([1]) }], 'zip-path-backslash'],
      [[{ name: 'a%2Fb.jpg', data: new Uint8Array([1]) }], 'zip-path-encoded-separator'],
      [[{ name: 'a%5cb.jpg', data: new Uint8Array([1]) }], 'zip-path-encoded-separator'],
      [[{ name: 'a%00b.jpg', data: new Uint8Array([1]) }], 'zip-path-encoded-separator'],
      [[{ name: 'a\u0001b.jpg', data: new Uint8Array([1]) }], 'zip-path-control'],
      [[{ name: 'a//b.jpg', data: new Uint8Array([1]) }], 'zip-path-traversal'],
      [[{ name: new Uint8Array(0), data: new Uint8Array([1]) }], 'zip-path-empty'],
      [[{ name: new Uint8Array([0xff]), flags: 0x0800, data: new Uint8Array([1]) }], 'zip-name-utf8'],
    ]
    for (const [entries, detail] of cases) {
      const built = zip(entries)
      expectCode(await failure(createZipResource(memoryLocal(built.bytes))), 'corrupt', detail)
    }
  })

  it('rejects directories with payload data and empty names', async () => {
    const dirWithData = zip([{ name: 'chapters/', data: new Uint8Array([1]) }])
    expectCode(
      await failure(createZipResource(memoryLocal(dirWithData.bytes))),
      'corrupt',
      'zip-directory-size',
    )
    const emptyName = zip([{ name: new Uint8Array(0), data: new Uint8Array([1]) }])
    expectCode(await failure(createZipResource(memoryLocal(emptyName.bytes))), 'corrupt', 'zip-path-empty')
  })

  it('rejects path-name caps and reads oversized paths with typed errors', async () => {
    const built = zip([{ name: 'long-name-page.jpg', data: new Uint8Array([1]) }])
    expectCode(
      await failure(createZipResource(memoryLocal(built.bytes), { limits: { maxPathBytes: 4 } })),
      'too_large',
      'zip-path',
    )
  })
})

// ---------------------------------------------------------------------------
// Size, count, ratio, output and read-budget caps
// ---------------------------------------------------------------------------

describe('bounded ZIP caps and actual-output enforcement', () => {
  it('enforces file, entry, count, central-directory and aggregate declarations', async () => {
    const built = zip([
      { name: 'a.jpg', data: new Uint8Array(16).fill(1) },
      { name: 'b.jpg', data: new Uint8Array(16).fill(2) },
    ])
    expectCode(
      await failure(createZipResource(memoryLocal(built.bytes), { limits: { maxFileBytes: built.bytes.length - 1 } })),
      'too_large',
      'zip-file-size',
    )
    expectCode(
      await failure(createZipResource(memoryLocal(built.bytes), { limits: { maxEntries: 1 } })),
      'too_large',
      'zip-entry-count',
    )
    expectCode(
      await failure(createZipResource(memoryLocal(built.bytes), { limits: { maxCentralDirectoryBytes: 10 } })),
      'too_large',
      'zip-central-directory',
    )
    expectCode(
      await failure(createZipResource(memoryLocal(built.bytes), { limits: { maxEntryBytes: 8 } })),
      'too_large',
      'zip-entry-size',
    )
    expectCode(
      await failure(createZipResource(memoryLocal(built.bytes), { limits: { maxTotalUncompressedBytes: 20 } })),
      'too_large',
      'zip-total-size',
    )
  })

  it('enforces declared compression ratio', async () => {
    const zeros = new Uint8Array(5000)
    const built = zip([{ name: 'bomb.png', data: zeros, method: 8 }])
    expectCode(
      await failure(createZipResource(memoryLocal(built.bytes), { limits: { maxCompressionRatio: 5 } })),
      'too_large',
      'zip-compression-ratio',
    )
    const ok = await createZipResource(memoryLocal(built.bytes), {
      limits: { ...smallLimits, maxCompressionRatio: 1000 },
    })
    expect(await ok.readBytes('bomb.png')).toEqual(zeros)
    await ok.close()
  })

  it('caps actual decoded output and detects declared/actual size mismatches', async () => {
    // Declared 100 bytes but the stream decodes 1000 bytes -> actual-output cap (maxEntryBytes=100).
    const overflow = new Uint8Array(1000).fill(0x41)
    const capBuilt = zip([
      {
        name: 'overflow.jpg',
        data: overflow,
        method: 8,
        uncompressedSize: 100,
        crc: fixtureCrc32(overflow),
      },
    ])
    const capResource = await createZipResource(memoryLocal(capBuilt.bytes), {
      limits: { ...smallLimits, maxEntryBytes: 100 },
    })
    expectCode(await failure(capResource.readBytes('overflow.jpg')), 'too_large', 'zip-entry-output')
    await capResource.close()

    // Declared 100 bytes, stream decodes 200 with a matching CRC -> corrupt size mismatch.
    const long = new Uint8Array(200).fill(0x42)
    const longBuilt = zip([
      {
        name: 'long.jpg',
        data: long,
        method: 8,
        uncompressedSize: 100,
        crc: fixtureCrc32(long),
      },
    ])
    const longRes = await createZipResource(memoryLocal(longBuilt.bytes), { limits: smallLimits })
    expectCode(await failure(longRes.readBytes('long.jpg')), 'corrupt', 'zip-output-size')
    await longRes.close()

    // Declared 200 bytes, stream decodes 100 -> corrupt short output.
    const short = new Uint8Array(100).fill(0x43)
    const shortBuilt = zip([
      {
        name: 'short.jpg',
        data: short,
        method: 8,
        uncompressedSize: 200,
        crc: fixtureCrc32(short),
      },
    ])
    const shortRes = await createZipResource(memoryLocal(shortBuilt.bytes), { limits: smallLimits })
    expectCode(await failure(shortRes.readBytes('short.jpg')), 'corrupt', 'zip-output-size')
    await shortRes.close()
  })

  it('validates CRC on read and rejects truncated/corrupt Deflate data', async () => {
    const data = TEXT.encode('crc payload '.repeat(30))
    const storedBuilt = zip([{ name: 'a.jpg', data }])
    const corruptBytes = storedBuilt.bytes.slice()
    corruptBytes[at(storedBuilt.entries, 0).dataOffset] ^= 0xff
    const corruptRes = await createZipResource(memoryLocal(corruptBytes), { limits: smallLimits })
    expectCode(await failure(corruptRes.readBytes('a.jpg')), 'corrupt', 'zip-crc')
    await corruptRes.close()

    const badCrc = zip([{ name: 'a.jpg', data }])
    const badCrcBytes = badCrc.bytes.slice()
    const wrongCrc = (fixtureCrc32(data) ^ 0x12345678) >>> 0
    u32(badCrcBytes, at(badCrc.entries, 0).localHeaderOffset + 14, wrongCrc)
    u32(badCrcBytes, at(badCrc.entries, 0).centralHeaderOffset + 16, wrongCrc)
    const badCrcRes = await createZipResource(memoryLocal(badCrcBytes), { limits: smallLimits })
    expectCode(await failure(badCrcRes.readBytes('a.jpg')), 'corrupt', 'zip-crc')
    await badCrcRes.close()

    const compressed = new Uint8Array(deflateRawSync(data))
    const truncatedZip = zip([
      {
        name: 't.png',
        data,
        method: 8,
        compressedData: compressed.subarray(0, Math.max(1, compressed.length - 3)),
      },
    ])
    const truncRes = await createZipResource(memoryLocal(truncatedZip.bytes), { limits: smallLimits })
    const err = await failure(truncRes.readBytes('t.png'))
    expectCode(err, 'corrupt')
    expect(['zip-inflate', 'zip-output-size', 'zip-inflate-final', 'zip-crc']).toContain(err.detail)
    await truncRes.close()
  })

  it('enforces cumulative read and output budgets', async () => {
    const data = new Uint8Array(100).fill(9)
    const built = zip([{ name: 'a.jpg', data }])
    const openOver = await failure(
      createZipResource(memoryLocal(built.bytes), { limits: { maxTotalReadBytes: 10 } }),
    )
    expectCode(openOver, 'too_large', 'zip-total-read')

    const resource = await createZipResource(memoryLocal(built.bytes), {
      limits: { maxTotalReadBytes: 1000, maxTotalUncompressedBytes: 100 },
    })
    expect(await resource.readBytes('a.jpg')).toEqual(data)
    expectCode(await failure(resource.readBytes('a.jpg')), 'too_large', 'zip-total-output')
    await resource.close()
  })

  it('enforces per-read maxBytes before touching payload bytes', async () => {
    const data = new Uint8Array(20).fill(1)
    const built = zip([{ name: 'a.jpg', data }])
    const calls: [number, number][] = []
    const resource = await createZipResource(memoryLocal(built.bytes, { calls }), { limits: smallLimits })
    const openCalls = calls.length
    expectCode(await failure(resource.readBytes('a.jpg', { maxBytes: 19 })), 'too_large', 'zip-entry-output')
    expect(calls.length).toBe(openCalls)
    expectCode(await failure(resource.readBytes('a.jpg', { maxBytes: 0 })), 'bad_range', 'zip-read-cap')
    await resource.close()
  })
})

// ---------------------------------------------------------------------------
// Local header validation and defensive LocalBytes range handling
// ---------------------------------------------------------------------------

describe('bounded ZIP local-header validation and range checks', () => {
  it('validates local signature, method, metadata, name and flags', async () => {
    const data = new Uint8Array([1, 2, 3, 4, 5])
    const base = zip([{ name: 'page.jpg', data }])
    const entry = at(base.entries, 0)

    const badSig = base.bytes.slice()
    u32(badSig, entry.localHeaderOffset, 0xdeadbeef)
    const badSigRes = await createZipResource(memoryLocal(badSig))
    expectCode(await failure(badSigRes.readBytes('page.jpg')), 'corrupt', 'zip-local-header')
    await badSigRes.close()

    const badMethod = base.bytes.slice()
    u16(badMethod, entry.localHeaderOffset + 8, 8)
    const badMethodRes = await createZipResource(memoryLocal(badMethod))
    expectCode(await failure(badMethodRes.readBytes('page.jpg')), 'corrupt', 'zip-local-method')
    await badMethodRes.close()

    const badMeta = base.bytes.slice()
    u32(badMeta, entry.localHeaderOffset + 14, 0)
    const badMetaRes = await createZipResource(memoryLocal(badMeta))
    expectCode(await failure(badMetaRes.readBytes('page.jpg')), 'corrupt', 'zip-local-metadata')
    await badMetaRes.close()

    const badName = base.bytes.slice()
    badName[entry.localNameOffset] = 0x62 // page.jpg -> bage.jpg
    const badNameRes = await createZipResource(memoryLocal(badName))
    expectCode(await failure(badNameRes.readBytes('page.jpg')), 'corrupt', 'zip-local-name')
    await badNameRes.close()

    const localEncrypted = base.bytes.slice()
    u16(localEncrypted, entry.localHeaderOffset + 6, 0x0001)
    const localEncryptedRes = await createZipResource(memoryLocal(localEncrypted))
    expectCode(await failure(localEncryptedRes.readBytes('page.jpg')), 'protected', 'zip-encrypted')
    await localEncryptedRes.close()

    const localBounds = base.bytes.slice()
    u16(localBounds, entry.localHeaderOffset + 28, 60000)
    const localBoundsRes = await createZipResource(memoryLocal(localBounds))
    expectCode(await failure(localBoundsRes.readBytes('page.jpg')), 'corrupt', 'zip-local-bounds')
    await localBoundsRes.close()
  })

  it('rejects ZIP64/AES markers in local extra fields on read', async () => {
    const zip64Extra = zip([
      {
        name: 'a.jpg',
        data: new Uint8Array([1]),
        localExtra: Uint8Array.from([0x01, 0x00, 0x00, 0x00]),
      },
    ])
    const r1 = await createZipResource(memoryLocal(zip64Extra.bytes))
    expectCode(await failure(r1.readBytes('a.jpg')), 'unsupported', 'zip64-extra')
    await r1.close()

    const aesExtra = zip([
      {
        name: 'a.jpg',
        data: new Uint8Array([1]),
        localExtra: Uint8Array.from([0x01, 0x99, 0x00, 0x00]),
      },
    ])
    const r2 = await createZipResource(memoryLocal(aesExtra.bytes))
    expectCode(await failure(r2.readBytes('a.jpg')), 'protected', 'zip-aes')
    await r2.close()
  })

  it('maps LocalBytes size, short-read, abort and failure cases to typed errors', async () => {
    const built = zip([{ name: 'a.jpg', data: new Uint8Array([1, 2, 3]) }])
    expectCode(await failure(createZipResource({ size: -1, slice: async () => new Uint8Array(0) })), 'bad_range', 'zip-input-size')
    expectCode(await failure(createZipResource({ size: Number.NaN, slice: async () => new Uint8Array(0) })), 'bad_range', 'zip-input-size')
    expectCode(
      await failure(createZipResource({ size: 10 } as unknown as LocalBytes)),
      'unavailable',
      'zip-input-slice',
    )
    expectCode(await failure(createZipResource(memoryLocal(new Uint8Array(0)))), 'corrupt', 'zip-truncated')

    const short = memoryLocal(built.bytes, {
      onSlice: (start, end) => built.bytes.slice(start, end - 1),
    })
    expectCode(await failure(createZipResource(short)), 'bad_range', 'zip-range-length')

    const aborting = memoryLocal(built.bytes, {
      onSlice: () => {
        throw abortError()
      },
    })
    expectCode(await failure(createZipResource(aborting)), 'canceled', 'zip-read-aborted')

    const failing = memoryLocal(built.bytes, {
      onSlice: () => {
        throw new Error('disk exploded')
      },
    })
    expectCode(await failure(createZipResource(failing)), 'unavailable', 'zip-read')

    // Verify range validation on the open resource with a LocalBytes that breaks one entry read.
    const badResourceLocal = memoryLocal(built.bytes, {
      calls: undefined,
      onSlice: (start, end, _signal, index) => {
        // Calls 0 and 1 are probe tail/CD; call 2 is local header, call 3 local name/extra, call 4 payload.
        if (index === 4) return built.bytes.slice(start, end - 1)
        return undefined
      },
    })
    const res2 = await createZipResource(badResourceLocal, { limits: smallLimits })
    expectCode(await failure(res2.readBytes('a.jpg')), 'bad_range', 'zip-range-length')
    expect(res2.stats().errors).toBe(1)
    await res2.close()
  })
})

// ---------------------------------------------------------------------------
// Cancellation and close
// ---------------------------------------------------------------------------

describe('bounded ZIP cancellation and lifecycle', () => {
  it('refuses an already-aborted open signal without reading LocalBytes', async () => {
    const built = zip([{ name: 'a.jpg', data: new Uint8Array([1, 2, 3]) }])
    const calls: [number, number][] = []
    const controller = new AbortController()
    controller.abort()
    const err = await failure(
      createZipResource(memoryLocal(built.bytes, { calls }), {
        limits: smallLimits,
        signal: controller.signal,
      }),
    )
    expectCode(err, 'canceled', 'zip-signal')
    expect(calls).toEqual([])
  })

  it('cancels probe and active lifetime reads when the open signal aborts', async () => {
    const big = new Uint8Array(2000).fill(1)
    const built = zip([{ name: 'a.jpg', data: big }])
    const controller = new AbortController()
    const resource = await createZipResource(memoryLocal(built.bytes), {
      limits: smallLimits,
      signal: controller.signal,
    })
    controller.abort()
    expect(resource.stats().aborted).toBe(true)
    expectCode(await failure(resource.readBytes('a.jpg')), 'canceled', 'zip-signal')
    expectCode(await failure(resource.loadText('a.jpg')), 'canceled', 'zip-signal')
    await resource.close()
  })

  it('cancels a probe read when the open signal aborts during slicing', async () => {
    const built = zip([{ name: 'a.jpg', data: new Uint8Array([1]) }])
    const controller = new AbortController()
    const local = memoryLocal(built.bytes, {
      onSlice: (start, end, signal) => {
        return new Promise<Uint8Array>((resolve, reject) => {
          const onAbort = () => reject(abortError())
          if (signal?.aborted) return onAbort()
          signal?.addEventListener('abort', onAbort, { once: true })
          setTimeout(() => {
            controller.abort()
            resolve(built.bytes.slice(start, end))
          }, 5)
        })
      },
    })
    const err = await failure(createZipResource(local, { limits: smallLimits, signal: controller.signal }))
    expect(err.code).toBe('canceled')
  })

  it('cancels one read via its per-read signal while keeping the resource usable', async () => {
    const data = new Uint8Array(100).fill(3)
    const built = zip([{ name: 'a.jpg', data }])
    const entry = at(built.entries, 0)
    let aborted = false
    const local = memoryLocal(built.bytes, {
      onSlice: (start, end, signal) => {
        if (!aborted && start >= entry.dataOffset && start < entry.dataOffset + entry.compressedLength) {
          aborted = true
          readAbort.abort()
          return built.bytes.slice(start, end)
        }
        if (signal?.aborted) throw abortError()
        return undefined
      },
    })
    const resource = await createZipResource(local, {
      limits: { ...smallLimits, readChunkBytes: 16 },
    })
    const readAbort = new AbortController()
    const err = await failure(resource.readBytes('a.jpg', { signal: readAbort.signal }))
    expect(err.code).toBe('canceled')
    expect(resource.isClosed()).toBe(false)
    expect(await resource.readBytes('a.jpg')).toEqual(data)
    await resource.close()
  })

  it('aborts an in-flight read on close, is idempotent, and refuses later reads', async () => {
    const data = new Uint8Array(64).fill(4)
    const built = zip([{ name: 'a.jpg', data }])
    const entry = at(built.entries, 0)
    let startedResolve: (() => void) | undefined
    const started = new Promise<void>((resolve) => {
      startedResolve = resolve
    })
    const local = memoryLocal(built.bytes, {
      onSlice: (start, end, signal) => {
        if (start >= entry.dataOffset && start < entry.dataOffset + entry.compressedLength) {
          startedResolve?.()
          return new Promise<Uint8Array>((_resolve, reject) => {
            const onAbort = () => reject(abortError())
            if (signal?.aborted) onAbort()
            else signal?.addEventListener('abort', onAbort, { once: true })
          })
        }
        return undefined
      },
    })
    const resource = await createZipResource(local, { limits: smallLimits })
    const pendingError = failure(resource.readBytes('a.jpg'))
    await started
    await resource.close()
    expectCode(await pendingError, 'canceled')
    expect(resource.isClosed()).toBe(true)
    expect(resource.stats().aborted).toBe(true)
    await resource.close()
    expectCode(await failure(resource.readBytes('a.jpg')), 'canceled', 'zip-closed')
    expectCode(await failure(resource.streamEntry('a.jpg', () => undefined)), 'canceled', 'zip-closed')
    expectCode(await failure(resource.loadText('a.jpg')), 'canceled', 'zip-closed')
    expectCode(await failure(resource.loadBlob('a.jpg')), 'canceled', 'zip-closed')
    expect(resource.getSize('a.jpg')).toBe(64)
  })
})
