import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, posix, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import { readPrecacheManifest, precacheFile } from '../perf/precache'
import { isComicAssetName } from '../comic.assets'

function need<T>(value: T | null | undefined, label = 'value'): NonNullable<T> {
  if (value == null) throw new Error(`${label} is missing`)
  return value as NonNullable<T>
}

/**
 * Manga V1 release-gate build audit, against the real generated static output
 * (`.output-e2e/public`, made by `pnpm e2e:build`). Runs in `e2e-assets`, after the
 * existing build step in `.github/workflows/e2e.yml`; no stack or extra workflow
 * job is needed. The runtime service-worker cold/warm/update checks are in
 * `e2e/comics-release-sw.spec.ts` and `e2e-update/comics-release.spec.ts`.
 *
 *   cd web && pnpm e2e:build
 *   pnpm exec playwright test -c e2e-assets/playwright.config.ts
 */
test.setTimeout(60_000)

const root = resolve(process.env.LIBELLUS_COMIC_BUILD_ROOT ?? fileURLToPath(new URL('../.output-e2e/public', import.meta.url)))
const port = process.env.LIBELLUS_COMIC_ASSET_PORT ?? '3128'

type ManifestFile = { path: string; group: string; kind: string; bytes: number; sha256?: string }
type ManifestGroup = { id: string; revision: string; cacheName: string; files: string[]; bytes: number }
type ComicManifest = { version: number; buildId: string; pdfHelperRevision: string; groups: Record<string, ManifestGroup>; files: ManifestFile[] }

function readSwManifest(sw: string): ComicManifest {
  const match = /`(\{"version":1,"buildId":.*?\})`/.exec(sw)
  if (!match) throw new Error('No comic asset manifest found in sw.js')
  return JSON.parse(need(match[1])) as ComicManifest
}

function fileList(dir: string): string[] {
  return readdirSyncRecursive(dir).map((file) => `/${relative(dir, file).split(sep).join('/')}`)
}
function readdirSyncRecursive(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = join(entry.parentPath ?? dir, entry.name)
    if (entry.isDirectory()) out.push(...readdirSyncRecursive(file))
    else if (entry.isFile()) out.push(file)
  }
  return out
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

async function staticImports(code: string): Promise<string[]> {
  const found: string[] = []
  for (const match of code.matchAll(/(?:from\s*|import\s*)["']([^"']+\.js)["']/g)) {
    if (!need(match[1]).startsWith('.')) continue
    found.push(need(match[1]))
  }
  return found
}

/** Static import closure of entry or a lazy chunk, from the emitted files. */
async function closure(rootPath: string, roots: string[]): Promise<string[]> {
  const seen = new Set<string>()
  const queue = roots.map((path) => posix.normalize(path.startsWith('/') ? path : `/${path}`))
  while (queue.length) {
    const path = need(queue.shift())
    if (seen.has(path)) continue
    seen.add(path)
    const file = join(rootPath, path.replace(/^\//, ''))
    if (!existsSync(file)) throw new Error(`Missing emitted chunk ${path}`)
    const code = await readFile(file, 'utf8')
    for (const spec of await staticImports(code)) {
      const next = posix.normalize(posix.join(posix.dirname(path), spec))
      if (!seen.has(next)) queue.push(next)
    }
  }
  return [...seen].sort()
}

function assertNoComicIn(paths: string[], bodies: Map<string, string>, label: string) {
  for (const path of paths) {
    expect(path, `${label}: comic asset name in closure`).not.toMatch(/\/(?:comic-[^/]+\.(?:js|css)|comic-[a-z]+-worker-[^/]+\.js|comicWorker-[^/]+\.js|pdfjs\/)/)
    const body = bodies.get(path)
    if (!body) continue
    expect(body, `${label}: comic/PDF.js marker in ${path}`).not.toMatch(/PDFDataRangeTransport|pdfjsVersion|__LIBELLUS_COMIC_MANIFEST__|libellus-comic-/)
  }
}

test('the emitted static build keeps comic code, workers and PDF.js helpers out of entry, the EPUB reader and the Workbox precache', async ({ page }) => {
  expect(existsSync(join(root, 'index.html')), `${root}: run pnpm e2e:build first`).toBe(true)
  const html = await readFile(join(root, 'index.html'), 'utf8')
  const sw = await readFile(join(root, 'sw.js'), 'utf8')
  const manifest = await readFile(join(root, 'manifest.webmanifest'), 'utf8')

  const listed = fileList(root)
  expect(listed).toContain('/sw.js')
  expect(html).not.toMatch(/\/_nuxt\/comic|\/pdfjs\//)

  // Entry JS closure: scripts and modulepreload chunks referenced by index.html, followed statically.
  const entryRoots = [...html.matchAll(/(?:src|href)="(\/_nuxt\/[^"]+\.js)"/g)].map((m) => new URL(need(m[1]), 'http://build.invalid').pathname)
  expect(entryRoots.length).toBeGreaterThan(0)
  const entryClosure = await closure(root, entryRoots)
  const entryBodies = new Map(await Promise.all(entryClosure.map(async (path) => [path, await readFile(join(root, path.slice(1)), 'utf8')] as const)))
  assertNoComicIn(entryClosure, entryBodies, 'entry')
  expect(entryClosure.some((path) => /\/comic|pdfjs\//.test(path))).toBe(false)

  // Prose `ebook-reader` closure: no comic shared/format code, worker or helper.
  const prose = listed.filter((path) => /^\/_nuxt\/ebook-reader\.[^/]+\.js$/.test(path))
  expect(prose).toHaveLength(1)
  const proseClosure = await closure(root, prose)
  const proseBodies = new Map(await Promise.all(proseClosure.map(async (path) => [path, await readFile(join(root, path.slice(1)), 'utf8')] as const)))
  assertNoComicIn(proseClosure, proseBodies, 'prose reader')
  expect(proseClosure.some((path) => /\/comic|pdfjs\//.test(path))).toBe(false)

  // Workbox precache: none of the comic groups, workers or the PDF.js helper tree is precached.
  const fileSet = new Set(listed.map((path) => path.slice(1)))
  const precache = readPrecacheManifest(sw)
  expect(precache.length).toBeGreaterThan(0)
  const precachedPaths = precache.map((entry) => `/${precacheFile(entry.url, fileSet)}`)
  for (const path of precachedPaths) {
    expect(isComicAssetName(path) || path.startsWith('/pdfjs/') || /\/comicWorker-[^/]+\.js$/.test(path), `precache holds comic asset ${path}`).toBe(false)
  }
  for (const path of precachedPaths.filter((p) => /\.(?:js|css)$/.test(p))) {
    const body = await readFile(join(root, path.slice(1)), 'utf8')
    expect(body, `precache holds comic code under generic name ${path}`).not.toMatch(/PDFDataRangeTransport|pdfjsVersion|__LIBELLUS_COMIC_MANIFEST__|libellus-comic-/)
  }

  // The build-injected manifest lists the complete comic closure, and the service worker carries every cache route.
  const comic = readSwManifest(sw)
  expect(comic.version).toBe(1)
  expect(comic.buildId).toBeTruthy()
  expect(Object.keys(comic.groups).sort()).toEqual(['pdf', 'shared'])
  for (const group of ['shared', 'pdf']) {
    expect(need(comic.groups[group]).files.length, `${group} group is empty`).toBeGreaterThan(0)
    expect(need(comic.groups[group]).bytes).toBeLessThanOrEqual(32 * 1024 * 1024)
    expect(sw).toContain(need(comic.groups[group]).cacheName)
    for (const path of need(comic.groups[group]).files) expect(listed, `manifest file missing ${path}`).toContain(path)
  }
  const manifestFiles = new Set(comic.files.map((file) => file.path))
  expect(listed.filter((path) => /\/comic-(?:cbz|images)(?:[.-]|$)/.test(path))).toEqual([])
  expect(comic.files.filter((file) => /\/comic-(?:cbz|images)(?:[.-]|$)/.test(file.path))).toEqual([])
  for (const path of precachedPaths) expect(manifestFiles.has(path), `${path} is both comic manifest and precache`).toBe(false)
  const pdfNotices = [
    '/pdfjs/LICENSE',
    '/pdfjs/cmaps/LICENSE',
    '/pdfjs/iccs/LICENSE',
    '/pdfjs/standard_fonts/LICENSE_FOXIT',
    '/pdfjs/standard_fonts/LICENSE_LIBERATION',
    '/pdfjs/wasm/LICENSE_JBIG2',
    '/pdfjs/wasm/LICENSE_OPENJPEG',
    '/pdfjs/wasm/LICENSE_PDFJS_JBIG2',
    '/pdfjs/wasm/LICENSE_PDFJS_OPENJPEG',
    '/pdfjs/wasm/LICENSE_QCMS',
    '/pdfjs/wasm/LICENSE_PDFJS_QCMS',
  ]
  const pdfAll = listed.filter((path) => path.startsWith('/pdfjs/'))
  expect(pdfAll).toEqual(expect.arrayContaining(pdfNotices))
  expect(pdfAll.some((path) => /QUICKJS/i.test(path))).toBe(false)
  expect(comic.files.some((file) => pdfNotices.includes(file.path))).toBe(false)
  const pdfHelpers = pdfAll.filter((path) => !pdfNotices.includes(path))
  expect(pdfHelpers.length).toBeGreaterThan(100)
  expect(comic.files.filter((file) => file.path.startsWith('/pdfjs/')).map((file) => file.path).sort()).toEqual(pdfHelpers.sort())
  for (const file of comic.files) {
    const bytes = await readFile(join(root, file.path.slice(1)))
    expect(bytes.length, `${file.path} byte count`).toBeGreaterThan(0)
    if (file.bytes > 0) expect(bytes.length, `${file.path} bytes vs manifest`).toBe(file.bytes)
    if (file.sha256) expect(sha256(bytes), `${file.path} sha256`).toBe(file.sha256)
    if (file.path.startsWith('/_nuxt/comic-')) expect(bytes.toString('utf8', 0, Math.min(bytes.length, 2))).not.toMatch(/^</)
  }

  // Manifest and share target unchanged: comics add no Share target or accepted MIME/file handler.
  const pwa = JSON.parse(manifest)
  expect(pwa.share_target).toEqual({
    action: '/share',
    method: 'POST',
    enctype: 'multipart/form-data',
    params: {
      title: 'title',
      text: 'text',
      url: 'url',
      files: [{ name: 'ebooks', accept: ['.epub', 'application/epub+zip'] }],
    },
  })
  expect(pwa.file_handlers).toBeUndefined()
  expect(manifest).not.toMatch(/application\/pdf|comicbook|image\/jpeg|image\/webp|application\/zip/)

  // The real static server + real service worker: the Workbox precache holds no comic or PDF.js entries,
  // and a normal initial load asks for none either. (No stack: only the cached shell page is opened.)
  const server = spawn(process.execPath, [fileURLToPath(new URL('../e2e/serve.mjs', import.meta.url)), port], {
    env: {
      ...process.env,
      LIBELLUS_SERVE_ROOT: root,
      NUXT_PUBLIC_SUPABASE_URL: process.env.NUXT_PUBLIC_SUPABASE_URL ?? 'http://127.0.0.1:55321',
      NUXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NUXT_PUBLIC_SUPABASE_ANON_KEY ?? 'local-anon-key',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  try {
    await new Promise<void>((ready, reject) => {
      server.once('error', reject)
      server.once('exit', (code) => reject(new Error(`Static fixture exited (${code})`)))
      need(server.stdout).once('data', () => ready())
    })
    const requests: string[] = []
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname
      if (path.startsWith('/_nuxt/comic') || path.startsWith('/pdfjs/')) requests.push(path)
    })
    const response = await page.goto(`http://127.0.0.1:${port}/sign-in`)
    expect(response?.status()).toBe(200)
    await expect(page.getByTestId('signIn.email')).toBeVisible()
    await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state)).toBe('activated')
    const cached = await page.evaluate(async () => {
      const entries: { name: string; path: string; status: number }[] = []
      for (const name of await caches.keys()) {
        if (!name.startsWith('libellus-comic-')) continue
        entries.push({ name, path: 'comic-cache-present', status: 0 })
      }
      for (const name of await caches.keys()) {
        if (!name.startsWith('workbox-precache-')) continue
        const cache = await caches.open(name)
        for (const key of await cache.keys()) {
          const res = await cache.match(key)
          entries.push({ name, path: new URL(key.url).pathname, status: res?.status ?? 0 })
        }
      }
      return entries
    })
    expect(cached.filter((entry) => entry.path === 'comic-cache-present')).toEqual([])
    for (const entry of cached) {
      expect(isComicAssetName(entry.path) || entry.path.startsWith('/pdfjs/') || /\/comicWorker-[^/]+\.js$/.test(entry.path), `Workbox cache has ${entry.path}`).toBe(false)
      expect(entry.status).toBe(200)
    }
    expect(requests).toEqual([])
  } finally {
    if (server.pid && server.exitCode === null && server.signalCode === null) {
      const exited = new Promise<void>((resolveExit) => server.once('exit', () => resolveExit()))
      server.kill()
      await exited
    }
  }
})
