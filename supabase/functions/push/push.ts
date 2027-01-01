/**
 * One push event, fanned out to the recipient's subscriptions (docs/plans/push-notifications.md §7.2).
 *
 * The function asks the database to claim the event, reads the delivery payload (the rules asked again), builds the
 * localized short message per subscription, encrypts and sends through the shared Web Push sender, then reports the
 * outcome: sent / gone devices pruned, refusal recorded, transient failure released for the minute sweep. Logs carry
 * only the event id, kind and counts, never member ids, endpoints, keys, names or message text.
 */
import { endpointAllowed, isPushKind, messageFor, type Delivery, type PushKind, type Subscription } from './payload.ts'

export type PushAnswer = { status: number; error?: string }

export type PushSender = (
  target: Pick<Subscription, 'endpoint' | 'p256dh' | 'auth'>,
  payload: Uint8Array,
  options: { ttl: number; urgency: 'normal' | 'high' },
) => Promise<PushAnswer>

export type PushStore = {
  claim: (eventId: string) => Promise<string | null>
  delivery: (eventId: string) => Promise<Delivery | null>
  release: (eventId: string, token: string, gone: string[]) => Promise<void>
  delivered: (eventId: string, token: string, error: string | null, gone: string[]) => Promise<void>
}

export type EventState = 'sent' | 'skipped' | 'retry' | 'gone' | 'refused'

export type EventResult = {
  event_id: string
  state: EventState
  sent: number
  gone: number
  refused: number
  later: number
  skipped: number
}

export type PushService = {
  deliver: (eventId: string) => Promise<EventResult>
}

const DAY_SECONDS = 24 * 60 * 60
const GOAL_TTL_SECONDS = 2 * 60 * 60

function ttlFor(kind: PushKind, ttlSeconds?: number | null): number {
  if (kind !== 'reading_goal') return DAY_SECONDS
  const value = Number(ttlSeconds)
  return Number.isFinite(value) && value > 0 ? Math.max(60, Math.min(GOAL_TTL_SECONDS, Math.floor(value))) : GOAL_TTL_SECONDS
}

function urgencyFor(kind: PushKind): 'normal' | 'high' {
  return kind === 'reading_goal' ? 'normal' : 'high'
}

function transient(status: number): boolean {
  return status === 0 || status === 429 || status >= 500
}

/** 404/410 and malformed/unallowed targets are permanent; push-service 401/403 refusals stay refused, not pruned. */
function permanentFailure(answer: PushAnswer): boolean {
  if (answer.status === 404 || answer.status === 410) return true
  return answer.status === 400 && (answer.error === 'subscription_invalid' || answer.error === 'endpoint_not_allowed')
}

async function mapLimit<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = next++
      if (index >= items.length) return
      results[index] = await work(items[index]!)
    }
  })
  await Promise.all(workers)
  return results
}

export function createPush(options: {
  store: PushStore
  send: PushSender
  log?: (line: string) => void
  concurrency?: number
  extraHosts?: string[]
}): PushService {
  const log = options.log ?? ((line: string) => console.log(line))
  const concurrency = options.concurrency ?? 10
  const extraHosts = options.extraHosts ?? []

  async function deliver(eventId: string): Promise<EventResult> {
    const result: EventResult = { event_id: eventId, state: 'skipped', sent: 0, gone: 0, refused: 0, later: 0, skipped: 0 }
    const token = await options.store.claim(eventId)
    if (!token) {
      result.skipped = 1
      log(`push: ${eventId} skipped (not claimable)`)
      return result
    }
    let delivery: Delivery | null
    try {
      delivery = await options.store.delivery(eventId)
    } catch (error) {
      await options.store.release(eventId, token, []).catch(() => undefined)
      throw error
    }
    if (!delivery) {
      await options.store.release(eventId, token, []).catch(() => undefined)
      result.skipped = 1
      log(`push: ${eventId} skipped (no delivery)`)
      return result
    }
    const kind = isPushKind(delivery.kind) ? delivery.kind : 'like'
    if (!delivery.wanted) {
      await options.store.delivered(eventId, token, 'not_wanted', [])
      result.skipped = 1
      log(`push: ${eventId} ${kind} skipped (not wanted)`)
      return result
    }
    const subscriptions = Array.isArray(delivery.subscriptions) ? delivery.subscriptions : []
    if (!subscriptions.length) {
      await options.store.delivered(eventId, token, 'no_subscriptions', [])
      result.skipped = 1
      log(`push: ${eventId} ${kind} skipped (no subscriptions)`)
      return result
    }

    const encoder = new TextEncoder()
    const goneIds: string[] = []
    const answers = await mapLimit(subscriptions, concurrency, async (subscription) => {
      if (!endpointAllowed(subscription.endpoint, extraHosts)) return { id: subscription.id, answer: { status: 400, error: 'endpoint_not_allowed' } }
      const message = messageFor(delivery!, subscription.locale ?? 'en')
      const payload = encoder.encode(JSON.stringify(message))
      const answer = await options.send(subscription, payload, { ttl: ttlFor(kind, delivery!.ttl_seconds), urgency: urgencyFor(kind) })
      return { id: subscription.id, answer }
    })
    for (const { id, answer } of answers) {
      if (answer.status >= 200 && answer.status < 300) result.sent++
      else if (permanentFailure(answer)) {
        result.gone++
        goneIds.push(id)
      } else if (transient(answer.status)) result.later++
      else result.refused++
    }

    if (result.sent > 0) {
      await options.store.delivered(eventId, token, null, goneIds)
      result.state = 'sent'
    } else if (result.later > 0) {
      await options.store.release(eventId, token, goneIds)
      result.state = 'retry'
    } else if (result.refused > 0) {
      await options.store.delivered(eventId, token, 'refused', goneIds)
      result.state = 'refused'
    } else {
      await options.store.delivered(eventId, token, 'gone', goneIds)
      result.state = 'gone'
    }
    log(`push: ${eventId} ${kind} sent=${result.sent} gone=${result.gone} refused=${result.refused} later=${result.later} skipped=${result.skipped}`)
    return result
  }

  return { deliver }
}
