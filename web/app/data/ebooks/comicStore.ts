import type { ComicFormat, ComicMetadata, CopyIdentity, DocumentManifest, ReaderReadiness, StagedManifest, StagingLease } from '@libellus/reader-engine/types'
import { resolveReaderLimits, type ReaderLimits } from '@libellus/reader-engine/limits'
import type { DeviceStorage } from '../localData'
import {
  boundComicMetadata,
  classifyComicError,
  comicCopyPresent,
  comicError,
  comicJobId,
  comicLocalBytes,
  comicMemberId,
  comicObjectsRoot,
  comicReadiness,
  comicRecordId,
  comicRoot,
  isValidComicRecord,
  plainComicMemberId,
  type ComicConflict,
  type ComicRecord,
  type ComicTarget,
  COMIC_SESSION_KEY,
} from './comic'
import {
  comicGcKey,
  comicLeaseKey,
  type ComicDb,
  type ComicGcRecord,
  type ComicLeaseRecord,
  type ComicTx,
} from './comicDb'
import type { EbookRecord } from './ebooks'
import type { EbookFiles } from './files'
import { clearAllEbooksComicSnapshot, clearEbooksComicSnapshot, saveEbooksComicSnapshot, EBOOKS_COMIC_SNAPSHOT_KEY } from './snapshot'

/**
 * Comic local-copy store (D1): leases, GC, publish-before-retire link
 * transactions across the EPUB + comic partitions, old-client wipe
 * compatibility, session ownership fence and the reader-owned dispose hook.
 * OPFS awaits never happen inside an IndexedDB transaction.
 */

// ------------------------------------------------------------------- leases

export async function acquireComicLease({
  db,
  memberId,
  ownerId,
  jobId,
  now = Date.now(),
  limits = resolveReaderLimits(),
}: {
  db: ComicDb
  memberId: string
  ownerId: string
  jobId: string
  now?: number
  limits?: ReaderLimits
}): Promise<ComicLeaseRecord> {
  comicJobId(jobId)
  return db.write(async (tx) => {
    const key = comicLeaseKey(memberId)
    const prev = await tx.getFolder<ComicLeaseRecord>(key)
    const valid = prev !== null && prev.version === 1 && prev.memberId === memberId && typeof prev.epoch === 'number'
    if (prev && valid) {
      const fresh = now - prev.heartbeatAt < limits.leaseStaleMs
      if (fresh) {
        if (prev.ownerId !== ownerId || prev.jobId !== jobId) throw comicError('busy')
        const renewed: ComicLeaseRecord = { ...prev, heartbeatAt: now }
        await tx.putFolder(key, renewed)
        return renewed
      }
    }
    const lease: ComicLeaseRecord = {
      version: 1,
      memberId,
      ownerId,
      jobId,
      epoch: prev && valid ? prev.epoch + 1 : 1,
      heartbeatAt: now,
    }
    await tx.putFolder(key, lease)
    return lease
  })
}

export async function heartbeatComicLease({
  db,
  memberId,
  lease,
  now = Date.now(),
}: {
  db: ComicDb
  memberId: string
  lease: Pick<StagingLease, 'ownerId' | 'epoch'>
  now?: number
}): Promise<ComicLeaseRecord> {
  return db.write(async (tx) => {
    const key = comicLeaseKey(memberId)
    const stored = await tx.getFolder<ComicLeaseRecord>(key)
    if (!stored || stored.version !== 1 || stored.memberId !== memberId || stored.ownerId !== lease.ownerId || stored.epoch !== lease.epoch) {
      throw comicError('lease_lost')
    }
    const next: ComicLeaseRecord = { ...stored, heartbeatAt: now }
    await tx.putFolder(key, next)
    return next
  })
}

export async function releaseComicLease({
  db,
  memberId,
  lease,
}: {
  db: ComicDb
  memberId: string
  lease: Pick<StagingLease, 'ownerId' | 'epoch'>
}): Promise<boolean> {
  return db.write(async (tx) => {
    const key = comicLeaseKey(memberId)
    const stored = await tx.getFolder<ComicLeaseRecord>(key)
    if (!stored || stored.version !== 1 || stored.ownerId !== lease.ownerId || stored.epoch !== lease.epoch) return false
    await tx.deleteFolder(key)
    return true
  })
}

async function assertLeaseInTx(tx: ComicTx, memberId: string, lease: Pick<StagingLease, 'ownerId' | 'epoch'>, jobId?: string): Promise<ComicLeaseRecord> {
  const stored = await tx.getFolder<ComicLeaseRecord>(comicLeaseKey(memberId))
  if (
    !stored ||
    stored.version !== 1 ||
    stored.memberId !== memberId ||
    stored.ownerId !== lease.ownerId ||
    stored.epoch !== lease.epoch ||
    (jobId !== undefined && stored.jobId !== jobId)
  ) {
    throw comicError('lease_lost')
  }
  return stored
}

/** Transaction-side lease re-check (publish/link guards call this inside their readwrite tx). */
export async function checkComicLease({
  db,
  memberId,
  lease,
  jobId,
}: {
  db: ComicDb
  memberId: string
  lease: Pick<StagingLease, 'ownerId' | 'epoch'>
  jobId?: string
}): Promise<boolean> {
  return db.read(async (tx) => {
    await assertLeaseInTx(tx, memberId, lease, jobId)
    return true
  })
}

// ------------------------------------------------------------------- GC

async function referencedPathsInTx(tx: ComicTx, memberId: string): Promise<Set<string>> {
  const namespaced = comicMemberId(memberId)
  const records = (await tx.allRecords()) as {
    memberId?: string
    state?: string
    path?: string
    coverPath?: string | null
    indexPath?: string | null
    kind?: string
    schema?: number
  }[]
  const referenced = new Set<string>()
  for (const record of records) {
    if (record.memberId !== memberId && record.memberId !== namespaced) continue
    const unknownComic = record.memberId === namespaced && !(record.kind === 'comic' && record.schema === 1)
    if (record.state === 'ignored' && !unknownComic) {
      // Known ignored records keep the record but not the bytes; unknown comic schemas fail safe (kept referenced).
      continue
    }
    if (record.path) referenced.add(record.path)
    if (record.coverPath) referenced.add(record.coverPath)
    if (record.indexPath) referenced.add(record.indexPath)
  }
  return referenced
}

async function queueGcInTx(tx: ComicTx, memberId: string, paths: readonly string[]): Promise<void> {
  const clean = [...new Set(paths.filter((path) => typeof path === 'string' && path.length > 0))]
  if (!clean.length) return
  const key = comicGcKey(memberId)
  const current = await tx.getFolder<ComicGcRecord>(key)
  const existing = current && current.version === 1 && Array.isArray(current.paths) ? current.paths : []
  await tx.putFolder(key, { version: 1, paths: [...new Set([...existing, ...clean])] } satisfies ComicGcRecord)
}

const jobDirOfObjectPath = (path: string): string | null => {
  const match = /^(ebooks\/[^/]+\/comics\/objects\/[^/]+)\//.exec(path)
  return match?.[1] ?? null
}

async function deleteGcPath(files: EbookFiles, path: string, referenced: ReadonlySet<string>): Promise<void> {
  const jobDir = jobDirOfObjectPath(path)
  if (jobDir) {
    const used = [...referenced].some((candidate) => candidate.startsWith(`${jobDir}/`))
    if (!used) {
      await files.removeDir(jobDir)
      return
    }
  }
  await files.remove(path)
}

export type ComicGcReport = { removed: string[]; remaining: string[] }

/**
 * Best-effort post-commit GC: read queue + referenced records in one tx, delete
 * OPFS paths outside any tx, then filter the queue in a second tx (so a
 * concurrent publish that appended paths is not overwritten).
 */
export async function drainComicGc({
  db,
  files,
  memberId,
}: {
  db: ComicDb
  files: EbookFiles
  memberId: string
}): Promise<ComicGcReport> {
  const plan = await db.read(async (tx) => {
    const queue = await tx.getFolder<ComicGcRecord>(comicGcKey(memberId))
    if (!queue || queue.version !== 1 || !Array.isArray(queue.paths) || queue.paths.length === 0) return null
    const referenced = await referencedPathsInTx(tx, memberId)
    const unique = [...new Set(queue.paths)]
    return { paths: unique, referenced: [...referenced] }
  })
  if (!plan) return { removed: [], remaining: [] }
  const referenced = new Set(plan.referenced)
  const removed: string[] = []
  for (const path of plan.paths) {
    if (referenced.has(path)) continue
    try {
      await deleteGcPath(files, path, referenced)
      removed.push(path)
    } catch {
      // Missing is fine; a locked/unknown error leaves the path queued for the next reconcile.
      const size = await files.size(path).catch(() => null)
      if (size === null) removed.push(path)
    }
  }
  const remaining = await db.write(async (tx) => {
    const queue = await tx.getFolder<ComicGcRecord>(comicGcKey(memberId))
    if (!queue || queue.version !== 1 || !Array.isArray(queue.paths)) return []
    const removedSet = new Set(removed)
    const next = [...new Set(queue.paths.filter((path) => !removedSet.has(path)))]
    if (next.length) await tx.putFolder(comicGcKey(memberId), { version: 1, paths: next } satisfies ComicGcRecord)
    else await tx.deleteFolder(comicGcKey(memberId))
    return next
  })
  return { removed, remaining }
}

// ------------------------------------------------------------------- publish

export type ComicDraft = {
  readonly jobId: string
  readonly identity: CopyIdentity
  readonly manifest: DocumentManifest
  readonly path: string
  readonly coverPath?: string | null
  readonly indexPath?: string | null
  readonly metadata: ComicMetadata
  readonly pageCount: number
  readonly format: ComicFormat
  readonly orderVersion?: number
}

export type ComicPublishPolicy = 'ask' | 'replace'

export type ComicPublishResult = {
  readonly outcome: 'published' | 'duplicate' | 'conflict'
  readonly record: ComicRecord
  readonly duplicate: boolean
  readonly queued: readonly string[]
  readonly gc: ComicGcReport
}

type PublishTxResult = {
  outcome: 'published' | 'duplicate' | 'conflict'
  record: ComicRecord
  duplicate: boolean
  queued: string[]
}

function summarizeConflict(partition: 'epub' | 'comic', record: EbookRecord | ComicRecord): ComicConflict {
  return {
    kind: 'link_taken',
    bookId: record.bookId,
    entryId: record.entryId,
    other: { partition, id: record.id, bookId: record.bookId, entryId: record.entryId },
  }
}

function retireRecord(record: EbookRecord | ComicRecord, partition: 'epub' | 'comic'): EbookRecord | ComicRecord {
  const retired = {
    ...record,
    state: 'ignored' as const,
    ignoredAs: 'replaced' as const,
    bookId: null,
    entryId: null,
    candidates: [] as string[],
    linkedAt: null,
  }
  if (partition === 'comic' && 'conflict' in retired) delete (retired as { conflict?: ComicConflict }).conflict
  return retired as EbookRecord | ComicRecord
}

function retiredPathsOf(record: EbookRecord | ComicRecord): string[] {
  const paths: string[] = []
  if (record.path) paths.push(record.path)
  if (record.coverPath) paths.push(record.coverPath)
  return paths
}

function validateDraft(memberId: string, draft: ComicDraft) {
  const identity = draft.identity
  const orderVersion = draft.orderVersion ?? identity.orderVersion ?? draft.manifest.orderVersion
  if (
    identity.version !== 1 ||
    !/^[0-9a-f]{64}$/.test(identity.sha256) ||
    !Number.isInteger(identity.size) ||
    identity.size <= 0 ||
    identity.orderVersion !== orderVersion ||
    draft.manifest.version !== 1 ||
    draft.manifest.format !== draft.format
  ) {
    throw comicError('corrupt')
  }
  if (!Number.isSafeInteger(draft.pageCount) || draft.pageCount <= 0) throw comicError('corrupt')
  comicJobId(draft.jobId)
  if (draft.path.includes('..') || !draft.path.startsWith(`${comicObjectsRoot(memberId)}/`)) throw comicError('corrupt')
  if (draft.coverPath && (draft.coverPath.includes('..') || !draft.coverPath.startsWith(`${comicObjectsRoot(memberId)}/`))) throw comicError('corrupt')
  if (draft.indexPath && (draft.indexPath.includes('..') || !draft.indexPath.startsWith(`${comicObjectsRoot(memberId)}/`))) throw comicError('corrupt')
  return orderVersion
}

export type PublishComicInput = {
  readonly db: ComicDb
  readonly files: EbookFiles
  readonly memberId: string
  readonly draft: ComicDraft
  readonly lease: StagingLease
  readonly target?: ComicTarget | null
  readonly policy?: ComicPublishPolicy
  readonly now?: () => Date
  readonly limits?: ReaderLimits
  readonly hooks?: ComicDisposeHooks
  /** false simulates/needed for crash-before-GC testing; default true. */
  readonly drain?: boolean
  /** Session fence re-checked inside the publish readwrite tx (marker/owner/generation). */
  readonly fence?: Pick<ComicSessionFence, 'check'>
  readonly fenceToken?: ComicFenceToken
  /** Test seam / custom fence check called inside the tx before the lease re-check and writes. */
  readonly assertFence?: () => void
}

/**
 * Publish-before-retire link transaction (S1):
 * 1. pre-tx size check of the staged object (no OPFS await inside IDB);
 * 2. one readwrite tx re-checks the lease, reads both partitions, resolves
 *    duplicates/conflicts and either keeps both copies (`ask` + conflict
 *    marker) or retires the old record and queues its paths for GC (`replace`);
 * 3. after commit, best-effort GC removes only unreferenced paths.
 */
export async function publishComicCopy({
  db,
  files,
  memberId,
  draft,
  lease,
  target = null,
  policy = 'ask',
  now = () => new Date(),
  limits = resolveReaderLimits(),
  hooks,
  drain = true,
  fence,
  fenceToken,
  assertFence,
}: PublishComicInput): Promise<ComicPublishResult> {
  const orderVersion = validateDraft(memberId, draft)
  const identity = draft.identity
  const id = comicRecordId({ ...identity, orderVersion })
  const stagedSize = await files.size(draft.path)
  if (stagedSize !== identity.size) throw comicError('incomplete_copy')

  const existingBefore = await db.read(async (tx) => (await tx.listComics(memberId)).find((record) => record.id === id) ?? null)
  let existingCopyPresent = false
  let existingPathAtRead: string | null = null
  if (existingBefore && existingBefore.path !== draft.path) {
    existingPathAtRead = existingBefore.path
    existingCopyPresent = (await files.size(existingBefore.path)) === existingBefore.size
  }

  // Close any reader on records this operation is about to retire or replace (I1 hook).
  if (hooks) {
    if (existingBefore) await hooks.dispose(existingBefore.id)
    if (target && policy === 'replace') {
      const [epubs, comics] = await db.read(async (tx) => [await tx.listEbooks(memberId), await tx.listComics(memberId)] as const)
      for (const record of [...epubs, ...comics]) {
        if (record.id === id || record.state !== 'linked') continue
        if (record.bookId === target.bookId || record.entryId === target.entryId) await hooks.dispose(record.id)
      }
    }
  }

  const result = await db.write(async (tx): Promise<PublishTxResult> => {
    // Session fence/marker/owner/generation re-check first, synchronously, still inside the tx:
    // a marker removed or an owner switched between the caller's check and this tx aborts before
    // any record/link/GC write commits. `fence.check` only reads localStorage and schedules any
    // listener notification with `void`, so it never awaits inside the IDB transaction.
    if (assertFence) assertFence()
    else if (fenceToken) {
      if (!fence) throw comicError('canceled')
      fence.check(fenceToken)
    }
    await assertLeaseInTx(tx, memberId, lease, draft.jobId)
    const epubs = await tx.listEbooks(memberId)
    const comics = await tx.listComics(memberId)
    const existing = comics.find((record) => record.id === id) ?? null
    const stamp = now().toISOString()
    const metadata = boundComicMetadata(draft.metadata, limits)
    const namespaced = comicMemberId(memberId)

    if (existing) {
      const samePath = existing.path === draft.path
      if (existing.state === 'ignored' || (!samePath && (existing.path !== existingPathAtRead || existingCopyPresent))) {
        const queued: string[] = []
        if (!samePath) {
          await queueGcInTx(tx, memberId, [draft.path])
          queued.push(draft.path)
        }
        return { outcome: 'duplicate', record: existing, duplicate: true, queued }
      }
      if (samePath) return { outcome: 'duplicate', record: existing, duplicate: true, queued: [] }
      // Same exact identity with a missing copy: reuse the record identity, point at the new verified object.
      const queued = [existing.path]
      await queueGcInTx(tx, memberId, queued)
      const refreshed: ComicRecord = {
        ...existing,
        path: draft.path,
        coverPath: draft.coverPath ?? null,
        indexPath: draft.indexPath ?? null,
        format: draft.format,
        hash: identity.sha256,
        size: identity.size,
        orderVersion,
        pageCount: draft.pageCount,
        metadata,
      }
      await tx.putComic(refreshed)
      return { outcome: 'duplicate', record: refreshed, duplicate: true, queued }
    }

    const base: ComicRecord = {
      id,
      memberId: namespaced,
      kind: 'comic',
      schema: 1,
      format: draft.format,
      hash: identity.sha256,
      size: identity.size,
      path: draft.path,
      coverPath: draft.coverPath ?? null,
      indexPath: draft.indexPath ?? null,
      pageCount: draft.pageCount,
      orderVersion,
      metadata,
      state: 'unlinked',
      bookId: null,
      entryId: null,
      candidates: [],
      linkedAt: null,
      addedAt: stamp,
    }

    const queued: string[] = []
    if (target) {
      const conflicts: { partition: 'epub' | 'comic'; record: EbookRecord | ComicRecord }[] = []
      for (const record of epubs) if (record.state === 'linked' && (record.bookId === target.bookId || record.entryId === target.entryId)) conflicts.push({ partition: 'epub', record })
      for (const record of comics) if (record.id !== id && record.state === 'linked' && (record.bookId === target.bookId || record.entryId === target.entryId)) conflicts.push({ partition: 'comic', record })
      if (conflicts.length) {
        if (policy === 'replace') {
          for (const { partition, record } of conflicts) {
            const retired = retireRecord(record, partition)
            if (partition === 'epub') await tx.putEbook(retired as EbookRecord)
            else await tx.putComic(retired as ComicRecord)
            queued.push(...retiredPathsOf(record))
          }
          await queueGcInTx(tx, memberId, queued)
          const linked: ComicRecord = { ...base, state: 'linked', bookId: target.bookId, entryId: target.entryId, candidates: [], linkedAt: stamp }
          await tx.putComic(linked)
          return { outcome: 'published', record: linked, duplicate: false, queued }
        }
        const [first] = conflicts
        if (!first) throw comicError('unavailable')
        const conflict = summarizeConflict(first.partition, first.record)
        const waiting: ComicRecord = { ...base, state: 'unlinked', candidates: [target.bookId], conflict }
        await tx.putComic(waiting)
        return { outcome: 'conflict', record: waiting, duplicate: false, queued: [] }
      }
      const linked: ComicRecord = { ...base, state: 'linked', bookId: target.bookId, entryId: target.entryId, candidates: [], linkedAt: stamp }
      await tx.putComic(linked)
      return { outcome: 'published', record: linked, duplicate: false, queued: [] }
    }

    await tx.putComic(base)
    return { outcome: 'published', record: base, duplicate: false, queued: [] }
  })

  const gc = drain ? await drainComicGc({ db, files, memberId }) : { removed: [], remaining: [] }
  return { outcome: result.outcome, record: result.record, duplicate: result.duplicate, queued: result.queued, gc }
}

// ------------------------------------------------------------------- link/unlink/ignore

export type ComicDisposeHook = () => void | Promise<void>

export type ComicDisposeHooks = {
  /** Registers the reader-owned close for a record id; returns an unregister function. */
  register(key: string, dispose: ComicDisposeHook): () => void
  has(key: string): boolean
  dispose(key: string): Promise<boolean>
  disposeAll(): Promise<void>
}

/** Reader-owned dispose hook (I1 registers its reader close per record id). */
export function createComicDisposeHooks(): ComicDisposeHooks {
  const hooks = new Map<string, ComicDisposeHook>()
  return {
    register(key, dispose) {
      hooks.set(key, dispose)
      return () => {
        if (hooks.get(key) === dispose) hooks.delete(key)
      }
    },
    has: (key) => hooks.has(key),
    async dispose(key) {
      const hook = hooks.get(key)
      if (!hook) return false
      hooks.delete(key)
      await hook()
      return true
    },
    async disposeAll() {
      const all = [...hooks.values()]
      hooks.clear()
      for (const hook of all) await hook()
    },
  }
}

export type LinkComicInput = {
  readonly db: ComicDb
  readonly files: EbookFiles
  readonly memberId: string
  readonly recordId: string
  readonly target: ComicTarget
  readonly policy?: ComicPublishPolicy
  readonly now?: () => Date
  readonly limits?: ReaderLimits
  readonly hooks?: ComicDisposeHooks
  readonly drain?: boolean
}

/** Explicit link or replace from the UI, publish-before-retire across both partitions. */
export async function linkComicToEntry({
  db,
  files,
  memberId,
  recordId,
  target,
  policy = 'ask',
  now = () => new Date(),
  limits: _limits = resolveReaderLimits(),
  hooks,
  drain = true,
}: LinkComicInput): Promise<ComicPublishResult> {
  const before = await db.read(async (tx) => {
    const record = (await tx.listComics(memberId)).find((item) => item.id === recordId) ?? null
    const [epubs, comics] = [await tx.listEbooks(memberId), await tx.listComics(memberId)]
    return { record, others: [...epubs, ...comics].filter((item) => item.id !== recordId && item.state === 'linked' && (item.bookId === target.bookId || item.entryId === target.entryId)) }
  })
  if (!before.record) throw comicError('unavailable')
  if (hooks) {
    await hooks.dispose(recordId)
    if (policy === 'replace') for (const other of before.others) await hooks.dispose(other.id)
  }

  const result = await db.write(async (tx): Promise<PublishTxResult> => {
    const comics = await tx.listComics(memberId)
    const current = comics.find((record) => record.id === recordId)
    if (!current) throw comicError('unavailable')
    const epubs = await tx.listEbooks(memberId)
    const conflicts: { partition: 'epub' | 'comic'; record: EbookRecord | ComicRecord }[] = []
    for (const record of epubs) if (record.state === 'linked' && (record.bookId === target.bookId || record.entryId === target.entryId)) conflicts.push({ partition: 'epub', record })
    for (const record of comics) if (record.id !== recordId && record.state === 'linked' && (record.bookId === target.bookId || record.entryId === target.entryId)) conflicts.push({ partition: 'comic', record })
    const stamp = now().toISOString()
    const queued: string[] = []
    if (conflicts.length && policy !== 'replace') {
      const [first] = conflicts
      if (!first) throw comicError('unavailable')
      const conflict = summarizeConflict(first.partition, first.record)
      const waiting: ComicRecord = { ...current, state: 'unlinked', bookId: null, entryId: null, candidates: [target.bookId], conflict, linkedAt: null }
      await tx.putComic(waiting)
      return { outcome: 'conflict', record: waiting, duplicate: false, queued: [] }
    }
    if (conflicts.length) {
      for (const { partition, record } of conflicts) {
        const retired = retireRecord(record, partition)
        if (partition === 'epub') await tx.putEbook(retired as EbookRecord)
        else await tx.putComic(retired as ComicRecord)
        queued.push(...retiredPathsOf(record))
      }
      await queueGcInTx(tx, memberId, queued)
    }
    const linked: ComicRecord = {
      ...current,
      state: 'linked',
      bookId: target.bookId,
      entryId: target.entryId,
      candidates: [],
      conflict: undefined,
      ignoredAs: undefined,
      linkedAt: stamp,
    }
    await tx.putComic(linked)
    return { outcome: 'published', record: linked, duplicate: false, queued }
  })

  const gc = drain ? await drainComicGc({ db, files, memberId }) : { removed: [], remaining: [] }
  return { outcome: result.outcome, record: result.record, duplicate: result.duplicate, queued: result.queued, gc }
}

export type ComicRemoveInput = {
  readonly db: ComicDb
  readonly files: EbookFiles
  readonly memberId: string
  readonly recordId: string
  readonly hooks?: ComicDisposeHooks
  readonly now?: () => Date
  readonly drain?: boolean
}

/** Unlink/remove: dispose reader → delete record in tx → queue path → GC after commit. */
export async function unlinkComic({ db, files, memberId, recordId, hooks, drain = true }: ComicRemoveInput): Promise<boolean> {
  const record = await db.read(async (tx) => (await tx.listComics(memberId)).find((item) => item.id === recordId) ?? null)
  if (!record) return false
  await hooks?.dispose(record.id)
  const queued = await db.write(async (tx) => {
    const current = (await tx.listComics(memberId)).find((item) => item.id === recordId)
    if (!current) return null
    await tx.deleteRecord(comicMemberId(memberId), recordId)
    const paths = retiredPathsOf(current)
    await queueGcInTx(tx, memberId, paths)
    return paths
  })
  if (queued === null) return false
  if (drain) await drainComicGc({ db, files, memberId })
  return true
}

/** Ignore: dispose reader → mark record ignored in tx → queue path → GC after commit (record stays). */
export async function ignoreComic({
  db,
  files,
  memberId,
  recordId,
  hooks,
  drain = true,
}: ComicRemoveInput & { as?: 'ignored' | 'replaced' }): Promise<ComicRecord | null> {
  const record = await db.read(async (tx) => (await tx.listComics(memberId)).find((item) => item.id === recordId) ?? null)
  if (!record) return null
  await hooks?.dispose(record.id)
  const updated = await db.write(async (tx) => {
    const current = (await tx.listComics(memberId)).find((item) => item.id === recordId)
    if (!current) return null
    const ignored: ComicRecord = { ...current, state: 'ignored', ignoredAs: 'ignored', bookId: null, entryId: null, candidates: [], linkedAt: null, conflict: undefined }
    await tx.putComic(ignored)
    await queueGcInTx(tx, memberId, retiredPathsOf(current))
    return ignored
  })
  if (!updated) return null
  if (drain) await drainComicGc({ db, files, memberId })
  return updated
}

// ------------------------------------------------------------------- reconcile / wipe

export type ComicReconcileReport = {
  readonly memberId: string
  readonly deletedJobs: string[]
  readonly keptJobs: string[]
  readonly drained: string[]
  readonly remainingGc: string[]
  readonly missing: string[]
}

/**
 * Idempotent member reconcile: drain GC, delete unreferenced job dirs that
 * are not owned by a live lease, keep every referenced file and live-lease
 * job, and report missing copies (distinct from unlinked).
 */
export async function reconcileComicMember({
  db,
  files,
  memberId,
  now = () => new Date(),
  limits = resolveReaderLimits(),
}: {
  db: ComicDb
  files: EbookFiles
  memberId: string
  now?: () => Date
  limits?: ReaderLimits
}): Promise<ComicReconcileReport> {
  const drained = await drainComicGc({ db, files, memberId })
  const state = await db.read(async (tx) => {
    const comics = await tx.listComics(memberId)
    const lease = await tx.getFolder<ComicLeaseRecord>(comicLeaseKey(memberId))
    const referenced = [...(await referencedPathsInTx(tx, memberId))]
    return { comics, lease, referenced }
  })
  const nowMs = now().getTime()
  const lease = state.lease
  const liveLease =
    lease && lease.version === 1 && lease.memberId === memberId && nowMs - lease.heartbeatAt < limits.gcStaleTtlMs ? lease : null
  const deletedJobs: string[] = []
  const keptJobs: string[] = []
  let entries: { name: string; kind: 'file' | 'directory' }[]
  try {
    entries = await files.list(comicObjectsRoot(memberId))
  } catch {
    entries = []
  }
  for (const entry of entries) {
    if (entry.kind !== 'directory') continue
    const jobId = entry.name
    const jobDir = `${comicObjectsRoot(memberId)}/${jobId}`
    const referenced = state.referenced.some((path) => path === jobDir || path.startsWith(`${jobDir}/`))
    if (referenced) {
      keptJobs.push(jobId)
      continue
    }
    if (liveLease && liveLease.jobId === jobId) {
      keptJobs.push(jobId)
      continue
    }
    try {
      await files.removeDir(jobDir)
      deletedJobs.push(jobId)
    } catch {
      keptJobs.push(jobId)
    }
  }
  const missing: string[] = []
  for (const record of state.comics) {
    if (record.state === 'ignored') continue
    if ((await files.size(record.path)) !== record.size) missing.push(record.id)
  }
  return { memberId, deletedJobs, keptJobs, drained: drained.removed, remainingGc: drained.remaining, missing }
}

export type ComicCleanupReport = {
  readonly memberId: string
  readonly recordsDeleted: number
  readonly dirRemoved: boolean
  readonly markerCleared: boolean
}

/** Removes one member's comic records, lease/gc entries, comic OPFS tree and comic snapshot (EPUB files stay). */
export async function cleanupComicMember({
  db,
  files,
  storage,
  memberId,
  hooks,
  removeMarker = false,
}: {
  db: ComicDb
  files: EbookFiles
  storage?: Pick<DeviceStorage, 'getItem' | 'setItem' | 'removeItem'>
  memberId: string
  hooks?: ComicDisposeHooks
  removeMarker?: boolean
}): Promise<ComicCleanupReport> {
  await hooks?.disposeAll()
  const namespaced = comicMemberId(memberId)
  const recordsDeleted = await db.write(async (tx) => {
    const all = (await tx.allRecords()) as { memberId?: string; id?: string }[]
    let count = 0
    for (const record of all) {
      // Only the comic namespace is removed; EPUB records (plain memberId) and unknown others stay.
      if (record.memberId !== namespaced || typeof record.id !== 'string') continue
      await tx.deleteRecord(record.memberId, record.id)
      count++
    }
    await tx.deleteFolder(comicLeaseKey(memberId))
    await tx.deleteFolder(comicGcKey(memberId))
    return count
  })
  let dirRemoved = true
  try {
    await files.removeDir(comicRoot(memberId))
  } catch {
    dirRemoved = false
  }
  if (storage) clearEbooksComicSnapshot(storage, memberId)
  let markerCleared = false
  if (removeMarker && storage) {
    const marker = readComicSessionMarker(storage)
    if (marker && marker.memberId === memberId) {
      clearComicSessionMarker(storage)
      markerCleared = true
    }
  }
  return { memberId, recordsDeleted, dirRemoved, markerCleared }
}

export type ComicStartupReport = {
  readonly marker: ComicSessionMarker | null
  readonly cleaned: string[]
  readonly reconciled: string[]
  readonly pendingCleanup: string[]
}

/**
 * Startup recovery (S1): if the session marker is absent or belongs to another
 * member, comic records/dirs/snapshot are cleaned idempotently (never EPUB
 * data); a failed OPFS removal from an old-client wipe is retried next load.
 */
export async function reconcileComicStartup({
  db,
  files,
  storage,
  now = () => new Date(),
  limits = resolveReaderLimits(),
}: {
  db: ComicDb
  files: EbookFiles
  storage: Pick<DeviceStorage, 'getItem' | 'setItem' | 'removeItem'>
  now?: () => Date
  limits?: ReaderLimits
}): Promise<ComicStartupReport> {
  const marker = readComicSessionMarker(storage)
  const candidates = new Set<string>()
  try {
    for (const entry of await files.list('ebooks')) if (entry.kind === 'directory') candidates.add(entry.name)
  } catch {
    // no OPFS yet
  }
  const all = (await db.read((tx) => tx.allRecords())) as { memberId?: string }[]
  for (const record of all) {
    if (typeof record.memberId !== 'string') continue
    const plain = plainComicMemberId(record.memberId)
    if (plain) candidates.add(plain)
  }
  try {
    const raw = storage.getItem(EBOOKS_COMIC_SNAPSHOT_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as { memberId?: string }
      if (typeof parsed?.memberId === 'string' && parsed.memberId) candidates.add(parsed.memberId)
    }
  } catch {
    // unreadable snapshot is removed below
  }

  const cleaned: string[] = []
  const reconciled: string[] = []
  const pendingCleanup: string[] = []
  for (const memberId of candidates) {
    if (marker && marker.memberId === memberId) {
      await reconcileComicMember({ db, files, memberId, now, limits })
      reconciled.push(memberId)
      continue
    }
    // Only touch members that actually hold comic data (records/lease/comic dir/snapshot); leave pure EPUB data alone.
    const namespaced = comicMemberId(memberId)
    const holdsRecords = all.some((record) => record.memberId === namespaced)
    let holdsComicDir: boolean
    try {
      holdsComicDir = (await files.list(comicRoot(memberId))).length > 0
    } catch {
      holdsComicDir = false
    }
    let holdsSnapshot = false
    try {
      const raw = storage.getItem(EBOOKS_COMIC_SNAPSHOT_KEY)
      if (raw) holdsSnapshot = (JSON.parse(raw) as { memberId?: string }).memberId === memberId
    } catch {
      holdsSnapshot = true
    }
    if (!holdsRecords && !holdsComicDir && !holdsSnapshot) continue
    const report = await cleanupComicMember({ db, files, storage, memberId })
    if (report.dirRemoved) cleaned.push(memberId)
    else pendingCleanup.push(memberId)
  }
  if (!marker) clearAllEbooksComicSnapshot(storage)
  return { marker, cleaned, reconciled, pendingCleanup }
}

// ------------------------------------------------------------------- session fence

export type ComicSessionMarker = { readonly version: 1; readonly memberId: string; readonly at: number }

export function writeComicSessionMarker(storage: Pick<DeviceStorage, 'setItem'>, memberId: string, at = Date.now()): ComicSessionMarker {
  const marker: ComicSessionMarker = { version: 1, memberId, at }
  storage.setItem(COMIC_SESSION_KEY_FOR_FENCE, JSON.stringify(marker))
  return marker
}

const COMIC_SESSION_KEY_FOR_FENCE = COMIC_SESSION_KEY

export function readComicSessionMarker(storage: Pick<DeviceStorage, 'getItem'>): ComicSessionMarker | null {
  try {
    const raw = storage.getItem(COMIC_SESSION_KEY_FOR_FENCE)
    if (!raw) return null
    const marker = JSON.parse(raw) as Partial<ComicSessionMarker>
    if (marker?.version !== 1 || typeof marker.memberId !== 'string' || !marker.memberId) return null
    return { version: 1, memberId: marker.memberId, at: typeof marker.at === 'number' ? marker.at : 0 }
  } catch {
    return null
  }
}

export function clearComicSessionMarker(storage: Pick<DeviceStorage, 'removeItem'>): void {
  storage.removeItem(COMIC_SESSION_KEY_FOR_FENCE)
}

export type StorageEventLike = { readonly key: string | null }
export type StorageEventTarget = {
  addEventListener?: (type: 'storage', listener: (event: StorageEventLike) => void) => void
  removeEventListener?: (type: 'storage', listener: (event: StorageEventLike) => void) => void
}
export type ComicFenceReason = 'signed_out' | 'owner_switch' | 'marker_removed'
export type ComicFenceToken = { readonly generation: number; readonly memberId: string; readonly signal: AbortSignal; readonly ownerId: string }

export type ComicSessionFence = {
  readonly memberId: string | null
  readonly generation: number
  readonly ownerId: string
  capture(): ComicFenceToken | null
  check(token: ComicFenceToken): void
  adopt(memberId: string): ComicFenceToken
  forget(reason?: ComicFenceReason): Promise<void>
  handleStorageEvent(key: string | null): Promise<void>
  attach(target?: StorageEventTarget): () => void
  onLost(listener: (reason: ComicFenceReason) => void | Promise<void>): () => void
}

export function newComicOwnerId(): string {
  const cryptoObj = globalThis.crypto as { randomUUID?: () => string } | undefined
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') return cryptoObj.randomUUID()
  return `owner-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

/**
 * In-tab ownership fence: monotonic generation + AbortController per member
 * session, plus the cross-tab `libellus.comicSession` marker and `storage`
 * listener. Confirmed sign-out/owner switch aborts in-flight work and clears
 * the marker; removal of the marker by an old-client wipe aborts and triggers
 * cleanup on the next load (or immediately through listeners).
 */
export function createComicSessionFence({
  storage,
  memberId,
  ownerId = newComicOwnerId(),
  now = () => Date.now(),
}: {
  storage: Pick<DeviceStorage, 'getItem' | 'setItem' | 'removeItem'>
  memberId: string
  ownerId?: string
  now?: () => number
}): ComicSessionFence {
  let activeMember: string | null = null
  let generation = 0
  let controller: AbortController | null = null
  let lost = true
  const listeners = new Set<(reason: ComicFenceReason) => void | Promise<void>>()

  const notify = async (reason: ComicFenceReason) => {
    for (const listener of [...listeners]) {
      try {
        await listener(reason)
      } catch {
        // a cleanup listener failure does not block the fence
      }
    }
  }

  const fence: ComicSessionFence = {
    get memberId() {
      return activeMember
    },
    get generation() {
      return generation
    },
    ownerId,
    capture() {
      if (!activeMember || lost || !controller) return null
      return { generation, memberId: activeMember, signal: controller.signal, ownerId }
    },
    check(token) {
      if (lost || !activeMember || token.generation !== generation || token.memberId !== activeMember || token.ownerId !== ownerId || token.signal.aborted) {
        throw comicError('canceled')
      }
      const marker = readComicSessionMarker(storage)
      if (!marker) {
        generation++
        controller?.abort()
        activeMember = null
        lost = true
        void notify('marker_removed')
        throw comicError('canceled')
      }
      if (marker.memberId !== token.memberId) {
        generation++
        controller?.abort()
        activeMember = null
        lost = true
        void notify('owner_switch')
        throw comicError('canceled')
      }
    },
    adopt(nextMemberId) {
      generation++
      controller?.abort()
      activeMember = nextMemberId
      lost = false
      controller = new AbortController()
      writeComicSessionMarker(storage, nextMemberId, now())
      return { generation, memberId: nextMemberId, signal: controller.signal, ownerId }
    },
    async forget(reason: ComicFenceReason = 'signed_out') {
      generation++
      controller?.abort()
      activeMember = null
      lost = true
      controller = null
      storage.removeItem(COMIC_SESSION_KEY_FOR_FENCE)
      await notify(reason)
    },
    async handleStorageEvent(key) {
      if (key !== null && key !== COMIC_SESSION_KEY_FOR_FENCE) return
      if (!activeMember || lost) return
      const marker = readComicSessionMarker(storage)
      if (!marker) {
        const reason: ComicFenceReason = 'marker_removed'
        generation++
        controller?.abort()
        activeMember = null
        lost = true
        controller = null
        await notify(reason)
        return
      }
      if (marker.memberId !== activeMember) {
        generation++
        controller?.abort()
        activeMember = null
        lost = true
        controller = null
        await notify('owner_switch')
      }
    },
    attach(target) {
      const source = target ?? (globalThis as unknown as StorageEventTarget)
      if (typeof source.addEventListener !== 'function') return () => undefined
      const listener = (event: StorageEventLike) => {
        void fence.handleStorageEvent(event.key ?? null)
      }
      source.addEventListener('storage', listener)
      return () => source.removeEventListener?.('storage', listener)
    },
    onLost(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  fence.adopt(memberId)
  return fence
}

export type ComicSessionIntent = 'adopt' | 'keep_offline' | 'confirmed_sign_out' | 'owner_switch'

/**
 * Session refresh decision (same rules as the app session store):
 * offline saved-member restore never wipes; a confirmed signed-out state does;
 * a different signed-in member is an owner switch that clears the old member.
 */
export function comicSessionIntent({
  memberId,
  unreachable,
  savedMemberId,
  currentMemberId = null,
}: {
  memberId: string | null
  unreachable: boolean
  savedMemberId: string | null
  currentMemberId?: string | null
}): ComicSessionIntent {
  if (memberId) {
    if (currentMemberId && currentMemberId !== memberId) return 'owner_switch'
    if (savedMemberId && savedMemberId !== memberId) return 'owner_switch'
    return 'adopt'
  }
  if (unreachable) return 'keep_offline'
  return 'confirmed_sign_out'
}

// ------------------------------------------------------------------- library facade (I1)

export type ComicLibrary = ReturnType<typeof createComicLibrary>

export function createComicLibrary({
  memberId,
  db,
  files,
  storage,
  ownerId = newComicOwnerId(),
  now = () => new Date(),
  limits = resolveReaderLimits(),
  fence,
  hooks = createComicDisposeHooks(),
}: {
  memberId: string
  db: ComicDb
  files: EbookFiles
  storage?: Pick<DeviceStorage, 'getItem' | 'setItem' | 'removeItem'>
  ownerId?: string
  now?: () => Date
  limits?: ReaderLimits
  fence?: ComicSessionFence
  hooks?: ComicDisposeHooks
}) {
  const clock = () => now()
  return {
    memberId,
    ownerId,
    hooks,
    fence,
    list: () => db.read((tx) => tx.listComics(memberId)),
    missing: async (records?: readonly ComicRecord[]) => {
      const list = records ?? (await db.read((tx) => tx.listComics(memberId)))
      const gone: string[] = []
      for (const record of list) {
        if (record.state === 'ignored') continue
        if (!(await comicCopyPresent(record, files))) gone.push(record.id)
      }
      return gone
    },
    copyPresent: (record: Pick<ComicRecord, 'state' | 'path' | 'size'>) => comicCopyPresent(record, files),
    readiness: (record: Pick<ComicRecord, 'state' | 'path' | 'size'>, options?: { assetsMissing?: readonly string[]; online?: boolean }): Promise<ReaderReadiness> =>
      comicReadiness(record, files, options),
    localBytes: (record: Pick<ComicRecord, 'path' | 'size'>) => comicLocalBytes(files, record),
    read: (record: Pick<ComicRecord, 'path'>) => files.read(record.path),
    saveSnapshot: (records: readonly ComicRecord[], missing?: ReadonlySet<string>) => {
      if (storage) saveEbooksComicSnapshot(storage, memberId, { records, missing })
    },
    acquireLease: (jobId: string) => acquireComicLease({ db, memberId, ownerId, jobId, now: clock().getTime(), limits }),
    heartbeatLease: (lease: Pick<StagingLease, 'ownerId' | 'epoch'>) => heartbeatComicLease({ db, memberId, lease, now: clock().getTime() }),
    releaseLease: (lease: Pick<StagingLease, 'ownerId' | 'epoch'>) => releaseComicLease({ db, memberId, lease }),
    checkLease: (lease: Pick<StagingLease, 'ownerId' | 'epoch'>, jobId?: string) => checkComicLease({ db, memberId, lease, jobId }),
    publish: (
      draft: ComicDraft,
      options: {
        lease: StagingLease
        target?: ComicTarget | null
        policy?: ComicPublishPolicy
        drain?: boolean
        fenceToken?: ComicFenceToken
        assertFence?: () => void
      },
    ) =>
      publishComicCopy({
        db,
        files,
        memberId,
        draft,
        lease: options.lease,
        target: options.target ?? null,
        policy: options.policy,
        now: clock,
        limits,
        hooks,
        drain: options.drain,
        fence,
        fenceToken: options.fenceToken,
        assertFence: options.assertFence,
      }),
    link: (recordId: string, target: ComicTarget, policy: ComicPublishPolicy = 'ask', drain = true) =>
      linkComicToEntry({ db, files, memberId, recordId, target, policy, now: clock, limits, hooks, drain }),
    unlink: (recordId: string, drain = true) => unlinkComic({ db, files, memberId, recordId, hooks, drain }),
    ignore: (recordId: string, drain = true) => ignoreComic({ db, files, memberId, recordId, hooks, drain }),
    drainGc: () => drainComicGc({ db, files, memberId }),
    reconcile: () => reconcileComicMember({ db, files, memberId, now: clock, limits }),
    cleanup: () => cleanupComicMember({ db, files, storage, memberId, hooks }),
  }
}

export type { StagedManifest }
export { classifyComicError, comicError, isValidComicRecord }
