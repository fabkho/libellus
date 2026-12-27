import type { ComicFormat, OfflineState, ReaderReadiness } from '@libellus/reader-engine/types'

/**
 * Tiny, always-precached comic readiness/read-error path.
 *
 * The full manifest/verification code lives in `app/utils/comicChunks.ts` (the
 * lazy `comic-shared` group, not precached). When the browser has evicted every
 * comic cache and the page is offline, importing that group fails; the Book must
 * still classify readiness and Read now as `cold_offline` / `missing_assets`
 * rather than `unavailable`, and never as if only one helper were missing.
 *
 * Nothing here carries the manifest, cache names or heavy assets: it only looks
 * for non-empty Cache Storage groups (`libellus-<group>-<revision>` naming with
 * the app prefix) and exposes the shared typed asset error. Keep this module
 * small and out of the comic chunk groups (no file name starting with `comic-`,
 * no full comic-cache prefix literal, no PDF.js/format imports).
 */

export class ComicAssetsError extends Error {
  readonly state: OfflineState
  readonly missingAssets: readonly string[]

  constructor(state: OfflineState, missingAssets: readonly string[] = [], message = state) {
    super(message)
    this.name = 'ComicAssetsError'
    this.state = state
    this.missingAssets = missingAssets
  }
}

type CacheLike = { keys?: () => Promise<readonly unknown[]> }
type CacheStorageLike = { keys: () => Promise<string[]>; open: (name: string) => Promise<CacheLike> }

const REQUIRED_GROUPS = (format: ComicFormat): readonly ('shared' | ComicFormat)[] => ['shared', format]

function defaultCaches(): CacheStorageLike | null {
  return (globalThis as { caches?: CacheStorageLike }).caches ?? null
}

/** Cache names are `libellus-<group>-<revision>`; avoid the full prefix literal in this precached chunk. */
function isGroupCache(name: string, group: 'shared' | ComicFormat): boolean {
  return name.startsWith('libellus-') && name.includes(`-comic-${group}-`)
}

async function cacheHasEntries(name: string, storage: CacheStorageLike): Promise<boolean> {
  try {
    const cache = await storage.open(name)
    if (typeof cache.keys !== 'function') return true
    return (await cache.keys()).length > 0
  } catch {
    return false
  }
}

/**
 * Fast readiness check that works without the lazy comic loader. `definitive`
 * means no further manifest check is needed (no copy, no Cache Storage, or none
 * of the required comic groups has any cached entry); otherwise the caller
 * should use the full manifest verification.
 */
export async function cachedComicReadiness(
  format: ComicFormat,
  options: { copyPresent: boolean; online: boolean; cacheStorage?: CacheStorageLike | null },
): Promise<{ readiness: ReaderReadiness; definitive: boolean }> {
  if (!options.copyPresent) return { readiness: { state: 'missing_copy', copyPresent: false, offlineReady: false }, definitive: true }
  const storage = options.cacheStorage === undefined ? defaultCaches() : options.cacheStorage
  if (!storage) return { readiness: { state: 'storage_unavailable', copyPresent: true, offlineReady: false }, definitive: true }
  let names: string[]
  try {
    names = await storage.keys()
  } catch {
    return { readiness: { state: 'storage_unavailable', copyPresent: true, offlineReady: false }, definitive: true }
  }
  const groups = REQUIRED_GROUPS(format)
  let cached = false
  for (const name of names) {
    if (!groups.some((group) => isGroupCache(name, group))) continue
    if (await cacheHasEntries(name, storage)) {
      cached = true
      break
    }
  }
  if (!cached) {
    return {
      readiness: { state: options.online ? 'missing_assets' : 'cold_offline', copyPresent: true, offlineReady: false },
      definitive: true,
    }
  }
  return { readiness: { state: 'missing_assets', copyPresent: true, offlineReady: false }, definitive: false }
}

/** Safe state for a failed lazy loader/adapter chunk import: cold_offline/missing_assets, never unavailable. */
export async function comicLoaderFailureState(
  format: ComicFormat,
  options: { copyPresent: boolean; online: boolean; cacheStorage?: CacheStorageLike | null },
): Promise<OfflineState> {
  const { readiness, definitive } = await cachedComicReadiness(format, options)
  if (definitive && (readiness.state === 'cold_offline' || readiness.state === 'storage_unavailable' || readiness.state === 'missing_copy')) {
    return readiness.state
  }
  return 'missing_assets'
}
