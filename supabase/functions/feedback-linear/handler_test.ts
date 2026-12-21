import { assertEquals, assertStringIncludes, assert } from '@std/assert'
import { createHandler } from './handler.ts'
import {
  buildDescription,
  createLinearClient,
  DEFAULT_TEAM_ID,
  issueTitle,
  LinearFailure,
  runOnce,
  type FeedbackForIssue,
  type LinearIssue,
} from './linear.ts'

const request = (headers: Record<string, string> = {}, method = 'POST') =>
  new Request('http://local/feedback-linear', { method, headers })

const okResult = { claimed: 1, sent: 1, retried: 0, failed: 0 }
const feedbackId = '11111111-2222-3333-4444-555555555555'
const bodyText = 'The sheet will not close on my phone.\nWith `ticks` and @someone and <tag>.'

const sample: FeedbackForIssue = {
  feedback_id: feedbackId,
  kind: 'bug',
  body: bodyText,
  context: {
    appVersion: '1.63.0+abc',
    route: '/profile',
    platform: 'iPhone',
    screen: '390×844@3',
    // An unknown key (and any identity) must never reach Linear.
    email: 'ada@example.test',
    nested: { secret: 'nope' },
  },
  created_at: '2026-12-23T10:00:00.000Z',
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

const teamData = {
  team: {
    id: DEFAULT_TEAM_ID,
    states: { nodes: [{ id: 'triage-state', name: 'Triage', type: 'triage' }, { id: 'backlog', name: 'Backlog', type: 'backlog' }] },
    labels: {
      nodes: [
        { id: 'label-source', name: 'source:contact' },
        { id: 'label-bug', name: 'kind:bug' },
        { id: 'label-feature', name: 'kind:feature' },
        { id: 'label-feedback', name: 'kind:feedback' },
      ],
    },
  },
}

type Recorded = { query: string; variables: Record<string, unknown>; authorization: string | null }

function fakeFetch(handler: (call: Recorded, index: number) => Response | Promise<Response>) {
  const calls: Recorded[] = []
  const fetchImpl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    assertEquals(url, 'https://linear.test/graphql')
    const payload = JSON.parse(String(init?.body ?? '{}')) as { query?: string; variables?: Record<string, unknown> }
    const headers = new Headers(init?.headers)
    const call: Recorded = { query: payload.query ?? '', variables: payload.variables ?? {}, authorization: headers.get('authorization') }
    calls.push(call)
    return await handler(call, calls.length - 1)
  }
  return { fetchImpl: fetchImpl as typeof fetch, calls }
}

// ---------------------------------------------------------------------------- HTTP handler

Deno.test('only a POST with the token and the Linear key is let in', async () => {
  const handler = createHandler({ token: 'secret', apiKey: 'lin_api_test', run: () => Promise.resolve(okResult) })
  assertEquals((await handler(request({}, 'GET'))).status, 405)
  assertEquals((await handler(request())).status, 401)
  assertEquals((await handler(request({ authorization: 'Bearer nope' }))).status, 401)
  const ok = await handler(request({ authorization: 'Bearer secret' }))
  assertEquals(ok.status, 200)
  assertEquals(await ok.json(), { state: 'ran', claimed: 1, sent: 1, retried: 0, failed: 0 })
})

Deno.test('a run with nothing to do says idle', async () => {
  const handler = createHandler({ token: 'secret', apiKey: 'lin_api_test', run: () => Promise.resolve({ claimed: 0, sent: 0, retried: 0, failed: 0 }) })
  const answer = await handler(request({ authorization: 'bearer secret' }))
  assertEquals(await answer.json(), { state: 'idle', claimed: 0, sent: 0, retried: 0, failed: 0 })
})

Deno.test('missing secrets answer 503 and name what is missing', async () => {
  const run = () => Promise.resolve(okResult)
  const noToken = createHandler({ token: null, apiKey: 'lin_api_test', run })
  const a = await noToken(request({ authorization: 'Bearer anything' }))
  assertEquals(a.status, 503)
  assertEquals(await a.json(), { error: 'not_configured', missing: ['FEEDBACK_LINEAR_TOKEN'] })

  const noKey = createHandler({ token: 'secret', apiKey: null, run })
  const b = await noKey(request({ authorization: 'Bearer secret' }))
  assertEquals(b.status, 503)
  assertEquals(await b.json(), { error: 'not_configured', missing: ['LINEAR_API_KEY'] })

  const neither = createHandler({ token: null, apiKey: null, run })
  const c = await neither(request({ authorization: 'Bearer secret' }))
  assertEquals(c.status, 503)
  assertEquals(await c.json(), { error: 'not_configured', missing: ['FEEDBACK_LINEAR_TOKEN', 'LINEAR_API_KEY'] })
})

Deno.test('a failed run is a 500 that says nothing of why', async () => {
  const logged: string[] = []
  const handler = createHandler({
    token: 'secret',
    apiKey: 'lin_api_test',
    run: () => Promise.reject(new Error('database: down')),
    log: (message) => logged.push(message),
  })
  const answer = await handler(request({ authorization: 'Bearer secret' }))
  assertEquals(answer.status, 500)
  assertEquals(await answer.json(), { error: 'failed' })
  assertEquals(logged, ['feedback-linear failed: database: down'])
})

// ---------------------------------------------------------------------------- mapping

Deno.test('issue title is deterministic and ≤ 70 characters of the first line', () => {
  assertEquals(issueTitle('bug', 'First line\nsecond line'), '[contact/bug] First line')
  const long = issueTitle('feature', `${'a'.repeat(200)}\nnext`)
  assert(long.startsWith('[contact/feature] '))
  assertEquals([...long.slice('[contact/feature] '.length)].length, 70)
  assertEquals(issueTitle('other', '   '), '[contact/other] other')
  assert(!issueTitle('bug', 'hello @team').includes('@team'))
})

Deno.test('description fences untrusted text, neutralises mentions, keeps known context only and no identity', () => {
  const description = buildDescription(sample)
  assertStringIncludes(description, `<!-- feedback:${feedbackId} -->`)
  assertStringIncludes(description, '**Kind:** bug')
  assertStringIncludes(description, `\`${feedbackId}\``)
  assertStringIncludes(description, '```\nThe sheet will not close')
  // Backticks in the member's text force a longer fence.
  const ticked = buildDescription({ ...sample, body: 'before ````` after' })
  assertStringIncludes(ticked, '``````\nbefore ````` after\n``````')
  // No literal mention survives.
  assert(!description.includes('@someone'))
  assertStringIncludes(description, 'appVersion: 1.63.0+abc')
  assertStringIncludes(description, 'route: /profile')
  assert(!description.includes('ada@example.test'))
  assert(!description.includes('nested'))
  assert(!description.includes('member_id'))
})

Deno.test('issueCreate maps team ENG, Triage state, source and kind labels, priority none and no assignee', async () => {
  const { fetchImpl, calls } = fakeFetch((call, index) => {
    if (index === 0) return json(200, { data: teamData })
    assertEquals(call.query.includes('issueCreate'), true)
    return json(200, { data: { issueCreate: { success: true, issue: { id: 'issue-1', identifier: 'ENG-123', url: 'https://linear.app/betterreads/issue/ENG-123' } } } })
  })
  const client = createLinearClient({ apiKey: 'lin_api_test', baseUrl: 'https://linear.test/graphql', fetch: fetchImpl })
  const issue = await client.createIssue(sample)
  assertEquals(issue, { id: 'issue-1', identifier: 'ENG-123', url: 'https://linear.app/betterreads/issue/ENG-123' })
  assertEquals(calls.length, 2)
  assertEquals(calls[0]!.authorization, 'lin_api_test')
  assertEquals(calls[0]!.variables, { teamId: DEFAULT_TEAM_ID })
  const input = calls[1]!.variables.input as Record<string, unknown>
  assertEquals(input.teamId, DEFAULT_TEAM_ID)
  assertEquals(input.stateId, 'triage-state')
  assertEquals(input.labelIds, ['label-source', 'label-bug'])
  assertEquals(input.priority, 0)
  assertEquals(input.assigneeId, undefined)
  assertEquals(input.title, '[contact/bug] The sheet will not close on my phone.')
  const description = String(input.description)
  assertStringIncludes(description, `feedback:${feedbackId}`)
  assert(!description.includes('ada@example.test'))
  assert(!description.includes('@someone'))
})

Deno.test('feature and other map to kind:feature and kind:feedback labels', async () => {
  for (const [kind, labelId] of [['feature', 'label-feature'], ['other', 'label-feedback']] as const) {
    const { fetchImpl, calls } = fakeFetch((_, index) =>
      index === 0
        ? json(200, { data: teamData })
        : json(200, { data: { issueCreate: { success: true, issue: { id: 'i', identifier: 'ENG-1', url: 'https://linear.app/x' } } } }),
    )
    const client = createLinearClient({ apiKey: 'k', baseUrl: 'https://linear.test/graphql', fetch: fetchImpl })
    await client.createIssue({ ...sample, kind })
    assertEquals((calls[1]!.variables.input as { labelIds: string[] }).labelIds, ['label-source', labelId])
  }
})

// ---------------------------------------------------------------------------- failures and retries

Deno.test('429 honours Retry-After, leaves the row pending and stops the batch', async () => {
  const { fetchImpl } = fakeFetch((_, index) => {
    if (index === 0) return json(200, { data: teamData })
    return json(429, { errors: [{ extensions: { code: 'RATELIMITED' } }] }, { 'retry-after': '120' })
  })
  const client = createLinearClient({ apiKey: 'k', baseUrl: 'https://linear.test/graphql', fetch: fetchImpl })
  const calls: string[] = []
  const logs: string[] = []
  const result = await runOnce({
    claim: () => Promise.resolve([{ ...sample, attempts: 1 }, { ...sample, feedback_id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', attempts: 1 }]),
    linear: client,
    done: () => { calls.push('done'); return Promise.resolve() },
    retry: (_id, error, delay) => { calls.push(`retry:${error}:${delay}`); return Promise.resolve() },
    fail: (_id, error) => { calls.push(`fail:${error}`); return Promise.resolve() },
    ambiguous: (_id, error) => { calls.push(`ambiguous:${error}`); return Promise.resolve() },
    log: (message) => logs.push(message),
  })
  assertEquals(result, { claimed: 2, sent: 0, retried: 1, failed: 0 })
  assertEquals(calls, ['retry:rate_limited:120'])
  assert(logs.every((line) => !line.includes('sheet will not close')))
  assertStringIncludes(logs.join('\n'), '11111111 retry rate_limited 120s')
})

Deno.test('5xx searches the feedback marker before deciding and records a found issue as sent', async () => {
  const { fetchImpl, calls } = fakeFetch((call, index) => {
    if (index === 0) return json(200, { data: teamData })
    if (index === 1) return json(502, {})
    assertEquals(call.query.includes('searchIssues'), true)
    return json(200, {
      data: {
        searchIssues: {
          nodes: [
            {
              id: 'issue-found',
              identifier: 'ENG-77',
              url: 'https://linear.app/betterreads/issue/ENG-77',
              title: issueTitle(sample.kind, sample.body),
              description: `<!-- feedback:${feedbackId} -->\n...`,
            },
          ],
        },
      },
    })
  })
  const client = createLinearClient({ apiKey: 'k', baseUrl: 'https://linear.test/graphql', fetch: fetchImpl })
  const events: string[] = []
  const result = await runOnce({
    claim: () => Promise.resolve([{ ...sample, attempts: 2 }]),
    linear: client,
    done: (_id, issue: LinearIssue) => { events.push(`done:${issue.identifier}`); return Promise.resolve() },
    retry: (_id, error) => { events.push(`retry:${error}`); return Promise.resolve() },
    fail: (_id, error) => { events.push(`fail:${error}`); return Promise.resolve() },
    ambiguous: (_id, error) => { events.push(`ambiguous:${error}`); return Promise.resolve() },
  })
  assertEquals(result, { claimed: 1, sent: 1, retried: 0, failed: 0 })
  assertEquals(events, ['done:ENG-77'])
  assertEquals(calls[2]!.variables.term, `feedback:${feedbackId}`)
})

Deno.test('5xx with no matching issue retries with backoff and does not re-create', async () => {
  const { fetchImpl, calls } = fakeFetch((call, index) => {
    if (index === 0) return json(200, { data: teamData })
    if (index === 1) return json(500, {})
    if (call.query.includes('searchIssues')) return json(200, { data: { searchIssues: { nodes: [] } } })
    throw new Error('unexpected create')
  })
  const client = createLinearClient({ apiKey: 'k', baseUrl: 'https://linear.test/graphql', fetch: fetchImpl })
  const events: string[] = []
  const result = await runOnce({
    claim: () => Promise.resolve([{ ...sample, attempts: 1 }]),
    linear: client,
    done: () => { events.push('done'); return Promise.resolve() },
    retry: (_id, error, delay) => { events.push(`retry:${error}:${delay}`); return Promise.resolve() },
    fail: (_id, error) => { events.push(`fail:${error}`); return Promise.resolve() },
    ambiguous: (_id, error) => { events.push(`ambiguous:${error}`); return Promise.resolve() },
  })
  assertEquals(result, { claimed: 1, sent: 0, retried: 1, failed: 0 })
  assertEquals(events, ['retry:http_500:60'])
  assertEquals(calls.filter((call) => call.query.includes('issueCreate')).length, 1)
})

Deno.test('timeout is ambiguous: search failure parks the row as unverified instead of duplicating', async () => {
  const { fetchImpl } = fakeFetch((call, index) => {
    if (index === 0) return json(200, { data: teamData })
    if (index === 1) throw Object.assign(new Error('aborted'), { name: 'AbortError' })
    if (call.query.includes('searchIssues')) return json(503, {})
    throw new Error('unexpected')
  })
  const client = createLinearClient({ apiKey: 'k', baseUrl: 'https://linear.test/graphql', fetch: fetchImpl })
  const events: string[] = []
  const result = await runOnce({
    claim: () => Promise.resolve([{ ...sample, attempts: 3 }]),
    linear: client,
    done: () => { events.push('done'); return Promise.resolve() },
    retry: (_id, error) => { events.push(`retry:${error}`); return Promise.resolve() },
    fail: (_id, error) => { events.push(`fail:${error}`); return Promise.resolve() },
    ambiguous: (_id, error) => { events.push(`ambiguous:${error}`); return Promise.resolve() },
  })
  assertEquals(result, { claimed: 1, sent: 0, retried: 0, failed: 1 })
  assertEquals(events, ['ambiguous:http_503'])
})

Deno.test('a failed create with a failed marker search never calls issueCreate twice', async () => {
  let creates = 0
  const result = await runOnce({
    claim: () => Promise.resolve([{ ...sample, attempts: 1 }]),
    linear: {
      createIssue: () => {
        creates++
        return Promise.reject(new LinearFailure('ambiguous', 'network', 'linear request failed'))
      },
      searchIssue: () => Promise.reject(new LinearFailure('rate_limited', 'rate_limited', 'linear rate limited')),
    },
    done: () => Promise.resolve(),
    retry: () => Promise.resolve(),
    fail: () => Promise.resolve(),
    ambiguous: () => Promise.resolve(),
  })
  assertEquals(creates, 1)
  assertEquals(result.failed, 1)
})

Deno.test('logs carry the short feedback id only: no member text, context or email', async () => {
  const logs: string[] = []
  await runOnce({
    claim: () => Promise.resolve([{ ...sample, attempts: 1 }]),
    linear: {
      createIssue: () => Promise.resolve({ id: 'i', identifier: 'ENG-9', url: 'https://linear.app/x' }),
      searchIssue: () => Promise.resolve(null),
    },
    done: () => Promise.resolve(),
    retry: () => Promise.resolve(),
    fail: () => Promise.resolve(),
    ambiguous: () => Promise.resolve(),
    log: (message) => logs.push(message),
  })
  const all = logs.join('\n')
  assertStringIncludes(all, '11111111 sent ENG-9')
  for (const forbidden of ['The sheet will not close', 'ada@example.test', 'appVersion', 'iPhone', 'ticks']) {
    assertEquals(all.includes(forbidden), false, `log must not contain ${forbidden}`)
  }
})
