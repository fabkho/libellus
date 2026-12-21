# feedback-linear

Syncs Contact messages (`public.feedback`) to the project's Linear issue tracker: one issue per eligible message in team **ENG**'s **Triage** state, labelled `source:contact` and the kind's label (`kind:bug`, `kind:feature`, `kind:feedback`), priority none, no assignee.

`public.feedback` stays the durable source of truth and the owner inbox stays complete. A member's message lands in Postgres first; a trigger queues it (`private.feedback_linear_queue`, never the body) and asks this function to run (`private.feedback_linear_kick`, pg_net, after the transaction commits, at most once a minute). The pg_cron job `feedback-linear-tick` runs every minute while a pending row is due. The function claims due rows through `public.feedback_linear_claim` (joins the text at claim time), creates the issue through Linear's GraphQL `issueCreate` (`linear.ts`), and records the result through `feedback_linear_done` / `_retry` / `_fail` / `_ambiguous`. The service role may call only those RPCs; members never reach Linear from the browser.

The issue description carries the marker `<!-- feedback:<uuid> -->`, kind, received time, the message in a longer-than-its-backticks code fence, the scrubbed context (the app's known keys only) and no member identity: no name, email or member id. `@` is neutralised so Linear does not mention anyone. `report` rows stay out by default (`private.feedback_linear_settings.include_reports`, false).

Retries: a 429 honours `Retry-After` (or the 1 min / 5 min / 30 min / 2 h / 12 h backoff) and leaves the row pending; a 5xx, timeout or connection failure searches Linear for the feedback marker (and the deterministic title) before deciding — found records it as sent, none retries, a failed search parks the row as `failed` with `last_error = 'unverified…'`. After 5 attempts a row is parked as `failed`; replay is in `docs/OPERATIONS.md` ("Member feedback → Linear"). Function logs hold only the short feedback id, codes and Linear identifiers — never the message, context or member.

Needs (docs/SETUP.md, docs/OPERATIONS.md "Member feedback → Linear"):

| Where | Name | What |
| --- | --- | --- |
| function secret | `FEEDBACK_LINEAR_TOKEN` | the bearer the kick carries (`openssl rand -hex 32`) |
| Vault | `feedback_linear_token` | the same value |
| function secret | `LINEAR_API_KEY` | Linear personal API key, Create and update issues, team ENG only |
| function secret | `LINEAR_TEAM_ID` | optional override; default is the ENG team id |
| function secret | `LINEAR_TRIAGE_STATE_ID` | optional override; default is the team's `Triage` state looked up by name |
| function secret | `LINEAR_LABEL_IDS` | optional JSON `{ "source:contact": "…", "kind:bug": "…" }` overriding label lookup |
| database | `private.feedback_linear_settings.function_url` | `https://<ref>.supabase.co/functions/v1/feedback-linear`; null = off, queued rows wait |

`verify_jwt` is off (`supabase/config.toml`); the bearer is the check. Answers: `200 {state, claimed, sent, retried, failed}`, `401`, `405`, `503 not_configured`, `500 failed`. Tests: `deno task test` (mock Linear HTTP and fake RPCs; no live call, no real key).
