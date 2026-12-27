/**
 * Comic reader assets (PDF.js code/worker/ancillary helpers and the lazily loaded comic surface),
 * shared by the build (nuxt.config.ts / comic.build.ts), the app loader (utils/comicChunks.ts) and
 * the service worker (sw/runtime-caching.ts). Pure and framework-free: the service worker bundles
 * this file, so it must not import node modules, nuxt/kit or app code.
 *
 * V1 scope is PDF + CBZ + loose images; FXL/CBR/CB7/CBT have no entries here.
 */
import { COMIC_ASSET_CACHE_BYTES } from './packages/reader-engine/src/limits'
import type { ComicFormat, DocumentAssetLocations, PdfAssetLocations } from './packages/reader-engine/src/types'

export type { ComicFormat, DocumentAssetLocations, PdfAssetLocations }

export const COMIC_FORMATS = ['pdf', 'cbz', 'images'] as const
export type ComicAssetGroupId = 'shared' | ComicFormat
export const COMIC_GROUPS = ['shared', ...COMIC_FORMATS] as const

/** Fixed same-origin PDF.js helper map. Never content-provided, never cross-origin. */
export const COMIC_PDF_HELPER_ROOT = '/pdfjs'
export const COMIC_PDF_HELPER_DIRS = ['cmaps', 'standard_fonts', 'iccs', 'wasm'] as const
export const COMIC_PDF_TEXT_CSS_PATH = '/pdfjs/comic-pdf-text.css'
export const COMIC_PDF_LOCATIONS = Object.freeze({
  cMapUrl: '/pdfjs/cmaps/',
  standardFontDataUrl: '/pdfjs/standard_fonts/',
  iccUrl: '/pdfjs/iccs/',
  wasmUrl: '/pdfjs/wasm/',
} as const)

export const COMIC_ASSET_CACHE_LIMIT_BYTES = COMIC_ASSET_CACHE_BYTES
export const COMIC_CACHE_PREFIX = 'libellus-comic-'
export const COMIC_CACHE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30

/** Marker replaced at build time in app/utils/comicChunks.ts and sw/runtime-caching.ts. */
export const COMIC_MANIFEST_MARKER = '__LIBELLUS_COMIC_MANIFEST__'

export type ComicAssetKind = 'code' | 'worker' | 'style' | 'cmap' | 'font' | 'icc' | 'wasm'

export interface ComicAssetFile {
  /** Same-origin absolute path, e.g. `/_nuxt/comic-pdf.AbCd1234.js` or `/pdfjs/cmaps/Adobe-GB1-UCS2.bcmap`. */
  readonly path: string
  readonly group: ComicAssetGroupId
  readonly kind: ComicAssetKind
  /**
   * Raw bytes for the file (`0` = unknown at manifest-generation time, only the emitted worker asset).
   * Runtime verification checks byte equality when > 0.
   */
  readonly bytes: number
  /** SHA-256 hex of the emitted bytes when known at build time (the PDF.js helper tree and text CSS). */
  readonly sha256?: string
}

export interface ComicAssetGroup {
  readonly id: ComicAssetGroupId
  /** Build/helper revision key: cache names are per group and revision. */
  readonly revision: string
  readonly cacheName: string
  /** Complete closure for the group: shared comic surface + format code/worker/helpers. */
  readonly files: readonly string[]
  readonly bytes: number
}

export interface ComicAssetsManifest {
  readonly version: 1
  readonly buildId: string
  readonly pdfHelperRevision: string
  readonly groups: Readonly<Record<ComicAssetGroupId, ComicAssetGroup>>
  readonly files: readonly ComicAssetFile[]
}

export function isComicFormat(value: unknown): value is ComicFormat {
  return typeof value === 'string' && (COMIC_FORMATS as readonly string[]).includes(value)
}

export function isComicGroup(value: unknown): value is ComicAssetGroupId {
  return typeof value === 'string' && (COMIC_GROUPS as readonly string[]).includes(value)
}

export function comicGroupCacheName(group: ComicAssetGroupId, revision: string): string {
  return `${COMIC_CACHE_PREFIX}${group}-${revision}`
}

export function emptyComicManifest(): ComicAssetsManifest {
  const groups = Object.fromEntries(
    COMIC_GROUPS.map((id) => [id, { id, revision: 'none', cacheName: comicGroupCacheName(id, 'none'), files: [], bytes: 0 }]),
  ) as Record<ComicAssetGroupId, ComicAssetGroup>
  return { version: 1, buildId: '', pdfHelperRevision: '', groups, files: [] }
}

/** Parse the build-injected manifest. A placeholder, dev value or malformed manifest is `null` (no comic assets ready). */
export function parseComicManifest(raw: string): ComicAssetsManifest | null {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const manifest = value as Partial<ComicAssetsManifest>
  if (manifest.version !== 1 || typeof manifest.buildId !== 'string' || typeof manifest.pdfHelperRevision !== 'string') return null
  if (!manifest.groups || typeof manifest.groups !== 'object' || !Array.isArray(manifest.files)) return null
  const files: ComicAssetFile[] = []
  for (const raw of manifest.files as unknown[]) {
    if (!raw || typeof raw !== 'object') return null
    const file = raw as Partial<ComicAssetFile>
    if (typeof file.path !== 'string' || !isComicGroup(file.group) || !isComicAssetKind(file.kind)) return null
    if (!isSafeSameOriginPath(file.path) || !Number.isSafeInteger(file.bytes) || (file.bytes as number) < 0) return null
    if (file.sha256 !== undefined && (typeof file.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(file.sha256))) return null
    files.push({ path: file.path, group: file.group, kind: file.kind, bytes: file.bytes as number, ...(file.sha256 ? { sha256: file.sha256 } : {}) })
  }
  const seen = new Set<string>()
  for (const file of files) {
    if (seen.has(file.path)) return null
    seen.add(file.path)
  }
  const groups = {} as Record<ComicAssetGroupId, ComicAssetGroup>
  for (const id of COMIC_GROUPS) {
    const raw = (manifest.groups as Record<string, unknown>)[id]
    if (!raw || typeof raw !== 'object') return null
    const group = raw as Partial<ComicAssetGroup>
    if (group.id !== id || typeof group.revision !== 'string' || typeof group.cacheName !== 'string' || !Array.isArray(group.files)) return null
    if (!Number.isSafeInteger(group.bytes) || (group.bytes as number) < 0) return null
    if (!group.files.every((path) => typeof path === 'string' && seen.has(path as string))) return null
    if (group.cacheName !== comicGroupCacheName(id, group.revision)) return null
    groups[id] = {
      id,
      revision: group.revision,
      cacheName: group.cacheName,
      files: [...group.files] as string[],
      bytes: group.bytes as number,
    }
  }
  return { version: 1, buildId: manifest.buildId, pdfHelperRevision: manifest.pdfHelperRevision, groups, files }
}

function isComicAssetKind(value: unknown): value is ComicAssetKind {
  return value === 'code' || value === 'worker' || value === 'style' || value === 'cmap' || value === 'font' || value === 'icc' || value === 'wasm'
}

/** No scheme, no protocol-relative path, no traversal: every comic asset path is a same-origin app path. */
export function isSafeSameOriginPath(path: string): boolean {
  return path.startsWith('/') && !path.startsWith('//') && !path.includes('\\') && !path.includes('\0') && !path.split('/').includes('..')
}

export function comicAssetFileMap(manifest: ComicAssetsManifest): Map<string, ComicAssetFile> {
  return new Map(manifest.files.map((file) => [file.path, file]))
}

/** Every file a format needs for a complete offline group: the shared comic surface plus the format group. */
export function comicRequiredPaths(manifest: ComicAssetsManifest, format: ComicFormat): string[] {
  const files = [...manifest.groups.shared.files, ...manifest.groups[format].files]
  return [...new Set(files)]
}

export function comicRequiredFiles(manifest: ComicAssetsManifest, format: ComicFormat): ComicAssetFile[] {
  const map = comicAssetFileMap(manifest)
  return comicRequiredPaths(manifest, format).flatMap((path) => {
    const file = map.get(path)
    return file ? [file] : []
  })
}

/** Same-origin PDF helper locations from C1 `DocumentAssetLocations`, using `origin` (required to be the app origin). */
export function comicAssetLocations(format: ComicFormat, origin: string, currentOrigin?: string): DocumentAssetLocations {
  if (currentOrigin && origin !== currentOrigin) throw new Error('comic asset locations must be same-origin')
  if (format !== 'pdf') return {}
  const pdf: PdfAssetLocations = {
    cMapUrl: `${origin}${COMIC_PDF_LOCATIONS.cMapUrl}`,
    standardFontDataUrl: `${origin}${COMIC_PDF_LOCATIONS.standardFontDataUrl}`,
    iccUrl: `${origin}${COMIC_PDF_LOCATIONS.iccUrl}`,
    wasmUrl: `${origin}${COMIC_PDF_LOCATIONS.wasmUrl}`,
  }
  return { pdf }
}

export function comicGroupForModule(id: string | null | undefined): ComicAssetGroupId | null {
  if (!id) return null
  const clean = id.split('?', 1)[0]!.replaceAll('\\', '/')
  const format = /\/packages\/reader-engine\/src\/formats\/(pdf|cbz|images)(?:\/|$)/.exec(clean)?.[1]
  if (format) return format as ComicFormat
  // Shared bounded container/raster code (R1/R2) used by CBZ and/or loose images: part of the
  // shared comic group so any format's closure carries it, never the app entry or prose reader.
  if (/\/packages\/reader-engine\/src\/formats\/(?:zip|raster)(?:\/|$)/.test(clean)) return 'shared'
  if (/\/(?:node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?)?pdfjs-dist\//.test(clean)) return 'pdf'
  if (/\/app\/(?:components\/)?comics\//.test(clean)) return 'shared'
  // The loose-image order sheet lives outside components/comics so U1's isolated surface stays store-free.
  if (/\/app\/components\/book\/ImageSetSheet\.vue$/.test(clean)) return 'shared'
  // The lazy comic loader/manifest chunk is part of the shared group when dynamically imported; a
  // static import into a route/entry chunk would merge app code with comic assets and fails naming validation.
  if (/\/app\/utils\/comicChunks\.ts$/.test(clean)) return 'shared'
  return null
}

/** Comic implementation modules (not the tiny pure contracts/geometry/limits root). */
export function isComicImplementationModule(id: string | null | undefined): boolean {
  if (!id) return false
  const clean = id.split('?', 1)[0]!.replaceAll('\\', '/')
  return /\/packages\/reader-engine\/src\/formats\//.test(clean) ||
    /\/(?:node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?)?pdfjs-dist\//.test(clean) ||
    /\/app\/(?:components\/)?comics\//.test(clean) ||
    /\/app\/utils\/comicChunks\.ts$/.test(clean)
}

/** Vite chunk filename for a comic entry/facade; worker entries keep their natural basename naming. */
export function comicChunkFileName(facadeModuleId: string | null | undefined): string | null {
  const group = comicGroupForModule(facadeModuleId)
  return group ? `_nuxt/comic-${group}.[hash].js` : null
}

/** Emitted comic chunk/worker/helper names that must stay out of precache and static entry closures. */
export function isComicAssetName(fileName: string): boolean {
  const clean = fileName.replaceAll('\\', '/').replace(/^\/+/, '')
  return /(^|\/)comic-(?:shared|pdf|cbz|images)(?:[.-][^/]*)?\.(?:js|css)$/.test(clean) ||
    /(^|\/)pdfjs\//.test(clean)
}

/** Directory of a comic asset's group from its URL path (for emitted-file validation). */
export function comicAssetPathGroup(path: string): ComicAssetGroupId | null {
  if (/^\/_nuxt\/comic-pdf(?:[.-]|$)/.test(path)) return 'pdf'
  if (/^\/_nuxt\/comic-cbz(?:[.-]|$)/.test(path)) return 'cbz'
  if (/^\/_nuxt\/comic-images(?:[.-]|$)/.test(path)) return 'images'
  if (/^\/_nuxt\/comic-shared(?:[.-]|$)/.test(path)) return 'shared'
  if (path.startsWith(`${COMIC_PDF_HELPER_ROOT}/`)) return 'pdf'
  return null
}

/** Part of `pwa.globIgnores` (nuxt.config.ts) excluding every comic code/worker/helper and PDF.js tree. */
export function comicAssets() {
  return {
    globIgnores: ['**/comic-*.js', '**/comic-*.css', '**/pdfjs/**'],
  }
}

export interface ComicRuntimeRouteOptions {
  cacheName: string
  expiration: { maxEntries: number; maxAgeSeconds: number; purgeOnQuotaError: boolean }
  comic: true
}

export interface ComicRuntimeRoute {
  urlPattern: (context: { url: URL; request?: Request }) => boolean
  handler: 'CacheFirst'
  options: ComicRuntimeRouteOptions
}

/** Service worker runtime routes: one CacheFirst cache per non-empty build/format group, keyed by revisioned cacheName. */
export function comicAssetRuntimeCaching(manifest: ComicAssetsManifest | null): ComicRuntimeRoute[] {
  if (!manifest) return []
  const location = (globalThis as { location?: { origin?: string } }).location
  const currentOrigin = location?.origin
  return COMIC_GROUPS.flatMap((id) => {
    const group = manifest.groups[id]
    if (!group.files.length) return []
    const allowed = new Set(group.files)
    return [{
      urlPattern: ({ url }: { url: URL }) =>
        (currentOrigin ? url.origin === currentOrigin : true) && allowed.has(url.pathname),
      handler: 'CacheFirst' as const,
      options: {
        cacheName: group.cacheName,
        expiration: {
          maxEntries: group.files.length,
          maxAgeSeconds: COMIC_CACHE_MAX_AGE_SECONDS,
          purgeOnQuotaError: true,
        },
        comic: true as const,
      },
    }]
  })
}

/** Cache names from all current manifest groups (for SW activate cleanup and warm cleanup). */
export function comicCacheNames(manifest: ComicAssetsManifest | null): string[] {
  if (!manifest) return []
  return COMIC_GROUPS.map((id) => manifest.groups[id].cacheName)
}

/** Old `libellus-comic-*` caches from another build/revision (safe to delete on activate/warm). */
export function staleComicCacheNames(names: readonly string[], manifest: ComicAssetsManifest | null): string[] {
  const current = new Set(comicCacheNames(manifest))
  return names.filter((name) => name.startsWith(COMIC_CACHE_PREFIX) && !current.has(name))
}

const MIME_BY_EXT: Readonly<Record<string, readonly string[]>> = {
  '.js': ['text/javascript', 'application/javascript', 'application/x-javascript'],
  '.css': ['text/css'],
  '.wasm': ['application/wasm'],
  '.ttf': ['font/ttf', 'application/x-font-ttf', 'application/font-sfnt', 'application/octet-stream'],
  '.pfb': ['application/x-font-type1', 'application/font-type1', 'application/octet-stream'],
  '.bcmap': ['application/octet-stream', 'binary/octet-stream', 'application/bcmap', 'application/x-bcmap'],
  '.icc': ['application/octet-stream', 'application/vnd.iccprofile', 'application/icc'],
}

export function comicAssetMimeAllowed(path: string, contentType: string | null): boolean {
  const ext = /\.[a-z0-9]+$/i.exec(path)?.[0]?.toLowerCase() ?? ''
  const allowed = MIME_BY_EXT[ext]
  if (!allowed) return false
  const mime = contentType?.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  return allowed.includes(mime)
}

async function sha256Hex(bytes: Uint8Array): Promise<string | null> {
  const subtle = (globalThis as { crypto?: { subtle?: SubtleCrypto } }).crypto?.subtle
  if (!subtle) return null
  const digest = new Uint8Array(await subtle.digest('SHA-256', bytes as unknown as BufferSource))
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function htmlLikeBytes(bytes: Uint8Array): boolean {
  let start = 0
  while (start < bytes.length && bytes[start]! <= 0x20) start++
  return bytes[start] === 0x3c // '<'
}

/**
 * Verifies a fetched/cached comic asset response: same-origin path, 200, expected MIME, non-empty body,
 * expected byte length when known, magic/body sniff (rejects an HTML app-shell 200 for JS/CSS/WASM/etc.)
 * and the pinned SHA-256 when the manifest carries one.
 */
export async function verifyComicAssetResponse(
  path: string,
  response: Pick<Response, 'status' | 'ok' | 'headers' | 'url' | 'arrayBuffer'>,
  file?: Pick<ComicAssetFile, 'bytes' | 'sha256'> | null,
  origin?: string,
): Promise<boolean> {
  if (!isSafeSameOriginPath(path)) return false
  if (origin && response.url) {
    try {
      if (new URL(response.url).origin !== origin) return false
    } catch {
      return false
    }
  }
  if (response.status !== 200 || !response.ok) return false
  if (!comicAssetMimeAllowed(path, response.headers.get('content-type'))) return false
  let body: ArrayBuffer
  try {
    body = await response.arrayBuffer()
  } catch {
    return false
  }
  const bytes = new Uint8Array(body)
  if (!bytes.length) return false
  if (file && file.bytes > 0 && bytes.length !== file.bytes) return false
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? ''
  const first = bytes[0]!
  if (ext === 'js' || ext === 'css') {
    if (htmlLikeBytes(bytes)) return false
  } else if (ext === 'wasm') {
    if (!(bytes.length >= 4 && bytes[0] === 0x00 && bytes[1] === 0x61 && bytes[2] === 0x73 && bytes[3] === 0x6d)) return false
  } else if (ext === 'ttf') {
    const magic = first << 24 | bytes[1]! << 16 | bytes[2]! << 8 | bytes[3]!
    if (!(magic === 0x00010000 || magic === 0x4f54544f || magic === 0x74727565)) return false
  } else if (ext === 'pfb' || ext === 'bcmap' || ext === 'icc') {
    // Binary helpers start with control/high bytes (bcmap 0x02, pfb 0x01, icc size 0x00); an HTML/text 200 starts '<' or printable ASCII.
    if (first >= 0x20 && first < 0x80) return false
  } else {
    return false
  }
  if (file?.sha256) {
    const digest = await sha256Hex(bytes)
    if (digest && digest !== file.sha256) return false
  }
  return true
}

/** Workbox plugin for the service worker's comic CacheFirst routes: only verified same-origin files are cached. */
export function comicCachePlugin(manifest: ComicAssetsManifest | null) {
  const files = manifest ? comicAssetFileMap(manifest) : new Map<string, ComicAssetFile>()
  return {
    async cacheWillUpdate({ request, response }: { request: Request; response: Response }) {
      if (!manifest || !response) return null
      const path = new URL(request.url).pathname
      const file = files.get(path)
      if (!file) return null
      let copy: Response
      try {
        copy = response.clone()
      } catch {
        return null
      }
      const origin = (globalThis as { location?: { origin?: string } }).location?.origin
      return (await verifyComicAssetResponse(path, copy, file, origin)) ? response : null
    },
  }
}
