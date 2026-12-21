/**
 * The `feedback-linear` edge function's HTTP side: POST syncs due Contact messages to Linear (linear.ts)
 * and answers what it did. The only caller is the database (pg_net, `private.feedback_linear_kick`,
 * and the pg_cron tick `feedback-linear-tick`) with the Vault secret `feedback_linear_token`.
 * **The function answers only a bearer equal to `FEEDBACK_LINEAR_TOKEN`**; LINEAR_API_KEY is the
 * Linear personal key, server-side only.
 *
 *   200 { state: 'idle' | 'ran', claimed, sent, retried, failed }
 *   401 unauthorized · 405 method_not_allowed · 503 not_configured · 500 failed
 */
import { sameSecret } from '../_shared/caller.ts'
import type { RunResult } from './linear.ts'

export type HandlerDeps = {
  /** `FEEDBACK_LINEAR_TOKEN`; null = not set: nobody is let in. */
  token: string | null
  /** `LINEAR_API_KEY`; null = not set: nothing is sent and rows wait. */
  apiKey: string | null
  /** One run (linear.ts `runOnce`, wired). */
  run: () => Promise<RunResult>
  log?: (message: string) => void
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

export function createHandler(deps: HandlerDeps): (request: Request) => Promise<Response> {
  const log = deps.log ?? ((message: string) => console.error(message))
  return async (request) => {
    if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' })
    const missing: string[] = []
    if (!deps.token) missing.push('FEEDBACK_LINEAR_TOKEN')
    if (!deps.apiKey) missing.push('LINEAR_API_KEY')
    if (!deps.token || !deps.apiKey) return json(503, { error: 'not_configured', missing })
    const given = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim()
    if (!given || !(await sameSecret(given, deps.token))) return json(401, { error: 'unauthorized' })
    try {
      const result = await deps.run()
      return json(200, { state: result.claimed === 0 ? 'idle' : 'ran', ...result })
    } catch (error) {
      // Nothing is lost: rows that were not marked stay pending and are claimed again.
      const message = error instanceof Error ? error.message : String(error)
      log(`feedback-linear failed: ${message}`)
      return json(500, { error: 'failed' })
    }
  }
}
