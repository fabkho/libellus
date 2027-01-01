/**
 * The `klipy-gif` edge function: the GIF picker's provider call, server-side (handler.ts has the
 * contract; README.md says how to run, deploy and set the key).
 *
 * `verify_jwt` is off (supabase/config.toml): the function checks the caller itself, so it works with
 * either kind of API key. A signed-in member's access token passes (and is held to her minute,
 * `edge_rate_hit`), and so does the service-role key; the anon key does not.
 *
 * The API key is the function secret `KLIPY_API_KEY`, read from the environment on every request,
 * never from the repository. Without it the function answers `not_configured` and asks KLIPY nothing.
 * The upstream fetch carries its own timeout (UPSTREAM_TIMEOUT_MS) and refuses redirects; what it
 * sends is the words, the page and the locale — no member id, no customer_id, no share ping.
 *
 *   KLIPY_API_KEY                      the KLIPY app key, server-side only
 *   SUPABASE_URL, SUPABASE_SECRET_KEYS (legacy SUPABASE_SERVICE_ROLE_KEY)   provided by the runtime
 */
import { createClient } from '@supabase/supabase-js'
import { createCallerCheck } from '../_shared/caller.ts'
import { createHandler, MEMBER_BUDGET, MEMBER_WINDOW_SECONDS, UPSTREAM_TIMEOUT_MS, UpstreamStatusError } from './handler.ts'
import { secretKey, secretKeys } from '../_shared/keys.ts'

const env = (name: string) => Deno.env.get(name)?.trim() || null

const url = env('SUPABASE_URL')
const serviceKey = secretKey()
const serviceKeys = secretKeys()
if (!url || !serviceKey) throw new Error('klipy-gif needs SUPABASE_URL and a secret key')

const supabase = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
})

const handler = createHandler({
  apiKey: () => env('KLIPY_API_KEY'),
  async ask(address) {
    let response: Response
    try {
      response = await fetch(address, { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS), redirect: 'error' })
    } catch {
      // A fetch failure can name the URL, which carries the key: never let its message reach a log.
      throw new Error('klipy-gif: fetch failed')
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      throw new UpstreamStatusError(response.status)
    }
    try {
      return await response.json()
    } catch {
      // A JSON parse error can quote the response body: log only the category.
      throw new Error('klipy-gif: invalid answer')
    }
  },
  // The service role on `apikey` (production's `sb_secret_…` key) or as the bearer token, else a member: _shared/caller.ts.
  authorize: createCallerCheck({
    serviceKey: serviceKeys,
    async member(token) {
      const { data, error } = await supabase.auth.getUser(token)
      return !error && data.user ? data.user.id : null
    },
  }),
  // A member's own minute: the rate bucket over 60 seconds.
  async throttle(member) {
    const { data, error } = await supabase.rpc('edge_rate_hit', {
      p_member: member,
      p_bucket: MEMBER_BUDGET.bucket,
      p_limit: MEMBER_BUDGET.limit,
      p_window_seconds: MEMBER_WINDOW_SECONDS,
    })
    if (error) throw new Error(error.message)
    return data === true
  },
})

Deno.serve(handler)
