import { defineStore } from 'pinia'
import {
  createCollectionCovers,
  forgetCollectionCover,
  indexedDbCollectionCoverCache,
  isOwnCollectionCoverPath,
  memoryCollectionCoverCache,
  type CollectionCoverCache,
  type CollectionCoverErrorCode,
  type CollectionCoverFile,
  type CollectionCoverRepository,
} from '~/data/collectionCover'
import { useCollectionsStore } from '~/stores/collections'
import { useSessionStore } from '~/stores/session'

const REVOKE_MS = 2000

/** What the screens show for one Collection's cover: the device/cached URL and its load/save state. */
export type CollectionCoverView = {
  /** The Collection's current `cover_path` (null: the mosaic). */
  path: string | null
  /** Object URL of the cached or freshly downloaded/saved cover; null means draw the mosaic. */
  url: string | null
  /** A cache read or download is on its way. */
  loading: boolean
  /** A save or remove is on its way. */
  saving: boolean
  /** The download failed or is unavailable offline: fall back to the mosaic, never clear `path`. */
  failed: boolean
  /** The last save/remove refusal, for the sheet's copy. */
  error: CollectionCoverErrorCode | null
}

type Entry = CollectionCoverView & { memberId: string | null; ticket: number }

const EMPTY: CollectionCoverView = { path: null, url: null, loading: false, saving: false, failed: false, error: null }

/**
 * A Collection's custom cover as the screens show it (`data/collectionCover.ts`):
 * `load` shows the IndexedDB copy at once (offline too) and otherwise downloads
 * the private object once; `save`/`remove` run the online repository, patch the
 * Collections store and purge the cache. Object URLs are revoked after a new one
 * is published, and everything is dropped when the member changes or signs out.
 */
export const useCollectionCoverStore = defineStore('collectionCover', () => {
  const backend = useBackend()
  const session = useSessionStore()
  const collections = useCollectionsStore()

  let repository: CollectionCoverRepository | null = null
  function repo(): CollectionCoverRepository | null {
    if (!backend) return null
    repository ??= createCollectionCovers(backend, { online: isOnline })
    return repository
  }

  let deviceCache: CollectionCoverCache | null = null
  function cache(): CollectionCoverCache {
    deviceCache ??= typeof indexedDB === 'undefined' ? memoryCollectionCoverCache() : indexedDbCollectionCoverCache(indexedDB)
    return deviceCache
  }

  const covers = reactive(new Map<string, Entry>())

  function stateOf(collectionId: string): CollectionCoverView {
    return covers.get(collectionId) ?? EMPTY
  }

  function ensureEntry(collectionId: string, memberId: string | null): Entry {
    const existing = covers.get(collectionId)
    if (existing) {
      if (existing.memberId === memberId) return existing
      if (existing.url) revokeLater(existing.url)
      existing.memberId = memberId
      existing.path = null
      existing.url = null
      existing.loading = false
      existing.saving = false
      existing.failed = false
      existing.error = null
      existing.ticket += 1
      return existing
    }
    const created: Entry = { memberId, path: null, url: null, loading: false, saving: false, failed: false, error: null, ticket: 0 }
    covers.set(collectionId, created)
    return covers.get(collectionId) ?? created
  }

  function revokeLater(url: string | null) {
    if (!url) return
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_MS)
  }

  function publish(entry: Entry, path: string | null, url: string | null) {
    if (entry.url && entry.url !== url) revokeLater(entry.url)
    entry.path = path
    entry.url = url
    entry.loading = false
    entry.failed = false
  }

  function stillSame(collectionId: string, memberId: string, ticket: number): Entry | null {
    const current = covers.get(collectionId)
    if (!current || current.memberId !== memberId || current.ticket !== ticket || session.member?.id !== memberId) return null
    return current
  }

  async function keep(memberId: string, collectionId: string, cover: { path: string; blob: Blob } | null) {
    try {
      await cache().write(memberId, collectionId, cover)
    } catch {
      // No room or no IndexedDB: shown now, downloaded again next time.
    }
  }

  async function load(collectionId: string, path: string | null | undefined, { force = false }: { force?: boolean } = {}): Promise<void> {
    const memberId = session.member?.id
    if (!memberId) return
    const desired = typeof path === 'string' && path ? path : null
    const entry = ensureEntry(collectionId, memberId)
    if (entry.path === desired && !force) {
      if (!desired) {
        if (entry.url) publish(entry, null, null)
        entry.loading = false
        entry.failed = false
        return
      }
      if (entry.url || entry.loading || entry.failed) return
    }
    const ticket = ++entry.ticket
    if (entry.path !== desired) {
      if (entry.url) revokeLater(entry.url)
      entry.url = null
    } else if (force && entry.url) {
      revokeLater(entry.url)
      entry.url = null
    }
    entry.path = desired
    entry.failed = false
    entry.error = null
    if (!desired) {
      entry.loading = false
      await keep(memberId, collectionId, null)
      return
    }
    entry.loading = true
    if (!isOwnCollectionCoverPath(desired, memberId, collectionId)) {
      entry.loading = false
      entry.failed = true
      return
    }
    try {
      const kept = await cache().read(memberId, collectionId).catch(() => null)
      if (!stillSame(collectionId, memberId, ticket)) return
      if (kept) {
        if (kept.path === desired) {
          const url = URL.createObjectURL(kept.blob)
          const current = stillSame(collectionId, memberId, ticket)
          if (!current) {
            revokeLater(url)
            return
          }
          publish(current, desired, url)
          return
        }
        await keep(memberId, collectionId, null)
      }
      if (!isOnline()) {
        entry.loading = false
        entry.failed = true
        return
      }
      const r = repo()
      if (!r) {
        entry.loading = false
        entry.failed = true
        return
      }
      const downloaded = await r.download(desired)
      const current = stillSame(collectionId, memberId, ticket)
      if (!current) return
      if (downloaded.error) {
        current.loading = false
        current.failed = true
        return
      }
      const blob = downloaded.data
      if (!blob || blob.size === 0) {
        current.loading = false
        current.failed = true
        return
      }
      const url = URL.createObjectURL(blob)
      publish(current, desired, url)
      await keep(memberId, collectionId, { path: desired, blob })
    } catch {
      const current = stillSame(collectionId, memberId, ticket)
      if (current) {
        current.loading = false
        current.failed = true
      }
    }
  }

  function retry(collectionId: string, path: string | null | undefined): Promise<void> {
    return load(collectionId, path, { force: true })
  }

  async function save(collectionId: string, file: CollectionCoverFile): Promise<CollectionCoverErrorCode | null> {
    const memberId = session.member?.id
    if (!memberId) return 'not_signed_in'
    const entry = ensureEntry(collectionId, memberId)
    if (entry.saving) return 'unknown'
    const r = repo()
    if (!r) return 'unknown'
    entry.saving = true
    entry.error = null
    const ticket = ++entry.ticket
    entry.loading = false
    try {
      const result = await r.save(collectionId, file)
      if (result.error) {
        entry.error = result.error
        return result.error
      }
      if (session.member?.id !== memberId) return null
      const saved = result.data
      collections.coverChanged(collectionId, saved.path, saved.updatedAt)
      await keep(memberId, collectionId, { path: saved.path, blob: file.blob })
      const current = stillSame(collectionId, memberId, ticket)
      if (current) publish(current, saved.path, URL.createObjectURL(file.blob))
      return null
    } catch {
      entry.error = 'unknown'
      return 'unknown'
    } finally {
      entry.saving = false
    }
  }

  async function remove(collectionId: string): Promise<CollectionCoverErrorCode | null> {
    const memberId = session.member?.id
    if (!memberId) return 'not_signed_in'
    const entry = ensureEntry(collectionId, memberId)
    if (entry.saving) return 'unknown'
    const r = repo()
    if (!r) return 'unknown'
    entry.saving = true
    entry.error = null
    const ticket = ++entry.ticket
    entry.loading = false
    try {
      const result = await r.remove(collectionId)
      if (result.error) {
        entry.error = result.error
        return result.error
      }
      if (session.member?.id !== memberId) return null
      collections.coverChanged(collectionId, null, result.data.updatedAt)
      await keep(memberId, collectionId, null)
      const current = stillSame(collectionId, memberId, ticket)
      if (current) publish(current, null, null)
      return null
    } catch {
      entry.error = 'unknown'
      return 'unknown'
    } finally {
      entry.saving = false
    }
  }

  async function forget(collectionId: string): Promise<void> {
    const entry = covers.get(collectionId)
    if (entry) {
      if (entry.url) revokeLater(entry.url)
      covers.delete(collectionId)
    }
    const memberId = session.member?.id
    if (memberId) await forgetCollectionCover(memberId, collectionId)
  }

  function reset() {
    for (const entry of covers.values()) if (entry.url) revokeLater(entry.url)
    covers.clear()
  }

  watch(
    () => session.member?.id,
    (now, before) => {
      if (now === before) return
      reset()
    },
  )

  function urlOf(collectionId: string): string | null {
    return stateOf(collectionId).url
  }

  return { covers, stateOf, urlOf, load, retry, save, remove, forget, reset }
})
