import { defineNuxtModule } from 'nuxt/kit'

/**
 * Preload hints for what the first paint needs but the entry's static import
 * graph does not name (docs/perf/bundle.md F7, docs/perf/client-1-startup.md F-14):
 *
 * - the default locale's messages chunk: @nuxtjs/i18n emits each locale as its
 *   own dynamic-import chunk and marks them `preload: false` (de.json is never
 *   preloaded). Its chunk is added to the entry's imports and marked preload so
 *   the static HTML (and the router's dependency graph) preloads only the
 *   active default locale, saving the dynamic import's first-paint RTT;
 * - the Latin faces the first screen draws (Geist 300/400/500, Geist Mono
 *   400/500, Newsreader 500; Geist 600 and Newsreader 400/italic stay on the
 *   screens that use them): Vite emits hashed woff2 URLs, `pwa.workbox`
 *   precaches every woff2, and the CSP already allows same-origin fonts. Each
 *   is marked preload and added to the entry's imports so the static HTML gets
 *   `<link rel="preload" as="font" type="font/woff2" crossorigin>`.
 *
 * Runs in `modules:done` after @nuxtjs/i18n so its manifest hook (which clears
 * the locale chunks' preload flag) has already run.
 */
export const preloadHints = defineNuxtModule({
  meta: { name: 'libellus-preload-hints' },
  setup(_options, nuxt) {
    nuxt.hook('modules:done', () => {
      nuxt.hook('build:manifest', (manifest) => {
        const entry = Object.values(manifest).find((chunk) => chunk.isEntry)
        if (!entry) return
        entry.imports ??= []
        const add = (key: string, preload: boolean) => {
          const chunk = manifest[key]
          if (!chunk) return
          chunk.preload = preload
          if (preload && !entry.imports!.includes(key)) entry.imports!.push(key)
        }

        const i18n = (nuxt.options as { i18n?: { defaultLocale?: string } }).i18n
        const locale = i18n?.defaultLocale ?? 'en'
        const messagesKey = Object.keys(manifest).find((key) => new RegExp(`(?:^|/)i18n/locales/${locale}\\.json$`).test(key))
        if (messagesKey) add(messagesKey, true)

        const criticalFont = /^(?:geist-latin-(?:300|400|500)|geist-mono-latin-(?:400|500)|newsreader-latin-500)-normal\.[^.]+\.woff2$/
        for (const key of Object.keys(manifest)) {
          if (criticalFont.test(key)) add(key, true)
        }
      })
    })
  },
})
