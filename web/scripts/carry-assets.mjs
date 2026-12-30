// Runs after Nuxt and Workbox, against the exact directory Pages uploads. This is
// deliberately a build-time copy, not a runtime fallback or an SW cache.
import { createHash, randomUUID } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import { link, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, unlink, writeFile } from 'node:fs/promises'
import { dirname, extname, join, relative, resolve, sep } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'

const ORIGIN = 'https://libellus-3q1.pages.dev'
const RELEASE = '/libellus-release-assets.json'
const LATEST = '/_nuxt/builds/latest.json'
const OUTPUT = fileURLToPath(new URL('../dist', import.meta.url))
const MiB = 1024 * 1024
const VERSION = 1
const MAX_MANIFEST_BYTES = 6 * MiB
const MAX_MANIFEST_FILES = 20_000
const BUILD_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/

export const POLICY = Object.freeze({
  maxAgeMs: 7 * 24 * 60 * 60 * 1000,
  maxPreviousBuilds: 3,
  maxAddedFiles: 2_000,
  maxAddedBytes: 64 * MiB,
  maxTotalFiles: 18_000,
  maxFileBytes: 25 * MiB,
  concurrency: 8,
  deadlineMs: 18_000,
})

const JSON_TYPES = ['application/json']
const ASSET_TYPES = {
  '.js': ['text/javascript', 'application/javascript'],
  '.css': ['text/css'],
  '.woff': ['font/woff', 'application/font-woff', 'application/x-font-woff'],
  '.woff2': ['font/woff2', 'application/font-woff2'],
  '.wasm': ['application/wasm'],
}

// Observed Nuxt/Vite output: bare JS chunk hashes, name.hash for named chunks and
// assets, worker-hash.js for the dedicated OPFS worker (not a service worker), and
// comic-<format>-worker-<hash>.js for a format's package-owned module worker (its
// entry basename is natural, so it misses the dotted name.hash form). @nuxt/fonts
// emits opaque, 87-character URL-safe names. The fixed /pdfjs/** helper tree is
// emitted fresh by every build and is not carried (a changed pin is detected by the
// old shell's manifest bytes/hash and recovers as update_required). No other child
// directories, encoding, fixed-name scripts, metadata, or unobserved extensions.
// comicWorker-<hash>.js is Nuxt's comic staging worker name.
const NUXT_ASSET = /^\/_nuxt\/(?:(?:[\w-]+\.)+[\w-]{8}\.(?:js|css|woff2?|wasm)|(?:(?:worker-|comicWorker-|comic-pdf-worker-)?[\w-]{8}\.js))$/
const NUXT_FONT = /^\/_fonts\/[\w-]{87}\.woff2?$/
const SW_FEATURE = /^\/_nuxt\/(?:sw(?:-sync|-share|-push)?|service-worker)\./
const assetPath = (path) => typeof path === 'string' && path.length <= 200 && path.trim() === path
  && !SW_FEATURE.test(path) && (NUXT_ASSET.test(path) || NUXT_FONT.test(path))
const buildId = (id) => typeof id === 'string' && id.length === 36 && BUILD_ID.test(id)
const keysAre = (obj, ...keys) => obj && typeof obj === 'object' && !Array.isArray(obj)
  && Object.keys(obj).length === keys.length && keys.every((key) => Object.hasOwn(obj, key))
const pathOrder = (a, b) => (a.path > b.path) - (a.path < b.path)
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

class SourceFailure extends Error {}

async function inventory(root) {
  const entries = await readdir(root, { withFileTypes: true, recursive: true })
  const candidates = []
  let count = 0
  for (const entry of entries) {
    const file = join(entry.parentPath, entry.name)
    const path = `/${relative(root, file).split(sep).join('/')}`
    if (path === RELEASE) throw new Error('asset carry: output is not fresh (release manifest already exists)')
    if (entry.isSymbolicLink()) throw new Error('asset carry: unexpected symlink below output')
    if (entry.isDirectory()) continue
    if (!entry.isFile()) throw new Error('asset carry: unexpected non-regular file below output')
    count++
    if (assetPath(path)) candidates.push({ path, file })
  }
  const latest = JSON.parse(await readFile(join(root, LATEST), 'utf8'))
  if (!buildId(latest?.id)) throw new Error('asset carry: invalid local Nuxt build ID')
  const files = []
  for (const { path, file } of candidates.sort(pathOrder)) {
    const { size } = await lstat(file)
    if (size > POLICY.maxFileBytes) continue
    const hash = createHash('sha256')
    let bytes = 0
    for await (const chunk of createReadStream(file, { flags: constants.O_RDONLY | constants.O_NOFOLLOW })) {
      bytes += chunk.length
      hash.update(chunk)
    }
    if (bytes !== size) throw new Error('asset carry: local file changed during inventory')
    files.push({ path, bytes, sha256: hash.digest('hex') })
  }
  return { current: { buildId: latest.id, files }, count }
}

function parseManifest(value, now) {
  const invalid = () => { throw new SourceFailure('manifest-schema') }
  if (!keysAre(value, 'version', 'current', 'retained') || value.version !== VERSION
      || !keysAre(value.current, 'buildId', 'files') || !Array.isArray(value.retained)
      || value.retained.length > POLICY.maxPreviousBuilds) invalid()
  const ids = new Set()
  let entries = 0
  for (const [i, generation] of [value.current, ...value.retained].entries()) {
    if (i && (!keysAre(generation, 'buildId', 'retiredAt', 'files') || !Number.isSafeInteger(generation.retiredAt)
      || generation.retiredAt < 0 || generation.retiredAt > now)) invalid()
    if (!buildId(generation.buildId) || ids.has(generation.buildId) || !Array.isArray(generation.files)) invalid()
    ids.add(generation.buildId)
    entries += generation.files.length
    if (entries > MAX_MANIFEST_FILES) invalid()
    const paths = new Set()
    for (const file of generation.files) {
      if (!keysAre(file, 'path', 'bytes', 'sha256') || !assetPath(file.path) || paths.has(file.path)
          || !Number.isSafeInteger(file.bytes) || file.bytes < 0 || file.bytes > POLICY.maxFileBytes
          || typeof file.sha256 !== 'string' || file.sha256.length !== 64 || !/^[0-9a-f]{64}$/.test(file.sha256)) invalid()
      paths.add(file.path)
    }
  }
  return value
}

/** fetch decodes HTTP compression. Do not trust Content-Length as a decoded size. */
async function requestBytes(fetchImpl, signal, path, types, maxBytes, label) {
  signal.throwIfAborted()
  // Only caller-selected metadata paths or validated manifest paths reach here.
  const url = new URL(path, ORIGIN)
  url.searchParams.set('v', randomUUID())
  let response
  try {
    response = await fetchImpl(url, { signal, cache: 'no-store', credentials: 'omit', redirect: 'manual' })
  } catch {
    throw new SourceFailure(`${label}-network`)
  }
  const mime = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase()
  const problem = response.status !== 200 ? `status-${response.status}` : !types.includes(mime) ? 'mime' : null
  if (problem) {
    void response.body?.cancel().catch(() => { /* noop */ })
    throw new SourceFailure(`${label}-${problem}`)
  }
  const chunks = []
  let bytes = 0
  try {
    if (response.body) {
      for await (const chunk of Readable.fromWeb(response.body, { signal })) {
        bytes += chunk.length
        if (bytes > maxBytes) throw new SourceFailure(`${label}-length`)
        chunks.push(chunk)
      }
    }
  } catch (error) {
    if (error instanceof SourceFailure) throw error
    throw new SourceFailure(`${label}-body`)
  }
  return Buffer.concat(chunks, bytes)
}

function json(bytes, label) {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    throw new SourceFailure(`${label}-json`)
  }
}

async function snapshot(fetchImpl, signal, now) {
  const release = await requestBytes(fetchImpl, signal, RELEASE, JSON_TYPES, MAX_MANIFEST_BYTES, 'manifest')
  const manifest = parseManifest(json(release, 'manifest'), now())
  const latest = await requestBytes(fetchImpl, signal, LATEST, JSON_TYPES, 4096, 'latest')
  if (json(latest, 'latest')?.id !== manifest.current.buildId) throw new SourceFailure('source-id-mismatch')
  return { manifest, releaseDigest: sha256(release), latestDigest: sha256(latest) }
}

function planCarry(source, current, total, now, policy, stats, warn) {
  const previous = [{ ...source.current, retiredAt: now }, ...source.retained.toSorted((a, b) =>
    b.retiredAt - a.retiredAt || (a.buildId > b.buildId) - (a.buildId < b.buildId))]
  const seen = new Map(current.files.map((file) => [file.path, file]))
  const retained = []
  let count = 0
  let bytes = 0
  for (const generation of previous) {
    if (generation.buildId === current.buildId || now - generation.retiredAt >= policy.maxAgeMs) continue
    if (retained.length >= policy.maxPreviousBuilds) break
    const files = []
    let collisions = 0
    let size = 0
    for (const file of generation.files.toSorted(pathOrder)) {
      const existing = seen.get(file.path)
      if (existing) {
        if (existing.bytes !== file.bytes || existing.sha256 !== file.sha256) collisions++
        continue
      }
      files.push(file)
      size += file.bytes
    }
    // Keep a prefix of the eligible generations. No partial generation solely to
    // fit a cap, and nothing older displaces any part of a newer generation.
    if (count + files.length > policy.maxAddedFiles || bytes + size > policy.maxAddedBytes
        || total + count + files.length > policy.maxTotalFiles) break
    count += files.length
    bytes += size
    if (collisions) warn('collision', collisions)
    for (const file of files) seen.set(file.path, file)
    retained.push({ buildId: generation.buildId, retiredAt: generation.retiredAt, files })
  }
  const kept = new Set(retained.map((generation) => generation.buildId))
  for (const generation of previous) {
    if (kept.has(generation.buildId)) continue
    stats.prunedGenerations++
    stats.prunedFiles += generation.files.length
  }
  return retained
}

async function stageFiles(fetchImpl, signal, files, stage, policy, warn) {
  let next = 0
  const results = new Map()
  const workers = Array.from({ length: Math.min(files.length, policy.concurrency) }, async () => {
    while (next < files.length && !signal.aborted) {
      const index = next++
      const file = files[index]
      let body
      try {
        body = await requestBytes(fetchImpl, signal, file.path, ASSET_TYPES[extname(file.path)], file.bytes, 'asset')
        if (body.length !== file.bytes) throw new SourceFailure('asset-length')
        if (sha256(body) !== file.sha256) throw new SourceFailure('asset-digest')
      } catch (error) {
        if (signal.aborted) break
        if (!(error instanceof SourceFailure)) throw error
        warn(error.message)
        continue
      }
      if (signal.aborted) break
      const staged = join(stage, String(index))
      await writeFile(staged, body, { flag: 'wx' })
      results.set(file.path, staged)
    }
  })
  // Wait for every in-flight write before the caller can clean up staging.
  const failed = (await Promise.allSettled(workers)).find((task) => task.status === 'rejected')
  if (failed) throw failed.reason
  signal.throwIfAborted()
  return results
}

async function linkAsset(staged, dest) {
  const dir = dirname(dest)
  await mkdir(dir).catch((error) => { if (error.code !== 'EEXIST') throw error })
  if (!(await lstat(dir)).isDirectory()) throw new Error('asset carry: destination is not a real directory')
  // Same filesystem, atomic no-clobber publication of a fully verified file.
  try {
    await link(staged, dest)
    return true
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    if (!(await lstat(dest)).isFile()) throw new Error('asset carry: destination is not a regular file', { cause: error })
    return false
  }
}

async function carry(root, current, now, fetchImpl, policy, stats, warn) {
  const signal = AbortSignal.timeout(policy.deadlineMs)
  const published = []
  let stage
  let files = []
  let collisions = 0
  try {
    const source = await snapshot(fetchImpl, signal, now)
    stats.sourceBuild = source.manifest.current.buildId
    if (source.manifest.current.buildId === current.buildId) throw new SourceFailure('already-live')
    const prior = planCarry(source.manifest, current, stats.totalFiles, now(), policy, stats, warn)
    files = prior.flatMap((generation) => generation.files)
    collisions = stats.warnings.collision ?? 0
    if (!prior.length) {
      stats.reason = 'nothing-within-limits'
      return []
    }
    if (files.length) stage = await mkdtemp(join(dirname(root), '.libellus-carry-'))
    const staged = await stageFiles(fetchImpl, signal, files, stage, policy, warn)
    // Never mix two deployments. Both metadata responses must still match, not
    // just the ID or the hashes of individual files that happened to download.
    let confirmed
    try {
      confirmed = await snapshot(fetchImpl, signal, now)
    } catch (error) {
      if (!(error instanceof SourceFailure)) throw error
      throw new SourceFailure(error.message === 'source-id-mismatch' ? 'source-changed' : `recheck-${error.message}`)
    }
    if (source.releaseDigest !== confirmed.releaseDigest || source.latestDigest !== confirmed.latestDigest) {
      throw new SourceFailure('source-changed')
    }
    const retained = []
    let copiedBytes = 0
    for (const generation of prior) {
      const verified = []
      for (const file of generation.files) {
        signal.throwIfAborted()
        const from = staged.get(file.path)
        if (!from) continue
        const dest = join(root, file.path)
        if (await linkAsset(from, dest)) {
          published.push(dest)
          verified.push({ path: file.path, bytes: file.bytes, sha256: file.sha256 })
          copiedBytes += file.bytes
        } else warn('destination-exists')
      }
      retained.push({ buildId: generation.buildId, retiredAt: generation.retiredAt, files: verified })
    }
    signal.throwIfAborted()
    stats.copied = published.length
    stats.totalFiles += published.length
    stats.copiedBytes = copiedBytes
    stats.missed = files.length - stats.copied + collisions
    return retained
  } catch (error) {
    for (const dest of published) await unlink(dest)
    if (error !== signal.reason && !(error instanceof SourceFailure)) throw error
    stats.reason = signal.aborted ? 'deadline' : error.message
    stats.missed = files.length + collisions
    return []
  } finally {
    if (stage) await rm(stage, { recursive: true, force: true })
  }
}

/** fetchImpl/now/policy are test seams only; CLI has no origin or policy overrides. */
export async function carryReleaseAssets({
  output = OUTPUT, env = process.env, fetchImpl = globalThis.fetch, now = Date.now, policy = POLICY,
  log = (line, warning) => (warning ? console.warn(line) : console.log(line)),
} = {}) {
  const start = performance.now()
  const stats = { reason: 'not-production', sourceBuild: null, copied: 0, copiedBytes: 0, missed: 0,
    prunedGenerations: 0, prunedFiles: 0, totalFiles: 0, warnings: {} }
  if (env.CF_PAGES !== '1' || env.CF_PAGES_BRANCH !== 'production') {
    log('[asset-carry] reason=not-production', false)
    return stats
  }
  // Nitro emits a real dist with the Pages preset. Outside Pages, dist can be a
  // link to .output/public; trust only the resolved root, never links below it.
  const root = await realpath(output)
  const { current, count } = await inventory(root)
  stats.totalFiles = count + 1 // include the new release manifest in the cap
  stats.reason = env.LIBELLUS_DISABLE_ASSET_CARRY === '1' ? 'disabled' : 'ok'
  const warn = (code, count = 1) => { stats.warnings[code] = (stats.warnings[code] ?? 0) + count }
  const retained = stats.reason === 'disabled' ? [] : await carry(root, current, now, fetchImpl, policy, stats, warn)
  await writeFile(join(root, RELEASE), `${JSON.stringify({ version: VERSION, current, retained })}\n`, { flag: 'wx' })
  const freshBytes = current.files.reduce((sum, file) => sum + file.bytes, 0)
  log(`[asset-carry] build=${current.buildId} source=${ORIGIN} sourceBuild=${stats.sourceBuild ?? '-'} reason=${stats.reason}`
    + ` retained=${retained.map((generation) => generation.buildId).join(',') || '-'} freshFiles=${count}`
    + ` freshAssets=${current.files.length} freshAssetBytes=${freshBytes} copied=${stats.copied} missed=${stats.missed}`
    + ` prunedGenerations=${stats.prunedGenerations} prunedFiles=${stats.prunedFiles} copiedBytes=${stats.copiedBytes}`
    + ` totalFiles=${stats.totalFiles} elapsedMs=${Math.round(performance.now() - start)}`
    + ` warnings=${JSON.stringify(stats.warnings)}`, !['ok', 'disabled', 'nothing-within-limits'].includes(stats.reason) || stats.missed > 0)
  return stats
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await carryReleaseAssets()
