/**
 * Edge Function `push` (docs/plans/push-notifications.md): delivers one or more push events to their recipient's
 * devices. The database calls it through pg_net with the shared secret (PUSH_WEBHOOK_SECRET ↔ Vault
 * push_webhook_secret) and `{"event_id": …}` or `{"event_ids": […]}`; verify_jwt is off (supabase/config.toml).
 *
 * Environment:
 *   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT   same pair as import-job (mailto: or https:)
 *   PUSH_WEBHOOK_SECRET                                  same value as Vault push_webhook_secret
 *   PUSH_EXTRA_ENDPOINT_HOSTS                            local tests only, comma-separated extra push hosts
 *   SUPABASE_URL, SUPABASE_SECRET_KEYS (legacy SUPABASE_SERVICE_ROLE_KEY)   provided by the runtime
 *
 * Without the VAPID secrets the function answers `{state:"off"}` and claims nothing. The logs contain only event ids,
 * kinds and counts; never secrets, endpoints, keys, names, titles, bodies or member ids.
 */
import { sendPush, type PushAnswer, type PushTarget, type Vapid } from '../_shared/webpush.ts'
import { createHandler } from './handler.ts'
import { parseHosts } from './payload.ts'
import { createPush, type PushStore } from './push.ts'
import { secretKey } from '../_shared/keys.ts'

const url = Deno.env.get('SUPABASE_URL') ?? ''
const serviceKey = secretKey() ?? ''
if (!url || !serviceKey) throw new Error('push needs SUPABASE_URL and a secret key')

const secret = Deno.env.get('PUSH_WEBHOOK_SECRET')?.trim() || null
const extraHosts = parseHosts(Deno.env.get('PUSH_EXTRA_ENDPOINT_HOSTS'))
const vapidPublic = Deno.env.get('VAPID_PUBLIC_KEY')?.trim() ?? ''
const vapidPrivate = Deno.env.get('VAPID_PRIVATE_KEY')?.trim() ?? ''
const vapidSubject = Deno.env.get('VAPID_SUBJECT')?.trim() ?? ''
const vapid: Vapid | null = vapidPublic && vapidPrivate && vapidSubject ? { publicKey: vapidPublic, privateKey: vapidPrivate, subject: vapidSubject } : null
if (!vapid) console.warn('push: no VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT: answering off')
if (!secret) console.warn('push: PUSH_WEBHOOK_SECRET is not set: every call is refused')

async function rpc(name: string, args: Record<string, unknown>): Promise<unknown> {
  const response = await fetch(`${url}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'content-type': 'application/json' },
    body: JSON.stringify(args),
  })
  if (!response.ok) throw new Error(`${name}: ${response.status}`)
  const text = await response.text()
  return text ? JSON.parse(text) : null
}

const store: PushStore = {
  async claim(eventId) {
    const token = await rpc('push_event_claim', { p_event: eventId })
    return typeof token === 'string' && token ? token : null
  },
  async delivery(eventId) {
    return (await rpc('push_event_delivery', { p_event: eventId })) as Awaited<ReturnType<PushStore['delivery']>>
  },
  async release(eventId, token, gone) {
    await rpc('push_event_release', { p_event: eventId, p_token: token, p_gone: gone })
  },
  async delivered(eventId, token, error, gone) {
    await rpc('push_event_delivered', { p_event: eventId, p_token: token, p_error: error, p_gone: gone })
  },
}

const send = async (target: PushTarget, payload: Uint8Array, options: { ttl: number; urgency: 'normal' | 'high' }): Promise<PushAnswer> => {
  if (!vapid) return { status: 503, error: 'vapid_missing' }
  return await sendPush(target, payload, { vapid, ttl: options.ttl, urgency: options.urgency })
}

const push = createPush({ store, send, extraHosts })

Deno.serve(
  createHandler({
    secret,
    configured: vapid !== null,
    deliver: push.deliver,
  }),
)
