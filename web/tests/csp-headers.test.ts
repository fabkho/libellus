import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { CSP_HEADERS, CSP_REPORT_ENDPOINT, CSP_REPORT_GROUP, CSP_REPORT_PATH, CONTENT_SECURITY_POLICY } from '../app/utils/csp'
import { onRequest } from '../functions/r/[[path]].js'

/**
 * The CSP and its reporting headers have one source (`app/utils/csp.ts`, issue #142): the
 * generated block of `web/public/_headers` and the `/r/` Pages Function's answers must stay
 * equal. The policy stays report-only until a quiet soak (then the header is renamed, F9).
 */
const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')

function parseHeaders(text: string) {
  const rules: Record<string, Record<string, string>> = {}
  let current = ''
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd()
    if (!line.trim() || line.trim().startsWith('#')) continue
    if (!/^\s/.test(line)) rules[(current = line.trim())] = {}
    else {
      const [name, ...value] = line.trim().split(':')
      need(rules[current])[need(name).trim()] = value.join(':').trim()
    }
  }
  return rules
}

describe('the CSP source of truth', () => {
  const rules = parseHeaders(read('../public/_headers'))
  const started = ['report-to csp-endpoint', 'report-uri /csp-report']

  it('writes the same report-only policy and Reporting-Endpoints into _headers', () => {
    expect(rules['/*']?.['Content-Security-Policy']).toBeUndefined()
    expect(rules['/*']?.['Content-Security-Policy-Report-Only']).toBe(CONTENT_SECURITY_POLICY)
    expect(rules['/*']?.['Content-Security-Policy-Report-Only']).toBe(CSP_HEADERS['Content-Security-Policy-Report-Only'])
    expect(rules['/*']?.['Reporting-Endpoints']).toBe(CSP_HEADERS['Reporting-Endpoints'])
    for (const directive of started) expect(CONTENT_SECURITY_POLICY).toContain(directive)
    expect(CSP_REPORT_PATH).toBe('/csp-report')
    expect(CSP_REPORT_ENDPOINT).toBe('https://betterreads.de/csp-report')
    expect(CSP_HEADERS['Reporting-Endpoints']).toBe(`${CSP_REPORT_GROUP}="https://betterreads.de/csp-report"`)
    expect(CSP_HEADERS['Reporting-Endpoints']).not.toContain('libellus.fabkho.dev')
  })

  it('still allows every host the app needs (Sentry, Hardcover, media, Cloudflare, Translate and Define)', () => {
    for (const host of [
      'https://*.ingest.de.sentry.io',
      'https://*.supabase.co',
      'wss://*.supabase.co',
      'https://books.fabkho.dev',
      'https://itunes.apple.com',
      'https://openlibrary.org',
      'https://covers.openlibrary.org',
      'https://*.mzstatic.com',
      'https://i.gr-assets.com',
      'https://assets.hardcover.app',
      'https://static.cloudflareinsights.com',
      'https://cloudflareinsights.com',
      'https://api.mymemory.translated.net',
      'https://en.wiktionary.org',
    ]) {
      expect(CONTENT_SECURITY_POLICY, host).toContain(host)
    }
    expect(CONTENT_SECURITY_POLICY).toContain("media-src 'self' blob: https://*.supabase.co")
    expect(CONTENT_SECURITY_POLICY).toContain("object-src 'none'")
    expect(CONTENT_SECURITY_POLICY).toContain("frame-ancestors 'none'")
  })

  it('sends the same reporting headers from the /r/ Function response as _headers does', async () => {
    const shell = '<!DOCTYPE html><html><head><title>BetterReads</title></head><body></body></html>'
    const request = new Request(`https://betterreads.de/r/${'A'.repeat(22)}`)
    const response = await onRequest({
      request,
      env: {
        ASSETS: { fetch: async () => new Response(shell, { status: 200, headers: { 'content-type': 'text/html' } }) },
      },
      waitUntil: () => { /* noop */ },
      next: async () => new Response(shell, { status: 200 }),
    } as never)
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Security-Policy')).toBeNull()
    expect(response.headers.get('Content-Security-Policy-Report-Only')).toBe(rules['/*']?.['Content-Security-Policy-Report-Only'])
    expect(response.headers.get('Reporting-Endpoints')).toBe(rules['/*']?.['Reporting-Endpoints'])
  })
})

function need<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('expected value')
  return value
}
