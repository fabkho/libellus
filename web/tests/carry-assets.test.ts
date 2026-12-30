import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { carryReleaseAssets, POLICY } from '../scripts/carry-assets.mjs'

const must = <T>(value: T | null | undefined): T => { if (value == null) throw new Error('expected a value'); return value }

const source = 'https://libellus-3q1.pages.dev'
const releasePath = '/libellus-release-assets.json'
const latestPath = '/_nuxt/builds/latest.json'
const production = { CF_PAGES: '1', CF_PAGES_BRANCH: 'production' }
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const now = Date.UTC(2026, 11, 23)
const day = 24 * 60 * 60 * 1000
const old = '/_nuxt/ebook-reader.Ab12_3-d.js'
const fresh = '/_nuxt/Bb12_3-d.js'
const worker = '/_nuxt/worker-Cc12_3-d.js'
const wasm = '/_nuxt/zxing_reader.Dd12_3-d.wasm'
const font = `/_fonts/${'E'.repeat(87)}.woff2`

function entry(path: string, text = path) {
  return { path, bytes: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex') }
}
const generation = (n: number, daysAgo: number, files: ReturnType<typeof entry>[]) => ({
  buildId: id(n), retiredAt: now - daysAgo * day, files,
})
const released = (files = [entry(old)], retained: ReturnType<typeof generation>[] = []) => ({
  version: 1, current: { buildId: id(2), files }, retained,
})

let dir: string
let root: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'libellus-carry-test-'))
  root = join(dir, 'public')
  await put(latestPath, JSON.stringify({ id: id(1), timestamp: now }))
  await put(fresh)
  await put('/sw.js', 'current worker')
})
afterEach(async () => rm(dir, { recursive: true, force: true }))

async function put(path: string, value = path) {
  const file = join(root, path)
  await mkdir(join(file, '..'), { recursive: true })
  await writeFile(file, value)
}
const manifest = async () => JSON.parse(await readFile(join(root, releasePath), 'utf8'))
const currentOnly = () => ({ version: 1, current: { buildId: id(1), files: [entry(fresh)] }, retained: [] })
const run = (options?: Partial<Parameters<typeof carryReleaseAssets>[0]>) => carryReleaseAssets({
  output: root, env: production, now: () => now, log: vi.fn(), ...options,
  fetchImpl: options?.fetchImpl ?? vi.fn(async () => { throw new Error('test has no network') }),
})

function fixture(
  release: unknown = released(),
  asset: (path: string) => Response | Promise<Response> = (path) => {
    const mime = path.endsWith('.wasm') ? 'application/wasm' : path.endsWith('.woff2') ? 'font/woff2' : 'text/javascript'
    return new Response(path, { headers: { 'content-type': mime } })
  },
) {
  const queries = new Set<string>()
  return vi.fn(async (url: URL, init: RequestInit) => {
    expect(url.origin).toBe(source)
    expect(url.username + url.password).toBe('')
    expect(init).toMatchObject({ cache: 'no-store', credentials: 'omit', redirect: 'manual' })
    expect(url.search).toMatch(/^\?v=[0-9a-f-]+$/)
    expect(queries.has(url.search)).toBe(false)
    queries.add(url.search)
    if (url.pathname === releasePath) return Response.json(release)
    if (url.pathname === latestPath) return Response.json({ id: id(2), timestamp: now - 80 * day })
    return asset(url.pathname)
  })
}
const paths = (fetchImpl: ReturnType<typeof fixture>) => fetchImpl.mock.calls.map(([url]) => url.pathname)

describe('Pages release asset carry-over', () => {
  it.each([{}, { CF_PAGES: 'true', CF_PAGES_BRANCH: 'production' }, { CF_PAGES: '1', CF_PAGES_BRANCH: 'main' }])(
    'does not read output or fetch outside production (%j)', async (env) => {
      const fetchImpl = fixture()
      expect(await run({ output: join(dir, 'not-built'), env, fetchImpl })).toMatchObject({ reason: 'not-production' })
      expect(fetchImpl).not.toHaveBeenCalled()
    },
  )

  it('seeds only the new inventory on first cutover (Pages SPA fallback)', async () => {
    const fetchImpl = vi.fn(async () => new Response('<html>shell</html>', { headers: { 'content-type': 'text/html' } }))
    expect(await run({ fetchImpl })).toMatchObject({ reason: 'manifest-mime', copied: 0 })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(await manifest()).toEqual(currentOnly())
    expect(await readFile(join(root, '/sw.js'), 'utf8')).toBe('current worker')
  })

  it('publishes the new manifest without fetching when carry is switched off', async () => {
    const fetchImpl = fixture()
    expect(await run({ env: { ...production, LIBELLUS_DISABLE_ASSET_CARRY: '1' }, fetchImpl })).toMatchObject({ reason: 'disabled', copied: 0 })
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(await manifest()).toEqual(currentOnly())
  })

  it('inventories only observed hashed asset formats, not fixed files, and accepts a linked output root', async () => {
    const css = '/_nuxt/_key_.Aa12_3-d.css'
    const woff = '/_nuxt/geist-latin-400-normal.Aa12_3-d.woff'
    const comicWorker = '/_nuxt/comic-pdf-worker-Ab12_3-d.js'
    const stagingWorker = '/_nuxt/comicWorker-Ab12_3-d.js'
    for (const asset of [old, worker, wasm, font, css, woff, comicWorker, stagingWorker]) await put(asset)
    for (const asset of [
      '/_nuxt/404.html', '/_nuxt/entry.Aa12_3-d.js.map', '/_nuxt/builds/meta/Aa12_3-d.js',
      '/_nuxt/_payload.Aa12_3-d.json', '/_nuxt/sw-share.js', '/_nuxt/site.Aa12_3-d.svg', '/_fonts/fixed.woff2',
      '/_nuxt/sw.Aa12_3-d.js', '/_nuxt/service-worker.Aa12_3-d.js',
      '/_nuxt/feature.js', '/_nuxt/comicWorker.js', '/_nuxt/comicWorker-fixed.js',
      '/_headers', '/_redirects', '/_worker.js', '/sw-sync.js', '/index.html', '/models/bookcase.glb',
      '/pdfjs/cmaps/UniJIS-UTF16-H.bcmap', '/pdfjs/comic-pdf-text.css', '/pdfjs/wasm/jbig2.wasm',
    ]) await put(asset)
    const oversized = '/_nuxt/Oo012345.js'
    await put(oversized)
    await truncate(join(root, oversized), POLICY.maxFileBytes + 1)
    const output = join(dir, 'dist')
    await symlink(root, output, 'dir')
    await run({ output, env: { ...production, LIBELLUS_DISABLE_ASSET_CARRY: '1' } })
    expect((await manifest()).current.files).toEqual([font, fresh, css, comicWorker, stagingWorker, old, woff, worker, wasm].map((path) => entry(path)))
  })

  it('carries a comic format worker named comic-pdf-worker-<hash>.js and never the fixed /pdfjs helper tree', async () => {
    const comicWorker = '/_nuxt/comic-pdf-worker-Ab12_3-d.js'
    const fetchImpl = fixture(released([entry(comicWorker)]))
    expect(await run({ fetchImpl })).toMatchObject({ reason: 'ok', copied: 1, missed: 0 })
    expect((await manifest()).retained[0]?.files).toEqual([entry(comicWorker)])
  })

  it('carries the emitted Nuxt comicWorker-<hash>.js staging worker', async () => {
    const stagingWorker = '/_nuxt/comicWorker-Ab12_3-d.js'
    const fetchImpl = fixture(released([entry(stagingWorker)]))
    expect(await run({ fetchImpl })).toMatchObject({ reason: 'ok', copied: 1, missed: 0 })
    expect((await manifest()).retained[0]?.files).toEqual([entry(stagingWorker)])
  })

  it.each([
    '//example.invalid/_nuxt/Ab12_3-d.js', '/_nuxt/../Ab12_3-d.js', '/_nuxt/./Ab12_3-d.js',
    'https://u:p@example.invalid/_nuxt/Ab12_3-d.js', '/_nuxt/Ab12_3-d.js\n', '/_nuxt/feature.js',
    '/_nuxt/comicWorker.js', '/_nuxt/comicWorker-fixed.js',
    '/_nuxt/a%2fAb12_3-d.js', '/_nuxt/a%5cAb12_3-d.js', '/_nuxt/%2e%2e/Ab12_3-d.js',
    '/_nuxt/a\\Ab12_3-d.js', '/_nuxt/Ab12_3-d.js#hash', '/_nuxt/Ab12_3-d.js?v=1',
  ])('does not request unapproved manifest path %j', async (path) => {
    const fetchImpl = fixture(released([entry(path)]))
    expect(await run({ fetchImpl })).toMatchObject({ reason: 'manifest-schema' })
    expect(paths(fetchImpl)).toEqual([releasePath])
    expect(await manifest()).toEqual(currentOnly())
  })

  it.each([
    () => ({ ...released(), version: 2 }),
    () => released([{ ...entry(old), sha256: 'bad' }]),
    () => released([{ ...entry(old), bytes: -1 }]),
    () => released([{ ...entry(old), bytes: POLICY.maxFileBytes + 1 }]),
    () => released([entry(old), entry(old)]),
    () => released([], [generation(2, 1, [])]),
    () => released([], [3, 4, 5, 6].map((n) => generation(n, n, []))),
    () => released([], [generation(3, -1, [])]),
    () => released(Array.from({ length: 20_001 }, (_, n) => entry(`/_nuxt/${String(n).padStart(8, '0')}.js`))),
  ])('seeds fresh output instead of accepting an invalid schema (%#)', async (bad) => {
    expect(await run({ fetchImpl: fixture(bad()) })).toMatchObject({ reason: 'manifest-schema' })
    expect(await manifest()).toEqual(currentOnly())
  })

  it('bounds manifest decoding and rejects HTML even with a JSON MIME type', async () => {
    const fetchImpl = vi.fn(async () => new Response(' '.repeat(6 * 1024 * 1024 + 1), { headers: { 'content-type': 'application/json' } }))
    expect(await run({ fetchImpl })).toMatchObject({ reason: 'manifest-length' })
    await rm(join(root, releasePath))
    fetchImpl.mockResolvedValue(new Response('<html>shell</html>', { headers: { 'content-type': 'application/json' } }))
    expect(await run({ fetchImpl })).toMatchObject({ reason: 'manifest-json' })
    expect(await manifest()).toEqual(currentOnly())
  })

  it('treats a failed source fetch as unavailable', async () => {
    const fetchImpl = vi.fn(async () => { throw new Error('source unavailable') })
    expect(await run({ fetchImpl })).toMatchObject({ reason: 'manifest-network' })
    expect(await manifest()).toEqual(currentOnly())
  })

  it('rejects a source manifest whose current id does not match latest.json', async () => {
    const fetchImpl = fixture({ ...released(), current: { ...released().current, buildId: id(3) } })
    expect(await run({ fetchImpl })).toMatchObject({ reason: 'source-id-mismatch' })
    expect(paths(fetchImpl)).toEqual([releasePath, latestPath])
    expect(await manifest()).toEqual(currentOnly())
  })

  it.each([releasePath, latestPath])('discards all staged files if %s changes during transfer', async (changed) => {
    let downloaded = false
    const base = fixture(released(), (path) => {
      downloaded = true
      return new Response(path, { headers: { 'content-type': 'text/javascript' } })
    })
    const fetchImpl = async (url: URL, init: RequestInit) => {
      if (downloaded && url.pathname === changed) {
        return changed === releasePath ? Response.json(released([])) : Response.json({ id: id(3) })
      }
      return base(url, init)
    }
    expect(await run({ fetchImpl })).toMatchObject({ reason: 'source-changed', copied: 0, missed: 1 })
    await expect(readFile(join(root, old))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await manifest()).toEqual(currentOnly())
  })

  it('carries verified JS, dedicated workers, WASM and fonts, skips bad files, never overwrites a collision', async () => {
    const badStatus = '/_nuxt/Aa012345.js'
    const badMime = '/_nuxt/Bb012345.js'
    const badDigest = '/_nuxt/Cc012345.js'
    const redirect = '/_nuxt/Dd012345.js'
    const badLength = '/_nuxt/Ee012345.js'
    const tooShort = '/_nuxt/Ff012345.js'
    const same = '/_nuxt/Gg012345.js'
    await put(same)
    const files = [wasm, same, old, worker, font, badStatus, badMime, badDigest, redirect, badLength, tooShort].map((path) => entry(path))
    files.push(entry(fresh, 'different content at same path'))
    const fetchImpl = fixture(released(files), (path) => {
      if (path === badStatus) return new Response('not found', { status: 404 })
      if (path === redirect) return Response.redirect('https://invalid.example/', 302)
      if (path === badMime) return new Response('<html>wrong</html>', { headers: { 'content-type': 'text/html' } })
      const mime = path === wasm ? 'application/wasm' : path === font ? 'font/woff2' : 'text/javascript; charset=utf-8'
      const content = path === badDigest ? 'x'.repeat(path.length) : path === badLength ? `${path}!` : path === tooShort ? '' : path
      return new Response(content, { headers: { 'content-type': mime } })
    })
    const copied = [font, old, worker, wasm]
    expect(await run({ fetchImpl })).toMatchObject({ copied: 4, missed: 7, copiedBytes: copied.join('').length,
      warnings: { collision: 1, 'asset-status-404': 1, 'asset-status-302': 1, 'asset-mime': 1, 'asset-digest': 1, 'asset-length': 2 } })
    expect(paths(fetchImpl)).not.toContain(fresh)
    expect(paths(fetchImpl)).not.toContain(same)
    for (const path of copied) expect(await readFile(join(root, path), 'utf8')).toBe(path)
    for (const path of [badStatus, badMime, badDigest, redirect, badLength, tooShort]) {
      await expect(readFile(join(root, path))).rejects.toMatchObject({ code: 'ENOENT' })
    }
    expect(await readFile(join(root, fresh), 'utf8')).toBe(fresh)
    expect(await manifest()).toEqual({ version: 1, current: { buildId: id(1), files: [entry(fresh), entry(same)] },
      retained: [generation(2, 0, copied.map((path) => entry(path)))] })
    await expect(run({ fetchImpl })).rejects.toThrow('output is not fresh')
  })

  it('rejects symlinks below output without touching the target or fetching', async () => {
    const target = join(dir, 'elsewhere.js')
    await writeFile(target, 'untouched')
    await symlink(target, join(root, old))
    const fetchImpl = fixture()
    await expect(run({ fetchImpl })).rejects.toThrow('unexpected symlink below output')
    expect(fetchImpl).not.toHaveBeenCalled()
    expect(await readFile(target, 'utf8')).toBe('untouched')
  })

  it('does not overwrite a file that appears after inventory', async () => {
    const fetchImpl = fixture(released(), async (path) => {
      await put(path, 'arrived after inventory')
      return new Response(path, { headers: { 'content-type': 'text/javascript' } })
    })
    expect(await run({ fetchImpl })).toMatchObject({ copied: 0, missed: 1, warnings: { 'destination-exists': 1 } })
    expect(await readFile(join(root, old), 'utf8')).toBe('arrived after inventory')
    expect((await manifest()).retained[0].files).toEqual([])
  })

  it('observes retirement at cutover, preserves prior timestamps, and applies both age and generation limits', async () => {
    const files = Array.from({ length: 3 }, (_, n) => entry(`/_nuxt/Aa01234${n}.js`))
    const history = [generation(3, 1, [must(files[0])]), generation(4, 6, [must(files[1])]), generation(5, 7, [must(files[2])])]
    expect(await run({ fetchImpl: fixture(released([entry(old)], history.slice(1))) })).toMatchObject({ copied: 2, prunedGenerations: 1 })
    expect((await manifest()).retained).toEqual([generation(2, 0, [entry(old)]), history[1]])
    await rm(join(root, releasePath))
    for (const path of [old, files[1]?.path]) await rm(join(root, path))
    must(history[2]).retiredAt = now - 7 * day + 1
    expect(await run({ fetchImpl: fixture(released([entry(old)], history)) })).toMatchObject({ copied: 3, prunedGenerations: 1 })
    expect((await manifest()).retained).toEqual([generation(2, 0, [entry(old)]), ...history.slice(0, 2)])
  })

  it.each([
    { maxAddedFiles: 1 }, { maxAddedBytes: old.length }, { maxTotalFiles: 5 },
  ])('drops oldest generations first when a cap binds (%j)', async (limits) => {
    const oldest = '/_nuxt/Ff012345.js'
    const fetchImpl = fixture(released([entry(old)], [generation(3, 1, [entry(oldest)])]))
    expect(await run({ fetchImpl, policy: { ...POLICY, ...limits } })).toMatchObject({ copied: 1, prunedGenerations: 1, totalFiles: 5 })
    expect(paths(fetchImpl)).not.toContain(oldest)
    expect((await manifest()).retained).toEqual([generation(2, 0, [entry(old)])])
  })

  it('never deletes current files to fit a cap (including room for the manifest)', async () => {
    const fetchImpl = fixture()
    expect(await run({ fetchImpl, policy: { ...POLICY, maxTotalFiles: 3 } })).toMatchObject({ copied: 0, prunedGenerations: 1, totalFiles: 4 })
    expect(paths(fetchImpl)).not.toContain(old)
    expect(await manifest()).toEqual(currentOnly())
    expect(await readFile(join(root, fresh), 'utf8')).toBe(fresh)
    expect(await readFile(join(root, '/sw.js'), 'utf8')).toBe('current worker')
  })

  it('dedupes newest-first and emits the same manifest regardless of inventory and transfer order', async () => {
    const older = generation(3, 1, [entry(old, 'older conflicting bytes'), entry(wasm), entry(font)])
    const a = released([entry(worker), entry(old), entry(font)], [older])
    const log = vi.fn()
    const fetchImpl = fixture(a)
    expect(await run({ fetchImpl, log })).toMatchObject({ copied: 4, missed: 1, warnings: { collision: 1 } })
    expect(paths(fetchImpl).filter((path) => path === old || path === font)).toEqual([font, old])
    expect(log).toHaveBeenCalledWith(expect.stringContaining(`build=${id(1)}`), true)
    const first = await readFile(join(root, releasePath), 'utf8')
    await rm(join(root, releasePath))
    for (const path of [old, worker, wasm, font]) await rm(join(root, path))
    a.current.files.reverse()
    older.files.reverse()
    await run({ fetchImpl: fixture(a) })
    expect(await readFile(join(root, releasePath), 'utf8')).toBe(first)
  })

  it('bounds concurrent transfers and abandons the batch at the hard deadline', async () => {
    const files = Array.from({ length: 12 }, (_, n) => entry(`/_nuxt/${String(n).padStart(8, '0')}.js`))
    const base = fixture(released(files))
    let active = 0
    let peak = 0
    const fetchImpl = async (url: URL, init: RequestInit) => {
      if (url.pathname.endsWith('.json')) return base(url, init)
      peak = Math.max(peak, ++active)
      return new Response(new ReadableStream({ cancel: () => { active-- } }), { headers: { 'content-type': 'text/javascript' } })
    }
    expect(await run({ fetchImpl, policy: { ...POLICY, deadlineMs: 500 } })).toMatchObject({ reason: 'deadline', copied: 0 })
    expect(peak).toBe(8)
    expect(active).toBe(0)
    expect(await manifest()).toEqual(currentOnly())
  })
})
