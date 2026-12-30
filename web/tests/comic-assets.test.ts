import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  COMIC_ASSET_CACHE_LIMIT_BYTES,
  COMIC_MANIFEST_MARKER,
  COMIC_PDF_TEXT_CSS_PATH,
} from '../comic.assets'
import {
  comicAssetLocations,
  comicAssetMimeAllowed,
  comicAssetPathGroup,
  comicAssetRuntimeCaching,
  comicAssets,
  comicChunkFileName,
  comicGroupCacheName,
  comicGroupForModule,
  isComicAssetName,
  isComicImplementationModule,
  parseComicManifest,
  staleComicCacheNames,
  verifyComicAssetResponse,
  type ComicAssetFile,
} from '../comic.assets'
import { buildComicManifest, chunkCarriesComicManifest, collectComicManifest, comicManifestChunkHash, readComicHelpers, validateComicOutput, type ComicHelperSet } from '../comic.build'
import {
  ComicAssetsError,
  comicAssetMap,
  comicManifestBuildMismatch,
  comicPdfTextCssUrl,
  createComicPrefetcher,
  loadComicFormat,
  missingComicAssets,
  readComicReadiness,
  warmComicAssets,
} from '@/utils/comicChunks'
import { cachedComicReadiness, comicLoaderFailureState } from '@/data/reader/offlineReadiness'

function need<T>(value: T | null | undefined, label = 'value'): NonNullable<T> {
  if (value == null) throw new Error(`${label} is missing`)
  return value as NonNullable<T>
}

const enc = (text: string) => new TextEncoder().encode(text)
const bytes = (value: Uint8Array | number[]) => new Uint8Array(value)

function fact(path: string, group: ComicAssetFile['group'], kind: ComicAssetFile['kind'], body: string | Uint8Array) {
  const data = typeof body === 'string' ? enc(body) : body
  return { path, group, kind, bytes: data.length } satisfies ComicAssetFile
}

const JS = 'export const ready = true\n'
const WORKER = 'export const worker = 1\n'
const CSS = '.textLayer { position: absolute; }\n'
const CMAP = bytes([0x02, 0xe0, 0x52, 0x01, 0x02, 0x03])
const WASM = bytes([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00])
const TTF = bytes([0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00])

function fixtureFiles(): ComicAssetFile[] {
  return [
    fact('/_nuxt/comic-shared.Ab12_3-d.js', 'shared', 'code', JS),
    fact('/_nuxt/comic-pdf.Cd34_5-f.js', 'pdf', 'code', JS),
    fact('/_nuxt/comic-pdf-worker-Ef56_7-g.js', 'pdf', 'worker', WORKER),
    fact('/pdfjs/comic-pdf-text.css', 'pdf', 'style', CSS),
    fact('/pdfjs/cmaps/UniJIS-UTF16-H.bcmap', 'pdf', 'cmap', CMAP),
    fact('/pdfjs/standard_fonts/FoxitFixed.pfb', 'pdf', 'font', bytes([0x01, 0x00, 0x04, 0x02])),
    fact('/pdfjs/iccs/CGATS001Compat-v2-micro.icc', 'pdf', 'icc', bytes([0x00, 0x00, 0x21, 0x10, 0x41, 0x44, 0x42, 0x45])),
    fact('/pdfjs/wasm/jbig2.wasm', 'pdf', 'wasm', WASM),
    fact('/pdfjs/standard_fonts/LiberationSans-Regular.ttf', 'pdf', 'font', TTF),
  ]
}

const fixtureManifest = (buildId = 'build-1', helper = 'helpers-1') =>
  buildComicManifest({ buildId, pdfHelperRevision: helper, files: fixtureFiles() })

function fakeResponse(body: string | Uint8Array, type: string, init: { status?: number; url?: string } = {}) {
  const response = new Response(typeof body === 'string' ? body : body.slice().buffer, {
    status: init.status ?? 200,
    headers: { 'content-type': type },
  })
  if (init.url) Object.defineProperty(response, 'url', { value: init.url })
  return response
}

class FakeCache {
  entries = new Map<string, Response>()
  async match(url: string | Request) {
    const key = String(url instanceof Request ? url.url : url)
    const response = this.entries.get(key)
    return response ? response.clone() : undefined
  }
  async put(url: string | Request, response: Response) {
    const key = String(url instanceof Request ? url.url : url)
    this.entries.set(key, response.clone())
  }
  async delete(url: string | Request) {
    return this.entries.delete(String(url instanceof Request ? url.url : url))
  }
}
class FakeCaches {
  caches = new Map<string, FakeCache>()
  async open(name: string) {
    let cache = this.caches.get(name)
    if (!cache) {
      cache = new FakeCache()
      this.caches.set(name, cache)
    }
    return cache
  }
  async keys() {
    return [...this.caches.keys()]
  }
  async delete(name: string) {
    return this.caches.delete(name)
  }
}

const responses = new Map<string, () => Response>([
  ['/_nuxt/comic-shared.Ab12_3-d.js', () => fakeResponse(JS, 'text/javascript')],
  ['/_nuxt/comic-pdf.Cd34_5-f.js', () => fakeResponse(JS, 'text/javascript')],
  ['/_nuxt/comic-pdf-worker-Ef56_7-g.js', () => fakeResponse(WORKER, 'text/javascript')],
  ['/pdfjs/comic-pdf-text.css', () => fakeResponse(CSS, 'text/css')],
  ['/pdfjs/cmaps/UniJIS-16-H.bcmap', () => fakeResponse(CMAP, 'application/octet-stream')],
  ['/pdfjs/cmaps/UniJIS-UTF16-H.bcmap', () => fakeResponse(CMAP, 'application/octet-stream')],
  ['/pdfjs/standard_fonts/FoxitFixed.pfb', () => fakeResponse(bytes([0x01, 0x00, 0x04, 0x02]), 'application/octet-stream')],
  ['/pdfjs/iccs/CGATS001Compat-v2-micro.icc', () => fakeResponse(bytes([0x00, 0x00, 0x21, 0x10, 0x41, 0x44, 0x42, 0x45]), 'application/octet-stream')],
  ['/pdfjs/wasm/jbig2.wasm', () => fakeResponse(WASM, 'application/wasm')],
  ['/pdfjs/standard_fonts/LiberationSans-Regular.ttf', () => fakeResponse(TTF, 'font/ttf')],
])

function mockFetch(overrides: Record<string, () => Response> = {}) {
  const asked: string[] = []
  const fetcher = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input))
    asked.push(url.pathname)
    const make = overrides[url.pathname] ?? responses.get(url.pathname)
    if (!make) return new Response('missing', { status: 404, headers: { 'content-type': 'text/html' } })
    return make()
  }) as unknown as typeof fetch
  return { fetcher, asked }
}

describe('comic assets configuration and naming', () => {
  it('excludes comic code, workers and the PDF.js helper tree from precache', () => {
    expect(comicAssets().globIgnores).toEqual(['**/comic-*.js', '**/comic-*.css', '**/pdfjs/**'])
    for (const path of ['_nuxt/comic-pdf.Ab12_3-d.js', '_nuxt/comic-pdf-worker-Ab12_3-d.js', 'pdfjs/cmaps/X.bcmap', 'pdfjs/comic-pdf-text.css']) {
      expect(isComicAssetName(path), path).toBe(true)
    }
    expect(isComicAssetName('_nuxt/ebook-reader.Ab12_3-d.js')).toBe(false)
    expect(isComicAssetName('_nuxt/worker-Ab12_3-d.js')).toBe(false)
  })

  it('names package/PDF.js chunks comic-<format>, shared components comic-shared, and leaves workers naturally named', () => {
    expect(comicGroupForModule('/repo/web/packages/reader-engine/src/formats/pdf/index.ts')).toBe('pdf')
    expect(comicGroupForModule('/repo/web/packages/reader-engine/src/formats/cbz/index.ts')).toBeNull()
    expect(comicGroupForModule('/repo/web/packages/reader-engine/src/formats/images/index.ts')).toBeNull()
    expect(comicGroupForModule('/repo/web/packages/reader-engine/src/formats/zip/index.ts')).toBeNull()
    expect(comicGroupForModule('/repo/web/packages/reader-engine/src/formats/raster/index.ts')).toBeNull()
    expect(comicGroupForModule('/repo/web/node_modules/.pnpm/pdfjs-dist@6.5.438/node_modules/pdfjs-dist/build/pdf.mjs')).toBe('pdf')
    expect(comicGroupForModule('/repo/web/app/components/comics/ComicReader.vue')).toBe('shared')
    expect(comicGroupForModule('/repo/web/packages/reader-engine/src/geometry.ts')).toBeNull()
    expect(comicChunkFileName('/repo/web/packages/reader-engine/src/formats/pdf/index.ts')).toBe('_nuxt/comic-pdf.[hash].js')
    expect(comicChunkFileName('/repo/web/app/components/comics/ComicReader.vue')).toBe('_nuxt/comic-shared.[hash].js')
    expect(comicChunkFileName('/repo/web/packages/reader-engine/src/geometry.ts')).toBeNull()
    expect(isComicImplementationModule('/repo/web/packages/reader-engine/src/formats/pdf/index.ts')).toBe(true)
    expect(isComicImplementationModule('/repo/web/packages/reader-engine/src/geometry.ts')).toBe(false)
    expect(isComicImplementationModule('/repo/web/app/utils/comicChunks.ts')).toBe(true)
  })

  it('maps emitted paths to groups', () => {
    expect(comicAssetPathGroup('/_nuxt/comic-pdf-worker-Ef56_7-g.js')).toBe('pdf')
    expect(comicAssetPathGroup('/_nuxt/comic-cbz.Gh78_9-i.js')).toBeNull()
    expect(comicAssetPathGroup('/_nuxt/comic-images.Gh78_9-i.js')).toBeNull()
    expect(comicAssetPathGroup('/_nuxt/comic-shared.Ab12_3-d.js')).toBe('shared')
    expect(comicAssetPathGroup(COMIC_PDF_TEXT_CSS_PATH)).toBe('pdf')
    expect(comicAssetPathGroup('/_nuxt/worker-Ab12_3-d.js')).toBeNull()
  })

  it('builds deterministic group revisions/cache names and validates the cache budget', () => {
    const a = fixtureManifest()
    const b = fixtureManifest()
    expect(a.groups.pdf.cacheName).toBe(b.groups.pdf.cacheName)
    expect(a.groups.pdf.cacheName).toBe(comicGroupCacheName('pdf', a.groups.pdf.revision))
    expect(a.groups.pdf.cacheName).not.toBe(fixtureManifest('build-2').groups.pdf.cacheName)
    expect(a.groups.pdf.cacheName).not.toBe(fixtureManifest('build-1', 'helpers-2').groups.pdf.cacheName)
    expect(a.groups.pdf.files).toContain('/pdfjs/wasm/jbig2.wasm')
    expect(a.groups.pdf.bytes).toBeLessThanOrEqual(COMIC_ASSET_CACHE_LIMIT_BYTES)
    expect(() => buildComicManifest({
      buildId: 'b',
      pdfHelperRevision: 'h',
      files: [fact('/pdfjs/wasm/jbig2.wasm', 'pdf', 'wasm', new Uint8Array(COMIC_ASSET_CACHE_LIMIT_BYTES + 1))],
    })).toThrow(/cache budget/)
  })
})

describe('build wiring', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

  it('pins the dev PDF.js prebundles, excludes comic assets from precache, and never overrides global worker filenames', () => {
    const config = read('../nuxt.config.ts')
    expect(config).toContain("'pdfjs-dist'")
    expect(config).toContain("'pdfjs-dist/build/pdf.worker.mjs'")
    expect(config).toContain('comicAssets().globIgnores')
    expect(config).toContain('comicChunkFileName(chunk.facadeModuleId)')
    expect(config).not.toMatch(/\bworker:\s*\{[^}]*entryFileNames/s)
  })
})

describe('comic manifest parsing and cache routes', () => {
  it('parses only build-injected valid manifests, not markers or malformed JSON', () => {
    expect(parseComicManifest(COMIC_MANIFEST_MARKER)).toBeNull()
    expect(parseComicManifest('{}')).toBeNull()
    expect(parseComicManifest('not json')).toBeNull()
    const manifest = fixtureManifest()
    expect(parseComicManifest(JSON.stringify(manifest))).toEqual(manifest)
    expect(parseComicManifest(JSON.stringify({ ...manifest, groups: { ...manifest.groups, pdf: { ...manifest.groups.pdf, cacheName: 'wrong' } } }))).toBeNull()
  })

  it('derives same-origin C1 DocumentAssetLocations for the fixed PDF helper map and refuses cross-origin origins', () => {
    expect(comicAssetLocations('pdf', 'https://app.test', 'https://app.test')).toEqual({
      pdf: {
        cMapUrl: 'https://app.test/pdfjs/cmaps/',
        standardFontDataUrl: 'https://app.test/pdfjs/standard_fonts/',
        iccUrl: 'https://app.test/pdfjs/iccs/',
        wasmUrl: 'https://app.test/pdfjs/wasm/',
      },
    })
    expect(isComicAssetName('/_nuxt/comic-cbz.B.js')).toBe(false)
    expect(isComicAssetName('/_nuxt/comic-images.C.js')).toBe(false)
    expect(() => comicAssetLocations('pdf', 'https://evil.test', 'https://app.test')).toThrow(/same-origin/)
    const previous = (globalThis as { location?: unknown }).location
    ;(globalThis as { location?: unknown }).location = { origin: 'https://app.test' }
    try {
      expect(comicAssetMap('pdf').pdf?.cMapUrl).toBe('https://app.test/pdfjs/cmaps/')
      expect(comicPdfTextCssUrl()).toBe('https://app.test/pdfjs/comic-pdf-text.css')
    } finally {
      if (previous === undefined) delete (globalThis as { location?: unknown }).location
      else (globalThis as { location?: unknown }).location = previous
    }
  })

  it('creates one bounded CacheFirst route per non-empty group/revision with exact manifest paths', () => {
    const manifest = fixtureManifest()
    const routes = comicAssetRuntimeCaching(manifest)
    expect(routes.map((route) => route.options.cacheName)).toEqual([
      comicGroupCacheName('shared', manifest.groups.shared.revision),
      comicGroupCacheName('pdf', manifest.groups.pdf.revision),
    ])
    expect(routes.every((route) => route.handler === 'CacheFirst' && route.options.comic === true)).toBe(true)
    const pdf = need(routes.find((route) => route.options.cacheName === manifest.groups.pdf.cacheName))
    expect(pdf.options.expiration).toEqual({ maxEntries: manifest.groups.pdf.files.length, maxAgeSeconds: 60 * 60 * 24 * 30, purgeOnQuotaError: true })
    expect(pdf.urlPattern({ url: new URL('https://app.test/pdfjs/wasm/jbig2.wasm') })).toBe(true)
    expect(pdf.urlPattern({ url: new URL('https://app.test/_nuxt/comic-pdf.Cd34_5-f.js') })).toBe(true)
    expect(pdf.urlPattern({ url: new URL('https://app.test/_nuxt/other.js') })).toBe(false)
    expect(comicAssetRuntimeCaching(null)).toEqual([])
    expect(comicAssetRuntimeCaching(parseComicManifest(JSON.stringify({ ...manifest, groups: { ...manifest.groups, pdf: { ...manifest.groups.pdf, files: [] } } })))).toHaveLength(1)
  })

  it('lists only stale libellus-comic caches for cleanup', () => {
    const manifest = fixtureManifest()
    const names = ['libellus-comic-pdf-oldrevision', 'libellus-reader', 'libellus-comic-shared-old', manifest.groups.pdf.cacheName, 'libellus-covers']
    expect(staleComicCacheNames(names, manifest)).toEqual(['libellus-comic-pdf-oldrevision', 'libellus-comic-shared-old'])
  })
})

describe('comic response verification', () => {
  it('accepts the expected same-origin MIME/body and rejects an HTML 200 or wrong length/magic', async () => {
    expect(comicAssetMimeAllowed('/_nuxt/comic-pdf.a.js', 'text/javascript; charset=utf-8')).toBe(true)
    expect(comicAssetMimeAllowed('/_nuxt/comic-pdf.a.js', 'text/html')).toBe(false)
    expect(await verifyComicAssetResponse('/_nuxt/comic-pdf.Cd34_5-f.js', fakeResponse(JS, 'text/javascript'), fact('/_nuxt/comic-pdf.Cd34_5-f.js', 'pdf', 'code', JS))).toBe(true)
    const html = fakeResponse('<!doctype html><html>shell</html>', 'text/javascript')
    expect(await verifyComicAssetResponse('/_nuxt/comic-pdf.Cd34_5-f.js', html, fact('/_nuxt/comic-pdf.Cd34_5-f.js', 'pdf', 'code', JS))).toBe(false)
    const wrongType = fakeResponse(JS, 'text/html')
    expect(await verifyComicAssetResponse('/_nuxt/comic-pdf.Cd34_5-f.js', wrongType)).toBe(false)
    const short = fakeResponse('x', 'text/javascript')
    expect(await verifyComicAssetResponse('/_nuxt/comic-pdf.Cd34_5-f.js', short, fact('/_nuxt/comic-pdf.Cd34_5-f.js', 'pdf', 'code', JS))).toBe(false)
    const badWasm = fakeResponse('<html></html>', 'application/wasm')
    expect(await verifyComicAssetResponse('/pdfjs/wasm/jbig2.wasm', badWasm)).toBe(false)
    expect(await verifyComicAssetResponse('/pdfjs/wasm/jbig2.wasm', fakeResponse(WASM, 'application/wasm'))).toBe(true)
    expect(await verifyComicAssetResponse('/pdfjs/comic-pdf-text.css', fakeResponse(CSS, 'text/css'))).toBe(true)
    expect(await verifyComicAssetResponse('/pdfjs/cmaps/X.bcmap', fakeResponse(CMAP, 'application/octet-stream'))).toBe(true)
    expect(await verifyComicAssetResponse('/pdfjs/unknown.bin', fakeResponse(CMAP, 'application/octet-stream'))).toBe(false)
    const external = fakeResponse(JS, 'text/javascript', { url: 'https://evil.test/_nuxt/x.js' })
    expect(await verifyComicAssetResponse('/_nuxt/x.js', external, null, 'https://app.test')).toBe(false)
  })

  it('checks a pinned sha256 when the manifest carries one', async () => {
    const body = enc(JS)
    const digest = await crypto.subtle.digest('SHA-256', body)
    const sha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
    const file = { path: '/_nuxt/comic-pdf.Cd34_5-f.js', group: 'pdf' as const, kind: 'code' as const, bytes: body.length, sha256 }
    expect(await verifyComicAssetResponse(file.path, fakeResponse(JS, 'text/javascript'), file)).toBe(true)
    expect(await verifyComicAssetResponse(file.path, fakeResponse(JS.replace('true', 'false'), 'text/javascript'), { ...file, sha256: '0'.repeat(64) })).toBe(false)
  })
})

describe('comic build closure', () => {
  const helpers = (): ComicHelperSet => {
    const files = fixtureFiles().filter((file) => file.path.startsWith('/pdfjs/'))
    return { files, sources: new Map(), notices: [], pdfHelperRevision: 'helpers-1' }
  }

  it('collects shared surface + format chunks/imports + workers + fixed helpers and injects the manifest marker', () => {
    const marker = `const manifest = '${COMIC_MANIFEST_MARKER}';`
    const bundle = {
      '_nuxt/entry.Ab12_3-d.js': { type: 'chunk' as const, fileName: '_nuxt/entry.Ab12_3-d.js', isEntry: true, imports: [], modules: { '/app/main.ts': {} }, code: 'entry' },
      '_nuxt/comic-shared.Sh12_3-d.js': { type: 'chunk' as const, fileName: '_nuxt/comic-shared.Sh12_3-d.js', facadeModuleId: '/web/app/components/comics/ComicReader.vue', imports: [], modules: { '/web/app/components/comics/ComicReader.vue': {} }, code: marker },
      '_nuxt/comic-pdf.Cd34_5-f.js': { type: 'chunk' as const, fileName: '_nuxt/comic-pdf.Cd34_5-f.js', facadeModuleId: '/web/packages/reader-engine/src/formats/pdf/index.ts', imports: ['_nuxt/comic-pdf.Dep12_3-d.js', '_nuxt/Common.Ab12_3-d.js'], modules: { '/web/packages/reader-engine/src/formats/pdf/index.ts': {} }, code: marker },
      '_nuxt/comic-pdf.Dep12_3-d.js': { type: 'chunk' as const, fileName: '_nuxt/comic-pdf.Dep12_3-d.js', imports: [], modules: { '/web/node_modules/pdfjs-dist/build/pdf.mjs': {} }, code: 'pdfjs' },
      '_nuxt/Common.Ab12_3-d.js': { type: 'chunk' as const, fileName: '_nuxt/Common.Ab12_3-d.js', imports: [], modules: { '/web/app/other.ts': {} }, code: 'common' },
      '_nuxt/comic-pdf-worker-Ef56_7-g.js': { type: 'asset' as const, fileName: '_nuxt/comic-pdf-worker-Ef56_7-g.js', source: '' },
    }
    const { manifest, replacedCodeChunks } = collectComicManifest({ bundle, helpers: helpers(), buildId: 'build-1' })
    expect(replacedCodeChunks).toBe(2)
    expect(need(bundle['_nuxt/comic-pdf.Cd34_5-f.js']).code).not.toContain(COMIC_MANIFEST_MARKER)
    expect(need(bundle['_nuxt/comic-pdf.Cd34_5-f.js']).code).toContain('\\"version\\":1')
    expect(manifest.groups.pdf.files).toEqual(expect.arrayContaining([
      '/_nuxt/comic-pdf.Cd34_5-f.js',
      '/_nuxt/comic-pdf.Dep12_3-d.js',
      '/_nuxt/comic-pdf-worker-Ef56_7-g.js',
      '/pdfjs/cmaps/UniJIS-UTF16-H.bcmap',
      COMIC_PDF_TEXT_CSS_PATH,
    ]))
    expect(manifest.groups.shared.files).toEqual(['/_nuxt/comic-shared.Sh12_3-d.js'])
    expect(manifest.groups.pdf.files).not.toContain('/_nuxt/Common.Ab12_3-d.js')
    expect(manifest.files.find((file) => file.path === '/_nuxt/comic-pdf-worker-Ef56_7-g.js')?.kind).toBe('worker')
  })

  it('gives only the comic manifest chunk a build-specific hash input', () => {
    const manifestChunk = { moduleIds: ['/web/app/utils/comicChunks.ts'] }
    const facadeChunk = { moduleIds: [], facadeModuleId: '/web/app/utils/comicChunks.ts' }
    const other = { moduleIds: ['/web/app/utils/comicChunks.helper.ts', '/web/packages/reader-engine/src/formats/pdf/index.ts'] }
    expect(chunkCarriesComicManifest(manifestChunk)).toBe(true)
    expect(chunkCarriesComicManifest(facadeChunk)).toBe(true)
    expect(chunkCarriesComicManifest(other)).toBe(false)
    expect(comicManifestChunkHash(manifestChunk, 'build-1')).toBe('comic-manifest-build-1')
    expect(comicManifestChunkHash(manifestChunk, 'build-1')).not.toBe(comicManifestChunkHash(manifestChunk, 'build-2'))
    expect(comicManifestChunkHash(manifestChunk, '')).toBeUndefined()
    expect(comicManifestChunkHash(other, 'build-1')).toBeUndefined()
  })

  it('fails on an unprefixed comic chunk name or missing comic manifest marker', () => {
    const marker = `const manifest = '${COMIC_MANIFEST_MARKER}';`
    const badName = {
      '_nuxt/Zz12_3-d.js': { type: 'chunk' as const, fileName: '_nuxt/Zz12_3-d.js', facadeModuleId: '/web/packages/reader-engine/src/formats/pdf/index.ts', imports: [], modules: { '/web/packages/reader-engine/src/formats/pdf/index.ts': {} }, code: marker },
    }
    expect(() => collectComicManifest({ bundle: badName, helpers: helpers() })).toThrow(/unprefixed|belongs to no group|no chunk carries/)
    const noMarker = {
      '_nuxt/comic-pdf.Cd34_5-f.js': { type: 'chunk' as const, fileName: '_nuxt/comic-pdf.Cd34_5-f.js', facadeModuleId: '/web/packages/reader-engine/src/formats/pdf/index.ts', imports: [], modules: { '/web/packages/reader-engine/src/formats/pdf/index.ts': {} }, code: 'export const x = 1' },
    }
    expect(() => collectComicManifest({ bundle: noMarker, helpers: helpers() })).toThrow(/no chunk carries the comic manifest marker/)
  })
})

describe('PDF.js licence notices (B4)', () => {
  const LICENCE_PATHS = [
    '/pdfjs/LICENSE',
    '/pdfjs/cmaps/LICENSE',
    '/pdfjs/iccs/LICENSE',
    '/pdfjs/standard_fonts/LICENSE_FOXIT',
    '/pdfjs/standard_fonts/LICENSE_LIBERATION',
    '/pdfjs/wasm/LICENSE_JBIG2',
    '/pdfjs/wasm/LICENSE_OPENJPEG',
    '/pdfjs/wasm/LICENSE_PDFJS_JBIG2',
    '/pdfjs/wasm/LICENSE_PDFJS_OPENJPEG',
    '/pdfjs/wasm/LICENSE_PDFJS_QCMS',
    '/pdfjs/wasm/LICENSE_QCMS',
  ]
  const PACKAGE_PATHS: Record<string, string> = {
    '/pdfjs/LICENSE': 'LICENSE',
    '/pdfjs/cmaps/LICENSE': 'cmaps/LICENSE',
    '/pdfjs/iccs/LICENSE': 'iccs/LICENSE',
    '/pdfjs/standard_fonts/LICENSE_FOXIT': 'standard_fonts/LICENSE_FOXIT',
    '/pdfjs/standard_fonts/LICENSE_LIBERATION': 'standard_fonts/LICENSE_LIBERATION',
    '/pdfjs/wasm/LICENSE_JBIG2': 'wasm/LICENSE_JBIG2',
    '/pdfjs/wasm/LICENSE_OPENJPEG': 'wasm/LICENSE_OPENJPEG',
    '/pdfjs/wasm/LICENSE_PDFJS_JBIG2': 'wasm/LICENSE_PDFJS_JBIG2',
    '/pdfjs/wasm/LICENSE_PDFJS_OPENJPEG': 'wasm/LICENSE_PDFJS_OPENJPEG',
    '/pdfjs/wasm/LICENSE_PDFJS_QCMS': 'wasm/LICENSE_PDFJS_QCMS',
    '/pdfjs/wasm/LICENSE_QCMS': 'wasm/LICENSE_QCMS',
  }

  it('readComicHelpers emits the pinned licence files with their exact bytes, outside the runtime manifest closure', async () => {
    const helpers = await readComicHelpers()
    expect(helpers.notices).toEqual(LICENCE_PATHS)
    const require = createRequire(import.meta.url)
    const root = dirname(require.resolve('pdfjs-dist/package.json'))
    for (const path of LICENCE_PATHS) {
      const source = helpers.sources.get(path)
      expect(source, path).toBeDefined()
      expect(need(source).equals(readFileSync(join(root, need(PACKAGE_PATHS[path])))), `${path} matches package bytes`).toBe(true)
      expect(helpers.files.some((file) => file.path === path), `${path} is not a runtime manifest file`).toBe(false)
    }
    expect([...helpers.sources.keys()].some((path) => /QUICKJS/i.test(path))).toBe(false)
  })

  it('validateComicOutput requires every emitted licence file to be present and non-empty', async () => {
    const helpers = await readComicHelpers()
    const publicDir = await mkdtemp(join(tmpdir(), 'libellus-comic-output-'))
    try {
      const manifest = buildComicManifest({
        buildId: 'build-1',
        pdfHelperRevision: helpers.pdfHelperRevision,
        files: [fact(COMIC_PDF_TEXT_CSS_PATH, 'pdf', 'style', CSS)],
      })
      await mkdir(join(publicDir, 'pdfjs'), { recursive: true })
      await writeFile(join(publicDir, COMIC_PDF_TEXT_CSS_PATH.slice(1)), CSS)
      for (const path of helpers.notices) {
        const dest = join(publicDir, path.slice(1))
        await mkdir(dirname(dest), { recursive: true })
        await writeFile(dest, need(helpers.sources.get(path)))
      }
      await writeFile(join(publicDir, 'sw.js'), `const caches = ['${manifest.groups.pdf.cacheName}']; const precache = [{ url: "index.html", revision: null }]`)
      await writeFile(join(publicDir, 'index.html'), '<!doctype html><html><body></body></html>')
      await expect(validateComicOutput({ publicDir, manifest, notices: helpers.notices })).resolves.toBeUndefined()

      await rm(join(publicDir, 'pdfjs', 'cmaps', 'LICENSE'))
      await expect(validateComicOutput({ publicDir, manifest, notices: helpers.notices }))
        .rejects.toThrow(/missing PDF\.js licence file \/pdfjs\/cmaps\/LICENSE/)
      await writeFile(join(publicDir, 'pdfjs', 'cmaps', 'LICENSE'), '')
      await expect(validateComicOutput({ publicDir, manifest, notices: helpers.notices }))
        .rejects.toThrow(/PDF\.js licence file \/pdfjs\/cmaps\/LICENSE is empty/)
    } finally {
      await rm(publicDir, { recursive: true, force: true })
    }
  })
})

describe('comic warming, offline readiness and eviction', () => {
  const manifest = fixtureManifest()
  const origin = 'https://app.test'

  it('warms the complete shared + PDF closure into revisioned caches and verifies every response', async () => {
    const cacheStorage = new FakeCaches()
    const { fetcher, asked } = mockFetch()
    const result = await warmComicAssets('pdf', { manifest, cacheStorage: cacheStorage as never, fetcher, origin, online: true })
    expect(result.files).toEqual(expect.arrayContaining([
      '/_nuxt/comic-shared.Ab12_3-d.js',
      '/_nuxt/comic-pdf.Cd34_5-f.js',
      '/_nuxt/comic-pdf-worker-Ef56_7-g.js',
      '/pdfjs/comic-pdf-text.css',
      '/pdfjs/wasm/jbig2.wasm',
    ]))
    expect(result.files).toHaveLength(manifest.groups.shared.files.length + manifest.groups.pdf.files.length)
    expect(result.bytes).toBe(manifest.groups.shared.bytes + manifest.groups.pdf.bytes)
    expect(asked.toSorted()).toEqual(result.files.toSorted())
    expect((await missingComicAssets('pdf', { manifest, cacheStorage: cacheStorage as never, origin })).paths).toEqual([])
    expect(await readComicReadiness('pdf', { manifest, cacheStorage: cacheStorage as never, origin, copyPresent: true })).toEqual({ state: 'ready', copyPresent: true, offlineReady: true })
    expect(cacheStorage.caches.has(manifest.groups.shared.cacheName)).toBe(true)
    expect(cacheStorage.caches.has(manifest.groups.pdf.cacheName)).toBe(true)
  })

  it('distinguishes a missing copy, cold offline and unavailable storage', async () => {
    const cacheStorage = new FakeCaches()
    const { fetcher } = mockFetch()
    expect(await readComicReadiness('pdf', { manifest, cacheStorage: cacheStorage as never, origin, copyPresent: false })).toEqual({ state: 'missing_copy', copyPresent: false, offlineReady: false })
    expect(await readComicReadiness('pdf', { manifest, cacheStorage: cacheStorage as never, origin, copyPresent: true, online: false })).toMatchObject({ state: 'cold_offline', copyPresent: true, offlineReady: false })
    expect(await readComicReadiness('pdf', { manifest, cacheStorage: null, origin, copyPresent: true })).toEqual({ state: 'storage_unavailable', copyPresent: true, offlineReady: false })
    await expect(warmComicAssets('pdf', { manifest, cacheStorage: null, fetcher, origin })).rejects.toMatchObject({ state: 'storage_unavailable' })
    const offlineFetch = (async () => { throw new TypeError('offline') }) as unknown as typeof fetch
    await expect(warmComicAssets('pdf', { manifest, cacheStorage: cacheStorage as never, fetcher: offlineFetch, origin, online: false })).rejects.toMatchObject({ state: 'cold_offline' })
  })

  it('revalidates after an evicted cache entry and refetches only the missing file', async () => {
    const cacheStorage = new FakeCaches()
    const { fetcher, asked } = mockFetch()
    await warmComicAssets('pdf', { manifest, cacheStorage: cacheStorage as never, fetcher, origin, online: true })
    const pdfCache = await cacheStorage.open(manifest.groups.pdf.cacheName)
    await pdfCache.delete(`${origin}/_nuxt/comic-pdf-worker-Ef56_7-g.js`)
    asked.length = 0
    const readiness = await readComicReadiness('pdf', { manifest, cacheStorage: cacheStorage as never, origin, copyPresent: true, online: true })
    expect(readiness).toEqual({ state: 'missing_assets', copyPresent: true, offlineReady: false, missingAssets: ['/_nuxt/comic-pdf-worker-Ef56_7-g.js'] })
    await warmComicAssets('pdf', { manifest, cacheStorage: cacheStorage as never, fetcher, origin, online: true })
    expect(asked).toEqual(['/_nuxt/comic-pdf-worker-Ef56_7-g.js'])
    expect(await readComicReadiness('pdf', { manifest, cacheStorage: cacheStorage as never, origin, copyPresent: true })).toMatchObject({ state: 'ready', offlineReady: true })
  })

  it('refuses an HTML 200 or a 404 as stale code and caches neither', async () => {
    const cacheStorage = new FakeCaches()
    const htmlFetch = mockFetch({ '/_nuxt/comic-pdf.Cd34_5-f.js': () => fakeResponse('<!doctype html><html></html>', 'text/html') })
    await expect(warmComicAssets('pdf', { manifest, cacheStorage: cacheStorage as never, fetcher: htmlFetch.fetcher, origin, online: true })).rejects.toMatchObject({ state: 'update_required', missingAssets: ['/_nuxt/comic-pdf.Cd34_5-f.js'] })
    const pdfCache = await cacheStorage.open(manifest.groups.pdf.cacheName)
    expect(await pdfCache.match(`${origin}/_nuxt/comic-pdf.Cd34_5-f.js`)).toBeUndefined()
    const missingFetch = mockFetch({ '/_nuxt/comic-pdf.Cd34_5-f.js': () => fakeResponse('not found', 'text/html', { status: 404 }) })
    const storage2 = new FakeCaches()
    await expect(warmComicAssets('pdf', { manifest, cacheStorage: storage2 as never, fetcher: missingFetch.fetcher, origin, online: true })).rejects.toMatchObject({ state: 'update_required' })
  })

  it('refuses a manifest chunk from another app shell build as update_required before warming caches', async () => {
    const stale = fixtureManifest('old-build', 'helpers-1')
    const cacheStorage = new FakeCaches()
    const { fetcher, asked } = mockFetch()
    vi.stubGlobal('useRuntimeConfig', () => ({ app: { buildId: 'new-build' } }))
    try {
      expect(comicManifestBuildMismatch(stale)).toBe(true)
      expect(comicManifestBuildMismatch(stale, { buildId: 'old-build' })).toBe(false)
      expect(comicManifestBuildMismatch(fixtureManifest(''), { buildId: 'new-build' })).toBe(false)
      expect(comicManifestBuildMismatch(fixtureManifest('old-build'), { buildId: '' })).toBe(false)
      await expect(
        warmComicAssets('pdf', { manifest: stale, cacheStorage: cacheStorage as never, fetcher, origin, online: true }),
      ).rejects.toMatchObject({ state: 'update_required', missingAssets: [] })
      expect(asked).toEqual([])
      expect(await cacheStorage.keys()).toEqual([])
      expect(
        await readComicReadiness('pdf', { manifest: stale, cacheStorage: cacheStorage as never, origin, copyPresent: true, online: true }),
      ).toEqual({ state: 'update_required', copyPresent: true, offlineReady: false })
      const importer = vi.fn(async () => ({ opened: true }))
      await expect(
        loadComicFormat('pdf', { manifest: stale, cacheStorage: cacheStorage as never, fetcher, origin, online: true, importer, injectCss: false }),
      ).rejects.toMatchObject({ state: 'update_required' })
      expect(importer).not.toHaveBeenCalled()
      expect(asked).toEqual([])
      expect(await cacheStorage.keys()).toEqual([])
      // Prefetch/ensure share the same guard: a stale manifest never starts a cache warm.
      const ahead = createComicPrefetcher('pdf', {
        manifest: stale,
        cacheStorage: cacheStorage as never,
        fetcher,
        origin,
        online: true,
        connection: () => ({ online: true, saveData: false }),
        delays: [],
      })
      ahead.prefetch()
      await new Promise((resolve) => setTimeout(resolve))
      expect(ahead.started).toBe(false)
      await expect(ahead.ensure()).rejects.toMatchObject({ state: 'update_required' })
      expect(asked).toEqual([])
      // Explicit env seam and an explicit same-build runtime config succeed.
      await expect(
        warmComicAssets('pdf', { manifest: stale, buildId: 'new-build', cacheStorage: new FakeCaches() as never, fetcher, origin, online: true }),
      ).rejects.toMatchObject({ state: 'update_required' })
      vi.unstubAllGlobals()
      vi.stubGlobal('useRuntimeConfig', () => ({ app: { buildId: 'build-1' } }))
      await expect(
        warmComicAssets('pdf', { manifest: fixtureManifest(), cacheStorage: new FakeCaches() as never, fetcher, origin, online: true }),
      ).resolves.toMatchObject({ bytes: expect.any(Number) })
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('precached eviction readiness classifies offline/evicted groups without importing the lazy loader', async () => {
    const empty = { keys: async () => [] as string[], open: async () => ({ keys: async () => [] }) }
    expect(await cachedComicReadiness('pdf', { copyPresent: true, online: false, cacheStorage: empty as never })).toEqual({
      readiness: { state: 'cold_offline', copyPresent: true, offlineReady: false },
      definitive: true,
    })
    expect(await comicLoaderFailureState('pdf', { copyPresent: true, online: false, cacheStorage: empty as never })).toBe('cold_offline')
    const withEntries = {
      keys: async () => ['libellus-comic-pdf-oldrev'],
      open: async () => ({ keys: async () => ['/_nuxt/comic-pdf.Cd34_5-f.js'] }),
    }
    expect(await cachedComicReadiness('pdf', { copyPresent: true, online: false, cacheStorage: withEntries as never })).toEqual({
      readiness: { state: 'missing_assets', copyPresent: true, offlineReady: false },
      definitive: false,
    })
    expect(await comicLoaderFailureState('pdf', { copyPresent: true, online: false, cacheStorage: withEntries as never })).toBe('missing_assets')
  })

  it('drops stale build/format caches after a successful warm', async () => {
    const cacheStorage = new FakeCaches()
    await cacheStorage.open('libellus-comic-pdf-oldrevision')
    await cacheStorage.open('libellus-reader')
    const { fetcher } = mockFetch()
    await warmComicAssets('pdf', { manifest, cacheStorage: cacheStorage as never, fetcher, origin, online: true })
    expect(await cacheStorage.keys()).not.toContain('libellus-comic-pdf-oldrevision')
    expect(await cacheStorage.keys()).toContain('libellus-reader')
    expect(await cacheStorage.keys()).toContain(manifest.groups.pdf.cacheName)
  })

  it('preflights and caches before importing a format adapter; a failed preflight never imports', async () => {
    const cacheStorage = new FakeCaches()
    const { fetcher, asked } = mockFetch()
    const importer = vi.fn(async () => ({ opened: true }))
    await expect(loadComicFormat('pdf', { manifest, cacheStorage: cacheStorage as never, fetcher, origin, online: true, importer, injectCss: false })).resolves.toEqual({ opened: true })
    expect(importer).toHaveBeenCalledTimes(1)
    expect(asked).toHaveLength(manifest.groups.shared.files.length + manifest.groups.pdf.files.length)
    const failing = mockFetch({ '/_nuxt/comic-pdf.Cd34_5-f.js': () => fakeResponse('<html></html>', 'text/html') })
    const importer2 = vi.fn(async () => ({ opened: true }))
    await expect(loadComicFormat('pdf', { manifest, cacheStorage: new FakeCaches() as never, fetcher: failing.fetcher, origin, online: true, importer: importer2, injectCss: false })).rejects.toBeInstanceOf(ComicAssetsError)
    expect(importer2).not.toHaveBeenCalled()
  })

  it('prefetches only online without Save-Data, keeps no failure and retries later', async () => {
    const cacheStorage = new FakeCaches()
    let online = false
    const { fetcher, asked } = mockFetch()
    const connection = () => ({ online, saveData: false })
    const ahead = createComicPrefetcher('pdf', { manifest, cacheStorage: cacheStorage as never, fetcher, origin, connection, delays: [10], later: () => { /* no-op */ } })
    ahead.prefetch()
    expect(asked).toEqual([])
    online = true
    ahead.prefetch()
    await new Promise((resolve) => setTimeout(resolve))
    expect(asked.length).toBe(manifest.groups.shared.files.length + manifest.groups.pdf.files.length)
    expect(ahead.started).toBe(true)
    const failing = createComicPrefetcher('pdf', { manifest, cacheStorage: new FakeCaches() as never, fetcher: (async () => { throw new TypeError('offline') }) as unknown as typeof fetch, origin, connection: () => ({ online: true, saveData: true }), delays: [], later: () => { /* no-op */ } })
    failing.prefetch()
    expect(failing.started).toBe(false)
  })
})

describe('EPUB-only path isolation', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

  it('keeps the reader plugin, chunks and prefetch free of comic code and the comic loader side-effect free', () => {
    for (const path of ['../app/plugins/reader-prefetch.client.ts', '../app/utils/readerChunks.ts', '../app/data/reader/prefetch.ts', '../app/data/reader/files.ts']) {
      const source = read(path)
      expect(source, path).not.toMatch(/comicChunks|prefetchComic|comicAssets|comic-\w+|pdfjs/)
    }
    const comic = read('../app/utils/comicChunks.ts')
    const topLevel = comic.split('\n').filter((line) => !/^\s/.test(line) && !line.trim().startsWith('//') && !line.trim().startsWith('*') && !line.trim().startsWith('import ') && !line.trim().startsWith('export '))
    expect(topLevel.join('\n')).not.toMatch(/\bfetch\(|warmComicAssets\(|caches\.open\(/)
  })

  it('has no manifest in a dev/placeholder build, so comic checks never fetch for an EPUB-only shell', async () => {
    const fetcher = vi.fn()
    const readiness = await readComicReadiness('pdf', { copyPresent: false, fetcher: fetcher as unknown as typeof fetch })
    expect(readiness.state).toBe('missing_copy')
    expect(fetcher).not.toHaveBeenCalled()
  })
})
