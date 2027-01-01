# Push notifications

Planning document. No code, migration, subscription, secret or notification was added by this
investigation. It records what exists today, what can be ported from Trappist, the platform
constraints as of December 2026, and a recommended V1 design and work split for the owner to decide.

Owner request: "think about better push notifications" for Libellus — follow requests, likes on a
finished book, and a daily reading-goal reminder, working on Android, iOS and as a PWA.

**Status:** implemented on this branch (`feat/push-notifications`), with these owner and implementation
decisions: every category is on by default for a new explicit opt-in (each category, the master switch
and this device can be turned off); the included events are `follow_request`, `follow_accepted`,
`like`, `note_reply`, `buddy_invite`, `buddy_reply` and `reading_goal`; `both_read`,
`friend_finished` and note reactions are deferred (no book title on the lock screen, privacy and
noise); import-only subscribers stay import-only; `NUXT_PUBLIC_NOTIFICATIONS` defaults to `off` and
the existing import push is unchanged; the daily reminder defaults to about 19:00 local with quiet
hours 21:00–08:00. Additional implementation rules: general pushes require the per-endpoint
`push_subscriptions.general` opt-in (set from Settings → Notifications; import-page subscriptions stay
`general = false`), the goal scheduler runs every minute with a short TTL capped at the next quiet-hours
boundary, and buddy-read invitation taps open `/friends` (where the invitation waits) rather than a room
the pending invitee cannot open.

**Contract change (1.85.0):** push copy now names the actor by their full display name from Profile → Name (trimmed, inner whitespace collapsed, capped at 80 characters) instead of only the first whitespace token; the wire field stays `actor_first_name` for rolling-deploy compatibility. The device action button reads “Turn on for this device” / “Für dieses Gerät einschalten” (off) and “Turn off for this device” / “Für dieses Gerät ausschalten” (on), and wraps inside its pill at narrow widths and 200% text.

## Recommendation at a glance

- **Libellus already has real Web Push, but only for one event.** The import job's "Notify me when it's
  done" has VAPID keys, a `push_subscriptions` table with RLS and member RPCs, a dependency-free
  RFC 8291/8188/8292 sender, a service-worker handler, tests and docs. There is no general
  notification system, preferences, outbox, scheduler, settings screen or badge.
- **Trappist has a working, broader implementation** (Web Push subscriptions, an event outbox with
  rules in SQL, an Edge Function sender, service-worker thread handling, preferences and prompt
  logic). Port the patterns and the proven browser workarounds; keep Libellus' own WebCrypto sender
  and Libellus' domain schema. Trappist has no native push (iOS is a WKWebView app without APNs, there
  is no Android app); its working push is the PWA path.
- **Platform verdict:** standard Web Push works on Android Chrome (browser, installed PWA and the
  existing TWA APK through Chrome), on iOS only from an installed Home Screen web app (iOS 16.4+;
  iOS 26 makes "Open as Web App" the default), and on desktop browsers. A Safari tab on iOS cannot
  subscribe to push at all. The existing Android APK is a Trusted Web Activity, not a WebView
  wrapper: Web Push should work today with `enableNotifications: false` (shown by Chrome); turning
  it on delegates notifications to the app's identity and needs one APK release.
- **Recommended V1 events:** (1) follow request received, (2) like on my finished read, (3) daily
  reading-goal reminder. Start with likes and follow requests; add the goal scheduler behind its
  own switch once timezone and quiet-hour rules are verified.
- **Recommended V1 architecture:** standard Web Push + VAPID through Supabase, no OneSignal/FCM
  vendor. Add a small member-level preference table, a private event outbox with SQL rules and
  deduplication, one new `push` Edge Function (reusing Libellus' `webpush.ts`), triggers for the
  social events, and one pg_cron tick for the daily goal reminder. Port Trappist's per-member
  preferences and thread/close workarounds, not its chat/feed schema.
- **Consent matters:** existing import subscribers tapped "One notification when your import ends.
  Nothing else." (`docs/parity.md`). Do not silently enrol them in social or reminder notifications.
  Existing imports keep working; new categories require an explicit opt-in in the new Notifications
  screen (or the first device enable from that screen).

## 1. What Libellus has today

### 1.1 General push support

| Thing | Where | State |
| --- | --- | --- |
| Table `public.push_subscriptions` | `supabase/migrations/20261106010000_push_subscriptions.sql`; `supabase/schema-snapshot/tables/public.push_subscriptions.sql` | One row per browser/PWA: `member_id`, `endpoint` (unique, https), `p256dh` (87 chars), `auth` (22 chars), `locale` (`en`/`de`), `created_at`, `last_ok_at`. At most 10 per member (oldest removed). RLS: own rows selectable; writes only through RPCs; service_role may update/delete. |
| Member RPCs | `save_push_subscription(p_endpoint, p_p256dh, p_auth, p_locale)`, `delete_push_subscription(p_endpoint)` (security definer, authenticated) | Exist. Note: `save_push_subscription` currently lets an existing endpoint be reassigned to another member with new keys; Trappist only moves ownership when the keys match the same browser. Tighten this in the new migration (same-keys check), with a regression test. |
| Sender crypto | `supabase/functions/import-job/webpush.ts` | Dependency-free WebCrypto implementation of RFC 8030/8291/8188/8292 (`aes128gcm` + VAPID); `vapid_keys.ts` generates a pair. `webpush_test.ts` decrypts what it sends and checks the RFC example; `push_test.ts` covers the import notify action. |
| Sender function | `supabase/functions/import-job/push.ts`, action `{ "action": "notify", "job": "<uuid>" }` | Sends one message per import job to all of the member's subscriptions, in each subscription's `locale`. Claims the job once via `import_job_claim_push` (`import_jobs.notified_at`), deletes 404/410 subscriptions, updates `last_ok_at` on success, unclaims when nobody could be reached. |
| Kick from database | `private.import_job_ended()` trigger on `import_jobs`; `private.import_push_kick()`; `private.import_push_sweep()`; pg_cron `import-job-push` every minute | Uses `private.import_job_settings.function_url` and Vault secret `import_job_token`; pg_net posts to `import-job`. Sweep retries jobs that ended 1–15 minutes ago and were not claimed. Returns `off`/`idle`/`unavailable`/`sent`. |
| Service worker | `web/public/sw-push.js`, imported by `web/sw/sw.js` (`importScripts('/sw-push.js')`), headers in `web/public/_headers` | Handles `push` and `notificationclick`; fixed fallback title `BetterReads`; shows a notification even for an unreadable/empty push; only opens same-origin paths (`ownPath`, fallback `/import`); focuses an existing window and calls `client.navigate` when available, else opens one. Currently hardcoded fallback URL `/import` and tag default `import-job`. |
| Client | `web/app/data/pushSubscription.ts`, `web/app/stores/importPush.ts`, `web/app/components/import/Notify.vue`, `web/app/pages/import.vue`, `web/app/stores/session.ts` (`stopPush` on sign-out) | Permission asked only on the member's tap; states `ask`/`on`/`blocked` and `hidden`; iOS Safari tab shows the Add-to-Home-Screen instruction; device remembers `libellus.push-notify`; sign-out deletes the subscription while the session still may; another member signing in starts fresh. |
| Runtime config | `web/nuxt.config.ts` `runtimeConfig.public.vapidPublicKey` ← `NUXT_PUBLIC_VAPID_PUBLIC_KEY` | When empty, the import page offers no push button. Already documented in `docs/SETUP.md` (build env row) and `supabase/functions/import-job/README.md` (how to generate/set secrets and deploy). |
| Tests | `supabase/tests/push_subscriptions_test.sql`; `web/tests/push-subscription.test.ts`, `import-push-store.test.ts`, `push-worker.test.ts`; `web/e2e/import-push.spec.ts` (+ `e2e/pushKey.ts`, `e2e/build.ts`) | Import path is well covered: RLS, RPC limits, claim once, kick behavior/sweep, browser support states, permission on tap, worker behavior, one Playwright flow with a stubbed PushManager. |
| Platform documentation | `docs/ANDROID.md` ("What works inside the app: microphone, vibration, push"), `docs/parity.md` ("Notify me when it's done"), `supabase/functions/import-job/README.md` ("iOS") | iOS 16.4+/Home Screen requirement and Android Chrome/TWA expectation are documented; Android push is marked "expected to work as in Chrome; not tried here". |

### 1.2 What is missing

- No notification preferences table/RPC, no per-category switches, no reminder time, no timezone
  stored server-side, no quiet hours.
- No event outbox, no rules for who may be notified about what, no deduplication, no per-event
  retry/sweep beyond the import job's special case.
- No generic `push` Edge Function; `supabase/config.toml` has no `[functions.push]`.
- No pg_cron scheduler for member-local daily reminders.
- No settings UI or route for notifications. Settings (`web/app/pages/profile/settings.vue`) has
  Friends, Share, Account (including Reading goals), Customization, Owner and Session groups only.
- No generic service-worker payload contract, no notification threads/tag cleanup for multiple
  events, no `message`-based routing/clearing, no app badge (`setAppBadge` appears nowhere in
  `web/app`), no `pushsubscriptionchange` handling (resubscription today happens only through the
  import store when the page is open).
- `docs/THIRD-PARTY.md` has no row for browser push services; `docs/OPERATIONS.md` has no push
  runbook; the privacy notice (`web/app/legal/privacy.ts`, EN and DE) does not yet mention Web Push
  even though import push exists; `docs/legal-checklist.md` is the place to track that.

### 1.3 In-app signals, Realtime, email

- **In-app signals exist, but they are pull/manual and local to screens.** Header avatar lamp dot for
  a waiting follow request or buddy invite (`web/app/components/shell/Header.vue`); Home's compact
  follow-request row and recent likes (`web/app/components/home/Friends.vue`, `FriendsLikes.vue`);
  People's Requests segment auto-opens when a request waits; Settings Friends row shows the waiting
  count; buddy-read unread counts (`UnreadBadge`, `utils/buddyEntry.ts`); chapter/notes unread counts
  (`notes_summary`, `mark_notes_read`); owner error count. There is no in-app notification center or
  notification table.
- **Realtime is narrow.** Supabase Realtime Broadcast is used for live buddy reads
  (`web/app/data/buddyLive.ts`); Postgres changes on `import_jobs` is used while an import runs
  (`web/app/data/importJobFeed.ts`). No notifications use Realtime.
- **Email is only transactional/sign-in.** Supabase Auth sign-in codes and `waitlist-invite` (SMTP via
  Resend) exist. No member notification email or digest system exists.

## 2. Product events and current data

### 2.1 "Status update" / finished book

There is **no general status update table or likeable post** in Libellus. What exists:

- `activity` (`public.activity`): feed events of kinds `want`, `started`, `finished`, `abandoned`,
  `reviewed`, with `member_id`, `entry_id`, `session_id`, `on_day`, `visible_at` (settle window
  `social_config.settle_window`; imports are quiet via `private.activity_quiet()`). This is a
  visibility log for the Friends feed, not a user-authored status.
- `likes` (`public.likes`): `(member_id, session_id, created_at)`, primary key `(member_id, session_id)`;
  only on a `reading_sessions` row with `outcome = 'finished'`; `public."like"(p_session)` checks
  `private.like_allowed` (follow/visibility/private rules, show_finished) and blocks. There is no
  trigger on `likes`, no unlike notification, and no notification when a finish appears. Home
  already shows recent likes (`my_recent_likes`, `FriendsLikes.vue`, `stores/likes.ts`).
- So the owner's "likes on my status update / finished-book status update" maps cleanly to **a like
  on my finished reading session** (`likes` insert). If the owner later wants likes on reviews,
  chapter notes or new kind of short status post, that is a separate product/schema change.

### 2.2 Follow requests

- `follows`: `(follower_id, followee_id)` PK, `requested_at`, `accepted_at`, `declined_at`; simple
  `follow(p_member)` RPC creates an auto-accepted row for public accounts, or a pending row
  (`accepted_at is null and declined_at is null`) for private accounts; `answer_request` accepts or
  declines; `private.reachable`, `private.visible`, `private.blocked_either`, `private.social_of`
  encode the privacy rules. Existing trigger on `follows` only handles like cleanup on unfollow.
- A follow-request trigger can fire on `INSERT` (or pending transition) for a pending row, enqueue to
  the followee, and recheck still-pending at send time. Blocks/declines/accepted before send must
  suppress the push. Notification for "request accepted" is a candidate, not required by the owner's
  V1 request.

### 2.3 Reading goals

- `reading_goals` (`member_id` PK, `daily_pages` nullable, `weekly_pages`, `yearly_books`; at least
  one set; RLS own rows; direct authenticated grants) and `reading_progress_days`
  (`member_id`/session/day/ranges) exist. `home_reading_stats(p_today date)` computes pages today,
  streak, finished today and goal figures, but **the client passes its own local `p_today`**. There
  is no timezone column anywhere in the schema (the only `timezoneOffset` field seen is in imported
  Reado data parsing, not server scheduling).
- Consequence: a daily reminder needs a new per-member timezone (IANA name) and reminder/quiet-hour
  settings. Server cannot infer the member's local day reliably without it. If the member's timezone
  is missing, skip the reminder (do not guess), and refresh the timezone whenever the app saves
  notification preferences or resyncs a subscription.

### 2.4 Other event sources already in the schema

- **Chapter notes**: `room_messages` (room kind `notes`, `reply_to`, visibility `private`/`friends`/
  `public`/`members`, reactions via `react_to_note`) with `private.can_see_note` /
  `private.mutual_friends` rules; no notifications today.
- **Buddy reads**: `buddy_reads`, `buddy_read_members` (pending invite rows have `joined_at is null`,
  `invited_by`, `invited_at`), `buddy_messages` (with `reply_to`, sections, spoilers) and
  `buddy_reactions`; unread counts exist; no notifications.
- **Blocks**: `public.blocks`; block removes follows and likes; notifications must check
  `private.blocked_either` both on enqueue and at delivery time.

## 3. Trappist read-only findings

Trappist (`/Users/fabkho/code/trappist`, inspected read-only; no `.env`/secret files read, no
changes made) already ships push notifications to its PWA. Its main pieces:

| Area | Trappist files | What it does |
| --- | --- | --- |
| Core schema/migration | `supabase/migrations/20261220120000_web_push.sql` (574 lines), later `2027*` push migrations; snapshot `public.push_subscriptions`, `public.push_events`, `public.notification_prefs`, functions `save_/delete_push_subscription`, `push_wanted`, `push_enqueue`, `push_delivery`, `push_delivered`, `push_events_dispatch`, `push_events_resend`, `purge_push_events`, triggers `messages_push`, `connections_push`, etc. | `push_subscriptions` is per `profile_id` with endpoint/keys/user_agent, max 10, same-keys guard when another account on the same device takes over an endpoint; `push_events` is an outbox with recipient/kind/actor/subject FKs, `sent_at`/`error`, dedupe indexes (e.g. one birthday/admin/day), partial unsent index; `notification_prefs` has 13 boolean switches (requests/messages/accepts/feed comments/replies/reactions/polls/pinned/friend posts/groups/buddy replies/birthdays/orga mail) with defaults; one rules function `push_wanted` rechecked at send; triggers catch errors and never fail the source write. |
| Sending handoff | `push_events_dispatch()` trigger on insert, `pg_net` `net.http_post` to `push_function_url` from Vault with `x-push-secret`, body `{ "event_id" }` or `{ "event_ids": [...] }` for batches; cron `resend-push-events` every minute (unsent older than 90 s and younger than 1 h, limit 200), `sweep-push-events` daily (7-day purge); `birthday-push` at 06:00/07:00 UTC acting only at 08:xx Europe/Berlin with a per-admin/day unique index. | Proven outbox + kick + retry pattern; no per-kind scheduler beyond the fixed Berlin birthday case. |
| Edge Function | `supabase/functions/push/index.ts`, `payload.ts`; README "Push notifications locally" / "Production: enabling push" | Deno function with `verify_jwt = false` and shared-secret check, batches up to 100 events, concurrency 10, VAPID + RFC 8291 via `jsr:@negrel/webpush@0.5.0`, TTL 24 h, urgency high for messages; `payload.ts` maps kind → localized copy and deep link (actor display name only, never message text; media types/sizes; endpoints restricted to Google/Apple/Mozilla push hosts in tests); reports `push_delivered` and prunes 404/410 subscription ids. |
| Service worker | `web/public/push-sw.js` (`importScripts` from generated worker; tests in `web/tests/push-sw.test.ts`) | Handles push payload `{ kind, title, body, url, tag }`; validates same-origin paths; fallback notification for unreadable payloads; **one notification per thread** even where WebKit ignores `tag`: reads `registration.getNotifications()`, closes older notifications of the thread, shows a count (`3 neue Nachrichten`), closes others on tap; `message` events let the app clear a thread it has read or close a notification for the screen already open; `notificationclick` focuses/navigates an open window or opens a new one. |
| Client | `web/app/data/push.ts`, `web/app/stores/push.ts`, `web/app/plugins/push.client.ts`, `web/app/utils/pushNotifications.ts`, `web/app/pages/profil/einstellungen/index.vue`, `web/app/components/push/PushOfferCard.vue` | Framework-free data layer: browser support/install/blocked/off/on states, VAPID key validation, per-member device key, subscribe saves endpoint with user agent, disable unsubscribes + deletes row, sign-out deletes row before session end, `resync` on every start and foreground; prompt only from a tap; one-time prompt after a meaningful moment (first sent request/message) and an offer on the sign-up done screen; settings section with device row and 13 category switches; app badge via `setAppBadge` for unread messages + waiting requests; route/screen open clears the matching thread's notifications. |
| Tests/docs | `supabase/tests/push_test.sql`, `feed_push_test.sql`, `chat_groups_push_test.sql`, `birthday_reminder_test.sql`, etc.; `web/tests/push.test.ts`, `push-delivery.test.ts`, `push-prompt.test.ts`, `push-payload.test.ts`, `push-sw.test.ts`, `push-notifications.test.ts`; `docs/parity.md` "Push-Benachrichtigungen"; README setup/VAPID/Vault. | Excellent behavioral test matrix; parity section documents every kind/copy/tap/tag/default. |
| Native | `ios/` Swift WKWebView shell (no APNs/push code); no `android/` project. | Push is PWA-only in Trappist. Its parity note lists native APNs/FCM tokens as future work, not built. |

### 3.1 What to reuse / port vs. change

**Reuse the patterns (port code where it is domain-neutral):**

- Outbox table + rules function + recheck-at-delivery + idempotent kick + resend sweep + purge cron.
- Per-member preference row with nullable patch RPC and defaults; per-device toggle separate from
  categories; same-keys check on endpoint takeover; max devices; delete on sign-out/disable/404/410.
- Edge Function structure: shared-secret header, event claim/delivery RPC, batch/concurrency,
  localized copy map, display-name policy, endpoint host allowlist for tests, VAPID secrets in
  function env, Vault URL/secret for kick; structured counts in logs, no tokens/titles.
- Service worker: thread grouping and count, close-older-notifications workaround for iOS tag bug,
  clear-on-read/shown message protocol, safe same-origin URL validation, fallback notification,
  notificationclick focus/navigate. Keep Libellus' existing sw fallback behavior and test style.
- Client: permission only from a tap; device status states including iOS install instruction;
  per-member remembered choice; resync on start/foreground; sign-out cleanup; prompt after a
  meaningful moment (optional V1.1) and route-based notification clearing; app badge pattern.
- Docs/tests: parity table format, env/secret runbook, display-name privacy stance, Playwright
  stub pattern, pgTAP matrix (rules, blocks, prefs, dedupe, retries, gone subscriptions).

**Do not copy directly / change for Libellus:**

- Trappist's `profiles`, `connections`, `conversations`, `feed_posts`, `chat_groups`,
  `buddy_read_chapters` and their triggers have no equivalent in Libellus. Libellus has
  `auth.users`/`accounts`, `follows`, `reading_sessions`/`likes`/`activity`, `room_messages` notes,
  `buddy_reads`/`buddy_messages`. Write Libellus triggers/rules against these.
- Trappist uses `jsr:@negrel/webpush@0.5.0`; Libellus already has a tested dependency-free
  `webpush.ts`. Extract it to `supabase/functions/_shared/` and reuse it instead of adding a
  dependency.
- Trappist's birthday scheduler is fixed to Europe/Berlin and two UTC hours; Libellus needs a
  per-member IANA timezone, reminder time, quiet hours, daily-goal completion check and per-day
  dedupe.
- Trappist copy is German-first and chat/feed-specific; Libellus needs EN/DE app strings and
  notification copy in the app's voice (`web/i18n/locales/en.json` + `de.json` for UI; sender copy map
  for EN/DE).
- Trappist's default-on social categories are acceptable because its subscription was general
  notifications. Libellus' existing subscription was explicitly import-only (parity copy: "Nothing
  else."), so new categories must not be backfilled on.

## 4. Platform matrix (as of December 2026)

| Platform | Web Push / VAPID | Permission and install | Deep link / click | Limits and notes |
| --- | --- | --- | --- | --- |
| **iOS Safari tab (iPhone/iPad)** | Not available. `PushManager`/`Notification` are not available in a Safari tab (any iOS browser tab). | No subscribe path; show "add to Home Screen" instruction (already done by `pushSupport`). | — | Must be an installed Home Screen web app. A Home Screen bookmark that opens in the browser does not qualify. |
| **iOS installed Home Screen PWA** | Supported since iOS/iPadOS 16.4; delivered through **APNs** via standard Web Push (no Apple Developer account required). VAPID subject must be `mailto:` or `https:`. From iOS 26 the default "Open as Web App" on Add to Home Screen makes any installed site qualify; older iOS needs a manifest (`display: standalone`/`fullscreen`) — Libellus has it (`web/nuxt.config.ts` PWA manifest). | Permission prompt only after a direct user gesture inside the Home Screen app; without transient activation `subscribe`/`requestPermission` fails/resolves denied. Show install instructions in Safari tabs. | Classic flow uses `push`/`showNotification` and `notificationclick`; click/tag/close behavior is version-dependent on WebKit. iOS 18.4+ also supports **Declarative Web Push** (`{ web_push: 8030, notification: { title, body, navigate, ... } }`), where `navigate` opens the URL directly and does not require `notificationclick`; a mutable declarative push can still be adjusted by the worker. Use a payload that works in both paths and verify on device. | Every push **must** show a visible notification (WebKit gives ~30 s and revokes the subscription after repeated pushes without one; Safari ignores pushes that do not result in a notification). WebKit ignores `tag` replacement in many versions (bugs.webkit.org 258922); `close()` semantics vary by version (Trappist notes iOS 18.3+). Use Trappist-style thread close/count workaround and never rely on `tag` alone. TTL: a device off/airplane longer than TTL (24 h proposed) gets nothing. User Focus modes apply. Badging API (`setAppBadge`/`clearAppBadge`) exists since 16.4. |
| **Android Chrome browser tab or installed PWA** | Standard Web Push works (Chrome's FCM connection; no app code, no FCM SDK); VAPID pair same. | Browser permission prompt from a tap; installed PWA uses same Chrome profile subscription. | `notificationclick` works; `tag` replacement works; snapshot updates in place. | `setAppBadge` support on Android Chrome is limited—use if present, do not promise. Only HTTPS/localhost; Libellus is HTTPS. |
| **Existing Android APK (TWA)** | Libellus is a Bubblewrap Trusted Web Activity (`android/twa-manifest.json`, `android/app/src/main/AndroidManifest.xml`), not a WebView wrapper. It uses Chrome's engine; Web Push works through Chrome's push subscription. `enableNotifications: false` today means **Chrome shows the notification** using Chrome's identity and Android 13+ asks once for Chrome's notification permission. | Site permission is Chrome's site notification setting for `betterreads.de`; existing `docs/ANDROID.md` marks this "expected to work as in Chrome; not tried here". Verify with a signed-in member + VAPID build. | With delegation off, Chrome handles click/open; verify it returns to the TWA. | `enableNotifications: true` in `twa-manifest.json` enables Google's **notification delegation** (Bubblewrap adds `DelegationService` + Android 13+ `POST_NOTIFICATIONS` runtime permission): notifications use the BetterReads app name/icon and appear under Android App Info → Notifications. It is still Chrome's Web Push channel, not FCM SDK/native push; needs an APK rebuild/release (owner-only signing, `android/scripts/regenerate.sh`). Digital Asset Links (`web/public/.well-known/assetlinks.json`) already exist and do not change. TWA requires Chrome/verified origin; fallback is Custom Tab (`fallbackType: customtabs`). |
| **Desktop browsers** | Chrome/Firefox/Edge and Safari 16.1+ on macOS support Web Push. | Same permission API; not a product target but works for local testing. | Same as Android/desktop. | Useful for development; cannot replace iOS device verification. |
| **Native iOS app** | None exists in Libellus. | — | — | Native APNs/FCM is out of scope; Trappist does not have it either. |

**Android APK conclusion:** no native FCM or WebView work is needed. The existing TWA can carry
Web Push via Chrome immediately (verify on device). Enabling `enableNotifications: true` is a small
quality upgrade (native-looking notifications/permission) that can be a separate slice after the
web/SW behavior works; it is not a prerequisite for iOS or Android push. Any APK release stops at the
owner's signing step.

## 5. Recommended V1 event set and semantics

Keep V1 calm and high-signal. All copy carries only the actor's display name, no note/review text, no book title in the
notification payload unless the owner explicitly opts in (lockscreen privacy). Tap always opens an
in-app path; URLs are same-origin paths generated server-side, validated by the SW.

| Kind | Trigger / source | Who gets it | Default for new opt-in | Dedupe / rate rule | Tap target | Proposed EN / DE copy |
| --- | --- | --- | --- | --- | --- | --- |
| `follow_request` | New pending row in `public.follows` (`accepted_at is null and declined_at is null`, private target). Not for auto-accepted public follows, declines or withdrawals. | Followee, actor = follower | On | At most one event per pending request row; recheck pending/unblocked at send. | `/friends/people` (Requests opens first when waiting; optionally add a query param to force the segment) | EN title `New follow request`, body `{name} wants to follow you.`; DE title `Neue Anfrage`, body `{name} möchte dir folgen.` |
| `like` | New row in `public.likes` (like on a finished reading session). Only when the owner's entry is not hidden and `show_finished`/visibility rules hold. | Owner of the finished session, actor = liker | On | One per `(session, actor)` forever (unique dedupe key); unlike/re-like does not re-notify; no self-like possible. Optional hourly event cap per recipient. | `/friends` feed (later optional `?activity=<session>` highlight) | EN title `New like`, body `{name} liked your finished book.`; DE title `Neues Like`, body `{name} gefällt dein beendetes Buch.` (owner may refine wording) |
| `reading_goal` | pg_cron tick + per-member preferences: only members with `daily_pages` goal, `reading_goal` switch on, timezone stored, local time in reminder window outside quiet hours, and today's logged pages below `daily_pages`. | Member (no actor) | On only when member has set a daily goal and explicitly enabled notifications; no reminder without a daily goal | One event per member per local date (`dedupe_key = local date`); recheck at send: still below goal, not quiet hours, goal still set. Skip if goal met (including if met after enqueue). | `/` (Home reading cards; `/library` fallback if desired) | EN title `Time to read`, body `Your reading goal for today is still open — read a few pages?`; DE title `Zeit zum Lesen`, body `Dein Leseziel für heute ist noch offen – lies noch ein paar Seiten?` (owner may adopt the requested "Hey, you should probably start reading…" tone) |

**Semantics to pin:**

- Reminder time default **19:00 local**; quiet hours default **21:00–08:00 local**. A member can
  change reminder time and quiet hours in Notifications settings; the server validates IANA timezone
  via `pg_timezone_names`. If reminder time falls inside quiet hours, the UI prevents saving it (or
  clamps/skips); server also skips. Timezone is updated from the device's
  `Intl.DateTimeFormat().resolvedOptions().timeZone` when preferences are saved or a subscription is
  resynced; missing timezone means no reminder (never guess server-side).
- Goal condition: `pages_today < daily_pages` using the same page-count rule as `home_reading_stats`
  (`reading_progress_days` for that local date where `start_percent is null` and
  `end_page > coalesce(start_page, 0)`), with `daily_pages` non-null. Weekly/yearly-only members get
  no daily reminder in V1.
- **No general status updates**: "likes on status update" means likes on finished reads only.
- Import-done notifications stay exactly as today (`import-job` path, "Nothing else" promise). V1
  does not merge import into the new outbox unless a later slice decides to share the sender; keep
  the existing path working untouched.

### 5.1 Other candidate events (evaluated, not in V1)

| Candidate | Value | Privacy / noise | Recommendation |
| --- | --- | --- | --- |
| Follow request accepted (`follow_request_accepted`) | High for the requester, small addition to follow flow | Low noise; uses same block/visibility rules; actor = accepter | Good V1.1 candidate; also useful because request flows otherwise rely on opening People. Not required by owner's list. |
| Reply to my chapter note (`note_reply`) | High for notes users; addressed directly to the note author | Must use `private.can_see_note` / mutual-friends / blocks; never include text; high frequency in active threads → thread tag per note and at most one per note per hour, or batch | V2: needs visibility recheck and a "notes" preference; do not promise without an explicit toggle. |
| Reaction to my note (`note_reaction`) | Medium | Same visibility rules; reactions are low effort and noisy; Trappist defaults reactions off and caps one per post/hour | V2, default off. |
| Buddy-read invite (`buddy_invite`) | High: an invitation is directly addressed and time-sensitive | Pending `buddy_read_members` rows (`joined_at is null`, invited_by); must not leak the book if blocked? Inviter chooses invitees from accepted follows; still recheck block/read membership | V2 candidate (small, high value). |
| Reply/mention in a buddy-read thread (`buddy_reply`) | Medium-high for active reads | Only the comment author replied to; never counts toward "mentions" outside membership; spoiler-safe (no text); rumbles in busy reads, cap per read/section | V2, default on only if owner wants; use thread tag per read/section. |
| Friend finished the same book / both-read match (`both_read`) | High delight for a bookish app; `both_read`, `finished_same_book` already exist in `private` helpers | Requires careful privacy: only when both choose visibility, no "someone you don't follow"; can feel noisy (every finish hits multiple friends) and can expose reading speed | V2 experiment, default off; server only for accepted follows who show finished reads; maybe a one-time badge/feed card first, not push. |
| Friend finished a book (general) (`friend_finished`) | Medium community feel | Violates the calm proposal ("no notifications about other people's reading"; `docs/proposals/social.md` §2); high noise | Do not build. |
| Weekly goal reminder / digests | Medium retention | More noise, email/consent questions | Later, only with explicit opt-in. |
| Owner/admin ops alerts (errors, waitlist, feedback) | Owner-only convenience | Existing owner screens already show counts; keep in-app | Out of member scope; optional owner flag later. |

**Recommended V1 set: `follow_request`, `like`, `reading_goal`.** Add follow-request-accepted only if
the owner wants it now (small and safe); leave note/buddy/both-read candidates for measured V1.1.

## 6. UX, prompt, preferences and deep links

### 6.1 Where settings live

- **Settings, not Customization.** Customization (`web/app/pages/profile/customization.vue`) is
  device-local appearance (theme, accent, glass, reading layout, titles) and has no server writes.
  Notifications are account-level rules and device-level permission state.
- Add a new **Notifications** section in Settings (`web/app/pages/profile/settings.vue`, between
  Share and Account, or next to Friends if owner prefers) with a row opening a pushed page
  `/profile/notifications` (pushed-screen pattern like Ebooks/Customization/Errors; round Back,
  large title, groups). The page holds:
  1. **This device**: on/off/blocked/install/unsupported state and action (`Turn on for
     this device` / `Turn off for this device`); iOS Safari tab shows the existing Add-to-Home-Screen
     instruction; blocked explains browser/OS settings; no permission prompt on load.
  2. **What I get**: switches for Follow requests, Likes on my finished books, Daily reading goal
     reminder (disabled/hidden-with-hint when no daily goal is set). Offline handling follows the
     app rule (controls disabled with "Offline"; repository refuses writes).
  3. **Reading goal reminder** (when daily goal set): reminder time picker (default 19:00), quiet
     hours start/end (default 21:00–08:00), local time note; timezone is captured automatically and
     shown as the device's timezone (no manual timezone picker needed in V1).
  4. A short privacy line: browser push service (Apple/Google/Mozilla) carries the encrypted message,
     no note/review text; link to privacy notice. A quiet explanation that reminders fire once per
     local day and only if the daily goal is not reached.
- Also show a small inline "Daily reminder" toggle/time in the existing Reading goal sheet
  (`web/app/components/profile/ReadingGoal.vue`) or a row under Reading goals, so a member setting a
  goal sees the option. Keep one source of truth (same prefs RPC/store). Owner decision: page only
  vs page + inline goal sheet (recommended page + a single "Remind me" shortcut in the goal sheet
  only if scope allows; page is sufficient for V1).
- **Permission prompt behavior:** only on a member's tap (`Enable` in the page, `Notify me when it's
  done` on Import, optionally an inline goal reminder action). Never on page load/login. On iOS a
  direct gesture is mandatory. Existing import button stays and still asks only on tap. Do not add
  an automatic "enable notifications?" popup on app start in V1; if a contextual prompt is later
  desired (after first follow request or setting a goal), make it once per device/member with a
  "Not now" stored, like Trappist's prompt.
- **Multi-device:** preferences (`notification_prefs`) are per member; subscriptions are per device
  (max 10). Categories apply to all devices; turning off "This device" deletes only that device's
  subscription. Events fan out to all subscriptions of the member (standard); reading-goal events
  are one event per member/day, so multiple devices may each show one reminder (acceptable; later
  option "only most recently used device" if noise is reported). Signing out deletes this device's
  subscription before the session ends (existing `stopPush`); another member signing in starts off;
  saving an existing endpoint only transfers ownership when keys match the same browser.
- **Badges / actions:** V1 notifications are tap-only; no custom notification action buttons (iOS
  and Android support differ and actions add copy/test matrix). App icon badge via `setAppBadge` is
  supported on iOS 16.4+ and can be a follow-up using existing in-app counts (waiting follow
  requests + buddy unread; could also clear when the relevant screen opens). Do not promise badge
  parity on Android Chrome; treat as optional polish. The in-app dots/badges already exist.

### 6.2 Deep links and notification behavior

| Kind | URL | Thread/tag | Clear when read |
| --- | --- | --- | --- |
| `follow_request` | `/friends/people` | `follow-request` (collapse older requests?) | opening `/friends/people` |
| `like` | `/friends` | `like:<session_id>` (one thread per finished read) | opening `/friends` |
| `reading_goal` | `/` | `reading-goal:<local date>` | opening `/` (or next day naturally) |
| `import_done` (existing) | `/import` | `import-job` | existing behavior |

- SW validates URLs to same-origin app paths (existing `ownPath`; reject `//`, backslash, non-string,
  truncate 200 chars) and falls back to `/` or `/friends` for non-import events.
- Tap on an open window focuses it and navigates; with none, opens the URL (existing behavior;
  Trappist additionally posts a message so an open SPA window routes without a reload — optional
  polish). iOS 18.4+ declarative payload can carry `navigate` for direct opening; classic SW payloads
  remain the baseline. Never rely on `tag` alone on iOS; port Trappist's close-older-per-thread and
  count logic for `like`/request threads if multiple notifications accumulate.
- Reading a screen can tell the SW to close matching notifications (Trappist
  `trappist:push-clear`/`shown` pattern); nice-to-have in SW slice, not required for send/receive.
- If a member has blocked another, no notification is created or sent; if a block happens between
  enqueue and delivery, the sender rechecks and drops the event. No notification reveals content of
  a blocked/private member.

## 7. Architecture proposal

### 7.1 Choice: standard Web Push + Supabase, no vendor

Recommended: **standard Web Push (VAPID)** with Libellus' own WebCrypto encryption and one Supabase
Edge Function `push`. Reasons:

- Already in the repo and tested (`webpush.ts`, VAPID setup docs, subscription table, import push).
- No extra vendor/SDK/data processor/cost; aligns with the repo's privacy stance and self-hosted
  small-instance bias; APNs on iOS is reached through standard Web Push without an Apple Developer
  program account.
- OneSignal/FCM would add a third-party processor and SDK, still not remove the iOS Home Screen
  requirement or Safari-tab limitation, and would duplicate the existing subscription/VAPID work.
  Native APNs/FCM would require a native iOS app (does not exist) and at least an FCM project for
  Android while Trappist already shows TWA/PWA is enough. Keep OneSignal as a future option only if
  the owner wants vendor analytics/A-B tooling; not needed for these three events.
- Do not add `jsr:@negrel/webpush`; move Libellus' `webpush.ts` to `supabase/functions/_shared/`
  (or copy to the new function while sharing tests) and reuse it.

### 7.2 Data contract (proposed migration)

Additive migration only; existing `push_subscriptions` rows and `import-job` path untouched. Generate
`supabase/schema-snapshot/` with `pnpm schema:snapshot` after migration; add pgTAP tests.

1. **Tighten `public.save_push_subscription`** (replace function in new migration, no column
   changes): on conflict by endpoint, move ownership/update keys only when the caller is already the
   owner **or** the presented `p256dh`/`auth` match the stored browser subscription (same browser
   after another member signed in). With different keys, do not steal the endpoint (leave old row
   intact / reject or ignore silently like Trappist). Keep max 10 and locale update. Update
   `push_subscriptions_test.sql` to pin this.
2. **`public.notification_prefs`** (new table, RLS on, no direct grants; read/write through RPCs):
   - `member_id uuid primary key references auth.users(id) on delete cascade`
   - `follow_requests boolean not null default true`
   - `likes boolean not null default true`
   - `reading_goal boolean not null default true`
   - `goal_reminder_time time without time zone not null default '19:00' check (...)`
   - `quiet_start time without time zone not null default '21:00'`
   - `quiet_end time without time zone not null default '08:00'`
   - `timezone text` (nullable IANA name; validated in RPC against `pg_timezone_names`)
   - `updated_at timestamptz not null default now()`
   - RPC `get_notification_prefs()` → effective row/JSON plus `configured` flag (no row = legacy
     import-only subscriber; social/goal categories effectively off); RPC
     `set_notification_prefs(p_follow_requests boolean default null, p_likes boolean default null,
     p_reading_goal boolean default null, p_goal_reminder_time time default null,
     p_quiet_start time default null, p_quiet_end time default null, p_timezone text default null)`
     (nullable patch; validates timezone, times, and reminder not inside quiet window; creates row
     with explicit values/defaults on first call; raises `not_signed_in` etc.; returns effective row).
   - **Consent rule:** server `push_wanted` for social/goal kinds requires a prefs row (or an
     explicit opt-in flag); a missing row means only existing import push applies. Calling
     `set_notification_prefs` from the new Notifications screen is the explicit general opt-in.
3. **`private.push_events`** (outbox, no API grants; accessed by sender via public security-definer
   RPCs):
   - `id uuid pk default gen_random_uuid()`
   - `member_id uuid not null references auth.users(id) on delete cascade` (recipient)
   - `kind text not null check (kind in ('follow_request','like','reading_goal'))`
   - `actor_id uuid references auth.users(id) on delete set null`
   - `subject_id uuid` (finished `reading_sessions.id` for `like`; null otherwise)
   - `subject_date date` (local date for `reading_goal`)
   - `dedupe_key text not null`
   - `created_at timestamptz not null default now()`
   - `attempts integer not null default 0`
   - `claimed_at timestamptz` (or claim by `sent_at is null and claimed_at is null / lease`)
   - `sent_at timestamptz`, `error text` (≤ 500 chars)
   - `unique (member_id, kind, dedupe_key)`; indexes `(created_at)`, `(member_id, created_at)`, and
     partial `(created_at) where sent_at is null and error is null`.
   - Dedupe keys: `like`: `subject_id || ':' || actor_id` (one per actor per read); `reading_goal`:
     local date `YYYY-MM-DD`; `follow_request`: actor id plus request timestamp (one per pending row;
     re-request after removal may notify again). Delete events older than 7 days via pg_cron
     `purge-push-events`; events delete with the account by cascade.
4. **Rules (`private.push_wanted` / public RPC helper)** as one SQL function, called both on
   enqueue and at delivery:
   - recipient exists, actor exists and differs (for social), recipient has ≥1 subscription,
     preferences row exists and category enabled, `not private.blocked_either(recipient, actor)`,
     no hidden/deleted account rules.
   - `follow_request`: a pending `follows` row still exists (`follower_id = actor`,
     `followee_id = member`, `accepted_at is null`, `declined_at is null`) and target is still
     private/reachable.
   - `like`: `likes` row still exists; session still belongs to recipient via
     `reading_sessions`→`library_entries` (`not hidden`, `outcome = 'finished'`); owner's
     `social_settings.show_finished` still true; actor may still see it (`private.visible` or
     equivalent like rule); no block.
   - `reading_goal`: prefs `reading_goal` true, `daily_pages is not null`, timezone present; local
     date matches `subject_date`; local time in reminder window and not quiet; pages today < goal
     (same rule as `home_reading_stats`); recipient has subscription.
   - Optional per-member hourly cap (e.g. 20 events/hour) to bound fan-out; skip quietly when over
     (log counter only).
5. **Event producers** (triggers catch every error and only `raise warning`, never fail the source
   write, matching `activity_on_session` and Trappist):
   - `follows` AFTER INSERT (and optionally transition to pending): if pending → enqueue
     `follow_request` for `new.followee_id` actor `new.follower_id`.
   - `likes` AFTER INSERT: look up session owner → enqueue `like` for owner actor `new.member_id`
     subject `new.session_id`. (No trigger exists on `likes` today; add one.)
   - No `like` trigger for unlikes; no note/buddy triggers in V1.
   - Optional later V1.1: `follows` AFTER UPDATE when pending→accepted → `follow_request_accepted`
     for requester.
6. **Scheduler for daily goal:** `private.push_goal_reminder_tick()` every 15 minutes (or every 5
   for precision on 15-min reminder times; keep minute granularity) via pg_cron
   `push-goal-reminder`:
   - Select members with prefs row (`reading_goal` true, daily goal set, timezone not null), a
     subscription, local clock inside reminder window (`goal_reminder_time` to +14/15 min; or simply
     `local time >= reminder_time` and local date has no event yet), outside quiet hours.
   - Compute local date with `(now() at time zone p.timezone)::date`; check pages today below
     `daily_pages` (SQL helper mirroring `home_reading_stats` page rule on `reading_progress_days`)
     and local time not quiet; insert event with dedupe key local date (`on conflict do nothing`),
     which fires the dispatch trigger. No event if the goal is already met.
   - The sender rechecks at delivery; a member who reaches the goal between enqueue and send does not
     get the nudge. TTL for goal pushes short (e.g. 1–2 h, not 24 h) so a stale reminder does not
     arrive next morning; `reading_goal` events older than a few hours or with a stale local date are
     marked `error = 'stale'`.
7. **Kick / retry / settings:**
   - `private.push_settings` single row: `enabled boolean default false`, `function_url text`,
     per-kind switches (`follow_requests`, `likes`, `reading_goal` or one `enabled_kinds`), so the
     owner can roll out/disable from SQL. Vault `push_webhook_secret` (random; same value in function
     env `PUSH_WEBHOOK_SECRET`). `private.push_kick(p_event)` uses pg_net when enabled and secret/URL
     present (`Authorization: Bearer`/`x-push-secret` header), returns `off`/`unavailable`/`sent`
     like `import_push_kick`. Trigger on `push_events` AFTER INSERT kicks (after commit).
   - `private.push_events_resend()` every minute re-kicks unsent/unclaimed events 1–15 min old
     (limit e.g. 100; attempts cap 5), mirroring `import-job-push`; each kick is wrapped so one
     failure only logs a warning. `public.push_event_claim(p_event)` leases one unsent event for
     five minutes, increments `attempts` and returns a fresh `claim_token` (null when handled,
     leased, exhausted or older than 15 min); `push_event_release` / `push_event_delivered` are
     token-fenced, so a slow or duplicate sender cannot clobber a newer lease.
   - Push-service outcomes: 2xx counts sent; 404/410 and 400 `subscription_invalid` /
     `endpoint_not_allowed` (malformed keys or disallowed host) prune that subscription as gone;
     transient (0/429/5xx, including the 10 s timeout) keeps the event unsent for the minute
     sweep; other answers (e.g. 401/403) record `refused` without pruning the subscription. If no
     subscriptions or rules no longer wanted, mark handled with `no_subscriptions` /
     `not_wanted` so the resend loop stops. Return counts `{sent, gone, refused, later, skipped}`.
8. **Sender RPCs (public, security definer, `grant execute to service_role` only):**
   - `push_event_delivery(p_event uuid)` → event kind, recipient, actor display name (from
     `private.member_name`, stored at most 40; trimmed, inner whitespace collapsed, capped at 80; never email), subject id/date, `wanted` boolean (recheck rules),
     same-origin `url` path, `ttl_seconds`, subscriptions `[{id, endpoint, p256dh, auth, locale}]`.
     Returns null for unknown or already handled events.
   - `push_event_release(p_event uuid, p_token uuid, p_gone uuid[] default '{}')` clears the lease
     and deletes gone subscription ids only while `p_token` is the current claim token.
   - `push_event_delivered(p_event uuid, p_token uuid, p_error text default null, p_gone uuid[]
     default '{}')` marks `sent_at` (or `error`) and deletes gone subscription ids only while
     `p_token` is current; a stale token is a no-op.
9. **New Edge Function `push`** (`supabase/functions/push/`, `verify_jwt = false` in
   `supabase/config.toml`, shared `webpush.ts`; README):
   - Checks `x-push-secret`/Bearer against `PUSH_WEBHOOK_SECRET` in constant time; rejects 401.
   - Accepts `{ "event_id": "<uuid>" }` (and optionally `{ "event_ids": [...] }` batch for future
     goal ticks); per event it claims with `push_event_claim`, calls `push_event_delivery`,
     rechecks `wanted`, builds EN/DE payload from a copy map (never DB content), encrypts and
     sends to every subscription (concurrency limited, e.g. 5–10), then calls
     `push_event_release`/`push_event_delivered` with the claim token and gone ids. Payload JSON:
     `{ kind, title, body, url, tag, lang }`: actor display name in the body, `url` an own-origin
     path, `tag` a thread tag (may include the related item id or local goal date); never a note,
     review, book title or message text. Missing VAPID secrets → answer `{ "state": "off" }`
     without claiming, like import-job. Log one line per event with kind, counts and error codes
     only—no endpoint, keys, token, name, title or member id.
   - Secrets: existing `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (one pair for all
     Web Push on the origin, shared with import-job), new `PUSH_WEBHOOK_SECRET`; Vault URL/secret for
     kick. No secret in git/app bundle; only VAPID public key is in the build
     (`NUXT_PUBLIC_VAPID_PUBLIC_KEY`).
10. **Service worker (`web/public/sw-push.js`):**
    - Generalize payload handling: title/body/url/tag/lang/kind; fallback remains `BetterReads`;
      validate path (exist `ownPath`, fallback `/` for non-import, keep `/import` for import);
      `renotify`/tag behavior; port Trappist's thread list/close/count workaround for iOS (keep
      `registration.getNotifications()`/`close()` safe) and optional messages to clear threads when
      the member reads the matching screen; keep existing click focus/navigate and add `navigate`
      for iOS declarative payloads if tested. Test in `web/tests/push-worker.test.ts` with a fake
      `registration`/`clients`.
    - Keep `public/_headers` `no-cache` for `/sw-push.js`; no new SW file needed.
11. **Client layer:**
    - Generalize `web/app/data/pushSubscription.ts` into a shared `data/push.ts` (or extend it
      without breaking import) with states `unconfigured`/`unsupported`/`install`/`blocked`/`off`/`on`,
      VAPID key validation (existing 65-byte check), `enable`/`disable`/`resync` (resync on every
      signed-in start and foreground; updates keys/locale; does not auto-enable general categories),
      sign-out cleanup (existing `stopPush`, keep old `libellus.push-notify` compatibility for import
      subscribers but do not derive general prefs from it), and new repository calls
      `get_notification_prefs` / `set_notification_prefs`.
    - Store `stores/notifications.ts` (or extend `importPush`), Pinia; keep pages/components free of
      Supabase calls; timezone via `Intl.DateTimeFormat().resolvedOptions().timeZone`; save prefs
      with debounce/explicit taps; offline writes refused and controls disabled ("Offline").
    - New Settings section/page and i18n keys EN/DE (`web/i18n/locales/en.json` + `de.json`, run
      `pnpm i18n:translate` per `docs/i18n/README.md`); `data-testid`s on every control and state;
      a11y scan for the new screen; expose `notifications` in Settings copy.
    - Feature flag for staged rollout: new build-time `NUXT_PUBLIC_NOTIFICATIONS` (`off` default,
      `owner` gate similar to `bookSheet`, `all`), plus existing `NUXT_PUBLIC_VAPID_PUBLIC_KEY`
      presence. Existing import push remains available independent of the new flag. Document new
      build env row in `docs/SETUP.md`.
12. **Logging/analytics:** no analytics vendor. Function console logs aggregate per-event result
    (kind, counts, status class); database logs warnings only on enqueue failure. Never log member
    IDs with names/endpoints? Keep member/subject IDs out of public logs where possible; existing
    import logs job id and subscription id in warnings—new plan prefers event id/kind only. No PII,
    no note/review text, no notification body in logs. Event rows purged 7 days; subscriptions live
    until deleted/404/account cascade.

### 7.3 Privacy, safety, reliability checklist

- **Consent:** existing import-only subscribers keep import notifications; social/goal categories
  require an explicit prefs row created by the member via the new screen/action. Defaults for new
  opt-ins: follow requests on, likes on, goal reminder on only when daily goal set; payload copy
  carries only the actor's display name, event kind and same-origin link/thread tag (related id or
  goal date), never note/review/book title/message text.
- **Blocks/privacy:** `private.blocked_either` on enqueue and delivery; respect `social_settings`
  (`show_finished`, private accounts, hidden entries); pending follow still pending; like still
  exists and is visible; goal reminder never sends for members without timezone/goal; declining or
  accepting before send suppresses pending request push; unlike/unfollow/block before send suppresses.
- **No secret leakage:** VAPID private key, webhook secret, endpoint/keys never in git, build bundle,
  logs, prompts or docs. `.env`/auth files never read by agents.
- **Retry/idempotence:** unique dedupe, token-fenced claim lease, `sent_at` set once, 404/410 and
  400 malformed/disallowed targets prune, transient retry via minute sweep, no duplicate goal
  event per local day; sender rechecks rules at send time;
  source writes never fail because push failed (triggers catch warnings).
- **Noise:** per-event dedupe; optional hourly per-member cap; goal only when daily goal unmet; no
  general friend-activity notifications V1; quiet hours honored; short TTL for goal pushes.
- **Account lifecycle:** account deletion cascades subscriptions/prefs/events; sign-out deletes only
  that device's subscription; disable on device unsubscribes browser and deletes row; max 10 devices;
  endpoint takeover requires matching browser keys.
- **Migration safety:** additive tables/functions/triggers/cron; replacing
  `save_push_subscription` keeps signature/grants; no destructive change to existing rows; snapshot
  regenerated; pgTAP + stack tests against a throwaway stack only.

## 8. Implementation slices (worker-sized)

Assume one feature branch, one throwaway Supabase stack per DB worker (`docs/DEVELOPMENT.md`), tests
with each slice (repository/pgTAP; one Playwright flow only for the critical member-visible settings/
subscription path). DB slices with migrations are sequential on one stack; read-only/UI slices can
run in parallel once contracts are fixed. Feature flag stays off until slice P8.

| ID | Size | Scope / files | Tests / done when | Depends / parallel |
| --- | --- | --- | --- | --- |
| **P1** | S | Extract `webpush.ts`/`vapid_keys.ts` into `supabase/functions/_shared/` and update `import-job` imports; no behavior change; add `push` README contract stub for payload/RPC? (or leave stub to P3). | Existing `import-job` webpush/push tests pass; import job unaffected. | None; can start immediately, parallel with P2/P4. |
| **P2** | M | Migration 1: extend/tighten `save_push_subscription` (same-key takeover); add `notification_prefs` + get/set RPCs with timezone/quiet validation; add `private.push_events`, indexes/dedupe, `push_wanted`, `push_enqueue`, claim/delivery/delivered RPCs, `push_settings`, kick/resend/purge functions + triggers/cron skeleton (disabled by default). Update snapshot. | pgTAP: schema/RLS/grants, prefs defaults/validation, consent (no row = off), dedupe, rules, kick off/unavailable/sent, resend window, purge, account cascade; `pnpm schema:snapshot` committed. | Needs contract fixed (this doc); one DB worker at a time. Can overlap P1/P6/P7 contract work. |
| **P3** | M | New `supabase/functions/push` (shared secret check, delivery/recheck, EN/DE payload map, fan-out + concurrency, gone prune, delivered report), `supabase/config.toml` `[functions.push] verify_jwt=false`, function README + tests with fake DB/fetch + request secret tests. | Deno unit tests pass; `deno check` equivalent per repo; no external dependency; logs contain no secrets/PII. | P1, P2 RPC contract; can be developed against stubbed RPCs in parallel with P4/P5 once contract frozen. |
| **P4** | S | Event triggers: `follows` pending insert trigger for `follow_request`; `likes` insert trigger for `like`; warning-safe exception handling. pgTAP: pending vs auto-accepted, blocks, private, dedupe, unlike/decline before send (delivery recheck), self-like impossible. | pgTAP + snapshot updated; existing social tests still pass. | P2; serialized after P2 migration (same stack/feature branch). |
| **P5** | M | Reading-goal scheduler: `private.push_goal_reminder_tick()` + cron every 15 min; local-date/page-today SQL helper mirroring `home_reading_stats`; quiet hours/reminder window/timezone/DST tests; goal met skip, no daily goal skip, dedupe per local date, stale handling. | pgTAP with fixed timestamps/timezones (e.g. Europe/Berlin DST, UTC, half-hour zone), no duplicate event on rerun; snapshot. | P2; after P2/P4; can parallel P6/P7/P8 UI. |
| **P6** | M | Service worker v2: generalize `web/public/sw-push.js` payload; thread close/count workaround ported from Trappist, safe URL fallback, click/navigate behavior, optional clear/shown messages; extend `web/tests/push-worker.test.ts` (fake registration with getNotifications/close, iOS tag bug simulation, unreadable push, malicious URLs). | Existing import worker tests plus new multi-kind tests pass; `pnpm test:unit`; manual worker inspection. | Contract from P3/P2; can start after payload contract fixed; parallel P4/P5. |
| **P7** | M | Client push/prefs data + store: generalize `data/pushSubscription.ts` → shared `data/push.ts` (support states, enable/disable/resync, key validation, timezone, prefs RPCs, old import key compatibility), `stores/notifications.ts`, wire session resync/foreground/signout; unit tests + stack tests for RPCs and store states (permission only on tap, blocked/install/unsupported, another member starts off, timezone saved, offline refuses). | Vitest unit + stack tests pass; import push store/tests keep passing (refactor or adapter). | P2 RPCs; parallel P6/P8; one owner of `data/pushSubscription.ts`. |
| **P8** | M | Settings Notifications UI: new section component + pushed page `/profile/notifications` (device row, categories, reminder time/quiet hours, iOS install instructions, blocked/unsupported, privacy line), Settings row, optional ReadingGoal shortcut; EN/DE strings + `.i18n-kit.lock.json`; `PNG`/a11y/offline patterns; `NUXT_PUBLIC_NOTIFICATIONS` flag (`off`/`owner`/`all`). | `pnpm check:sfc`, i18n parity, new unit/e2e flow (mocked PushManager like `import-push.spec.ts`; permission only on tap; toggles persist; iOS tab install note; offline disabled); a11y scan dark theme; docs parity entry. | P7 (store), P2 RPCs; parallel P6/P5. |
| **P9** | S | Android TWA: set `enableNotifications: true` in `android/twa-manifest.json` (and regenerate via `android/scripts/regenerate.sh` so `DelegationService`/POST_NOTIFICATIONS land in manifest), update `docs/ANDROID.md`; verify existing TWA with push first (Chrome fallback), then delegated build on a device/emulator with signed-in member; stop at unsigned build for owner signing. | Manifest check; device notes in docs/TESTING or parity; no signing key handling; existing assetlinks unchanged. | Server/SW deployed enough to test; independent of P8; owner release for Play. |
| **P10** | S | iOS PWA verification: on real iPhone/iPad installed Home Screen app (iOS 16.4+ and current iOS): permission from tap, receive follow/like/goal while backgrounded/killed, tap deep links (classic and declarative if included), thread/tag behavior, quiet-hours/timezone, badge if included; write device notes and any fixes. | Device result documented; no code changes unless a bug slice is opened. | P2/P3/P5/P6 deployed to a preview/staging build; after P8/P9 not required. |
| **P11** | S | Docs/legal/ops and release flag: update `docs/SETUP.md` (VAPID already listed for import; add push function deploy, Vault `push_function_url`/`push_webhook_secret`, function secret, `NUXT_PUBLIC_NOTIFICATIONS`, enable steps), `docs/OPERATIONS.md` (kill switch, per-kind switches, resend/purge crons, key rotation invalidates subscriptions, pruning, log reading, test command), `docs/THIRD-PARTY.md` + README processor/data table (Apple APNs/Google FCM/Mozilla push services: endpoint + encrypted payload + timing/IP; no content read; no account shared), privacy notice EN/DE + `docs/legal-checklist.md`, `docs/parity.md`, maybe `docs/ANDROID.md`; rollout checklist. | `node scripts/check-docs.mjs`, `web/tests/legal.test.ts` if legal copy changes; docs reviewed; release steps prepared. | Near end; can start after P2/P3 contract, finishes before enabling flag. |

**Dependencies/parallelism:** contract (this document) first; P2 is the critical DB path and P2→P4/P5
are serialized on the stack (snapshot generated once per migration); P1/P3/P6/P7 can proceed in
parallel after the contract, with P8 after P7. P9/P10 verification can run once server+SW are
deployed to a preview/staging environment. Keep one owner per shared file (`sw-push.js`,
`pushSubscription.ts`, `en.json`/`de.json`, migration directory) to avoid conflicts.

**Main risks and mitigations:**

- **iOS platform quirks** (permission gesture, must-show-notification, tag replacement, click
  behavior, killer of idle workers): follow Trappist's proven patterns, keep payloads short/TTL
  sensible, test on a real installed device early (P10), provide declarative payload/navigate if
  needed, never rely on `tag`.
- **Consent/backlash from existing import subscribers:** explicit opt-in prefs row and separate
  import path; UI copy and privacy notice explain what is sent.
- **Timezone/DST bugs:** store IANA timezone, test half-hour zones and DST transitions, recompute
  local date/time in SQL with `AT TIME ZONE`, short TTL, no send without timezone; reminder UI
  prevents invalid/quiet overlap.
- **Duplicate/spam pushes:** unique dedupe keys, claim lease, recheck-at-delivery, per-member hourly
  cap, no friend-activity V1, goal once per local day and only when unmet.
- **Endpoint takeover/leaks:** tighten `save_push_subscription` same-keys rule; RLS/no direct table
  writes; no endpoints/keys in logs; 404/410 pruning.
- **TWA release friction:** verify existing Chrome fallback first; delegation APK requires owner
  signing/release; do not block web/iOS V1 on it.
- **Migration/CI:** additive only; snapshot generated; migration only adds a file; CI pgTAP +
  Vitest; no full typecheck by workers; legal/privacy docs kept in sync.
- **Rollback:** server `private.push_settings.enabled = false` (and per-kind off) stops all new
  sends/retries; set client flag `off`; existing import push remains; keep tables/functions (no
  destructive rollback); VAPID key rotation is a last resort that invalidates all subscriptions and
  requires members to re-enable.

## 9. Setup / operations / legal impact

- **Setup (`docs/SETUP.md`):** existing VAPID env row expands from import-only to all Web Push; add
  `[functions.push] verify_jwt = false` deploy step; function secrets (`VAPID_PUBLIC_KEY`,
  `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `PUSH_WEBHOOK_SECRET`); Vault secrets
  `push_function_url` and `push_webhook_secret`; enable `private.push_settings`; build var
  `NUXT_PUBLIC_NOTIFICATIONS`; note local stack has no secrets → sender answers off and tests stub it.
- **Operations (`docs/OPERATIONS.md`):** push runbook: check/set kill switch and per-kind switches,
  rotate webhook secret, test an event by hand (service-role RPC/curl without printing secrets),
  inspect event counts/errors, resend/purge crons, 404/410 pruning, VAPID key rotation warning
  (new pair invalidates all subscriptions), log redaction, Android APK delegation release note.
- **Third-party / privacy:** `docs/THIRD-PARTY.md` add a row for browser push services (Apple APNs,
  Google FCM/Chrome push, Mozilla autopush; they receive the subscription endpoint, encrypted
  payload, VAPID subject contact and normal metadata such as timing/IP; they cannot read payload
  content; no member email/name goes beyond the encrypted notification; VAPID subject is the
  operator's `mailto:`). Update README "Where your data lives" if processors list expects a row;
  update privacy notice `web/app/legal/privacy.ts` EN/DE (and legal checklist version date) to cover
  push subscriptions, prefs/timezone, push service processors, and deletion/retention (including the
  existing import push omission).
- **Parity (`docs/parity.md`):** document Notifications screen/state/copy/test IDs, event copy/tap/
  thread/quiet-hours behavior, Settings location, iOS install note, import push unchanged.
- **i18n:** app UI strings EN → DE via `pnpm i18n:translate` and reviewed; sender copy map EN/DE
  with tests; no hardcoded UI strings.

## 10. Open decisions for the owner

Recommended defaults in **bold**.

1. **V1 event set:** **follow request received + like on finished read + daily reading-goal
   reminder**, or include follow-request-accepted now? Recommended: the three; add accepted only if
   wanted (small, low noise).
2. **Existing import subscribers:** **do not auto-enrol into social/goal pushes**; require explicit
   opt-in in new Notifications screen. (The import button's copy promised "Nothing else".)
3. **Defaults for new opt-ins:** **follow requests on, likes on, goal reminder on when a daily goal
   exists; reminder 19:00 local; quiet hours 21:00–08:00 local.** Should goal reminder default on
   only after the member saves a goal, or always on until toggled? Recommended: on whenever daily
   goal set and member opted in; off otherwise.
4. **Goal reminder condition:** **send when today's logged pages < daily goal** (including partial
   progress); skip if goal met. Alternative: only when zero pages logged today. Weekly/yearly-only
   goals get no daily reminder in V1.
5. **Likes copy/privacy:** **display name + "liked your finished book", no book title** in payload.
   Include book title if owner prefers richer copy? Recommended no (lockscreen privacy); tap opens
   Friends feed. Dedupe one per actor/session; optional cap per hour.
6. **Settings placement:** **new Settings → Notifications section → pushed `/profile/notifications`
   page** (not Customization). Page only vs also an inline "Remind me" shortcut in the Reading goal
   sheet: owner preference; page is enough for V1.
7. **Prompt policy:** **settings/import taps only; no automatic prompt on start in V1.** Optional
   later one-time contextual card after first goal or first follow request.
8. **Android APK:** **verify current TWA Web Push; then enable `enableNotifications: true` as a
   separate owner-signed APK release**; if owner wants no APK release now, Chrome fallback still
   works in the existing APK. (No native FCM.)
9. **Badges / actions:** **V1 tap only, no notification action buttons; app badge deferred** (or
   follow-requests-only badge as optional polish). Recommended defer.
10. **V2 candidates:** follow accepted, note replies, buddy-read invites/replies, both-read match;
    review after V1 usage. Do not build friend-finished or general activity pushes (calm stance).
11. **Third-party:** **standard Web Push + Supabase only** (no OneSignal/FCM). Confirm no vendor
    exception needed.
12. **Notification copy:** approve EN/DE copy in §5 (especially the reading-goal nudge tone and like
    wording) before P8/i18n freeze.

## 11. Verification plan (once implemented, not this task)

- **pgTAP:** prefs defaults/timezone validation/quiet window; same-keys endpoint rule; rules for
  each kind (pending follow, block, hidden/finished like, goal unmet/met, missing timezone, quiet
  hours, timezone/DST); dedupe + unique indexes; kick off/unavailable/sent; resend window/attempt cap;
  gone subscription pruning; cascade on account delete; RLS/grants.
- **Deno function tests:** secret rejection; payload copy EN/DE; no text/PII; fan-out concurrency;
  201/404/410/429/5xx outcomes; delivery/recheck; missing VAPID answers off; no secret in logs.
- **Vitest data/store/unit:** support states incl. iOS install/blocked; permission asked only from
  tap; resync/refresh; per-member storage and old import key; prefs RPC round-trip/timezone/offline;
  SW worker fake tests for multi-kind, thread cleanup, unsafe URL fallback, unreadable payload.
- **Playwright (one critical flow):** Settings Notifications with stubbed PushManager (like
  `web/e2e/import-push.spec.ts`): tap enable, prefs persist, iOS tab install note, blocked note,
  offline disabled, goal time/quiet inputs; existing `import-push.spec.ts` stays green.
- **Device notes:** iPhone/iPad Home Screen installed (current iOS and 16.4 if available) and Android
  (Chrome PWA + current TWA APK; delegated APK after release): receive within background/killed,
  tap opens the right screen, thread replacement, quiet hours/timezone, Android 13 permission
  prompt, signed-out device receives nothing.
- **Docs checks:** `node scripts/check-docs.mjs`, i18n parity, legal test if privacy copy changes;
  no full typecheck required unless repo CI requires.
