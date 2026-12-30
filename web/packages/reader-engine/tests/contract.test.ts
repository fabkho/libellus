import { describe, expect, it } from 'vitest'
import {
  ADMISSION_FACTOR,
  COMIC_ASSET_CACHE_BYTES,
  GC_STALE_TTL_MS,
  LEASE_HEARTBEAT_MS,
  LEASE_STALE_MS,
  MAX_CANVAS_PIXELS,
  MAX_CANVAS_SIDE,
  MAX_DPR,
  MAX_FILE_BYTES,
  MAX_IN_FLIGHT_COMPOSITIONS,
  MAX_METADATA_ARRAY_LENGTH,
  MAX_METADATA_STRING_LENGTH,
  PDF_RANGE_CHUNK_BYTES,
  PDF_RANGE_MAX_IN_FLIGHT,
  PDF_RANGE_MAX_REQUEST_BYTES,
  PDF_RANGE_TOTAL_BYTES_CAP,
  PROVISIONAL_LIMITS,
  resolveReaderLimits,
  stagingAdmission,
  stagingHeadroomBytes,
  WORKER_SLICE_BYTES,
} from '@libellus/reader-engine/limits'
import {
  applyMatrix,
  buildSpreads,
  computeViewport,
  intrinsicPageGeometry,
  invert,
  multiply,
  rotationOf,
  spreadGeometry,
} from '@libellus/reader-engine/geometry'
import type {
  ComicFormat,
  DocumentManifest,
  FormatAdapter,
  LocalBytes,
  LocalImageSet,
  PageRenderLease,
  ReaderErrorCode,
  ReaderReadiness,
} from '@libellus/reader-engine/types'
import * as root from '@libellus/reader-engine'

const MiB = 1024 * 1024
const GiB = 1024 * MiB

const close = (actual: number, expected: number, epsilon = 1e-9) => {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(epsilon)
}

const expectMatrix = (actual: number[], expected: number[], epsilon = 1e-9) => {
  expect(actual).toHaveLength(expected.length)
  expected.forEach((value, index) => close(must(actual[index]), value, epsilon))
}

describe('package exports', () => {
  it('exposes pure geometry and limits from the root without format runtime', () => {
    expect(typeof root.computeViewport).toBe('function')
    expect(typeof root.buildSpreads).toBe('function')
    expect(root.PROVISIONAL_LIMITS).toEqual(PROVISIONAL_LIMITS)
  })

  it('keeps the V1 formats and stable error codes typed', () => {
    const formats: ComicFormat[] = ['pdf', 'cbz', 'images']
    expect(formats).toHaveLength(3)
    const codes: ReaderErrorCode[] = [
      'unsupported',
      'protected',
      'corrupt',
      'too_large',
      'no_storage',
      'canceled',
      'unavailable',
      'busy',
      'lease_lost',
      'incomplete_copy',
      'render_failed',
      'bad_range',
      'timed_out',
    ]
    expect(new Set(codes).size).toBe(codes.length)
    // Type-shape smoke for adapter/manifest/lease/readiness seams.
    const manifest: DocumentManifest = {
      version: 1,
      format: 'images',
      orderVersion: 1,
      pageCount: 2,
      pages: [{ ordinal: 0, width: 600, height: 900 }, { ordinal: 1 }],
      hints: { direction: 'rtl', coverPage: 0, widePages: [1] },
      metadata: { title: 'bounded' },
    }
    const bytes: LocalBytes = {
      size: 10,
      slice: async (start, end) => new Uint8Array(Math.max(0, end - start)),
    }
    const imageSet: LocalImageSet = {
      kind: 'image-set',
      images: [{ handle: 'opaque-1', bytes, nameHint: '01.jpg' }],
    }
    expect(manifest.pageCount).toBe(2)
    expect(bytes.size).toBe(10)
    expect(must(imageSet.images[0]).handle).toBe('opaque-1')
    const lease = { page: 0, cancel: () => undefined, release: () => undefined } as Pick<PageRenderLease, 'page' | 'cancel' | 'release'>
    expect(typeof lease.release).toBe('function')
    const readiness: ReaderReadiness = { state: 'missing_copy', copyPresent: false, offlineReady: false }
    expect(readiness.state).toBe('missing_copy')
    const adapter: Pick<FormatAdapter, 'format' | 'inspect'> = {
      format: 'pdf',
      inspect: async () => manifest,
    }
    expect(adapter.format).toBe('pdf')
  })
})

describe('rotated source bounds and aspect', () => {
  it('swaps upright bounds for 90/270 intrinsic rotation', () => {
    const upright = intrinsicPageGeometry(0, [0, 0, 600, 900], 0)
    expect([upright.sourceWidth, upright.sourceHeight]).toEqual([600, 900])
    close(upright.aspect, 600 / 900)

    const rotated90 = intrinsicPageGeometry(1, [0, 0, 600, 900], 90)
    expect(rotated90.intrinsicRotation).toBe(90)
    expect([rotated90.sourceWidth, rotated90.sourceHeight]).toEqual([900, 600])
    close(rotated90.aspect, 900 / 600)

    const rotated270 = intrinsicPageGeometry(2, [10, 20, 610, 920], 270)
    expect([rotated270.sourceWidth, rotated270.sourceHeight]).toEqual([900, 600])

    const rotated180 = intrinsicPageGeometry(3, [0, 0, 600, 900], 180)
    expect([rotated180.sourceWidth, rotated180.sourceHeight]).toEqual([600, 900])
  })

  it('applies userUnit and normalizes rotations', () => {
    const scaled = intrinsicPageGeometry(0, [0, 0, 600, 900], 90, 2)
    expect([scaled.sourceWidth, scaled.sourceHeight]).toEqual([1800, 1200])
    expect(rotationOf(-90)).toBe(270)
    expect(rotationOf(450)).toBe(90)
    expect(rotationOf(720)).toBe(0)
  })
})

describe('viewport fit, zoom, rotation, DPR and canvas caps', () => {
  const page = intrinsicPageGeometry(0, [0, 0, 600, 900], 0)
  const rotatedPage = intrinsicPageGeometry(1, [0, 0, 600, 900], 90)

  it('fits page and width, applies zoom, padding and none scale', () => {
    const fitPage = computeViewport(page, { viewportWidth: 360, viewportHeight: 640, fit: 'page', dpr: 1 })
    close(fitPage.scale, 0.6)
    close(fitPage.cssWidth, 360)
    close(fitPage.cssHeight, 540)
    expect([fitPage.pixelWidth, fitPage.pixelHeight]).toEqual([360, 540])

    const fitWidth = computeViewport(page, { viewportWidth: 300, viewportHeight: 640, fit: 'width', dpr: 1 })
    close(fitWidth.scale, 0.5)
    close(fitWidth.cssWidth, 300)
    close(fitWidth.cssHeight, 450)

    const zoomed = computeViewport(page, { viewportWidth: 360, viewportHeight: 640, fit: 'page', zoom: 1.75, dpr: 1 })
    close(zoomed.scale, 0.6 * 1.75)
    close(zoomed.cssWidth, 630)
    close(zoomed.cssHeight, 945)

    const padded = computeViewport(page, { viewportWidth: 360, viewportHeight: 640, fit: 'page', padding: 20, dpr: 1 })
    close(padded.cssWidth, 320)
    close(padded.cssHeight, 480)

    const none = computeViewport(page, { viewportWidth: 360, viewportHeight: 640, fit: 'none', zoom: 2, dpr: 1 })
    close(none.scale, 2)
    close(none.cssWidth, 1200)
  })

  it('composes intrinsic and user rotation and swaps CSS bounds', () => {
    const intrinsic = computeViewport(rotatedPage, { viewportWidth: 360, viewportHeight: 640, fit: 'page', dpr: 1 })
    expect(intrinsic.rotation).toBe(90)
    close(intrinsic.cssWidth, 360)
    close(intrinsic.cssHeight, 240)

    const counter = computeViewport(rotatedPage, {
      viewportWidth: 360,
      viewportHeight: 640,
      fit: 'page',
      rotation: 270,
      dpr: 1,
    })
    expect(counter.rotation).toBe(0)
    close(counter.cssWidth, 360)
    close(counter.cssHeight, 540)

    const user90 = computeViewport(page, { viewportWidth: 360, viewportHeight: 640, fit: 'page', rotation: 90, dpr: 1 })
    expect(user90.rotation).toBe(90)
    close(user90.cssWidth, 360)
    close(user90.cssHeight, 240)
  })

  it('maps source corners into the CSS box with an exact inverse', () => {
    for (const rotation of [0, 90, 180, 270] as const) {
      const viewport = computeViewport(rotatedPage, {
        viewportWidth: 360,
        viewportHeight: 640,
        fit: 'page',
        rotation,
        dpr: 1,
      })
      const width = rotatedPage.sourceWidth
      const height = rotatedPage.sourceHeight
      const corners: [number, number][] = [
        [0, 0],
        [width, 0],
        [width, height],
        [0, height],
      ]
      const mapped = corners.map(([x, y]) => applyMatrix(viewport.transform, x, y))
      const xs = mapped.map(([x]) => x)
      const ys = mapped.map(([, y]) => y)
      close(Math.min(...xs), 0, 1e-6)
      close(Math.max(...xs), viewport.cssWidth, 1e-6)
      close(Math.min(...ys), 0, 1e-6)
      close(Math.max(...ys), viewport.cssHeight, 1e-6)

      for (const [x, y] of corners) {
        const [cx, cy] = applyMatrix(viewport.transform, x, y)
        const [sx, sy] = applyMatrix(viewport.inverse, cx, cy)
        close(sx, x, 1e-6)
        close(sy, y, 1e-6)
      }
      expectMatrix(multiply(viewport.transform, viewport.inverse), [1, 0, 0, 1, 0, 0], 1e-6)
      expectMatrix(multiply(viewport.inverse, viewport.transform), [1, 0, 0, 1, 0, 0], 1e-6)
      // The CSS scale maps source widths to cssWidth regardless of rotation.
      close(viewport.scale, viewport.cssWidth / (rotation === 90 || rotation === 270 ? height : width), 1e-9)
    }
    expect(() => invert([0, 0, 0, 0, 0, 0])).toThrow('singular transform')
  })

  it('applies DPR and canvas side/pixel caps', () => {
    const highDpr = computeViewport(page, {
      viewportWidth: 360,
      viewportHeight: 640,
      fit: 'page',
      dpr: 2,
      maxDpr: MAX_DPR,
    })
    expect(highDpr.dpr).toBe(2)
    expect([highDpr.pixelWidth, highDpr.pixelHeight]).toEqual([720, 1080])

    const cappedDpr = computeViewport(page, {
      viewportWidth: 360,
      viewportHeight: 640,
      fit: 'page',
      dpr: 5,
      maxDpr: MAX_DPR,
    })
    expect(cappedDpr.dpr).toBe(3)
    expect([cappedDpr.pixelWidth, cappedDpr.pixelHeight]).toEqual([1080, 1620])

    const tall = intrinsicPageGeometry(0, [0, 0, 100, 10_000], 0)
    const cappedSide = computeViewport(tall, { viewportWidth: 100, viewportHeight: 10_000, fit: 'none', dpr: 1 })
    expect(cappedSide.pixelHeight).toBe(MAX_CANVAS_SIDE)
    expect(cappedSide.pixelWidth).toBeLessThanOrEqual(MAX_CANVAS_SIDE)
    expect(cappedSide.dpr).toBeLessThan(1)

    const huge = intrinsicPageGeometry(0, [0, 0, 5000, 5000], 0)
    const cappedPixels = computeViewport(huge, { viewportWidth: 5000, viewportHeight: 5000, fit: 'none', dpr: 1 })
    expect(cappedPixels.pixelWidth * cappedPixels.pixelHeight).toBeLessThanOrEqual(MAX_CANVAS_PIXELS)
    expect(Math.max(cappedPixels.pixelWidth, cappedPixels.pixelHeight)).toBeLessThanOrEqual(MAX_CANVAS_SIDE)
  })
})

describe('spread layout and geometry', () => {
  it('keeps the cover alone, supports offset pairing, and places pages by direction', () => {
    const ltr = buildSpreads({ pageCount: 5, direction: 'ltr' })
    expect(ltr.spreads.map((spread) => spread.pages)).toEqual([[0], [1, 2], [3, 4]])
    expect(must(ltr.spreads[0]).placement).toEqual({ left: 0, right: null })
    expect(must(ltr.spreads[1]).placement).toEqual({ left: 1, right: 2 })
    expect(ltr.spreadOfPage).toEqual([0, 1, 1, 2, 2])

    const rtl = buildSpreads({ pageCount: 5, direction: 'rtl' })
    expect(rtl.spreads.map((spread) => spread.pages)).toEqual([[0], [1, 2], [3, 4]])
    expect(must(rtl.spreads[1]).placement).toEqual({ left: 2, right: 1 })
    expect(rtl.spreadOfPage).toEqual(ltr.spreadOfPage)

    const coverless = buildSpreads({ pageCount: 5, direction: 'rtl', pairing: 'offset' })
    expect(coverless.spreads.map((spread) => spread.pages)).toEqual([[0, 1], [2, 3], [4]])
    expect(must(coverless.spreads[0]).placement).toEqual({ left: 1, right: 0 })

    const override = buildSpreads({ pageCount: 4, direction: 'ltr', pairing: 'offset', coverOffset: 0 })
    expect(override.spreads.map((spread) => spread.pages)).toEqual([[0], [1, 2], [3]])
  })

  it('isolates wide pages and places every logical page exactly once', () => {
    const layout = buildSpreads({ pageCount: 6, direction: 'rtl', wide: [2] })
    expect(layout.spreads.map((spread) => spread.pages)).toEqual([[0], [1], [2], [3, 4], [5]])
    expect(must(layout.spreads[2]).placement).toEqual({ left: null, right: 2 })
    expect(layout.spreadOfPage).toEqual([0, 1, 2, 3, 3, 4])
    const flattened = layout.spreads.flatMap((spread) => spread.pages)
    expect([...flattened].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5])
    expect(new Set(flattened).size).toBe(6)
  })

  it('geometrically places LTR and RTL spreads with invertible transforms', () => {
    const pages = [
      intrinsicPageGeometry(0, [0, 0, 600, 900], 0),
      intrinsicPageGeometry(1, [0, 0, 600, 900], 0),
      intrinsicPageGeometry(2, [0, 0, 600, 900], 0),
    ]
    const request = { viewportWidth: 360, viewportHeight: 640, fit: 'page' as const, dpr: 1 }
    const ltrLayout = buildSpreads({ pageCount: 3, direction: 'ltr' })
    const rtlLayout = buildSpreads({ pageCount: 3, direction: 'rtl' })
    const ltrSpread = spreadGeometry(pages, must(ltrLayout.spreads[1]), 'ltr', request)
    const rtlSpread = spreadGeometry(pages, must(rtlLayout.spreads[1]), 'rtl', request)
    expect(ltrSpread.halves.map((half) => half.page)).toEqual([1, 2])
    expect(rtlSpread.halves.map((half) => half.page)).toEqual([1, 2])
    close(must(ltrSpread.halves[0]).x, 0) // page 1 fills the left half at its fit scale
    close(must(ltrSpread.halves[1]).x, 180)
    close(must(rtlSpread.halves[0]).x, 180) // first logical page sits right in RTL
    close(must(rtlSpread.halves[1]).x, 0)
    close(must(ltrSpread.halves[0]).width, 180)
    close(must(ltrSpread.halves[0]).height, 270)
    for (const half of [...ltrSpread.halves, ...rtlSpread.halves]) {
      expectMatrix(multiply(half.transform, invert(half.transform)), [1, 0, 0, 1, 0, 0], 1e-6)
      expect(half.x).toBeGreaterThanOrEqual(0)
      expect(half.x + half.width).toBeLessThanOrEqual(request.viewportWidth + 1e-9)
    }

    const single = spreadGeometry(pages, must(ltrLayout.spreads[0]), 'ltr', request)
    expect(single.halves).toHaveLength(1)
    close(must(single.halves[0]).x, 0)
    close(must(single.halves[0]).width, 360)
    close(must(single.halves[0]).height, 540)
  })
})

describe('provisional limits and policy helpers', () => {
  it('exposes G0/S0/S1 provisional defaults', () => {
    expect(WORKER_SLICE_BYTES).toBe(4 * MiB)
    expect(MAX_FILE_BYTES).toBe(512 * MiB)
    expect(PROVISIONAL_LIMITS.stagingHeadroomBytes).toBe(256 * MiB)
    expect(ADMISSION_FACTOR).toBe(1.25)
    expect(MAX_IN_FLIGHT_COMPOSITIONS).toBe(1)
    expect(LEASE_HEARTBEAT_MS).toBeGreaterThanOrEqual(2_000)
    expect(LEASE_HEARTBEAT_MS).toBeLessThanOrEqual(3_000)
    expect(LEASE_STALE_MS).toBe(10_000)
    expect(GC_STALE_TTL_MS).toBeGreaterThanOrEqual(30_000)
    expect(PDF_RANGE_MAX_REQUEST_BYTES).toBe(4 * MiB)
    expect(PDF_RANGE_MAX_IN_FLIGHT).toBe(8)
    expect(PDF_RANGE_CHUNK_BYTES).toBe(64 * 1024)
    expect(PDF_RANGE_TOTAL_BYTES_CAP).toBeGreaterThanOrEqual(MAX_FILE_BYTES)
    expect(MAX_CANVAS_SIDE).toBe(4096)
    expect(MAX_CANVAS_PIXELS).toBe(16_000_000)
    expect(MAX_DPR).toBe(3)
    expect(COMIC_ASSET_CACHE_BYTES).toBeGreaterThan(0)
    expect(MAX_METADATA_STRING_LENGTH).toBe(512)
    expect(MAX_METADATA_ARRAY_LENGTH).toBe(16)
  })

  it('resolves overrides without mutating defaults and rejects invalid values', () => {
    const resolved = resolveReaderLimits({ maxCanvasSide: 2048, pdfRangeMaxInFlight: 2 })
    expect(resolved.maxCanvasSide).toBe(2048)
    expect(resolved.pdfRangeMaxInFlight).toBe(2)
    expect(resolved.maxFileBytes).toBe(MAX_FILE_BYTES)
    expect(PROVISIONAL_LIMITS.maxCanvasSide).toBe(4096)
    expect(() => resolveReaderLimits({ maxFileBytes: 0 })).toThrow('invalid reader limit: maxFileBytes')
    expect(() => resolveReaderLimits({ maxFileBytes: Number.NaN })).toThrow('invalid reader limit')
  })

  it('computes staging headroom and admission with provisional policy', () => {
    expect(stagingHeadroomBytes(10 * GiB)).toBe(256 * MiB)
    expect(stagingHeadroomBytes(1 * GiB)).toBe(256 * MiB) // max(256 MiB, 10% of 1 GiB)
    const hugeQuota = 100 * GiB
    expect(stagingHeadroomBytes(hugeQuota)).toBe(256 * MiB)
    const tight = resolveReaderLimits({ stagingHeadroomBytes: 16 * MiB, stagingHeadroomLowQuotaThresholdBytes: 100 * MiB })
    expect(stagingHeadroomBytes(50 * MiB, tight)).toBe(16 * MiB)
    expect(stagingHeadroomBytes(0, tight)).toBe(16 * MiB)

    const quota = 10 * GiB
    const admitted = stagingAdmission({ fileBytes: 10 * MiB, quotaBytes: quota }, PROVISIONAL_LIMITS)
    expect(admitted.admitted).toBe(true)
    expect(admitted.requiredBytes).toBe(Math.ceil(1.25 * 10 * MiB + 256 * MiB))
    expect(admitted.freeBytes).toBe(quota)

    const refused = stagingAdmission({ fileBytes: 10 * GiB, quotaBytes: quota }, PROVISIONAL_LIMITS)
    expect(refused.admitted).toBe(false)

    const replacing = stagingAdmission(
      { fileBytes: 100 * MiB, oldCopyBytes: 100 * MiB, quotaBytes: 1 * GiB, usageBytes: 700 * MiB },
      PROVISIONAL_LIMITS,
    )
    expect(replacing.requiredBytes).toBe(Math.ceil(1.25 * 200 * MiB + 256 * MiB))
    expect(replacing.admitted).toBe(false)
  })
})

function must<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('Expected a non-null value')
  return value as T
}
