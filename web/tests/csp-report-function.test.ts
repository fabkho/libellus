import { afterEach, describe, expect, it, vi } from 'vitest'
// The Pages Function itself, as Cloudflare loads it: plain ESM, driven with a Request and an
// env the test builds (docs/HOSTING.md, "The Pages Functions"). `fetch` stands in for Supabase.
import { onRequest } from '../functions/csp-report.js'

/**
 * `/csp-report` (functions/csp-report.js, issue #142): the report-only CSP's endpoint. It takes
 * both browsers' payload shapes, caps the body, keeps only a scrubbed directive + blocked
 * origin/keyword + page path, folds repeats, rate-limits each address in the isolate, and writes
 * through `log_client_error` with the anon key. A malformed or failed request still answers 202
 * (never an internal error); a non-POST is 405 and an oversized body 413. No network: Supabase is
 * a stub.
 */

const ENDPOINT = 'https://betterreads.de/csp-report'
const ENV = { NUXT_PUBLIC_SUPABASE_URL: 'https://db.test/', NUXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key' }

let nextIp = 1
const freshIp = () => `203.0.113.${nextIp++}`

function stubFetch(respond: (url: string, init: RequestInit) => Promise<Response> = async () => new Response('logged', { status: 200 })) {
  const calls: { url: string; init: RequestInit; body: Record<string, unknown> }[] = []
  const mock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
    calls.push({ url, init, body })
    return respond(url, init)
  })
  vi.stubGlobal('fetch', mock)
  return { mock, calls }
}

async function call({
  body,
  method = 'POST',
  contentType = 'application/csp-report',
  ip = freshIp(),
  headers = {},
  env = ENV,
}: {
  body?: unknown
  method?: string
  contentType?: string | null
  ip?: string
  headers?: Record<string, string>
  env?: Record<string, string>
} = {}) {
  const requestHeaders: Record<string, string> = { 'cf-connecting-ip': ip, ...headers }
  if (contentType !== null) requestHeaders['content-type'] = contentType
  const init: RequestInit = { method, headers: requestHeaders }
  if (method !== 'GET' && method !== 'HEAD' && body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body)
  return onRequest({ request: new Request(ENDPOINT, init), env } as never)
}

const legacy = (over: Record<string, unknown> = {}) => ({
  'csp-report': {
    'document-uri': 'https://betterreads.de/library?q=dune#top',
    referrer: 'https://referrer.example/ref?token=referrer-secret',
    'violated-directive': 'script-src-elem',
    'effective-directive': 'script-src-elem',
    'original-policy': "default-src 'self'",
    'blocked-uri': 'https://evil.example/steal.js?token=blocked-secret#frag',
    'source-file': 'https://betterreads.de/_nuxt/app.js?source-secret=1',
    'script-sample': "alert('payload-secret')",
    'line-number': 1,
    'column-number': 2,
    'status-code': 200,
    ...over,
  },
})

const reporting = (body: Record<string, unknown> = {}, over: Record<string, unknown> = {}) => ({
  type: 'csp-violation',
  age: 10,
  url: 'https://betterreads.de/library?url-secret=1',
  user_agent: 'secret-agent',
  body: {
    documentURL: 'https://betterreads.de/library?doc-secret=1#frag',
    referrer: 'https://referrer.example/ref?ref-secret=1',
    blockedURL: 'https://evil.example/steal.js?blocked-secret=1',
    effectiveDirective: 'script-src-elem',
    originalPolicy: "default-src 'self'",
    sourceFile: 'https://betterreads.de/_nuxt/app.js?source-secret=1',
    sample: 'payload-secret',
    disposition: 'report',
    statusCode: 200,
    lineNumber: 1,
    columnNumber: 2,
    ...body,
  },
  ...over,
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the payload shapes', () => {
  it('accepts a legacy application/csp-report and keeps only the scrubbed directive, origin and page path', async () => {
    const { calls } = stubFetch()
    const response = await call({ body: legacy(), contentType: 'application/csp-report; charset=utf-8' })
    expect(response.status).toBe(202)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(calls).toHaveLength(1)
    const [sent] = calls
    expect(need(sent).url).toBe('https://db.test/rest/v1/rpc/log_client_error')
    expect(need(sent).init.method).toBe('POST')
    expect(need(sent).init.headers).toMatchObject({
      apikey: 'anon-key',
      authorization: 'Bearer anon-key',
      'content-type': 'application/json',
      'x-forwarded-for': expect.stringMatching(/^203\.0\.113\./),
    })
    expect(need(sent).body).toEqual({
      p_kind: 'csp',
      p_message: 'script-src-elem blocked https://evil.example on /library',
      p_route: '/library',
      p_count: 1,
    })
    const serialized = JSON.stringify(need(sent).body)
    for (const secret of ['blocked-secret', 'source-secret', 'payload-secret', 'referrer-secret', 'original-policy', 'user_agent', 'secret-agent', 'dune']) {
      expect(serialized).not.toContain(secret)
    }
  })

  it('accepts a Reporting API batch (application/reports+json), ignores other report types and folds repeats', async () => {
    const { calls } = stubFetch()
    const response = await call({
      contentType: 'application/reports+json',
      body: [
        reporting(),
        reporting(),
        reporting({ effectiveDirective: 'img-src', blockedURL: 'https://user:pass@tracker.example/pixel.gif?secret=1', documentURL: 'https://betterreads.de/book/abc?hl=1#top' }),
        { type: 'deprecation', body: { id: 'x' } },
        null,
      ],
    })
    expect(response.status).toBe(202)
    expect(calls).toHaveLength(2)
    expect(calls.map((entry) => entry.body)).toEqual(
      expect.arrayContaining([
        { p_kind: 'csp', p_message: 'script-src-elem blocked https://evil.example on /library', p_route: '/library', p_count: 2 },
        { p_kind: 'csp', p_message: 'img-src blocked https://tracker.example on /book/abc', p_route: '/book/abc', p_count: 1 },
      ]),
    )
    expect(JSON.stringify(calls.map((entry) => entry.body))).not.toMatch(/user:pass|secret=1|tracker\.example\/pixel/)
  })

  it('accepts application/json by shape for both forms', async () => {
    const first = stubFetch()
    expect((await call({ contentType: 'application/json', body: legacy() })).status).toBe(202)
    expect(first.calls.map((entry) => entry.body.p_message)).toEqual(['script-src-elem blocked https://evil.example on /library'])
    vi.unstubAllGlobals()
    const second = stubFetch()
    expect((await call({ contentType: 'application/json', body: [reporting()] })).status).toBe(202)
    expect(second.calls.map((entry) => entry.body.p_message)).toEqual(['script-src-elem blocked https://evil.example on /library'])
  })
})

describe('scrubbing', () => {
  it('hides secret tokens and ids in the page path, and keywords / non-http blocked schemes stay writable', async () => {
    const { calls } = stubFetch()
    const reports = [
      reporting({ documentURL: 'https://betterreads.de/f/SecretFollowToken123', blockedURL: 'inline', effectiveDirective: 'script-src' }),
      reporting({ documentURL: 'https://betterreads.de/t/BuddyToken1234567890', blockedURL: 'https://evil.example/x' }),
      reporting({ documentURL: 'https://betterreads.de/friends/7c9e6679-7425-40de-944b-e07fc1f90ae7?x=1', blockedURL: 'data:text/html,secret' }),
      reporting({ documentURL: 'https://betterreads.de/r/ReadingToken123456789', blockedURL: "'self'" }),
      reporting({ documentURL: 'https://betterreads.de/library', blockedURL: 'https://blocked.example/path?secret=1' }),
    ]
    expect((await call({ contentType: 'application/reports+json', body: reports })).status).toBe(202)
    expect(calls.map((entry) => entry.body)).toEqual(
      expect.arrayContaining([
        { p_kind: 'csp', p_message: 'script-src blocked inline on /f/[token]', p_route: '/f/[token]', p_count: 1 },
        { p_kind: 'csp', p_message: 'script-src-elem blocked https://evil.example on /t/[token]', p_route: '/t/[token]', p_count: 1 },
        { p_kind: 'csp', p_message: 'script-src-elem blocked data: on /friends/[member]', p_route: '/friends/[member]', p_count: 1 },
        { p_kind: 'csp', p_message: 'script-src-elem blocked self on /r/[token]', p_route: '/r/[token]', p_count: 1 },
        { p_kind: 'csp', p_message: 'script-src-elem blocked https://blocked.example on /library', p_route: '/library', p_count: 1 },
      ]),
    )
    expect(JSON.stringify(calls.map((entry) => entry.body))).not.toMatch(/SecretFollowToken|BuddyToken|ReadingToken|7c9e6679/)
  })

  it('keeps no page path when the document address is missing or not a path, and drops reports without directive or blocked target', async () => {
    const { calls } = stubFetch()
    await call({
      contentType: 'application/reports+json',
      body: [
        reporting({ documentURL: 'javascript:alert(1)', blockedURL: 'https://evil.example/x' }),
        reporting({ documentURL: 'https://betterreads.de/library', blockedURL: undefined }),
        reporting({ documentURL: 'https://betterreads.de/library', effectiveDirective: 'not a directive!' }),
        { type: 'csp-violation', body: 'not an object' },
      ],
    })
    expect(calls.map((entry) => entry.body)).toEqual([
      { p_kind: 'csp', p_message: 'script-src-elem blocked https://evil.example', p_route: null, p_count: 1 },
    ])
  })
})

describe('limits and failures', () => {
  it('answers 405 for anything but POST', async () => {
    const { mock } = stubFetch()
    for (const method of ['GET', 'HEAD', 'PUT', 'DELETE', 'OPTIONS']) {
      const response = await call({ method })
      expect(response.status, method).toBe(405)
      expect(response.headers.get('allow')).toBe('POST')
    }
    expect(mock).not.toHaveBeenCalled()
  })

  it('refuses a body over 16 KiB with a plain 413 and asks no backend', async () => {
    const { mock } = stubFetch()
    const response = await call({ body: `${JSON.stringify(legacy())}${' '.repeat(17 * 1024)}` })
    expect(response.status).toBe(413)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.text()).toBe('Payload too large')
    expect(mock).not.toHaveBeenCalled()
  })

  it('ignores malformed JSON, wrong content types and empty bodies safely', async () => {
    const { mock } = stubFetch()
    for (const result of await Promise.all([
      call({ body: '{not json' }),
      call({ body: '"just a string"' }),
      call({ body: JSON.stringify({ 'csp-report': { 'effective-directive': 'script-src' } }) }),
      call({ body: legacy(), contentType: 'text/plain' }),
      call({ body: legacy(), contentType: null }),
      call({ body: '' }),
    ])) {
      expect(result.status).toBe(202)
    }
    expect(mock).not.toHaveBeenCalled()
  })

  it('rate-limits one address after 20 requests in a minute, without asking the backend, and lets another address through', async () => {
    const { mock } = stubFetch()
    const ip = '198.51.100.77'
    for (let i = 0; i < 20; i++) {
      const response = await call({ body: '', contentType: 'text/plain', ip })
      expect(response.status).toBe(202)
    }
    const limited = await call({ body: legacy(), ip })
    expect(limited.status).toBe(202)
    expect(mock).not.toHaveBeenCalled()
    const other = await call({ body: legacy(), ip: '198.51.100.78' })
    expect(other.status).toBe(202)
    expect(mock).toHaveBeenCalledTimes(1)
  })

  it('accepts and drops reports when the preview has no Supabase backend', async () => {
    const { mock } = stubFetch()
    const response = await call({ body: legacy(), env: {} })
    expect(response.status).toBe(202)
    expect(mock).not.toHaveBeenCalled()
  })

  it('still answers 202 when the RPC fails or throws, leaking nothing', async () => {
    stubFetch(async () => new Response('internal detail', { status: 500 }))
    const failed = await call({ body: legacy() })
    expect(failed.status).toBe(202)
    expect(await failed.text()).toBe('')
    vi.unstubAllGlobals()
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('database down'))))
    const thrown = await call({ body: legacy() })
    expect(thrown.status).toBe(202)
    expect(await thrown.text()).toBe('')
  })
})

function need<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('expected value')
  return value
}
