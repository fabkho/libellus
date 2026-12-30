import { describe, expect, it } from 'vitest'
import type { DocumentManifest, ReaderError, StagingLease } from '@libellus/reader-engine/types'
import { resolveReaderLimits } from '@libellus/reader-engine/limits'
import {
  COMIC_SESSION_KEY,
  classifyComicError,
  comicError,
  comicJobMetaPath,
  comicJobPartPath,
  comicLocalBytes,
  comicMemberId,
  comicReadiness,
  comicRecordId,
  isComicError,
  type ComicRecord,
} from '@/data/ebooks/comic'
import { comicGcKey, comicLeaseKey, memoryComicDb, readComicLeaseCheck, type ComicDb, type MemoryComicDb } from '@/data/ebooks/comicDb'
import {
  admitComicStaging,
  incrementalSha256,
  stageComicObject,
  type ComicObjectWriter,
  type ComicStageResult,
  type OpenComicObjectWriter,
} from '@/data/ebooks/comicStage'
import {
  acquireComicLease,
  checkComicLease,
  cleanupComicMember,
  comicSessionIntent,
  createComicDisposeHooks,
  createComicLibrary,
  createComicSessionFence,
  drainComicGc,
  heartbeatComicLease,
  ignoreComic,
  linkComicToEntry,
  publishComicCopy,
  readComicSessionMarker,
  reconcileComicMember,
  reconcileComicStartup,
  releaseComicLease,
  unlinkComic,
  type ComicDraft,
} from '@/data/ebooks/comicStore'
import { memoryFiles } from '@/data/ebooks/files'
import {
  EBOOKS_COMIC_SNAPSHOT_KEY,
  EBOOKS_SNAPSHOT_KEY,
  readEbooksComicSnapshot,
  readEbooksSnapshot,
  saveEbooksComicSnapshot,
  saveEbooksSnapshot,
} from '@/data/ebooks/snapshot'
import { clearLocalData, forgetMemberData, type DeviceEnvironment, type DeviceStorage } from '@/data/localData'
import { createComicWorkerBridge, type ComicWorkerLike } from '@/utils/comicIngestWorker'
import type { EbookRecord } from '@/data/ebooks/ebooks'

function need<T>(value: T | null | undefined, label = 'value'): NonNullable<T> {
  if (value == null) throw new Error(`${label} is missing`)
  return value as NonNullable<T>
}

/**
 * D1 comic local copies: bounded worker staging/hash, admission/quota, lease
 * and session fence, publish-before-retire link transactions, GC/reconcile,
 * missing copy, duplicate, old/new partition + snapshot compatibility.
 * Pure in-memory storage (OPFS/IDB fakes) with the real staging/store code.
 */

const MEMBER = 'member-1'
const BLOCK = { bookId: 'book-1', entryId: 'entry-1' }

function manifest(overrides: Partial<DocumentManifest> = {}): DocumentManifest {
  return {
    version: 1,
    format: 'pdf',
    orderVersion: 1,
    pageCount: 2,
    hints: {},
    metadata: { title: 'A Volume', series: 'Series', number: '1', writers: ['Author'] },
    ...overrides,
  }
}

function memoryStorage(): DeviceStorage & { keys(): string[]; clear(): void } {
  const items = new Map<string, string>()
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
    get length() {
      return items.size
    },
    key: (index) => [...items.keys()][index] ?? null,
    keys: () => [...items.keys()].sort(),
    clear: () => items.clear(),
  }
}

function clock(start = '2026-10-07T10:00:00.000Z') {
  let time = new Date(start).getTime()
  return {
    now: () => new Date(time),
    nowMs: () => time,
    advance(ms: number) {
      time += ms
      return time
    },
  }
}

function epubRecord(overrides: Partial<EbookRecord> = {}): EbookRecord {
  return {
    id: 'epub-1',
    memberId: MEMBER,
    hash: 'a'.repeat(64),
    path: `ebooks/${MEMBER}/epub-1.epub`,
    coverPath: `ebooks/${MEMBER}/epub-1.cover`,
    name: 'volume.epub',
    size: 5,
    lastModified: null,
    folderPath: null,
    metadata: {} as EbookRecord['metadata'],
    reader: 2,
    state: 'linked',
    bookId: BLOCK.bookId,
    entryId: BLOCK.entryId,
    candidates: [],
    linkedAt: '2026-10-01T00:00:00.000Z',
    addedAt: '2026-10-01T00:00:00.000Z',
    source: 'picker',
    ...overrides,
  } as EbookRecord
}

function makeFilesWithEpub() {
  const files = memoryFiles()
  files.saved.set(`ebooks/${MEMBER}/epub-1.epub`, new Uint8Array([1, 2, 3, 4, 5]))
  files.saved.set(`ebooks/${MEMBER}/epub-1.cover`, new Uint8Array([9, 8]))
  return files
}

type WriterOptions = {
  mode?: 'sync' | 'writable'
  truncateTo?: number
  quotaAfter?: number
  /** Report this many bytes written (to simulate a short/lying writer). */
  reportBytes?: number
  observedChunks?: number[]
  /** Writable-stream fallback chunk size (stream chunks are smaller than the 4 MiB slice). */
  streamBytes?: number
}

/** Fake OPFS writer: sync = slice loop; writable = stream-shaped chunks; persists partials for quota/kill tests. */
function fakeWriter(files: ReturnType<typeof memoryFiles>, options: WriterOptions = {}): OpenComicObjectWriter {
  return async (path, { chunkSize }) => {
    const chunks: Uint8Array[] = []
    let failed: ReaderError | null = null
    const total = () => chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0)
    const persist = (final = false) => {
      let bytes = new Uint8Array(total())
      let offset = 0
      for (const chunk of chunks) {
        bytes.set(chunk, offset)
        offset += chunk.byteLength
      }
      if (final && options.truncateTo !== undefined) bytes = bytes.slice(0, options.truncateTo)
      files.saved.set(path, bytes)
    }
    const writable: ComicObjectWriter = {
      async write(blob, onChunk) {
        const step = options.mode === 'writable' ? (options.streamBytes ?? 3) : chunkSize
        let offset = 0
        while (offset < blob.size) {
          const end = Math.min(blob.size, offset + step)
          const chunk = new Uint8Array(await blob.slice(offset, end).arrayBuffer())
          await onChunk(chunk, offset)
          if (options.quotaAfter !== undefined && total() + chunk.byteLength > options.quotaAfter) {
            failed = comicError('no_storage')
            persist()
            throw new DOMException('quota', 'QuotaExceededError')
          }
          options.observedChunks?.push(chunk.byteLength)
          chunks.push(chunk)
          offset += chunk.byteLength
          persist()
        }
        return options.reportBytes ?? offset
      },
      async flush() {
        // sync handle flushes on close in this fake
      },
      async close() {
        if (failed) return
        if (options.truncateTo !== undefined) persist(true)
      },
      async abort() {
        persist()
      },
    }
    return writable
  }
}

async function stageBytes({
  files,
  bytes,
  lease,
  jobId = 'job-1',
  manifestValue = manifest(),
  limits,
  writer = {},
  checkLease = async () => undefined,
  memberId = MEMBER,
  cover,
}: {
  files: ReturnType<typeof memoryFiles>
  bytes: Uint8Array
  lease: StagingLease
  jobId?: string
  manifestValue?: DocumentManifest
  limits?: ReturnType<typeof resolveReaderLimits>
  writer?: WriterOptions
  checkLease?: (lease: StagingLease) => Promise<void>
  memberId?: string
  cover?: Blob | null
}): Promise<ComicStageResult> {
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>])
  return stageComicObject({
    request: {
      memberId,
      jobId,
      format: manifestValue.format,
      file: blob,
      expectedBytes: bytes.byteLength,
      lease,
      manifest: manifestValue,
      cover,
      limits,
      createdAt: 1000,
    },
    files,
    openWriter: fakeWriter(files, writer),
    checkLease,
    now: () => 1000,
  })
}

function draftOf(result: ComicStageResult): ComicDraft {
  return {
    jobId: result.job.jobId,
    identity: result.identity,
    manifest: result.staged.manifest,
    path: result.path,
    coverPath: result.coverPath,
    indexPath: result.indexPath,
    metadata: result.staged.manifest.metadata,
    pageCount: result.staged.manifest.pageCount,
    format: result.staged.manifest.format,
  }
}

async function setupPublished({
  memberId = MEMBER,
  jobId = 'job-1',
  bytes = new TextEncoder().encode('comic volume bytes'),
  target = null as typeof BLOCK | null,
  policy = 'ask' as const,
  drain = true,
  manifestValue = manifest(),
  seedEpub = false,
  files: providedFiles,
  store: providedStore,
}: {
  memberId?: string
  jobId?: string
  bytes?: Uint8Array
  target?: typeof BLOCK | null
  policy?: 'ask' | 'replace'
  drain?: boolean
  manifestValue?: DocumentManifest
  seedEpub?: boolean
  files?: ReturnType<typeof memoryFiles>
  store?: MemoryComicDb
} = {}) {
  const files = providedFiles ?? (seedEpub ? makeFilesWithEpub() : memoryFiles())
  const store = providedStore ?? memoryComicDb()
  if (seedEpub) await store.db.write((tx) => tx.putEbook(epubRecord()))
  const time = clock()
  const lease = await acquireComicLease({ db: store.db, memberId, ownerId: 'owner-1', jobId, now: time.nowMs() })
  const staged = await stageBytes({ files, bytes, lease, jobId, memberId, manifestValue })
  const published = await publishComicCopy({
    db: store.db,
    files,
    memberId,
    draft: draftOf(staged),
    lease,
    target,
    policy,
    now: time.now,
    drain,
  })
  return { files, store, time, lease, staged, published, bytes }
}

/** Minimal fake for `forgetMemberData`: libellus DB clears the in-memory maps; other DB names are no-ops. */
function fakeIndexedDb(store: MemoryComicDb) {
  return {
    deleteDatabase(name: string) {
      const req = {} as IDBOpenDBRequest
      queueMicrotask(() => {
        if (name === 'libellus') store.clearAll()
        req.onsuccess?.(new Event('success'))
      })
      return req
    },
  } as unknown as IDBFactory
}

describe('comic staging: bounded writer, exact identity, hash and size checks', () => {
  it('classifies unreadable File/browser errors (including NotReadableError) to safe stable codes only', () => {
    for (const name of ['NotReadableError', 'NotFoundError', 'InvalidStateError']) {
      const raw = Object.assign(new Error(`raw browser detail ${name}`), { name })
      const mapped = classifyComicError(raw, 'unavailable')
      expect(mapped.name).toBe('ReaderError')
      expect(mapped.code).toBe('unavailable')
      expect(mapped.message).toBe('unavailable')
    }
    const quota = Object.assign(new Error('raw quota'), { name: 'QuotaExceededError' })
    expect(classifyComicError(quota, 'unavailable').code).toBe('no_storage')
    const aborted = Object.assign(new Error('raw abort'), { name: 'AbortError' })
    expect(classifyComicError(aborted, 'unavailable').code).toBe('canceled')
    const unknown = Object.assign(new Error('raw unknown'), { name: 'UnknownError' })
    expect(classifyComicError(unknown, 'unavailable').code).toBe('storage_unavailable')
  })

  it('writes part.bin/job.json/manifest.json with incremental SHA-256 and 4 MiB-configured slices', async () => {
    const files = memoryFiles()
    const bytes = new TextEncoder().encode('abc')
    const observed: number[] = []
    const lease: StagingLease = { ownerId: 'owner-1', epoch: 1, heartbeatAt: 1000 }
    const limits = resolveReaderLimits({ workerSliceBytes: 2 })
    const result = await stageBytes({
      files,
      bytes,
      lease,
      limits,
      writer: { observedChunks: observed },
      cover: new Blob([new Uint8Array([7, 7, 7])]),
    })

    // Known answer sha256("abc") and exact identity shape from C1.
    expect(result.identity).toEqual({ version: 1, sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', size: 3, orderVersion: 1 })
    expect(incrementalSha256([new TextEncoder().encode('a'), new TextEncoder().encode('bc')])).toBe(result.identity.sha256)
    expect(result.path).toBe(`ebooks/${MEMBER}/comics/objects/job-1/part.bin`)
    expect(observed).toEqual([2, 1])
    expect(files.saved.get(result.path)).toEqual(bytes)
    expect(files.saved.get(need(result.coverPath))).toEqual(new Uint8Array([7, 7, 7]))
    expect(result.staged).toMatchObject({ version: 1, identity: result.identity, manifest: manifest() })
    const job = JSON.parse(new TextDecoder().decode(need(files.saved.get(comicJobMetaPath(MEMBER, 'job-1'))))) as Record<string, unknown>
    expect(job).toMatchObject({
      version: 1,
      memberId: MEMBER,
      jobId: 'job-1',
      format: 'pdf',
      expectedBytes: 3,
      writtenBytes: 3,
      completed: true,
      sha256: result.identity.sha256,
      lease: { ownerId: 'owner-1', epoch: 1 },
    })
    expect(files.saved.has(result.manifestPath)).toBe(true)
    expect(result.manifestPath).toBe(`ebooks/${MEMBER}/comics/objects/job-1/manifest.json`)
  })

  it('supports the createWritable+stream fallback shape with the same exact identity, and refuses bad job ids', async () => {
    const files = memoryFiles()
    const bytes = new TextEncoder().encode('stream fallback bytes')
    const lease: StagingLease = { ownerId: 'owner-1', epoch: 1, heartbeatAt: 1000 }
    const observed: number[] = []
    let reads = 0
    const limits = resolveReaderLimits({ workerSliceBytes: 1024 })
    const result = await stageBytes({ files, bytes, lease, limits, writer: { mode: 'writable', streamBytes: 3, observedChunks: observed } })
    expect(observed.every((size) => size <= 3)).toBe(true)
    expect(result.identity.sha256).toBe(incrementalSha256([bytes]))
    expect(files.saved.get(result.path)).toEqual(bytes)

    const counted = {
      ...files,
      read: async (path: string) => {
        reads += 1
        return files.read(path)
      },
    }
    const once = await stageBytes({ files: counted, bytes, lease, jobId: 'job-once' })
    expect(once.identity.sha256).toBe(incrementalSha256([bytes]))
    // Staging hashes while copying; it never re-reads the stored object.
    expect(reads).toBe(0)

    const bad = await stageBytes({ files, bytes, lease, jobId: '../escape' }).catch((error) => error)
    expect(isComicError(bad, 'corrupt')).toBe(true)
  })

  it('admission uses 1.25× plus headroom and maps quota errors/staging limits to stable codes', async () => {
    const quota = 1024 * 1024 * 1024
    await expect(admitComicStaging({ estimate: async () => ({ quota, usage: 0 }), fileBytes: 10 * 1024 * 1024 })).resolves.toMatchObject({ admitted: true })
    // 300 MiB quota (<2.5 GiB): headroom floor 256 MiB applies, so 100 MiB + 256 MiB admission refuses.
    const low = await admitComicStaging({ estimate: async () => ({ quota: 300 * 1024 * 1024, usage: 0 }), fileBytes: 100 * 1024 * 1024 }).catch((error) => error)
    expect(isComicError(low, 'no_storage')).toBe(true)
    const tooLarge = await admitComicStaging({ estimate: async () => ({ quota, usage: 0 }), fileBytes: 10 * 1024 * 1024 * 1024 }).catch((error) => error)
    expect(isComicError(tooLarge, 'too_large')).toBe(true)
    // With a raised file cap, a 10 GiB file on a 10 GiB quota needs 1.25× + headroom and is refused.
    const wide = resolveReaderLimits({ maxFileBytes: 20 * 1024 * 1024 * 1024 })
    const refused = await admitComicStaging({ estimate: async () => ({ quota: 10 * 1024 * 1024 * 1024, usage: 0 }), fileBytes: 10 * 1024 * 1024 * 1024, limits: wide }).catch((error) => error)
    expect(isComicError(refused, 'no_storage')).toBe(true)
    // Old copy counts until retire commits.
    const oldCopy = await admitComicStaging({ estimate: async () => ({ quota: 450 * 1024 * 1024, usage: 0 }), fileBytes: 100 * 1024 * 1024, oldCopyBytes: 100 * 1024 * 1024 }).catch((error) => error)
    expect(isComicError(oldCopy, 'no_storage')).toBe(true)

    // Quota during write: typed no_storage, no record, partial kept while lease lives then GC'd after release.
    const files = memoryFiles()
    const store = memoryComicDb()
    const lease = await acquireComicLease({ db: store.db, memberId: MEMBER, ownerId: 'owner-1', jobId: 'job-quota', now: 1000 })
    const bytes = new TextEncoder().encode('12345')
    const error = await stageBytes({ files, bytes, lease, jobId: 'job-quota', writer: { quotaAfter: 2 } }).catch((err) => err)
    expect(isComicError(error, 'no_storage')).toBe(true)
    expect(files.saved.has(comicJobPartPath(MEMBER, 'job-quota'))).toBe(true)
    expect(await store.db.read((tx) => tx.listComics(MEMBER))).toEqual([])
    const kept = await reconcileComicMember({ db: store.db, files, memberId: MEMBER, now: () => new Date(1500) })
    expect(kept.keptJobs).toContain('job-quota')
    await releaseComicLease({ db: store.db, memberId: MEMBER, lease })
    const cleaned = await reconcileComicMember({ db: store.db, files, memberId: MEMBER, now: () => new Date(1500) })
    expect(cleaned.deletedJobs).toContain('job-quota')
    expect(files.saved.has(comicJobPartPath(MEMBER, 'job-quota'))).toBe(false)
  })

  it('deletes the job directory on writer byte-count or stored size mismatch', async () => {
    const lease: StagingLease = { ownerId: 'owner-1', epoch: 1, heartbeatAt: 1000 }
    const bytes = new TextEncoder().encode('12345')
    {
      const files = memoryFiles()
      const error = await stageBytes({ files, bytes, lease, jobId: 'job-count', writer: { reportBytes: 4 } }).catch((err) => err)
      expect(isComicError(error, 'incomplete_copy')).toBe(true)
      expect(files.saved.has(comicJobPartPath(MEMBER, 'job-count'))).toBe(false)
    }
    {
      const files = memoryFiles()
      const error = await stageBytes({ files, bytes, lease, jobId: 'job-size', writer: { truncateTo: 3 } }).catch((err) => err)
      expect(isComicError(error, 'incomplete_copy')).toBe(true)
      expect(files.saved.has(comicJobPartPath(MEMBER, 'job-size'))).toBe(false)
    }
  })
})

describe('comic lease, ownership fence and worker lease check', () => {
  it('refuses a fresh lease (busy), allows stale takeover with epoch+1, rejects lost heartbeats/publishes', async () => {
    const store = memoryComicDb()
    const files = memoryFiles()
    const first = await acquireComicLease({ db: store.db, memberId: MEMBER, ownerId: 'owner-1', jobId: 'job-1', now: 1000 })
    expect(first.epoch).toBe(1)
    const busy = await acquireComicLease({ db: store.db, memberId: MEMBER, ownerId: 'owner-2', jobId: 'job-2', now: 5000 }).catch((error) => error)
    expect(isComicError(busy, 'busy')).toBe(true)
    // heartbeat every 2.5s keeps it fresh; after >10s stale another owner takes over.
    const renewed = await heartbeatComicLease({ db: store.db, memberId: MEMBER, lease: first, now: 3000 })
    expect(renewed.heartbeatAt).toBe(3000)
    const busyStill = await acquireComicLease({ db: store.db, memberId: MEMBER, ownerId: 'owner-2', jobId: 'job-2', now: 9000 }).catch((error) => error)
    expect(isComicError(busyStill, 'busy')).toBe(true)
    const second = await acquireComicLease({ db: store.db, memberId: MEMBER, ownerId: 'owner-2', jobId: 'job-2', now: 14000 })
    expect(second.epoch).toBe(2)
    const lost = await heartbeatComicLease({ db: store.db, memberId: MEMBER, lease: first, now: 15000 }).catch((error) => error)
    expect(isComicError(lost, 'lease_lost')).toBe(true)
    expect(await releaseComicLease({ db: store.db, memberId: MEMBER, lease: first })).toBe(false)
    // publisher with old lease is refused before touching records/copies
    const staged = await stageBytes({ files, bytes: new TextEncoder().encode('data'), lease: first, jobId: 'job-1' })
    const rejected = await publishComicCopy({
      db: store.db,
      files,
      memberId: MEMBER,
      draft: draftOf(staged),
      lease: first,
      now: () => new Date(20000),
    }).catch((error) => error)
    expect(isComicError(rejected, 'lease_lost')).toBe(true)
    expect(await store.db.read((tx) => tx.listComics(MEMBER))).toEqual([])
    // staged object survives a lost-lease publish for GC; owner-2 can release their lease.
    expect(files.saved.has(comicJobPartPath(MEMBER, 'job-1'))).toBe(true)
    expect(await releaseComicLease({ db: store.db, memberId: MEMBER, lease: second })).toBe(true)
    expect(await store.db.read((tx) => tx.getFolder(comicLeaseKey(MEMBER)))).toBeNull()
    await expect(checkComicLease({ db: store.db, memberId: MEMBER, lease: second })).rejects.toMatchObject({ code: 'lease_lost' })
  })

  it('rejects per-chunk writes once the lease is taken over/canceled', async () => {
    const files = memoryFiles()
    const store = memoryComicDb()
    const lease = await acquireComicLease({ db: store.db, memberId: MEMBER, ownerId: 'owner-1', jobId: 'job-chunks', now: 1000 })
    let chunks = 0
    const bytes = new TextEncoder().encode('123456')
    const limits = resolveReaderLimits({ workerSliceBytes: 2 })
    const error = await stageBytes({
      files,
      bytes,
      lease,
      jobId: 'job-chunks',
      limits,
      writer: { observedChunks: [] },
      checkLease: async () => {
        chunks++
        if (chunks > 1) throw comicError('lease_lost')
      },
    }).catch((err) => err)
    expect(isComicError(error, 'lease_lost')).toBe(true)
    expect(files.saved.has(comicJobPartPath(MEMBER, 'job-chunks'))).toBe(true)
  })

  it('reads a worker lease without creating the database (upgrade aborted) and returns null when missing', async () => {
    let aborted = false
    let opens = 0
    const factory = {
      open() {
        opens++
        const req = {} as IDBOpenDBRequest & { transaction?: { abort: () => void } }
        queueMicrotask(() => {
          req.transaction = {
            abort: () => {
              aborted = true
            },
          }
          req.onupgradeneeded?.(new Event('upgradeneeded') as IDBVersionChangeEvent)
          req.onerror?.(new Event('error'))
        })
        return req
      },
    } as unknown as IDBFactory
    expect(await readComicLeaseCheck(factory, MEMBER)).toBeNull()
    expect(opens).toBe(1)
    expect(aborted).toBe(true)
  })
})

describe('publish-before-retire link transactions, conflict and GC', () => {
  it('replaces an EPUB link in one tx, keeps the old copy until after commit, and reconciles a crash before GC', async () => {
    const { files, store, published, staged } = await setupPublished({ seedEpub: true, target: BLOCK, policy: 'replace', drain: false })
    expect(published.outcome).toBe('published')
    expect(published.record).toMatchObject({ state: 'linked', bookId: BLOCK.bookId, entryId: BLOCK.entryId })
    const epubs = await store.legacyRecords.list(MEMBER)
    expect(epubs).toHaveLength(1)
    expect(epubs[0]).toMatchObject({ id: 'epub-1', state: 'ignored', ignoredAs: 'replaced', bookId: null, entryId: null })
    // Published before retired: after commit the old EPUB copy is still present, only queued for GC.
    expect(files.saved.has(`ebooks/${MEMBER}/epub-1.epub`)).toBe(true)
    expect(files.saved.has(`ebooks/${MEMBER}/epub-1.cover`)).toBe(true)
    expect(staged.path).toBe(published.record.path)
    expect(files.saved.has(staged.path)).toBe(true)
    const queue = await store.db.read((tx) => tx.getFolder<{ paths: string[] }>(comicGcKey(MEMBER)))
    expect(queue?.paths).toEqual(expect.arrayContaining([`ebooks/${MEMBER}/epub-1.epub`, `ebooks/${MEMBER}/epub-1.cover`]))

    // Crash before GC: next reconcile drains the queue, never deleting referenced comic bytes.
    const report = await reconcileComicMember({ db: store.db, files, memberId: MEMBER, now: () => new Date('2026-10-07T10:01:00Z') })
    expect(report.drained).toEqual(expect.arrayContaining([`ebooks/${MEMBER}/epub-1.epub`, `ebooks/${MEMBER}/epub-1.cover`]))
    expect(files.saved.has(`ebooks/${MEMBER}/epub-1.epub`)).toBe(false)
    expect(files.saved.has(`ebooks/${MEMBER}/epub-1.cover`)).toBe(false)
    expect(files.saved.has(staged.path)).toBe(true)
    expect((await store.db.read((tx) => tx.listComics(MEMBER)))[0]?.state).toBe('linked')
  })

  it('keeps both copies with a conflict marker when an old tab linked an EPUB to the same Book, then resolves explicitly', async () => {
    const { files, store, time, published } = await setupPublished({ seedEpub: true, target: BLOCK, policy: 'ask' })
    expect(published.outcome).toBe('conflict')
    expect(published.record).toMatchObject({ state: 'unlinked', bookId: null, entryId: null, candidates: [BLOCK.bookId] })
    expect(published.record.conflict).toMatchObject({ kind: 'link_taken', bookId: BLOCK.bookId, entryId: BLOCK.entryId, other: { partition: 'epub', id: 'epub-1' } })
    // Both linked/linked copy retained; EPUB record still linked; both copies on disk.
    expect((await store.legacyRecords.list(MEMBER))[0]).toMatchObject({ state: 'linked', bookId: BLOCK.bookId })
    expect(files.saved.has(`ebooks/${MEMBER}/epub-1.epub`)).toBe(true)
    expect(files.saved.has(published.record.path)).toBe(true)

    const hooks = createComicDisposeHooks()
    const disposed: string[] = []
    hooks.register(published.record.id, () => void disposed.push('comic'))
    hooks.register('epub-1', () => void disposed.push('epub'))
    const resolved = await linkComicToEntry({
      db: store.db,
      files,
      memberId: MEMBER,
      recordId: published.record.id,
      target: BLOCK,
      policy: 'replace',
      hooks,
      now: time.now,
      drain: false,
    })
    expect(resolved.outcome).toBe('published')
    expect(resolved.record).toMatchObject({ state: 'linked', bookId: BLOCK.bookId, entryId: BLOCK.entryId })
    expect(resolved.record.conflict).toBeUndefined()
    expect(disposed.sort()).toEqual(['comic', 'epub'])
    expect((await store.legacyRecords.list(MEMBER))[0]).toMatchObject({ state: 'ignored', ignoredAs: 'replaced' })
    // Still both copies before the post-commit GC.
    expect(files.saved.has(`ebooks/${MEMBER}/epub-1.epub`)).toBe(true)
    expect(files.saved.has(resolved.record.path)).toBe(true)
    const gc = await drainComicGc({ db: store.db, files, memberId: MEMBER })
    expect(gc.removed).toContain(`ebooks/${MEMBER}/epub-1.epub`)
    expect(files.saved.has(`ebooks/${MEMBER}/epub-1.epub`)).toBe(false)
    expect(files.saved.has(resolved.record.path)).toBe(true)
  })

  it('never deletes an old copy if the publish tx fails (lease re-check before retire)', async () => {
    const files = makeFilesWithEpub()
    const store = memoryComicDb()
    await store.db.write((tx) => tx.putEbook(epubRecord()))
    const time = clock()
    const lease = await acquireComicLease({ db: store.db, memberId: MEMBER, ownerId: 'owner-1', jobId: 'job-1', now: time.nowMs() })
    const staged = await stageBytes({ files, bytes: new TextEncoder().encode('x'), lease, jobId: 'job-1' })
    // Simulate takeover before publish.
    time.advance(11000)
    const taken = await acquireComicLease({ db: store.db, memberId: MEMBER, ownerId: 'owner-2', jobId: 'job-2', now: time.nowMs() })
    const failed = await publishComicCopy({
      db: store.db,
      files,
      memberId: MEMBER,
      draft: draftOf(staged),
      lease,
      target: BLOCK,
      policy: 'replace',
      now: time.now,
      drain: false,
    }).catch((error) => error)
    expect(isComicError(failed, 'lease_lost')).toBe(true)
    expect((await store.legacyRecords.list(MEMBER))[0]).toMatchObject({ state: 'linked', bookId: BLOCK.bookId })
    expect(files.saved.has(`ebooks/${MEMBER}/epub-1.epub`)).toBe(true)
    expect(await store.db.read((tx) => tx.listComics(MEMBER))).toEqual([])
    await releaseComicLease({ db: store.db, memberId: MEMBER, lease: taken })
  })

  it('re-checks the session fence inside the publish tx (marker removed/owner switch commits nothing) and normal publish with a token succeeds', async () => {
    for (const scenario of ['marker_removed', 'owner_switch'] as const) {
      const files = makeFilesWithEpub()
      const store = memoryComicDb()
      await store.db.write((tx) => tx.putEbook(epubRecord()))
      const time = clock()
      const lease = await acquireComicLease({ db: store.db, memberId: MEMBER, ownerId: 'owner-1', jobId: 'job-fence', now: time.nowMs() })
      const staged = await stageBytes({ files, bytes: new TextEncoder().encode('fence-bytes'), lease, jobId: 'job-fence' })
      const storage = memoryStorage()
      const fence = createComicSessionFence({ storage, memberId: MEMBER, ownerId: 'owner-1', now: () => 1000 })
      const token = need(fence.capture())
      let writes = 0
      const guarded: ComicDb = {
        read: (fn) => store.db.read(fn),
        write: (fn) => {
          writes++
          // The session marker is gone / switched just before the publish tx callback runs.
          if (scenario === 'marker_removed') storage.removeItem(COMIC_SESSION_KEY)
          else storage.setItem(COMIC_SESSION_KEY, JSON.stringify({ version: 1, memberId: 'member-2', at: 2000 }))
          return store.db.write(fn)
        },
      }
      const library = createComicLibrary({ memberId: MEMBER, db: guarded, files, storage, ownerId: 'owner-1', fence })
      const rejected = await library.publish(draftOf(staged), { lease, fenceToken: token, target: BLOCK, policy: 'replace' }).catch((error) => error)
      expect(writes).toBe(1)
      expect(isComicError(rejected, 'canceled')).toBe(true)
      expect(token.signal.aborted).toBe(true)
      // No comic record/link committed, no retire/GC queued, the live staged job and old EPUB copy stay.
      expect(await store.db.read((tx) => tx.listComics(MEMBER))).toEqual([])
      expect((await store.legacyRecords.list(MEMBER))[0]).toMatchObject({ state: 'linked', bookId: BLOCK.bookId, entryId: BLOCK.entryId })
      expect(await store.db.read((tx) => tx.getFolder(comicGcKey(MEMBER)))).toBeNull()
      expect(files.saved.has(comicJobPartPath(MEMBER, 'job-fence'))).toBe(true)
      expect(files.saved.has(`ebooks/${MEMBER}/epub-1.epub`)).toBe(true)
    }

    // Normal publish with the fence token still succeeds and links the record.
    const files = memoryFiles()
    const store = memoryComicDb()
    const storage = memoryStorage()
    const fence = createComicSessionFence({ storage, memberId: MEMBER, ownerId: 'owner-1', now: () => 1000 })
    const token = need(fence.capture())
    const library = createComicLibrary({ memberId: MEMBER, db: store.db, files, storage, ownerId: 'owner-1', fence })
    const lease = await library.acquireLease('job-fence-ok')
    const staged = await stageBytes({ files, bytes: new TextEncoder().encode('fence-ok'), lease, jobId: 'job-fence-ok' })
    const published = await library.publish(draftOf(staged), { lease, fenceToken: token, target: BLOCK, policy: 'ask' })
    expect(published.outcome).toBe('published')
    expect(published.record).toMatchObject({ state: 'linked', bookId: BLOCK.bookId, entryId: BLOCK.entryId })
  })
})

describe('duplicate, missing copy and reader dispose hook', () => {
  it('detects exact duplicates (hash+size+orderVersion), keeps the complete copy and GCs the redundant job', async () => {
    const { files, store, time, lease, published } = await setupPublished({ jobId: 'job-dup-1', bytes: new TextEncoder().encode('same-bytes') })
    expect(published.record.state).toBe('unlinked')
    await releaseComicLease({ db: store.db, memberId: MEMBER, lease })
    const lease2 = await acquireComicLease({ db: store.db, memberId: MEMBER, ownerId: 'owner-2', jobId: 'job-dup-2', now: time.nowMs() })
    const duplicate = await stageBytes({ files, bytes: new TextEncoder().encode('same-bytes'), lease: lease2, jobId: 'job-dup-2' })
    const result = await publishComicCopy({ db: store.db, files, memberId: MEMBER, draft: draftOf(duplicate), lease: lease2, now: time.now })
    expect(result.outcome).toBe('duplicate')
    expect(result.duplicate).toBe(true)
    expect(result.record.path).toBe(published.record.path)
    expect(files.saved.has(published.record.path)).toBe(true)
    expect(files.saved.has(duplicate.path)).toBe(false)
    expect(await store.db.read((tx) => tx.listComics(MEMBER))).toHaveLength(1)

    // Same bytes but another orderVersion is a different identity (new record).
    await releaseComicLease({ db: store.db, memberId: MEMBER, lease: lease2 })
    const lease3 = await acquireComicLease({ db: store.db, memberId: MEMBER, ownerId: 'owner-2', jobId: 'job-dup-3', now: time.nowMs() })
    const otherOrder = await stageBytes({
      files,
      bytes: new TextEncoder().encode('same-bytes'),
      lease: lease3,
      jobId: 'job-dup-3',
      manifestValue: manifest({ orderVersion: 2 }),
    })
    expect(otherOrder.identity.sha256).toBe(published.record.hash)
    expect(comicRecordId(otherOrder.identity)).not.toBe(published.record.id)
    const second = await publishComicCopy({ db: store.db, files, memberId: MEMBER, draft: draftOf(otherOrder), lease: lease3, now: time.now })
    expect(second.outcome).toBe('published')
    expect(await store.db.read((tx) => tx.listComics(MEMBER))).toHaveLength(2)

    // Same-prefix different bytes get different full hashes/ids.
    await releaseComicLease({ db: store.db, memberId: MEMBER, lease: lease3 })
    const lease4 = await acquireComicLease({ db: store.db, memberId: MEMBER, ownerId: 'owner-2', jobId: 'job-dup-4', now: time.nowMs() })
    const otherBytes = await stageBytes({ files, bytes: new TextEncoder().encode('same-bytez'), lease: lease4, jobId: 'job-dup-4' })
    expect(otherBytes.identity.sha256).not.toBe(published.record.hash)
    expect(comicRecordId(otherBytes.identity)).not.toBe(published.record.id)
  })

  it('treats missing copy as a distinct state while the record stays linked, and separate from missing assets/unlinked', async () => {
    const { files, store, published } = await setupPublished({ target: BLOCK })
    const [record] = await store.db.read((tx) => tx.listComics(MEMBER))
    expect(record?.state).toBe('linked')
    expect(await comicReadiness(need(record), files)).toMatchObject({ state: 'ready', copyPresent: true, offlineReady: true })
    files.saved.delete(need(record).path)
    expect((await store.db.read((tx) => tx.listComics(MEMBER)))[0]?.state).toBe('linked')
    expect(await comicReadiness(need(record), files)).toEqual({ state: 'missing_copy', copyPresent: false, offlineReady: false })
    expect(await comicReadiness(need(record), files, { assetsMissing: ['comic-pdf-worker'] })).toMatchObject({ state: 'missing_copy' })
    // A present copy with missing code/assets is a separate state.
    files.saved.set(need(record).path, new TextEncoder().encode('comic volume bytes'))
    expect(await comicReadiness(need(record), files, { assetsMissing: ['comic-pdf-worker'] })).toMatchObject({
      state: 'missing_assets',
      copyPresent: true,
      offlineReady: false,
      missingAssets: ['comic-pdf-worker'],
    })
    const reconciled = await reconcileComicMember({ db: store.db, files, memberId: MEMBER, now: () => new Date(Date.parse('2026-10-07T10:00:00Z')) })
    expect(reconciled.missing).toEqual([])
    // Record stays linked (not unlinked/missing code) and local bytes are bounded range reads.
    const bytes = await comicLocalBytes(files, need(record)).slice(0, 5)
    expect(new TextDecoder().decode(bytes)).toBe('comic')
    await expect(comicLocalBytes(files, need(record)).slice(0, 999)).rejects.toMatchObject({ code: 'bad_range' })
    expect(published.record.id).toBe(need(record).id)
  })

  it('calls the reader-owned dispose hook before unlink/ignore and deletes only after the commit', async () => {
    const { files, store, published } = await setupPublished({ target: BLOCK })
    const hooks = createComicDisposeHooks()
    let disposed = false
    let copyPresentAtDispose = false
    hooks.register(published.record.id, () => {
      disposed = true
      copyPresentAtDispose = files.saved.has(published.record.path)
    })
    expect(await unlinkComic({ db: store.db, files, memberId: MEMBER, recordId: published.record.id, hooks, drain: false })).toBe(true)
    expect(disposed).toBe(true)
    expect(copyPresentAtDispose).toBe(true)
    expect(await store.db.read((tx) => tx.listComics(MEMBER))).toEqual([])
    expect(files.saved.has(published.record.path)).toBe(true)
    await drainComicGc({ db: store.db, files, memberId: MEMBER })
    expect(files.saved.has(published.record.path)).toBe(false)
    expect(hooks.has(published.record.id)).toBe(false)

    const second = await setupPublished({ jobId: 'job-ignore', bytes: new TextEncoder().encode('ignore me') })
    const ignored = await ignoreComic({ db: second.store.db, files: second.files, memberId: MEMBER, recordId: second.published.record.id })
    expect(ignored).toMatchObject({ state: 'ignored', ignoredAs: 'ignored' })
    expect(second.files.saved.has(second.published.record.path)).toBe(false)
  })
})

describe('reconcile, old/new compatibility, old-client wipe and restore', () => {
  it('keeps a live-lease partial, deletes stale/unleased job dirs, and never deletes referenced files', async () => {
    const files = memoryFiles()
    const store = memoryComicDb()
    const now = 1000
    const lease = await acquireComicLease({ db: store.db, memberId: MEMBER, ownerId: 'owner-1', jobId: 'job-live', now })
    // Partial live job dir with mismatched job.json.
    await files.write(comicJobPartPath(MEMBER, 'job-live'), new Uint8Array([1, 2, 3, 4]))
    await files.write(comicJobMetaPath(MEMBER, 'job-live'), new TextEncoder().encode(JSON.stringify({ version: 1, memberId: MEMBER, jobId: 'job-live', expectedBytes: 8 })))
    // Unleased stale org dir.
    await files.write(comicJobPartPath(MEMBER, 'job-orphan'), new Uint8Array([9]))
    await files.write(comicJobMetaPath(MEMBER, 'job-orphan'), new TextEncoder().encode(JSON.stringify({ version: 1, memberId: MEMBER, jobId: 'job-orphan', expectedBytes: 8 })))

    const fresh = await reconcileComicMember({ db: store.db, files, memberId: MEMBER, now: () => new Date(now + 1000) })
    expect(fresh.keptJobs).toContain('job-live')
    expect(fresh.deletedJobs).toContain('job-orphan')
    expect(files.saved.has(comicJobPartPath(MEMBER, 'job-live'))).toBe(true)
    expect(files.saved.has(comicJobPartPath(MEMBER, 'job-orphan'))).toBe(false)

    // Lease heartbeat stale beyond GC TTL (30 s) -> the partial dir is removed.
    const stale = await reconcileComicMember({ db: store.db, files, memberId: MEMBER, now: () => new Date(now + 40_000) })
    expect(stale.deletedJobs).toContain('job-live')
    expect(files.saved.has(comicJobPartPath(MEMBER, 'job-live'))).toBe(false)
    await releaseComicLease({ db: store.db, memberId: MEMBER, lease })
  })

  it('keeps old clients blind to comics, splits snapshots, leaves unknown schemas alone, and old wipe clears everything', async () => {
    const { files, store, published } = await setupPublished({ seedEpub: true, target: BLOCK })
    const comic = published.record
    expect((await store.legacyRecords.list(MEMBER)).map((record) => record.id)).toEqual(['epub-1'])
    expect(store.rawGet(MEMBER, comic.id)).toBeNull()
    expect(store.rawGet(comicMemberId(MEMBER), comic.id)).toBeTruthy()
    expect((await store.db.read((tx) => tx.listComics(MEMBER))).map((record) => record.id)).toEqual([comic.id])

    // Unknown schema/kind records are ignored safely and never deleted.
    await store.db.write(async (tx) => {
      await tx.putComic({ ...comic, id: 'future-comic', schema: 2 } as unknown as ComicRecord)
    })
    expect((await store.db.read((tx) => tx.listComics(MEMBER))).map((record) => record.id)).toEqual([comic.id])
    const reconcile = await reconcileComicMember({ db: store.db, files, memberId: MEMBER, now: () => new Date('2026-10-07T10:00:00Z') })
    expect(reconcile.missing).toEqual([])
    expect(store.rawGet(comicMemberId(MEMBER), 'future-comic')).toBeTruthy()

    // Snapshot split: legacy key only EPUBs; comic key only comics; unknown version ignored.
    const storage = memoryStorage()
    const epub = epubRecord()
    saveEbooksComicSnapshot(storage, MEMBER, { records: [comic], missing: new Set([comic.id]) })
    saveEbooksSnapshot(storage, MEMBER, { records: [epub, comic as never], missing: new Set(), folder: null })
    expect(readEbooksSnapshot(storage, MEMBER)?.records.map((record) => record.id)).toEqual(['epub-1'])
    const comicSnapshot = readEbooksComicSnapshot(storage, MEMBER)
    expect(comicSnapshot?.records.map((record) => record.id)).toEqual([comic.id])
    expect(comicSnapshot?.missing).toEqual([comic.id])
    expect(storage.getItem(EBOOKS_COMIC_SNAPSHOT_KEY)).toContain(comic.id)
    storage.setItem(EBOOKS_COMIC_SNAPSHOT_KEY, JSON.stringify({ version: 99, memberId: MEMBER, records: [] }))
    expect(readEbooksComicSnapshot(storage, MEMBER)).toBeNull()

    // Old client wipe: storage keys (both snapshots + session marker), IndexedDB stores and OPFS ebooks all go.
    storage.setItem(EBOOKS_SNAPSHOT_KEY, 'epub-snapshot')
    storage.setItem(EBOOKS_COMIC_SNAPSHOT_KEY, 'comic-snapshot')
    storage.setItem(COMIC_SESSION_KEY, JSON.stringify({ version: 1, memberId: MEMBER, at: 1 }))
    storage.setItem('libellus-theme', 'dark')
    const caches = { delete: async () => true }
    const filesRoot = {
      getDirectory: async () =>
        ({
          removeEntry: async (name: string) => {
            for (const key of [...files.saved.keys()]) if (key === name || key.startsWith(`${name}/`)) files.saved.delete(key)
          },
        }) as unknown as FileSystemDirectoryHandle,
    }
    const env: DeviceEnvironment = { storage, indexedDB: fakeIndexedDb(store), caches, files: filesRoot }
    await forgetMemberData(env)
    expect(storage.keys()).toEqual(['libellus-theme'])
    expect(await store.db.read((tx) => tx.listComics(MEMBER))).toEqual([])
    expect(await store.legacyRecords.list(MEMBER)).toEqual([])
    expect([...files.saved.keys()]).toEqual([])
  })

  it('retries a stale comic dir left by a failed old-client OPFS removal on next load, without touching EPUB data', async () => {
    const files = memoryFiles()
    const store = memoryComicDb()
    // Leftover comic partial from an old wipe whose removeEntry failed while a sync handle was open.
    files.saved.set(`ebooks/${MEMBER}/comics/objects/job-kill/part.bin`, new Uint8Array([1, 2, 3]))
    files.saved.set(`ebooks/${MEMBER}/comics/objects/job-kill/job.json`, new TextEncoder().encode('{"version":1}'))
    // Pure EPUB data from a user who never had comics must survive startup with no marker.
    files.saved.set(`ebooks/${MEMBER}/epub-1.epub`, new Uint8Array([1, 2, 3, 4, 5]))
    await store.db.write((tx) => tx.putEbook(epubRecord()))
    const storage = memoryStorage()
    // Old wipe removed keys/DB, marker absent, but OPFS comic bytes remained.
    const report = await reconcileComicStartup({ db: store.db, files, storage, now: () => new Date('2026-10-07T10:00:00Z') })
    expect(report.cleaned).toContain(MEMBER)
    expect(files.saved.has(`ebooks/${MEMBER}/comics/objects/job-kill/part.bin`)).toBe(false)
    expect(files.saved.has(`ebooks/${MEMBER}/epub-1.epub`)).toBe(true)
    expect((await store.legacyRecords.list(MEMBER)).map((record) => record.id)).toEqual(['epub-1'])

    // Cleanup failure is reported as pending and retried cleanly next load.
    const store2 = memoryComicDb()
    await store2.db.write((tx) => tx.putEbook(epubRecord()))
    await store2.db.write((tx) => tx.putComic({ ...publishedRecordStub(), memberId: comicMemberId(MEMBER) }))
    const failingFiles = memoryFiles()
    failingFiles.saved.set(`ebooks/${MEMBER}/comics/objects/job-x/part.bin`, new Uint8Array([1]))
    failingFiles.saved.set(`ebooks/${MEMBER}/epub-1.epub`, new Uint8Array([1, 2, 3, 4, 5]))
    const originalRemoveDir = failingFiles.removeDir
    let failOnce = true
    failingFiles.removeDir = async (path: string) => {
      if (failOnce) {
        failOnce = false
        throw new DOMException('handle open', 'InvalidStateError')
      }
      return originalRemoveDir(path)
    }
    const start2 = memoryStorage()
    const first = await reconcileComicStartup({ db: store2.db, files: failingFiles, storage: start2, now: () => new Date('2026-10-07T10:00:00Z') })
    expect(first.pendingCleanup).toContain(MEMBER)
    expect(await store2.db.read((tx) => tx.listComics(MEMBER))).toEqual([])
    expect(failingFiles.saved.has(`ebooks/${MEMBER}/comics/objects/job-x/part.bin`)).toBe(true)
    // Next load retries the lingering dir.
    const second = await reconcileComicStartup({ db: store2.db, files: failingFiles, storage: start2, now: () => new Date('2026-10-07T10:00:01Z') })
    expect(second.cleaned).toContain(MEMBER)
    expect(failingFiles.saved.has(`ebooks/${MEMBER}/comics/objects/job-x/part.bin`)).toBe(false)
    expect(failingFiles.saved.has(`ebooks/${MEMBER}/epub-1.epub`)).toBe(true)
  })

  it('cross-tab old wipe aborts the session fence, and offline restore vs confirmed sign-out stay distinct', async () => {
    const storage = memoryStorage()
    const listeners: ((event: { key: string | null }) => void)[] = []
    const target = {
      addEventListener: (_type: 'storage', listener: (event: { key: string | null }) => void) => void listeners.push(listener),
      removeEventListener: () => undefined,
      fire: (key: string | null) => listeners.forEach((listener) => listener({ key })),
    }
    const fence = createComicSessionFence({ storage, memberId: MEMBER, ownerId: 'owner-1', now: () => 1000 })
    const detach = fence.attach(target)
    const lost: string[] = []
    fence.onLost((reason) => void lost.push(reason))
    const token = need(fence.capture())
    expect(readComicSessionMarker(storage)?.memberId).toBe(MEMBER)
    expect(() => fence.check(token)).not.toThrow()
    // Another tab signs in as B: marker changes; storage event fences this tab.
    storage.setItem(COMIC_SESSION_KEY, JSON.stringify({ version: 1, memberId: 'member-2', at: 2000 }))
    target.fire(COMIC_SESSION_KEY)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(lost).toEqual(['owner_switch'])
    expect(token.signal.aborted).toBe(true)
    expect(() => fence.check(token)).toThrow()
    expect(fence.memberId).toBeNull()
    detach()

    // Old client wipe removes every libellus.* key (marker included); storage event fences the live tab.
    const fence2 = createComicSessionFence({ storage, memberId: MEMBER, ownerId: 'owner-2', now: () => 3000 })
    const token2 = need(fence2.capture())
    const lost2: string[] = []
    fence2.onLost((reason) => void lost2.push(reason))
    clearLocalData(storage)
    await fence2.handleStorageEvent(COMIC_SESSION_KEY)
    expect(lost2).toEqual(['marker_removed'])
    expect(token2.signal.aborted).toBe(true)
    expect(() => fence2.check(token2)).toThrow()
    expect(storage.keys()).toEqual([])

    // Offline saved-member restore never wipes; confirmed signed-out state is a sign-out; another member is an owner switch.
    expect(comicSessionIntent({ memberId: null, unreachable: true, savedMemberId: MEMBER, currentMemberId: MEMBER })).toBe('keep_offline')
    expect(comicSessionIntent({ memberId: null, unreachable: false, savedMemberId: MEMBER, currentMemberId: null })).toBe('confirmed_sign_out')
    expect(comicSessionIntent({ memberId: 'member-2', unreachable: false, savedMemberId: MEMBER, currentMemberId: MEMBER })).toBe('owner_switch')
    expect(comicSessionIntent({ memberId: MEMBER, unreachable: false, savedMemberId: null, currentMemberId: null })).toBe('adopt')

    // Confirmed sign-out: fence forget clears marker, aborts token and cleanup removes only comics.
    const files = memoryFiles()
    const store = memoryComicDb()
    const { published } = await setupPublished({ files, store, target: BLOCK })
    files.saved.set(`ebooks/${MEMBER}/epub-1.epub`, new Uint8Array([1]))
    const fence3 = createComicSessionFence({ storage, memberId: MEMBER, ownerId: 'owner-3', now: () => 4000 })
    const token3 = need(fence3.capture())
    let cleaned = false
    fence3.onLost(async (reason) => {
      if (reason === 'signed_out') {
        await cleanupComicMember({ db: store.db, files, storage, memberId: MEMBER })
        cleaned = true
      }
    })
    await fence3.forget('signed_out')
    expect(cleaned).toBe(true)
    expect(token3.signal.aborted).toBe(true)
    expect(() => fence3.check(token3)).toThrow()
    expect(readComicSessionMarker(storage)).toBeNull()
    expect(await store.db.read((tx) => tx.listComics(MEMBER))).toEqual([])
    expect(files.saved.has(published.record.path)).toBe(false)
    expect(files.saved.has(`ebooks/${MEMBER}/epub-1.epub`)).toBe(true)
  })
})

function publishedRecordStub(): ComicRecord {
  return {
    id: 'stub-comic',
    memberId: comicMemberId(MEMBER),
    kind: 'comic',
    schema: 1,
    format: 'pdf',
    hash: 'b'.repeat(64),
    size: 4,
    path: `ebooks/${MEMBER}/comics/objects/job-stub/part.bin`,
    coverPath: null,
    indexPath: null,
    pageCount: 1,
    orderVersion: 1,
    metadata: {},
    state: 'unlinked',
    bookId: null,
    entryId: null,
    candidates: [],
    linkedAt: null,
    addedAt: '2026-10-07T10:00:00.000Z',
  }
}

describe('worker bridge: cancellable jobs, no main-thread fallback', () => {
  function fakeWorker() {
    const posted: unknown[] = []
    const worker = {
      posted,
      terminated: false,
      onmessage: null as ((event: MessageEvent) => void) | null,
      onerror: null as ((event: unknown) => void) | null,
      postMessage(message: unknown) {
        posted.push(message)
      },
      terminate() {
        worker.terminated = true
      },
      reply(message: unknown) {
        worker.onmessage?.({ data: message } as MessageEvent)
      },
    }
    return worker
  }
  const request = {
    memberId: MEMBER,
    jobId: 'job-1',
    format: 'pdf',
    file: new Blob([new Uint8Array([1, 2, 3])]),
    lease: { ownerId: 'owner-1', epoch: 1 },
    manifest: manifest(),
  } as never
  const result = { writtenBytes: 3, path: 'p', identity: { version: 1, sha256: 'a'.repeat(64), size: 3, orderVersion: 1 } } as never

  it('resolves replies, rejects failures with stable codes, and aborts/cancels a pending waiter', async () => {
    const worker = fakeWorker()
    const bridge = createComicWorkerBridge({ factory: () => worker as unknown as ComicWorkerLike })
    const ok = bridge.stage(request)
    worker.reply({ id: 1, ok: true, result })
    await expect(ok).resolves.toBe(result)

    const failed = bridge.stage(request)
    worker.reply({ id: 2, ok: false, error: { code: 'corrupt' } })
    await expect(failed).rejects.toMatchObject({ code: 'corrupt' })

    const controller = new AbortController()
    const pending = bridge.stage(request, { signal: controller.signal })
    expect(bridge.pending).toBe(1)
    controller.abort()
    await expect(pending).rejects.toMatchObject({ code: 'canceled' })
    expect(bridge.pending).toBe(0)
    expect(worker.posted).toEqual(expect.arrayContaining([{ type: 'cancel', id: 3 }]))
  })

  it('rejects waiters on timeout, terminate and worker errors; refuses without a worker (no main fallback)', async () => {
    const worker1 = fakeWorker()
    const bridge1 = createComicWorkerBridge({ factory: () => worker1 as unknown as ComicWorkerLike })
    const timed = bridge1.stage(request, { timeoutMs: 5 })
    await expect(timed).rejects.toMatchObject({ code: 'timed_out' })
    expect(worker1.terminated).toBe(true)
    expect(bridge1.pending).toBe(0)

    const worker2 = fakeWorker()
    const bridge2 = createComicWorkerBridge({ factory: () => worker2 as unknown as ComicWorkerLike })
    const first = bridge2.stage(request)
    bridge2.terminate()
    await expect(first).rejects.toMatchObject({ code: 'canceled' })
    expect(worker2.terminated).toBe(true)
    expect(bridge2.pending).toBe(0)

    const worker3 = fakeWorker()
    const bridge3 = createComicWorkerBridge({ factory: () => worker3 as unknown as ComicWorkerLike })
    const errored = bridge3.stage(request)
    worker3.onerror?.({ preventDefault: () => undefined })
    await expect(errored).rejects.toMatchObject({ code: 'unavailable' })
    expect(worker3.terminated).toBe(true)

    const missing = createComicWorkerBridge({
      factory: () => {
        throw new Error('no Worker')
      },
    })
    await expect(missing.stage(request)).rejects.toMatchObject({ code: 'unavailable' })
    expect(missing.pending).toBe(0)
  })

  it('library facade exposes readiness/local bytes, leases, publish and reader dispose', async () => {
    const files = memoryFiles()
    const store = memoryComicDb()
    const storage = memoryStorage()
    const time = clock()
    const library = createComicLibrary({ memberId: MEMBER, db: store.db, files, storage, ownerId: 'owner-1', now: time.now })
    const lease = await library.acquireLease('job-lib')
    const staged = await stageBytes({ files, bytes: new TextEncoder().encode('lib bytes'), lease, jobId: 'job-lib' })
    const published = await library.publish(draftOf(staged), { lease, target: BLOCK })
    expect(published.record.state).toBe('linked')
    expect(await library.list()).toHaveLength(1)
    const record = need((await library.list())[0])
    expect(await library.readiness(record)).toMatchObject({ state: 'ready', copyPresent: true })
    expect(new TextDecoder().decode(await library.localBytes(record).slice(0, 3))).toBe('lib')
    library.hooks.register(record.id, () => undefined)
    expect(library.hooks.has(record.id)).toBe(true)
    expect(await library.unlink(record.id)).toBe(true)
    expect(await library.list()).toEqual([])
    expect(await library.missing()).toEqual([])
    expect(await library.releaseLease(lease)).toBe(true)
  })
})
