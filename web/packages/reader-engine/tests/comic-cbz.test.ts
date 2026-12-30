import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateRawSync } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import { multiply, computeViewport } from '@libellus/reader-engine/geometry'
import { resolveReaderLimits } from '@libellus/reader-engine/limits'
import { probeRasterBytes } from '@libellus/reader-engine/raster'
import type {
  AdapterContext,
  DocumentManifest,
  LocalBytes,
  PageGeometry,
  ReaderError,
  ReaderErrorCode,
} from '@libellus/reader-engine/types'
import * as root from '@libellus/reader-engine'
import { CBZ_ORDER_VERSION, cbzAdapter } from '@libellus/reader-engine/cbz'
import { createCbzAdapter } from '../src/formats/cbz/adapter'
import { parseComicInfoText } from '../src/formats/cbz/comicinfo'
import type { CbzRuntime } from '../src/formats/cbz/runtime'

const must = <T>(value: T | null | undefined): T => { if (value == null) throw new Error('expected a value'); return value }

// ---------------------------------------------------------------------------
// Fixtures (generated raster fixtures from R1, wrapped in generated ZIP archives)
// ---------------------------------------------------------------------------

const RASTER_FIXTURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/raster')

function rasterFixture(name: string): Uint8Array {
  return new Uint8Array(fs.readFileSync(path.join(RASTER_FIXTURES, name)))
}

const tinyJpg = rasterFixture('tiny.jpg')
const tinyPng = rasterFixture('tiny.png')
const tinyWebp = rasterFixture('tiny.webp')
const losslessWebp = rasterFixture('lossless.webp')
const oriented6 = rasterFixture('oriented-6.jpg')
const animatedPng = rasterFixture('animated.png')
const animatedWebp = rasterFixture('animated.webp')
const truncatedJpg = rasterFixture('truncated.jpg')
const oversizedPng = rasterFixture('oversized.png')
const gifBytes = rasterFixture('gif.gif')
const avifBytes = rasterFixture('image.avif')
const svgBytes = rasterFixture('vector.svg')
const htmlBytes = rasterFixture('markup.html')

// ---------------------------------------------------------------------------
// Independent synthetic ZIP builder (stored/Deflate, headers, EOCD)
// ---------------------------------------------------------------------------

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
  for (const byte of bytes) c = must(CRC_TABLE[(c ^ byte) & 0xff]) ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

const LOCAL_SIG = 0x04034b50
const CENTRAL_SIG = 0x02014b50
const EOCD_SIG = 0x06054b50
const ZIP64_LOCATOR_SIG = 0x07064b50
const TEXT = new TextEncoder()

type FixtureEntry = {
  name: string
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
  path: string
  localHeaderOffset: number
  localNameOffset: number
  localExtraOffset: number
  dataOffset: number
  dataLength: number
  compressedLength: number
  nameLength: number
  localExtraLength: number
}

type BuiltZip = {
  bytes: Uint8Array
  entries: BuiltEntry[]
  centralOffset: number
  centralSize: number
  eocdOffset: number
}

type FixtureOptions = {
  comment?: string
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

function u16(bytes: Uint8Array, offset: number, value: number): void {
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint16(offset, value, true)
}

function u32(bytes: Uint8Array, offset: number, value: number): void {
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setUint32(offset, value, true)
}

function buildZip(entries: FixtureEntry[], options: FixtureOptions = {}): BuiltZip {
  const chunks: Uint8Array[] = []
  const built: BuiltEntry[] = []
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
  let offset = 0
  const push = (part: Uint8Array): void => {
    chunks.push(part)
    offset += part.length
  }
  for (const entry of entries) {
    const data = entry.data ?? new Uint8Array(0)
    const method = entry.method ?? 0
    const compressedData = entry.compressedData ?? (method === 8 ? new Uint8Array(deflateRawSync(data)) : data)
    const crc = entry.crc ?? fixtureCrc32(data)
    const compressedSize = entry.compressedSize ?? compressedData.length
    const uncompressedSize = entry.uncompressedSize ?? data.length
    let flags = entry.flags ?? 0
    const autoUtf8 = /[\u0080-\uffff]/.test(entry.name)
    if (entry.utf8 ?? autoUtf8) flags |= 0x0800
    if (entry.dataDescriptor) flags |= 0x0008
    const nameBytes = TEXT.encode(entry.name)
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
      path: entry.name,
      localHeaderOffset,
      localNameOffset,
      localExtraOffset,
      dataOffset,
      dataLength: data.length,
      compressedLength: compressedData.length,
      nameLength: nameBytes.length,
      localExtraLength: localExtra.length,
    })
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
      versionMadeBy: entry.versionMadeBy ?? 20,
      diskStart: entry.diskStart ?? 0,
    })
  }
  const centralOffset = offset
  for (let i = 0; i < built.length; i++) {
    const meta = must(centralMeta[i])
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
    push(meta.nameBytes)
    push(meta.centralExtra)
  }
  const centralSize = offset - centralOffset
  const commentBytes = options.comment ? TEXT.encode(options.comment) : new Uint8Array(0)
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

// ---------------------------------------------------------------------------
// LocalBytes / context / runtime seams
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
      if (start < 0 || end > bytes.length || end < start) {
        throw Object.assign(new Error('bad_range'), { name: 'ReaderError', code: 'bad_range' })
      }
      return bytes.slice(start, end)
    },
  }
}

function context(overrides: Partial<AdapterContext> = {}): AdapterContext {
  return {
    limits: overrides.limits ?? resolveReaderLimits(),
    ...overrides,
  }
}

async function codeOf(promise: Promise<unknown>): Promise<ReaderErrorCode> {
  try {
    await promise
  } catch (error) {
    expect((error as Error).name).toBe('ReaderError')
    expect(error).toBeInstanceOf(Error)
    return (error as ReaderError).code
  }
  throw new Error('expected a typed ReaderError rejection')
}


type FakeBitmap = {
  width: number
  height: number
  close: ReturnType<typeof vi.fn>
}

function fakeBitmap(width: number, height: number): FakeBitmap {
  return { width, height, close: vi.fn() }
}

type FakeRuntimeOptions = {
  bitmapFor?: (blob: Blob) => Promise<ImageBitmap> | ImageBitmap
}

function fakeCbzRuntime(options: FakeRuntimeOptions = {}) {
  const transforms: number[][] = []
  const draws: unknown[][] = []
  const canvases: { width: number; height: number }[] = []
  const bitmaps: FakeBitmap[] = []
  const createImageBitmap = vi.fn(async (blob: Blob, _options: ImageBitmapOptions) => {
    if (options.bitmapFor) {
      const bitmap = await options.bitmapFor(blob)
      if (bitmap && typeof (bitmap as unknown as FakeBitmap).close === 'function') {
        bitmaps.push(bitmap as unknown as FakeBitmap)
      }
      return bitmap
    }
    const bytes = new Uint8Array(await blob.arrayBuffer())
    const probe = probeRasterBytes(bytes)
    const bitmap = fakeBitmap(probe.width, probe.height)
    bitmaps.push(bitmap)
    return bitmap as unknown as ImageBitmap
  })
  const runtime: CbzRuntime = {
    createImageBitmap: createImageBitmap as unknown as CbzRuntime['createImageBitmap'],
    createCanvas(width: number, height: number) {
      const canvas = { width, height }
      canvases.push(canvas)
      const context = {
        setTransform(...args: number[]) {
          transforms.push(args)
        },
        drawImage(...args: unknown[]) {
          draws.push(args)
        },
      }
      return { canvas: canvas as unknown as OffscreenCanvas, context }
    },
  }
  return { runtime, createImageBitmap, transforms, draws, canvases, bitmaps }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function until(predicate: () => boolean, attempts = 80): Promise<void> {
  for (let i = 0; i < attempts; i += 1) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  throw new Error('condition was not reached')
}

function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd
}

function minimalManifest(pageCount: number): DocumentManifest {
  return {
    version: 1,
    format: 'cbz',
    orderVersion: CBZ_ORDER_VERSION,
    pageCount,
    hints: { direction: null },
    metadata: {},
  }
}

const JPEG_ORIENTATION_6_MATRIX = [0, 1, -1, 0, 2, 0] as const

function expectMatrixClose(actual: readonly number[], expected: readonly number[], epsilon = 1e-9): void {
  expect(actual).toHaveLength(6)
  expected.forEach((value, index) => expect(Math.abs(must(actual[index]) - value)).toBeLessThanOrEqual(epsilon))
}

// ---------------------------------------------------------------------------
// Detection / inspect / manifest
// ---------------------------------------------------------------------------

describe('CBZ adapter: public subpath and detection', () => {
  it('exports cbzAdapter from ./cbz only (never from the package root)', async () => {
    expect(cbzAdapter.format).toBe('cbz')
    expect(typeof cbzAdapter.detect).toBe('function')
    expect(typeof cbzAdapter.inspect).toBe('function')
    expect(typeof cbzAdapter.open).toBe('function')
    expect('cbzAdapter' in root).toBe(false)
    expect(CBZ_ORDER_VERSION).toBe(1)
  })

  it('structurally detects CBZ, rejects EPUB and non-ZIP input', async () => {
    const adapter = createCbzAdapter({ runtime: fakeCbzRuntime().runtime })
    const cbzBytes = buildZip([{ name: '001.jpg', data: tinyJpg }]).bytes
    const epubBytes = buildZip([
      { name: 'mimetype', data: new TextEncoder().encode('application/epub+zip') },
      { name: 'META-INF/container.xml', data: new TextEncoder().encode('<container/>') },
      { name: 'OEBPS/page.jpg', data: tinyJpg },
    ]).bytes
    const unrelated = new TextEncoder().encode('not a zip at all')
    expect(await adapter.detect(memoryLocal(cbzBytes), context())).toBe(true)
    expect(await adapter.detect(memoryLocal(epubBytes), context())).toBe(false)
    expect(await adapter.detect(memoryLocal(unrelated), context())).toBe(false)
    expect(await adapter.detect({ kind: 'image-set', images: [] } as unknown as LocalBytes, context())).toBe(false)
    const aborted = new AbortController()
    aborted.abort()
    expect(await codeOf(adapter.detect(memoryLocal(cbzBytes), context({ signal: aborted.signal })))).toBe('canceled')
  })

  it('inspects stored/Deflate CBZ, ignores junk/sidecars/ComicInfo, validates headers and sorts naturally', async () => {
    const adapter = createCbzAdapter({ runtime: fakeCbzRuntime().runtime })
    const junk = new Uint8Array(64 * 1024).fill(0x2a)
    const built = buildZip([
      { name: 'ComicInfo.xml', data: new TextEncoder().encode('<ComicInfo><Title>Sorted Book</Title></ComicInfo>') },
      { name: '__MACOSX/._001.jpg', data: tinyJpg, method: 8 },
      { name: '.DS_Store', data: junk },
      { name: 'Thumbs.db', data: junk },
      { name: 'readme.txt', data: junk },
      { name: 'notes.xml', data: junk },
      { name: 'extra-readme.txt', data: junk },
      { name: 'chapter 2/2.jpg', data: tinyJpg, method: 0 },
      { name: 'chapter 2/02.png', data: tinyPng, method: 8 },
      { name: 'chapter 2/10.webp', data: tinyWebp, method: 0, dataDescriptor: true },
      { name: 'chapter 10/010.jpg', data: tinyJpg, method: 8 },
      { name: 'cover.jpg', data: losslessWebp, method: 0 },
      { name: '第2.jpg', data: oriented6, method: 0 },
    ])
    const calls: [number, number][] = []
    const local = memoryLocal(built.bytes, { calls })
    const manifest = await adapter.inspect(local, context())
    expect(manifest.version).toBe(1)
    expect(manifest.format).toBe('cbz')
    expect(manifest.orderVersion).toBe(CBZ_ORDER_VERSION)
    expect(manifest.pageCount).toBe(6)
    expect(manifest.pages?.map((page) => page.ordinal)).toEqual([0, 1, 2, 3, 4, 5])
    expect(manifest.pages?.map((page) => [page.width, page.height])).toEqual([
      [3, 2],
      [3, 2],
      [3, 2],
      [3, 2],
      [3, 2],
      [2, 4],
    ])
    expect(manifest.metadata).toEqual({ title: 'Sorted Book' })
    expect(manifest.hints).toEqual({ direction: null })
    // Every story page is probed via R1; junk/sidecar payloads are never read.
    const junkEntry = must(built.entries.find((entry) => entry.path === 'extra-readme.txt'))
    for (const [start, end] of calls) {
      expect(overlaps(start, end, junkEntry.dataOffset, junkEntry.dataOffset + junkEntry.dataLength)).toBe(false)
    }
    const totalRequested = calls.reduce((sum, [start, end]) => sum + (end - start), 0)
    expect(totalRequested).toBeLessThan(built.bytes.length - 32 * 1024)
  })

  it('reads only a bounded header prefix for an oversized-image entry during inspect', async () => {
    const adapter = createCbzAdapter({ runtime: fakeCbzRuntime().runtime })
    const bigData = new Uint8Array(tinyJpg.length + 600 * 1024)
    bigData.set(tinyJpg, 0)
    bigData.fill(0x5a, tinyJpg.length)
    const built = buildZip([{ name: '001.jpg', data: bigData, method: 0 }])
    const calls: [number, number][] = []
    const manifest = await adapter.inspect(memoryLocal(built.bytes, { calls }), context())
    expect(manifest.pageCount).toBe(1)
    expect(manifest.pages?.[0]).toMatchObject({ ordinal: 0, width: 3, height: 2 })
    const entry = must(built.entries[0])
    const headerLimit = Math.min(bigData.length, 512 * 1024)
    for (const [start, end] of calls) {
      expect(overlaps(start, end, entry.dataOffset + headerLimit, entry.dataOffset + bigData.length)).toBe(false)
    }
    const payloadBytesRead = calls
      .filter(([start, end]) => start >= entry.dataOffset && end <= entry.dataOffset + bigData.length)
      .reduce((sum, [start, end]) => sum + (end - start), 0)
    expect(payloadBytesRead).toBe(headerLimit)
    expect(payloadBytesRead).toBeLessThan(bigData.length)
  })
})

describe('CBZ adapter: container and story refusals', () => {
  it('rejects EPUB structurally and contradictory EPUB markers', async () => {
    const adapter = createCbzAdapter({ runtime: fakeCbzRuntime().runtime })
    const epub = buildZip([
      { name: 'mimetype', data: new TextEncoder().encode('application/epub+zip') },
      { name: 'META-INF/container.xml', data: new TextEncoder().encode('<container/>') },
      { name: 'OEBPS/page.jpg', data: tinyJpg },
    ])
    expect(await codeOf(adapter.inspect(memoryLocal(epub.bytes), context()))).toBe('unsupported')
    const contradictory = buildZip([
      { name: 'mimetype', data: new TextEncoder().encode('application/epub+zip') },
      { name: '001.jpg', data: tinyJpg },
    ])
    expect(await codeOf(adapter.inspect(memoryLocal(contradictory.bytes), context()))).toBe('corrupt')
    expect(await codeOf(adapter.inspect(memoryLocal(new TextEncoder().encode('plain text')), context()))).toBe('corrupt')
  })

  it('refuses encrypted, ZIP64, multipart, patched and unsupported-method archives', async () => {
    const adapter = createCbzAdapter({ runtime: fakeCbzRuntime().runtime })
    const encrypted = buildZip([{ name: '001.jpg', data: tinyJpg, flags: 0x0001 }])
    expect(await codeOf(adapter.inspect(memoryLocal(encrypted.bytes), context()))).toBe('protected')
    const aesExtra = buildZip([
      { name: '001.jpg', data: tinyJpg, centralExtra: Uint8Array.of(0x01, 0x99, 0x00, 0x00) },
    ])
    expect(await codeOf(adapter.inspect(memoryLocal(aesExtra.bytes), context()))).toBe('protected')
    const zip64 = buildZip([{ name: '001.jpg', data: tinyJpg }], { zip64Locator: true })
    expect(await codeOf(adapter.inspect(memoryLocal(zip64.bytes), context()))).toBe('unsupported')
    const multidisk = buildZip([{ name: '001.jpg', data: tinyJpg }], {
      eocd: { diskNumber: 1, centralDisk: 0 },
    })
    expect(await codeOf(adapter.inspect(memoryLocal(multidisk.bytes), context()))).toBe('unsupported')
    const method = buildZip([{ name: '001.jpg', data: tinyJpg }])
    // Patch the central-directory method field to 12 (unsupported).
    const cdMethodOffset = method.centralOffset + 10
    u16(method.bytes, cdMethodOffset, 12)
    expect(await codeOf(adapter.inspect(memoryLocal(method.bytes), context()))).toBe('unsupported')
  })

  it('refuses no-story archives and unsupported story entries/pages without dropping them', async () => {
    const adapter = createCbzAdapter({ runtime: fakeCbzRuntime().runtime })
    const noPages = buildZip([
      { name: 'ComicInfo.xml', data: new TextEncoder().encode('<ComicInfo/>') },
      { name: 'readme.txt', data: new TextEncoder().encode('hello') },
      { name: 'Thumbs.db', data: new Uint8Array(8) },
    ])
    expect(await codeOf(adapter.inspect(memoryLocal(noPages.bytes), context()))).toBe('unsupported')

    for (const [name, data] of [
      ['001.gif', gifBytes],
      ['001.svg', svgBytes],
      ['001.html', htmlBytes],
      ['001.avif', avifBytes],
      ['001.jpg', svgBytes],
      ['001.jpg', htmlBytes],
      ['001.jpg', gifBytes],
      ['001.jpg', avifBytes],
      ['001.png', animatedPng],
      ['001.webp', animatedWebp],
    ] as [string, Uint8Array][]) {
      const built = buildZip([{ name, data }])
      expect(await codeOf(adapter.inspect(memoryLocal(built.bytes), context()))).toBe('unsupported')
    }

    const mixed = buildZip([
      { name: '001.jpg', data: tinyJpg },
      { name: '002.gif', data: gifBytes },
    ])
    expect(await codeOf(adapter.inspect(memoryLocal(mixed.bytes), context()))).toBe('unsupported')

    const truncated = buildZip([{ name: '001.jpg', data: truncatedJpg }])
    expect(await codeOf(adapter.inspect(memoryLocal(truncated.bytes), context()))).toBe('corrupt')

    const oversized = buildZip([{ name: '001.png', data: oversizedPng }])
    expect(await codeOf(adapter.inspect(memoryLocal(oversized.bytes), context()))).toBe('too_large')
  })

  it('enforces C1/R1/R2 caps', async () => {
    const adapter = createCbzAdapter({ runtime: fakeCbzRuntime().runtime })
    const built = buildZip([{ name: '001.jpg', data: tinyJpg }])
    const smallFile = resolveReaderLimits({ maxFileBytes: built.bytes.length - 1 })
    expect(await codeOf(adapter.inspect(memoryLocal(built.bytes), context({ limits: smallFile })))).toBe('too_large')
    const smallManifest = resolveReaderLimits({ maxManifestBytes: 120 })
    expect(await codeOf(adapter.inspect(memoryLocal(built.bytes), context({ limits: smallManifest })))).toBe(
      'too_large',
    )
    const manyPages = Array.from({ length: 5 }, (_, index) => ({
      name: `${String(index + 1).padStart(2, '0')}.jpg`,
      data: tinyJpg,
    }))
    const bigZip = buildZip(manyPages)
    const pageCapAdapter = createCbzAdapter({ runtime: fakeCbzRuntime().runtime, limits: { maxPages: 4 } })
    expect(await codeOf(pageCapAdapter.inspect(memoryLocal(bigZip.bytes), context()))).toBe('too_large')
  })
})

// ---------------------------------------------------------------------------
// Bounded ComicInfo
// ---------------------------------------------------------------------------

describe('bounded ComicInfo.xml', () => {
  const parseOptions = { pageCount: 3, maxStringLength: 512, maxArrayLength: 16, maxComicInfoBytes: 256 * 1024 }

  it('parses supported fields, entities, reading direction, cover and page hints', () => {
    const parsed = parseComicInfoText(
      `<?xml version="1.0" encoding="utf-8"?>
      <ComicInfo xmlns="http://example.invalid/ns">
        <Title> Tom &amp; Jerry &#x2014; Vol 1 </Title>
        <Series>Series A</Series>
        <Number>2</Number>
        <Writers>Alice, Bob &amp; Carol</Writers>
        <Publisher>Pub</Publisher>
        <PageCount>3</PageCount>
        <Manga>YesAndRightToLeft</Manga>
        <Pages>
          <Page Image="0" Type="FrontCover" Width="600" Height="1200" />
          <Page Image="1" DoublePage="true" />
          <Page Image="2" Width="1600" Height="900" />
        </Pages>
      </ComicInfo>`,
      parseOptions,
    )
    expect(parsed).not.toBeNull()
    expect(parsed?.metadata).toEqual({
      title: 'Tom & Jerry — Vol 1',
      series: 'Series A',
      number: '2',
      writers: ['Alice', 'Bob & Carol'],
      publisher: 'Pub',
    })
    expect(parsed?.hints).toEqual({ direction: 'rtl', coverPage: 0, widePages: [1, 2] })
  })

  it('parses namespace-prefixed tags without trusting namespace URIs', () => {
    const parsed = parseComicInfoText(
      '<ns:ComicInfo xmlns:ns="urn:whatever"><ns:Title>Prefixed</ns:Title><ns:Manga>No</ns:Manga></ns:ComicInfo>',
      parseOptions,
    )
    expect(parsed?.metadata.title).toBe('Prefixed')
    expect(parsed?.hints.direction).toBe('ltr')
  })

  it('bounds metadata string/array lengths and keeps plain text', () => {
    const writers = Array.from({ length: 20 }, (_, index) => `Writer ${index + 1}`).join(',')
    const parsed = parseComicInfoText(
      `<ComicInfo><Title>${'A'.repeat(600)}</Title><Writers>${writers}</Writers><Manga>Unknown</Manga></ComicInfo>`,
      parseOptions,
    )
    expect(parsed?.metadata.title).toHaveLength(512)
    expect(parsed?.metadata.writers).toHaveLength(16)
    expect(parsed?.metadata.writers?.[15]).toBe('Writer 16')
    expect(parsed?.hints.direction).toBeUndefined()
    const markup = parseComicInfoText(
      '<ComicInfo><Title>&lt;script&gt;alert(1)&lt;/script&gt;</Title></ComicInfo>',
      parseOptions,
    )
    expect(markup?.metadata.title).toBe('<script>alert(1)</script>')
  })

  it('ignores malformed XML, DTD/ENTITY declarations and unknown entities (no expansion)', () => {
    for (const xml of [
      '<ComicInfo><Title>Unclosed</ComicInfo>',
      '<ComicInfo><Title>Wrong</Series></ComicInfo>',
      'not xml at all',
      '<ComicInfo><Title>&nbsp;</Title></ComicInfo>',
      '<!DOCTYPE ComicInfo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><ComicInfo><Title>&xxe;</Title></ComicInfo>',
      '<ComicInfo><Title>ok</Title></ComicInfo><extraneous/>',
    ]) {
      expect(parseComicInfoText(xml, parseOptions)).toBeNull()
    }
  })

  it('ignores ambiguous/inconsistent page references and keeps trustworthy metadata', () => {
    const inconsistentCount = parseComicInfoText(
      `<ComicInfo><Title>Book</Title><PageCount>9</PageCount><Manga>YesAndRightToLeft</Manga><Pages>
        <Page Image="0" Type="FrontCover" DoublePage="true"/>
        <Page Image="2" Width="1600" Height="900"/>
        <Page Image="10" DoublePage="true"/>
        <Page DoublePage="true"/>
      </Pages></ComicInfo>`,
      parseOptions,
    )
    expect(inconsistentCount?.metadata.title).toBe('Book')
    expect(inconsistentCount?.hints).toEqual({ direction: 'rtl' })

    const duplicateAndConflict = parseComicInfoText(
      `<ComicInfo><Pages>
        <Page Image="1" DoublePage="true"/>
        <Page Image="1" Width="1600" Height="900"/>
        <Page Image="0" Type="FrontCover"/>
        <Page Image="2" Type="FrontCover"/>
      </Pages></ComicInfo>`,
      parseOptions,
    )
    expect(duplicateAndConflict?.hints).toEqual({})
    expect(duplicateAndConflict?.metadata).toEqual({})
  })

  it('ignores absent/malformed/DTD/oversized/ambiguous ComicInfo files without failing pages', async () => {
    const adapter = createCbzAdapter({ runtime: fakeCbzRuntime().runtime })
    const malformed = buildZip([
      { name: '001.jpg', data: tinyJpg },
      { name: 'ComicInfo.xml', data: new TextEncoder().encode('<ComicInfo><Title>broken</ComicInfo>') },
    ])
    const malformedManifest = await adapter.inspect(memoryLocal(malformed.bytes), context())
    expect(malformedManifest.metadata).toEqual({})
    expect(malformedManifest.pageCount).toBe(1)

    const dtd = buildZip([
      { name: '001.jpg', data: tinyJpg },
      {
        name: 'ComicInfo.xml',
        data: new TextEncoder().encode(
          '<!DOCTYPE ComicInfo [<!ENTITY xxe SYSTEM "http://example.invalid/x">]><ComicInfo><Title>&xxe;</Title></ComicInfo>',
        ),
      },
    ])
    const dtdManifest = await adapter.inspect(memoryLocal(dtd.bytes), context())
    expect(dtdManifest.metadata).toEqual({})

    const hugeXml = new Uint8Array(300 * 1024)
    hugeXml.fill(0x41)
    const huge = buildZip([
      { name: '001.jpg', data: tinyJpg },
      { name: 'ComicInfo.xml', data: hugeXml },
    ])
    const calls: [number, number][] = []
    const hugeManifest = await adapter.inspect(memoryLocal(huge.bytes, { calls }), context())
    expect(hugeManifest.metadata).toEqual({})
    const xmlEntry = must(huge.entries.find((entry) => entry.path === 'ComicInfo.xml'))
    for (const [start, end] of calls) {
      expect(overlaps(start, end, xmlEntry.dataOffset, xmlEntry.dataOffset + xmlEntry.dataLength)).toBe(false)
    }

    const ambiguous = buildZip([
      { name: '001.jpg', data: tinyJpg },
      { name: 'ComicInfo.xml', data: new TextEncoder().encode('<ComicInfo><Title>One</Title></ComicInfo>') },
      { name: 'comicinfo.xml', data: new TextEncoder().encode('<ComicInfo><Title>Two</Title></ComicInfo>') },
    ])
    const ambiguousManifest = await adapter.inspect(memoryLocal(ambiguous.bytes), context())
    expect(ambiguousManifest.metadata).toEqual({})
    expect(ambiguousManifest.pageCount).toBe(1)
  })

  it('propagates cancellation while reading ComicInfo', async () => {
    const built = buildZip([
      { name: '001.jpg', data: tinyJpg },
      { name: 'ComicInfo.xml', data: new TextEncoder().encode('<ComicInfo><Title>Book</Title></ComicInfo>') },
    ])
    const controller = new AbortController()
    const local = memoryLocal(built.bytes, {
      onSlice: async (_start, _end) => {
        controller.abort()
        throw abortError()
      },
    })
    expect(await codeOf(createCbzAdapter().inspect(local, context({ signal: controller.signal })))).toBe('canceled')
  })
})

// ---------------------------------------------------------------------------
// Page geometry and leases
// ---------------------------------------------------------------------------

describe('CBZ PageDocument: geometry, prepare, cancel/release/close', () => {
  function fourPageArchive() {
    return buildZip([
      { name: '001.jpg', data: tinyJpg, method: 0 },
      { name: '002.png', data: tinyPng, method: 8 },
      { name: '003.webp', data: losslessWebp, method: 0 },
      { name: '004.jpg', data: oriented6, method: 0 },
      { name: 'readme.txt', data: new Uint8Array(32 * 1024).fill(0x21) },
    ])
  }

  it('describePage returns upright R1 geometry and lazy fallback when descriptors are absent', async () => {
    const built = fourPageArchive()
    const calls: [number, number][] = []
    const local = memoryLocal(built.bytes, { calls })
    const adapter = createCbzAdapter({ runtime: fakeCbzRuntime().runtime })
    const manifest = await adapter.inspect(memoryLocal(built.bytes), context())
    const doc = await adapter.open(local, manifest, context())
    try {
      const g0 = await doc.describePage(0)
      expect(g0).toMatchObject({
        ordinal: 0,
        viewBox: [0, 0, 3, 2],
        userUnit: 1,
        intrinsicRotation: 0,
        sourceWidth: 3,
        sourceHeight: 2,
      })
      expect(g0.aspect).toBeCloseTo(1.5)
      const g3 = await doc.describePage(3)
      expect(g3).toMatchObject({ ordinal: 3, sourceWidth: 2, sourceHeight: 4, intrinsicRotation: 0 })
      expect(g3.aspect).toBeCloseTo(0.5)
      expect(await codeOf(doc.describePage(-1))).toBe('unavailable')
      expect(await codeOf(doc.describePage(4))).toBe('unavailable')
    } finally {
      await doc.close()
    }

    // Minimal manifest without descriptors exercises R1 header probing on describePage.
    const probeCalls: [number, number][] = []
    const probeLocal = memoryLocal(built.bytes, { calls: probeCalls })
    const doc2 = await adapter.open(probeLocal, minimalManifest(4), context())
    try {
      const g = await doc2.describePage(3)
      expect(g).toMatchObject({ ordinal: 3, sourceWidth: 2, sourceHeight: 4 })
      expect(probeCalls.length).toBeGreaterThan(2)
    } finally {
      await doc2.close()
    }
    expect(await codeOf(doc2.describePage(0))).toBe('canceled')
  })

  it('keeps ZipResource usable after a bounded header prefix stop', async () => {
    const bigData = new Uint8Array(tinyJpg.length + 600 * 1024)
    bigData.set(tinyJpg, 0)
    bigData.fill(0x5a, tinyJpg.length)
    const built = buildZip([
      { name: '001.jpg', data: bigData, method: 0 },
      { name: '002.png', data: tinyPng, method: 0 },
    ])
    const calls: [number, number][] = []
    const local = memoryLocal(built.bytes, { calls })
    const adapter = createCbzAdapter({ runtime: fakeCbzRuntime().runtime })
    const doc = await adapter.open(local, minimalManifest(2), context())
    try {
      const g0 = await doc.describePage(0)
      expect(g0).toMatchObject({ ordinal: 0, sourceWidth: 3, sourceHeight: 2 })
      const g1 = await doc.describePage(1)
      expect(g1).toMatchObject({ ordinal: 1, sourceWidth: 3, sourceHeight: 2 })
      const page0 = must(built.entries[0])
      const headerLimit = Math.min(bigData.length, 512 * 1024)
      for (const [start, end] of calls) {
        expect(overlaps(start, end, page0.dataOffset + headerLimit, page0.dataOffset + bigData.length)).toBe(false)
      }
    } finally {
      await doc.close()
    }
  })

  it('preparePage leases a bounded canvas matching the C1 viewport and releases bitmap/canvas exactly once', async () => {
    const built = fourPageArchive()
    const fake = fakeCbzRuntime()
    const adapter = createCbzAdapter({ runtime: fake.runtime })
    const manifest = await adapter.inspect(memoryLocal(built.bytes), context())
    const doc = await adapter.open(memoryLocal(built.bytes), manifest, context())
    try {
      const geometry = await doc.describePage(0)
      const viewport = computeViewport(geometry, {
        viewportWidth: 390,
        viewportHeight: 844,
        fit: 'page',
        dpr: 2,
      })
      const request = { viewport, generation: 7 }
      const lease = await doc.preparePage(0, request)
      expect(lease.page).toBe(0)
      expect(lease.width).toBe(viewport.cssWidth)
      expect(lease.height).toBe(viewport.cssHeight)
      expect(lease.pixelWidth).toBe(viewport.pixelWidth)
      expect(lease.pixelHeight).toBe(viewport.pixelHeight)
      expect(lease.transform).toEqual(viewport.transform)
      expect(lease.generation).toBe(7)
      expect(lease.surface.kind).toBe('canvas')
      expect(lease.surface.width).toBe(viewport.cssWidth)
      expect(lease.surface.height).toBe(viewport.cssHeight)
      expect(lease.surface.canvas).toBe(fake.canvases[0] as unknown as OffscreenCanvas)
      expect(fake.canvases[0]).toMatchObject({ width: viewport.pixelWidth, height: viewport.pixelHeight })
      expect(fake.draws).toHaveLength(1)
      expect(fake.draws[0]?.[0]).toBe(fake.bitmaps[0])
      expect(fake.draws[0]?.slice(1)).toEqual([0, 0, 3, 2])
      const backing = [
        viewport.pixelWidth / viewport.cssWidth,
        0,
        0,
        viewport.pixelHeight / viewport.cssHeight,
        0,
        0,
      ] as const
      const expected = multiply([...backing] as [number, number, number, number, number, number], viewport.transform)
      expectMatrixClose(must(fake.transforms[0]), expected)
      const bitmap = must(fake.bitmaps[0])
      expect(bitmap.close).not.toHaveBeenCalled()
      lease.release()
      expect(bitmap.close).toHaveBeenCalledTimes(1)
      expect(fake.canvases[0]).toMatchObject({ width: 0, height: 0 })
      lease.release()
      lease.cancel()
      expect(bitmap.close).toHaveBeenCalledTimes(1)
    } finally {
      await doc.close()
    }
  })

  it('applies user rotation and EXIF orientation composition in the canvas transform', async () => {
    const built = fourPageArchive()
    const fake = fakeCbzRuntime()
    const adapter = createCbzAdapter({ runtime: fake.runtime })
    const manifest = await adapter.inspect(memoryLocal(built.bytes), context())
    const doc = await adapter.open(memoryLocal(built.bytes), manifest, context())
    try {
      const g0 = await doc.describePage(0)
      const rotated = computeViewport(g0, {
        viewportWidth: 390,
        viewportHeight: 844,
        fit: 'page',
        rotation: 90,
        dpr: 2,
      })
      const lease0 = await doc.preparePage(0, { viewport: rotated, generation: 2 })
      const backing0 = [
        rotated.pixelWidth / rotated.cssWidth,
        0,
        0,
        rotated.pixelHeight / rotated.cssHeight,
        0,
        0,
      ] as const
      expectMatrixClose(
        must(fake.transforms[0]),
        multiply([...backing0] as [number, number, number, number, number, number], rotated.transform),
      )
      expect(lease0.transform).toEqual(rotated.transform)
      lease0.release()

      const g3 = await doc.describePage(3)
      const viewport = computeViewport(g3, {
        viewportWidth: 390,
        viewportHeight: 844,
        fit: 'page',
        dpr: 2,
      })
      const lease3 = await doc.preparePage(3, { viewport, generation: 3 })
      const backing = [
        viewport.pixelWidth / viewport.cssWidth,
        0,
        0,
        viewport.pixelHeight / viewport.cssHeight,
        0,
        0,
      ] as const
      const pageToBacking = multiply(
        [...backing] as [number, number, number, number, number, number],
        viewport.transform,
      )
      const expected = multiply(
        pageToBacking,
        [...JPEG_ORIENTATION_6_MATRIX] as [number, number, number, number, number, number],
      )
      expectMatrixClose(must(fake.transforms[1]), expected)
      expect(fake.draws[1]?.slice(1)).toEqual([0, 0, 4, 2])
      lease3.release()
    } finally {
      await doc.close()
    }
  })

  it('preparePage reads only the selected entry (no full archive extraction)', async () => {
    const built = fourPageArchive()
    const calls: [number, number][] = []
    const local = memoryLocal(built.bytes, { calls })
    const adapter = createCbzAdapter({ runtime: fakeCbzRuntime().runtime })
    const manifest = await adapter.inspect(memoryLocal(built.bytes), context())
    const doc = await adapter.open(local, manifest, context())
    try {
      const geometry = await doc.describePage(1)
      const viewport = computeViewport(geometry, { viewportWidth: 390, viewportHeight: 844, fit: 'page' })
      const before = calls.length
      const lease = await doc.preparePage(1, { viewport })
      lease.release()
      const pageCalls = calls.slice(before)
      const page1 = must(built.entries.find((entry) => entry.path === '002.png'))
      const page2 = must(built.entries.find((entry) => entry.path === 'readme.txt'))
      const page0 = must(built.entries.find((entry) => entry.path === '001.jpg'))
      for (const [start, end] of pageCalls) {
        expect(overlaps(start, end, page0.dataOffset, page0.dataOffset + page0.dataLength)).toBe(false)
        expect(overlaps(start, end, page2.dataOffset, page2.dataOffset + page2.dataLength)).toBe(false)
        // The selected entry payload/local header is the only story payload touched.
        expect(start >= 0 && end <= built.bytes.length).toBe(true)
      }
      const page1PayloadCalls = pageCalls.filter(
        ([start, end]) => start >= page1.localHeaderOffset && end <= page1.dataOffset + page1.dataLength,
      )
      expect(page1PayloadCalls.length).toBeGreaterThan(0)
      const selectedBytes = pageCalls.reduce((sum, [start, end]) => sum + (end - start), 0)
      expect(selectedBytes).toBeLessThan(built.bytes.length)
      expect(selectedBytes).toBeLessThan(512 * 1024)
    } finally {
      await doc.close()
    }
  })

  it('enforces request/ordinal/geometry limits and R1/R2 typed page failures', async () => {
    const built = fourPageArchive()
    const fake = fakeCbzRuntime()
    const adapter = createCbzAdapter({ runtime: fake.runtime })
    const manifest = await adapter.inspect(memoryLocal(built.bytes), context())
    const doc = await adapter.open(memoryLocal(built.bytes), manifest, context())
    try {
      const geometry = await doc.describePage(0)
      const viewport = computeViewport(geometry, { viewportWidth: 200, viewportHeight: 300, fit: 'page' })
      expect(await codeOf(doc.preparePage(99, { viewport }))).toBe('unavailable')
      expect(await codeOf(doc.preparePage(0, { viewport, maxSurfaceBytes: 1 }))).toBe('render_failed')
      expect(
        await codeOf(
          doc.preparePage(0, { viewport, visibleSource: { x: 0, y: 0, width: 0, height: 1 } }),
        ),
      ).toBe('bad_range')
      expect(await codeOf(doc.preparePage(0, { viewport: { ...viewport, dpr: 99 } }))).toBe('render_failed')
      const tooBig = { ...viewport, pixelWidth: 5000, pixelHeight: 5000 }
      expect(await codeOf(doc.preparePage(0, { viewport: tooBig }))).toBe('render_failed')
      expect(fake.createImageBitmap).not.toHaveBeenCalled()
    } finally {
      await doc.close()
    }

    const unsupportedArchive = buildZip([{ name: '001.jpg', data: svgBytes }])
    const unsupportedDoc = await adapter.open(memoryLocal(unsupportedArchive.bytes), minimalManifest(1), context())
    try {
      expect(await codeOf(unsupportedDoc.describePage(0))).toBe('unsupported')
      const geometry = { ordinal: 0, viewBox: [0, 0, 3, 2], userUnit: 1, intrinsicRotation: 0, sourceWidth: 3, sourceHeight: 2, aspect: 1.5 } as PageGeometry
      const viewport = computeViewport(geometry, { viewportWidth: 100, viewportHeight: 100, fit: 'page' })
      expect(await codeOf(unsupportedDoc.preparePage(0, { viewport }))).toBe('unsupported')
    } finally {
      await unsupportedDoc.close()
    }

    const corruptArchive = buildZip([{ name: '001.jpg', data: tinyJpg, crc: 0x12345678 }])
    const corruptDoc = await adapter.open(memoryLocal(corruptArchive.bytes), minimalManifest(1), context())
    try {
      const geometry = { ordinal: 0, viewBox: [0, 0, 3, 2], userUnit: 1, intrinsicRotation: 0, sourceWidth: 3, sourceHeight: 2, aspect: 1.5 } as PageGeometry
      const viewport = computeViewport(geometry, { viewportWidth: 100, viewportHeight: 100, fit: 'page' })
      expect(await codeOf(corruptDoc.preparePage(0, { viewport }))).toBe('corrupt')
    } finally {
      await corruptDoc.close()
    }
  })

  it('rejects conflicting manifests and page counts on open', async () => {
    const built = buildZip([{ name: '001.jpg', data: tinyJpg }])
    const adapter = createCbzAdapter({ runtime: fakeCbzRuntime().runtime })
    expect(
      await codeOf(adapter.open(memoryLocal(built.bytes), { ...minimalManifest(1), format: 'pdf' }, context())),
    ).toBe('conflict')
    expect(await codeOf(adapter.open(memoryLocal(built.bytes), minimalManifest(2), context()))).toBe('conflict')
  })

  it('cancels in-flight prepare on abort, closes late bitmaps and observes close teardown', async () => {
    const built = buildZip([{ name: '001.jpg', data: tinyJpg }])
    const pending = deferred<ImageBitmap>()
    const fake = fakeCbzRuntime({ bitmapFor: () => pending.promise })
    const adapter = createCbzAdapter({ runtime: fake.runtime })
    const manifest = await adapter.inspect(memoryLocal(built.bytes), context())
    const doc = await adapter.open(memoryLocal(built.bytes), manifest, context())
    const geometry = await doc.describePage(0)
    const viewport = computeViewport(geometry, { viewportWidth: 200, viewportHeight: 300, fit: 'page' })
    const controller = new AbortController()
    const promise = doc.preparePage(0, { viewport }, controller.signal)
    await until(() => fake.createImageBitmap.mock.calls.length === 1)
    controller.abort()
    expect(await codeOf(promise)).toBe('canceled')
    const lateBitmap = fakeBitmap(3, 2)
    pending.resolve(lateBitmap as unknown as ImageBitmap)
    await until(() => lateBitmap.close.mock.calls.length === 1)
    await doc.close()
    expect(await codeOf(doc.preparePage(0, { viewport }))).toBe('canceled')
    expect(await codeOf(doc.describePage(0))).toBe('canceled')
  })

  it('close cancels active operations, releases leases/bitmaps/canvas, and is idempotent', async () => {
    const built = buildZip([{ name: '001.jpg', data: tinyJpg }, { name: '002.png', data: tinyPng }])
    const pending = deferred<ImageBitmap>()
    let decodeCalls = 0
    const fake = fakeCbzRuntime({
      bitmapFor: async () => {
        decodeCalls += 1
        if (decodeCalls === 1) return pending.promise as unknown as ImageBitmap
        return fakeBitmap(3, 2) as unknown as ImageBitmap
      },
    })
    const adapter = createCbzAdapter({ runtime: fake.runtime })
    const manifest = await adapter.inspect(memoryLocal(built.bytes), context())
    const doc = await adapter.open(memoryLocal(built.bytes), manifest, context())
    const g0 = await doc.describePage(0)
    const viewport = computeViewport(g0, { viewportWidth: 200, viewportHeight: 300, fit: 'page' })
    const inflight = doc.preparePage(0, { viewport })
    await until(() => fake.createImageBitmap.mock.calls.length === 1)
    const lease1 = await doc.preparePage(1, { viewport })
    const bitmap1 = must(fake.bitmaps[0])
    await doc.close()
    expect(await codeOf(inflight)).toBe('canceled')
    const lateBitmap = fakeBitmap(3, 2)
    pending.resolve(lateBitmap as unknown as ImageBitmap)
    await until(() => lateBitmap.close.mock.calls.length === 1)
    expect(bitmap1.close).toHaveBeenCalledTimes(1)
    expect(fake.canvases[0]).toMatchObject({ width: 0, height: 0 })
    lease1.release()
    expect(bitmap1.close).toHaveBeenCalledTimes(1)
    await doc.close()
    expect(await codeOf(doc.preparePage(0, { viewport }))).toBe('canceled')
  })

  it('bounds active decodes/renders and releases slots for reuse', async () => {
    const built = buildZip([
      { name: '001.jpg', data: tinyJpg },
      { name: '002.png', data: tinyPng },
      { name: '003.webp', data: losslessWebp },
    ])
    const fake = fakeCbzRuntime()
    const adapter = createCbzAdapter({ runtime: fake.runtime })
    const manifest = await adapter.inspect(memoryLocal(built.bytes), context())
    const doc = await adapter.open(memoryLocal(built.bytes), manifest, context())
    try {
      const g0 = await doc.describePage(0)
      const viewport = computeViewport(g0, { viewportWidth: 200, viewportHeight: 300, fit: 'page' })
      const lease0 = await doc.preparePage(0, { viewport })
      const lease1 = await doc.preparePage(1, { viewport })
      expect(await codeOf(doc.preparePage(2, { viewport }))).toBe('busy')
      lease0.release()
      const lease2 = await doc.preparePage(2, { viewport })
      lease1.release()
      lease2.release()
    } finally {
      await doc.close()
    }
  })
})
