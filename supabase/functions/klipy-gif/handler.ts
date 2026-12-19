/**
 * `klipy-gif`: the GIF picker's provider call, server-side (docs/plans/composer-rail.md). The browser
 * never talks to KLIPY: the function holds the key (`KLIPY_API_KEY`, a function secret), asks KLIPY
 * with the strictest content filter and WebP only, and answers the picker's page. What leaves the
 * function is the search words, the page and the locale — no member id, no customer_id, no share
 * ping, no ads; the key travels in the request path, as KLIPY has it, and never reaches the browser.
 *
 *   POST /functions/v1/klipy-gif  { "q": "booktok", "page": 1, "feed": "trending", "locale": "de" }
 *
 *   200 { items: [...], next: 2 | null }   a page of GIFs (the shared layer's GifPage)
 *   200 { error: 'not_configured' }        no KLIPY_API_KEY set: nothing is asked (the picker says
 *                                          "GIFs unavailable", data/klipy.ts)
 *   200 { error: 'gif_unavailable' }       KLIPY down, slow, or not answering as it should
 *   400 { error: 'query_invalid' } · 401 { error: 'unauthorized' } · 405 { error: 'method_not_allowed' }
 *   413 { error: 'payload_too_large' } · 429 { error: 'rate_limited' }
 *
 * The two `error` answers are 200 on purpose: supabase-js turns a non-2xx into an invoke error, and
 * the picker words a clean answer, not a crash. `q` is trimmed and cut to the shared MAX_QUERY; a
 * page below 1 is 1. With no `q` the `feed` decides: its search words (`FEEDS`), or KLIPY's trending
 * for `trending`, an empty or an unknown feed. `locale` is KLIPY's country code: `en` becomes `us`,
 * any other valid two-letter code passes through, and anything else is `de`.
 *
 * A member is held to MEMBER_LIMIT calls a minute (`edge_rate_hit`, the rate bucket every member
 * function uses); the service role is not. Everything upstream comes in from outside (index.ts wires
 * the real fetch with its timeout), so the tests drive the handler with fakes and no test reaches
 * KLIPY.
 */
import type { Caller } from '../_shared/caller.ts'
import { CONTENT_FILTER, MAX_QUERY, PAGE_SIZE, toPage } from '../_shared/klipy.ts'

export type { Caller }

/** KLIPY's API (docs.klipy.com): the key is part of the path, `/api/v1/{key}/gifs/...`. */
export const KLIPY_BASE = 'https://api.klipy.com'
/** How long one upstream request may take (index.ts puts it on the fetch's AbortSignal). */
export const UPSTREAM_TIMEOUT_MS = 8000
/** Longest request body taken: a few words, a page, a feed. */
export const MAX_BODY_BYTES = 4 * 1024
/** The deepest page asked of KLIPY: no reason to page further through a feed. */
export const MAX_PAGE = 100

/** A non-2xx answer from KLIPY: only its numeric status is ever logged, never a URL or a body. */
export class UpstreamStatusError extends Error {
  constructor(readonly status: number) {
    super(`klipy-gif upstream HTTP ${status}`)
  }
}

/** What a member may ask in a minute (each call is at most one KLIPY request). */
export const MEMBER_LIMIT = 30
export const MEMBER_WINDOW_SECONDS = 60
export const MEMBER_BUDGET = { bucket: 'klipy-gif', limit: MEMBER_LIMIT }

/**
 * The feeds the picker offers while nothing is searched, each as the search words behind it; `null`
 * is KLIPY's trending. A feed that is not named here is trending.
 */
export const FEEDS: Record<string, string | null> = {
  booktok: 'booktok',
  lesen: 'reading',
  buecher: 'books',
  trending: null,
}

/** The search words of a feed, or null for trending (an empty or unknown feed is trending); only FEEDS' own keys count. */
export function feedWords(feed: unknown): string | null {
  return typeof feed === 'string' && Object.prototype.hasOwnProperty.call(FEEDS, feed) ? (FEEDS[feed] ?? null) : null
}

/** KLIPY's locale (ISO 3166 alpha-2 country): `en` is `us`, another valid code passes through, the rest is `de`. */
export function localeOf(locale: unknown): string {
  const code = typeof locale === 'string' ? locale.trim().toLowerCase() : ''
  if (!/^[a-z]{2}$/.test(code)) return 'de'
  return code === 'en' ? 'us' : code
}

/** The member's words, trimmed and cut to the shared cap; anything that is not a string is no words. */
export function clampQuery(q: unknown): string {
  return typeof q === 'string' ? q.trim().slice(0, MAX_QUERY) : ''
}

/** The page asked for: a positive whole number up to MAX_PAGE, 1 when it is not one. */
export function clampPage(page: unknown): number {
  const n = typeof page === 'number' ? page : Number.NaN
  return Number.isFinite(n) ? Math.min(MAX_PAGE, Math.max(1, Math.floor(n))) : 1
}

/**
 * The upstream address: search with `q`, or trending without it. The key is in the path, as KLIPY has
 * it; the strictest `content_filter`, only WebP, a dozen a page. No customer_id, no member id.
 */
export function upstreamUrl(key: string, q: string | null, page: number, locale: string): string {
  const params = new URLSearchParams({
    page: String(clampPage(page)),
    per_page: String(PAGE_SIZE),
    locale,
    content_filter: CONTENT_FILTER,
    format_filter: 'webp',
  })
  if (q) params.set('q', q)
  return `${KLIPY_BASE}/api/v1/${encodeURIComponent(key)}/gifs/${q ? 'search' : 'trending'}?${params}`
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'content-type': 'application/json; charset=utf-8', ...headers } })
}

type Body = { q?: unknown; page?: unknown; feed?: unknown; locale?: unknown }

async function readBody(request: Request): Promise<Body | 'too_large' | 'invalid'> {
  const declared = Number(request.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return 'too_large'
  const reader = request.body?.getReader()
  if (!reader) return 'invalid'
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => {})
        return 'too_large'
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  const text = new TextDecoder().decode(bytes)
  try {
    const body = JSON.parse(text)
    return body && typeof body === 'object' && !Array.isArray(body) ? (body as Body) : 'invalid'
  } catch {
    return 'invalid'
  }
}

export function createHandler(deps: {
  /** `KLIPY_API_KEY`; null or empty = not set: nothing is asked (`not_configured`). */
  apiKey: () => string | null
  /** One upstream request, the answer's parsed body; rejects on network, timeout, HTTP error or non-JSON. */
  ask: (url: string) => Promise<unknown>
  /** The caller check of _shared/caller.ts: the service role, a signed-in member, or nobody. */
  authorize: (request: Request) => Promise<Caller | null>
  /** Counts one call of a member against her minute (`edge_rate_hit`); false when she is over. Not asked for the service role. */
  throttle?: (member: string) => Promise<boolean>
  log?: (message: string) => void
}): (request: Request) => Promise<Response> {
  const log = deps.log ?? ((message) => console.error(message))
  return async function handler(request: Request): Promise<Response> {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
    if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' })
    const caller = await deps.authorize(request)
    if (!caller) return json(401, { error: 'unauthorized' })
    const body = await readBody(request)
    if (body === 'too_large') return json(413, { error: 'payload_too_large' })
    if (body === 'invalid') return json(400, { error: 'query_invalid' })
    if (caller.member && deps.throttle) {
      let allowed = false
      try {
        allowed = await deps.throttle(caller.member)
      } catch {
        log('klipy-gif: rate counter failed')
        return json(200, { error: 'gif_unavailable' })
      }
      if (!allowed) return json(429, { error: 'rate_limited' }, { 'retry-after': String(MEMBER_WINDOW_SECONDS) })
    }
    const key = deps.apiKey()?.trim() || null
    if (!key) return json(200, { error: 'not_configured' })

    const q = clampQuery(body.q)
    const page = clampPage(body.page)
    const locale = localeOf(body.locale)
    // An empty q is the feed: its search words, or KLIPY's trending.
    const words = q || feedWords(body.feed)
    let raw: unknown
    try {
      raw = await deps.ask(upstreamUrl(key, words || null, page, locale))
    } catch (error) {
      log(error instanceof UpstreamStatusError ? `klipy-gif: upstream failed HTTP ${error.status}` : 'klipy-gif: upstream failed')
      return json(200, { error: 'gif_unavailable' })
    }
    const answer = toPage(raw)
    if (!answer) {
      log('klipy-gif: upstream answered nothing a page is made of')
      return json(200, { error: 'gif_unavailable' })
    }
    return json(200, { items: answer.items, next: answer.next })
  }
}
