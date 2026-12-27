/**
 * Build side of the comic reader's lazy assets (B1): emits the pinned PDF.js helper tree and text CSS
 * into the static output, records the build's complete comic asset closure (shared surface + format
 * code/worker/helpers) in a build-injected manifest, validates it, and feeds the same manifest to the
 * service worker's revisioned CacheFirst routes.
 *
 * Node-only (node:fs/crypto/path, nuxt/kit); the shared constants and runtime checks live in
 * comic.assets.ts.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineNuxtModule } from 'nuxt/kit'
import {
  COMIC_ASSET_CACHE_LIMIT_BYTES,
  COMIC_GROUPS,
  COMIC_MANIFEST_MARKER,
  COMIC_PDF_HELPER_DIRS,
  COMIC_PDF_HELPER_ROOT,
  COMIC_PDF_TEXT_CSS_PATH,
  comicAssetPathGroup,
  comicGroupCacheName,
  comicGroupForModule,
  emptyComicManifest,
  isComicAssetName,
  isComicImplementationModule,
  isSafeSameOriginPath,
  type ComicAssetFile,
  type ComicAssetGroupId,
  type ComicAssetKind,
  type ComicAssetsManifest,
} from './comic.assets'
import { readPrecacheManifest, precacheFile } from './perf/precache'

const HERE = dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)

export interface ComicHelperSet {
  files: ComicAssetFile[]
  sources: Map<string, Buffer>
  /** Licence/notice files copied into `/pdfjs/**` but kept out of the runtime manifest/cache closure. */
  notices: readonly string[]
  pdfHelperRevision: string
}

/** Minimal pure bundle shape, as Rollup/Rolldown hands it to generateBundle (tests build one directly). */
export type BundleChunk = {
  type: 'chunk'
  fileName: string
  name?: string
  facadeModuleId?: string | null
  isEntry?: boolean
  imports?: string[]
  modules?: Record<string, unknown>
  viteMetadata?: { importedCss?: Iterable<string> }
  code?: string
}
export type BundleAsset = { type: 'asset'; fileName: string; source?: string | Uint8Array }
export type Bundle = Record<string, BundleChunk | BundleAsset>

function sha256(bytes: Buffer | string): string {
  return createHash('sha256').update(bytes).digest('hex')
}

const PDFJS_WASM_NOTICES = [
  'LICENSE_JBIG2',
  'LICENSE_OPENJPEG',
  'LICENSE_PDFJS_JBIG2',
  'LICENSE_PDFJS_OPENJPEG',
  'LICENSE_QCMS',
  'LICENSE_PDFJS_QCMS',
] as const

const PDFJS_FONT_NOTICES = ['LICENSE_FOXIT', 'LICENSE_LIBERATION'] as const

/**
 * Reads the pinned PDF.js runtime helper files (CMaps, standard fonts, ICC and non-QuickJS WASM/fallbacks),
 * their licence/notice files, and our text CSS subset.
 */
export async function readComicHelpers(): Promise<ComicHelperSet> {
  const root = dirname(require.resolve('pdfjs-dist/package.json'))
  const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { version?: string }
  const files: ComicAssetFile[] = []
  const sources = new Map<string, Buffer>()
  for (const dir of COMIC_PDF_HELPER_DIRS) {
    const entries = await readdir(join(root, dir), { withFileTypes: true })
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isFile()) continue
      const name = entry.name
      let kind: ComicAssetKind | null = null
      if (dir === 'cmaps' && /\.bcmap$/.test(name)) kind = 'cmap'
      else if (dir === 'standard_fonts' && /\.(?:pfb|ttf)$/.test(name)) kind = 'font'
      else if (dir === 'iccs' && /\.icc$/.test(name)) kind = 'icc'
      else if (dir === 'wasm' && /\.wasm$/.test(name) && !/^quickjs/i.test(name)) kind = 'wasm'
      else if (dir === 'wasm' && /_nowasm_fallback\.js$/.test(name) && !/^quickjs/i.test(name)) kind = 'code'
      if (!kind) continue
      const body = await readFile(join(root, dir, name))
      const path = `${COMIC_PDF_HELPER_ROOT}/${dir}/${name}`
      files.push({ path, group: 'pdf', kind, bytes: body.length, sha256: sha256(body) })
      sources.set(path, body)
    }
  }
  const textCss = await readFile(join(HERE, 'comic-pdf-text.css'))
  files.push({ path: COMIC_PDF_TEXT_CSS_PATH, group: 'pdf', kind: 'style', bytes: textCss.length, sha256: sha256(textCss) })
  sources.set(COMIC_PDF_TEXT_CSS_PATH, textCss)

  const notices: string[] = []
  const addNotice = async (relativePath: string, path: string) => {
    let body: Buffer
    try {
      body = await readFile(join(root, relativePath))
    } catch (error) {
      throw new Error(`[comic] PDF.js licence file is missing: ${relativePath}`, { cause: error })
    }
    if (!body.length) throw new Error(`[comic] PDF.js licence file is empty: ${relativePath}`)
    sources.set(path, body)
    notices.push(path)
  }
  await addNotice('LICENSE', `${COMIC_PDF_HELPER_ROOT}/LICENSE`)
  for (const dir of ['cmaps', 'iccs'] as const) {
    await addNotice(`${dir}/LICENSE`, `${COMIC_PDF_HELPER_ROOT}/${dir}/LICENSE`)
  }
  const fontNotices = (await readdir(join(root, 'standard_fonts'), { withFileTypes: true }))
    .filter((entry) => entry.isFile() && /^LICEN[CS]E(?:[._-][A-Za-z0-9._-]*)?$/i.test(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b))
  for (const required of PDFJS_FONT_NOTICES) {
    if (!fontNotices.includes(required)) throw new Error(`[comic] PDF.js licence file is missing: standard_fonts/${required}`)
  }
  for (const name of fontNotices) await addNotice(`standard_fonts/${name}`, `${COMIC_PDF_HELPER_ROOT}/standard_fonts/${name}`)
  for (const name of PDFJS_WASM_NOTICES) await addNotice(`wasm/${name}`, `${COMIC_PDF_HELPER_ROOT}/wasm/${name}`)

  const revisionBasis = [
    `pdfjs-dist@${pkg.version ?? 'unknown'}`,
    ...files.toSorted((a, b) => (a.path > b.path) - (a.path < b.path)).map((file) => `${file.path}:${file.bytes}:${file.sha256}`),
  ].join('\n')
  return { files, sources, notices: notices.toSorted((a, b) => (a > b) - (a < b)), pdfHelperRevision: sha256(revisionBasis).slice(0, 12) }
}

function chunkGroup(chunk: BundleChunk): ComicAssetGroupId | null {
  const facade = comicGroupForModule(chunk.facadeModuleId)
  if (facade) return facade
  const groups = new Set<ComicAssetGroupId>()
  for (const id of Object.keys(chunk.modules ?? {})) {
    const group = comicGroupForModule(id)
    if (group) groups.add(group)
  }
  if (groups.size === 1) return [...groups][0]!
  if (groups.size > 1) return groups.has('pdf') ? 'pdf' : groups.has('cbz') ? 'cbz' : groups.has('images') ? 'images' : 'shared'
  return null
}

function chunkHasComicModule(chunk: BundleChunk): boolean {
  if (comicGroupForModule(chunk.facadeModuleId)) return true
  return Object.keys(chunk.modules ?? {}).some((id) => comicGroupForModule(id) !== null)
}

function assetBytes(asset: BundleAsset): number {
  const source = asset.source
  if (typeof source === 'string') return Buffer.byteLength(source)
  if (source instanceof Uint8Array) return source.length
  return 0
}

function groupFileList(files: readonly ComicAssetFile[], id: ComicAssetGroupId): ComicAssetFile[] {
  return files.filter((file) => file.group === id).toSorted((a, b) => (a.path > b.path) - (a.path < b.path))
}

/** Pure manifest builder: deterministic group revisions and cache names from build id + helper revision + files. */
export function buildComicManifest({
  buildId = '',
  pdfHelperRevision,
  files,
}: {
  buildId?: string
  pdfHelperRevision: string
  files: readonly ComicAssetFile[]
}): ComicAssetsManifest {
  const seen = new Set<string>()
  for (const file of files) {
    if (!isSafeSameOriginPath(file.path)) throw new Error(`[comic] unsafe asset path: ${file.path}`)
    if (seen.has(file.path)) throw new Error(`[comic] duplicate asset path: ${file.path}`)
    seen.add(file.path)
    const byPath = comicAssetPathGroup(file.path)
    if (byPath !== file.group) throw new Error(`[comic] asset ${file.path} belongs to ${byPath ?? 'no group'}, not ${file.group}`)
  }
  const sorted = [...files].toSorted((a, b) => COMIC_GROUPS.indexOf(a.group) - COMIC_GROUPS.indexOf(b.group) || (a.path > b.path) - (a.path < b.path))
  const groups = {} as Record<ComicAssetGroupId, ComicAssetsManifest['groups'][ComicAssetGroupId]>
  for (const id of COMIC_GROUPS) {
    const groupFiles = groupFileList(sorted, id)
    const bytes = groupFiles.reduce((sum, file) => sum + file.bytes, 0)
    if (bytes > COMIC_ASSET_CACHE_LIMIT_BYTES) throw new Error(`[comic] ${id} asset group is ${bytes} bytes, above the ${COMIC_ASSET_CACHE_LIMIT_BYTES} byte cache budget`)
    const basis = [
      `build:${buildId}`,
      `pdf:${pdfHelperRevision}`,
      `group:${id}`,
      ...groupFiles.map((file) => `${file.path}:${file.bytes}:${file.sha256 ?? ''}`),
    ].join('\n')
    const revision = sha256(basis).slice(0, 12)
    groups[id] = {
      id,
      revision,
      cacheName: comicGroupCacheName(id, revision),
      files: groupFiles.map((file) => file.path),
      bytes,
    }
  }
  return { version: 1, buildId, pdfHelperRevision, groups, files: sorted }
}

/**
 * Collects the comic asset closure from one client bundle: comic package/PDF.js chunks (static imports and
 * imported CSS), naturally named format workers, and the fixed PDF.js helper tree + text CSS.
 */
export function collectComicManifest({
  bundle,
  helpers,
  buildId = '',
}: {
  bundle: Bundle
  helpers: ComicHelperSet
  buildId?: string
}): { manifest: ComicAssetsManifest; replacedCodeChunks: number } {
  const files = new Map<string, ComicAssetFile>()
  const add = (file: ComicAssetFile) => {
    const existing = files.get(file.path)
    if (existing && (existing.group !== file.group || existing.kind !== file.kind)) {
      throw new Error(`[comic] conflicting manifest entries for ${file.path}`)
    }
    if (!existing) files.set(file.path, file)
  }

  for (const file of helpers.files) add(file)

  const chunks = new Map<string, BundleChunk>()
  for (const [key, item] of Object.entries(bundle)) {
    if (item.type === 'chunk') chunks.set(item.fileName ?? key, item)
    else if (item.type === 'asset') {
      const fileName = item.fileName ?? key
      const worker = /(?:^|\/)comic-(pdf|cbz|images)-worker-[^/]+\.js$/.exec(fileName)?.[1] as ComicAssetGroupId | undefined
      if (worker) add({ path: `/${fileName.replace(/^\/+/, '')}`, group: worker, kind: 'worker', bytes: assetBytes(item) })
    }
  }

  const addChunk = (chunk: BundleChunk, groupOverride?: ComicAssetGroupId) => {
    const group = groupOverride ?? chunkGroup(chunk)
    if (!group) return
    const path = `/${chunk.fileName.replace(/^\/+/, '')}`
    // Vite/Rolldown serializes and minifies chunks/CSS after generateBundle collected this manifest (and a
    // marker chunk grows when the marker becomes the manifest JSON), so their final byte length is unknown
    // here: leave it 0 (MIME/magic/body verified at warm, with the content hash in the path guarding staleness).
    add({ path, group, kind: 'code', bytes: 0 })
    for (const css of chunk.viteMetadata?.importedCss ?? []) {
      const cssPath = `/${String(css).replace(/^\/+/, '')}`
      add({ path: cssPath, group, kind: 'style', bytes: 0 })
    }
    // Static import closure: comic-specific dependencies travel with the group; generic app-shell chunks are already precached.
    for (const imported of chunk.imports ?? []) {
      const next = chunks.get(imported)
      if (!next) continue
      if (chunkHasComicModule(next) || /(?:^|\/)comic-(?:shared|pdf|cbz|images)(?:[.-]|$)/.test(next.fileName)) addChunk(next, chunkGroup(next) ?? group)
    }
  }

  for (const chunk of chunks.values()) if (chunkHasComicModule(chunk)) addChunk(chunk)

  // Any comic-specific chunk with a generic filename (future bundler split) is still tracked; naming/precache validation will flag it.
  for (const chunk of chunks.values()) {
    const path = `/${chunk.fileName.replace(/^\/+/, '')}`
    if (!files.has(path) && (isComicAssetName(path) || Object.keys(chunk.modules ?? {}).some((id) => isComicImplementationModule(id)))) {
      const group = chunkGroup(chunk) ?? comicAssetPathGroup(path)
      if (group) add({ path, group, kind: 'code', bytes: 0 })
    }
  }

  let replacedCodeChunks = 0
  const escapeForCode = (value: string) => value.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll("'", "\\'")
  for (const chunk of chunks.values()) {
    if (chunk.code?.includes(COMIC_MANIFEST_MARKER)) replacedCodeChunks++
  }
  const manifest = buildComicManifest({ buildId, pdfHelperRevision: helpers.pdfHelperRevision, files: [...files.values()] })
  const written = escapeForCode(JSON.stringify(manifest))
  for (const chunk of chunks.values()) {
    if (chunk.code?.includes(COMIC_MANIFEST_MARKER)) chunk.code = chunk.code.replaceAll(COMIC_MANIFEST_MARKER, written)
  }
  // Naming gate: every non-helper comic file must use the comic-<group>/comic-<format>-worker naming
  // (or the fixed /pdfjs tree), so precache globs and stale recovery stay reliable.
  for (const file of manifest.files) {
    if (file.path.startsWith(`${COMIC_PDF_HELPER_ROOT}/`)) continue
    if (!/(?:^|\/)comic-(?:shared|pdf|cbz|images)(?:[.-][^/]*)?\.(?:js|css)$/.test(file.path)) {
      throw new Error(`[comic] emitted comic asset has an unprefixed name: ${file.path}. Name comic chunks via comicChunkFileName and workers comic-<format>-worker.ts.`)
    }
  }
  const codeFiles = manifest.files.filter((file) => !file.path.startsWith(`${COMIC_PDF_HELPER_ROOT}/`))
  if (codeFiles.length && replacedCodeChunks === 0) {
    throw new Error('[comic] comic code chunks were emitted but no chunk carries the comic manifest marker (import app/utils/comicChunks.ts, not format modules directly)')
  }
  return { manifest, replacedCodeChunks }
}

interface ComicBuildState {
  manifest: ComicAssetsManifest | null
  helpers: ComicHelperSet | null
}
function state(): ComicBuildState {
  const key = Symbol.for('libellus.comic.assets.state')
  const holder = globalThis as unknown as Record<symbol, ComicBuildState | undefined>
  return (holder[key] ??= { manifest: null, helpers: null })
}

/** Minimal rendered-chunk shape Rolldown/Rollup hand to `augmentChunkHash` (tests build one directly). */
export type ManifestChunkLike = {
  moduleIds?: readonly string[]
  facadeModuleId?: string | null
}

const COMIC_MANIFEST_MODULE = /(?:^|\/)app\/utils\/comicChunks\.ts$/

/** Whether a rendered chunk carries the build-injected comic manifest (`app/utils/comicChunks.ts`). */
export function chunkCarriesComicManifest(chunk: ManifestChunkLike): boolean {
  if (typeof chunk.facadeModuleId === 'string' && COMIC_MANIFEST_MODULE.test(chunk.facadeModuleId)) return true
  return (chunk.moduleIds ?? []).some((id) => COMIC_MANIFEST_MODULE.test(id))
}

/**
 * Extra hash input for a chunk: the manifest-bearing chunk's filename must change with the build (buildId),
 * so an old shell keeps its own carried manifest path while a new deploy gets a new one. Other chunks get
 * no extra input.
 */
export function comicManifestChunkHash(chunk: ManifestChunkLike, buildId: string): string | undefined {
  return buildId && chunkCarriesComicManifest(chunk) ? `comic-manifest-${buildId}` : undefined
}

/**
 * `buildSW.define` value for the comic manifest. It is an object with `toJSON`, not a snapshot string:
 * PWA serializes define values when it builds the worker (after the client generateBundle), so the
 * manifest computed from the client's chunks/worker/helper closure is what the worker receives.
 */
export function comicSwDefine(): { __LIBELLUS_COMIC_MANIFEST__: { toJSON(): string } } {
  return {
    __LIBELLUS_COMIC_MANIFEST__: {
      toJSON: () => JSON.stringify(state().manifest ?? emptyComicManifest()),
    },
  }
}

function listFiles(root: string): string[] {
  const entries = readdirSyncRecursive(root)
  return entries.map((file) => `/${relative(root, file).split(sep).join('/')}`)
}
function readdirSyncRecursive(dir: string): string[] {
  const out: string[] = []
  for (const entry of require('node:fs').readdirSync(dir, { withFileTypes: true }) as { name: string; parentPath: string; isDirectory(): boolean; isFile(): boolean }[]) {
    const file = join(entry.parentPath ?? dir, entry.name)
    if (entry.isDirectory()) out.push(...readdirSyncRecursive(file))
    else if (entry.isFile()) out.push(file)
  }
  return out
}

/** Final-output validation (build:done): every manifest file and required PDF.js licence file exists; Workbox precache holds no comic/PDF.js asset. */
export async function validateComicOutput({ publicDir, manifest, notices }: { publicDir: string; manifest: ComicAssetsManifest; notices: readonly string[] }): Promise<void> {
  if (!existsSync(publicDir)) return
  const paths = new Set(listFiles(publicDir))
  const manifestPaths = new Set(manifest.files.map((file) => file.path))
  for (const file of manifest.files) {
    if (!paths.has(file.path)) throw new Error(`[comic] emitted output is missing manifest asset ${file.path}`)
    const size = (await stat(join(publicDir, file.path))).size
    if (file.bytes > 0 && size !== file.bytes) throw new Error(`[comic] output asset ${file.path} is ${size} bytes, manifest says ${file.bytes}`)
    if (size <= 0) throw new Error(`[comic] output asset ${file.path} is empty`)
  }
  for (const path of notices) {
    if (!paths.has(path)) throw new Error(`[comic] emitted output is missing PDF.js licence file ${path}`)
    const size = (await stat(join(publicDir, path))).size
    if (size <= 0) throw new Error(`[comic] output PDF.js licence file ${path} is empty`)
  }
  const swPath = join(publicDir, 'sw.js')
  if (!existsSync(swPath)) throw new Error('[comic] output has no service worker sw.js')
  const sw = readFileSync(swPath, 'utf8')
  const filePaths = new Set([...paths].map((path) => path.slice(1)))
  const precache = readPrecacheManifest(sw)
  for (const entry of precache) {
    let resolved: string
    try {
      resolved = precacheFile(entry.url, filePaths)
    } catch {
      // Workbox may name route HTML extensionless; only files present matter here.
      continue
    }
    const path = `/${resolved}`
    if (manifestPaths.has(path) || isComicAssetName(path)) {
      throw new Error(`[comic] Workbox precache contains comic asset ${path} (check globIgnores/comicAssets().globIgnores)`)
    }
    if (/\.(?:js|css)$/.test(path)) {
      const body = readFileSync(join(publicDir, path), 'utf8')
      if (/PDFDataRangeTransport|pdfjsVersion|__LIBELLUS_COMIC_MANIFEST__/.test(body)) {
        throw new Error(`[comic] Workbox precache contains a comic/PDF.js chunk under a generic name ${path}`)
      }
    }
  }
  for (const id of COMIC_GROUPS) {
    const group = manifest.groups[id]
    if (group.files.length && !sw.includes(group.cacheName)) {
      throw new Error(`[comic] service worker is missing the ${id} comic cache route (${group.cacheName})`)
    }
  }
  if (/(?:^|\/)comic-(?:shared|pdf|cbz|images)/.test(readFileSync(join(publicDir, 'index.html'), 'utf8'))) {
    throw new Error('[comic] entry HTML references a comic asset')
  }
}

export const comicAssetsModule = defineNuxtModule({
  meta: { name: 'libellus-comic-assets' },
  async setup(_options, nuxt) {
    const helpers = await readComicHelpers()
    state().helpers = helpers
    state().manifest = null
    // Nuxt may clone the config object; keep the resolved PWA define entry pointing at the lazy serializer too.
    const pwaDefine = (nuxt.options as { pwa?: { buildSW?: { define?: Record<string, unknown> } } }).pwa?.buildSW?.define
    if (pwaDefine) pwaDefine.__LIBELLUS_COMIC_MANIFEST__ = comicSwDefine().__LIBELLUS_COMIC_MANIFEST__
    nuxt.options.vite.plugins ??= []
    const currentBuildId = () => {
      const buildId = (nuxt.options as { buildId?: unknown }).buildId
      return typeof buildId === 'string' ? buildId : ''
    }
    nuxt.options.vite.plugins.push({
      name: 'libellus-comic-assets',
      applyToEnvironment: (environment: { name: string }) => environment.name === 'client',
      augmentChunkHash(chunk: ManifestChunkLike) {
        return comicManifestChunkHash(chunk, currentBuildId())
      },
      generateBundle(_options: unknown, bundle: Bundle) {
        const { manifest } = collectComicManifest({ bundle, helpers, buildId: currentBuildId() })
        state().manifest = manifest
      },
    })
    nuxt.options.vite.plugins.push({
      name: 'libellus-comic-assets-dev',
      apply: 'serve' as const,
      configureServer(server: { middlewares: { use(fn: (req: { url?: string }, res: { statusCode: number; setHeader(name: string, value: string): void; end(body: Buffer): void }, next: () => void) => void): void } }) {
        const types: Record<string, string> = {
          '.js': 'text/javascript; charset=utf-8',
          '.css': 'text/css; charset=utf-8',
          '.wasm': 'application/wasm',
          '.ttf': 'font/ttf',
          '.bcmap': 'application/octet-stream',
          '.pfb': 'application/octet-stream',
          '.icc': 'application/octet-stream',
          '.txt': 'text/plain; charset=utf-8',
        }
        const notice = /(?:^|\/)(?:LICEN[CS]E|NOTICE)(?:_[^/]+)?$/i
        server.middlewares.use((req, res, next) => {
          const path = (req.url ?? '').split('?', 1)[0]!
          const body = helpers.sources.get(path)
          if (!body) return next()
          const ext = /\.[a-z0-9]+$/i.exec(path)?.[0]?.toLowerCase() ?? ''
          res.statusCode = 200
          res.setHeader('content-type', notice.test(path) ? 'text/plain; charset=utf-8' : types[ext] ?? 'application/octet-stream')
          res.setHeader('x-content-type-options', 'nosniff')
          res.end(body)
        })
      },
    })

    nuxt.hook('nitro:build:public-assets', async (nitro: { options: { output: { publicDir: string } } }) => {
      if (nuxt.options.dev) return
      const manifest = state().manifest
      if (!manifest) return
      const publicDir = nitro.options.output.publicDir
      // The static output is the exact directory Pages uploads: write the fixed same-origin helper tree
      // here (after Nitro copies the client build/public assets, before validation and postgenerate carry)
      // rather than committing it.
      for (const [path, source] of helpers.sources) {
        const dest = join(publicDir, path.slice(1))
        await mkdir(dirname(dest), { recursive: true })
        await writeFile(dest, source)
      }
      await validateComicOutput({ publicDir, manifest, notices: helpers.notices })
    })
  },
})
