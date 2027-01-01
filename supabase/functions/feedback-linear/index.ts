/**
 * The `feedback-linear` edge function: syncs Contact messages (`public.feedback`, via the private
 * outbox `private.feedback_linear_queue`) to Linear issues in team ENG's Triage state
 * (README.md says what it needs and how the database finds it).
 *
 * `verify_jwt` is off (supabase/config.toml): the function checks the caller itself (handler.ts).
 *
 *   FEEDBACK_LINEAR_TOKEN     the bearer the database's kick carries (its Vault twin `feedback_linear_token`)
 *   LINEAR_API_KEY            Linear personal API key (Create and update issues, team ENG only)
 *   LINEAR_TEAM_ID            optional: overrides the ENG team id
 *   LINEAR_TRIAGE_STATE_ID    optional: overrides the Triage state looked up by name
 *   LINEAR_LABEL_IDS          optional JSON object mapping label names to ids ({ "source:contact": "..." })
 *   SUPABASE_URL, SUPABASE_SECRET_KEYS (legacy SUPABASE_SERVICE_ROLE_KEY)   provided by the runtime
 */
import { createClient } from '@supabase/supabase-js'
import { createHandler } from './handler.ts'
import { createLinearClient, DEFAULT_TEAM_ID, runOnce } from './linear.ts'
import { secretKey } from '../_shared/keys.ts'

const env = (name: string) => Deno.env.get(name)?.trim() || null

const url = env('SUPABASE_URL')
const serviceKey = secretKey()
if (!url || !serviceKey) throw new Error('feedback-linear needs SUPABASE_URL and a secret key')

const supabase = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
})

const token = env('FEEDBACK_LINEAR_TOKEN')
const apiKey = env('LINEAR_API_KEY')

function labelOverrides(): Record<string, string> {
  const raw = env('LINEAR_LABEL_IDS')
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, string> = {}
    for (const [name, id] of Object.entries(parsed)) if (typeof id === 'string' && id) out[name] = id
    return out
  } catch {
    return {}
  }
}

const linear = apiKey
  ? createLinearClient({
      apiKey,
      teamId: env('LINEAR_TEAM_ID') || DEFAULT_TEAM_ID,
      triageStateId: env('LINEAR_TRIAGE_STATE_ID'),
      labelOverrides: labelOverrides(),
      baseUrl: env('LINEAR_API_URL') || undefined,
    })
  : null

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw new Error(`${name}: ${error.message}`)
  return data as T
}

const handler = createHandler({
  token,
  apiKey,
  run: async () => {
    if (!linear) throw new Error('missing LINEAR_API_KEY')
    return runOnce({
      claim: (limit) => rpc('feedback_linear_claim', { p_limit: limit }),
      done: async (feedbackId, issue) => {
        await rpc('feedback_linear_done', {
          p_feedback_id: feedbackId,
          p_issue_id: issue.id,
          p_identifier: issue.identifier,
          p_url: issue.url,
        })
      },
      retry: async (feedbackId, error, delaySeconds) => {
        await rpc('feedback_linear_retry', { p_feedback_id: feedbackId, p_error: error, p_delay_seconds: delaySeconds })
      },
      fail: async (feedbackId, error) => {
        await rpc('feedback_linear_fail', { p_feedback_id: feedbackId, p_error: error })
      },
      ambiguous: async (feedbackId, error) => {
        await rpc('feedback_linear_ambiguous', { p_feedback_id: feedbackId, p_error: error })
      },
      linear,
    })
  },
})

Deno.serve(handler)
