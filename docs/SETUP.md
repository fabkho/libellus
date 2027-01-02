# Setting up the owner's instance

How the one BetterReads instance (betterreads.de) is put together, as steps its owner takes once:
a Supabase project for the data and sign-in, and the web app as static files on Cloudflare Pages.
Both are on free tiers that are plenty for a handful of readers. The same steps stand up a
replacement when the hosted project is gone ([OPERATIONS.md, Restoring](OPERATIONS.md#restoring));
what runs where today is in [HOSTING.md](HOSTING.md).

What it ends up as: an instance at its address where sign-up needs an invite code the owner mints,
sign-in is a six-digit code by email, and every member's Library is hers alone.

Contents: [What you need](#what-you-need) · [1. Supabase](#1-supabase) ·
[2. Email](#2-email) · [3. The web app on Cloudflare Pages](#3-the-web-app-on-cloudflare-pages) ·
[4. The address](#4-the-address) · [5. The first account](#5-the-first-account) ·
[Optional pieces](#optional-pieces) · [Every setting](#every-setting) · [Updating](#updating) ·
[What was verified](#what-was-verified)

## What you need

- A [Supabase](https://supabase.com) account and the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started).
- A [Cloudflare](https://cloudflare.com) account (or another static host, see below).
- An SMTP account to send the sign-in codes from (any transactional mail provider, or a mail host).
- Node 24 and pnpm, Python 3 and curl (the invite script), and a clone of this repository.

Run everything below from the repository's root unless it says otherwise.

## 1. Supabase

1. **Create a project** in the Supabase dashboard (the instance's is in `eu-central-1`). Note
   its **project ref** (the `<ref>` in `https://<ref>.supabase.co`) and the database password.
2. **Link and push the schema.** The migrations in `supabase/migrations/` create everything: tables,
   rules, row-level security and the functions the app calls.

   ```sh
   supabase login
   supabase link --project-ref <ref>
   supabase db push --remote --yes  # applies supabase/migrations/*, in order
   ```

   They also enable the extensions they need (`citext`, `unaccent`, `pg_cron`; `pg_net` when it is
   available). `pg_cron` runs two clean-ups: sign-ups that never proved their address (hourly) and
   the record of synced offline writes (daily). Nothing else needs to be switched on.
   They also create the one **Storage bucket**, `avatars` (private, 256 kB a file, WebP and JPEG),
   with its policies: a member's profile photo (#156), which only she can read or change. Storage is
   on in every Supabase project; there is nothing to set up in the dashboard, and the photos are not
   in the nightly backup ([OPERATIONS.md](OPERATIONS.md#backups)).
   `supabase/seed.sql` (the local dev invite and member) is **not** pushed: it only runs locally.
3. **Auth settings** (Authentication in the dashboard). BetterReads signs in with a six-digit code,
   never a link, so the code stays inside the installed app.
   - *Sign In / Providers → Email*: Email enabled; **Confirm email on**; **Email OTP length 6**;
     Email OTP expiration 3600 seconds. Every other provider off.
   - *Sign In / Providers → User Signups*: **Allow new users to sign up on**. That is safe: the
     invite check is in the database (a sign-up without a valid code is rolled back), so nobody gets
     in without a code the owner made.
   - *URL Configuration*: **Site URL** `https://<the address>`; add it (and
     `https://<project>.pages.dev` and any alias of the address that is used too; the owner's instance keeps
     `https://libellus.fabkho.dev`, its first address) under Redirect URLs. The codes don't
     use links, but Supabase builds a few addresses from these.
   - *Emails → Templates*: for **Magic Link** and for **Confirm signup**, subject
     `Your BetterReads sign-in code` and the body of `supabase/templates/magic_link.html` (it shows
     `{{ .Token }}`, the six digits, and no link). Both need it: the first mail of a sign-up is the
     confirmation, every later one the magic link. Supabase lets you edit the templates once
     custom SMTP is set up (step 2). The body is a designed mail (BetterReads' wordmark, colours and
     code cell, light and dark), so paste the whole file, from `<!doctype html>` to `</html>`, into
     the dashboard's HTML source field, not a rewrite of it. It is generated from
     `design/tokens.json` (`cd design && pnpm emails`; [DEVELOPMENT.md](DEVELOPMENT.md#emails)): when
     the design or its copy changes, paste the new file again into both templates. The subject lives
     only in the dashboard (and in `supabase/config.toml` for the local stack); the file does not
     carry it. **The mail is German or English** (the file holds both, as one Go template that branches
     on `{{ index .Data "locale" }}`), so the subject is a template too, the one in `supabase/config.toml`
     (`{{ if eq (index .Data "locale") "de" }}Dein Anmeldecode für BetterReads{{ else }}Your BetterReads
     sign-in code{{ end }}`): paste that line, not a plain subject. Auth renders subjects as templates in
     the local stack (checked); send yourself a code from the hosted project once to see the subject is
     not shown with the `{{ … }}` in it, and if it is, use the plain English subject until it renders. `cd web && pnpm email:preview` shows how it looks, with a sample code, before it is pasted.
4. **Keys.** *Project Settings → API keys*: the **Project URL** and the **publishable** key
   (`sb_publishable_…`; the legacy *anon* key is the same kind of key and lands in the same
   `NUXT_PUBLIC_SUPABASE_ANON_KEY`) go into the web app (step 3); they are public, the database's
   row-level security decides what they can do. The **secret** key (`sb_secret_…`; the legacy
   *service_role* key) is only for the owner's scripts (step 5): never put it into the web app or
   anywhere it could be read.

Free-tier projects are paused after a week without any request; a paused project is woken up from
the dashboard.

## 2. Email

Supabase's built-in mail only delivers to the project's team members and only a few an hour, so
real members need an SMTP server of the owner's: *Authentication → Emails → SMTP Settings* → Enable
custom SMTP, with the provider's host, port, user and password, a **sender address** on a domain
verified with that provider (e.g. `books@example.org`) and a **sender name** (e.g. `BetterReads`).
Then set the templates (step 1.3). Send yourself a code from the app (step 5) to check it arrives.

## 3. The web app on Cloudflare Pages

*Workers & Pages → Create → Pages → Connect to Git*, pick `fabkho/libellus`, then:

| Setting | Value |
| --- | --- |
| Framework preset | None |
| Root directory | `web` |
| Build command | `pnpm generate` |
| Build output directory | `dist` |
| Environment variable `NODE_VERSION` | `24` |
| Environment variable `NUXT_PUBLIC_SUPABASE_URL` | `https://<ref>.supabase.co` |
| Environment variable `NUXT_PUBLIC_SUPABASE_ANON_KEY` | the publishable key |

Put the two Supabase values on **Production** only if branch previews should not reach the data
(they then show the signed-out screens and cannot sign in); the instance does that. Nothing
else is required: without `LIBELLUS_REGAL` the build has no private dependencies. The optional
variables are in [Every setting](#every-setting).

Save and deploy. Pages builds every push to its production branch, and a preview of every other
branch. `web/public/_headers` gives the app its security and cache headers; its
Content-Security-Policy string comes from `web/app/utils/csp.ts` (written into `_headers` by
`pnpm generate`/`pnpm csp:headers`) and only reports (nothing is blocked), to the `/csp-report`
Pages Function when the two Supabase values below are set (production only; previews accept and
drop the reports). It names `*.supabase.co`, so a Supabase on a custom domain needs adding to
`connect-src` there before you ever enforce it.

**Another static host** works the same: build with `pnpm install && pnpm generate` in `web/`, serve
`web/.output/public` (also linked as `web/dist`), and answer every unknown path with `200.html` or
`index.html` (the app shell, it routes in the browser; status 200, a host that answers with a 404
shows the same page but a wrong status to link previews and crawlers). The build has no
`404.html`; Pages' SPA fallback depends on that. The two `NUXT_PUBLIC_*` variables have to be set
in the build's environment: they are baked into the files.

## 4. The address

In the Pages project, *Custom domains → Set up a domain*, and follow it (on a zone in the same
Cloudflare account it adds the DNS record itself; elsewhere a `CNAME` to `<project>.pages.dev`).
Then put the address into Supabase's Site URL and Redirect URLs (step 1.3). The app needs nothing
else: it uses relative addresses and asks Supabase at the URL it was built with.

## 5. The first account

BetterReads is invite-only, so the first code comes from the secret key, on the owner's machine:

```sh
export SUPABASE_URL=https://<ref>.supabase.co
export SUPABASE_SERVICE_ROLE_KEY=<the secret key>
scripts/create-invite-code.sh --label "me"                 # one use, 14 days; prints the code
```

Open the address, **Sign up** with the owner's email and the code, and type the six digits from the mail.
The code is spent once the address is proved. More are made the same way for the people invited
(`--uses 5 --days 30`, `--code HELLO-BOOKS`, `--days 0` for never expiring); `--help` says the rest.
A code with many uses and no expiry, shared openly, is as close to open sign-up as BetterReads gets.

Install it: Share → Add to Home Screen on an iPhone, Install app in Chrome on Android. Then name the
owner, in the database and in the web build, once ([OPERATIONS.md, The owner](OPERATIONS.md#the-owner)).

## Optional pieces

**Goodreads rating** under a Book's facts. The `goodreads-rating` edge function asks Goodreads
server-side and caches the answer for 30 days (`supabase/functions/goodreads-rating/README.md`):

```sh
supabase functions deploy goodreads-rating                       # verify_jwt = false comes from supabase/config.toml
supabase secrets set LIBELLUS_SITE_URL=https://<the address>    # optional: named in its User-Agent
```

Without it the line simply never shows. Deploy functions by name: `supabase functions deploy` alone
would also deploy `regal-export`, which only the owner's instance uses.

**GIF notes in Notes.** The GIF chip calls the authenticated `klipy-gif` edge function, which keeps the KLIPY key
server-side and applies the strict content filter (`supabase/functions/klipy-gif/README.md`). Deploy the function and
set its secret once; there is **no new web/Pages environment variable**:

```sh
supabase functions deploy klipy-gif                       # verify_jwt = false comes from supabase/config.toml; the function checks the caller
supabase secrets set KLIPY_API_KEY=<the key>              # function secret only, never a web build variable
```

Without the key the function asks KLIPY nothing and the picker cleanly says GIF search is unavailable; upstream and
offline failures use the same member-facing error state. The function's 30 calls/min member limit is independent of
the Notes photo+GIF posting limits. Privacy and the `static*.klipy.com` image host are in [THIRD-PARTY.md](THIRD-PARTY.md).

**Link previews of a shared reading page.** A member can turn on a public reading page and hand out
its link (#171). The page and its Book cards work without anything extra; what the `reading-page-og`
edge function adds is the picture a chat app shows beside the link
(`supabase/functions/reading-page-og/README.md`):

```sh
supabase functions deploy reading-page-og                         # verify_jwt = false, fonts bundled: both from supabase/config.toml
```

No secrets: the runtime provides `SUPABASE_URL` and the publishable key
(`SUPABASE_PUBLISHABLE_KEYS`; legacy `SUPABASE_ANON_KEY`). Without it the preview falls back
to the Book's cover or the app icon.

**Contact messages → Linear issue tracker** (off until configured). Eligible Contact messages (bug, feature request,
something else; `report` rows stay out unless `include_reports` is turned on) are queued in
`private.feedback_linear_queue` and synced to team ENG's Triage state by the `feedback-linear` edge function;
`public.feedback` and the owner inbox stay the source of truth (docs/OPERATIONS.md, "Member feedback → Linear";
supabase/functions/feedback-linear/README.md). Do it in this order:

```sh
supabase secrets set LINEAR_API_KEY=<Linear personal API key, team ENG only> \
  FEEDBACK_LINEAR_TOKEN=$(openssl rand -hex 32)       # never commit or paste into an issue
supabase functions deploy feedback-linear             # verify_jwt = false comes from supabase/config.toml
```

```sql
-- The Vault twin of FEEDBACK_LINEAR_TOKEN (the same value; vault.update_secret rotates it).
select vault.create_secret('<the FEEDBACK_LINEAR_TOKEN value>', 'feedback_linear_token');
-- Only after the release applied the migration: where the function is. Null = off, messages queue and wait.
update private.feedback_linear_settings
   set function_url = 'https://<ref>.supabase.co/functions/v1/feedback-linear'
 where id;
```

`LINEAR_TEAM_ID` (default the ENG team id), `LINEAR_TRIAGE_STATE_ID` (default the team's `Triage` state found by name)
and `LINEAR_LABEL_IDS` (JSON map of label names to ids) are optional overrides. Do not set the function address before
the release carrying the privacy notice and processor docs is out and `LINEAR_API_KEY` is set.

**Stored covers** (off until the owner turns it on). The cover of a Book in a member's Library is copied into the private R2
bucket `libellus-covers` and served from the app's own address `/c/…`, so it no longer waits on Apple, Open Library or
Goodreads (docs/HOSTING.md, "Own covers"; the design in docs/covers.md, "Own covers"). Everything is optional: with none of
it the app draws the hosts' covers through `/cover`, as before.

```sh
npx wrangler r2 bucket create libellus-covers --location weur    # once: private, no public access, no lifecycle rule
supabase secrets set R2_COVERS_ACCOUNT_ID=<account id> \
  R2_COVERS_ACCESS_KEY_ID=<key id> R2_COVERS_SECRET_ACCESS_KEY=<secret>
supabase secrets set COVER_KEY_SECRET=$(openssl rand -hex 32) \
  COVER_STORE_TOKEN=$(openssl rand -hex 32)
supabase functions deploy cover-store
```

```sql
-- The Vault twin of COVER_STORE_TOKEN, which the tick sends: the same value, and nothing else.
select vault.create_secret('<the COVER_STORE_TOKEN value>', 'cover_store_token');
-- Where the function is: null = off, nothing is sent.
update private.cover_store_settings
   set function_url = 'https://<ref>.supabase.co/functions/v1/cover-store';
-- The backfill: the reconcile queues every Book in a Library and the job stores it.
update private.cover_store_settings set enabled = true;
```

Four things to know:

- **The R2 token** is an R2 API token with **Object Read & Write on `libellus-covers` only** (no account-wide token): its
  three values are the three `R2_COVERS_*` secrets. It is the only credential that writes the bucket.
- **`COVER_KEY_SECRET`** is the HMAC key of the stored names, **at least 32 characters**; a shorter one makes the function
  answer `503 not_configured` rather than store under a guessable key. Keep it in the password manager: changing it later
  re-stores every cover, and the old objects go (docs/OPERATIONS.md, "Own covers" — irreversible).
- **`COVER_STORE_TOKEN`** and the Vault secret `cover_store_token` must be the same value, and the Pages project needs the
  R2 binding `COVERS` → `libellus-covers` for `/c/…` (docs/HOSTING.md, "Own covers"). `COVER_STORE_HOSTS` is optional:
  `apple,openlibrary,goodreads,regal,hardcover`, all by default; one line drops a host.
- **`[functions.cover-store] verify_jwt = false`** belongs in `supabase/config.toml` before the release (the function
  checks its own bearer, and the database's token is no JWT): the entry is the owner's to add, like the release's other
  production steps (the plan, docs/plans/owned-covers.md). Without it Supabase's gateway refuses every call and nothing is
  stored. In the dashboard the same switch is *Edge Functions → cover-store → Settings → Enforce JWT verification* off.
  Then set `NUXT_PUBLIC_OWN_COVERS=on` in the Pages project if the app should draw the copies, and retry the production
  deployment. From there, docs/OPERATIONS.md, "Own covers", is the runbook: status, the off switches, a failed run, a
  token, the key.

**Invites from the waitlist.** A reading page's visitors can leave their address; the owner reads them in
Profile → Account → Waitlist ([OPERATIONS.md, Waitlist](OPERATIONS.md#waitlist)). Its **Invite** button asks the `waitlist-invite`
edge function, which gets the entry a one-use code, mails it over SMTP and marks the entry invited
(`supabase/functions/waitlist-invite/README.md`). The mail is designed like the sign-in code's (the
same generated shell, light and dark, docs/DEVELOPMENT.md "Emails") and travels with the function:
nothing to paste in a dashboard. Any SMTP service works (the one from step 2 will do);
hosted Supabase blocks outgoing ports 25 and 587, so use 465 or the provider's alternative port:

```sh
supabase functions deploy waitlist-invite                        # verify_jwt = true comes from supabase/config.toml
supabase secrets set SMTP_HOST=<smtp host> SMTP_PORT=465 SMTP_USER=<user> SMTP_PASS=<password> \
  SMTP_FROM=<invites@the domain> SMTP_FROM_NAME=BetterReads      # SMTP_FROM_NAME is optional
supabase secrets set LIBELLUS_SITE_URL=https://<the address>    # optional: the sign-up link in the mail
```

Without the SMTP secrets the Invite button still mints the code and shows it to the owner to send another way
(the entry stays waiting); without the function it says the invite could not be made, and Mark invited
and Copy waiting emails work as before.

**Book links for everyone.** Each member keeps her own Book links in the Profile (stored in the
database, private to her). An instance can add links every member sees first, built into the app:

```sh
NUXT_PUBLIC_LINK_TEMPLATES='[{"label":"Open Library","url":"https://openlibrary.org/isbn/{isbn}"},{"label":"City library","url":"https://catalogue.example.org/search?q={title}%20{author}"}]'
```

Placeholders: `{isbn}` (ISBN-13), `{isbn10}`, `{title}`, `{author}` (the first author), each
URL-encoded; a link whose placeholder a Book cannot fill is left out for that Book. Addresses must
be `http(s)`. This value is **public**: like every `NUXT_PUBLIC_*` setting it ends up in the built
files, readable by anyone who loads the site. Put nothing there you would not publish.

Separately, new accounts start with no links in their own editable list:
`private.default_link_templates()` returns an empty list since
`supabase/migrations/20261227010000_no_default_link_templates.sql`. Accounts created before that
migration keep the two Z-Library defaults copied into their own `link_templates` row by
`supabase/migrations/20261214010000_default_link_templates.sql`; a member can change, remove or
add links like any of her own.

**Analytics.** Cloudflare Web Analytics (cookieless, no identifiers) is switched on in the Pages
project (*Metrics → Web Analytics*); Pages then adds its beacon to every page. A new Pages project
has none until it is switched on again. `docs/HOSTING.md` describes the instance's setup.

**Ebook files** (#131) need nothing set up: members share EPUBs to the installed app, pick an
ebook folder or add a file in the Book sheet, and the app copies each file into the browser's own
storage on that device and links it to a Book there. **The files never leave the device**: nothing
is uploaded to the Supabase project or anywhere else, nothing about them is stored on the server,
and signing out deletes them from the device. The share target needs HTTPS and the installed app
(Chrome on Android); `web/functions/share.js` is a Cloudflare Pages Function that only redirects a
share arriving before the service worker is installed (no data passes through it). On another host
that does not run it, such a share is answered with an error and the member shares again.

**The reader** (#131 phase 2) reads those copies in the browser. Two of its features ask outside
services, and only with the words the member selected and asked about: *Translate* uses the
browser's own on-device translator where there is one (Chrome) and otherwise MyMemory's free API
(`api.mymemory.translated.net`, no key, a daily quota per address), and *Define* asks Wiktionary
(`en.wiktionary.org`). Nothing else of a book leaves the device. The place in each book is kept in
the Supabase project (`reader_places`: the entry, a position in the file and its fingerprint;
never any text) so another device opens at the same page. So are the member's **highlights**
(`reader_highlights`: the entry, the range in the file, its colour, the words she selected cut at
1000 characters, an optional note and the file's fingerprint; hers alone by RLS, removed with the
entry or the account): her own reading, so another device with the same file shows them. They are
the only words of a book that reach the project, only the ones she chose to mark; the book and
the file never do. A removed highlight stays as an empty tombstone (no words). The
Content-Security-Policy in `web/app/utils/csp.ts` (which generates `_headers`) names both hosts and allows the book's pages as
`blob:` frames. A book is markup from anywhere: before a page is shown it is sanitized (DOMPurify),
it carries its own `script-src 'none'` policy, and its frame runs no script where the browser allows
that (not WebKit), so a crafted EPUB cannot act as the member (`web/app/data/reader/markup.ts`).

**Regal, the 3D shelf** (Your shelf, every member's own) is a Nuxt layer (its own repository, fabkho/regal); the app builds without it and loses
nothing else. It needs `LIBELLUS_REGAL=1` and a way to download it (`GIGET_AUTH`, any GitHub token; CI uses the run's own read-only token;
`REGAL_LAYER=<checkout>` for a local one). A member's shelf is built on her device from her Library: nothing to publish, nothing stored or sent.
Optional, for the owner's portfolio: a published library file and the owner's user id (table below), and its data feed (`regal-export`, the
`shelf_publish` trigger with `pg_net` and a Vault secret) does nothing until configured:
[OWNER.md](OWNER.md).

**Nightly backups.** Supabase's Free plan keeps no backup you can download.
`.github/workflows/backup.yml` dumps the database every night, encrypts it with [age](https://age-encryption.org)
to the owner's public key and uploads it to a private Cloudflare R2 bucket, keeping 35 days; it runs
in this repository's GitHub Actions once it has a key, a bucket and the database's address, and is
skipped until then. Setting it up, what a backup holds and how to restore one into a new project:
[OPERATIONS.md, Backups](OPERATIONS.md#backups).

**Releases.** The instance ships through versioned releases (`.github/workflows/release.yml`,
[OPERATIONS.md, Releases](OPERATIONS.md#releases)): Pages builds a `production` branch the workflow
moves, and the workflow pushes the migrations and the functions. The steps above (`supabase db push --remote --yes`,
`supabase functions deploy`) are what it does, by hand for a first setup or when the workflow cannot
run; the app's version and What's new come from the `version.txt` and `CHANGELOG.md` it is built with.

**Android app (Play Store)** as a Trusted Web Activity is planned, not part of the repository yet.

## Every setting

Everything the instance is configured with, in one place. The owner-only parts (Regal, the error log)
are off until set.

| Where | Setting | Default | What it is |
| --- | --- | --- | --- |
| Web build env | `NUXT_PUBLIC_SUPABASE_URL` | none (required) | The Supabase project's URL. |
| Web build env | `NUXT_PUBLIC_SUPABASE_ANON_KEY` | none (required) | Its publishable (legacy anon) key. Public. |
| Web build env | `NODE_VERSION` (Pages) | Pages' default | `24`. |
| Web build env | `NUXT_PUBLIC_LINK_TEMPLATES` | empty | Book links for every member, JSON (above). Public. |
| Web build env | `NUXT_PUBLIC_SENTRY_DSN` | empty (Sentry off) | Errors and performance to Sentry, EU region only (`*.ingest.de.sentry.io`; another host is ignored). Public. docs/OPERATIONS.md, "Sentry". |
| Web build env | `NUXT_PUBLIC_VAPID_PUBLIC_KEY` | empty (no push offered) | The VAPID public key of Web Push (import done and the general notifications). Public; its private half is the functions' secret `VAPID_PRIVATE_KEY`, with `VAPID_PUBLIC_KEY` and `VAPID_SUBJECT` (`supabase/functions/push/README.md`). |
| Web build env | `NUXT_PUBLIC_NOTIFICATIONS` | `off` | Rollout of the Notifications settings screen (`utils/notificationsFlag.ts`): `off` hides Settings → Notifications, `owner` shows it only to `NUXT_PUBLIC_SHELF_OWNER_ID`, `all` to every signed-in member. The import page's own button is not gated; server sending also needs `private.push_settings.enabled`. |
| Web build env | `LIBELLUS_REGAL` | unset (off) | `1` builds with the Regal layer: Your shelf for every member. |
| Web build env | `GIGET_AUTH` or `REGAL_LAYER` | unset | Where Regal comes from: a GitHub token that can read fabkho/regal (CI: the run's own `github.token`), or a local checkout. With `LIBELLUS_REGAL=1`. |
| Web build env | `NUXT_PUBLIC_REGAL_LIBRARY_SRC` | empty | The owner's published library file: his shelf is that file (the portfolio's); unset, his shelf is built on the device like everyone's. Owner only. |
| Web build env | `NUXT_PUBLIC_SHELF_OWNER_ID` | empty (nobody) | The auth user id of the instance's owner: sees the Errors row and page, and his published shelf with Regal ([OPERATIONS.md, The owner](OPERATIONS.md#the-owner)). Owner only. |
| Supabase Auth | Site URL, Redirect URLs | `http://127.0.0.1:3020` locally | The instance's address (step 1.3, 4). |
| Supabase Auth | Confirm email, Email OTP length | on, 6 | As in `supabase/config.toml` (step 1.3). |
| Supabase Auth | User sign-ups | on | Leave on; invite codes gate sign-up in the database. |
| Supabase Auth | Email templates | Supabase's | Magic Link and Confirm signup, the designed mail in `supabase/templates/magic_link.html` (step 1.3; re-paste it when it changes). |
| Supabase Auth | SMTP host, port, user, password, sender address and name | Supabase's (team only) | The mail provider (step 2). |
| Invite codes | `scripts/create-invite-code.sh` | none | Uses, expiry, label, the code itself (step 5). Locally `LIBELLUS-DEV` is seeded. |
| Function secrets | `LIBELLUS_SITE_URL` | unset | `goodreads-rating`: the instance's address, named in its User-Agent; `waitlist-invite`: the sign-up link in the invite mail. Optional. |
| Function secrets | `GOOGLE_BOOKS_API_KEY` | unset (the source answers "unavailable") | `google-books`: the Google Books API key, the last book source ([OPERATIONS.md, Google Books](OPERATIONS.md#google-books-the-last-book-source)). Optional; `GOOGLE_BOOKS_CACHE_FALLBACK_SECONDS` (default 3600) is how long an answer with no stated lifetime is kept. |
| Function secrets | `KLIPY_API_KEY` | unset (the picker answers "GIFs unavailable") | `klipy-gif`: the KLIPY app key, server-side only — the Notes composer's GIF picker searches through the function, which sends only search/feed words, the page and the locale — no member id, customer_id, device/ad data or share ping (Optional pieces, GIF notes; supabase/functions/klipy-gif/README.md). Optional; no web env. |
| Function secrets | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `SMTP_FROM_NAME` | unset (no mail: Invite shows the code only) | `waitlist-invite`: the SMTP server that mails waitlist invites. Port 465 or the provider's alternative; 25 and 587 are blocked on hosted Supabase. `SMTP_FROM_NAME` optional. |
| Function secrets | `REGAL_EXPORT_TOKEN`, `REGAL_OWNER_EMAIL`, `REGAL_OWNER_NAME`, `REGAL_*` | unset | `regal-export`, owner only ([OWNER.md](OWNER.md)). |
| Function secrets | `R2_COVERS_ACCOUNT_ID`, `R2_COVERS_ACCESS_KEY_ID`, `R2_COVERS_SECRET_ACCESS_KEY` | unset (nothing is stored) | `cover-store`: the R2 API token that writes the covers bucket, **Object Read & Write on `libellus-covers` only**. Optional (Optional pieces, Stored covers; [OPERATIONS.md, Own covers](OPERATIONS.md#own-covers)). |
| Function secrets | `COVER_KEY_SECRET` | unset (nothing is stored) | `cover-store`: the HMAC key of the stored covers' names, **at least 32 characters** (`openssl rand -hex 32`). Keep it: changing it later is the irreversible re-key ([OPERATIONS.md, Own covers](OPERATIONS.md#own-covers)). |
| Function secrets | `COVER_STORE_TOKEN` | unset (nobody is let in) | `cover-store`: the bearer the database sends; its Vault twin is `cover_store_token`. `COVER_STORE_HOSTS` is optional (`apple,openlibrary,goodreads,regal,hardcover`, all by default). |
| Database | `private.instance_owner.owner_id` | empty (nobody) | Who may read the client error log through `owner_client_errors` ([OPERATIONS.md, The owner](OPERATIONS.md#the-owner)). Set once by SQL. |
| Database | `private.shelf_publish.owner_id`, Vault `github_dispatch_token` | empty | The shelf's publish trigger, owner only; does nothing while empty. |
| Function secrets | `BUDDY_VOICE_SWEEP_TOKEN` | unset (nobody is let in) | `buddy-voice-sweep`: the bearer the database sends; its Vault twin is `buddy_voice_sweep_token`. **Step 1 of 6**, before the release; `vault.create_secret` is step 2 (`vault.update_secret` rotates it), the address step 4 and only after the migration; the order and the checks are in [OPERATIONS.md, Voice messages](OPERATIONS.md#voice-messages). Without it the audio of deleted voice messages stays in the bucket. |
| Database | `private.buddy_voice_settings.function_url`, `min_interval`, Vault `buddy_voice_sweep_token` | null (off), 1 minute, unset | `buddy-voice-sweep`: where the function is (**set after the release has applied the migration**: the row exists only then; until then deletions queue silently and the backlog drains once it is set), the debounce of the database's kicks, and the token the kicks and the jobs `sweep-buddy-voice` (hourly) and `sweep-buddy-voice-queue` (ten minutes) send ([OPERATIONS.md, Voice messages](OPERATIONS.md#voice-messages)). |
| Database | `private.cover_store_settings.function_url`, `enabled`, Vault `cover_store_token` | null, `false` (off), unset | `cover-store`: where the function is, whether covers are stored at all, and the token the tick sends ([OPERATIONS.md, Own covers](OPERATIONS.md#own-covers)). Optional. |
| Function secrets | `FEEDBACK_LINEAR_TOKEN` | unset (nobody is let in) | `feedback-linear`: the bearer the database sends; its Vault twin is `feedback_linear_token` (`openssl rand -hex 32`). Step 1 before the release; the Vault secret is step 2 and the address step 3 only after the migration; the order is in [OPERATIONS.md, Member feedback → Linear](OPERATIONS.md#member-feedback--linear). |
| Function secrets | `LINEAR_API_KEY` | unset (function answers 503, messages wait) | `feedback-linear`: Linear personal API key with **Create and update issues** (and optional Read) on team **ENG** only, no Admin/Write; server-side only, never a web build variable. |
| Function secrets | `LINEAR_TEAM_ID`, `LINEAR_TRIAGE_STATE_ID`, `LINEAR_LABEL_IDS` | ENG team id, the team's `Triage` state, labels looked up by name | `feedback-linear`: optional overrides for the Linear team id, the Triage state id and a JSON map of label names to ids (`{ "source:contact": "...", "kind:bug": "..." }`). |
| Database | `private.feedback_linear_settings.function_url`, `enabled`, `include_reports`, Vault `feedback_linear_token` | null (off), `true`, `false` (off), unset | `feedback-linear`: where the function is (**set after the release has applied the migration**), whether it runs, whether moderation `report` rows also go to Linear, and the token the kick and the job `feedback-linear-tick` (every minute while a row is due) send ([OPERATIONS.md, Member feedback → Linear](OPERATIONS.md#member-feedback--linear)). |
| Function secrets | `PUSH_WEBHOOK_SECRET` | unset (every call refused) | `push`: the shared secret the database sends in `x-push-secret`; its Vault twin is `push_webhook_secret` (`openssl rand -hex 32`). Same value in the function's secrets and Vault (docs/OPERATIONS.md, "Push notifications"). |
| Database | `private.push_settings.enabled`, per-kind switches, optional `function_url`; Vault `push_function_url`, `push_webhook_secret` | `enabled = false` (off), all kinds on, no URL, unset | `push`: the owner kill switch (off until set), per-kind rollout switches, where the function is (Vault `push_function_url` when the column is null), and the shared secret the kick sends. Without the URL and secret events are written and retried by the minute sweep but nothing is posted; see docs/OPERATIONS.md, "Push notifications". |
| Pages project | Custom domain, Web Analytics | none, off | Step 4; Optional pieces. |
| Pages project | R2 binding `COVERS`, `NUXT_PUBLIC_OWN_COVERS` | none, unset (off) | The binding `COVERS` → `libellus-covers` that `/c/…` reads ([HOSTING.md, Own covers](HOSTING.md#own-covers)); the build variable turns the app's own covers on. Optional. |
| Pages project | `NUXT_PUBLIC_IMPORT_ZIP` | unset (off) | `on`: the Import page also takes Hardcover's "everything" zip (the build variable; [parity.md, Import books](parity.md)). Optional. |
| GitHub Actions secrets | `SUPABASE_DB_URL`, `R2_BACKUP_ACCESS_KEY_ID`, `R2_BACKUP_SECRET_ACCESS_KEY` | unset | Nightly backups: the session pooler's connection string, an R2 token for the bucket. Optional ([OPERATIONS.md](OPERATIONS.md#backups)). |
| GitHub Actions variables | `BACKUP_AGE_RECIPIENT`, `CLOUDFLARE_ACCOUNT_ID`, `BACKUP_R2_BUCKET`, `BACKUP_MIN_BYTES` | unset (backup skipped), `libellus-backups`, `50000` | Nightly backups: the owner's age public key, where the bucket is. |
| Restore script | `LIBELLUS_PRODUCTION_REF` | the instance's project ref | The project `scripts/restore-backup.sh` refuses without `--i-know`: set it to the new ref after the project is replaced. |
| Source | App name, icons, colours | BetterReads, "Night Reader" | Not settings: `web/nuxt.config.ts` (`pwa.manifest`), `web/i18n/locales/en.json` (`app.name`), `design/tokens.json`, `design/icons/`. |

`web/.env.example` lists the web build's variables for local work.

## Updating

Pull the new commits. Releases do the rest ([OPERATIONS.md, Releases](OPERATIONS.md#releases)); by hand,
in this order:

1. `supabase db push --remote --yes`: new migrations first. They only ever add (new tables, columns, functions)
   or change functions, so the running app keeps working with the new schema.
2. `supabase functions deploy goodreads-rating`, when `supabase/functions/goodreads-rating/` changed;
   `supabase functions deploy push` for `supabase/functions/push/` (with the shared `webpush.ts` used by
   `import-job` too); `supabase functions deploy reading-page-og` for `supabase/functions/reading-page-og/`;
   `supabase functions deploy cover-store` for `supabase/functions/cover-store/` (with the feature on: without it
   the queue keeps its rows until the next deploy).
3. Push to the production branch: Pages builds and deploys the app. Installed apps pick up the new
   version on their next start (the service worker updates itself).

`git log --stat -- supabase/` shows what changed on the database side.

## What was verified

Checked for this page: the migrations apply in order onto an empty database (CI does it on every
pull request with a fresh `supabase start`, and the pgTAP, Vitest and Playwright suites run against
the result); the web app builds with `pnpm generate` without any private dependency (no Regal, no
`GIGET_AUTH`; a CI job on every pull request); the auth values (code length, confirmation, templates) are
the ones in `supabase/config.toml`, which the local stack and its tests use; the Pages build
settings are the owner's live ones (docs/HOSTING.md).

Not verified end to end: a brand-new hosted Supabase project (the dashboard's labels move now and
then), SMTP delivery through a particular provider, the custom-domain flow, and a fresh Pages
project. If a step reads differently in a dashboard today, correct it here.
