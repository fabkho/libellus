import { sha256 } from '@noble/hashes/sha2.js'
import type {
  ComicFormat,
  CopyIdentity,
  DocumentManifest,
  ReaderErrorCode,
  StagedJob,
  StagedManifest,
  StagingLease,
} from '@libellus/reader-engine/types'
import { resolveReaderLimits, stagingAdmission, type ReaderLimits, type StagingAdmissionResult } from '@libellus/reader-engine/limits'
import {
  classifyComicError,
  comicError,
  comicJobCoverPath,
  comicJobDir,
  comicJobId,
  comicJobManifestPath,
  comicJobMetaPath,
  comicJobPartPath,
} from './comic'
import type { EbookFiles } from './files'

/**
 * Bounded worker staging (D1/S1): write one source file into a unique
 * immutable job object, count/flush/close, verify size and incremental SHA-256
 * with the pinned `@noble/hashes/sha2.js`, then persist the job descriptor and
 * staged manifest. The main thread never gets a sync access handle and there
 * is no whole-buffer fallback for large files.
 */

/** Never a whole-buffer fallback; actual writer is `createOpfsComicWriter`. */
export type ComicChunkHandler = (chunk: Uint8Array, offset: number) => Promise<void> | void

export interface ComicObjectWriter {
  /** Writes the blob in bounded chunks; calls `onChunk(chunk, offset)` before writing each chunk; returns actual bytes written. */
  write(blob: Blob, onChunk: ComicChunkHandler): Promise<number>
  flush?(): Promise<void>
  close(): Promise<void>
  abort?(): Promise<void>
}

export type OpenComicObjectWriter = (path: string, options: { chunkSize: number }) => Promise<ComicObjectWriter>

export type ComicStageRequest = {
  readonly memberId: string
  readonly jobId: string
  readonly format: ComicFormat
  readonly file: Blob
  readonly expectedBytes?: number
  readonly lease: StagingLease
  readonly manifest: DocumentManifest
  readonly cover?: Blob | null
  readonly limits?: ReaderLimits
  readonly createdAt?: number
}

/** `job.json` shape: C1 `StagedJob` plus member namespace and completed hash. */
export type ComicJobFile = StagedJob & {
  readonly memberId: string
  readonly sha256?: string
  readonly completed?: boolean
}

export type ComicStageResult = {
  readonly job: ComicJobFile
  readonly identity: CopyIdentity
  readonly staged: StagedManifest
  readonly path: string
  readonly coverPath: string | null
  readonly indexPath: string
  readonly jobPath: string
  readonly manifestPath: string
  readonly writtenBytes: number
}

export type StageComicOptions = {
  readonly request: ComicStageRequest
  readonly files: EbookFiles
  readonly openWriter: OpenComicObjectWriter
  /** Per-chunk lease/fence check; throws `lease_lost` (or `canceled`). */
  readonly checkLease: (lease: StagingLease) => Promise<void>
  readonly signal?: AbortSignal
  readonly now?: () => number
  readonly onProgress?: (writtenBytes: number) => void
}

const encoder = new TextEncoder()
const hex = (bytes: Uint8Array) => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')

/** Known-answer/incremental helper shared by staging and tests. */
export function incrementalSha256(chunks: readonly Uint8Array[]): string {
  const hash = sha256.create()
  for (const chunk of chunks) hash.update(chunk)
  return hex(hash.digest() as Uint8Array)
}

/** Admission hints from C1: free >= 1.25 × (file + old copy) + headroom. */
export async function admitComicStaging({
  estimate,
  fileBytes,
  oldCopyBytes = 0,
  limits = resolveReaderLimits(),
}: {
  estimate: () => Promise<{ quota?: number; usage?: number } | null | undefined>
  fileBytes: number
  oldCopyBytes?: number
  limits?: ReaderLimits
}): Promise<StagingAdmissionResult> {
  if (!Number.isFinite(fileBytes) || fileBytes < 0) throw comicError('corrupt')
  if (fileBytes > limits.maxFileBytes) throw comicError('too_large')
  let numbers: { quota?: number; usage?: number } | null | undefined
  try {
    numbers = await estimate()
  } catch {
    throw comicError('no_storage')
  }
  if (!numbers || typeof numbers.quota !== 'number' || typeof numbers.usage !== 'number') throw comicError('no_storage')
  const result = stagingAdmission({ fileBytes, oldCopyBytes, quotaBytes: numbers.quota, usageBytes: numbers.usage }, limits)
  if (!result.admitted) throw comicError('no_storage')
  return result
}

async function hashStoredObject(files: EbookFiles, path: string, expectedSize: number, chunkSize: number, signal?: AbortSignal): Promise<string> {
  const file = await files.read(path)
  if (!file || file.size !== expectedSize) throw comicError('incomplete_copy')
  const hash = sha256.create()
  for (let offset = 0; offset < expectedSize; offset += chunkSize) {
    if (signal?.aborted) throw comicError('canceled')
    const end = Math.min(expectedSize, offset + chunkSize)
    const bytes = new Uint8Array(await file.slice(offset, end).arrayBuffer())
    if (bytes.byteLength !== end - offset) throw comicError('incomplete_copy')
    hash.update(bytes)
  }
  return hex(hash.digest() as Uint8Array)
}

async function writeJson(files: EbookFiles, path: string, value: unknown): Promise<void> {
  await files.write(path, encoder.encode(JSON.stringify(value)))
}

/**
 * Stage one file. On any failure:
 * - `incomplete_copy` / `corrupt` / `too_large` remove the job directory;
 * - `canceled` / `lease_lost` / `no_storage` leave the partial job for GC
 *   (never a record is written; reconcile removes it after the lease ends).
 */
export async function stageComicObject({ request, files, openWriter, checkLease, signal, now = () => Date.now(), onProgress }: StageComicOptions): Promise<ComicStageResult> {
  const limits = request.limits ?? resolveReaderLimits()
  if (signal?.aborted) throw comicError('canceled')
  const jobId = comicJobId(request.jobId)
  const jobDir = comicJobDir(request.memberId, jobId)
  const partPath = comicJobPartPath(request.memberId, jobId)
  const metaPath = comicJobMetaPath(request.memberId, jobId)
  const manifestPath = comicJobManifestPath(request.memberId, jobId)
  const coverPath = request.cover ? comicJobCoverPath(request.memberId, jobId) : null
  const createdAt = request.createdAt ?? now()
  const expectedBytes = request.expectedBytes ?? request.file.size

  if (!Number.isFinite(expectedBytes) || expectedBytes < 0 || !Number.isInteger(expectedBytes)) throw comicError('corrupt')
  if (expectedBytes > limits.maxFileBytes) throw comicError('too_large')
  if (request.file.size !== expectedBytes) throw comicError('incomplete_copy')
  if (request.file.size === 0) throw comicError('corrupt')
  if (request.manifest.version !== 1 || request.manifest.format !== request.format) throw comicError('corrupt')
  const manifestText = JSON.stringify(request.manifest)
  if (encoder.encode(manifestText).byteLength > limits.maxManifestBytes) throw comicError('too_large')

  const baseJob: ComicJobFile = {
    version: 1,
    memberId: request.memberId,
    jobId,
    format: request.format,
    expectedBytes,
    writtenBytes: 0,
    createdAt,
    lease: { ownerId: request.lease.ownerId, epoch: request.lease.epoch, heartbeatAt: request.lease.heartbeatAt },
  }

  let writer: ComicObjectWriter | null = null
  try {
    await writeJson(files, metaPath, baseJob)
    writer = await openWriter(partPath, { chunkSize: limits.workerSliceBytes })
    const chunkSize = limits.workerSliceBytes
    const sourceHash = sha256.create()
    let sourceBytes = 0
    const written = await writer.write(request.file, async (chunk, offset) => {
      if (offset !== sourceBytes) throw comicError('incomplete_copy')
      if (signal?.aborted) throw comicError('canceled')
      await checkLease(request.lease)
      sourceHash.update(chunk)
      sourceBytes += chunk.byteLength
      onProgress?.(sourceBytes)
      if (sourceBytes > expectedBytes) throw comicError('incomplete_copy')
    })
    if (written !== expectedBytes || sourceBytes !== expectedBytes) throw comicError('incomplete_copy')
    await writer.flush?.()
    await writer.close()
    writer = null

    const storedSize = await files.size(partPath)
    if (storedSize !== expectedBytes) throw comicError('incomplete_copy')
    if (signal?.aborted) throw comicError('canceled')
    const storedHash = await hashStoredObject(files, partPath, expectedBytes, chunkSize, signal)
    const sourceHex = hex(sourceHash.digest() as Uint8Array)
    if (storedHash !== sourceHex) throw comicError('corrupt')
    await checkLease(request.lease)

    if (coverPath && request.cover) {
      const coverBytes = new Uint8Array(await request.cover.arrayBuffer())
      if (coverBytes.byteLength !== request.cover.size) throw comicError('incomplete_copy')
      await files.write(coverPath, coverBytes)
      if ((await files.size(coverPath)) !== coverBytes.byteLength) throw comicError('incomplete_copy')
    }

    const identity: CopyIdentity = { version: 1, sha256: storedHash, size: expectedBytes, orderVersion: request.manifest.orderVersion }
    const staged: StagedManifest = { version: 1, identity, manifest: request.manifest, stagedAt: now() }
    const stagedText = JSON.stringify(staged)
    if (encoder.encode(stagedText).byteLength > limits.maxManifestBytes + 1024) throw comicError('too_large')
    const job: ComicJobFile = { ...baseJob, writtenBytes: expectedBytes, sha256: storedHash, completed: true, lease: { ...baseJob.lease, heartbeatAt: request.lease.heartbeatAt } }
    await writeJson(files, metaPath, job)
    await files.write(manifestPath, encoder.encode(stagedText))
    return { job, identity, staged, path: partPath, coverPath, indexPath: manifestPath, jobPath: metaPath, manifestPath, writtenBytes: expectedBytes }
  } catch (error) {
    if (writer) {
      try {
        if (writer.abort) await writer.abort()
        else await writer.close()
      } catch {
        // closing a failed writer is best effort
      }
    }
    const typed = classifyComicError(error, 'unavailable')
    if (typed.code === 'incomplete_copy' || typed.code === 'corrupt' || typed.code === 'too_large') {
      try {
        await files.removeDir(jobDir)
      } catch {
        // reconcile will retry
      }
    }
    throw typed
  }
}

/** Worker → main bridge protocol (stable codes only; no parser strings, names or hashes). */
export type ComicWorkerRequest =
  | { readonly type: 'stage'; readonly id: number; readonly request: ComicStageRequest }
  | { readonly type: 'cancel'; readonly id: number }

export type ComicWorkerSuccess = { readonly id: number; readonly ok: true; readonly result: ComicStageResult }
export type ComicWorkerFailure = { readonly id: number; readonly ok: false; readonly error: { readonly code: ReaderErrorCode } }
export type ComicWorkerReply = ComicWorkerSuccess | ComicWorkerFailure
