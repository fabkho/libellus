import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { computeViewport } from '@libellus/reader-engine/geometry'
import {
  createImageSetAdapter,
  createImageSetCover,
  imageSetAdapter,
  imageSetOrderFrame,
  orderImageSet,
  orderedImageSetHandles,
  orderedImageHandles,
  resolveImageSetLimits,
  IMAGE_SET_ORDER_VERSION,
} from '@libellus/reader-engine/images'
import type { ImageSetOrderSpec } from '@libellus/reader-engine/images'
import { compareRasterPaths } from '@libellus/reader-engine/raster'
import { resolveReaderLimits } from '@libellus/reader-engine/limits'
import type {
  LocalBytes,
  LocalImageSet,
  LocalSourceImage,
  ReaderError,
} from '@libellus/reader-engine/types'

const ENGINE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const RASTER = path.join(ENGINE_ROOT, 'fixtures/raster')
const IMAGES = path.join(ENGINE_ROOT, 'fixtures/images')

function fixture(dir: string, name: string): Uint8Array {
  return new Uint8Array(fs.readFileSync(path.join(dir, name)))
}

function need<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('expected value')
  return value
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

function source(handle: string, nameHint: string | undefined, bytes: Uint8Array): LocalSourceImage {
  return {
    handle,
    nameHint,
    bytes: memoryBytes(bytes),
  }
}

function imageSet(images: LocalSourceImage[]): LocalImageSet {
  return { kind: 'image-set', images }
}

async function errorCodeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error) {
    expect((error as ReaderError).name).toBe('ReaderError')
    return (error as ReaderError).code
  }
  throw new Error('expected a ReaderError')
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

type FakeBitmap = {
  width: number
  height: number
  close: ReturnType<typeof vi.fn>
}

function fakeBitmap(width: number, height: number): FakeBitmap {
  return { width, height, close: vi.fn() }
}

function fakeDecodeRuntime(handler: (blob: Blob, options: ImageBitmapOptions) => Promise<ImageBitmap>) {
  const spy = vi.fn((blob: Blob, options: ImageBitmapOptions) => handler(blob, options))
  return {
    spy,
    runtime: { createImageBitmap: spy as unknown as (blob: Blob, options: ImageBitmapOptions) => Promise<ImageBitmap> },
  }
}

function fakeCoverRuntime(size = 5) {
  const context = { setTransform: vi.fn(), drawImage: vi.fn() }
  const canvas = { width: 0, height: 0, getContext: vi.fn(() => context) }
  return {
    context,
    canvas,
    runtime: {
      createCanvas: vi.fn(() => canvas as unknown as HTMLCanvasElement),
      encode: vi.fn(async () => new Blob([new Uint8Array(size)], { type: 'image/webp' })),
    },
  }
}

const context = { limits: resolveReaderLimits() }

describe('image-set ordering and validation', () => {
  it('detects only non-empty image-set structural inputs', () => {
    const png = fixture(RASTER, 'tiny.png')
    expect(imageSetAdapter.detect?.(imageSet([source('a', '01.png', png)]), context)).toBe(true)
    expect(imageSetAdapter.detect?.(imageSet([]), context)).toBe(false)
    expect(imageSetAdapter.detect?.({ size: 1, slice: async () => png } as unknown as LocalImageSet, context)).toBe(false)
  })

  it('validates and naturally sorts opaque handles using R1 path order (leading zeros and Unicode)', async () => {
    const png = fixture(RASTER, 'tiny.png')
    const jpg = fixture(RASTER, 'tiny.jpg')
    const webp = fixture(RASTER, 'tiny.webp')
    const set = imageSet([
      source('h-10', 'page10.png', png),
      source('h-2', 'page2.jpg', jpg),
      source('h-02', 'page02.png', png),
      source('h-1', 'page1.webp', webp),
      source('h-unicode', '章/ページ2.png', png),
      source('h-A', 'Chapter 2/01.png', png),
    ])
    const manifest = await imageSetAdapter.inspect(set, context)
    expect(manifest.orderVersion).toBe(IMAGE_SET_ORDER_VERSION)
    expect(manifest.pageCount).toBe(6)
    expect(manifest.pages?.map((page) => page.handle)).toEqual(
      orderedImageSetHandles(set, 'natural'),
    )
    const named: [string, string][] = [
      ['page10.png', 'h-10'],
      ['page2.jpg', 'h-2'],
      ['page02.png', 'h-02'],
      ['page1.webp', 'h-1'],
      ['章/ページ2.png', 'h-unicode'],
      ['Chapter 2/01.png', 'h-A'],
    ]
    const expectedHandles = named
      .map(([name, handle], index) => ({ name, handle, index }))
      .sort((a, b) => compareRasterPaths(a.name, b.name) || a.index - b.index)
      .map((entry) => entry.handle)
    expect(manifest.pages?.map((page) => page.handle)).toEqual(expectedHandles)
    // Deterministic across runs.
    const again = await imageSetAdapter.inspect(set, context)
    expect(again).toEqual(manifest)
  })

  it('preserves explicit incoming order, supports reverse and explicit handle corrections, and never mutates input', async () => {
    const png = fixture(RASTER, 'tiny.png')
    const set = imageSet([
      source('c', '03.png', png),
      source('a', '01.png', png),
      source('b', '02.png', png),
    ])
    const natural = await createImageSetAdapter().inspect(set, context)
    expect(natural.pages?.map((page) => page.handle)).toEqual(['a', 'b', 'c'])

    const incomingAdapter = createImageSetAdapter({ ordering: 'incoming' })
    const incoming = await incomingAdapter.inspect(set, context)
    expect(incoming.pages?.map((page) => page.handle)).toEqual(['c', 'a', 'b'])

    const reverseAdapter = createImageSetAdapter({ ordering: 'reverse' })
    const reversed = await reverseAdapter.inspect(set, context)
    expect(reversed.pages?.map((page) => page.handle)).toEqual(['c', 'b', 'a'])

    const correction: ImageSetOrderSpec = { handles: ['b', 'c', 'a'] }
    const correctedAdapter = createImageSetAdapter({ ordering: correction })
    const corrected = await correctedAdapter.inspect(set, context)
    expect(corrected.pages?.map((page) => page.handle)).toEqual(['b', 'c', 'a'])

    expect(orderImageSet(set, 'natural').images.map((image) => image.handle)).toEqual(['a', 'b', 'c'])
    expect(orderImageSet(set, { handles: ['c', 'b', 'a'] }).images.map((image) => image.handle)).toEqual(['c', 'b', 'a'])
    // Input order untouched and name hints never in the manifest.
    expect(set.images.map((image) => image.handle)).toEqual(['c', 'a', 'b'])
    expect(JSON.stringify(corrected)).not.toContain('03.png')
    expect(JSON.stringify(corrected)).not.toContain('02.png')
  })

  it('rejects duplicate handles, duplicate/NFC-colliding or unsafe names, missing names and bad order overrides', async () => {
    const png = fixture(RASTER, 'tiny.png')
    expect(await errorCodeOf(imageSetAdapter.inspect(imageSet([
      source('dup', '01.png', png),
      source('dup', '02.png', png),
    ]), context))).toBe('conflict')
    expect(await errorCodeOf(imageSetAdapter.inspect(imageSet([
      source('a', '01.png', png),
      source('b', '01.png', png),
    ]), context))).toBe('conflict')
    expect(await errorCodeOf(imageSetAdapter.inspect(imageSet([
      source('a', 'e\u0301.png', png),
      source('b', '\u00e9.png', png),
    ]), context))).toBe('conflict')
    for (const unsafe of ['../x.png', '/abs.png', 'a\\b.png', 'a/../b.png', '', 'a\u0000b.png']) {
      const set = imageSet([source('a', unsafe, png)])
      expect(await errorCodeOf(imageSetAdapter.inspect(set, context))).toBe('unsupported')
    }
    expect(await errorCodeOf(imageSetAdapter.inspect(imageSet([source('a', undefined, png)]), context))).toBe(
      'unsupported',
    )
    expect(codeOf(() => orderImageSet(imageSet([
      source('a', '01.png', png),
      source('b', '02.png', png),
    ]), { handles: ['a', 'a'] }))).toBe('conflict')
    expect(await errorCodeOf(createImageSetAdapter({ ordering: { handles: ['a'] } }).inspect(imageSet([
      source('a', '01.png', png),
      source('b', '02.png', png),
    ]), context))).toBe('conflict')
    expect(await errorCodeOf(createImageSetAdapter({ ordering: { handles: ['a', 'x', 'b'] } }).inspect(imageSet([
      source('a', '01.png', png),
      source('b', '02.png', png),
    ]), context))).toBe('conflict')
  })
})

describe('image-set inspection refusal and limits', () => {
  it('accepts static JPEG/PNG/WebP and refuses SVG, HTML, GIF, AVIF, animated, corrupt, truncated and oversized input', async () => {
    for (const name of ['tiny.jpg', 'tiny.png', 'tiny.webp', 'lossless.webp']) {
      const manifest = await imageSetAdapter.inspect(imageSet([source('h', `page-${name}`, fixture(RASTER, name))]), context)
      expect(manifest.pageCount).toBe(1)
      expect(manifest.pages?.[0]).toMatchObject({ ordinal: 0, width: 3, height: 2 })
    }
    const unsupported = ['vector.svg', 'markup.html', 'gif.gif', 'image.avif', 'not-raster.bin', 'animated.webp', 'animated.png']
    for (const name of unsupported) {
      expect(await errorCodeOf(imageSetAdapter.inspect(imageSet([
        source('h', 'story.png', fixture(RASTER, name)),
      ]), context))).toBe('unsupported')
    }
    for (const name of ['truncated.jpg', 'truncated.png', 'truncated.webp', 'bad-crc.png']) {
      expect(await errorCodeOf(imageSetAdapter.inspect(imageSet([
        source('h', 'story.png', fixture(RASTER, name)),
      ]), context))).toBe('corrupt')
    }
    for (const name of ['oversized.jpg', 'oversized.png', 'oversized.webp']) {
      expect(await errorCodeOf(imageSetAdapter.inspect(imageSet([
        source('h', 'story.png', fixture(RASTER, name)),
      ]), context))).toBe('too_large')
    }
    // Names never leak into typed errors.
    try {
      await imageSetAdapter.inspect(imageSet([source('secret-handle', 'private-name.png', fixture(RASTER, 'truncated.png'))]), context)
      throw new Error('expected refusal')
    } catch (error) {
      const typed = error as ReaderError & { detail?: string }
      expect(typed.code).toBe('corrupt')
      expect(String(typed.message)).not.toContain('private-name')
      expect(String(typed.message)).not.toContain('secret-handle')
      expect(String(typed.detail ?? '')).not.toContain('private-name')
      expect(String(typed.detail ?? '')).not.toContain('secret-handle')
    }
  })

  it('enforces batch page-count and aggregate byte caps', async () => {
    const png = fixture(RASTER, 'tiny.png')
    const set = imageSet([
      source('a', '01.png', png),
      source('b', '02.png', png),
      source('c', '03.png', png),
    ])
    expect(await errorCodeOf(createImageSetAdapter({ imageSetLimits: { maxImages: 2 } }).inspect(set, context))).toBe('too_large')
    expect(await errorCodeOf(createImageSetAdapter({ imageSetLimits: { maxTotalBytes: 100 } }).inspect(set, context))).toBe('too_large')
    expect(resolveImageSetLimits({ maxImages: 1 })).toMatchObject({ maxImages: 1 })
    expect(() => resolveImageSetLimits({ maxImages: 0 })).toThrow(RangeError)
  })

  it('reports upright geometry, wide pages and cover/first-page hints, and refuses over-limit vertical strips', async () => {
    const png = fixture(RASTER, 'tiny.png')
    const wide = fixture(IMAGES, 'wide-page.png')
    const tall = fixture(IMAGES, 'tall-strip.png')
    const oriented = fixture(RASTER, 'oriented-6.jpg')
    const manifest = await imageSetAdapter.inspect(imageSet([
      source('cover', '01.png', png),
      source('wide', '02.png', wide),
      source('tall', '03.png', tall),
      source('exif', '04.jpg', oriented),
    ]), context)
    expect(manifest.hints.coverPage).toBe(0)
    expect(manifest.hints.pairing).toBe('cover')
    expect(manifest.hints.widePages).toEqual([0, 1])
    expect(manifest.pages).toMatchObject([
      { ordinal: 0, handle: 'cover', width: 3, height: 2, intrinsicRotation: 0 },
      { ordinal: 1, handle: 'wide', width: 40, height: 10, intrinsicRotation: 0 },
      { ordinal: 2, handle: 'tall', width: 100, height: 2000, intrinsicRotation: 0 },
      { ordinal: 3, handle: 'exif', width: 2, height: 4, intrinsicRotation: 0 },
    ])
    expect(await errorCodeOf(imageSetAdapter.inspect(imageSet([
      source('strip', 'strip.png', fixture(IMAGES, 'strip-too-tall.png')),
    ]), context))).toBe('too_large')
  })
})

describe('image-set page document: geometry, render lease, cancellation and close', () => {
  const png = fixture(RASTER, 'tiny.png')
  const jpg = fixture(RASTER, 'tiny.jpg')
  const webp = fixture(RASTER, 'tiny.webp')

  function threePageSet(): LocalImageSet {
    return imageSet([
      source('a', '01.png', png),
      source('b', '02.jpg', jpg),
      source('c', '03.webp', webp),
    ])
  }

  it('opens by manifest handle order and serves upright geometry and a bounded bitmap lease', async () => {
    const set = threePageSet()
    const manifest = await createImageSetAdapter({ ordering: { handles: ['c', 'a', 'b'] } }).inspect(set, context)
    const { runtime, spy } = fakeDecodeRuntime(async () => fakeBitmap(3, 2) as unknown as ImageBitmap)
    const document = await createImageSetAdapter({ ordering: { handles: ['c', 'a', 'b'] }, decodeRuntime: runtime }).open(
      set,
      manifest,
      context,
    )
    expect(document.manifest).toBe(manifest)
    expect(document.pageCount()).toBe(3)
    const geometry = await document.describePage(0)
    expect(geometry).toMatchObject({ ordinal: 0, sourceWidth: 3, sourceHeight: 2, intrinsicRotation: 0 })
    const viewport = computeViewport(geometry, {
      viewportWidth: 390,
      viewportHeight: 544,
      fit: 'page',
      dpr: 2,
    })
    const lease = await document.preparePage(0, {
      viewport,
      generation: 7,
      maxCanvasSide: 4096,
      maxCanvasPixels: 16_000_000,
      maxSurfaceBytes: viewport.pixelWidth * viewport.pixelHeight * 4,
    })
    // Page 0 is handle 'c' (03.webp); no name or handle leaks into the render call.
    expect(lease.page).toBe(0)
    expect(lease.generation).toBe(7)
    expect(lease.width).toBe(viewport.cssWidth)
    expect(lease.height).toBe(viewport.cssHeight)
    expect(lease.pixelWidth).toBe(viewport.pixelWidth)
    expect(lease.pixelHeight).toBe(viewport.pixelHeight)
    expect(lease.transform).toEqual(viewport.transform)
    expect(lease.surface.kind).toBe('bitmap')
    expect(lease.surface.width).toBe(viewport.cssWidth)
    expect(lease.surface.bitmap?.width).toBe(3)
    expect(spy).toHaveBeenCalledWith(expect.any(Blob), { imageOrientation: 'none' })
    lease.release()
    lease.release()
    expect((lease.surface.bitmap as unknown as FakeBitmap).close).toHaveBeenCalledTimes(1)
    await document.close()
    await document.close()
  })

  it('describes geometry lazily when manifest descriptors are omitted', async () => {
    const set = imageSet([source('a', '01.png', png)])
    const manifest = await imageSetAdapter.inspect(set, context)
    const lazyManifest = { ...manifest, pages: undefined }
    const { runtime } = fakeDecodeRuntime(async () => fakeBitmap(3, 2) as unknown as ImageBitmap)
    const document = await createImageSetAdapter({ decodeRuntime: runtime }).open(set, lazyManifest as typeof manifest, context)
    // Without page handles, input order must match page count exactly.
    const geometry = await document.describePage(0)
    expect(geometry.sourceWidth).toBe(3)
    expect(geometry.sourceHeight).toBe(2)
    await document.close()
  })

  it('bounds active decodes (busy), validates requests/ordinals and rejects tampered manifests', async () => {
    const set = threePageSet()
    const manifest = await imageSetAdapter.inspect(set, context)
    const { runtime } = fakeDecodeRuntime(async () => fakeBitmap(3, 2) as unknown as ImageBitmap)
    const document = await createImageSetAdapter({ decodeRuntime: runtime }).open(set, manifest, context)
    const geometry = await document.describePage(0)
    const viewport = computeViewport(geometry, { viewportWidth: 300, viewportHeight: 300, fit: 'page' })
    const request = {
      viewport,
      maxSurfaceBytes: viewport.pixelWidth * viewport.pixelHeight * 4,
    }
    const lease0 = await document.preparePage(0, request)
    const lease1 = await document.preparePage(1, request)
    expect(await errorCodeOf(document.preparePage(2, request))).toBe('busy')
    lease0.release()
    const lease2 = await document.preparePage(2, request)
    lease1.release()
    lease2.release()
    expect(await errorCodeOf(document.preparePage(9, request))).toBe('bad_range')
    expect(await errorCodeOf(document.preparePage(0, { viewport: { ...viewport, pixelWidth: 0 } }))).toBe('render_failed')
    expect(
      await errorCodeOf(document.preparePage(0, { viewport, maxSurfaceBytes: 1 })),
    ).toBe('render_failed')
    expect(
      await errorCodeOf(document.preparePage(0, { viewport, visibleSource: { x: 0, y: 0, width: 0, height: 1 } })),
    ).toBe('bad_range')
    await document.close()

    const mismatched = { ...manifest, format: 'pdf' as const }
    expect(await errorCodeOf(createImageSetAdapter({ decodeRuntime: runtime }).open(set, mismatched, context))).toBe(
      'unsupported',
    )
    expect(
      await errorCodeOf(
        createImageSetAdapter({ decodeRuntime: runtime }).open(set, { ...manifest, orderVersion: 2 }, context),
      ),
    ).toBe('unsupported')
    expect(
      await errorCodeOf(
        createImageSetAdapter({ decodeRuntime: runtime }).open(
          imageSet([...set.images, source('extra', '04.png', png)]),
          manifest,
          context,
        ),
      ),
    ).toBe('conflict')
  })

  it('cancels in-flight decodes promptly, closes late bitmaps, releases on close and refuses after close', async () => {
    const set = imageSet([source('a', '01.png', png)])
    const manifest = await imageSetAdapter.inspect(set, context)
    let resolveBitmap!: (value: ImageBitmap) => void
    const lateBitmap = fakeBitmap(3, 2)
    const deferred = new Promise<ImageBitmap>((resolve) => {
      resolveBitmap = resolve
    })
    const { runtime, spy } = fakeDecodeRuntime(() => deferred)
    const document = await createImageSetAdapter({ decodeRuntime: runtime }).open(set, manifest, context)
    const geometry = await document.describePage(0)
    const viewport = computeViewport(geometry, { viewportWidth: 200, viewportHeight: 200, fit: 'page' })
    const request = { viewport, maxSurfaceBytes: viewport.pixelWidth * viewport.pixelHeight * 4 }
    const controller = new AbortController()
    const pending = document.preparePage(0, request, controller.signal)
    for (let i = 0; i < 30 && spy.mock.calls.length === 0; i += 1) await new Promise((r) => setTimeout(r, 1))
    expect(spy).toHaveBeenCalledTimes(1)
    controller.abort()
    expect(await errorCodeOf(pending)).toBe('canceled')
    resolveBitmap(lateBitmap as unknown as ImageBitmap)
    await new Promise((r) => setTimeout(r, 5))
    expect(lateBitmap.close).toHaveBeenCalled()
    // Already-aborted signal refuses before decoding.
    const aborted = new AbortController()
    aborted.abort()
    expect(await errorCodeOf(document.preparePage(0, request, aborted.signal))).toBe('canceled')
    await document.close()
    expect(await errorCodeOf(document.describePage(0))).toBe('canceled')
    expect(await errorCodeOf(document.preparePage(0, request))).toBe('canceled')
  })

  it('closes active leases on document close and reports page source read failure safely', async () => {
    const set = imageSet([source('a', '01.png', png)])
    const manifest = await imageSetAdapter.inspect(set, context)
    const bitmap = fakeBitmap(3, 2)
    const { runtime } = fakeDecodeRuntime(async () => bitmap as unknown as ImageBitmap)
    const document = await createImageSetAdapter({ decodeRuntime: runtime }).open(set, manifest, context)
    const geometry = await document.describePage(0)
    const viewport = computeViewport(geometry, { viewportWidth: 200, viewportHeight: 200, fit: 'page' })
    const lease = await document.preparePage(0, {
      viewport,
      maxSurfaceBytes: viewport.pixelWidth * viewport.pixelHeight * 4,
    })
    expect(lease.surface.kind).toBe('bitmap')
    await document.close()
    expect(bitmap.close).toHaveBeenCalledTimes(1)
    lease.release()
    expect(bitmap.close).toHaveBeenCalledTimes(1)

    // Failing LocalBytes read maps to a typed code without the name/handle.
    const broken: LocalBytes = {
      size: fixture(RASTER, 'tiny.png').length,
      async slice() {
        throw Object.assign(new Error('secret-name.png failed'), { name: 'Error' })
      },
    }
    const brokenSet = imageSet([{ handle: 'secret-handle', nameHint: 'secret-name.png', bytes: broken }])
    const brokenManifest = await imageSetAdapter.inspect(brokenSet, context).catch(() => null)
    expect(brokenManifest).toBeNull()
    try {
      await imageSetAdapter.inspect(brokenSet, context)
    } catch (error) {
      const typed = error as ReaderError
      expect(typed.code).toBe('unavailable')
      expect(String(typed.message)).not.toContain('secret')
    }
  })

  it('applies remaining EXIF orientation through a bounded canvas fallback and refuses without a canvas', async () => {
    const oriented = fixture(RASTER, 'oriented-6.jpg')
    const set = imageSet([source('exif', '04.jpg', oriented)])
    const manifest = await imageSetAdapter.inspect(set, context)
    const geometry = await (async () => {
      const doc = await createImageSetAdapter().open(set, manifest, context)
      const result = await doc.describePage(0)
      await doc.close()
      return result
    })()
    const viewport = computeViewport(geometry, { viewportWidth: 200, viewportHeight: 200, fit: 'page' })
    const request = { viewport, maxSurfaceBytes: viewport.pixelWidth * viewport.pixelHeight * 4 }
    // Coded bitmap 4x2 matches the probe's coded dimensions, so R1 reports orientation 6 still to apply.
    const codedBitmap = fakeBitmap(4, 2)
    const { runtime } = fakeDecodeRuntime(async () => codedBitmap as unknown as ImageBitmap)
    const withoutCanvas = await createImageSetAdapter({ decodeRuntime: runtime }).open(set, manifest, context)
    expect(await errorCodeOf(withoutCanvas.preparePage(0, request))).toBe('unavailable')
    expect(codedBitmap.close).toHaveBeenCalledTimes(1)
    await withoutCanvas.close()

    const drawn: [number, number][] = []
    const context2d = {
      setTransform: vi.fn(),
      drawImage: vi.fn((_image: unknown, x: number, y: number) => drawn.push([x, y])),
    }
    const canvas = { width: viewport.pixelWidth, height: viewport.pixelHeight, getContext: vi.fn(() => context2d) }
    const coded2 = fakeBitmap(4, 2)
    const { runtime: runtime2 } = fakeDecodeRuntime(async () => coded2 as unknown as ImageBitmap)
    const withCanvas = await createImageSetAdapter({
      decodeRuntime: runtime2,
      createCanvas: () => ({ canvas: canvas as unknown as HTMLCanvasElement, context: context2d as unknown as CanvasRenderingContext2D }),
    }).open(set, manifest, context)
    const lease = await withCanvas.preparePage(0, request)
    expect(lease.surface.kind).toBe('canvas')
    expect(lease.surface.canvas).toBe(canvas)
    expect(context2d.drawImage).toHaveBeenCalledTimes(1)
    expect(drawn).toEqual([[0, 0]])
    expect(context2d.setTransform).toHaveBeenCalledTimes(1)
    lease.release()
    expect(coded2.close).toHaveBeenCalledTimes(1)
    expect(canvas.width).toBe(0)
    expect(canvas.height).toBe(0)
    await withCanvas.close()
  })

  it('supports vertical-strip geometry and exposes a bounded local cover hook', async () => {
    const tall = fixture(IMAGES, 'tall-strip.png')
    const set = imageSet([source('tall', 'strip.png', tall)])
    const manifest = await imageSetAdapter.inspect(set, context)
    const { runtime } = fakeDecodeRuntime(async () => fakeBitmap(100, 2000) as unknown as ImageBitmap)
    const document = await createImageSetAdapter({ decodeRuntime: runtime }).open(set, manifest, context)
    const geometry = await document.describePage(0)
    expect(geometry).toMatchObject({ sourceWidth: 100, sourceHeight: 2000, aspect: 0.05 })
    const widthFit = computeViewport(geometry, {
      viewportWidth: 390,
      viewportHeight: 844,
      fit: 'width',
      padding: 0,
      dpr: 1,
    })
    expect(widthFit.cssWidth).toBeCloseTo(390, 5)
    expect(widthFit.cssHeight).toBeCloseTo(7800, 5)
    await document.close()

    // Cover from first natural page, bounded and releasing its decode lease.
    const wide = fixture(IMAGES, 'wide-page.png')
    const coverSet = imageSet([
      source('wide', '02.png', wide),
      source('tiny', '01.png', png),
    ])
    const coverBitmap = fakeBitmap(3, 2)
    const decode = fakeDecodeRuntime(async () => coverBitmap as unknown as ImageBitmap)
    const cover = fakeCoverRuntime(6)
    const result = await createImageSetCover(coverSet, {
      decodeRuntime: decode.runtime,
      coverRuntime: cover.runtime,
      ordering: { handles: ['tiny', 'wide'] },
    })
    expect(result.blob.size).toBe(6)
    expect(result).toMatchObject({ width: 3, height: 2, mimeType: 'image/webp' })
    expect(coverBitmap.close).toHaveBeenCalledTimes(1)
    // Explicit handle cover uses the wide page dimensions.
    const wideBitmap = fakeBitmap(40, 10)
    const decodeWide = fakeDecodeRuntime(async () => wideBitmap as unknown as ImageBitmap)
    const wideCover = await createImageSetCover(coverSet, {
      handle: 'wide',
      decodeRuntime: decodeWide.runtime,
      coverRuntime: fakeCoverRuntime(5).runtime,
    })
    expect(wideCover).toMatchObject({ width: 40, height: 10 })
    expect(wideBitmap.close).toHaveBeenCalledTimes(1)
    expect(await errorCodeOf(createImageSetCover(coverSet, { handle: 'missing', decodeRuntime: decode.runtime }))).toBe(
      'bad_range',
    )
  })
})

describe('image-set ordered framing for local copy digest hooks', () => {
  it('frames ordered handles deterministically with length prefixes and no name hints', async () => {
    const png = fixture(RASTER, 'tiny.png')
    const set = imageSet([
      source('opaque-b', 'secret-b.png', png),
      source('opaque-a', 'secret-a.png', png),
    ])
    const manifest = await imageSetAdapter.inspect(set, context)
    const frame = imageSetOrderFrame(manifest)
    const text = new TextDecoder().decode(frame)
    expect(text).toContain('libellus.image-set.order.v1')
    expect(text).toContain('opaque-a')
    expect(text).toContain('opaque-b')
    expect(text).not.toContain('secret')
    expect(orderedImageHandles(manifest)).toEqual(
      manifest.pages?.map((page) => page.handle),
    )
    expect(imageSetOrderFrame(manifest)).toEqual(frame)
    const reversed = await createImageSetAdapter({ ordering: 'reverse' }).inspect(set, context)
    expect(imageSetOrderFrame(reversed)).not.toEqual(frame)
    expect(() => imageSetOrderFrame({ ...manifest, pages: undefined } as typeof manifest)).toThrow()
    expect(() => {
      const pages = need(manifest.pages)
      imageSetOrderFrame({ ...manifest, pages: [need(pages[1]), need(pages[0])] })
    }).toThrow()
  })
})


describe('image-set adapter package boundary', () => {
  const sourceDir = path.join(ENGINE_ROOT, 'src/formats/images')
  const sources = fs.readdirSync(sourceDir).filter((name) => name.endsWith('.ts'))

  it('keeps no OPFS/storage/UI/locale/network/persistence code inside formats/images', () => {
    expect(sources.length).toBeGreaterThan(0)
    for (const name of sources) {
      const text = fs.readFileSync(path.join(sourceDir, name), 'utf8')
      for (const forbidden of [
        /localStorage|sessionStorage|indexedDB/,
        /navigator\.storage|createWritable|showSaveFilePicker|FileSystemFileHandle/,
        /useI18n|vue-i18n|from ['"]vue['"]/,
        /from ['"]~\/|from ['"]@\//,
        /fetch\(|XMLHttpRequest|WebSocket/,
        /useRoute|useRouter|pages\/book|stores\/ebooks/,
      ]) {
        expect(text, `${name} must not match ${forbidden}`).not.toMatch(forbidden)
      }
    }
    // Only relative engine imports and the shared R1 raster pipeline; no heavy format roots.
    for (const name of sources) {
      const text = fs.readFileSync(path.join(sourceDir, name), 'utf8')
      for (const match of text.matchAll(/from ['"]([^'"]+)['"]/g)) {
        expect(need(match[1]).startsWith('.')).toBe(true)
        expect(match[1]).not.toMatch(/formats\/(pdf|zip|raster\/index)/)
      }
    }
  })
})
