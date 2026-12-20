/**
 * The `klipy-gif` handler's tests (deno task test): every caller and every answer of handler.ts,
 * driven with fakes — no test holds a key (a placeholder only has to be non-empty) and no test
 * reaches KLIPY; the upstream is a recording of what it was asked.
 */
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { createHandler, FEEDS, MAX_BODY_BYTES, MAX_PAGE, MEMBER_WINDOW_SECONDS, upstreamUrl, UpstreamStatusError } from './handler.ts'
import { CONTENT_FILTER, MAX_QUERY, PAGE_SIZE } from '../_shared/klipy.ts'

const TEST_KEY = 'test-key-not-a-secret'
const MEMBER = '11111111-1111-1111-1111-111111111111'

/** A KLIPY answer body: two GIFs, the second page, more after it. */
const ANSWER = {
  result: true,
  data: {
    current_page: 2,
    has_next: true,
    data: [
      {
        slug: 'first-gif',
        file: {
          sm: { webp: { url: 'https://static.klipy.com/first-sm.webp', width: 200, height: 150 } },
          md: { webp: { url: 'https://static.klipy.com/first-md.webp', width: 480, height: 360 } },
        },
      },
      {
        slug: 'second-gif',
        file: {
          xs: { webp: { url: 'https://static2.klipy.com/second-xs.webp', width: 100, height: 100 } },
          hd: { webp: { url: 'https://static2.klipy.com/second-hd.webp', width: 640, height: 480 } },
        },
      },
    ],
  },
}

const post = (body: unknown) =>
  new Request('http://local/klipy-gif', { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) })

/** A handler with a recording upstream: `asked` holds every address it was sent. */
function fake(options: {
  key?: string | null
  answer?: unknown | Error
  caller?: { member: string | null } | null
  allowed?: boolean
  logged?: string[]
} = {}) {
  const asked: string[] = []
  const throttled: string[] = []
  const handler = createHandler({
    apiKey: () => (options.key === undefined ? TEST_KEY : options.key),
    ask: (url) => {
      asked.push(url)
      const answer = options.answer === undefined ? ANSWER : options.answer
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)
    },
    authorize: () => Promise.resolve(options.caller === undefined ? { member: MEMBER } : options.caller),
    throttle: (member) => {
      throttled.push(member)
      return Promise.resolve(options.allowed ?? true)
    },
    log: options.logged ? (message) => options.logged!.push(message) : undefined,
  })
  return { handler, asked, throttled }
}

Deno.test('only a POST from a caller the function knows is let in', async () => {
  const { handler } = fake()
  assertEquals((await handler(new Request('http://local/klipy-gif', { method: 'GET' }))).status, 405)
  assertEquals((await handler(new Request('http://local/klipy-gif', { method: 'OPTIONS' }))).status, 204)
  const nobody = fake({ caller: null })
  const refused = await nobody.handler(post({ q: 'cats' }))
  assertEquals(refused.status, 401)
  assertEquals(await refused.json(), { error: 'unauthorized' })
  assertEquals(nobody.asked, [])
})

Deno.test('a body that is not an object is refused, and an oversized one with it', async () => {
  const { handler, asked } = fake()
  const invalid = await handler(post('not json'))
  assertEquals(invalid.status, 400)
  assertEquals(await invalid.json(), { error: 'query_invalid' })
  const array = await handler(post('[1, 2]'))
  assertEquals(array.status, 400)
  const large = await handler(post({ q: 'x'.repeat(MAX_BODY_BYTES) }))
  assertEquals(large.status, 413)
  assertEquals(await large.json(), { error: 'payload_too_large' })
  assertEquals(asked, [])
})

Deno.test('a streamed body over the byte limit is refused before it is buffered', async () => {
  const { handler, asked } = fake()
  let cancelled = false
  let sent = 0
  const chunks = 100
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= chunks) return controller.close()
      sent++
      controller.enqueue(new Uint8Array(MAX_BODY_BYTES / 2 + 1).fill(0x61))
    },
    cancel() {
      cancelled = true
    },
  })
  const request = new Request('http://local/klipy-gif', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: stream,
  })
  const answer = await handler(request)
  assertEquals(answer.status, 413)
  assertEquals(await answer.json(), { error: 'payload_too_large' })
  assertEquals(asked, [])
  assertEquals(cancelled, true)
  assert(sent < chunks, 'the rest of the stream was never read')
})

Deno.test('without a key nothing is asked and the answer is not_configured', async () => {
  const { handler, asked } = fake({ key: null })
  const answer = await handler(post({ q: 'cats' }))
  assertEquals(answer.status, 200)
  assertEquals(await answer.json(), { error: 'not_configured' })
  assertEquals(asked, [])
  const empty = fake({ key: '  ' })
  assertEquals(await (await empty.handler(post({}))).json(), { error: 'not_configured' })
  assertEquals(empty.asked, [])
})

Deno.test('a member over her minute is 429 and asks nothing', async () => {
  const { handler, asked, throttled } = fake({ allowed: false })
  const answer = await handler(post({ q: 'cats' }))
  assertEquals(answer.status, 429)
  assertEquals(await answer.json(), { error: 'rate_limited' })
  assertEquals(answer.headers.get('retry-after'), String(MEMBER_WINDOW_SECONDS))
  assertEquals(throttled, [MEMBER])
  assertEquals(asked, [])
})

Deno.test('the service role is not held to a member minute', async () => {
  const { handler, throttled } = fake({ caller: { member: null } })
  const answer = await handler(post({ q: 'cats' }))
  assertEquals(answer.status, 200)
  assertEquals(throttled, [])
})

Deno.test('an upstream failure or a non-answer is gif_unavailable, never a crash', async () => {
  const logged: string[] = []
  const down = fake({ answer: new Error('timeout'), logged })
  const failed = await down.handler(post({ q: 'cats' }))
  assertEquals(failed.status, 200)
  assertEquals(await failed.json(), { error: 'gif_unavailable' })
  assertEquals(logged, ['klipy-gif: upstream failed'])
  const garbage = fake({ answer: { result: false } })
  assertEquals(await (await garbage.handler(post({ q: 'cats' }))).json(), { error: 'gif_unavailable' })
  const notJson = fake({ answer: null })
  assertEquals(await (await notJson.handler(post({ q: 'cats' }))).json(), { error: 'gif_unavailable' })
})

Deno.test('an upstream error never logs the key, the search words, or a response body', async () => {
  const secretKey = 'dummy-key-never-log-this'
  const secretTerm = 'private-search-term'
  const logged: string[] = []
  const leaked = new Error(`failed https://api.klipy.com/api/v1/${secretKey}/gifs/search?q=${secretTerm}: SyntaxError: Unexpected token "<html>${secretTerm}</html>"`)
  const failed = await fake({ key: secretKey, answer: leaked, logged }).handler(post({ q: secretTerm }))
  assertEquals(failed.status, 200)
  assertEquals(await failed.json(), { error: 'gif_unavailable' })
  assertEquals(logged, ['klipy-gif: upstream failed'])
  for (const line of logged) {
    assert(!line.includes(secretKey), 'the key is never logged')
    assert(!line.includes(secretTerm), 'the search words are never logged')
  }

  const statusLogged: string[] = []
  const http = await fake({ answer: new UpstreamStatusError(503), logged: statusLogged }).handler(post({ q: secretTerm }))
  assertEquals(http.status, 200)
  assertEquals(statusLogged, ['klipy-gif: upstream failed HTTP 503'])
})

Deno.test('a page comes back normalised, with the next page number', async () => {
  const { handler } = fake()
  const answer = await handler(post({ q: 'cats', page: 2 }))
  assertEquals(answer.status, 200)
  assertEquals(await answer.json(), {
    items: [
      {
        id: 'first-gif',
        width: 200,
        height: 150,
        preview: 'https://static.klipy.com/first-sm.webp',
        url: 'https://static.klipy.com/first-md.webp',
        sentWidth: 480,
        sentHeight: 360,
      },
      {
        id: 'second-gif',
        width: 100,
        height: 100,
        preview: 'https://static2.klipy.com/second-xs.webp',
        url: 'https://static2.klipy.com/second-hd.webp',
        sentWidth: 640,
        sentHeight: 480,
      },
    ],
    next: 3,
  })
  const last = fake({ answer: { ...ANSWER, data: { ...ANSWER.data, has_next: false } } })
  assertEquals((await (await last.handler(post({}))).json()).next, null)
})

Deno.test('the request to KLIPY carries the strictest filter, WebP only, a dozen a page, and no customer id', async () => {
  const { handler, asked } = fake()
  await handler(post({ q: 'cats', page: 3, locale: 'de' }))
  assertEquals(asked.length, 1)
  const url = new URL(asked[0]!)
  assertEquals(url.origin, 'https://api.klipy.com')
  assertEquals(url.pathname, `/api/v1/${TEST_KEY}/gifs/search`)
  assertEquals(url.searchParams.get('q'), 'cats')
  assertEquals(url.searchParams.get('page'), '3')
  assertEquals(url.searchParams.get('per_page'), String(PAGE_SIZE))
  assertEquals(url.searchParams.get('content_filter'), CONTENT_FILTER)
  assertEquals(url.searchParams.get('content_filter'), 'high')
  assertEquals(url.searchParams.get('format_filter'), 'webp')
  assertEquals(url.searchParams.get('locale'), 'de')
  assertEquals(url.searchParams.has('customer_id'), false)
  assert(!asked[0]!.includes(MEMBER), 'no member id leaves the function')
})

Deno.test('the words are trimmed and cut to the shared cap, and the page is positive', async () => {
  const { handler, asked } = fake()
  await handler(post({ q: `  ${'x'.repeat(80)}  `, page: 0 }))
  let url = new URL(asked[0]!)
  assertEquals(url.searchParams.get('q')!.length, MAX_QUERY)
  assertEquals(url.searchParams.get('page'), '1')
  await handler(post({ q: 'cats', page: -4 }))
  url = new URL(asked[1]!)
  assertEquals(url.searchParams.get('page'), '1')
  await handler(post({ q: 'cats', page: 2.9 }))
  url = new URL(asked[2]!)
  assertEquals(url.searchParams.get('page'), '2')
  await handler(post({ q: 42, page: '3' }))
  url = new URL(asked[3]!)
  assertEquals(url.pathname.endsWith('/gifs/trending'), true)
  assertEquals(url.searchParams.get('page'), '1')
  await handler(post({ q: 'cats', page: 99999 }))
  url = new URL(asked[4]!)
  assertEquals(url.searchParams.get('page'), String(MAX_PAGE))
})

Deno.test('with no words the feed decides: its search words, or trending', async () => {
  const { handler, asked } = fake()
  for (const [feed, words] of Object.entries(FEEDS)) {
    await handler(post({ q: '', feed }))
    const url = new URL(asked[asked.length - 1]!)
    if (words === null) {
      assertEquals(url.pathname.endsWith('/gifs/trending'), true, `feed ${feed}`)
      assertEquals(url.searchParams.has('q'), false)
    } else {
      assertEquals(url.pathname.endsWith('/gifs/search'), true, `feed ${feed}`)
      assertEquals(url.searchParams.get('q'), words, `feed ${feed}`)
    }
  }
  for (const feed of ['unknown-feed', '', null, 7, 'toString', '__proto__', 'constructor']) {
    await handler(post({ feed }))
    const url = new URL(asked[asked.length - 1]!)
    assertEquals(url.pathname.endsWith('/gifs/trending'), true, `feed ${feed}`)
  }
  // Words beat the feed.
  await handler(post({ q: 'cats', feed: 'lesen' }))
  assertEquals(new URL(asked[asked.length - 1]!).searchParams.get('q'), 'cats')
})

Deno.test('the locale is KLIPY\'s country code: en is us, another valid code passes, the rest is de', async () => {
  const { handler, asked } = fake()
  for (const [given, want] of [['en', 'us'], ['de', 'de'], ['fr', 'fr'], ['EN', 'us'], ['english', 'de'], ['', 'de'], [null, 'de'], [7, 'de']] as const) {
    await handler(post({ q: 'cats', locale: given }))
    assertEquals(new URL(asked[asked.length - 1]!).searchParams.get('locale'), want, `locale ${given}`)
  }
})

Deno.test('upstreamUrl builds the address the handler asks', () => {
  const url = new URL(upstreamUrl('key with spaces', 'a b', 2, 'us'))
  assertEquals(url.pathname, '/api/v1/key%20with%20spaces/gifs/search')
  assertEquals(url.searchParams.get('q'), 'a b')
  assertStringIncludes(upstreamUrl('k', null, 1, 'de'), '/gifs/trending?')
})
