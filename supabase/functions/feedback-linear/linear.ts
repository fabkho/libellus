/**
 * The Linear side of the `feedback-linear` edge function: a Contact message becomes one Linear issue in
 * the ENG team's Triage state, with labels `source:contact` and the kind's label, priority none and no
 * assignee. The member's text is untrusted: it is fenced with a fence longer than any backtick run in it
 * and `@` is neutralised so Linear does not mention workspace members. No member identity (name, email,
 * id) is sent; the description carries only the feedback id, kind, received time, message and scrubbed
 * context. Pure helpers and a small GraphQL client with an injectable fetch so tests never call Linear.
 */

export const DEFAULT_TEAM_ID = '1445629c-866f-4df8-8da8-a475d03a1576'
export const DEFAULT_LINEAR_URL = 'https://api.linear.app/graphql'

export const KIND_LABELS: Record<string, string> = {
  bug: 'kind:bug',
  feature: 'kind:feature',
  other: 'kind:feedback',
  report: 'kind:moderation',
}

/** Context keys the app attaches; anything else a client sends is left out of the issue. */
export const CONTEXT_KEYS = ['appVersion', 'route', 'displayMode', 'platform', 'userAgent', 'locale', 'online', 'screen'] as const

export type LinearIssue = { id: string; identifier: string; url: string }

export type FeedbackForIssue = {
  feedback_id: string
  kind: string
  body: string
  context: Record<string, unknown> | null
  created_at: string
}

export type LinearFailureKind = 'rate_limited' | 'ambiguous' | 'invalid' | 'auth' | 'config'

export class LinearFailure extends Error {
  kind: LinearFailureKind
  code: string
  status?: number
  retryAfter?: number

  constructor(kind: LinearFailureKind, code: string, message: string, extra: { status?: number; retryAfter?: number } = {}) {
    super(message)
    this.name = 'LinearFailure'
    this.kind = kind
    this.code = code
    this.status = extra.status
    this.retryAfter = extra.retryAfter
  }
}

const neutralizeMentions = (text: string) => text.replace(/@/g, '@\u200b')

/** `[contact/<kind>] <first line, ≤ 70 chars>`. A deterministic prefix for search and reading. */
export function issueTitle(kind: string, body: string): string {
  const line = neutralizeMentions(
    (body ?? '')
      .trim()
      .split(/\r?\n/, 1)[0]!
      .trim()
      .replace(/\s+/g, ' '),
  )
  const shortened = [...line].slice(0, 70).join('') || kind
  return `[contact/${kind}] ${shortened}`
}

/** A fence longer than any backtick run in the text, so the member's text cannot close it. */
export function fenceFor(text: string): string {
  const longest = (text.match(/`+/g) ?? []).reduce((max, run) => Math.max(max, run.length), 0)
  return '`'.repeat(Math.max(3, longest + 1))
}

function contextLine(value: unknown, max = 160): string {
  let text: string
  if (value === null || value === undefined) text = ''
  else if (typeof value === 'string') text = value
  else if (typeof value === 'number' || typeof value === 'boolean') text = String(value)
  else {
    try {
      text = JSON.stringify(value) ?? ''
    } catch {
      text = ''
    }
  }
  return neutralizeMentions(text.replace(/[\r\n\t]+/g, ' ').replace(/`+/g, '')).slice(0, max)
}

export function renderContext(context: Record<string, unknown> | null): string {
  if (!context) return '- (none)'
  const lines: string[] = []
  for (const key of CONTEXT_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(context, key)) continue
    const value = context[key]
    if (value === null || value === undefined || value === '') continue
    lines.push(`- ${key}: ${contextLine(value)}`)
  }
  return lines.length > 0 ? lines.join('\n') : '- (none)'
}

/** The issue description: marker, kind/source/time/id, fenced message and fenced context, no identity. */
export function buildDescription(feedback: FeedbackForIssue): string {
  const message = neutralizeMentions(feedback.body ?? '')
  const context = renderContext(feedback.context)
  const messageFence = fenceFor(message)
  const contextFence = fenceFor(context)
  return [
    `<!-- feedback:${feedback.feedback_id} -->`,
    `**Kind:** ${feedback.kind} · **Source:** Contact sheet`,
    `**Received:** ${feedback.created_at} (UTC)`,
    `**Feedback id:** \`${feedback.feedback_id}\``,
    '',
    '### Message',
    messageFence,
    message,
    messageFence,
    '',
    '### Context (sent by the app)',
    contextFence,
    context,
    contextFence,
    '',
    '### Member',
    'Not included here; the owner inbox in Profile → Feedback holds the first name and email address.',
  ].join('\n')
}

type GraphQLPayload = { data?: unknown; errors?: Array<{ message?: string; extensions?: { code?: string; retryAfter?: number } }> }

function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined
  const trimmed = value.trim()
  if (/^\d+$/.test(trimmed)) return Math.max(0, Math.min(Number(trimmed), 86400))
  const at = Date.parse(trimmed)
  if (Number.isNaN(at)) return undefined
  return Math.max(0, Math.min(Math.ceil((at - Date.now()) / 1000), 86400))
}

function codeOf(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,60}$/.test(value) ? value : fallback
}

export type LinearClientOptions = {
  apiKey: string
  teamId?: string
  triageStateId?: string | null
  labelOverrides?: Record<string, string>
  baseUrl?: string
  fetch?: typeof fetch
  timeoutMs?: number
}

export type LinearClient = {
  createIssue(feedback: FeedbackForIssue): Promise<LinearIssue>
  searchIssue(feedbackId: string, title: string): Promise<LinearIssue | null>
}

const TEAM_QUERY = `query FeedbackLinearTeam($teamId: String!) {
  team(id: $teamId) {
    id
    states(first: 100) { nodes { id name type } }
    labels(first: 250) { nodes { id name } }
  }
}`

const CREATE_MUTATION = `mutation FeedbackLinearCreate($input: IssueCreateInput!) {
  issueCreate(input: $input) {
    success
    issue { id identifier url }
  }
}`

const SEARCH_QUERY = `query FeedbackLinearSearch($term: String!, $teamId: String!) {
  searchIssues(term: $term, teamId: $teamId, first: 10) {
    nodes { id identifier url title description }
  }
}`

export function createLinearClient(options: LinearClientOptions): LinearClient {
  const apiKey = options.apiKey
  const teamId = options.teamId?.trim() || DEFAULT_TEAM_ID
  const baseUrl = options.baseUrl?.trim() || DEFAULT_LINEAR_URL
  const fetchImpl = options.fetch ?? fetch
  const timeoutMs = options.timeoutMs ?? 15000
  const labelOverrides = options.labelOverrides ?? {}
  let setup: Promise<{ teamId: string; triageStateId: string; labels: Map<string, string> }> | null = null

  async function graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    let response: Response
    try {
      response = await fetchImpl(baseUrl, {
        method: 'POST',
        headers: { authorization: apiKey, 'content-type': 'application/json' },
        body: JSON.stringify({ query, variables }),
        signal: controller.signal,
      })
    } catch (error) {
      const aborted = error instanceof Error && (error.name === 'AbortError' || /abort|timeout/i.test(error.message))
      throw new LinearFailure('ambiguous', aborted ? 'timeout' : 'network', aborted ? 'linear request timed out' : 'linear request failed')
    } finally {
      clearTimeout(timer)
    }

    let payload: GraphQLPayload | null = null
    try {
      payload = (await response.json()) as GraphQLPayload
    } catch {
      payload = null
    }

    const errorCode = payload?.errors?.find((error) => error?.extensions?.code)?.extensions?.code
    const retryAfter = parseRetryAfter(response.headers.get('retry-after')) ?? payload?.errors?.find((error) => typeof error?.extensions?.retryAfter === 'number')?.extensions?.retryAfter

    if (response.status === 429 || (errorCode && ['RATELIMITED', 'RATE_LIMITED'].includes(String(errorCode)))) {
      throw new LinearFailure('rate_limited', 'rate_limited', 'linear rate limited', { status: response.status, retryAfter })
    }
    if (response.status >= 500) {
      throw new LinearFailure('ambiguous', `http_${response.status}`, 'linear server error', { status: response.status })
    }
    if (response.status === 401 || response.status === 403) {
      throw new LinearFailure('auth', `http_${response.status}`, 'linear auth refused', { status: response.status })
    }
    if (!response.ok) {
      throw new LinearFailure('invalid', `http_${response.status}`, 'linear refused the request', { status: response.status })
    }
    if (!payload) {
      throw new LinearFailure('ambiguous', 'bad_response', 'linear answered invalid JSON')
    }
    if (Array.isArray(payload.errors) && payload.errors.length > 0) {
      // Never keep the server's message: it may echo the member's text. Only the code is stored.
      throw new LinearFailure('invalid', codeOf(errorCode, 'graphql_error'), 'linear graphql error', { status: response.status })
    }
    return payload.data as T
  }

  function resolveSetup() {
    setup ??= (async () => {
      const data = await graphql<{
        team?: {
          id?: string
          states?: { nodes?: Array<{ id: string; name: string; type?: string }> }
          labels?: { nodes?: Array<{ id: string; name: string }> }
        }
      }>(TEAM_QUERY, { teamId })
      const team = data?.team
      if (!team) throw new LinearFailure('config', 'team_not_found', 'linear team not found')
      const states = team.states?.nodes ?? []
      const stateId =
        options.triageStateId?.trim() ||
        states.find((state) => String(state.name).toLowerCase() === 'triage' || String(state.type).toLowerCase() === 'triage')?.id
      if (!stateId) throw new LinearFailure('config', 'triage_state_not_found', 'linear triage state not found')
      const labels = new Map<string, string>()
      for (const label of team.labels?.nodes ?? []) labels.set(label.name, label.id)
      for (const [name, id] of Object.entries(labelOverrides)) if (id) labels.set(name, id)
      if (!labels.has('source:contact')) throw new LinearFailure('config', 'label_missing_source', 'linear label source:contact missing')
      return { teamId: team.id || teamId, triageStateId: stateId, labels }
    })()
    return setup
  }

  return {
    async createIssue(feedback) {
      const resolved = await resolveSetup()
      const kindLabel = KIND_LABELS[feedback.kind] ?? 'kind:feedback'
      const labelNames = ['source:contact', kindLabel]
      const labelIds = labelNames.map((name) => {
        const id = resolved.labels.get(name)
        if (!id) throw new LinearFailure('config', 'label_missing', `linear label missing: ${name}`)
        return id
      })
      const input = {
        teamId: resolved.teamId,
        title: issueTitle(feedback.kind, feedback.body),
        description: buildDescription(feedback),
        stateId: resolved.triageStateId,
        labelIds,
        priority: 0,
      }
      const data = await graphql<{ issueCreate?: { success?: boolean; issue?: LinearIssue | null } }>(CREATE_MUTATION, { input })
      const issue = data?.issueCreate?.issue
      if (data?.issueCreate?.success === false || !issue?.id || !issue.identifier || !issue.url) {
        throw new LinearFailure('invalid', 'issue_create_failed', 'linear did not create the issue')
      }
      return { id: issue.id, identifier: issue.identifier, url: issue.url }
    },

    async searchIssue(feedbackId, title) {
      const resolved = await resolveSetup()
      const marker = `feedback:${feedbackId}`
      // Search the marker first; some Linear workspaces do not index descriptions, so a second term
      // (the deterministic title prefix) is searched before deciding nothing exists.
      const terms = [marker, title].filter(Boolean)
      let lastError: LinearFailure | null = null
      for (const term of terms) {
        try {
          const data = await graphql<{ searchIssues?: { nodes?: Array<{ id: string; identifier: string; url: string; title?: string; description?: string }> } }>(
            SEARCH_QUERY,
            { term, teamId: resolved.teamId },
          )
          const match = (data?.searchIssues?.nodes ?? []).find(
            (node) => node?.description?.includes(marker) || (term === title && node?.title === title),
          )
          if (match?.id && match.identifier && match.url) return { id: match.id, identifier: match.identifier, url: match.url }
        } catch (error) {
          lastError = toLinearFailure(error)
          break
        }
      }
      if (lastError) throw lastError
      return null
    },
  }
}

/** The retry delays (seconds) by attempt number: 1 min, 5 min, 30 min, 2 h, 12 h. */
export const BACKOFF_SECONDS = [60, 300, 1800, 7200, 43200] as const

export function backoffSeconds(attempts: number | undefined): number {
  const index = Math.max(0, Math.min((attempts ?? 1) - 1, BACKOFF_SECONDS.length - 1))
  return BACKOFF_SECONDS[index]!
}

export function toLinearFailure(error: unknown): LinearFailure {
  if (error instanceof LinearFailure) return error
  // Do not keep an arbitrary error's message in the database or log: it may carry request details.
  return new LinearFailure('ambiguous', 'unexpected', 'unexpected linear failure')
}

export type ClaimedFeedback = FeedbackForIssue & { attempts: number }

/** Keeps only well-shaped claimed rows (PostgREST returns an array; a malformed row is skipped). */
export function claimedRows(answer: unknown): ClaimedFeedback[] {
  if (!Array.isArray(answer)) return []
  const rows: ClaimedFeedback[] = []
  for (const entry of answer) {
    if (!entry || typeof entry !== 'object') continue
    const row = entry as Record<string, unknown>
    if (typeof row.feedback_id !== 'string' || typeof row.kind !== 'string' || typeof row.body !== 'string') continue
    const context = row.context && typeof row.context === 'object' && !Array.isArray(row.context) ? (row.context as Record<string, unknown>) : null
    rows.push({
      feedback_id: row.feedback_id,
      kind: row.kind,
      body: row.body,
      context,
      created_at: typeof row.created_at === 'string' ? row.created_at : new Date().toISOString(),
      attempts: typeof row.attempts === 'number' && row.attempts > 0 ? row.attempts : 1,
    })
  }
  return rows
}

export type RunResult = { claimed: number; sent: number; retried: number; failed: number }

export type RunDeps = {
  claim(limit: number): Promise<unknown>
  done(feedbackId: string, issue: LinearIssue): Promise<void>
  retry(feedbackId: string, error: string, delaySeconds: number): Promise<void>
  fail(feedbackId: string, error: string): Promise<void>
  ambiguous(feedbackId: string, error: string | null): Promise<void>
  linear: Pick<LinearClient, 'createIssue' | 'searchIssue'>
  log?: (message: string) => void
  batchLimit?: number
}

const shortId = (id: string) => id.slice(0, 8)

/**
 * Claims one batch and syncs each row: create → done; 429 → retry with Retry-After (and stop the batch);
 * a 5xx/timeout/network failure → search the marker before deciding (found → done, none → retry,
 * search failed → ambiguous/unverified); other refusals → fail. Logs only the short feedback id and
 * codes/identifiers, never the member's text or context.
 */
export async function runOnce(deps: RunDeps): Promise<RunResult> {
  const log = deps.log ?? (() => {})
  const items = claimedRows(await deps.claim(deps.batchLimit ?? 10))
  const result: RunResult = { claimed: items.length, sent: 0, retried: 0, failed: 0 }
  for (const item of items) {
    const id = item.feedback_id
    const short = shortId(id)
    const title = issueTitle(item.kind, item.body)
    try {
      const issue = await deps.linear.createIssue(item)
      await deps.done(id, issue)
      result.sent++
      log(`feedback-linear: ${short} sent ${issue.identifier}`)
    } catch (error) {
      const failure = toLinearFailure(error)
      if (failure.kind === 'rate_limited') {
        const delay = failure.retryAfter ?? backoffSeconds(item.attempts)
        await deps.retry(id, 'rate_limited', delay)
        result.retried++
        log(`feedback-linear: ${short} retry rate_limited ${delay}s`)
        break
      }
      if (failure.kind === 'ambiguous') {
        let found: LinearIssue | null = null
        try {
          found = await deps.linear.searchIssue(id, title)
        } catch (searchError) {
          const searchFailure = toLinearFailure(searchError)
          await deps.ambiguous(id, searchFailure.code)
          result.failed++
          log(`feedback-linear: ${short} unverified ${searchFailure.code}`)
          continue
        }
        if (found) {
          await deps.done(id, found)
          result.sent++
          log(`feedback-linear: ${short} sent ${found.identifier} found`)
          continue
        }
        const delay = backoffSeconds(item.attempts)
        await deps.retry(id, failure.code, delay)
        result.retried++
        log(`feedback-linear: ${short} retry ${failure.code}`)
        continue
      }
      if (failure.kind === 'invalid' || failure.kind === 'auth') {
        await deps.fail(id, failure.code)
        result.failed++
        log(`feedback-linear: ${short} failed ${failure.code}`)
        continue
      }
      // Configuration (team, state, label) is retried so fixing secrets heals it.
      const delay = backoffSeconds(item.attempts)
      await deps.retry(id, failure.code, delay)
      result.retried++
      log(`feedback-linear: ${short} retry ${failure.code}`)
    }
  }
  return result
}
