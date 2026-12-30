import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import {
  compareRasterPaths,
  computeRasterCoverSize,
  createRasterCover,
  createRasterDecodeManager,
  decodeRasterImage,
  DEFAULT_RASTER_LIMITS,
  isSupportedRasterName,
  probeRasterBytes,
  probeRasterImage,
  rasterOrientationMatrix,
  resolveRasterLimits,
  sortRasterPaths,
  validateRasterPath,
} from '@libellus/reader-engine/raster'
import type {
  ExifOrientation,
  RasterCoverRuntime,
  RasterDecodeLease,
  RasterDecodeRuntime,
} from '@libellus/reader-engine/raster'
import type { LocalBytes, ReaderError } from '@libellus/reader-engine/types'

function need<T>(value: T | null | undefined, label = 'value'): NonNullable<T> {
  if (value == null) throw new Error(`${label} is missing`)
  return value as NonNullable<T>
}

const FIXTURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/raster')

function fixture(name: string): Uint8Array {
  return new Uint8Array(fs.readFileSync(path.join(FIXTURES, name)))
}

function memoryBytes(bytes: Uint8Array, calls: [number, number][] = []): LocalBytes {
  return {
    size: bytes.length,
    async slice(start, end, signal) {
      calls.push([start, end])
      if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' })
      if (start < 0 || end > bytes.length || end < start) {
        throw Object.assign(new Error('bad_range'), { name: 'ReaderError', code: 'bad_range' })
      }
      return bytes.slice(start, end)
    },
  }
}

function codeOf(fn: () => unknown): string {
  try {
    fn()
  } catch (error) {
    expect((error as ReaderError).name).toBe('ReaderError')
    return (error as ReaderError).code
  }
  throw new Error('expected a ReaderError')
}

async function asyncCode(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error) {
    expect((error as ReaderError).name).toBe('ReaderError')
    return (error as ReaderError).code
  }
  throw new Error('expected a ReaderError')
}

type FakeBitmap = {
  width: number
  height: number
  close: ReturnType<typeof vi.fn>
}

function fakeBitmap(width: number, height: number): FakeBitmap {
  return { width, height, close: vi.fn() }
}

function fakeDecodeRuntime(
  handler: (blob: Blob, options: ImageBitmapOptions) => Promise<ImageBitmap> = async () => fakeBitmap(3, 2) as unknown as ImageBitmap,
) {
  const spy = vi.fn((blob: Blob, options: ImageBitmapOptions) => handler(blob, options))
  const runtime: RasterDecodeRuntime = {
    createImageBitmap: spy as unknown as RasterDecodeRuntime['createImageBitmap'],
  }
  return { runtime, spy }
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

async function until(predicate: () => boolean, attempts = 50): Promise<void> {
  for (let i = 0; i < attempts; i += 1) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  throw new Error('condition was not reached')
}

function fakeCoverRuntime(blobBytes = 16) {
  const transforms: number[][] = []
  const draws: unknown[][] = []
  const canvases: { width: number; height: number }[] = []
  const encodes: { width: number; height: number; mimeType: string; quality: number }[] = []
  const runtime: RasterCoverRuntime = {
    createCanvas(width, height) {
      canvases.push({ width, height })
      const context = {
        setTransform(...args: number[]) {
          transforms.push(args)
        },
        drawImage(...args: unknown[]) {
          draws.push(args)
        },
      }
      return {
        width,
        height,
        getContext: () => context,
      } as unknown as OffscreenCanvas
    },
    async encode(canvas, options) {
      const size = typeof canvas === 'object' && canvas && 'width' in canvas ? Number(canvas.width) : 0
      const height = typeof canvas === 'object' && canvas && 'height' in canvas ? Number(canvas.height) : 0
      encodes.push({ width: size, height, mimeType: options.mimeType, quality: options.quality })
      return new Blob([new Uint8Array(blobBytes)], { type: options.mimeType })
    },
  }
  return { runtime, transforms, draws, canvases, encodes }
}

function applyMatrix(matrix: readonly number[], x: number, y: number): [number, number] {
  const [a, b, c, d, e, f] = matrix
  return [need(a) * x + need(c) * y + need(e), need(b) * x + need(d) * y + need(f)]
}

describe('raster probe: static JPEG/PNG/WebP signatures and dimensions', () => {
  it('parses small static JPEG, PNG and WebP fixtures', () => {
    const jpeg = probeRasterBytes(fixture('tiny.jpg'))
    expect(jpeg).toMatchObject({
      format: 'jpeg',
      mimeType: 'image/jpeg',
      encodedBytes: fixture('tiny.jpg').length,
      width: 3,
      height: 2,
      orientation: 1,
      uprightWidth: 3,
      uprightHeight: 2,
      pixels: 6,
      decodedBytes: 24,
    })
    const png = probeRasterBytes(fixture('tiny.png'))
    expect(png).toMatchObject({
      format: 'png',
      mimeType: 'image/png',
      width: 3,
      height: 2,
      orientation: 1,
      uprightWidth: 3,
      uprightHeight: 2,
    })
    const webp = probeRasterBytes(fixture('tiny.webp'))
    expect(webp).toMatchObject({ format: 'webp', mimeType: 'image/webp', width: 3, height: 2, orientation: 1 })
    const lossless = probeRasterBytes(fixture('lossless.webp'))
    expect(lossless).toMatchObject({ format: 'webp', width: 3, height: 2, orientation: 1 })
  })

  it('reads EXIF orientation for JPEG and swaps upright dimensions', () => {
    const probe = probeRasterBytes(fixture('oriented-6.jpg'))
    expect(probe).toMatchObject({
      format: 'jpeg',
      width: 4,
      height: 2,
      orientation: 6,
      uprightWidth: 2,
      uprightHeight: 4,
      pixels: 8,
      decodedBytes: 32,
    })
  })

  it('probes a bounded header prefix from LocalBytes, never the whole file', async () => {
    const bytes = fixture('tiny.png')
    const fullCalls: [number, number][] = []
    const full = await probeRasterImage(memoryBytes(bytes, fullCalls), {
      limits: { maxHeaderBytes: 1024 },
    })
    expect(full.format).toBe('png')
    expect(fullCalls).toEqual([[0, bytes.length]])

    const cappedCalls: [number, number][] = []
    const source: LocalBytes = {
      size: bytes.length,
      async slice(start, end, signal) {
        cappedCalls.push([start, end])
        return memoryBytes(bytes).slice(start, end, signal)
      },
    }
    expect(await asyncCode(probeRasterImage(source, { limits: { maxHeaderBytes: 16 } }))).toBe('too_large')
    expect(cappedCalls).toEqual([[0, 16]])
  })

  it('refuses over-limit byte counts and oversized headers without decode', async () => {
    const bytes = fixture('tiny.jpg')
    const calls: [number, number][] = []
    expect(await asyncCode(probeRasterImage(memoryBytes(bytes, calls), { limits: { maxImageBytes: 16 } }))).toBe(
      'too_large',
    )
    expect(calls).toEqual([])
    expect(codeOf(() => probeRasterBytes(bytes, { limits: { maxImageBytes: 16 } }))).toBe('too_large')
    expect(codeOf(() => probeRasterBytes(bytes, { limits: { maxImageBytes: 1024, maxHeaderBytes: 4 } }))).toBe(
      'too_large',
    )
  })

  it('enforces side and pixel limits and validates limit overrides', () => {
    expect(codeOf(() => probeRasterBytes(fixture('oversized.jpg')))).toBe('too_large')
    expect(codeOf(() => probeRasterBytes(fixture('oversized.png')))).toBe('too_large')
    expect(codeOf(() => probeRasterBytes(fixture('oversized.webp')))).toBe('too_large')
    expect(codeOf(() => probeRasterBytes(fixture('tiny.png'), { limits: { maxSourceSide: 2 } }))).toBe('too_large')
    expect(codeOf(() => probeRasterBytes(fixture('tiny.png'), { limits: { maxSourcePixels: 5 } }))).toBe('too_large')
    expect(() => resolveRasterLimits({ maxSourceSide: 0 })).toThrow(RangeError)
    expect(() => resolveRasterLimits({ maxSourceSide: 2.5 })).toThrow(RangeError)
    expect(DEFAULT_RASTER_LIMITS.maxSourcePixels).toBe(16_000_000)
  })

  it('refuses unsupported containers, animation and markup without rendering them', () => {
    for (const name of ['gif.gif', 'vector.svg', 'markup.html', 'image.avif', 'not-raster.bin']) {
      expect(codeOf(() => probeRasterBytes(fixture(name))), name).toBe('unsupported')
    }
    expect(codeOf(() => probeRasterBytes(fixture('animated.webp')))).toBe('unsupported')
    expect(codeOf(() => probeRasterBytes(fixture('animated.png')))).toBe('unsupported')
  })

  it('refuses truncated/corrupt images', () => {
    for (const name of ['truncated.jpg', 'truncated.png', 'truncated.webp', 'bad-crc.png']) {
      expect(codeOf(() => probeRasterBytes(fixture(name))), name).toBe('corrupt')
    }
    expect(codeOf(() => probeRasterBytes(new Uint8Array(0)))).toBe('corrupt')
    expect(codeOf(() => probeRasterBytes(new Uint8Array([0xff])))).toBe('corrupt')
    expect(codeOf(() => probeRasterBytes(new Uint8Array([0x89, 0x50, 0x4e])))).toBe('corrupt')
  })

  it('maps a pre-aborted signal to canceled before reading', async () => {
    const controller = new AbortController()
    controller.abort()
    const calls: [number, number][] = []
    expect(await asyncCode(probeRasterImage(memoryBytes(fixture('tiny.png'), calls), { signal: controller.signal }))).toBe(
      'canceled',
    )
    expect(calls).toEqual([])
    expect(codeOf(() => probeRasterBytes(fixture('tiny.png'), { signal: controller.signal }))).toBe('canceled')
  })
})

describe('raster paths: validation and deterministic natural ordering', () => {
  it('validates relative comic paths and refuses unsafe names', () => {
    expect(validateRasterPath('chapter 02/07.jpg')).toBe('chapter 02/07.jpg')
    expect(validateRasterPath('章节/ページ-01.webp')).toBe('章节/ページ-01.webp')
    const bad = [
      '',
      '/abs.jpg',
      'trailing/',
      'a\\b.jpg',
      'a//b.jpg',
      './a.jpg',
      'a/../b.jpg',
      'C:/a.jpg',
      'a/\u0000b.jpg',
      'a/\u007fb.jpg',
      `${'a'.repeat(256)}.jpg`,
      Array(5).fill('a'.repeat(250)).join('/'),
    ]
    for (const value of bad) {
      expect(codeOf(() => validateRasterPath(value)), JSON.stringify(value.slice(0, 20))).toBe('unsupported')
    }
    expect(validateRasterPath('a'.repeat(255))).toBe('a'.repeat(255))
    expect(isSupportedRasterName('Page.JPG')).toBe(true)
    expect(isSupportedRasterName('page.jpeg')).toBe(true)
    expect(isSupportedRasterName('page.webp')).toBe(true)
    expect(isSupportedRasterName('page.gif')).toBe(false)
    expect(isSupportedRasterName('page.svg')).toBe(false)
  })

  it('sorts Unicode/numeric names deterministically without locale collation', () => {
    const input = [
      'page10.jpg',
      'page2.jpg',
      'page02.jpg',
      'page1.jpg',
      'chapter 10/01.jpg',
      'chapter 2/01.jpg',
      'é.jpg',
      'e.jpg',
      '😀.jpg',
      'page1a.jpg',
    ]
    const expected = [
      'chapter 2/01.jpg',
      'chapter 10/01.jpg',
      'e.jpg',
      'page1.jpg',
      'page1a.jpg',
      'page2.jpg',
      'page02.jpg',
      'page10.jpg',
      'é.jpg',
      '😀.jpg',
    ]
    expect(sortRasterPaths(input)).toEqual(expected)
    expect(sortRasterPaths([...input].reverse())).toEqual(expected)
    expect([...input].sort(compareRasterPaths)).toEqual(expected)
    expect(compareRasterPaths('page2.jpg', 'page02.jpg')).toBeLessThan(0)
    expect(compareRasterPaths('page10.jpg', 'page2.jpg')).toBeGreaterThan(0)
    expect(compareRasterPaths('page1.jpg', 'page1.jpg')).toBe(0)
    expect(codeOf(() => sortRasterPaths(['page1.jpg', '../escape.jpg']))).toBe('unsupported')
  })
})

describe('raster decode manager: budgets, leases and cleanup', () => {
  it('decodes only after probe/limits fit and releases idempotently', async () => {
    const { runtime, spy } = fakeDecodeRuntime()
    const manager = createRasterDecodeManager({ runtime })
    const lease = await manager.decode(fixture('tiny.png'))
    expect(spy).toHaveBeenCalledTimes(1)
    const [blob, options] = need(spy.mock.calls[0])
    expect(blob.type).toBe('image/png')
    expect(options).toEqual({ imageOrientation: 'none' })
    expect(lease).toMatchObject({
      width: 3,
      height: 2,
      intrinsicWidth: 3,
      intrinsicHeight: 2,
      orientation: 1,
      format: 'png',
      mimeType: 'image/png',
      byteSize: 24,
      released: false,
    })
    expect(manager.activeCount).toBe(1)
    expect(manager.activeBytes).toBe(24)
    const bitmap = lease.bitmap as unknown as FakeBitmap
    lease.release()
    lease.release()
    lease.cancel()
    expect(bitmap.close).toHaveBeenCalledTimes(1)
    expect(lease.released).toBe(true)
    expect(manager.activeCount).toBe(0)
    expect(manager.activeBytes).toBe(0)
    manager.close()
  })

  it('never calls createImageBitmap for unsupported, corrupt or oversized images', async () => {
    const { runtime, spy } = fakeDecodeRuntime()
    const manager = createRasterDecodeManager({ runtime })
    expect(await asyncCode(manager.decode(fixture('vector.svg')))).toBe('unsupported')
    expect(await asyncCode(manager.decode(fixture('animated.webp')))).toBe('unsupported')
    expect(await asyncCode(manager.decode(fixture('truncated.png')))).toBe('corrupt')
    expect(await asyncCode(manager.decode(fixture('oversized.png')))).toBe('too_large')
    expect(spy).not.toHaveBeenCalled()
    expect(manager.activeCount).toBe(0)
    expect(manager.activeBytes).toBe(0)
  })

  it('enforces decoded lease count and aggregate byte budget', async () => {
    const { runtime, spy } = fakeDecodeRuntime()
    const single = createRasterDecodeManager({ runtime, limits: { maxActiveDecodes: 1 } })
    const first = await single.decode(fixture('tiny.png'))
    expect(await asyncCode(single.decode(fixture('tiny.png')))).toBe('busy')
    expect(spy).toHaveBeenCalledTimes(1)
    first.release()
    const second = await single.decode(fixture('tiny.png'))
    second.release()

    const bytesManager = createRasterDecodeManager({
      runtime,
      limits: { maxActiveDecodes: 2, maxDecodedBytes: 24 },
    })
    const byteLease = await bytesManager.decode(fixture('tiny.png'))
    expect(await asyncCode(bytesManager.decode(fixture('tiny.jpg')))).toBe('too_large')
    byteLease.release()

    const tooSmall = createRasterDecodeManager({ runtime, limits: { maxDecodedBytes: 20 } })
    expect(await asyncCode(tooSmall.decode(fixture('tiny.png')))).toBe('too_large')
    expect(tooSmall.activeCount).toBe(0)
  })

  it('closes bitmaps and clears budget when the runtime rejects or returns wrong dimensions', async () => {
    const failing = fakeDecodeRuntime(async () => {
      throw new Error('decoder failed')
    })
    const manager = createRasterDecodeManager({ runtime: failing.runtime })
    expect(await asyncCode(manager.decode(fixture('tiny.png')))).toBe('corrupt')
    expect(manager.activeCount).toBe(0)
    expect(manager.activeBytes).toBe(0)

    const wrong = fakeBitmap(7, 7)
    const mismatch = fakeDecodeRuntime(async () => wrong as unknown as ImageBitmap)
    const mismatchManager = createRasterDecodeManager({ runtime: mismatch.runtime })
    expect(await asyncCode(mismatchManager.decode(fixture('tiny.png')))).toBe('corrupt')
    expect(wrong.close).toHaveBeenCalledTimes(1)
    expect(mismatchManager.activeCount).toBe(0)

    const huge = fakeBitmap(9000, 2)
    const over = fakeDecodeRuntime(async () => huge as unknown as ImageBitmap)
    const overManager = createRasterDecodeManager({ runtime: over.runtime })
    expect(await asyncCode(overManager.decode(fixture('tiny.png')))).toBe('too_large')
    expect(huge.close).toHaveBeenCalledTimes(1)
    expect(overManager.activeCount).toBe(0)
  })

  it('accepts a decoder that already applied orientation and reports orientation 1', async () => {
    const upright = fakeBitmap(2, 4)
    const { runtime } = fakeDecodeRuntime(async () => upright as unknown as ImageBitmap)
    const manager = createRasterDecodeManager({ runtime })
    const lease = await manager.decode(fixture('oriented-6.jpg'))
    expect(lease.probe.orientation).toBe(6)
    expect(lease.orientation).toBe(1)
    expect(lease.width).toBe(2)
    expect(lease.height).toBe(4)
    expect(lease.intrinsicWidth).toBe(2)
    expect(lease.intrinsicHeight).toBe(4)
    lease.release()
    expect(upright.close).toHaveBeenCalledTimes(1)
  })

  it('supports LocalBytes sources and rejects short reads', async () => {
    const calls: [number, number][] = []
    const { runtime, spy } = fakeDecodeRuntime()
    const manager = createRasterDecodeManager({ runtime, limits: { maxHeaderBytes: 1024 } })
    const lease = await manager.decode(memoryBytes(fixture('tiny.png'), calls))
    expect(spy).toHaveBeenCalledTimes(1)
    expect(calls).toEqual([
      [0, fixture('tiny.png').length],
      [0, fixture('tiny.png').length],
    ])
    lease.release()

    const short: LocalBytes = {
      size: 300,
      async slice(start, end) {
        return fixture('tiny.png').slice(start, Math.max(start, end - 1))
      },
    }
    expect(await asyncCode(manager.decode(short))).toBe('corrupt')
  })

  it('cancels in-flight decodes on AbortSignal and closes a late bitmap', async () => {
    const pending = deferred<ImageBitmap>()
    const bitmap = fakeBitmap(3, 2)
    const { runtime, spy } = fakeDecodeRuntime(() => pending.promise)
    const manager = createRasterDecodeManager({ runtime })
    const controller = new AbortController()
    const promise = manager.decode(fixture('tiny.png'), { signal: controller.signal })
    await until(() => spy.mock.calls.length === 1)
    controller.abort()
    expect(await asyncCode(promise)).toBe('canceled')
    expect(manager.activeCount).toBe(0)
    pending.resolve(bitmap as unknown as ImageBitmap)
    await until(() => bitmap.close.mock.calls.length === 1)
    expect(bitmap.close).toHaveBeenCalledTimes(1)
  })

  it('manager.close cancels active and in-flight decodes and releases all bitmaps', async () => {
    const active = fakeBitmap(3, 2)
    const pending = deferred<ImageBitmap>()
    const late = fakeBitmap(3, 2)
    let call = 0
    const { runtime } = fakeDecodeRuntime(async () => {
      call += 1
      return call === 1 ? (active as unknown as ImageBitmap) : pending.promise
    })
    const manager = createRasterDecodeManager({ runtime, limits: { maxActiveDecodes: 2 } })
    const lease = await manager.decode(fixture('tiny.png'))
    const inFlight = manager.decode(fixture('tiny.jpg'))
    await until(() => call === 2)
    manager.close()
    expect(lease.released).toBe(true)
    expect(active.close).toHaveBeenCalledTimes(1)
    expect(await asyncCode(inFlight)).toBe('canceled')
    pending.resolve(late as unknown as ImageBitmap)
    await until(() => late.close.mock.calls.length === 1)
    expect(late.close).toHaveBeenCalledTimes(1)
    expect(manager.activeCount).toBe(0)
    expect(manager.activeBytes).toBe(0)
    expect(await asyncCode(manager.decode(fixture('tiny.png')))).toBe('canceled')
  })

  it('cancels promptly when LocalBytes slice ignores AbortSignal', async () => {
    const bytes = fixture('tiny.png')
    const probePending = deferred<Uint8Array>()
    let probeCalls = 0
    const probeSource: LocalBytes = {
      size: bytes.length,
      slice() {
        probeCalls += 1
        return probePending.promise
      },
    }
    const manager = createRasterDecodeManager({ runtime: fakeDecodeRuntime().runtime })
    const probeController = new AbortController()
    const probing = manager.decode(probeSource, { signal: probeController.signal })
    await until(() => probeCalls === 1)
    probeController.abort()
    expect(await asyncCode(probing)).toBe('canceled')
    probePending.resolve(bytes)

    const probe = probeRasterBytes(bytes)
    const readPending = deferred<Uint8Array>()
    let readCalls = 0
    const readSource: LocalBytes = {
      size: bytes.length,
      slice() {
        readCalls += 1
        return readPending.promise
      },
    }
    const reading = manager.decode(readSource, { probe })
    await until(() => readCalls === 1)
    manager.close()
    expect(await asyncCode(reading)).toBe('canceled')
    readPending.resolve(bytes)
    expect(manager.activeCount).toBe(0)
    expect(manager.activeBytes).toBe(0)
  })

  it('honors a precomputed probe and refuses a mismatched size', async () => {
    const probe = probeRasterBytes(fixture('tiny.png'))
    const { runtime, spy } = fakeDecodeRuntime()
    const manager = createRasterDecodeManager({ runtime })
    const lease = await manager.decode(fixture('tiny.png'), { probe })
    expect(spy).toHaveBeenCalledTimes(1)
    lease.release()
    expect(await asyncCode(manager.decode(fixture('tiny.png'), { probe: { ...probe, encodedBytes: 1 } }))).toBe(
      'corrupt',
    )

    const convenience = await decodeRasterImage(fixture('tiny.png'), { runtime })
    expect(convenience.released).toBe(false)
    convenience.release()
  })
})

describe('raster cover hook', () => {
  it('fits upright dimensions inside side and pixel caps', () => {
    expect(computeRasterCoverSize(4000, 2000, { maxCoverSide: 1024, maxCoverPixels: 1_048_576 })).toMatchObject({
      width: 1024,
      height: 512,
    })
    expect(computeRasterCoverSize(3, 2)).toMatchObject({ width: 3, height: 2, scale: 1 })
    const squeezed = computeRasterCoverSize(100, 100, { maxCoverSide: 10, maxCoverPixels: 50 })
    expect(squeezed.width).toBeLessThanOrEqual(10)
    expect(squeezed.height).toBeLessThanOrEqual(10)
    expect(squeezed.width * squeezed.height).toBeLessThanOrEqual(50)
    const strip = computeRasterCoverSize(1000, 1, { maxCoverSide: 100, maxCoverPixels: 50 })
    expect(strip.width).toBe(50)
    expect(strip.height).toBe(1)
  })

  it('maps all EXIF orientations onto the upright cover corners', () => {
    const cases: [ExifOrientation, [number, number][]][] = [
      [1, [[0, 0], [4, 0], [4, 2], [0, 2]]],
      [2, [[4, 0], [0, 0], [0, 2], [4, 2]]],
      [3, [[4, 2], [0, 2], [0, 0], [4, 0]]],
      [4, [[0, 2], [4, 2], [4, 0], [0, 0]]],
      [5, [[0, 0], [0, 4], [2, 4], [2, 0]]],
      [6, [[2, 0], [2, 4], [0, 4], [0, 0]]],
      [7, [[2, 4], [2, 0], [0, 0], [0, 4]]],
      [8, [[0, 4], [0, 0], [2, 0], [2, 4]]],
    ]
    const source: [number, number][] = [[0, 0], [4, 0], [4, 2], [0, 2]]
    for (const [orientation, expectedDest] of cases) {
      const swap = orientation >= 5
      const matrix = rasterOrientationMatrix(orientation, 4, 2, swap ? 2 : 4, swap ? 4 : 2)
      source.forEach(([x, y], index) => {
        expect(applyMatrix(matrix, x, y)).toEqual(expectedDest[index])
      })
    }
  })

  it('creates a cover from a lease, applies orientation and releases no ownership', async () => {
    const decode = fakeDecodeRuntime(async () => fakeBitmap(4, 2) as unknown as ImageBitmap)
    const manager = createRasterDecodeManager({ runtime: decode.runtime })
    const lease = await manager.decode(fixture('oriented-6.jpg'))
    const cover = fakeCoverRuntime(32)
    const result = await createRasterCover(lease, { runtime: cover.runtime, mimeType: 'image/jpeg', quality: 0.6 })
    expect(result).toMatchObject({ width: 2, height: 4, bytes: 32, mimeType: 'image/jpeg' })
    expect(cover.canvases).toEqual([{ width: 2, height: 4 }])
    expect(cover.transforms).toEqual([[0, 1, -1, 0, 2, 0]])
    expect(cover.draws[0]?.slice(1)).toEqual([0, 0, 4, 2])
    expect(cover.encodes).toEqual([{ width: 2, height: 4, mimeType: 'image/jpeg', quality: 0.6 }])
    expect(lease.released).toBe(false)
    lease.release()
  })

  it('caps cover output bytes and refuses released leases and invalid options', async () => {
    const decode = fakeDecodeRuntime()
    const manager = createRasterDecodeManager({ runtime: decode.runtime })
    const lease: RasterDecodeLease = await manager.decode(fixture('tiny.png'))
    const cover = fakeCoverRuntime(100)
    expect(
      await asyncCode(createRasterCover(lease, { runtime: cover.runtime, limits: { maxCoverBytes: 10 } })),
    ).toBe('too_large')
    await expect(
      createRasterCover(lease, { runtime: cover.runtime, mimeType: 'image/png' as never }),
    ).rejects.toThrow(RangeError)
    await expect(createRasterCover(lease, { runtime: cover.runtime, quality: 2 })).rejects.toThrow(RangeError)
    lease.release()
    expect(await asyncCode(createRasterCover(lease, { runtime: cover.runtime }))).toBe('canceled')
  })

  it('cancels cover encoding via AbortSignal and maps encoder failures', async () => {
    const decode = fakeDecodeRuntime()
    const manager = createRasterDecodeManager({ runtime: decode.runtime })
    const lease = await manager.decode(fixture('tiny.png'))
    const pending = deferred<Blob>()
    const runtime: RasterCoverRuntime = {
      createCanvas() {
        return {
          width: 3,
          height: 2,
          getContext: () => ({
            setTransform() { /* noop */ },
            drawImage() { /* noop */ },
          }),
        } as unknown as OffscreenCanvas
      },
      encode: () => pending.promise,
    }
    const controller = new AbortController()
    const promise = createRasterCover(lease, { runtime, signal: controller.signal })
    await until(() => controller.signal.aborted === false)
    controller.abort()
    expect(await asyncCode(promise)).toBe('canceled')

    const failing: RasterCoverRuntime = {
      createCanvas: runtime.createCanvas,
      encode: async () => {
        throw new Error('encode failed')
      },
    }
    expect(await asyncCode(createRasterCover(lease, { runtime: failing }))).toBe('render_failed')
    lease.release()
  })
})
