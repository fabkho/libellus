// Read the Workbox injection as data, never by loading or evaluating the worker.
// This accepts the generated object list and the minifier's simple string literals.
// Fail loudly if the generator changes format, rather than counting a partial list.
export function readPrecacheManifest(worker: string) {
  const starts = [...worker.matchAll(/\[\s*(?=\{\s*url\s*:)/g)]
  const start = starts[0]
  if (!start || starts.length !== 1) throw new Error('Expected one injected Workbox precache list in sw.js')

  const entry = /\{\s*url\s*:\s*(["'`])([^"'`\\$\s]+)\1\s*,\s*revision\s*:\s*(?:null|(["'`])([\da-f]+)\3)\s*\}\s*/iy
  const entries: { url: string; revision: string | null }[] = []
  entry.lastIndex = (start.index ?? 0) + start[0].length
  while (true) {
    const match = entry.exec(worker)
    if (!match) throw new Error('Unexpected Workbox precache entry in sw.js')
    entries.push({ url: match[2] ?? '', revision: match[4] ?? null })
    if (worker[entry.lastIndex] === ']') return entries
    if (worker[entry.lastIndex] !== ',') throw new Error('Malformed Workbox precache list in sw.js')
    entry.lastIndex++
    while (/\s/.test(worker[entry.lastIndex] ?? '')) entry.lastIndex++
  }
}

// The Nuxt PWA transform rewrites index.html to /, and route HTML to extensionless URLs.
export function precacheFile(url: string, files: ReadonlySet<string>) {
  const origin = 'https://precache.invalid'
  const resolved = new URL(url, origin)
  if (resolved.origin === origin) {
    const path = decodeURIComponent(resolved.pathname).slice(1)
    const index = path ? `${path.replace(/\/?$/, '/')}index.html` : 'index.html'
    for (const candidate of [path, index, `${path}.html`]) {
      if (files.has(candidate)) return candidate
    }
  }
  throw new Error(`No generated file for Workbox precache entry: ${url}`)
}
