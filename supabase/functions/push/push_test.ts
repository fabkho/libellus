import { assert, assertEquals } from '@std/assert'
import { createHandler } from './handler.ts'
import { defaultPath, displayNameOf, endpointAllowed, messageFor, safePath, threadOf, type Delivery, type Subscription } from './payload.ts'
import { createPush, type PushStore } from './push.ts'

const decoder = new TextDecoder()

const SUB = (id: string, locale: string): Subscription => ({
  id,
  endpoint: `https://fcm.googleapis.com/fcm/send/${id}`,
  p256dh: 'B'.repeat(87),
  auth: 'a'.repeat(22),
  locale,
})

const EVENT = (over: Partial<Delivery> = {}): Delivery => ({
  id: 'e1',
  kind: 'like',
  member_id: 'member-secret-id',
  subject_id: 'session-1',
  subject_date: null,
  wanted: true,
  actor_first_name: 'Bea Smith',
  url: '/friends',
  subscriptions: [SUB('phone-en', 'en'), SUB('phone-de', 'de')],
  ...over,
})

function world(delivery: Delivery | null = EVENT(), claim: string | null = 'tok-1') {
  const calls = {
    claims: [] as string[],
    deliveries: [] as string[],
    releases: [] as { id: string; token: string; gone: string[] }[],
    delivered: [] as { id: string; token: string; error: string | null; gone: string[] }[],
  }
  const store: PushStore = {
    claim: (id) => {
      calls.claims.push(id)
      return Promise.resolve(claim)
    },
    delivery: (id) => {
      calls.deliveries.push(id)
      return Promise.resolve(delivery)
    },
    release: (id, token, gone) => {
      calls.releases.push({ id, token, gone })
      return Promise.resolve()
    },
    delivered: (id, token, error, gone) => {
      calls.delivered.push({ id, token, error, gone })
      return Promise.resolve()
    },
  }
  return { calls, store }
}

Deno.test('copy: every kind in English and German, full display name and no book or note text', () => {
  const cases: Array<[Delivery['kind'], string, string, string]> = [
    ['follow_request', 'New follow request', 'Neue Anfrage', 'wants to follow you'],
    ['follow_accepted', 'Follow request accepted', 'Anfrage angenommen', 'accepted your follow request'],
    ['like', 'New like', 'Neues Like', 'liked your finished book'],
    ['note_reply', 'New reply', 'Neue Antwort', 'replied to your note'],
    ['buddy_invite', 'Buddy read invitation', 'Einladung zum Buddy-Read', 'invited you to a buddy read'],
    ['buddy_reply', 'New reply in your buddy read', 'Neue Antwort im Buddy-Read', 'replied to you in a buddy read'],
  ] as const
  for (const [kind, enTitle, deTitle, enBody] of cases) {
    const en = messageFor(EVENT({ kind, actor_first_name: 'Bea Smith', url: null }), 'en')
    const de = messageFor(EVENT({ kind, actor_first_name: 'Bea Smith', url: null }), 'de')
    assertEquals(en.title, enTitle)
    assertEquals(de.title, deTitle)
    assertEquals(en.body, `Bea Smith ${enBody}.`)
    assert(de.body.startsWith('Bea Smith '), 'the German copy carries the full display name too')
    assert(!JSON.stringify([en, de]).includes('member-secret-id'), 'never the member id')
    assertEquals(en.lang, 'en')
    assertEquals(de.lang, 'de')
    assertEquals(en.url, defaultPath(kind))
  }
  const goalEn = messageFor(EVENT({ kind: 'reading_goal', actor_first_name: null, url: '/' }), 'en')
  const goalDe = messageFor(EVENT({ kind: 'reading_goal', actor_first_name: null, url: '/' }), 'de')
  assertEquals(goalEn, { kind: 'reading_goal', title: 'Time to read', body: 'Your reading goal for today is still open — read a few pages?', url: '/', tag: 'reading-goal', lang: 'en' })
  assertEquals(goalDe.title, 'Zeit zum Lesen')
  assertEquals(messageFor(EVENT({ kind: 'like', actor_first_name: null }), 'fr').lang, 'en', 'unknown locale falls back to English')
  assertEquals(messageFor(EVENT({ kind: 'like', actor_first_name: 'Bea Smith' }), 'en').body, 'Bea Smith liked your finished book.', 'the full display name is used')
  assertEquals(messageFor(EVENT({ kind: 'like', actor_first_name: 'Mr. Wasgehtsiedasan' }), 'en').body, 'Mr. Wasgehtsiedasan liked your finished book.')
  assertEquals(messageFor(EVENT({ kind: 'like', actor_first_name: 'Mr. Wasgehtsiedasan' }), 'de').body, 'Mr. Wasgehtsiedasan gefällt dein beendetes Buch.')
  assertEquals(displayNameOf('  Bea   Smith '), 'Bea Smith')
  assertEquals(displayNameOf('Mr.\n\tWasgehtsiedasan'), 'Mr. Wasgehtsiedasan')
  assertEquals(displayNameOf('   '), '')
  assertEquals(displayNameOf(null), '')
  assertEquals(displayNameOf('a'.repeat(120)).length, 80)
  assertEquals(displayNameOf('x'.repeat(79) + ' y'), 'x'.repeat(79))
})

Deno.test('paths, tags and endpoints: own paths only, one thread per object, push services only', () => {
  assertEquals(safePath('/friends'), '/friends')
  assertEquals(safePath('https://evil.example/phish'), '/')
  assertEquals(safePath('//evil.example/x'), '/')
  assertEquals(safePath('/ok\\evil'), '/')
  assertEquals(safePath('/x'.repeat(300)).length, 200)
  const like = messageFor(EVENT({ kind: 'like', subject_id: 's1', url: '/friends' }), 'en')
  assertEquals(like.tag, 'like:s1')
  assertEquals(messageFor(EVENT({ kind: 'reading_goal', subject_date: '2026-06-15', url: '/' }), 'en').tag, 'reading-goal:2026-06-15')
  assertEquals(messageFor(EVENT({ kind: 'note_reply', url: '/notes/bookid/2' }), 'en').tag, 'note:/notes/bookid/2')
  assertEquals(threadOf('buddy_reply', '/together/123e4567-e89b-12d3-a456-426614174000/room'), 'buddy:123e4567-e89b-12d3-a456-426614174000')
  assert(endpointAllowed('https://fcm.googleapis.com/fcm/send/abc'))
  assert(endpointAllowed('https://web.push.apple.com/abc'))
  assert(endpointAllowed('https://updates.push.services.mozilla.com/wpush/abc'))
  assert(!endpointAllowed('https://evil.example/push'))
  assert(!endpointAllowed('http://fcm.googleapis.com/fcm/send/abc'))
})

Deno.test('one event: fan-out in each subscription language with the right TTL and urgency', async () => {
  const { calls, store } = world()
  const sent: Array<{ endpoint: string; message: Record<string, unknown>; ttl: number; urgency: string }> = []
  const push = createPush({
    store,
    send: (target, payload, options) => {
      sent.push({ endpoint: target.endpoint, message: JSON.parse(decoder.decode(payload)), ttl: options.ttl, urgency: options.urgency })
      return Promise.resolve({ status: 201 })
    },
    log: () => {},
  })
  const result = await push.deliver('e1')
  assertEquals(result, { event_id: 'e1', state: 'sent', sent: 2, gone: 0, refused: 0, later: 0, skipped: 0 })
  assertEquals(sent.map((one) => one.message.lang).sort(), ['de', 'en'])
  assertEquals(sent[0]!.message.title, 'New like')
  assertEquals(sent[1]!.message.title, 'Neues Like')
  assertEquals(sent[0]!.ttl, 86400)
  assertEquals(sent[0]!.urgency, 'high')
  assertEquals(calls.delivered, [{ id: 'e1', token: 'tok-1', error: null, gone: [] }])
  assertEquals(calls.releases, [])
})

Deno.test('goal events use the delivery TTL capped at two hours, with normal urgency', async () => {
  for (const [given, expected] of [[undefined, 7200], [300, 300], [99999, 7200], [1, 60]] as const) {
    const { store } = world(EVENT({ kind: 'reading_goal', actor_first_name: null, url: '/', subject_date: '2026-06-15', ttl_seconds: given ?? null, subscriptions: [SUB('phone', 'de')] }))
    let ttl = 0
    let urgency = ''
    const push = createPush({
      store,
      send: (_target, _payload, options) => {
        ttl = options.ttl
        urgency = options.urgency
        return Promise.resolve({ status: 201 })
      },
      log: () => {},
    })
    await push.deliver('e1')
    assertEquals(ttl, expected)
    assertEquals(urgency, 'normal')
  }
})

Deno.test('404/410 devices are pruned and reported; only gone devices mark the event gone', async () => {
  const { calls, store } = world(EVENT({ subscriptions: [SUB('gone', 'en'), SUB('gone2', 'de')] }))
  const push = createPush({
    store,
    send: (_target) => Promise.resolve({ status: 410 }),
    log: () => {},
  })
  const result = await push.deliver('e1')
  assertEquals(result, { event_id: 'e1', state: 'gone', sent: 0, gone: 2, refused: 0, later: 0, skipped: 0 })
  assertEquals(calls.delivered, [{ id: 'e1', token: 'tok-1', error: 'gone', gone: ['gone', 'gone2'] }])
})

Deno.test('one reached device is sent; gone devices are still pruned, transient ones do not undo the send', async () => {
  const { calls, store } = world(EVENT({ subscriptions: [SUB('ok', 'en'), SUB('gone', 'de'), SUB('later', 'en')] }))
  const status: Record<string, number> = { ok: 201, gone: 404, later: 500 }
  const push = createPush({
    store,
    send: (target) => Promise.resolve({ status: status[target.endpoint.split('/').pop()!]! }),
    log: () => {},
  })
  const result = await push.deliver('e1')
  assertEquals(result, { event_id: 'e1', state: 'sent', sent: 1, gone: 1, refused: 0, later: 1, skipped: 0 })
  assertEquals(calls.delivered, [{ id: 'e1', token: 'tok-1', error: null, gone: ['gone'] }])
})

Deno.test('transient failures release the event for the minute sweep; a refusal records and stops', async () => {
  const transientWorld = world(EVENT({ subscriptions: [SUB('later', 'en')] }))
  const transient = createPush({
    store: transientWorld.store,
    send: () => Promise.resolve({ status: 429 }),
    log: () => {},
  })
  assertEquals(await transient.deliver('e1'), { event_id: 'e1', state: 'retry', sent: 0, gone: 0, refused: 0, later: 1, skipped: 0 })
  assertEquals(transientWorld.calls.releases, [{ id: 'e1', token: 'tok-1', gone: [] }])
  assertEquals(transientWorld.calls.delivered, [])

  const refusedWorld = world(EVENT({ subscriptions: [SUB('bad', 'en')] }))
  const refused = createPush({
    store: refusedWorld.store,
    send: () => Promise.resolve({ status: 403 }),
    log: () => {},
  })
  assertEquals(await refused.deliver('e1'), { event_id: 'e1', state: 'refused', sent: 0, gone: 0, refused: 1, later: 0, skipped: 0 })
  assertEquals(refusedWorld.calls.delivered, [{ id: 'e1', token: 'tok-1', error: 'refused', gone: [] }])
})

Deno.test('malformed subscriptions are pruned; push-service 401/403 refusals stay refused', async () => {
  const malformed = world(EVENT({ subscriptions: [SUB('broken', 'en')] }))
  const invalid = createPush({
    store: malformed.store,
    send: () => Promise.resolve({ status: 400, error: 'subscription_invalid' }),
    log: () => {},
  })
  assertEquals(await invalid.deliver('e1'), { event_id: 'e1', state: 'gone', sent: 0, gone: 1, refused: 0, later: 0, skipped: 0 })
  assertEquals(malformed.calls.delivered, [{ id: 'e1', token: 'tok-1', error: 'gone', gone: ['broken'] }])

  const forbidden = world(EVENT({ subscriptions: [SUB('denied', 'en')] }))
  const refused = createPush({
    store: forbidden.store,
    send: () => Promise.resolve({ status: 401 }),
    log: () => {},
  })
  assertEquals(await refused.deliver('e1'), { event_id: 'e1', state: 'refused', sent: 0, gone: 0, refused: 1, later: 0, skipped: 0 })
  assertEquals(forbidden.calls.delivered, [{ id: 'e1', token: 'tok-1', error: 'refused', gone: [] }])
})

Deno.test('unwanted, empty or already claimed events are skipped and stopped; a bad host is never sent to', async () => {
  const claimed = world(EVENT(), null)
  const notClaimed = createPush({ store: claimed.store, send: () => Promise.resolve({ status: 201 }), log: () => {} })
  assertEquals((await notClaimed.deliver('e1')).state, 'skipped')
  assertEquals(claimed.calls.delivered, [])

  const unwanted = world(EVENT({ wanted: false }))
  const noWanted = createPush({ store: unwanted.store, send: () => Promise.resolve({ status: 201 }), log: () => {} })
  assertEquals(await noWanted.deliver('e1'), { event_id: 'e1', state: 'skipped', sent: 0, gone: 0, refused: 0, later: 0, skipped: 1 })
  assertEquals(unwanted.calls.delivered, [{ id: 'e1', token: 'tok-1', error: 'not_wanted', gone: [] }])

  const empty = world(EVENT({ subscriptions: [] }))
  const noSubs = createPush({ store: empty.store, send: () => Promise.resolve({ status: 201 }), log: () => {} })
  assertEquals((await noSubs.deliver('e1')).skipped, 1)
  assertEquals(empty.calls.delivered, [{ id: 'e1', token: 'tok-1', error: 'no_subscriptions', gone: [] }])

  const badHost = world(EVENT({ subscriptions: [{ ...SUB('x', 'en'), endpoint: 'https://evil.example/push' }] }))
  let asked = false
  const noEvil = createPush({
    store: badHost.store,
    send: () => {
      asked = true
      return Promise.resolve({ status: 201 })
    },
    log: () => {},
  })
  assertEquals(await noEvil.deliver('e1'), { event_id: 'e1', state: 'gone', sent: 0, gone: 1, refused: 0, later: 0, skipped: 0 })
  assertEquals(badHost.calls.delivered, [{ id: 'e1', token: 'tok-1', error: 'gone', gone: ['x'] }])
  assertEquals(asked, false)
})

Deno.test('logs: event id, kind and counts only; never secrets, endpoints, names, titles, bodies or member ids', async () => {
  const { store } = world(EVENT({ subscriptions: [SUB('phone', 'en')] }))
  const lines: string[] = []
  const push = createPush({ store, send: () => Promise.resolve({ status: 201 }), log: (line) => lines.push(line) })
  await push.deliver('11111111-1111-4111-8111-111111111111')
  const all = lines.join('\n')
  assert(all.includes('like'))
  assert(all.includes('11111111-1111-4111-8111-111111111111'))
  for (const secret of ['Bea', 'New like', 'liked your finished book', 'member-secret-id', 'fcm.googleapis.com', 'phone-en', 'a'.repeat(22)]) {
    assert(!all.includes(secret), `log must not contain ${secret}`)
  }
})

function request(body: unknown, headers: Record<string, string> = {}, method = 'POST'): Request {
  return new Request('https://functions.example/push', {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: method === 'GET' ? undefined : JSON.stringify(body),
  })
}

const RESULT = { event_id: '11111111-1111-4111-8111-111111111111', state: 'sent' as const, sent: 2, gone: 0, refused: 0, later: 0, skipped: 0 }

Deno.test('handler: secret checked in constant time style; missing or wrong secret and GET are refused', async () => {
  const delivered: string[] = []
  const handler = createHandler({
    secret: 's'.repeat(40),
    configured: true,
    deliver: (id) => {
      delivered.push(id)
      return Promise.resolve(RESULT)
    },
    log: () => {},
  })
  assertEquals((await handler(request({ event_id: RESULT.event_id }))).status, 401)
  assertEquals((await handler(request({ event_id: RESULT.event_id }, { 'x-push-secret': 'wrong' }))).status, 401)
  assertEquals((await handler(request(null, { 'x-push-secret': 's'.repeat(40) }, 'GET'))).status, 405)
  assertEquals(delivered, [])
})

Deno.test('handler: single event, bearer secret, batch, off, invalid ids and zero configured', async () => {
  const delivered: string[] = []
  let called = 0
  const handler = createHandler({
    secret: 'shh',
    configured: true,
    deliver: (id) => {
      delivered.push(id)
      called++
      return Promise.resolve({ ...RESULT, event_id: id })
    },
    log: () => {},
  })
  const headers = { 'x-push-secret': 'shh' }
  const single = await handler(request({ event_id: RESULT.event_id }, headers))
  assertEquals(single.status, 200)
  assertEquals(await single.json(), { state: 'sent', sent: 2, gone: 0, refused: 0, later: 0, skipped: 0 })

  const bearer = await handler(request({ event_id: RESULT.event_id }, { authorization: 'Bearer shh' }))
  assertEquals(bearer.status, 200)

  const batch = await handler(request({ event_ids: [RESULT.event_id, '22222222-2222-4222-8222-222222222222'] }, headers))
  assertEquals(await batch.json(), {
    state: 'batch',
    results: [
      { ...RESULT, event_id: RESULT.event_id },
      { ...RESULT, event_id: '22222222-2222-4222-8222-222222222222' },
    ],
    sent: 4,
    gone: 0,
    refused: 0,
    later: 0,
    skipped: 0,
  })
  assertEquals(called, 4)

  assertEquals((await handler(request({ event_id: 'not-a-uuid' }, headers))).status, 400)
  assertEquals((await handler(request({ event_ids: ['not-a-uuid'] }, headers))).status, 400)
  assertEquals((await handler(request({}, headers))).status, 400)

  const off = createHandler({ secret: 'shh', configured: false, deliver: () => Promise.reject(new Error('must not claim')), log: () => {} })
  const offAnswer = await off(request({ event_id: RESULT.event_id }, headers))
  assertEquals(await offAnswer.json(), { state: 'off' })

  const noSecret = createHandler({ secret: null, configured: true, deliver: () => Promise.reject(new Error('must not run')), log: () => {} })
  assertEquals((await noSecret(request({ event_id: RESULT.event_id }, headers))).status, 401)
})

Deno.test('handler: a delivery failure is 500 for one event and per-event skipped in a batch', async () => {
  const failing = createHandler({
    secret: 'shh',
    configured: true,
    deliver: () => Promise.reject(new Error('database down')),
    log: () => {},
  })
  const one = await failing(request({ event_id: RESULT.event_id }, { 'x-push-secret': 'shh' }))
  assertEquals(one.status, 500)

  const two = await failing(request({ event_ids: [RESULT.event_id, '22222222-2222-4222-8222-222222222222'] }, { 'x-push-secret': 'shh' }))
  const body = await two.json() as { results: Array<{ state: string; skipped: number }> }
  assertEquals(two.status, 200)
  assertEquals(body.results.length, 2)
  assertEquals(body.results[0]!.state, 'skipped')
})
