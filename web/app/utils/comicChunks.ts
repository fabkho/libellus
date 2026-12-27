/**
 * The comic reader's lazy assets (B1): same-build closure for the shared comic surface plus the linked
 * format's adapter/worker/PDF.js helpers. The build writes this build's own manifest into this code
 * (nuxt.config.ts / comic.build.ts, marker `__LIBELLUS_COMIC_MANIFEST__`); never read a site-wide list
 * after a release, which could name files this shell's imports never ask for.
 *
 * I1/I2 consume this module:
 *  - `comicAssetLocations(format)` -> C1 `DocumentAssetLocations` (fixed same-origin `/pdfjs/.../` PDF map)
 *  - `loadComicFormat(format)` -> preflights/warms the complete group, injects the PDF text CSS, then
 *    dynamically imports the format adapter root (`packages/reader-engine/src/formats/<format>/index.ts`)
 *  - `prefetchComic(format)` -> warm on idle only when online and not Save-Data (call only for a linked/prepared comic)
 *  - `warmComicAssets(format)` -> explicit Prepare offline (or read); retries are always allowed
 *  - `readComicReadiness(format, { copyPresent })` -> C1 `ReaderReadiness` distinguishing copy/code/offline/storage
 *
 * Nothing here is imported by entry or the prose reader, and no top-level call fetches anything: an
 * EPUB-only member never requests a comic file.
 */
import type { LocalBytes, OfflineState, ReaderReadiness } from '@libellus/reader-engine/types'
import {
  COMIC_ASSET_CACHE_LIMIT_BYTES,
  COMIC_MANIFEST_MARKER,
  COMIC_PDF_TEXT_CSS_PATH,
  comicAssetFileMap,
  comicAssetLocations,
  comicRequiredFiles,
  comicRequiredPaths,
  emptyComicManifest,
  parseComicManifest,
  staleComicCacheNames,
  verifyComicAssetResponse,
  type ComicAssetFile,
  type ComicAssetsManifest,
  type ComicFormat,
  type DocumentAssetLocations,
} from '../../comic.assets'
import { createReaderPrefetch, type Connection } from '../data/reader/prefetch'
import { ComicAssetsError } from '../data/reader/offlineReadiness'

export const builtComicManifest: ComicAssetsManifest | null = parseComicManifest(COMIC_MANIFEST_MARKER)

export type ComicAssetCache = Pick<Cache, 'match' | 'put' | 'delete'>
export type ComicAssetCacheStorage = {
  open(name: string): Promise<ComicAssetCache>
  keys(): Promise<string[]>
  delete(name: string): Promise<boolean>
}

export interface ComicRuntimeEnv {
  /** Test/dev seams; the browser uses `fetch`, `caches`, `location.origin` and `navigator`. */
  fetcher?: typeof fetch
  cacheStorage?: ComicAssetCacheStorage | null
  origin?: string
  online?: boolean
  /** Override the build-injected manifest (tests only). `null` means no manifest. */
  manifest?: ComicAssetsManifest | null
  /** Override the running app shell build ID (tests only); defaults to `useRuntimeConfig().app.buildId`. */
  buildId?: string
}

export interface ComicWarmOptions extends ComicRuntimeEnv {
  signal?: AbortSignal
  concurrency?: number
}

export interface ComicLoadOptions<T = unknown> extends ComicWarmOptions {
  importer?: () => Promise<T>
  /** Skip appending the `<link>` for `/pdfjs/comic-pdf-text.css` (tests/server). */
  injectCss?: boolean
}

export { ComicAssetsError } from '../data/reader/offlineReadiness'

const adapterModules = import.meta.glob('../../packages/reader-engine/src/formats/*/index.ts')

function resolveManifest(env: ComicRuntimeEnv): ComicAssetsManifest | null {
  if (env.manifest !== undefined) return env.manifest
  return builtComicManifest
}

/**
 * The running app shell's build ID. Nuxt exposes the same `buildId` the comic build wrote into this
 * build's manifest; tests/dev without Nuxt or with a placeholder build get `''` (comparison skipped).
 */
function runningBuildId(env: ComicRuntimeEnv): string {
  if (typeof env.buildId === 'string') return env.buildId
  try {
    if (typeof useRuntimeConfig === 'function') {
      const app = (useRuntimeConfig() as { app?: { buildId?: unknown } } | undefined)?.app
      return typeof app?.buildId === 'string' ? app.buildId : ''
    }
  } catch {
    // no Nuxt runtime (unit tests/Node)
  }
  return ''
}

/** Whether a resolved manifest belongs to another build than the running app shell. Empty IDs skip the check. */
export function comicManifestBuildMismatch(manifest: ComicAssetsManifest | null, env: ComicRuntimeEnv = {}): boolean {
  if (!manifest || !manifest.buildId) return false
  const running = runningBuildId(env)
  return Boolean(running) && manifest.buildId !== running
}

function assertComicManifestBuild(manifest: ComicAssetsManifest, env: ComicRuntimeEnv): void {
  if (comicManifestBuildMismatch(manifest, env)) {
    // A stale SW/page mix: never use another build's manifest or claim its cached groups are ready.
    throw new ComicAssetsError('update_required', [], 'comic manifest belongs to another build')
  }
}

function currentOrigin(): string | undefined {
  return (globalThis as { location?: { origin?: string } }).location?.origin
}

function resolveOrigin(env: ComicRuntimeEnv): string {
  const origin = env.origin ?? currentOrigin()
  if (!origin) throw new ComicAssetsError('storage_unavailable', [], 'no app origin')
  return origin
}

function defaultFetcher(env: ComicRuntimeEnv): typeof fetch {
  if (env.fetcher) return env.fetcher
  const fetchImpl = (globalThis as { fetch?: typeof fetch }).fetch
  if (!fetchImpl) throw new ComicAssetsError('missing_assets', [], 'no fetch')
  return fetchImpl.bind(globalThis)
}

function defaultCaches(env: ComicRuntimeEnv): ComicAssetCacheStorage | null {
  if (env.cacheStorage !== undefined) return env.cacheStorage
  return ((globalThis as { caches?: ComicAssetCacheStorage }).caches ?? null)
}

function deviceConnection(): Connection {
  const info = (globalThis as { navigator?: Navigator & { connection?: { saveData?: boolean } } }).navigator
  return { online: info?.onLine !== false && Boolean(info), saveData: info?.connection?.saveData === true }
}

function absoluteUrl(origin: string, path: string): string {
  return `${origin}${path}`
}

/** Same-origin C1 `DocumentAssetLocations`; cross-origin origins are refused. */
export function comicAssetMap(format: ComicFormat = 'pdf', options: { origin?: string } = {}): DocumentAssetLocations {
  const origin = options.origin ?? currentOrigin()
  if (!origin) return {}
  return comicAssetLocations(format, origin, currentOrigin())
}

/** Fixed same-origin text-layer CSS path, injected when the PDF format is prepared/loaded. */
export function comicPdfTextCssUrl(origin = currentOrigin()): string | null {
  return origin ? absoluteUrl(origin, COMIC_PDF_TEXT_CSS_PATH) : null
}

async function cachedAssetValid(
  cache: ComicAssetCache,
  url: string,
  file: ComicAssetFile,
  origin: string,
): Promise<boolean> {
  let response
  try {
    response = await cache.match(url)
  } catch {
    return false
  }
  if (!response) return false
  return verifyComicAssetResponse(file.path, response, file, origin)
}

async function removeStaleCaches(cacheStorage: ComicAssetCacheStorage, manifest: ComicAssetsManifest): Promise<void> {
  try {
    const names = await cacheStorage.keys()
    for (const name of staleComicCacheNames(names, manifest)) await cacheStorage.delete(name)
  } catch {
    // Cleanup is best-effort; readiness/cache checks still re-verify the current groups.
  }
}

/** Paths present in the browser's cache but missing/invalid for this build/format (no network). */
export async function missingComicAssets(format: ComicFormat, options: ComicRuntimeEnv = {}): Promise<{ manifest: ComicAssetsManifest | null; paths: string[] }> {
  const manifest = resolveManifest(options)
  if (!manifest) return { manifest: null, paths: [] }
  const required = comicRequiredFiles(manifest, format)
  if (!required.length) return { manifest, paths: [] }
  const cacheStorage = defaultCaches(options)
  if (!cacheStorage) return { manifest, paths: required.map((file) => file.path) }
  let origin: string
  try {
    origin = resolveOrigin(options)
  } catch {
    return { manifest, paths: required.map((file) => file.path) }
  }
  const caches = new Map<string, ComicAssetCache>()
  const paths: string[] = []
  let existing: Set<string> | null = null
  try {
    existing = new Set(await cacheStorage.keys())
  } catch {
    // Fall back to opening each group cache below.
  }
  for (const file of required) {
    const group = manifest.groups[file.group]
    if (existing && !existing.has(group.cacheName)) {
      paths.push(file.path)
      continue
    }
    let cache = caches.get(group.cacheName)
    if (!cache) {
      cache = await cacheStorage.open(group.cacheName)
      caches.set(group.cacheName, cache)
    }
    const url = absoluteUrl(origin, file.path)
    if (!(await cachedAssetValid(cache, url, file, origin))) paths.push(file.path)
  }
  return { manifest, paths }
}

/** Warms the complete shared + format closure into its revisioned cache group. Only verified responses are cached. */
export async function warmComicAssets(format: ComicFormat, options: ComicWarmOptions = {}): Promise<{ files: string[]; bytes: number }> {
  const manifest = resolveManifest(options)
  if (!manifest) throw new ComicAssetsError('missing_assets', [], 'no comic asset manifest in this build')
  assertComicManifestBuild(manifest, options)
  const required = comicRequiredFiles(manifest, format)
  const requiredPaths = comicRequiredPaths(manifest, format)
  if (!required.length || required.length !== requiredPaths.length) {
    throw new ComicAssetsError('missing_assets', requiredPaths, `no complete ${format} asset group in this build`)
  }
  const cacheStorage = defaultCaches(options)
  if (!cacheStorage) throw new ComicAssetsError('storage_unavailable', [], 'Cache Storage unavailable')
  const origin = resolveOrigin(options)
  const fetcher = defaultFetcher(options)
  const fileMap = comicAssetFileMap(manifest)
  for (const file of required) {
    const group = manifest.groups[file.group]
    if (group.bytes > COMIC_ASSET_CACHE_LIMIT_BYTES) throw new ComicAssetsError('unsupported', [], `${file.group} group exceeds cache budget`)
    if (!fileMap.has(file.path)) throw new ComicAssetsError('missing_assets', [file.path])
  }
  const caches = new Map<string, ComicAssetCache>()
  const cacheFor = async (groupName: string) => {
    let cache = caches.get(groupName)
    if (!cache) {
      cache = await cacheStorage.open(groupName)
      caches.set(groupName, cache)
    }
    return cache
  }
  const missing: ComicAssetFile[] = []
  let alreadyCached = 0
  for (const file of required) {
    const cache = await cacheFor(manifest.groups[file.group].cacheName)
    const url = absoluteUrl(origin, file.path)
    if (await cachedAssetValid(cache, url, file, origin)) alreadyCached++
    else {
      // A corrupt/stale cached entry is removed before a retry can fill it.
      try {
        await cache.delete(url)
      } catch {
        /* absence is fine */
      }
      missing.push(file)
    }
  }
  const failed: string[] = []
  let stale = false
  let storageFailed = false
  const concurrency = Math.max(1, Math.min(options.concurrency ?? 4, missing.length || 1))
  let next = 0
  const worker = async () => {
    while (next < missing.length) {
      if (options.signal?.aborted) throw new ComicAssetsError('missing_assets', [], 'canceled')
      const file = missing[next++]!
      const url = absoluteUrl(origin, file.path)
      const cache = await cacheFor(manifest.groups[file.group].cacheName)
      let response: Response
      try {
        response = await fetcher(url, { credentials: 'same-origin', cache: 'no-store', signal: options.signal })
      } catch {
        if (options.signal?.aborted) throw new ComicAssetsError('missing_assets', [], 'canceled')
        failed.push(file.path)
        continue
      }
      if (response.status === 404 || response.status === 410) {
        stale = true
        failed.push(file.path)
        void response.body?.cancel().catch(() => {})
        continue
      }
      if (response.status !== 200) {
        failed.push(file.path)
        void response.body?.cancel().catch(() => {})
        continue
      }
      let copy: Response
      try {
        copy = response.clone()
      } catch {
        failed.push(file.path)
        continue
      }
      const valid = await verifyComicAssetResponse(file.path, copy, file, origin)
      if (!valid) {
        // An app-shell HTML 200 or a mismatched helper from another build: do not cache, force update/recovery.
        stale = true
        failed.push(file.path)
        void response.body?.cancel().catch(() => {})
        continue
      }
      try {
        await cache.put(url, response)
      } catch {
        storageFailed = true
        failed.push(file.path)
        continue
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker))
  if (failed.length) {
    const missingAssets = [...new Set(failed)].toSorted()
    if (storageFailed) throw new ComicAssetsError('storage_unavailable', missingAssets)
    if (stale) throw new ComicAssetsError('update_required', missingAssets)
    const offline = options.online === false || (options.online === undefined && deviceConnection().online === false)
    if (offline && alreadyCached === 0) throw new ComicAssetsError('cold_offline', missingAssets)
    throw new ComicAssetsError('missing_assets', missingAssets)
  }
  await removeStaleCaches(cacheStorage, manifest)
  const bytes = required.reduce((sum, file) => sum + file.bytes, 0)
  return { files: required.map((file) => file.path), bytes }
}

/** C1 readiness: distinguishes missing copy, cold offline, missing/evicted assets and unavailable storage. */
export async function readComicReadiness(
  format: ComicFormat,
  options: ComicRuntimeEnv & { copyPresent: boolean },
): Promise<ReaderReadiness> {
  if (!options.copyPresent) return { state: 'missing_copy', copyPresent: false, offlineReady: false }
  const manifest = resolveManifest(options)
  if (comicManifestBuildMismatch(manifest, options)) return { state: 'update_required', copyPresent: true, offlineReady: false }
  const required = manifest ? comicRequiredFiles(manifest, format) : []
  if (!manifest || !required.length) return { state: 'missing_assets', copyPresent: true, offlineReady: false }
  const cacheStorage = defaultCaches(options)
  if (!cacheStorage) return { state: 'storage_unavailable', copyPresent: true, offlineReady: false }
  const { paths } = await missingComicAssets(format, options)
  if (!paths.length) return { state: 'ready', copyPresent: true, offlineReady: true }
  const offline = options.online === false || (options.online === undefined && deviceConnection().online === false)
  const cached = required.length - paths.length
  const state: OfflineState = offline && cached === 0 ? 'cold_offline' : 'missing_assets'
  return { state, copyPresent: true, offlineReady: false, missingAssets: paths }
}

function importerFor(format: ComicFormat): (() => Promise<unknown>) | undefined {
  const suffix = `formats/${format}/index.ts`
  const key = Object.keys(adapterModules).find((id) => id.replaceAll('\\', '/').endsWith(suffix))
  return key ? (adapterModules[key] as () => Promise<unknown>) : undefined
}

function injectComicTextCss(origin: string | undefined): void {
  if (!origin) return
  const doc = (globalThis as { document?: Document }).document
  if (!doc?.head || !doc.createElement) return
  if (doc.head.querySelector('link[data-comic-pdf-text]')) return
  const link = doc.createElement('link')
  link.rel = 'stylesheet'
  link.href = absoluteUrl(origin, COMIC_PDF_TEXT_CSS_PATH)
  link.setAttribute('data-comic-pdf-text', 'true')
  doc.head.appendChild(link)
}

/**
 * Preflight + open a format adapter root. Files are verified and cached before `import()` so a failed
 * fetch never poisons the document's module map. For PDF, the text-layer CSS subset is linked (only
 * for a comic, never on EPUB).
 */
export async function loadComicFormat<T = unknown>(format: ComicFormat, options: ComicLoadOptions<T> = {}): Promise<T> {
  await warmComicAssets(format, options)
  if (format === 'pdf' && options.injectCss !== false) injectComicTextCss(options.origin ?? currentOrigin())
  const importer = options.importer ?? (importerFor(format) as (() => Promise<T>) | undefined)
  if (!importer) throw new ComicAssetsError('unsupported', [], `no ${format} adapter in this build`)
  return importer()
}

/** One background warms-ahead helper per format; a failure is never kept and is retried later. */
export function createComicPrefetcher(
  format: ComicFormat,
  options: ComicWarmOptions & { connection?: () => Connection; delays?: number[]; later?: (run: () => void, ms: number) => void } = {},
) {
  const connection = options.connection ?? deviceConnection
  // The adapter's own `loadComicFormat`/warm path is used; prefetch only warms the asset group.
  return createReaderPrefetch(() => warmComicAssets(format, options), connection, {
    ...(options.delays ? { delays: options.delays } : {}),
    ...(options.later ? { later: options.later } : {}),
  })
}

const prefetchers = new Map<ComicFormat, ReturnType<typeof createComicPrefetcher>>()

function prefetcherFor(format: ComicFormat) {
  let prefetcher = prefetchers.get(format)
  if (!prefetcher) {
    prefetcher = createComicPrefetcher(format)
    prefetchers.set(format, prefetcher)
  }
  return prefetcher
}

/** Warm the linked/requested format for offline use on idle (online, no Save-Data); never for an EPUB-only member. */
export function prefetchComic(format: ComicFormat): void {
  if (deviceConnection().online === false) return
  prefetcherFor(format).prefetch()
}

/** Read now / Prepare offline: joins a warm on its way and rejects with `ComicAssetsError` when not ready. */
export function ensureComicAssets(format: ComicFormat): Promise<{ files: string[]; bytes: number }> {
  return prefetcherFor(format).ensure().then(() => warmComicAssets(format))
}

/**
 * Structural ZIP container classification for the picker (EPUB vs CBZ by package markers,
 * never by filename). Loads only the shared bounded ZIP module, lazily; never called for an
 * EPUB-marked file, so the EPUB flow requests no comic assets.
 */
export async function classifyComicZip(input: LocalBytes, options: { signal?: AbortSignal } = {}): Promise<'epub' | 'cbz' | 'unknown'> {
  const { classifyZipInput } = await import('@libellus/reader-engine/zip')
  const result = await classifyZipInput(input, { signal: options.signal })
  return result.kind
}

export { emptyComicManifest, parseComicManifest }
