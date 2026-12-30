/**
 * Bounded random-access ZIP resource adapter over `LocalBytes`.
 *
 * The archive is never unpacked as a whole. Opening reads one bounded tail window (42 bytes for a
 * commentless archive, at most EOCD + comment + ZIP64 locator otherwise) and the bounded central
 * directory. Reading an entry reads its local header, validates it against the central entry,
 * then streams only that entry's compressed bytes in bounded chunks, inflating Deflate output
 * incrementally into a cap and checking length + CRC-32 on the actual output.
 */
import { Inflate } from 'fflate'
import type { ReaderLimits } from '../../limits'
import type { LocalBytes, ReaderError } from '../../types'
import { parseZipArchive, parseZipExtraFields, type ZipArchive, type ZipEntry } from './archive'
import { crc32Finish, crc32Update } from './crc'
import { isAbortError, isReaderError, readerError } from './errors'
import { resolveZipLimits, type ZipLimits } from './limits'
import { canonicalizeZipPath, decodeZipName } from './paths'

const LOCAL_HEADER_SIG = 0x04034b50
const LOCAL_HEADER_BYTES = 30
/** EOCD search window: 22-byte record + max 65535-byte comment + 20-byte ZIP64 locator. */
const EOCD_SEARCH_MAX = 22 + 65535 + 20
/** Local name + extra fields are each uint16 bounded. */
const LOCAL_EXTENSION_MAX = 65535 + 65535
/** Bound one raw Deflate push so fflate's worst-case per-push expansion stays a small constant. */
const DEFLATE_MAX_INPUT_CHUNK = 8 * 1024

export type ZipReadStats = {
  /** Calls made to LocalBytes.slice (probe + headers + payload chunks). */
  requests: number
  /** Bytes requested from LocalBytes (all slices, including tail/headers/central directory). */
  bytesRequested: number
  /** Bytes actually returned by LocalBytes (equals bytesRequested for valid slices). */
  bytesReturned: number
  /** Largest single LocalBytes.slice length. */
  maxRequestBytes: number
  /** Central-directory bytes declared by EOCD (0 for an empty archive). */
  centralDirectoryBytes: number
  /** Compressed payload bytes read (local headers and directory excluded). */
  compressedBytesRead: number
  /** Actual decoded output bytes emitted across all entry reads in this resource. */
  outputBytes: number
  /** Entries whose payload was read and validated completely. */
  entriesRead: number
  /** Decoded output chunks emitted across all entry reads. */
  outputChunks: number
  /** True when the resource was closed or its open signal was aborted. */
  aborted: boolean
  /** Failed LocalBytes slices / range reads. */
  errors: number
}

export type ZipOpenOptions = {
  /** Optional per-resource ZIP limit overrides (merged over defaults and `readerLimits`). */
  limits?: Partial<ZipLimits>
  /** Resolved C1 reader limits (only `maxFileBytes` is consumed here by default). */
  readerLimits?: ReaderLimits
  /** Lifetime signal: cancelling it cancels the probe and all subsequent reads on this resource. */
  signal?: AbortSignal
  /** Optional stats listener called after each bounded read/output update. */
  onStats?: (stats: ZipReadStats) => void
}

export type ZipReadOptions = {
  signal?: AbortSignal
  /** Per-read output cap in bytes (defaults to the resolved maxEntryBytes; never above it). */
  maxBytes?: number
}

export type ZipEntryStreamStats = {
  readonly path: string
  readonly bytes: number
  readonly chunks: number
  readonly compressedBytes: number
  readonly crc32: number
}

export type ZipResource = {
  readonly size: number
  readonly limits: ZipLimits
  readonly entries: readonly ZipEntry[]
  readonly centralDirectoryOffset: number
  readonly centralDirectorySize: number
  /** Look up a canonical entry path (exact match; directories are included). */
  entry(path: string): ZipEntry | undefined
  has(path: string): boolean
  /** Declared uncompressed size of an entry, or null when no such path exists. */
  getSize(path: string): number | null
  /** Read and validate one entry; null when missing. Bounded by `maxBytes`/maxEntryBytes. */
  readBytes(path: string, options?: ZipReadOptions): Promise<Uint8Array | null>
  /**
   * Stream one entry into a sink without retaining the decoded output; CRC/size are validated
   * when the stream finishes. Null when missing. The sink must consume each chunk immediately
   * and not retain a view beyond the callback.
   */
  streamEntry(
    path: string,
    onChunk: (chunk: Uint8Array, offset: number) => void,
    options?: ZipReadOptions,
  ): Promise<ZipEntryStreamStats | null>
  /** UTF-8 text read (bounded by `maxBytes`/maxEntryBytes; null when missing). */
  loadText(path: string, options?: ZipReadOptions): Promise<string | null>
  /** Bounded blob read; the caller supplies the type, no content sniffing happens here. */
  loadBlob(path: string, type?: string, options?: ZipReadOptions): Promise<Blob | null>
  stats(): ZipReadStats
  isClosed(): boolean
  /** Idempotent: aborts in-flight reads and releases listeners; no LocalBytes close exists. */
  close(): Promise<void>
}

function snapshotStats(stats: ZipReadStats): ZipReadStats {
  return { ...stats }
}

function isFinitePositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

class ZipResourceImpl implements ZipResource {
  readonly size: number
  readonly limits: ZipLimits

  private readonly input: LocalBytes
  private readonly onStats: ((stats: ZipReadStats) => void) | undefined
  private readonly statsState: ZipReadStats
  private readonly controller = new AbortController()
  private readonly maxRangeBytes: number
  private readonly byPath = new Map<string, ZipEntry>()

  private archiveEntries: readonly ZipEntry[] = Object.freeze([])
  private archiveCentralOffset = 0
  private archiveCentralSize = 0
  private externalSignal: AbortSignal | undefined
  private externalAbortListener: (() => void) | undefined
  private closed = false

  constructor(input: LocalBytes, limits: ZipLimits, onStats?: (stats: ZipReadStats) => void) {
    this.input = input
    this.size = input.size
    this.limits = limits
    this.onStats = onStats
    this.maxRangeBytes = Math.max(
      limits.maxCentralDirectoryBytes,
      limits.readChunkBytes,
      limits.maxPathBytes,
      EOCD_SEARCH_MAX,
      LOCAL_HEADER_BYTES + LOCAL_EXTENSION_MAX,
    )
    this.statsState = {
      requests: 0,
      bytesRequested: 0,
      bytesReturned: 0,
      maxRequestBytes: 0,
      centralDirectoryBytes: 0,
      compressedBytesRead: 0,
      outputBytes: 0,
      entriesRead: 0,
      outputChunks: 0,
      aborted: false,
      errors: 0,
    }
  }

  get entries(): readonly ZipEntry[] {
    return this.archiveEntries
  }

  get centralDirectoryOffset(): number {
    return this.archiveCentralOffset
  }

  get centralDirectorySize(): number {
    return this.archiveCentralSize
  }

  /** @internal Probe the central directory and finish construction. */
  async probe(signal: AbortSignal | undefined): Promise<void> {
    this.attachSignal(signal)
    this.assertUsable()
    let archive: ZipArchive
    try {
      archive = await parseZipArchive({
        fileSize: this.size,
        limits: this.limits,
        readRange: (start, end) => this.readRange(start, end, this.controller.signal),
      })
    } catch (error) {
      if (isReaderError(error)) throw error
      if (this.controller.signal.aborted || this.closed || isAbortError(error)) {
        throw readerError('canceled', 'zip-read-aborted')
      }
      throw error
    }
    this.archiveEntries = archive.entries
    this.archiveCentralOffset = archive.centralDirectoryOffset
    this.archiveCentralSize = archive.centralDirectorySize
    this.byPath.clear()
    for (const entry of archive.entries) this.byPath.set(entry.path, entry)
    this.statsState.centralDirectoryBytes = archive.centralDirectorySize
    this.notify()
  }

  private attachSignal(signal: AbortSignal | undefined): void {
    if (!signal) return
    this.externalSignal = signal
    if (signal.aborted) {
      this.abortResource()
      return
    }
    this.externalAbortListener = () => this.abortResource()
    signal.addEventListener('abort', this.externalAbortListener, { once: true })
  }

  private abortResource(): void {
    if (!this.statsState.aborted) {
      this.statsState.aborted = true
      this.notify()
    }
    if (!this.controller.signal.aborted) this.controller.abort()
  }

  private notify(): void {
    this.onStats?.(snapshotStats(this.statsState))
  }

  stats(): ZipReadStats {
    return snapshotStats(this.statsState)
  }

  isClosed(): boolean {
    return this.closed
  }

  entry(path: string): ZipEntry | undefined {
    return this.byPath.get(path)
  }

  has(path: string): boolean {
    return this.byPath.has(path)
  }

  getSize(path: string): number | null {
    const entry = this.byPath.get(path)
    return entry ? entry.uncompressedSize : null
  }

  private assertUsable(signal?: AbortSignal): void {
    if (this.closed) throw readerError('canceled', 'zip-closed')
    if (this.controller.signal.aborted) {
      throw readerError('canceled', this.externalSignal?.aborted ? 'zip-signal' : 'zip-aborted')
    }
    if (signal?.aborted) throw readerError('canceled', 'zip-signal')
  }

  private linkSignal(userSignal: AbortSignal | undefined): { signal: AbortSignal; dispose(): void } {
    if (!userSignal) return { signal: this.controller.signal, dispose: () => { /* no-op */ } }
    if (this.controller.signal.aborted || userSignal.aborted) {
      const already = new AbortController()
      already.abort()
      return { signal: already.signal, dispose: () => { /* no-op */ } }
    }
    const controller = new AbortController()
    const onAbort = () => controller.abort()
    this.controller.signal.addEventListener('abort', onAbort, { once: true })
    userSignal.addEventListener('abort', onAbort, { once: true })
    return {
      signal: controller.signal,
      dispose: () => {
        this.controller.signal.removeEventListener('abort', onAbort)
        userSignal.removeEventListener('abort', onAbort)
      },
    }
  }

  private async readRange(start: number, end: number, signal: AbortSignal): Promise<Uint8Array> {
    this.assertUsable(signal)
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 0 ||
      end <= start ||
      end > this.size
    ) {
      throw readerError('bad_range', 'zip-range')
    }
    const length = end - start
    if (length > this.maxRangeBytes) throw readerError('too_large', 'zip-read-range')
    if (this.statsState.bytesRequested + length > this.limits.maxTotalReadBytes) {
      throw readerError('too_large', 'zip-total-read')
    }
    this.statsState.requests += 1
    this.statsState.bytesRequested += length
    this.statsState.maxRequestBytes = Math.max(this.statsState.maxRequestBytes, length)
    this.notify()

    let chunk: Uint8Array
    try {
      chunk = await Promise.resolve(this.input.slice(start, end, signal))
    } catch (error) {
      this.statsState.errors += 1
      this.notify()
      throw this.mapReadError(error, signal)
    }
    if (this.closed) throw readerError('canceled', 'zip-closed')
    if (this.controller.signal.aborted || signal.aborted) {
      throw readerError('canceled', 'zip-signal')
    }
    if (!(chunk instanceof Uint8Array) || chunk.byteLength !== length) {
      this.statsState.errors += 1
      this.notify()
      throw readerError('bad_range', 'zip-range-length')
    }
    this.statsState.bytesReturned += chunk.byteLength
    this.notify()
    return chunk
  }

  private mapReadError(error: unknown, signal: AbortSignal): ReaderError {
    if (isReaderError(error)) return error
    if (this.closed || this.controller.signal.aborted || signal.aborted || isAbortError(error)) {
      return readerError('canceled', 'zip-read-aborted')
    }
    return readerError('unavailable', 'zip-read')
  }

  /** Validate the local header + local name/extra and return the compressed data offset. */
  private async resolveEntryData(entry: ZipEntry, signal: AbortSignal): Promise<number> {
    const headerStart = entry.localHeaderOffset
    if (headerStart < 0 || headerStart + LOCAL_HEADER_BYTES > this.archiveCentralOffset) {
      throw readerError('corrupt', 'zip-local-header-bounds')
    }
    const header = await this.readRange(headerStart, headerStart + LOCAL_HEADER_BYTES, signal)
    const view = new DataView(header.buffer, header.byteOffset, header.byteLength)
    if (view.getUint32(0, true) !== LOCAL_HEADER_SIG) throw readerError('corrupt', 'zip-local-header')

    const flags = view.getUint16(6, true)
    const method = view.getUint16(8, true)
    const crc32 = view.getUint32(14, true)
    const compressedSize = view.getUint32(18, true)
    const uncompressedSize = view.getUint32(22, true)
    const nameLength = view.getUint16(26, true)
    const extraLength = view.getUint16(28, true)

    if ((flags & 0x0001) !== 0 || (flags & 0x0040) !== 0 || (flags & 0x2000) !== 0) {
      throw readerError('protected', 'zip-encrypted')
    }
    if ((flags & 0x0020) !== 0) throw readerError('unsupported', 'zip-patched')
    if (method !== entry.method) throw readerError('corrupt', 'zip-local-method')
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff) {
      throw readerError('unsupported', 'zip64')
    }
    if (nameLength === 0) throw readerError('corrupt', 'zip-local-name')
    if (nameLength > this.limits.maxPathBytes) throw readerError('too_large', 'zip-path')

    const dataDescriptor = (flags & 0x0008) !== 0
    if (!dataDescriptor) {
      if (
        crc32 !== entry.crc32 ||
        compressedSize !== entry.compressedSize ||
        uncompressedSize !== entry.uncompressedSize
      ) {
        throw readerError('corrupt', 'zip-local-metadata')
      }
    } else if (
      (crc32 !== 0 && crc32 !== entry.crc32) ||
      (compressedSize !== 0 && compressedSize !== entry.compressedSize) ||
      (uncompressedSize !== 0 && uncompressedSize !== entry.uncompressedSize)
    ) {
      throw readerError('corrupt', 'zip-local-metadata')
    }

    const extensionLength = nameLength + extraLength
    const extensionStart = headerStart + LOCAL_HEADER_BYTES
    const dataStart = extensionStart + extensionLength
    if (
      dataStart > this.archiveCentralOffset ||
      dataStart + entry.compressedSize > this.archiveCentralOffset ||
      dataStart + entry.compressedSize > this.size
    ) {
      throw readerError('corrupt', 'zip-local-bounds')
    }

    if (extensionLength > 0) {
      const extension = await this.readRange(extensionStart, dataStart, signal)
      const nameBytes = extension.subarray(0, nameLength)
      const extraBytes = extension.subarray(nameLength)
      const localName = decodeZipName(nameBytes, (flags & 0x0800) !== 0)
      const canonical = canonicalizeZipPath(localName, this.limits.maxPathBytes)
      if (canonical.path !== entry.path) throw readerError('corrupt', 'zip-local-name')
      parseZipExtraFields(extraBytes, 'local')
    }
    return dataStart
  }

  private resolveOutputCap(maxBytes: number | undefined): number {
    const base = this.limits.maxEntryBytes
    if (maxBytes === undefined) return base
    if (!isFinitePositiveInt(maxBytes)) throw readerError('bad_range', 'zip-read-cap')
    return Math.min(base, maxBytes)
  }

  private async readEntryPayload(
    entry: ZipEntry,
    dataStart: number,
    capBytes: number,
    signal: AbortSignal,
    out: Uint8Array | undefined,
    onChunk: ((chunk: Uint8Array, offset: number) => void) | undefined,
  ): Promise<ZipEntryStreamStats> {
    this.assertUsable(signal)
    const expected = entry.uncompressedSize
    if (expected > capBytes || expected > this.limits.maxEntryBytes) {
      throw readerError('too_large', 'zip-entry-output')
    }
    if (out && out.byteLength !== expected) throw readerError('corrupt', 'zip-output-buffer')

    let crcState = 0xffffffff
    let written = 0
    let chunks = 0
    let compressedRead = 0

    const emit = (chunk: Uint8Array): void => {
      if (chunk.length === 0) return
      const next = written + chunk.length
      if (next > capBytes || next > this.limits.maxEntryBytes) {
        throw readerError('too_large', 'zip-entry-output')
      }
      if (next > expected) throw readerError('corrupt', 'zip-output-size')
      if (this.statsState.outputBytes + chunk.length > this.limits.maxTotalUncompressedBytes) {
        throw readerError('too_large', 'zip-total-output')
      }
      crcState = crc32Update(crcState, chunk)
      if (out) out.set(chunk, written)
      this.statsState.outputBytes += chunk.length
      this.statsState.outputChunks += 1
      chunks += 1
      written = next
      if (onChunk) onChunk(chunk, written - chunk.length)
    }

    const chunkSize = Math.max(1, this.limits.readChunkBytes)

    if (entry.method === 0) {
      if (entry.compressedSize !== expected) throw readerError('corrupt', 'zip-stored-size')
      let offset = 0
      while (offset < entry.compressedSize) {
        this.assertUsable(signal)
        const length = Math.min(chunkSize, entry.compressedSize - offset)
        const chunk = await this.readRange(dataStart + offset, dataStart + offset + length, signal)
        offset += length
        compressedRead += chunk.length
        this.statsState.compressedBytesRead += chunk.length
        this.notify()
        emit(chunk)
      }
    } else if (entry.method === 8) {
      if (entry.compressedSize === 0) {
        if (expected !== 0) throw readerError('corrupt', 'zip-size')
      } else {
        let finished = false
        let emitError: unknown = null
        const inflater = new Inflate((chunk, final) => {
          finished = final
          try {
            emit(chunk)
          } catch (error) {
            emitError = error
            throw error
          }
        })
        let offset = 0
        const deflateChunkSize = Math.min(chunkSize, DEFLATE_MAX_INPUT_CHUNK)
        while (offset < entry.compressedSize) {
          this.assertUsable(signal)
          const length = Math.min(deflateChunkSize, entry.compressedSize - offset)
          const chunk = await this.readRange(dataStart + offset, dataStart + offset + length, signal)
          offset += length
          compressedRead += chunk.length
          this.statsState.compressedBytesRead += chunk.length
          this.notify()
          const last = offset === entry.compressedSize
          try {
            inflater.push(chunk, last)
          } catch (error) {
            if (emitError) throw emitError
            if (isReaderError(error)) throw error
            throw readerError('corrupt', 'zip-inflate')
          }
        }
        if (!finished) throw readerError('corrupt', 'zip-inflate-final')
      }
    } else {
      throw readerError('unsupported', 'zip-method')
    }

    if (written !== expected) throw readerError('corrupt', 'zip-output-size')
    const actualCrc = crc32Finish(crcState)
    if (actualCrc !== (entry.crc32 >>> 0)) throw readerError('corrupt', 'zip-crc')
    this.statsState.entriesRead += 1
    this.notify()
    return Object.freeze({
      path: entry.path,
      bytes: written,
      chunks,
      compressedBytes: compressedRead,
      crc32: actualCrc,
    })
  }

  private async withRead<T>(
    path: string,
    options: ZipReadOptions | undefined,
    run: (entry: ZipEntry, capBytes: number, signal: AbortSignal) => Promise<T>,
  ): Promise<T | null> {
    this.assertUsable(options?.signal)
    const entry = this.byPath.get(path)
    if (!entry) return null
    const capBytes = this.resolveOutputCap(options?.maxBytes)
    if (entry.uncompressedSize > capBytes || entry.uncompressedSize > this.limits.maxEntryBytes) {
      throw readerError('too_large', 'zip-entry-output')
    }
    const linked = this.linkSignal(options?.signal)
    try {
      return await run(entry, capBytes, linked.signal)
    } catch (error) {
      if (isReaderError(error)) throw error
      if (this.closed || this.controller.signal.aborted || options?.signal?.aborted || isAbortError(error)) {
        throw readerError('canceled', 'zip-read-aborted')
      }
      throw error
    } finally {
      linked.dispose()
    }
  }

  async readBytes(path: string, options?: ZipReadOptions): Promise<Uint8Array | null> {
    return this.withRead(path, options, async (entry, capBytes, signal) => {
      const dataStart = await this.resolveEntryData(entry, signal)
      const out = new Uint8Array(entry.uncompressedSize)
      await this.readEntryPayload(entry, dataStart, capBytes, signal, out, undefined)
      return out
    })
  }

  async streamEntry(
    path: string,
    onChunk: (chunk: Uint8Array, offset: number) => void,
    options?: ZipReadOptions,
  ): Promise<ZipEntryStreamStats | null> {
    if (typeof onChunk !== 'function') throw readerError('bad_range', 'zip-chunk-sink')
    return this.withRead(path, options, async (entry, capBytes, signal) => {
      const dataStart = await this.resolveEntryData(entry, signal)
      return this.readEntryPayload(entry, dataStart, capBytes, signal, undefined, onChunk)
    })
  }

  async loadText(path: string, options?: ZipReadOptions): Promise<string | null> {
    const bytes = await this.readBytes(path, options)
    if (bytes === null) return null
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      throw readerError('corrupt', 'zip-text-utf8')
    }
  }

  async loadBlob(path: string, type?: string, options?: ZipReadOptions): Promise<Blob | null> {
    const bytes = await this.readBytes(path, options)
    if (bytes === null) return null
    return new Blob([bytes as unknown as BlobPart], type === undefined ? undefined : { type })
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    if (this.externalSignal && this.externalAbortListener) {
      this.externalSignal.removeEventListener('abort', this.externalAbortListener)
    }
    this.externalAbortListener = undefined
    this.abortResource()
  }
}

function validateInputSize(input: LocalBytes | undefined, limits: ZipLimits): void {
  if (!input || typeof input !== 'object') throw readerError('bad_range', 'zip-input')
  if (typeof input.slice !== 'function') throw readerError('unavailable', 'zip-input-slice')
  const size = input.size
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) {
    throw readerError('bad_range', 'zip-input-size')
  }
  if (size > limits.maxFileBytes) throw readerError('too_large', 'zip-file-size')
}

/**
 * Probe a ZIP archive through a bounded central-directory read and return a random-access
 * resource. No entry payload is read until requested.
 */
export async function createZipResource(
  input: LocalBytes,
  options: ZipOpenOptions = {},
): Promise<ZipResource> {
  const limits = resolveZipLimits(options.limits ?? {}, options.readerLimits)
  validateInputSize(input, limits)
  if (options.signal?.aborted) throw readerError('canceled', 'zip-signal')

  const resource = new ZipResourceImpl(input, limits, options.onStats)
  try {
    await resource.probe(options.signal)
  } catch (error) {
    await resource.close()
    throw error
  }
  return resource
}
