// Cloudflare Pages Function (docs/HOSTING.md): the endpoint of issue #142, `/csp-report`. The
// policy is still `Content-Security-Policy-Report-Only`; browsers send their violations here
// through the Reporting API (`Reporting-Endpoints` + `report-to`) or the legacy `report-uri`.
//
// POST only. It accepts both shapes — `application/csp-report` (`{"csp-report": {...}}`) and
// `application/reports+json` (`[{"type":"csp-violation","body":{...}}]`) — and also
// `application/json` (some browsers word the legacy report so) by shape. The body is capped at
// 16 KiB and read with that cap; a larger one gets a plain 413. Each request counts against a
// small per-address window in this isolate (bounded map, best effort; the real guard is the
// database's own rate limit through `log_client_error`). Nothing is logged or stored raw: every
// report is reduced to `directive + blocked origin/keyword + page path`, with query, fragment,
// credentials, full URLs and every other browser field removed; the page path goes through the
// app's route scrubber and hides follow, buddy and reading-page tokens. Identical scrubbed
// reports in one batch are folded into one call's `p_count`.
//
// The rows go in through `public.log_client_error` (`kind = 'csp'`), with the anon key — the same
// public read/write path the app uses, never a service-role key. Env (production only, as the
// `/r/` Function): NUXT_PUBLIC_SUPABASE_URL and NUXT_PUBLIC_SUPABASE_ANON_KEY. A preview has
// neither, so reports are accepted and dropped quietly. The signed-out caller's address
// (CF-Connecting-IP) is forwarded to PostgREST so the database's per-address limit applies to the
// reporter, not to the Function. Any failure inside (a bad body, no backend, a failing RPC) still
// answers 202 accepted: the browser has nothing to do about it, and no internal error leaks.
import { scrubRoute } from '../app/data/errorLog.ts'

const MAX_BODY_BYTES = 16 * 1024
const MAX_REPORTS_PER_REQUEST = 20
const RATE_WINDOW_MS = 60_000
const RATE_MAX_REQUESTS = 20
const RATE_MAX_KEYS = 512
const MAX_DIRECTIVE_LENGTH = 40
const MAX_BLOCKED_LENGTH = 200
const MAX_ROUTE_LENGTH = 200
const ACCEPTED_TYPES = new Set(['application/csp-report', 'application/reports+json', 'application/json'])
const CSP_DIRECTIVES = new Set([
  'default-src', 'script-src', 'style-src', 'img-src', 'font-src', 'connect-src', 'media-src', 'object-src',
  'frame-src', 'child-src', 'worker-src', 'manifest-src', 'prefetch-src', 'navigate-to', 'base-uri',
  'form-action', 'frame-ancestors', 'sandbox', 'report-uri', 'report-to', 'require-trusted-types-for',
  'trusted-types', 'upgrade-insecure-requests', 'block-all-mixed-content', 'plugin-types', 'referrer',
  'require-sri-for',
])
const NO_STORE = { 'Cache-Control': 'no-store' }
const BLOCKED_KEYWORDS = new Set(['self', 'inline', 'eval', 'wasm-eval', 'data', 'blob', 'filesystem', 'about', 'none'])
const BLOCKED_SCHEMES = new Set(['data:', 'blob:', 'filesystem:', 'about:', 'chrome-extension:', 'moz-extension:', 'safari-extension:', 'safari-web-extension:'])

/** Per-key fixed window in this isolate; bounded and pruned so it cannot grow without limit. */
const windows = new Map()

const accepted = () => new Response(null, { status: 202, headers: NO_STORE })
const tooLarge = () => new Response('Payload too large', { status: 413, headers: { ...NO_STORE, 'Content-Type': 'text/plain; charset=utf-8' } })
const methodNotAllowed = () => new Response(null, { status: 405, headers: { ...NO_STORE, Allow: 'POST' } })

const contentType = (request) => (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()

/** The reporter's address, as Cloudflare saw it (never trusted from a header the browser can set itself). */
function clientAddress(request) {
  for (const name of ['cf-connecting-ip', 'x-real-ip']) {
    const value = request.headers.get(name)?.trim()
    if (value && value.length <= 64 && /^[0-9a-fA-F:.]+$/.test(value)) return value
  }
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  if (forwarded && forwarded.length <= 64 && /^[0-9a-fA-F:.]+$/.test(forwarded)) return forwarded
  return 'unknown'
}

/** A short, non-reversible key for the in-memory window (no address is kept in the map). */
async function rateKey(address) {
  try {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(address))
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('').slice(0, 32)
  } catch {
    let hash = 0
    for (let i = 0; i < address.length; i++) hash = (Math.imul(31, hash) + address.charCodeAt(i)) | 0
    return `h${(hash >>> 0).toString(16)}`
  }
}

function allowRequest(key, now) {
  const entry = windows.get(key)
  if (!entry || now - entry.start >= RATE_WINDOW_MS) {
    if (!entry && windows.size >= RATE_MAX_KEYS) {
      for (const [oldKey, old] of windows) if (now - old.start >= RATE_WINDOW_MS) windows.delete(oldKey)
      while (windows.size >= RATE_MAX_KEYS) windows.delete(windows.keys().next().value)
    }
    windows.set(key, { start: now, count: 1 })
    return true
  }
  if (entry.count >= RATE_MAX_REQUESTS) return false
  entry.count += 1
  return true
}

/** Reads at most `limit` bytes; `null` means the body is larger (checked from the header and while streaming). */
async function readBody(request, limit) {
  const declared = Number(request.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > limit) return null
  if (!request.body) return ''
  const reader = request.body.getReader()
  const chunks = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > limit) {
        await reader.cancel().catch(() => { /* no-op */ })
        return null
      }
      chunks.push(value)
    }
  } catch {
    return ''
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(bytes)
}

function legacyEntry(inner) {
  if (!inner || typeof inner !== 'object') return null
  return {
    directive: inner['effective-directive'] ?? inner['violated-directive'],
    blocked: inner['blocked-uri'],
    page: inner['document-uri'],
  }
}

function legacyReports(parsed) {
  if (Array.isArray(parsed)) return parsed.map((item) => legacyEntry(item?.['csp-report'])).filter(Boolean)
  if (!parsed || typeof parsed !== 'object' || !parsed['csp-report'] || typeof parsed['csp-report'] !== 'object') return []
  const inner = parsed['csp-report']
  return Array.isArray(inner) ? inner.map(legacyEntry).filter(Boolean) : [legacyEntry(inner)]
}

function reportingReports(parsed) {
  const list = Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' ? [parsed] : []
  const reports = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    if (item.type !== undefined && item.type !== 'csp-violation') continue
    const body = item.body
    if (!body || typeof body !== 'object') continue
    reports.push({
      directive: body.effectiveDirective ?? body.violatedDirective,
      blocked: body.blockedURL,
      page: body.documentURL ?? item.url,
    })
  }
  return reports
}

function parseReports(text, type) {
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return []
  }
  if (type === 'application/reports+json') return reportingReports(parsed)
  if (type === 'application/csp-report') return legacyReports(parsed)
  if (Array.isArray(parsed)) return reportingReports(parsed)
  if (parsed && typeof parsed === 'object' && 'csp-report' in parsed) return legacyReports(parsed)
  return []
}

/** A CSP directive name only (`script-src-elem`, `connect-src`, …). */
function scrubDirective(value) {
  if (typeof value !== 'string') return null
  // Legacy `violated-directive` can carry the policy fragment (`style-src cdn.example.com`): the first token is the directive.
  const token = value.trim().toLowerCase().split(/\s+/)[0] ?? ''
  if (!token || token.length > MAX_DIRECTIVE_LENGTH) return null
  return CSP_DIRECTIVES.has(token) || /^[a-z][a-z0-9-]*-src$/.test(token) || /^(script|style)-src-(elem|attr)$/.test(token) ? token : null
}

/** Only the blocked origin or keyword: no path, query, fragment or credentials. */
function scrubBlocked(value) {
  if (typeof value !== 'string') return null
  const raw = value.trim()
  if (!raw || raw.length > 4096) return null
  const keyword = raw.replace(/^['"]|['"]$/g, '').toLowerCase()
  if (BLOCKED_KEYWORDS.has(keyword)) return keyword
  try {
    const url = new URL(raw)
    if (url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'ws:' || url.protocol === 'wss:') {
      const origin = url.origin
      return origin && origin !== 'null' ? origin.slice(0, MAX_BLOCKED_LENGTH) : null
    }
    return BLOCKED_SCHEMES.has(url.protocol) ? url.protocol : null
  } catch {
    return null
  }
}

/** Only the page's path: no query, fragment, credentials, host or secret path tokens. */
function scrubPage(value) {
  if (typeof value !== 'string') return null
  const raw = value.trim()
  if (!raw || raw.length > 4096) return null
  let pathname
  if (raw.startsWith('/')) {
    if (raw.startsWith('//')) return null
    pathname = raw.split(/[?#]/, 1)[0]
  } else {
    try {
      const url = new URL(raw)
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
      pathname = url.pathname
    } catch {
      return null
    }
  }
  let path = scrubRoute(pathname)
  if (!path) return null
  path = path.replace(/^\/t\/[^/]+/, '/t/[token]').replace(/^\/r\/[^/]+/, '/r/[token]')
  return path.slice(0, MAX_ROUTE_LENGTH)
}

function normalizeReport(raw) {
  if (!raw || typeof raw !== 'object') return null
  const directive = scrubDirective(raw.directive)
  const blocked = scrubBlocked(raw.blocked)
  if (!directive || !blocked) return null
  const page = scrubPage(raw.page)
  const message = page ? `${directive} blocked ${blocked} on ${page}` : `${directive} blocked ${blocked}`
  return { key: `${directive}\n${blocked}\n${page ?? ''}`, message, route: page }
}

function aggregate(reports) {
  const groups = new Map()
  for (const raw of reports.slice(0, MAX_REPORTS_PER_REQUEST)) {
    const report = normalizeReport(raw)
    if (!report) continue
    const existing = groups.get(report.key)
    if (existing) existing.count = Math.min(existing.count + 1, 1000)
    else groups.set(report.key, { message: report.message, route: report.route, count: 1 })
  }
  return [...groups.values()]
}

function backend(env) {
  const url = String(env?.NUXT_PUBLIC_SUPABASE_URL ?? '').replace(/\/$/, '')
  const key = String(env?.NUXT_PUBLIC_SUPABASE_ANON_KEY ?? '')
  return url && key ? { url, key } : null
}

async function logReports(target, reports, address) {
  await Promise.allSettled(
    reports.map(async (report) => {
      try {
        const headers = {
          apikey: target.key,
          authorization: `Bearer ${target.key}`,
          'content-type': 'application/json',
        }
        if (address !== 'unknown') headers['x-forwarded-for'] = address
        const response = await fetch(`${target.url}/rest/v1/rpc/log_client_error`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            p_kind: 'csp',
            p_message: report.message,
            p_route: report.route,
            p_count: report.count,
          }),
        })
        await response.text().catch(() => '')
      } catch {
        // Best effort: a report that could not be written is forgotten, never logged and never retried here.
      }
    }),
  )
}

export async function onRequest({ request, env }) {
  if (request.method !== 'POST') return methodNotAllowed()
  try {
    const address = clientAddress(request)
    if (!allowRequest(await rateKey(address), Date.now())) return accepted()
    const type = contentType(request)
    if (!ACCEPTED_TYPES.has(type)) return accepted()
    const text = await readBody(request, MAX_BODY_BYTES)
    if (text === null) return tooLarge()
    const reports = aggregate(parseReports(text, type))
    if (!reports.length) return accepted()
    const target = backend(env)
    if (target) await logReports(target, reports, address)
    return accepted()
  } catch {
    return accepted()
  }
}
