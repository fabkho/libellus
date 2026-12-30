import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  comicErrorKey,
  comicFailureCode,
  comicFormatKeys,
  comicLibraryFraction,
  detectLocalFormat,
  isComicLocalFormat,
} from '@/data/reader/comicFormat'
import {
  COMIC_FORMATS,
  COMIC_GROUPS,
  comicAssetPathGroup,
  comicAssets,
  comicChunkFileName,
  comicGroupForModule,
  comicRequiredPaths,
  isComicAssetName,
} from '../comic.assets'
import { buildComicManifest } from '../comic.build'

const enc = (text: string) => new TextEncoder().encode(text)
const bytes = (value: string | Uint8Array | number[]) =>
  typeof value === 'string' ? enc(value) : value instanceof Uint8Array ? value : new Uint8Array(value)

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
  it('accepts EPUB and unencrypted PDF and refuses the deferred formats', () => {
    expect(detectLocalFormat({ header: bytes('%PDF-1.7\n') })).toBe('pdf')
    expect(detectLocalFormat({ header: bytes('PK\x03\x04'), name: 'book.epub' })).toBe('epub')
    expect(detectLocalFormat({ header: bytes('PK\x03\x04'), name: 'book.bin' })).toBe('epub')
    expect(detectLocalFormat({ header: bytes('%PDF-1.4'), name: 'misnamed.epub', mime: 'application/epub+zip' })).toBe('pdf')
    expect(detectLocalFormat({ header: bytes('hello, not a comic') })).toBeNull()
    expect(detectLocalFormat({ name: 'volume.cbz' })).toBeNull()
    expect(detectLocalFormat({ name: 'volume.cbz', mime: 'application/vnd.comicbook+zip' })).toBeNull()
    expect(detectLocalFormat({ name: 'volume.zip', mime: 'application/zip' })).toBeNull()
    expect(detectLocalFormat({ header: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), name: 'cover.jpg', mime: 'image/jpeg' })).toBeNull()
    expect(detectLocalFormat({ header: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) })).toBeNull()
    expect(detectLocalFormat({ name: 'page.webp', mime: 'image/webp' })).toBeNull()
  })

  it('maps copy display keys for PDF only', () => {
    expect(comicFormatKeys('pdf')).toEqual({ name: 'ebooks.pdfName', untitled: 'ebooks.pdfUntitled', line: 'bookEbook.pdfLine', missing: 'bookEbook.pdfMissing' })
    expect(isComicLocalFormat('pdf')).toBe(true)
    expect(isComicLocalFormat('epub')).toBe(false)
    expect(isComicLocalFormat('cbz')).toBe(false)
    expect(isComicLocalFormat('images')).toBe(false)
  })

  it('keeps approximate Library progress helpers neutral to format', () => {
    expect(comicLibraryFraction({ page: 3 }, 6)).toBe(0.5)
    expect(comicLibraryFraction({ percent: 40 }, null)).toBe(0.4)
    expect(comicLibraryFraction(null, 6)).toBe(0)
  })
})

describe('locale surface for the shipped EPUB + PDF product', () => {
  it('declares the current copy keys in en and de and has no removed CBZ/image-set/prepare-offline keys', () => {
    const removed = [
      'ebooks.cbzName',
      'ebooks.cbzUntitled',
      'ebooks.imagesName',
      'ebooks.imagesUntitled',
      'bookEbook.cbzLine',
      'bookEbook.cbzMissing',
      'bookEbook.imagesLine',
      'bookEbook.imagesMissing',
      'bookOptions.prepareOffline',
      'bookOptions.preparingOffline',
      'bookOptions.offlineFailed',
      'bookOptions.addImageSet',
      'bookOptions.replaceImageSet',
      'bookOptions.addImageFolder',
      'bookOptions.replaceImageFolder',
      'bookOptions.formatHelp',
      'bookOptions.limitsHelp',
      'comics.loading',
      'comics.imageSet.title',
      'comics.imageSet.confirm',
      'comics.imageSet.busy',
      'comics.imageSet.cancel',
    ]
    for (const locale of ['en', 'de']) {
      const keys = flat(locales(locale))
      for (const key of [
        'ebooks.pdfName',
        'ebooks.pdfUntitled',
        'ebooks.error.not_epub',
        'bookEbook.pdfLine',
        'bookEbook.pdfMissing',
        'bookEbook.comicMissingHint',
        'bookEbook.approxProgress',
        'bookEbook.approxTitle',
        'bookEbook.approxText',
        'bookEbook.approxJump',
        'bookEbook.approxStart',
        'bookOptions.addEbook',
        'bookOptions.replaceEbook',
        'bookOptions.unlinkEbook',
        'comics.preparing',
      ]) {
        expect(keys[key], `${locale}: ${key}`).toBeTypeOf('string')
        expect((keys[key] ?? '').length, `${locale}: ${key}`).toBeGreaterThan(0)
      }
      for (const key of removed) expect(keys[key], `${locale}: ${key} is removed`).toBeUndefined()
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

describe('comic asset group registration for the shipped PDF-only build', () => {
  it('keeps only shared + pdf groups and maps only the PDF format modules', () => {
    expect(COMIC_FORMATS).toEqual(['pdf'])
    expect(COMIC_GROUPS).toEqual(['shared', 'pdf'])
    expect(comicGroupForModule('/repo/web/packages/reader-engine/src/formats/pdf/adapter.ts')).toBe('pdf')
    expect(comicGroupForModule('/repo/web/packages/reader-engine/src/formats/cbz/adapter.ts')).toBeNull()
    expect(comicGroupForModule('/repo/web/packages/reader-engine/src/formats/images/adapter.ts')).toBeNull()
    expect(comicGroupForModule('/repo/web/packages/reader-engine/src/formats/zip/resource.ts')).toBeNull()
    expect(comicGroupForModule('/repo/web/packages/reader-engine/src/formats/raster/decode.ts')).toBeNull()
    expect(comicChunkFileName('/repo/web/packages/reader-engine/src/formats/pdf/index.ts')).toBe('_nuxt/comic-pdf.[hash].js')
    expect(comicChunkFileName('/repo/web/packages/reader-engine/src/formats/cbz/index.ts')).toBeNull()
    expect(comicChunkFileName('/repo/web/packages/reader-engine/src/formats/images/index.ts')).toBeNull()
    expect(comicChunkFileName('/repo/web/packages/reader-engine/src/formats/zip/index.ts')).toBeNull()
  })

  it('requires shared + pdf and excludes PDF helpers from the code closure', () => {
    const files = [
      { path: '/_nuxt/comic-shared.A.js', group: 'shared' as const, kind: 'code' as const, bytes: 10 },
      { path: '/_nuxt/comic-pdf.B.js', group: 'pdf' as const, kind: 'code' as const, bytes: 10 },
      { path: '/pdfjs/cmaps/UniJIS.bcmap', group: 'pdf' as const, kind: 'cmap' as const, bytes: 10 },
    ]
    const manifest = buildComicManifest({ buildId: 'build', pdfHelperRevision: 'helpers', files })
    expect(comicRequiredPaths(manifest, 'pdf')).toEqual(['/_nuxt/comic-shared.A.js', '/_nuxt/comic-pdf.B.js', '/pdfjs/cmaps/UniJIS.bcmap'])
    expect(isComicAssetName('/_nuxt/comic-pdf.B.js')).toBe(true)
    expect(isComicAssetName('/_nuxt/comic-shared.A.js')).toBe(true)
    expect(isComicAssetName('/_nuxt/comic-cbz.B.js')).toBe(false)
    expect(isComicAssetName('/_nuxt/comic-images.C.js')).toBe(false)
    expect(comicAssetPathGroup('/_nuxt/comic-pdf.B.js')).toBe('pdf')
    expect(comicAssetPathGroup('/_nuxt/comic-shared.A.js')).toBe('shared')
    expect(comicAssetPathGroup('/_nuxt/comic-cbz.B.js')).toBeNull()
    expect(comicAssetPathGroup('/_nuxt/comic-images.C.js')).toBeNull()
    expect(comicAssets().globIgnores).toContain('**/comic-*.js')
    expect(comicAssets().globIgnores).toContain('**/pdfjs/**')
  })
})
