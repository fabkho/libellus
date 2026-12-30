import { comicError } from './comic'
import { storageUnavailableError } from './files'
import type { ComicObjectWriter, OpenComicObjectWriter } from './comicStage'

/**
 * OPFS job writer for comic staging (D1/S1). Runs only in the dedicated
 * worker: prefers `createSyncAccessHandle` with bounded 4 MiB slices (Safari
 * 15.2+ supports sync handles in dedicated workers; `createWritable` arrives
 * only in Safari 26) and falls back to `createWritable` plus `Blob.stream()`
 * where sync handles are missing. Never a main-thread sync handle and never a
 * whole-buffer fallback for large files.
 */

type SyncAccess = {
  truncate: (size: number) => void
  write: (bytes: Uint8Array, options: { at: number }) => number
  flush: () => void
  close: () => void
}

function split(path: string): { dirs: string[]; name: string } {
  const parts = path.split('/').filter(Boolean)
  const name = parts.pop()
  if (name === undefined) throw new Error(`comic OPFS path has no name: ${path}`)
  return { dirs: parts, name }
}

function isWorkerContext(): boolean {
  const scope = (globalThis as unknown as { WorkerGlobalScope?: new () => object }).WorkerGlobalScope
  return typeof scope === 'function' && globalThis instanceof scope
}

export function createOpfsComicWriter(root: () => Promise<FileSystemDirectoryHandle> = () => navigator.storage.getDirectory()): OpenComicObjectWriter {
  return async (path, { chunkSize }) => {
    if (!isWorkerContext()) throw comicError('unavailable', 'comic staging writer is worker-only')
    const { dirs, name } = split(path)
    let dir: FileSystemDirectoryHandle
    try {
      dir = await root()
    } catch (error) {
      throw storageUnavailableError(error)
    }
    for (const part of dirs) dir = await dir.getDirectoryHandle(part, { create: true })
    const file = await dir.getFileHandle(name, { create: true })
    const syncCapable = 'createSyncAccessHandle' in file && typeof (file as unknown as { createSyncAccessHandle?: unknown }).createSyncAccessHandle === 'function'

    if (syncCapable) {
      const access = await (file as unknown as { createSyncAccessHandle: () => Promise<SyncAccess> }).createSyncAccessHandle()
      let closed = false
      access.truncate(0)
      return {
        async write(blob, onChunk) {
          let offset = 0
          while (offset < blob.size) {
            const end = Math.min(blob.size, offset + chunkSize)
            const chunk = new Uint8Array(await blob.slice(offset, end).arrayBuffer())
            if (chunk.byteLength !== end - offset) throw comicError('incomplete_copy')
            await onChunk(chunk, offset)
            let sent = 0
            while (sent < chunk.byteLength) {
              const count = access.write(chunk.subarray(sent), { at: offset + sent })
              if (!Number.isFinite(count) || count <= 0) throw comicError('incomplete_copy')
              sent += count
            }
            offset += sent
          }
          return offset
        },
        async flush() {
          if (!closed) access.flush()
        },
        async close() {
          if (closed) return
          closed = true
          access.flush()
          access.close()
        },
        async abort() {
          if (closed) return
          closed = true
          try {
            access.close()
          } catch {
            // already closed
          }
        },
      } satisfies ComicObjectWriter
    }

    const writableCapable = typeof (file as unknown as { createWritable?: unknown }).createWritable === 'function'
    if (!writableCapable) throw comicError('unavailable')
    const writable = await (file as unknown as { createWritable: () => Promise<FileSystemWritableFileStream> }).createWritable()
    let closed = false
    return {
      async write(blob, onChunk) {
        const reader = blob.stream().getReader()
        let offset = 0
        try {
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            if (!value || value.byteLength === 0) continue
            const chunk = value instanceof Uint8Array ? value : new Uint8Array(value)
            await onChunk(chunk, offset)
            await writable.write(chunk)
            offset += chunk.byteLength
          }
        } finally {
          try {
            reader.releaseLock()
          } catch {
            // stream already closed
          }
        }
        return offset
      },
      async flush() {
        // `createWritable` commits atomically on close.
      },
      async close() {
        if (closed) return
        closed = true
        await writable.close()
      },
      async abort() {
        if (closed) return
        closed = true
        try {
          await writable.abort()
        } catch {
          // already closed
        }
      },
    } satisfies ComicObjectWriter
  }
}
