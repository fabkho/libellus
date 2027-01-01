# push

The general Web Push sender (`docs/plans/push-notifications.md`). The database writes an event to
`private.push_events` and calls this function through pg_net (`private.push_kick`, plus the
`push-events-resend` minute sweep) with the shared secret; the function claims the event, asks the
database for its payload again (so every rule is rechecked at delivery), encrypts one message per
subscription in each device's locale and reports the outcome. It shares the WebCrypto sender
(`../_shared/webpush.ts`) and the VAPID key pair with the import job's `import-job` function; the
import notification keeps its own path and is not affected by this function's settings. General pushes go only to
subscriptions the member opted in from Settings (`push_subscriptions.general = true`, set by `enable_push_general`);
import-only subscriptions stay `general = false` and never receive them.

```
POST /functions/v1/push   header x-push-secret: <PUSH_WEBHOOK_SECRET> (or Authorization: Bearer <secret>)
                            { "event_id": "<uuid>" }            one event
                            { "event_ids": ["<uuid>", ...] }    up to 100 events
```

`verify_jwt` is off (`supabase/config.toml`: `[functions.push] verify_jwt = false`); the
`x-push-secret` / bearer secret is the check. Callers are the database and the owner holding the
secret; members never call it.

## Responses

| Status | Body | When |
| --- | --- | --- |
| 200 | `{ "state": "off" }` | VAPID keys or subject not configured; nothing is claimed, so setting them later still reaches events within the retry window |
| 200 | `{ "state": "empty", "sent": 0, "gone": 0, "refused": 0, "later": 0, "skipped": 0, "results": [] }` | A batch with no ids (configured) |
| 200 | `{ "state", "sent", "gone", "refused", "later", "skipped" }` | One event: `state` is `sent`, `skipped`, `retry`, `gone` or `refused` |
| 200 | `{ "state": "batch", "results": [{ "event_id", "state", "sent", "gone", "refused", "later", "skipped" }], "sent", "gone", "refused", "later", "skipped" }` | Batch; totals summed over the results |
| 400 | `{ "error": "event_invalid" }` | Missing body or neither id form, non-string/non-UUID id, non-array `event_ids`, or more than 100 ids (`event_ids` wins when both are present) |
| 401 | `{ "error": "unauthorized" }` | `PUSH_WEBHOOK_SECRET` unset or the given secret differs |
| 405 | `{ "error": "method_not_allowed" }` | Not `POST` |
| 500 | `{ "error": "failed" }` | Single event: delivery threw (e.g. an RPC failed); in a batch that event is recorded as `skipped` and the rest go on |

## Delivery

For each event:

1. `push_event_claim(event)` leases the row for five minutes, increments `attempts` (max 5) and
   returns a fresh claim token; an already handled, leased or exhausted event answers null and is `skipped`.
   Release and delivered require that token, so a slow or duplicate sender cannot clobber a newer lease.
2. `push_event_delivery(event)` returns the payload or null (then the event is released with its
   token and `skipped`): kind, deep-link path, `ttl_seconds`, still-wanted flag, actor's full display name, and the recipient's
   general-opt-in subscriptions.
3. `wanted: false` is marked delivered with `not_wanted`; no subscriptions with
   `no_subscriptions`; both are `skipped`.
4. Each subscription's endpoint must be a known Web Push host
   (`web.push.apple.com`, `*.push.apple.com`, `fcm.googleapis.com`, `android.googleapis.com`,
   `*.push.services.mozilla.com`; `PUSH_EXTRA_ENDPOINT_HOSTS` adds hosts for tests only). Anything
   else answers `endpoint_not_allowed`, is never sent to and is pruned as gone, like a malformed
   subscription (`subscription_invalid`). At most ten sends run at once.
5. Each device gets a message in its saved locale (`en`, else `de`), encrypted for its keys with
   the shared RFC 8291 `aes128gcm` sender and VAPID authorization. Each POST has a 10 s timeout
   (`AbortSignal.timeout`, a timeout counts as reachability status 0). TTL is 24 h and urgency `high`, except
   `reading_goal`: the delivery's `ttl_seconds` (time to quiet hours or local midnight, 60 s to 2 h) and `normal`.

Outcome per device: `2xx` = sent · `404`/`410`/`400 subscription_invalid`/`400 endpoint_not_allowed` = gone
(that subscription is deleted) · `0`/`429`/`5xx` = transient, `later` · anything else (e.g. `401`, `403`) =
refused (the subscription stays). The event's final state: any sent → `sent` +
`push_event_delivered(token, null, gone)`; none sent and any later → `retry` +
`push_event_release(token, gone)` for the minute resend sweep (at most 5 attempts); else any
refused → `refused` + `push_event_delivered(token, 'refused', gone)`; else → `gone` +
`push_event_delivered(token, 'gone', gone)`. A stale token makes release/delivered a no-op
(event and subscriptions untouched). Gone subscriptions are pruned in every current-token case. Refused and
failed rows are not retried automatically (docs/OPERATIONS.md, "Push notifications").

## Payload and copy

The encrypted JSON the service worker shows is `{kind, title, body, url, tag, lang}`:

- **Privacy:** the message carries the actor's display name (trimmed, inner whitespace collapsed,
  at most 80 chars; `Someone` / `Jemand` when missing), the event kind and the same-origin path / thread tag
  needed to open and group the notification. Never a note, review, book title or other content.
  The URL is a same-origin app path (`/`-prefixed, no `//`, no `\`, at most 200 chars) with a per-kind
  fallback. `lang` is `en` or `de`.
- **tag** (thread): `follow-request`, `follow-accepted`, `like:<session>` (else `like`),
  `reading-goal:<local date>` (else `reading-goal`), `note:<url>`, `buddy:<read>` from
  `/together/<uuid>` (else `buddy`). Older notifications in the same thread are replaced by the
  worker.

| Kind | Default tap path | EN title / body | DE title / body |
| --- | --- | --- | --- |
| `follow_request` | `/friends/people` | `New follow request` · `{name} wants to follow you.` | `Neue Anfrage` · `{name} möchte dir folgen.` |
| `follow_accepted` | `/friends/people` | `Follow request accepted` · `{name} accepted your follow request.` | `Anfrage angenommen` · `{name} hat deine Anfrage angenommen.` |
| `like` | `/friends` | `New like` · `{name} liked your finished book.` | `Neues Like` · `{name} gefällt dein beendetes Buch.` |
| `note_reply` | `/notes/…` (fallback `/`) | `New reply` · `{name} replied to your note.` | `Neue Antwort` · `{name} hat auf deine Notiz geantwortet.` |
| `buddy_invite` | `/friends` (the invitations row waits there) | `Buddy read invitation` · `{name} invited you to a buddy read.` | `Einladung zum Buddy-Read` · `{name} hat dich zu einem Buddy-Read eingeladen.` |
| `buddy_reply` | `/together/…` (fallback `/friends`) | `New reply in your buddy read` · `{name} replied to you in a buddy read.` | `Neue Antwort im Buddy-Read` · `{name} hat dir in einem Buddy-Read geantwortet.` |
| `reading_goal` | `/` | `Time to read` · `Your reading goal for today is still open — read a few pages?` | `Zeit zum Lesen` · `Dein Leseziel für heute ist noch offen – lies noch ein paar Seiten?` |

## Environment

| Name | Purpose |
| --- | --- |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | The same VAPID pair and contact (`mailto:` or `https:`) as `import-job`. Missing any → `{state:"off"}`. The browser's `NUXT_PUBLIC_VAPID_PUBLIC_KEY` is the public half. |
| `PUSH_WEBHOOK_SECRET` | Shared secret checked against `x-push-secret` / bearer; the same value as the Vault secret `push_webhook_secret`. Unset → every call refused. |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Provided by the runtime; the function uses them for the service-role RPCs `push_event_claim`, `push_event_delivery`, `push_event_release`, `push_event_delivered`. |
| `PUSH_EXTRA_ENDPOINT_HOSTS` | Optional, comma-separated extra endpoint hosts, for tests only (allows `http` and `https` for those hosts). Never set in production. |

`../_shared/webpush.ts` is shared with `import-job` (`import-job/push.ts`), `vapid_keys.ts`
generates a pair (`cd supabase/functions/_shared && deno run vapid_keys.ts`), and
`../_shared/caller.ts` provides the constant-time secret comparison. Without the VAPID secrets the
function answers `off` without claiming; without `PUSH_WEBHOOK_SECRET` it refuses everything.

## Logging and privacy

One line per delivered event:
`push: <event id> <kind> sent=… gone=… refused=… later=… skipped=…`, plus skip lines with only the
event id and reason (`not claimable`, `no delivery`, `not wanted`, `no subscriptions`) and a failure
line with the error message. Logs never contain the secret, endpoints, encryption keys, member ids,
actor names, titles, bodies, tags or URLs. Database-side warnings are `push: …` /
`push goal tick: …` (docs/OPERATIONS.md, "Push notifications").

## Local tests

From `supabase/functions/push`:

```sh
deno lint && deno check *.ts && deno task test
```

`push_test.ts` covers the copy and privacy rules in both languages, paths/tags/endpoint allow-list,
fan-out per locale with TTL and urgency, 404/410 pruning, transient release vs refusal, unwanted or
empty events, log redaction, and the handler (secret, single, batch, off, invalid ids, failures).

From `supabase/functions/_shared` (shared modules, including `webpush.ts`):

```sh
deno lint && deno check *.ts && deno task test
```

`webpush_test.ts` checks RFC 8291 encryption against the RFC's example with an independent receiver
and verifies the VAPID token with the public key.
