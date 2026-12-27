import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { DocumentManifest } from '@libellus/reader-engine/types'
import {
  IMAGE_SET_NOTICE_KEYS,
  comicErrorKey,
  comicFailureCode,
  comicFormatKeys,
  comicLibraryFraction,
  detectLocalFormat,
  imageSetNoticeKey,
  isComicLocalFormat,
} from '@/data/reader/comicFormat'
import {
  imageSetHandle,
  imageSetHandlesForSizes,
  imageSetNameOf,
  imageSetOpenInput,
  imageSetPageName,
  isIgnoredImageSetPath,
  parseImageSetHandle,
  sliceLocalBytes,
} from '@/data/reader/comicImageSet'
import {
  comicAssetPathGroup,
  comicAssets,
  comicChunkFileName,
  comicGroupForModule,
  comicRequiredPaths,
  isComicAssetName,
} from '../comic.assets'
import { buildComicManifest } from '../comic.build'
import { IMAGE_SET_ORDER_MESSAGE_KEYS } from '@/components/comics/imageSetOrder'

const enc = (text: string) => new TextEncoder().encode(text)
const bytes = (value: string | Uint8Array | number[]) =>
  typeof value === 'string' ? enc(value) : value instanceof Uint8Array ? value : new Uint8Array(value)
const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')

function fakeManifest(handles: readonly string[]): DocumentManifest {
  return {
    version: 1,
    format: 'images',
    orderVersion: 1,
    pageCount: handles.length,
    pages: handles.map((handle, ordinal) => ({ ordinal, handle, width: 2, height: 3, intrinsicRotation: 0 })),
    hints: { coverPage: 0, pairing: 'cover' },
    metadata: {},
  }
}

function frameForImages(manifest: DocumentManifest): Uint8Array {
  // Same framing F2 exposes (`imageSetOrderFrame`), reimplemented here only for the pure replay test.
  const magic = enc('libellus.image-set.order.v1\0')
  const parts: Uint8Array[] = [magic]
  const u32 = (value: number) => bytes([(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255])
  parts.push(u32(manifest.orderVersion), u32(manifest.pageCount))
  for (const page of manifest.pages) {
    const handle = enc(page.handle!)
    parts.push(u32(handle.length), handle)
  }
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

const flat = (node: Record<string, unknown>, prefix = ''): Record<string, string> =>
  Object.assign(
    {},
    ...Object.entries(node).map(([key, value]) =>
      typeof value === 'object' && value !== null
        ? flat(value as Record<string, unknown>, `${prefix}${key}.`)
        : { [`${prefix}${key}`]: String(value) },
    ),
  )
const locales = (name: string) =>
  JSON.parse(readFileSync(new URL(`../i18n/locales/${name}.json`, import.meta.url), 'utf8')) as Record<string, unknown>

describe('local format dispatch (I2)', () => {
  it('detects PDF, CBZ and loose images without confusing EPUB', () => {
    expect(detectLocalFormat({ header: bytes('%PDF-1.7\n') })).toBe('pdf')
    expect(detectLocalFormat({ header: bytes('PK\x03\x04'), name: 'book.cbz' })).toBe('cbz')
    expect(detectLocalFormat({ header: bytes('PK\x03\x04'), name: 'book.zip' })).toBe('cbz')
    expect(detectLocalFormat({ header: bytes('PK\x03\x04'), name: 'book.epub' })).toBe('epub')
    expect(detectLocalFormat({ header: bytes('PK\x03\x04'), zipKind: 'epub', name: 'volume.cbz' })).toBe('epub')
    expect(detectLocalFormat({ header: bytes('PK\x03\x04'), zipKind: 'cbz', name: 'volume.bin' })).toBe('cbz')
    // Keeps the historical unknown-ZIP EPUB attempt for a name with no format hint.
    expect(detectLocalFormat({ header: bytes('PK\x03\x04'), name: 'book.bin' })).toBe('epub')
    expect(detectLocalFormat({ header: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]) })).toBe('images')
    expect(detectLocalFormat({ header: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) })).toBe('images')
    expect(detectLocalFormat({ name: 'page.webp', mime: 'image/webp' })).toBe('images')
    expect(detectLocalFormat({ name: 'volume.cbz' })).toBe('cbz')
    expect(detectLocalFormat({ name: 'volume.cbz', mime: 'application/vnd.comicbook+zip' })).toBe('cbz')
    expect(detectLocalFormat({ name: 'cover.jpg', mime: 'image/jpeg' })).toBe('images')
    expect(detectLocalFormat({ header: bytes('%PDF-1.4'), name: 'misnamed.epub', mime: 'application/epub+zip' })).toBe('pdf')
    expect(detectLocalFormat({ header: bytes('hello, not a comic') })).toBeNull()
  })

  it('maps copy display keys without guessing the format', () => {
    expect(comicFormatKeys('pdf')).toEqual({ name: 'ebooks.pdfName', untitled: 'ebooks.pdfUntitled', line: 'bookEbook.pdfLine', missing: 'bookEbook.pdfMissing' })
    expect(comicFormatKeys('cbz').line).toBe('bookEbook.cbzLine')
    expect(comicFormatKeys('images').name).toBe('ebooks.imagesName')
    expect(['pdf', 'cbz', 'images'].every(isComicLocalFormat)).toBe(true)
    expect(isComicLocalFormat('epub')).toBe(false)
  })

  it('keeps approximate Library progress helpers neutral to format', () => {
    expect(comicLibraryFraction({ page: 3 }, 6)).toBe(0.5)
    expect(comicLibraryFraction({ percent: 40 }, null)).toBe(0.4)
    expect(comicLibraryFraction(null, 6)).toBe(0)
  })
})

describe('image-set local copy layout (opaque handles, order frame, digest)', () => {
  const pageA = bytes('PNG-A')
  const pageB = bytes('PNG-BB')
  const pageC = bytes('PNG-CCC')

  it('frames ordered handles with page-relative offsets and reopens the exact bytes', async () => {
    const sizes = [pageA.length, pageB.length, pageC.length]
    const layout = imageSetHandlesForSizes(sizes)
    expect(layout.offsets).toEqual([0, pageA.length, pageA.length + pageB.length])
    expect(layout.totalBytes).toBe(sizes.reduce((a, b) => a + b, 0))
    expect(layout.handles.map(parseImageSetHandle)).toEqual([
      { ordinal: 0, offset: 0, size: pageA.length },
      { ordinal: 1, offset: pageA.length, size: pageB.length },
      { ordinal: 2, offset: pageA.length + pageB.length, size: pageC.length },
    ])
    expect(parseImageSetHandle('not-a-handle')).toBeNull()
    expect(parseImageSetHandle(imageSetHandle(0, 0, 1))).toEqual({ ordinal: 0, offset: 0, size: 1 })

    const manifest = fakeManifest(layout.handles)
    const frame = frameForImages(manifest)
    const stored = concat(frame, pageA, pageB, pageC)
    const base = { size: stored.length, slice: (start: number, end: number) => Promise.resolve(stored.slice(start, end)) }
    const input = imageSetOpenInput(manifest, base, frame.length)
    expect(input.kind).toBe('image-set')
    expect(input.images.map((image) => image.handle)).toEqual(layout.handles)
    expect(input.images.map((image) => image.nameHint)).toEqual([0, 1, 2].map(imageSetPageName))
    const read = async (index: number) => {
      const item = input.images[index]!
      return item.bytes.slice(0, item.bytes.size)
    }
    expect(await read(0)).toEqual(pageA)
    expect(await read(1)).toEqual(pageB)
    expect(await read(2)).toEqual(pageC)
  })

  it('changes the stored digest when the explicit order changes', () => {
    const layout = imageSetHandlesForSizes([pageA.length, pageB.length])
    const forward = frameForImages(fakeManifest(layout.handles))
    const reversedHandles = [...imageSetHandlesForSizes([pageB.length, pageA.length]).handles].reverse()
    // Re-frame the same page order with new offsets/handles: a reversed commit has different handles and bytes.
    const reversedManifest = fakeManifest(reversedHandles)
    const reversedFrame = frameForImages(reversedManifest)
    const forwardBlob = concat(forward, pageA, pageB)
    const reversedBlob = concat(reversedFrame, pageB, pageA)
    expect(sha(forwardBlob)).not.toBe(sha(reversedBlob))
  })

  it('refuses a manifest whose handles do not match the stored object', () => {
    const layout = imageSetHandlesForSizes([pageA.length])
    const base = { size: 1, slice: () => Promise.resolve(new Uint8Array()) }
    expect(() => imageSetOpenInput(fakeManifest([imageSetHandle(0, 4, pageA.length)]), base, 20)).toThrow(RangeError)
    expect(() => imageSetOpenInput(fakeManifest([imageSetHandle(1, 0, pageA.length)]), base, 20)).toThrow(RangeError)
    expect(() => imageSetOpenInput(fakeManifest([imageSetHandle(0, 0, pageA.length)]), base, 20)).toThrow(RangeError)
  })

  it('slices one image out of the staged object with bounded range checks', async () => {
    const stored = bytes('0123456789')
    const base = { size: stored.length, slice: (start: number, end: number) => Promise.resolve(stored.slice(start, end)) }
    const slice = sliceLocalBytes(base, 2, 4)
    expect(slice.size).toBe(4)
    expect(Array.from(await slice.slice(1, 3))).toEqual(Array.from(bytes('34')))
    await expect(slice.slice(0, 5)).rejects.toMatchObject({ code: 'bad_range' })
  })

  it('ignores junk/sidecars and keeps relative folder paths as local names', () => {
    expect(isIgnoredImageSetPath('.DS_Store')).toBe(true)
    expect(isIgnoredImageSetPath('__MACOSX/01.png')).toBe(true)
    expect(isIgnoredImageSetPath('folder/.hidden/01.png')).toBe(true)
    expect(isIgnoredImageSetPath('folder/ComicInfo.xml')).toBe(true)
    expect(isIgnoredImageSetPath('folder/notes.txt')).toBe(true)
    expect(isIgnoredImageSetPath('folder/01.png')).toBe(false)
    expect(isIgnoredImageSetPath('folder/02.webp')).toBe(false)
    expect(imageSetNameOf({ name: '01.png' })).toBe('01.png')
    expect(imageSetNameOf({ name: '01.png', webkitRelativePath: 'Volume 1/01.png' })).toBe('Volume 1/01.png')
  })
})

describe('image-set error notice keys (F2 mapping + locale lock)', () => {
  it('maps too_large to strip/total/too-many and keeps other codes safe', () => {
    expect(imageSetNoticeKey('too_large', { count: 1, totalBytes: 33, maxImages: 4096, maxTotalBytes: 512 * 1024 * 1024 })).toBe(
      IMAGE_SET_NOTICE_KEYS.stripTooLarge,
    )
    expect(imageSetNoticeKey('too_large', { count: 2, totalBytes: 600, maxImages: 4096, maxTotalBytes: 512 })).toBe(
      IMAGE_SET_NOTICE_KEYS.totalTooLarge,
    )
    expect(imageSetNoticeKey('too_large', { count: 5000, totalBytes: 33, maxImages: 4096, maxTotalBytes: 512 })).toBe(
      IMAGE_SET_NOTICE_KEYS.tooMany,
    )
    expect(imageSetNoticeKey('conflict')).toBe(IMAGE_SET_NOTICE_KEYS.duplicate)
    expect(imageSetNoticeKey('unsupported')).toBe(IMAGE_SET_NOTICE_KEYS.unsupported)
    expect(imageSetNoticeKey('corrupt')).toBe(IMAGE_SET_NOTICE_KEYS.corrupt)
    expect(imageSetNoticeKey('canceled')).toBe(IMAGE_SET_NOTICE_KEYS.canceled)
    expect(imageSetNoticeKey('unavailable')).toBe(IMAGE_SET_NOTICE_KEYS.unavailable)
    expect(imageSetNoticeKey('missing_assets')).toBe('comics.error.missing_assets')
  })

  it('declares every F2 order/error key and every new copy key in en and de', () => {
    for (const locale of ['en', 'de']) {
      const keys = flat(locales(locale))
      for (const key of Object.values(IMAGE_SET_ORDER_MESSAGE_KEYS)) {
        expect(keys[key], `${locale}: ${key}`).toBeTypeOf('string')
        expect(keys[key]!.length, `${locale}: ${key}`).toBeGreaterThan(0)
      }
      for (const key of Object.values(IMAGE_SET_NOTICE_KEYS)) expect(keys[key], `${locale}: ${key}`).toBeTypeOf('string')
      for (const key of [
        'ebooks.cbzName',
        'ebooks.cbzUntitled',
        'ebooks.imagesName',
        'ebooks.imagesUntitled',
        'bookEbook.cbzLine',
        'bookEbook.cbzMissing',
        'bookEbook.imagesLine',
        'bookEbook.imagesMissing',
        'bookEbook.comicMissingHint',
        'bookEbook.approxProgress',
        'bookEbook.approxTitle',
        'bookEbook.approxText',
        'bookEbook.approxJump',
        'bookEbook.approxStart',
        'bookOptions.addImageSet',
        'bookOptions.replaceImageSet',
        'bookOptions.addImageFolder',
        'bookOptions.replaceImageFolder',
        'bookOptions.formatHelp',
        'bookOptions.limitsHelp',
        'comics.imageSet.title',
        'comics.imageSet.confirm',
        'comics.imageSet.busy',
        'comics.imageSet.cancel',
      ]) {
        expect(keys[key], `${locale}: ${key}`).toBeTypeOf('string')
      }
    }
  })
})

describe('safe comic failure codes (L2)', () => {
  it('whitelists stable ReaderError/ComicAssetsError codes and defaults unknown/raw values to unavailable', () => {
    const code = (value: string) => Object.assign(new Error('raw parser detail /private/path'), { name: 'ReaderError', code: value })
    const state = (value: string) => Object.assign(new Error('raw asset detail'), { name: 'ComicAssetsError', state: value })
    const allowed = [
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
      'conflict',
      'storage_unavailable',
      'cold_offline',
      'missing_assets',
      'missing_copy',
      'update_required',
    ]
    const en = JSON.parse(readFileSync(new URL('../i18n/locales/en.json', import.meta.url), 'utf8')) as { comics: { error: Record<string, string> } }
    for (const value of allowed) {
      expect(comicFailureCode(code(value)), value).toBe(value)
      expect(comicFailureCode(state(value)), value).toBe(value)
      expect(en.comics.error[value], value).toBeTypeOf('string')
    }
    // Readiness-only `ready` and raw/unknown names/codes never reach the locale key.
    expect(comicFailureCode(state('ready'))).toBe('unavailable')
    expect(comicFailureCode({ name: 'ComicAssetsError', state: 'raw-key' })).toBe('unavailable')
    expect(comicFailureCode({ code: 'ENOENT', message: 'secret /private/path' })).toBe('unavailable')
    expect(comicFailureCode(new Error('raw parser detail'))).toBe('unavailable')
    expect(comicFailureCode({ code: '<script>' })).toBe('unavailable')
    expect(comicFailureCode(null)).toBe('unavailable')
    expect(comicErrorKey(comicFailureCode({ code: 'raw-key' }))).toBe('comics.error.unavailable')
  })
})

describe('comic asset group registration for CBZ and images (B1/I2)', () => {
  it('maps shared raster/ZIP code and format modules to bounded groups', () => {
    expect(comicGroupForModule('/repo/web/packages/reader-engine/src/formats/pdf/adapter.ts')).toBe('pdf')
    expect(comicGroupForModule('/repo/web/packages/reader-engine/src/formats/cbz/adapter.ts')).toBe('cbz')
    expect(comicGroupForModule('/repo/web/packages/reader-engine/src/formats/images/adapter.ts')).toBe('images')
    expect(comicGroupForModule('/repo/web/packages/reader-engine/src/formats/zip/resource.ts')).toBe('shared')
    expect(comicGroupForModule('/repo/web/packages/reader-engine/src/formats/raster/decode.ts')).toBe('shared')
    expect(comicChunkFileName('/repo/web/packages/reader-engine/src/formats/cbz/index.ts')).toBe('_nuxt/comic-cbz.[hash].js')
    expect(comicChunkFileName('/repo/web/packages/reader-engine/src/formats/images/index.ts')).toBe('_nuxt/comic-images.[hash].js')
    expect(comicChunkFileName('/repo/web/packages/reader-engine/src/formats/zip/index.ts')).toBe('_nuxt/comic-shared.[hash].js')
  })

  it('requires shared + the format group and excludes other formats and PDF helpers', () => {
    const files = [
      { path: '/_nuxt/comic-shared.A.js', group: 'shared' as const, kind: 'code' as const, bytes: 10 },
      { path: '/_nuxt/comic-cbz.B.js', group: 'cbz' as const, kind: 'code' as const, bytes: 10 },
      { path: '/_nuxt/comic-images.C.js', group: 'images' as const, kind: 'code' as const, bytes: 10 },
      { path: '/pdfjs/cmaps/UniJIS.bcmap', group: 'pdf' as const, kind: 'cmap' as const, bytes: 10 },
    ]
    const manifest = buildComicManifest({ buildId: 'build', pdfHelperRevision: 'helpers', files })
    expect(comicRequiredPaths(manifest, 'cbz')).toEqual(['/_nuxt/comic-shared.A.js', '/_nuxt/comic-cbz.B.js'])
    expect(comicRequiredPaths(manifest, 'images')).toEqual(['/_nuxt/comic-shared.A.js', '/_nuxt/comic-images.C.js'])
    expect(comicRequiredPaths(manifest, 'pdf')).toEqual(['/_nuxt/comic-shared.A.js', '/pdfjs/cmaps/UniJIS.bcmap'])
    expect(isComicAssetName('/_nuxt/comic-cbz.B.js')).toBe(true)
    expect(isComicAssetName('/_nuxt/comic-images.C.js')).toBe(true)
    expect(isComicAssetName('/_nuxt/comic-shared.A.js')).toBe(true)
    expect(comicAssetPathGroup('/_nuxt/comic-cbz.B.js')).toBe('cbz')
    expect(comicAssetPathGroup('/_nuxt/comic-images.C.js')).toBe('images')
    expect(comicAssets().globIgnores).toContain('**/comic-*.js')
    expect(comicAssets().globIgnores).toContain('**/pdfjs/**')
  })
})
