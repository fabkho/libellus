import { LOCAL_DATABASE, LOCAL_DATABASE_VERSION, openLocalDatabase } from '../localData'
import {
  comicMemberId,
  isComicRecord,
  isValidComicRecord,
  type ComicRecord,
} from './comic'
import type { EbookFolder, EbookRecord, EbookRecords } from './ebooks'

/**
 * IndexedDB access for the comic partition (D1). The existing `libellus`
 * database v5 and `ebooks`/`ebookFolders` stores are kept unchanged: comic
 * records live in `ebooks` under `<memberId>#comic`, leases and the GC queue
 * live in `ebookFolders` under `<memberId>#comic.lease` / `.gc`.
 *
 * Transactions are explicit: callbacks only touch IDB (never OPFS) and one
 * readwrite transaction spans both partitions for publish/retire decisions.
 */

export type ComicLeaseRecord = {
  readonly version: 1
  readonly memberId: string
  readonly ownerId: string
  readonly jobId: string
  readonly epoch: number
  readonly heartbeatAt: number
}

export type ComicGcRecord = {
  readonly version: 1
  readonly paths: readonly string[]
}

export const comicLeaseKey = (memberId: string) => `${memberId}#comic.lease`
export const comicGcKey = (memberId: string) => `${memberId}#comic.gc`

export interface ComicTx {
  listEbooks(memberId: string): Promise<EbookRecord[]>
  /** Valid schema-1 comic records of one member. Unknown schemas stay untouched. */
  listComics(memberId: string): Promise<ComicRecord[]>
  /** Every record in the physical `ebooks` store (EPUB + comic + unknown). */
  allRecords(): Promise<unknown[]>
  putEbook(record: EbookRecord): Promise<void>
  putComic(record: ComicRecord): Promise<void>
  deleteRecord(memberId: string, id: string): Promise<void>
  getFolder<T>(key: string): Promise<T | null>
  putFolder(key: string, value: unknown): Promise<void>
  deleteFolder(key: string): Promise<void>
}

export interface ComicDb {
  read<T>(fn: (tx: ComicTx) => Promise<T>): Promise<T>
  write<T>(fn: (tx: ComicTx) => Promise<T>): Promise<T>
  close?(): Promise<void>
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new DOMException('aborted', 'AbortError'))
  })
}

class IdbComicTx implements ComicTx {
  constructor(private readonly tx: IDBTransaction) {}

  private store(name: 'ebooks' | 'ebookFolders'): IDBObjectStore {
    return this.tx.objectStore(name)
  }

  async listEbooks(memberId: string): Promise<EbookRecord[]> {
    const found = await request(this.store('ebooks').index('memberId').getAll(memberId))
    return found.filter((record) => !isComicRecord(record)) as EbookRecord[]
  }

  async listComics(memberId: string): Promise<ComicRecord[]> {
    const found = await request(this.store('ebooks').index('memberId').getAll(comicMemberId(memberId)))
    return found.filter(isValidComicRecord)
  }

  async allRecords(): Promise<unknown[]> {
    return request(this.store('ebooks').getAll())
  }

  async putEbook(record: EbookRecord): Promise<void> {
    await request(this.store('ebooks').put(JSON.parse(JSON.stringify(record))))
  }

  async putComic(record: ComicRecord): Promise<void> {
    await request(this.store('ebooks').put(JSON.parse(JSON.stringify(record))))
  }

  async deleteRecord(memberId: string, id: string): Promise<void> {
    await request(this.store('ebooks').delete([memberId, id]))
  }

  async getFolder<T>(key: string): Promise<T | null> {
    const value = await request(this.store('ebookFolders').get(key))
    return (value as T | undefined) ?? null
  }

  async putFolder(key: string, value: unknown): Promise<void> {
    await request(this.store('ebookFolders').put(JSON.parse(JSON.stringify(value)), key))
  }

  async deleteFolder(key: string): Promise<void> {
    await request(this.store('ebookFolders').delete(key))
  }
}

/** Production repository over the existing local database (no DB version bump). */
export function createIndexedDbComicDb(factory: IDBFactory, onClose?: () => void): ComicDb {
  let opened: Promise<IDBDatabase> | null = null
  let closed = false
  const pending = new Set<Promise<unknown>>()
  const open = () => {
    if (closed) return Promise.reject(new Error('comic database closed'))
    return (opened ??= openLocalDatabase(factory, {
      onClose: () => {
        opened = null
        onClose?.()
      },
    }).catch((error) => {
      opened = null
      throw error
    }))
  }

  const run = <T>(mode: IDBTransactionMode, fn: (tx: ComicTx) => Promise<T>): Promise<T> => {
    if (closed) return Promise.reject(new Error('comic database closed'))
    const task = (async () => {
      const db = await open()
      if (closed) throw new Error('comic database closed')
      const tx = db.transaction(['ebooks', 'ebookFolders'], mode)
      try {
        const result = await fn(new IdbComicTx(tx))
        await done(tx)
        return result
      } catch (error) {
        try {
          tx.abort()
        } catch {
          // already finished
        }
        throw error
      }
    })()
    pending.add(task)
    const forget = () => {
      pending.delete(task)
    }
    task.then(forget, forget)
    return task
  }

  return {
    read: (fn) => run('readonly', fn),
    write: (fn) => run('readwrite', fn),
    close: async () => {
      closed = true
      const current = opened
      opened = null
      if (pending.size) await Promise.allSettled([...pending])
      if (!current) return
      try {
        const db = await current
        db.close()
      } catch {
        // failed open: nothing to close
      }
    },
  }
}

/**
 * Worker lease check: reads the lease without ever creating the database.
 * If `libellus` is missing, opening with the current version fires
 * `upgradeneeded`; the upgrade is aborted and the result is `null` (fence lost).
 */
export function readComicLeaseCheck(factory: IDBFactory, memberId: string, database = LOCAL_DATABASE, version = LOCAL_DATABASE_VERSION): Promise<ComicLeaseRecord | null> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (value: ComicLeaseRecord | null) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    let req: IDBOpenDBRequest
    try {
      req = factory.open(database, version)
    } catch {
      finish(null)
      return
    }
    req.onupgradeneeded = () => {
      // Never create an empty v5 database from a lease check: abort the versionchange.
      try {
        req.transaction?.abort()
      } catch {
        // ignore
      }
      finish(null)
    }
    req.onerror = () => finish(null)
    req.onblocked = () => finish(null)
    req.onsuccess = () => {
      const db = req.result
      try {
        if (!db.objectStoreNames.contains('ebookFolders')) {
          db.close()
          finish(null)
          return
        }
        const tx = db.transaction('ebookFolders', 'readonly')
        const read = tx.objectStore('ebookFolders').get(comicLeaseKey(memberId))
        read.onsuccess = () => {
          db.close()
          const value = read.result as Partial<ComicLeaseRecord> | undefined
          finish(value && value.version === 1 && value.memberId === memberId && typeof value.ownerId === 'string' && typeof value.epoch === 'number' ? (value as ComicLeaseRecord) : null)
        }
        read.onerror = () => {
          db.close()
          finish(null)
        }
        tx.onerror = () => finish(null)
        tx.onabort = () => finish(null)
      } catch {
        try {
          db.close()
        } catch {
          // ignore
        }
        finish(null)
      }
    }
  })
}

export type MemoryComicDb = {
  db: ComicDb
  /** Old client's `EbookRecords` view of the same physical maps (plain memberId query; comic namespace invisible). */
  legacyRecords: EbookRecords
  records: Map<string, unknown>
  folders: Map<string, unknown>
  /** Raw composite-key lookup (`[memberId, id]`), as old code would ask for a comic id. */
  rawGet: (memberId: string, id: string) => unknown
  clearAll: () => void
}

/**
 * In-memory repository with the same transaction semantics as IndexedDB:
 * writes run on a snapshot and commit only when the callback resolves; OPFS
 * work belongs outside. Also exposes the old client's view of the same store.
 */
export function memoryComicDb(seed?: { records?: readonly unknown[]; folders?: Record<string, unknown> }): MemoryComicDb {
  const records = new Map<string, unknown>()
  const folders = new Map<string, unknown>()
  const key = (memberId: string, id: string) => `${memberId}|${id}`
  const clone = <T>(value: T): T => structuredClone(value)
  for (const record of seed?.records ?? []) {
    const item = record as { memberId: string; id: string }
    records.set(key(item.memberId, item.id), clone(record))
  }
  for (const [folderKey, value] of Object.entries(seed?.folders ?? {})) folders.set(folderKey, clone(value))

  const makeTx = (recordMap: Map<string, unknown>, folderMap: Map<string, unknown>): ComicTx => ({
    async listEbooks(memberId) {
      return [...recordMap.values()]
        .filter((record) => (record as { memberId?: unknown }).memberId === memberId && !isComicRecord(record))
        .map(clone) as EbookRecord[]
    },
    async listComics(memberId) {
      const namespaced = comicMemberId(memberId)
      return [...recordMap.values()]
        .filter((record) => (record as { memberId?: unknown }).memberId === namespaced && isValidComicRecord(record))
        .map(clone) as ComicRecord[]
    },
    async allRecords() {
      return [...recordMap.values()].map(clone)
    },
    async putEbook(record) {
      recordMap.set(key(record.memberId, record.id), clone(record))
    },
    async putComic(record) {
      recordMap.set(key(record.memberId, record.id), clone(record))
    },
    async deleteRecord(memberId, id) {
      recordMap.delete(key(memberId, id))
    },
    async getFolder<T>(folderKey: string) {
      return (folderMap.get(folderKey) as T | undefined) ?? null
    },
    async putFolder(folderKey, value) {
      folderMap.set(folderKey, clone(value))
    },
    async deleteFolder(folderKey) {
      folderMap.delete(folderKey)
    },
  })

  let queue: Promise<unknown> = Promise.resolve()
  const db: ComicDb = {
    read: async (fn) => {
      await queue
      return fn(makeTx(records, folders))
    },
    write: (fn) => {
      const run = queue.then(async () => {
        const recordCopy = new Map(records)
        const folderCopy = new Map(folders)
        const result = await fn(makeTx(recordCopy, folderCopy))
        records.clear()
        folders.clear()
        for (const [k, v] of recordCopy) records.set(k, v)
        for (const [k, v] of folderCopy) folders.set(k, v)
        return result
      })
      queue = run.then(
        () => undefined,
        () => undefined,
      )
      return run
    },
  }

  const legacyRecords: EbookRecords = {
    async list(memberId) {
      // Exactly the old client's query: index('memberId').getAll(memberId), no format filter.
      return [...records.values()].filter((record) => (record as { memberId?: unknown }).memberId === memberId).map(clone) as EbookRecord[]
    },
    async put(record: EbookRecord) {
      records.set(key(record.memberId, record.id), clone(record))
    },
    async remove(memberId, id) {
      records.delete(key(memberId, id))
    },
    async folder(memberId) {
      return (folders.get(memberId) as EbookFolder | undefined) ?? null
    },
    async putFolder(memberId, value) {
      if (value) folders.set(memberId, clone(value))
      else folders.delete(memberId)
    },
  }

  return {
    db,
    legacyRecords,
    records,
    folders,
    rawGet: (memberId, id) => records.get(key(memberId, id)) ?? null,
    clearAll: () => {
      records.clear()
      folders.clear()
    },
  }
}
