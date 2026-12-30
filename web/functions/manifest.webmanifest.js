// Cloudflare Pages Function (docs/HOSTING.md): web app manifest, in German for a German browser (German group B of #257).
// Built once (nuxt.config.ts `pwa.manifest`, English) with no per-language members, but browsers request it with Accept-Language on install and every update check.
// So: built file untouched for everyone; if browser's first language is German, same file with `lang`, `description` and shortcut names in German (app/utils/manifestText.ts); `name`/`short_name` stay brand.
// Any read trouble → browser gets exactly the static asset.
import { germanManifest, prefersGerman } from '../app/utils/manifestText.ts'

export async function onRequestGet({ request, env }) {
  const asset = await env.ASSETS.fetch(request)
  const headers = new Headers(asset.headers)
  // The two answers differ by language: a cache must not hand one to the other. `_headers` does not reach
  // an ASSETS.fetch answer, so the file's own rule (no-cache) is set here as well.
  headers.set('Vary', 'Accept-Language')
  headers.set('Cache-Control', 'no-cache')
  if (!asset.ok || !prefersGerman(request.headers.get('Accept-Language'))) return new Response(asset.body, { status: asset.status, headers })
  try {
    const manifest = await asset.clone().json()
    headers.set('Content-Type', 'application/manifest+json')
    headers.delete('Content-Length')
    return new Response(JSON.stringify(germanManifest(manifest)), { status: 200, headers })
  } catch {
    return new Response(asset.body, { status: asset.status, headers })
  }
}
