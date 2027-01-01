/**
 * HTTP side of the `push` Edge Function: shared-secret check, event id parsing, single or batched delivery.
 *
 * Called by the database (pg_net, `private.push_kick` / `private.push_events_resend`) with the shared secret in
 * `x-push-secret` (or as a bearer token) and `{"event_id": "<uuid>"}` or `{"event_ids": ["<uuid>", ...]}`.
 * `verify_jwt` is off (supabase/config.toml); the secret is the check. Missing VAPID secrets answer `{state:"off"}`
 * without claiming, so setting them later still sends events within the retry window.
 */
import { sameSecret } from '../_shared/caller.ts'
import type { EventResult } from './push.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_BATCH = 100

export type HandlerDeps = {
  /** Expected PUSH_WEBHOOK_SECRET; empty means nobody is authorized. */
  secret: string | null
  /** True when the VAPID key pair/subject are configured; false answers off without claiming. */
  configured: boolean
  deliver: (eventId: string) => Promise<EventResult>
  log?: (line: string) => void
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function presentedSecret(request: Request): string {
  const header = request.headers.get('x-push-secret')?.trim()
  if (header) return header
  return request.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim() ?? ''
}

export function createHandler(deps: HandlerDeps): (request: Request) => Promise<Response> {
  const log = deps.log ?? ((line: string) => console.log(line))
  return async (request) => {
    if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' })
    const expected = deps.secret?.trim() ?? ''
    const given = presentedSecret(request)
    if (!expected || !given || !(await sameSecret(given, expected))) return json(401, { error: 'unauthorized' })

    let body: unknown = null
    try {
      body = await request.json()
    } catch {
      body = null
    }
    const data = (body && typeof body === 'object' ? body : {}) as { event_id?: unknown; event_ids?: unknown }
    let eventIds: string[]
    let single = false
    if (data.event_id !== undefined && data.event_ids === undefined) {
      if (typeof data.event_id !== 'string' || !UUID.test(data.event_id)) return json(400, { error: 'event_invalid' })
      eventIds = [data.event_id]
      single = true
    } else if (Array.isArray(data.event_ids)) {
      const list = data.event_ids.filter((value): value is string => typeof value === 'string')
      if (list.length !== data.event_ids.length || list.length > MAX_BATCH || list.some((value) => !UUID.test(value))) {
        return json(400, { error: 'event_invalid' })
      }
      eventIds = list
    } else {
      return json(400, { error: 'event_invalid' })
    }
    if (!deps.configured) return json(200, { state: 'off' })
    if (!eventIds.length) return json(200, { state: 'empty', sent: 0, gone: 0, refused: 0, later: 0, skipped: 0, results: [] })

    const results: EventResult[] = []
    for (const eventId of eventIds) {
      try {
        results.push(await deps.deliver(eventId))
      } catch (error) {
        log(`push: ${eventId} delivery failed: ${error instanceof Error ? error.message : String(error)}`)
        if (single) return json(500, { error: 'failed' })
        results.push({ event_id: eventId, state: 'skipped', sent: 0, gone: 0, refused: 0, later: 0, skipped: 1 })
      }
    }
    if (single) {
      const first = results[0]!
      const { state, sent, gone, refused, later, skipped } = first
      return json(200, { state, sent, gone, refused, later, skipped })
    }
    return json(200, {
      state: 'batch',
      results,
      sent: results.reduce((sum, one) => sum + one.sent, 0),
      gone: results.reduce((sum, one) => sum + one.gone, 0),
      refused: results.reduce((sum, one) => sum + one.refused, 0),
      later: results.reduce((sum, one) => sum + one.later, 0),
      skipped: results.reduce((sum, one) => sum + one.skipped, 0),
    })
  }
}
