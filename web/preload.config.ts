import { defineNuxtModule } from 'nuxt/kit'

/**
 * Preload hints for what the first paint needs but the entry's static import
 * graph does not name (docs/perf/client-1-startup.md F-14):
 *
 * - the Latin faces the first screen draws (Geist 300/400/500, Geist Mono
 *   400/500, Newsreader 500; Geist 600 and Newsreader 400/italic stay on the
 *   screens that use them): Vite emits hashed woff2 URLs, `pwa.workbox`
 *   precaches every woff2, and the CSP already allows same-origin fonts. Each
 *   is marked preload and added to the entry's imports so the static HTML gets
 *   `<link rel="preload" as="font" type="font/woff2" crossorigin>`.
 *
 * The messages chunk is deliberately NOT preloaded: the static HTML is built
 * before the phone's language is known, so preloading `en` would download
 * English on a German phone and break the only-active-language rule. The
 * active locale's messages stay a lazy dynamic import.
 *
 * Runs in `modules:done` so all modules' manifest hooks have registered first.
 */
export const preloadHints = defineNuxtModule({
  meta: { name: 'libellus-preload-hints' },
  setup(_options, nuxt) {
    nuxt.hook('modules:done', () => {
      nuxt.hook('build:manifest', (manifest) => {
        const entry = Object.values(manifest).find((chunk) => chunk.isEntry)
        if (!entry) return
        const imports = (entry.imports ??= [])
        const add = (key: string) => {
          const chunk = manifest[key]
          if (!chunk) return
          chunk.preload = true
          if (!imports.includes(key)) imports.push(key)
        }

        const criticalFont = /^(?:geist-latin-(?:300|400|500)|geist-mono-latin-(?:400|500)|newsreader-latin-500)-normal\.[^.]+\.woff2$/
        for (const key of Object.keys(manifest)) {
          if (criticalFont.test(key)) add(key)
        }
      })
    })
  },
})
