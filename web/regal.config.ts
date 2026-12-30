import { join } from 'node:path'
import { addVitePlugin, defineNuxtModule } from 'nuxt/kit'

/**
 * Regal, the 3D shelf (#23), as a Nuxt layer: where it comes from, and how it
 * is kept to the places that show it (Profile → Your shelf, its full Stack,
 * and the row in a year in review: every member's own shelf, built on the
 * device). Everything else in the app builds, loads and precaches exactly as
 * without it, and a member who never opens a shelf never fetches it.
 *
 * Opt-in: only a build with LIBELLUS_REGAL=1 has it (the owner's Cloudflare Pages
 * build and CI). Without the flag the app builds and runs as it would for anyone
 * else: no layer, Your shelf's places are empty stand-ins (`ShelfStage`,
 * `ShelfRow` resolve to app/regal/Absent.vue, the warm-up to app/regal/preload.ts) and nobody has a shelf
 * (`appConfig.regal` is false, stores/shelf.ts).
 *
 * With the flag, where from, like the portfolio: a local checkout when
 * REGAL_LAYER is set (`REGAL_LAYER=/path/to/regal`), otherwise the default
 * branch of the private repo fabkho/regal, downloaded with the token in
 * GIGET_AUTH (a GitHub token that can read it; the Cloudflare Pages build and
 * CI have it). Missing both, `nuxt dev` and `nuxt generate` stop with a message
 * saying so; only `nuxt prepare` (the postinstall) goes on without it, so an
 * install works anywhere. The owner's published library file
 * (NUXT_PUBLIC_REGAL_LIBRARY_SRC, the one his portfolio shows) is optional:
 * with it his shelf is that file; without it his shelf is built on the device
 * like everyone's.
 *
 * What the layer brings, and where it goes:
 * - Its components (`RegalBooksStage`, `RegalBooksRow`, `RegalBooksReel`) and composables,
 *   auto-imported. Only `components/shelf/Stage.vue` and `Row.vue` and
 *   `components/friends/BothReadReel.vue` use them, and only through an async import
 *   (`LazyShelfStage`, `LazyShelfRow`, `LazyFriendsBothReadReel`), so
 *   they, three.js and TresJS end up in chunks (nuxt.config.ts, codeSplitting)
 *   that the entry never imports: `regal-reel` (the reel, its still, three.js,
 *   TresJS and what they draw with: all that a friend's "You both read"
 *   fetches) and `regal` (what only the shelf's Stack, Row and Bookcase use,
 *   `isRegalShelfModule`), plus the small `regal-preload` (the reel's first-frame
 *   maths and cover cache) and `regal-face` (`bookFaces.ts`/`palette.ts`/`ean13.ts`,
 *   the flat back face: the book page's hero flip imports it lazily on first flip,
 *   never on page mount). The build fails if the entry ever imports any of them (below).
 *   The warm-up (composables/useShelfPreload.ts: the owner's screens on idle,
 *   anyone's shelf card when it mounts) reaches Regal's `preloadRegal` only by
 *   a dynamic `import('#layers/regal/…')`, so it too lands in that chunk.
 * - Its fonts (IBM Plex Mono, Patua One, Antonio): @nuxt/fonts registers them
 *   globally, in the entry stylesheet. Moved out of it: the shelf's stage and
 *   row import that stylesheet themselves, so the @font-face rules arrive with the
 *   regal chunk, and their files (`/_fonts/`) are fetched when the Spines are
 *   drawn.
 * - Its `public/models/` (the Bookcase, which the Stack-only stage never
 *   loads): left out of the output.
 * - No pages, server routes or global CSS: Regal's own layer module keeps them
 *   to Regal's site.
 */

/** Whether this build has Regal: LIBELLUS_REGAL=1 (or `true`). */
export const REGAL_ENABLED = /^(1|true)$/i.test(process.env.LIBELLUS_REGAL?.trim() ?? '')

/**
 * The published library file Regal shows (NUXT_PUBLIC_REGAL_LIBRARY_SRC; the owner's is the one
 * his portfolio shows, whose CORS allows BetterReads). Empty without Regal. These two live here,
 * not in regal.assets.ts: the worker's bundle imports that module, and `process` does not exist in
 * a service worker — the worker gets the flags as plain literals (`pwa.buildSW.define`).
 */
export const REGAL_LIBRARY_SRC = REGAL_ENABLED ? (process.env.NUXT_PUBLIC_REGAL_LIBRARY_SRC?.trim() ?? '') : ''

const MISSING = [
  'LIBELLUS_REGAL=1 builds Libellus with Regal (the owner\'s shelf, #23), and Regal could not be found.',
  'Set REGAL_LAYER to a checkout of fabkho/regal (REGAL_LAYER=/path/to/regal),',
  'or GIGET_AUTH to a GitHub token that can read the private repo fabkho/regal',
  '(the Cloudflare Pages build and CI read it from their secrets).',
  'Without LIBELLUS_REGAL the app builds without the shelf.',
].join('\n')


/** `nuxt prepare` (the postinstall): types only, so it may go on without the layer. */
const isPrepare = () => process.argv.slice(2).includes('prepare')

/** The `extends` of nuxt.config.ts. */
export function regalLayer(): (string | [string, Record<string, unknown>])[] {
  const local = process.env.REGAL_LAYER?.trim()
  const auth = process.env.GIGET_AUTH?.trim()
  if (!REGAL_ENABLED) {
    if ((local || auth) && !isPrepare()) console.info('[regal] REGAL_LAYER or GIGET_AUTH is set, LIBELLUS_REGAL is not: building without the shelf.')
    return []
  }
  // No published file: every member's shelf is her own, built on the device; the owner's too.
  if (!REGAL_LIBRARY_SRC && !isPrepare()) console.info('[regal] No NUXT_PUBLIC_REGAL_LIBRARY_SRC: every shelf is built on the device, the owner\'s too.')
  // A trailing slash: a folder, not a package name.
  if (local) return [local.replace(/\/?$/, '/')]
  // Regal's own pnpm-workspace.yaml decides its build scripts (`allowBuilds`). The install c12
  // runs by default ignores that file, and pnpm then refuses to install packages it may not
  // build (esbuild, unrs-resolver, vue-demi): ERR_PNPM_IGNORED_BUILDS, on a store without them.
  if (auth) return [['github:fabkho/regal', { install: { ignoreWorkspace: false }, auth }]]
  if (isPrepare()) {
    console.warn(`[regal] ${MISSING}\nPreparing without it: the shelf's components have no types.`)
    return []
  }
  throw new Error(`[regal] ${MISSING}`)
}

/** Where the layer was found; set by the module below before anything is bundled. */
let regalDir: string | null = null

// three.js and what renders it; Regal's components and utilities (its folder);
// the two BetterReads components that use them, and the fonts' stylesheet they import. Nothing else in
// the app imports these.
const REGAL_PACKAGES = /[\\/]node_modules[\\/](?:\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/])?(?:three|three-stdlib|@tresjs|gsap|@vueuse|@monogrid|troika-[^\\/]+|camera-controls|postprocessing|stats-gl|meshoptimizer|bidi-js|webgl-sdf-generator)[\\/]/
const SHELF_STAGE = /[\\/]app[\\/]components[\\/](?:shelf[\\/](?:Stage|Row)|friends[\\/]BothReadReel)\.vue|nuxt-fonts-global\.css/
/** The components themselves (the shelf's Stage and Row, the reel of "You both read"), however they are imported (`~/components/shelf/Row.vue`, an absolute path). */
const SHELF_COMPONENT = /[\\/]components[\\/](?:shelf[\\/](?:Stage|Row)|friends[\\/]BothReadReel)\.vue$/

/** Whether a module belongs in one of the Regal chunks (`regal` or `regal-reel`; nuxt.config.ts, codeSplitting). */
export function isRegalModule(id: string): boolean {
  if (!REGAL_ENABLED) return false
  if (REGAL_PACKAGES.test(id) || SHELF_STAGE.test(id)) return true
  return regalDir !== null && id.startsWith(regalDir)
}

/**
 * What only the shelf's Stack, Row and Bookcase use, and the reel of "You both read" never does: their components and
 * utilities (Regal's `row`, `stack`, `bookcase` and `stage` component folders, the Stack's meshes, the Stage, Row, Sidebar and Filters
 * components), and the shelf's own Stage and Row (gsap, three-stdlib and stats-gl stay with the reel: its details and TresJS use them). They are the `regal` chunk; the rest of Regal
 * (the reel, the still, what both draw with, three.js and TresJS) is the `regal-reel` chunk, which a friend's page
 * fetches alone (nuxt.config.ts puts this group first, so the first match wins). The shelf fetches both.
 */
const SHELF_ONLY =
  /[\\/]app[\\/](?:components[\\/](?:row|stack|bookcase|stage|showcase|dev)[\\/]|components[\\/]books[\\/]Meshes\.vue|components[\\/]regal[\\/]Books(?:Stage|Row|Sidebar|Filters)\.vue|components[\\/]LibraryStage\.vue|components[\\/]shelf[\\/](?:Stage|Row)\.vue)/
/**
 * What `preloadReelCovers` (Regal's utils/reel/preload.ts) needs, and no three.js: the reel's first-frame maths, the
 * library file reader and the cover cache. A friend's page calls it as soon as her answer is in, long before the
 * 1.2 MB reel chunk has arrived, so these few files (about 25 KB) are the `regal-preload` chunk the reel chunk imports
 * from. Regal's own tests keep the list three-free; `regal.config.ts` fails the build if the chunk ever imports the reel's.
 * `palette.ts` is not listed: it lives in `regal-face` (below), which `regal-preload` imports.
 */
const PRELOAD_FILES = [
  'app/utils/reel/preload.ts',
  'app/utils/covers/images.ts',
  'app/utils/covers/loadQueue.ts',
  'app/utils/reel/poster.ts',
  'app/utils/reel/layout.ts',
  'app/utils/reel/timeline.ts',
  'app/utils/reel/scene.ts',
  'app/utils/reel/library.ts',
  'app/utils/covers/bookAssets.ts',
  'app/utils/library/libraryFile.ts',
  'shared/library/libraryFile.ts',
  'shared/types/libraryFile.ts',
  'app/utils/reel/state.ts',
  'app/utils/reel/drag.ts',
  'app/utils/row/touchDrag.ts',
]
export function isRegalPreloadModule(id: string): boolean {
  if (!REGAL_ENABLED || regalDir === null) return false
  const path = id.split('?')[0] ?? ''
  return path.startsWith(regalDir) && PRELOAD_FILES.includes(path.slice(regalDir.length))
}

export function isRegalShelfModule(id: string): boolean {
  return isRegalModule(id) && SHELF_ONLY.test(id)
}

/**
 * The flat face renderer alone: `bookFaces.ts` (the Spine and back printer `drawBack`), its palette and
 * the EAN-13 encoder. A tiny chunk of its own (`regal-face`, before the reel and shelf groups) so the
 * book page's hero flip can lazily fetch just this instead of the whole `regal-reel` chunk with three.js.
 */
const FACE_FILES = ['app/utils/covers/bookFaces.ts', 'app/utils/covers/palette.ts', 'app/utils/covers/ean13.ts']
export function isRegalFaceModule(id: string): boolean {
  if (!REGAL_ENABLED || regalDir === null) return false
  const path = id.split('?')[0] ?? ''
  return path.startsWith(regalDir) && FACE_FILES.includes(path.slice(regalDir.length))
}

/** The @nuxt/fonts stylesheet with Regal's global @font-face rules (imported by ShelfStage and ShelfRow). */
const FONTS_STYLESHEET = '#build/nuxt-fonts-global.css'

// The service worker's part lives in regal.assets.ts; the node side passes the two build flags to
// it, read from the environment here (the worker gets them as plain literals, pwa.buildSW.define).
import { regalAssets as regalAssetsForWorker } from './regal.assets'
/** The worker's Regal rules (regal.assets.ts), with the two build flags read from the environment here. */
export function regalAssets() {
  return regalAssetsForWorker(REGAL_ENABLED, REGAL_LIBRARY_SRC)
}
type RegalManifestChunk = {
  file?: string
  name?: string
  src?: string
  isEntry?: boolean
  isDynamicEntry?: boolean
  imports?: string[]
  dynamicImports?: string[]
}

const REGAL_CHUNK_FILE = /(^|\/)regal(?:-[a-z]+)?\.[^/]+\.js$/
const REGAL_REEL_CHUNK_FILE = /(^|\/)regal-reel\.[^/]+\.js$/
// `components/friends/BothReadReel.vue` is the reel's lazy-entry facade: `regal-reel` imports it
// and it re-exports `regal-reel` back. That re-export-only cycle predates 4.7 (it is on 4.6.4
// too) and has no module-scope call, so it is the one cycle the guard below allows.
const BOTH_READ_REEL_FACADE = /components\/friends\/BothReadReel\.vue$/

/**
 * The build-time guard for issue #657 (Nuxt 4.7.1). `build:manifest` exposes only the chunk graph
 * (`file`, `name`, `src`, `isEntry`/`isDynamicEntry` and `imports`/`dynamicImports`; no module
 * ids or code), and the benign BothReadReel facade cycle exists in both the fixed and the broken
 * graph. What distinguishes the broken 4.7 graph is Nuxt's per-importer virtual wrapper chunk
 * (`virtual:nuxt-component:…`, named `virtual_nuxt-component_…`, whose load calls
 * `createClientOnly(__component)` at module scope), so fail if one touches a Regal chunk or if a
 * new static cycle appears around `regal-reel`.
 */
export function assertRegalChunkGraph(manifest: Record<string, RegalManifestChunk>) {
  const chunks = Object.entries(manifest)
  const regal = chunks.filter(([, chunk]) => chunk.file && REGAL_CHUNK_FILE.test(chunk.file))
  const reel = chunks.filter(([, chunk]) => chunk.file && REGAL_REEL_CHUNK_FILE.test(chunk.file))
  if (!reel.length) return
  for (const [id, chunk] of chunks) {
    if (!/^virtual[:_-]nuxt[:_-]component/i.test(chunk.name ?? '')) continue
    const importsRegal = (chunk.imports ?? []).some((next) => {
      const nextChunk = manifest[next]
      return Boolean(nextChunk?.file && REGAL_CHUNK_FILE.test(nextChunk.file))
    })
    const importedByRegal = regal.some(([, from]) => (from.imports ?? []).includes(id))
    if (importsRegal || importedByRegal) {
      throw new Error(`[regal] Nuxt's component wrapper chunk "${chunk.name}" (${chunk.file ?? id}) is in the Regal chunk graph (issue #657). Keep experimental.compilerComponentResolution: false in nuxt.config.ts, or co-locate the wrapper with TresCanvas; a wrapper evaluated across a Regal chunk cycle fails with "Invalid value used as weak map key".`)
    }
  }
  for (const [reelId, reelChunk] of reel) {
    for (const next of reelChunk.imports ?? []) {
      const other = manifest[next]
      if (!other || BOTH_READ_REEL_FACADE.test(other.src ?? '') || BOTH_READ_REEL_FACADE.test(next)) continue
      if (!(other.imports ?? []).includes(reelId)) continue
      throw new Error(`[regal] The regal-reel chunk (${reelChunk.file}) and ${other.file ?? next} statically import each other (issue #657). A module evaluated in the cycle runs before regal-reel's exports are initialized ("Invalid value used as weak map key"); keep the Regal chunks split as in regal.config.ts and experimental.compilerComponentResolution: false.`)
    }
  }
}

/** The containment described at the top. */
export const regalContainment = defineNuxtModule({
  meta: { name: 'libellus-regal-containment' },
  setup(_options, nuxt) {
    // Regal names itself (`$meta: { name: 'regal' }`); c12 keeps that on the layer.
    const layer = nuxt.options._layers.find((l) => {
      const named = l as { meta?: { name?: string }; config: { $meta?: { name?: string } } }
      return (named.meta?.name ?? named.config.$meta?.name) === 'regal'
    })
      regalDir = layer ? layer.cwd.replace(/\/?$/, '/') : null

    // Without Regal, what reaches for it would import what isn't there: the components that
    // draw it (Regal's components and composables, the fonts' stylesheet) resolve to an empty
    // stand-in, and the owner's warm-up (composables/useShelfPreload.ts, `#layers/regal/…`) to one
    // that does nothing. Nobody reaches either then anyway (appConfig.regal, stores/shelf.ts).
    if (!REGAL_ENABLED) {
      const absent = join(nuxt.options.srcDir, 'regal', 'Absent.vue')
      const noPreload = join(nuxt.options.srcDir, 'regal', 'preload.ts')
      const noReelPreload = join(nuxt.options.srcDir, 'regal', 'reelPreload.ts')
      const noBackFace = join(nuxt.options.srcDir, 'regal', 'backFace.ts')
      addVitePlugin({
        name: 'libellus-without-regal',
        enforce: 'pre',
        resolveId(source) {
          if (/^#layers\/regal\/app\/utils\/preload(\.ts)?$/.test(source)) return noPreload
          if (/^#layers\/regal\/app\/utils\/reel\/preload(\.ts)?$/.test(source)) return noReelPreload
          if (/^#layers\/regal\/app\/utils\/covers\/bookFaces(\.ts)?$/.test(source)) return noBackFace
          if (SHELF_COMPONENT.test(source)) return absent
          return null
        },
      })
    }

    // The global @font-face rules leave the entry stylesheet (ShelfStage imports them).
    nuxt.hook('modules:done', () => {
      nuxt.options.css = nuxt.options.css.filter((entry) => entry !== FONTS_STYLESHEET)
    })

    // `nuxt dev`: Vite pre-bundles what Regal imports (three.js, TresJS …) when it starts, not
    // when the shelf first opens. Found then, they would make it reload the page under the
    // member (and the flows) the first time: Regal's files are not reached from the app's entry.
    if (nuxt.options.dev && regalDir) {
      const dir = regalDir
      nuxt.hook('vite:extendConfig', (config) => {
        const optimizeDeps = (config.optimizeDeps ??= {})
        const entries = optimizeDeps.entries === undefined ? [] : [optimizeDeps.entries].flat()
        optimizeDeps.entries = [...entries, `${dir}app/components/**/*.vue`]
      })
    }

    // Regal's public folder (the Bookcase model) stays out of the output.
    nuxt.hook('nitro:config', (config) => {
      if (!regalDir) return
      const regalPublic = join(regalDir, 'public')
      config.publicAssets = (config.publicAssets ?? []).filter((asset) => !asset.dir?.startsWith(regalPublic))
    })

    // The guard: the app's entry must never load Regal up front. Walks what the entry imports
    // statically; a `regal` chunk among them fails the build with the path that pulled it in.
    nuxt.hook('build:manifest', (manifest) => {
      const entries = Object.entries(manifest).filter(([, chunk]) => chunk.isEntry)
      for (const [key] of entries) {
        const seen = new Set<string>()
        const walk = (id: string, path: string[]) => {
          if (seen.has(id)) return
          seen.add(id)
          const chunk = manifest[id]
          if (!chunk) return
          if (/(^|\/)regal(?:-[a-z]+)?\.[^/]+\.js$/.test(chunk.file)) {
            throw new Error(`[regal] The app's entry loads the regal chunk up front (${[...path, id].join(' → ')}). Import Regal only through LazyShelfStage, LazyShelfRow or LazyFriendsBothReadReel, or lazily (as BackCover does for the face renderer).`)
          }
          for (const next of chunk.imports ?? []) walk(next, [...path, id])
        }
        walk(key, [])
      }
      assertRegalChunkGraph(manifest)
    })
  },
})
