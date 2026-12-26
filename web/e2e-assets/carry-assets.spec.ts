import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import { carryReleaseAssets, POLICY } from '../scripts/carry-assets.mjs'

const env = { CF_PAGES: '1', CF_PAGES_BRANCH: 'production' }
const port = process.env.LIBELLUS_ASSET_FIXTURE_PORT ?? '3103'
const base = `http://127.0.0.1:${port}`
const manifestPath = '/libellus-release-assets.json'
const latestPath = '/_nuxt/builds/latest.json'
const chunk = '/_nuxt/ebook-reader.Ab12_3-d.js'
const dependency = '/_nuxt/Bb12_3-d.js'
const wasm = '/_nuxt/zxing_reader.Cc12_3-d.wasm'
const id = (name: string) => `00000000-0000-4000-8000-00000000000${name}`
const buildTime = Date.UTC(2026, 11, 23)

function startPages(root: string) {
  return spawn(process.execPath, [fileURLToPath(new URL('../e2e/serve.mjs', import.meta.url)), port], {
    env: { LIBELLUS_SERVE_ROOT: root, E2E_BROTLI: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

async function ready(server: ReturnType<typeof startPages>) {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.once('exit', (code) => reject(new Error(`Pages fixture exited (${code})`)))
    server.stderr.on('data', (data) => process.stderr.write(data))
    server.stdout.once('data', () => resolve())
  })
}

async function makeBuild(dir: string, name: string) {
  const root = join(dir, name)
  const worker = `// build ${name}, with no precached lazy files
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))
self.addEventListener('fetch', event => event.respondWith(fetch(event.request)))
`
  await mkdir(join(root, '_nuxt/builds'), { recursive: true })
  await cp(new URL('../public/_headers', import.meta.url), join(root, '_headers'))
  await cp(new URL('../public/_nuxt/404.html', import.meta.url), join(root, '_nuxt/404.html'))
  await writeFile(join(root, latestPath), JSON.stringify({ id: id(name), timestamp: buildTime }))
  await writeFile(join(root, 'sw.js'), worker)
  await writeFile(join(root, 'index.html'), `<!doctype html><h1>Build ${name}</h1>
<button>Load feature</button><output></output>
<script type="module">
  await navigator.serviceWorker.register('/sw.js');
  document.querySelector('button').onclick = async () => {
    const { load } = await import('${chunk}');
    document.querySelector('output').textContent = await load();
  };
</script>`)
  return { root, worker }
}

// Translate the script's fixed source to loopback in the test only. Carry uses
// actual HTTP, including Brotli decoding, and cannot reach any external host.
const localFetch = (url: URL, init: RequestInit) => fetch(new URL(url.pathname + url.search, base), init)

test('an open, SW-controlled build loads its cold chunk and ZXing WASM after a deploy, until pruned', async ({ page, request }) => {
  const dir = await mkdtemp(join(tmpdir(), 'libellus-pages-assets-'))
  const live = join(dir, 'live')
  let server: ChildProcess | undefined
  async function promote(root: string) {
    const next = join(dir, 'next')
    await symlink(root, next, 'dir')
    await rename(next, live)
  }
  try {
    const a = await makeBuild(dir, 'a')
    const b = await makeBuild(dir, 'b')
    const c = await makeBuild(dir, 'c')
    const scanner = await readFile(new URL(import.meta.resolve('zxing-wasm/reader/zxing_reader.wasm')))
    await writeFile(join(a.root, wasm), scanner)
    await writeFile(join(a.root, dependency), `export const scanner = '${wasm}';\n`)
    const lazy = `import { scanner } from './${dependency.split('/').at(-1)}';
export async function load() {
  const module = await WebAssembly.compileStreaming(fetch(scanner));
  return 'ZXing WASM loaded: ' + WebAssembly.Module.exports(module).length + ' exports';
}
`
    await writeFile(join(a.root, chunk), lazy)
    const bAsset = '/_nuxt/Dd12_3-d.js'
    await writeFile(join(b.root, bAsset), 'export const build = "b";\n')

    await promote(a.root)
    const child = startPages(live)
    server = child
    await ready(child)
    expect(await carryReleaseAssets({ output: a.root, env, fetchImpl: localFetch, now: () => buildTime })).toMatchObject({
      reason: 'manifest-mime', copied: 0,
    })

    const cold = new Set([chunk, dependency, wasm])
    const network = new Map<string, number>()
    page.on('response', (res) => {
      const path = new URL(res.url()).pathname
      if (cold.has(path)) network.set(path, res.status())
    })
    let navigations = 0
    page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) navigations++ })
    await page.goto(base)
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true)
    expect(network.size).toBe(0)

    const bTime = buildTime + 40 * 24 * 60 * 60 * 1000 // A was live for 40 quiet days; still the immediate predecessor.
    const transfer = await carryReleaseAssets({ output: b.root, env, fetchImpl: localFetch, now: () => bTime })
    expect(transfer).toMatchObject({ reason: 'ok', copied: 3, missed: 0 })
    expect(await readFile(join(b.root, 'sw.js'))).toEqual(Buffer.from(b.worker))
    await promote(b.root)

    const release = await request.get(`${base}${manifestPath}?check=b`)
    expect(release.status()).toBe(200)
    expect(release.headers()['cache-control']).toBe('no-store')
    const inventory = await release.json()
    expect(inventory.current).toMatchObject({ buildId: id('b'), files: [{ path: bAsset }] })
    expect(inventory.retained).toEqual([{ buildId: id('a'), retiredAt: bTime, files: [dependency, chunk, wasm].map((path) => expect.objectContaining({ path })) }])
    expect(await (await request.get(`${base}${latestPath}`)).json()).toMatchObject({ id: id('b') })
    expect(await (await request.get(base)).text()).toContain('Build b')
    expect(await (await request.get(`${base}/sw.js`)).body()).toEqual(Buffer.from(b.worker))
    const compressed = await fetch(`${base}${chunk}`, { headers: { 'accept-encoding': 'br' } })
    expect(compressed.headers.get('content-encoding')).toBe('br')
    expect(await compressed.text()).toBe(lazy)

    await page.getByRole('button', { name: 'Load feature' }).click()
    await expect(page.locator('output')).toHaveText(/^ZXing WASM loaded: [1-9]\d* exports$/)
    expect(network).toEqual(new Map([[chunk, 200], [dependency, 200], [wasm, 200]]))
    await expect(page.getByRole('heading', { name: 'Build a' })).toBeVisible()
    expect(navigations).toBe(1)

    expect(await carryReleaseAssets({ output: c.root, env, fetchImpl: localFetch, now: () => bTime + POLICY.maxAgeMs })).toMatchObject({
      reason: 'ok', copied: 1, prunedGenerations: 1,
    })
    await promote(c.root)
    for (const path of cold) {
      const gone = await request.get(`${base}${path}?check=pruned`)
      expect(gone.status()).toBe(404)
      expect(await gone.text()).toBe(await readFile(join(c.root, '_nuxt/404.html'), 'utf8'))
    }
    expect((await request.get(`${base}${bAsset}`)).status()).toBe(200)
  } finally {
    if (server?.pid && server.exitCode === null && server.signalCode === null) {
      const exited = once(server, 'exit')
      server.kill()
      await exited
    }
    await rm(dir, { recursive: true, force: true })
  }
})
