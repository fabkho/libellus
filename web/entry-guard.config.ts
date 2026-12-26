import { addVitePlugin, defineNuxtModule } from 'nuxt/kit'
import { isComicAssetName, isComicImplementationModule } from './comic.assets'

/**
 * The entry must never carry the real Realtime client. supabase-js builds one in every client, so `@supabase/realtime-js` is
 * aliased to a stub (realtime.config.ts, app/data/realtimeStub.ts) and the real one is imported only by the import job's live
 * feed, as `#realtime-client`, into its own chunk (`realtime`, nuxt.config.ts, codeSplitting). The client and the Phoenix socket
 * under it are ~95 KB unminified, in every member's first download if one import slips past the stub: a layer's file, a new
 * dependency, a static `import ... from '#realtime-client'`, or `realtime` among what the entry imports statically.
 *
 * The entry and the prose reader (`ebook-reader` chunks) must never carry comic implementation either: PDF.js, format adapters
 * (`packages/reader-engine/src/formats/`), comic surface components (`app/components/comics/`) or the app's comic loader
 * (`app/utils/comicChunks.ts`). The comic chunks/worker/helpers stay lazy, in their own build-injected manifest/cache
 * (comic.assets.ts, comic.build.ts, app/utils/comicChunks.ts, sw/runtime-caching.ts). The tiny pure contracts/geometry/limits
 * root may be imported statically; it is not a comic implementation module.
 *
 * The check: the production build's client bundle, from the entry chunks (`isEntry`) along their static imports, which is
 * what `index.html` loads (its script and its modulepreload links; a dynamic import is not followed), and from the prose
 * reader chunks along their static imports. Any chunk of those sets that holds a matching module, or is a named comic chunk,
 * fails the build with the path that pulled it in. The stub is not such a module. `perf/bundle.ts` prints the entry's
 * files: the second check, by eye.
 */
const REAL_REALTIME = /[\\/]node_modules[\\/](?:\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/])?@supabase[\\/](?:realtime-js|phoenix)[\\/]/

type Chunk = { type: 'chunk'; fileName: string; name: string; isEntry: boolean; imports: string[]; modules: Record<string, unknown> }

export type GuardHit = { path: string[]; modules: string[] }

function chunkMap(bundle: Record<string, { type: string }>): Map<string, Chunk> {
  return new Map(Object.values(bundle).filter((c): c is Chunk => c.type === 'chunk').map((c) => [c.fileName, c]))
}

function walk(
  chunks: Map<string, Chunk>,
  root: Chunk,
  hit: (chunk: Chunk, modules: string[]) => boolean,
  modulesOf: (chunk: Chunk) => string[],
): GuardHit | null {
  const seen = new Set<string>()
  const visit = (file: string, path: string[]): GuardHit | null => {
    if (seen.has(file)) return null
    seen.add(file)
    const chunk = chunks.get(file)
    if (!chunk) return null
    const modules = modulesOf(chunk)
    if (hit(chunk, modules)) return { path: [...path, file], modules }
    for (const next of chunk.imports) {
      const found = visit(next, [...path, file])
      if (found) return found
    }
    return null
  }
  return visit(root.fileName, [])
}

/** The first path from an entry to a chunk that holds the real client, or null. Pure, so the test can exercise it. */
export function findRealtimeInEntry(bundle: Record<string, { type: string }>): GuardHit | null {
  const chunks = chunkMap(bundle)
  for (const entry of [...chunks.values()].filter((c) => c.isEntry)) {
    const found = walk(
      chunks,
      entry,
      (chunk, modules) => modules.length > 0 || chunk.name === 'realtime',
      (chunk) => Object.keys(chunk.modules).filter((id) => REAL_REALTIME.test(id)),
    )
    if (found) return found
  }
  return null
}

/** First path from the entry's static imports to a comic implementation/chunk, or null. */
export function findComicInEntry(bundle: Record<string, { type: string }>): GuardHit | null {
  const chunks = chunkMap(bundle)
  for (const entry of [...chunks.values()].filter((c) => c.isEntry)) {
    const found = walk(
      chunks,
      entry,
      (chunk, modules) => modules.length > 0 || isComicAssetName(chunk.fileName) || isComicAssetName(chunk.name),
      (chunk) => Object.keys(chunk.modules).filter((id) => isComicImplementationModule(id)),
    )
    if (found) return found
  }
  return null
}

/** First path from the prose reader (`ebook-reader` chunks) along static imports to comic implementation, or null. */
export function findComicInProseReader(bundle: Record<string, { type: string }>): GuardHit | null {
  const chunks = chunkMap(bundle)
  const proseRoots = [...chunks.values()].filter((c) =>
    /(^|\/)ebook-reader(?:-entry)?\.[^/]+\.(?:js|css)$/.test(c.fileName) ||
    /^ebook-reader(?:-entry)?$/.test(c.name),
  )
  for (const root of proseRoots) {
    const found = walk(
      chunks,
      root,
      (chunk, modules) => modules.length > 0 || isComicAssetName(chunk.fileName) || isComicAssetName(chunk.name),
      (chunk) => Object.keys(chunk.modules).filter((id) => isComicImplementationModule(id)),
    )
    if (found) return found
  }
  return null
}

function heldList(hit: GuardHit): string {
  return hit.modules.length
    ? ` (${hit.modules.slice(0, 3).map((id) => id.replace(/^.*node_modules\//, '')).join(', ')}${hit.modules.length > 3 ? ', …' : ''})`
    : ''
}

export const entryGuard = defineNuxtModule({
  meta: { name: 'libellus-entry-guard' },
  setup() {
    addVitePlugin({
      name: 'libellus-entry-guard',
      // The browser's bundle only: a server build (none for an SPA, but a layer could add one) loads what it likes.
      applyToEnvironment: (environment: { name: string }) => environment.name === 'client',
      generateBundle(_options: unknown, bundle: Record<string, { type: string }>) {
        const realtime = findRealtimeInEntry(bundle)
        if (realtime) {
          throw new Error(
            `[realtime] The app's entry loads the real Realtime client up front: ${realtime.path.join(' → ')} holds @supabase/realtime-js${heldList(realtime)}. ` +
              `Only the stub belongs in the entry; import the real client through \`import('#realtime-client')\` from data/importJobFeed.ts (realtime.config.ts).`,
          )
        }
        const comic = findComicInEntry(bundle)
        if (comic) {
          throw new Error(
            `[comic] The app's entry statically loads comic implementation: ${comic.path.join(' → ')}${heldList(comic)}. ` +
              `Keep PDF.js, format adapters, comic components and comicChunks.ts out of the entry; open formats through the lazy loader (utils/comicChunks.ts, comic.assets.ts).`,
          )
        }
        const prose = findComicInProseReader(bundle)
        if (prose) {
          throw new Error(
            `[comic] The prose ebook-reader closure statically loads comic implementation: ${prose.path.join(' → ')}${heldList(prose)}. ` +
              `Keep comic code out of the prose reader; the two lazy closures stay separate (nuxt.config.ts, comic.assets.ts).`,
          )
        }
      },
    })
  },
})
