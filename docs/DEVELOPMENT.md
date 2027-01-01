# Developing BetterReads

How to run, test and change BetterReads on your machine. What it is and how the owner's instance is set
up: [README](../README.md) and [SETUP.md](SETUP.md). Rules for code changes:
[web/AGENTS.md](../web/AGENTS.md); domain words: [CONTEXT.md](../CONTEXT.md).

## Running it locally

Needs Docker (for the local Supabase stack), Node 24, pnpm and the Supabase CLI.

```sh
supabase start                     # in the repo root: Postgres, Auth, Studio, Mailpit on 553xx
cd web
cp .env.example .env               # paste the publishable key `supabase start` printed
pnpm install
pnpm dev                           # http://localhost:3020, best in a phone-sized viewport
```

The libellus stack has its own project id and ports (55320–55329), so it runs next to other local
Supabase stacks (Trappist's on 5432x) without touching them. Stop only this one with `supabase stop`
from the repo root — never `supabase stop --all`.

### A throwaway stack (database work in a worktree)

Never test against the shared stack (ports 553xx) or another worker's. A private stack is a copy of
`supabase/` with its own unique `project_id` and its own port block (pick a block per worker: 5581x,
5582x, …; two workers must never share one). `config.toml` currently references files inside
`supabase/` only; if your branch's config points at `web/...`, also link `web/` into the stack dir:

```sh
STACK=/tmp/libellus-<task>
PORT_BLOCK=5581                  # unique per worker: 5581, 5582, ...
mkdir -p "$STACK" && cp -R supabase "$STACK/supabase"
ln -s "$PWD/web" "$STACK/web"    # only if config.toml references web/...
cd "$STACK"
perl -pi -e "s/5532(\d)/${PORT_BLOCK}\$1/; s/^project_id = \"libellus\"/project_id = \"libellus-<task>\"/" supabase/config.toml
supabase start -x studio,edge-runtime,realtime,logflare,vector,imgproxy
cd -                                # back to the repo root for scripts/stack-env.sh
```

Export the stack env into the shell without `eval` (the safety hook blocks `eval "$(…)"`). It reads
`supabase status -o json`, exports all five values or none, and fails closed:

```sh
source scripts/stack-env.sh "$STACK"    # SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_DB_URL, MAILPIT_URL
```

Stop only that stack: `cd "$STACK" && supabase stop` — never `supabase stop --all`.

Dependency build scripts pnpm 11+ may run (esbuild) are approved in the committed
`web/pnpm-workspace.yaml`; local and CI both use pnpm 12.

Tests, from `web/` (with the stack running):

```sh
pnpm test                          # Vitest: data layer against the local stack, no mocks
pnpm test:unit tests/book-status.test.ts # Vitest without the stack (pure/source-contract/jsdom tests)
pnpm check:sfc [files]             # Vue SFC compile gate (script setup, template, scoped styles)
pnpm exec playwright install webkit # once
pnpm e2e                           # Playwright: iPhone viewport in WebKit, own server on :4327 (LIBELLUS_E2E_PORT moves it)
supabase test db                   # pgTAP, from the repo root
```

The Vitest suite reads the legacy `ANON_KEY` from `supabase status` unless `SUPABASE_ANON_KEY` is
set, reads six-digit codes out of Mailpit, and tags its fixtures per run: it only ever deletes what
its own run created.

The Playwright flows (`web/e2e`) never call a live API: Apple and OpenLibrary answer from the recordings in
`web/tests/fixtures`, and a fixture fails any test that reaches another host or shows a control without a
`data-testid`. `e2e/core-loop.spec.ts` is the smoke flow of the whole loop (sign in, search, add, start,
finish with a rating and a review, counted on Home and under Finished). CI runs them
in a release (`release.yml`, before the deploy), on a pull request labelled `full-e2e` and by hand (`e2e.yml`), against a fresh local stack, with one retry, sharded (docs/TESTING.md, "CI: what runs when"); a failed
run uploads one merged HTML report with the traces (artifact `playwright-report`; open it with
`pnpm exec playwright show-report`). Locally a failure is not
retried, so a flaky flow is seen.

What a desktop browser cannot show — the system bars, the browser's toolbar, the real keyboard — is
checked on a real Android emulator running Chrome: `web/e2e/android/smoke.ts`, not part of CI; how to
set it up and run it is in [`docs/TESTING.md`](TESTING.md).

`pnpm build` (or `pnpm generate`) runs `nuxt generate`; `.output/public` (also linked as `dist`) is
what Cloudflare Pages serves, service worker and manifest included.

### Performance (`web/perf`)

`pnpm perf` measures the production build the way a phone meets it (Slow 4G and a 4x CPU in Chromium,
WebKit as it is, cold and warm starts, tab switches, a Book, the search palette, the Profile) against a
library of the owner's size; `pnpm perf:bundle` reads what the build ships. It runs on a stack of its own
(ports 55671–55679) and one listener on :3101, never the shared one. How to run it, what it fakes, and
the Android and iOS device sessions: [`web/perf/README.md`](../web/perf/README.md); what it found:
[`docs/perf/`](perf/).

### Regal, the owner's shelf (optional)

Regal is the owner's 3D bookshelf, a Nuxt layer in its own repository (fabkho/regal). It is opt-in: without
`LIBELLUS_REGAL=1` the app builds, runs and tests without it, the shelf's places stay empty.
CI builds both ways. With access to it:

```sh
export LIBELLUS_REGAL=1
export REGAL_LAYER=/path/to/regal                       # or GIGET_AUTH=<a token that can read fabkho/regal>
export NUXT_PUBLIC_REGAL_LIBRARY_SRC=https://…/v2/library.json
export NUXT_PUBLIC_SHELF_OWNER_ID=<the auth user id who sees it>
pnpm dev
```

With the flag set and the layer or the library file missing, `dev` and `generate` stop and say so.

**A known TresJS defect the app guards.** `@tresjs/core` drives every canvas's render loop with three's `Timer`
(`utils/createTimer.ts`, `useCreateRafLoop`) and calls `connect()` on every `start()` but `disconnect()` only on a
`stop()`, while three's `connect()` remembers only the newest `visibilitychange` handler it made. The earlier ones stay
on `document`, bound to a `Timer` whose `_document` a later `disconnect()` set to `null`, and throw
`TypeError: Cannot read properties of null (reading 'hidden')` from inside the browser's dispatch (Sentry LIBELLUS-1 and
LIBELLUS-5, 22 releases, on a friend's profile and her shelf). Nothing of ours reaches that `Timer` instance, so
`web/app/utils/threeTimer.ts` makes `connect`/`disconnect` idempotent on three's own prototype, and the three app files
that mount a Regal canvas call it before the component renders (`web/app/components/shelf/{Stage,Row}.vue`,
`web/app/components/friends/BothReadReel.vue`; `web/tests/regal-timer-guard.test.ts`). **The upstream fix belongs in
TresJS**: `useCreateRafLoop`'s `start` must connect once per connection instead of on every call. When it lands,
delete `threeTimer.ts`, the three imports of it and their test.

### README screenshots

`docs/images/*.jpg` come from the running app, never by hand: with the stack and a dev server up,
`LIBELLUS_SHOTS_URL=http://localhost:3020 pnpm exec tsx scripts/readme-shots.ts` (from `web/`) makes a
throwaway member with a few classics, shoots Home, Library, a Book and the Profile at iPhone size in
light and dark, and removes the member and her Books again.

The README's hero (`docs/images/hero.jpg`) is composed apart, from `design/readme/` (see its README): the same
way, `pnpm exec tsx scripts/hero-shots.ts shoot` then `compose --ship b`.

### Design tokens

`design/tokens.json` is the single source for colours, spacing, radii, type and durations. After
editing it:

```sh
cd design && pnpm install && pnpm tokens   # rewrites the generated files
pnpm tokens:check                          # fails if a generated file differs from tokens.json
```

`pnpm tokens` writes `web/app/assets/css/tokens.generated.css` (a Tailwind v4 `@theme`) and
`design/generated/Tokens.generated.swift`, each with a light and a dark theme. Never edit the
generated files; CI checks they match. The values are direction D "Night Reader" from the design
round (#4); docs/DESIGN.md says what each token is for.

### Emails

The sign-in code's mail (`supabase/templates/magic_link.html`) wears the same tokens, but a mail
client is not a browser, so the file is **generated**: `design/emails/` holds the shell every BetterReads
mail shares (`shell.mjs`: wordmark, card, footer, the light colours inlined, the dark-mode block, the
type and spacing from `tokens.json`) and what each mail says (`magic_link.mjs`). `design/emails.mjs`
writes the result, and CI fails when it differs from the committed file, as it does for the tokens.

```sh
cd design && pnpm emails            # rewrites supabase/templates/*.html from tokens.json and design/emails/
pnpm emails:check                   # fails if a committed template is stale (CI runs it)
cd ../web && pnpm email:preview     # renders each template with a sample code and screenshots it,
                                    # phone and desktop width, light and dark → web/.email-preview/ (gitignored)
```

**Languages.** A mail speaks English and German: its module exports `languages = ['en', 'de']` and
`build(kit, lang)`. The sign-in code's file holds both as one Go template (`{{ if eq (index .Data "locale") "de" }}`
German `{{ else }}` English `{{ end }}`, because Supabase has one template per kind of mail and renders
it with the account's `user_metadata` as `.Data`); the invite's module exports `html` and `text` as `{ en, de }`
for the function to choose from. The preview shows each language. A mail never has a tagline under the
wordmark, and the app's name stands alone in the copy (never "BetterReads-Code"): reword instead.

Edit the shell or a mail's copy, never the HTML. The build also checks the mail: 4.5:1 for every
text colour in both schemes, no image, font, link or script to fetch, a `lang`, a `<title>`, the
dark block, under 20 KB (Gmail clips at about 102 KB), and what the mail's file says it must or must
not contain (`{{ .Token }}` yes, `{{ .ConfirmationURL }}` no). The preview shows Chromium's
rendering and its `prefers-color-scheme: dark`, the way Apple Mail applies it; Gmail's and Outlook's
own engines are not here (Mailpit's *Checks* tab, at http://127.0.0.1:55324, scores a received mail
against the clients' CSS support).

**The waitlist invite** (`design/emails/invite.mjs`) is the second mail on the shell. The
`waitlist-invite` edge function sends it, not Supabase Auth, so it says `format = 'module'`: the
generator writes `supabase/functions/waitlist-invite/invite_mail.generated.mjs` (the HTML and a
plain-text part, `text()`, as strings) for the function to import, with its own placeholders
(`{{ .Code }}`, `{{ .ExpiresOn }}`, `{{ .SignUpUrl }}`) that the function fills in, HTML-escaped, and
an optional block (`<!--[link]-->…<!--[/link]-->`, the Sign up button) it drops without a site URL.
Its code is nine characters with a dash, so it passes `kit.code` a smaller size to stay on one line at
phone width; `kit.button` is the app's primary button as a link. The preview shows it with and without
the link.

**Another email** reuses the shell the same way: add `design/emails/<name>.mjs` exporting
`output` (where the file goes), `build(kit)` (`kit.render({ title, preheader, content, footer })`,
with `kit.eyebrow`, `kit.paragraph`, `kit.code` for the card's inside, and `kit.x(paintClasses, css)`
for anything of your own: a paint class is a colour role, inlined for light and overridden in the
dark block, so there is no colour to type), optionally `sample` (what the preview puts in for each
template variable), `requires`, `forbids` and `allowLinks` (the lint refuses links by default).
List it in `design/emails.mjs`, run `pnpm emails`. A new component (a button, a link style) goes
into `shell.mjs` next to `code`, with its colours as paint classes.

Supabase's local Auth reads the templates when the stack starts, so after changing one run
`supabase stop && supabase start` and request a code to see it in the local mailbox.

### Signing in locally

BetterReads is invite-only, and `supabase start` / `supabase db reset` seed what local work needs:

| What | Value |
| --- | --- |
| Invite code | `LIBELLUS-DEV` (1000 uses, never expires; `supabase db reset` puts them back) |
| Dev member | `dev@libellus.local`, already confirmed |

Sign in as the dev member: type the address, then the six-digit code from the local mailbox
(http://127.0.0.1:55324). Or sign up with any other address and `LIBELLUS-DEV`. Addresses ending in
`@libellus.test` belong to the test suites, which delete them.

An invite is spent when the new member proves their address (the code from the mail), not when the
mail is requested, so a mistyped address costs nothing. Addresses that never prove themselves are
removed after a day.

#### Creating invite codes

```sh
scripts/create-invite-code.sh                            # one use, 14 days, a random code like K7QM-X2PA
scripts/create-invite-code.sh --uses 5 --days 30 --label "Anna and friends"
scripts/create-invite-code.sh --days 0 --code HELLO-BOOKS   # never expires, a code of your choosing
```

It prints the code. The script calls `public.create_invite_code` through the REST API with the
secret key (the legacy service_role key), which only the owner holds: locally it asks
`supabase status`; against a hosted project export `SUPABASE_URL` and
`SUPABASE_SERVICE_ROLE_KEY` (the secret key) first. Never put that key in `web/.env`.
Members cannot read, create or change invite codes (RLS and revoked grants, covered by pgTAP).

### Local services

Studio at http://127.0.0.1:55323, the local mailbox (sign-in codes, in the designed mail) at http://127.0.0.1:55324.

### Phone preview of the real app (same Wi-Fi)

Use this for any real UI feature, and once one or two ideas from a mock round are implemented for
real (`ui-mocks` covers mock previews; don't mix the two servers). The goal: a seeded dev server the
owner opens on his phone while already signed in as the dev member, with a QR code he can scan.

1. **Stack and real data.** From the repo root:

   ```sh
   supabase start
   cd web
   pnpm seed:dev        # owner's real library into dev@libellus.local
   ```

   `pnpm seed:dev` imports the owner's reading history from the reading-tracker CLI
   (`~/code/reading-tracker-cli`, or `READING_TRACKER_CLI`; `--from <file.json>` also works) into the
   local stack only, into `dev@libellus.local`; `--prune` removes entries no longer in the plan. For
   a throwaway stack, use the recipe above and seed its dev member there explicitly (the dev seed
   targets this checkout's stack).

2. **Dev server on the LAN with a phone-reachable API.** The phone's browser must reach both the app
   and the Supabase API; `127.0.0.1` in `web/.env` works only on the Mac. From `web/`:

   ```sh
   LAN_IP=$(ipconfig getifaddr en0)                  # Wi-Fi interface; en1 on some Macs
   source ../scripts/stack-env.sh ..                 # exports SUPABASE_ANON_KEY (and the rest)
   export NUXT_PUBLIC_SUPABASE_URL="http://$LAN_IP:55321"
   export NUXT_PUBLIC_SUPABASE_ANON_KEY="$SUPABASE_ANON_KEY"
   pnpm dev --host 0.0.0.0 --port 3108
   ```

   Keep port 3108 fixed: the phone's login session is stored per origin, so the same IP + port stays
   signed in across dev-server restarts. For a throwaway stack, use its API and mailbox ports.

3. **Sign in on the phone.** Open `http://$LAN_IP:3108/` and sign in as `dev@libellus.local` (address
   plus six-digit code, no password). Read the code from the local mailbox at
   `http://$LAN_IP:55324/` (Mailpit, reachable on the phone too). An already-signed-in phone session
   needs no new code.

4. **QR handoff — always both places.** Make the QR for the exact LAN URL in an ignored worktree
   directory, open the PNG in an Orca tab, and put a Unicode-block or ASCII QR in the reply itself:

   ```sh
   mkdir -p test-results/phone-preview
   swift ~/.agents/skills/workflow/ui-mocks/scripts/qr.swift "http://$LAN_IP:3108/" test-results/phone-preview/qr.png
   orca file open web/test-results/phone-preview/qr.png --focus   # from the worktree root
   ```

   The Orca tab persists when chat scrolls away; the reply QR is there to scan immediately. Verify
   the code matches the URL and open the link from the phone. Send the clickable URL, mention same
   Wi-Fi, and leave the server running for feedback. Regenerate the QR if the IP or port changes. If
   the phone cannot reach it, check same network/guest isolation/VPN/firewall and that
   `NUXT_PUBLIC_SUPABASE_URL` is the LAN address, not `127.0.0.1`. Never point this at production, a
   tunnel or another project's stack; real data stays in the local stack.

## Strings in two languages

Every string is a key in `web/i18n/locales/en.json`; German is `de.json`. Add the key to `en.json`, then run `pnpm i18n:translate`
in `web/` (needs `GEMINI_API_KEY` in your shell): it translates only the keys `de.json` lacks, with the-i18n-kit and the context in
`web/i18n/kit/`, and checks the result. Read the `de.json` diff, then commit both files and `web/.i18n-kit.lock.json`. The
parity test (`tests/i18n-parity.test.ts`) fails when a key, a `{placeholder}`, a plural form or a link differs. How, what
it costs and how to review: [docs/i18n/README.md](i18n/README.md).

## Layout

```
web/          Nuxt 4 SPA + PWA — the reference app (rules: web/AGENTS.md)
  app/data/     framework-free repositories and the Supabase client factory
  i18n/locales/ en.json (the source of every string the UI shows) and de.json (German, made with the-i18n-kit)
  tests/        Vitest data-layer suite against the local stack
  e2e/          Playwright flows, iPhone viewport in WebKit
  scripts/      readme-shots.ts (the README's screenshots); import-fable.ts and export-regal.ts are
                the owner's (docs/OWNER.md)
  regal.config.ts  the optional Regal layer (LIBELLUS_REGAL=1)
scripts/      create-invite-code.sh, the operator's tool for minting invite codes
design/       tokens.json + the Style Dictionary build (Tailwind theme CSS, Swift); emails/ + emails.mjs, the mail shell and
              the generated supabase/templates
supabase/     config (ports 553xx, email template), migrations, seed, pgTAP tests, edge functions
docs/         SETUP.md, DEVELOPMENT.md (this), TESTING.md, DESIGN.md (design guideline),
              MOTION.md (motion), parity.md (per-screen behaviour), covers.md, OWNER.md (the owner's
              instance only), i18n/ (translating: docs/i18n/README.md), agents/ (how agents use the issue tracker)
SPEC.md       condensed spec; CONTEXT.md the domain glossary
```

CI (`.github/workflows/ci.yml`) runs on pull requests, for the paths they change: pgTAP and the Vitest data layer
against a local stack, `nuxt generate`, and the generated-tokens and generated-emails checks. A push to `main` runs
the same checks; docs-only changes run nothing. The Playwright flows run in the release run, or on a pull request
labelled `full-e2e` (docs/TESTING.md, "CI: what runs when").

### The package bumps

Two packages are pinned to a tag in `web/package.json` and bumped the same way: `@fabkho/ui` (the UI base, from
`fabkho/ui`) and `@fabkho/chat` (the chat layer's logic, from `fabkho/chat`). `.github/workflows/ui-bump.yml` runs on
Mondays (05:23 UTC) and by hand, as a matrix of two jobs, one per package. A job reads the tag `web/package.json` pins
(`github:fabkho/<ui|chat>#vX.Y.Z`) and the newest non-draft, non-pre-release of that repository. If that release is
newer, `.github/scripts/ui-bump.sh <ui|chat>` runs `pnpm add -E "@fabkho/<name>@github:fabkho/<name>#<tag>"`, checks that
only `web/package.json` and `web/pnpm-lock.yaml` changed (and in `package.json` only that package's line), and opens
`chore(web): bump @fabkho/<name> to <tag>` on `chore/ui-bump-<tag>` or `chore/chat-bump-<tag>`, with the release notes in
the body; the first paragraph names the pin that changed. One package per pull request, never both together: they
release independently, a bad release of one does not hold the other up (the matrix does not stop at a failed job), and
each can be merged, reverted or left open alone. Nothing newer, or a branch that already has a pull request (open or
closed): nothing happens. No secret: `GITHUB_TOKEN` opens the pull request (both repositories are public).

By hand: `.github/scripts/ui-bump.sh ui` or `... chat` for one package, no argument for both, one after the other.
`DRY_RUN=1` prints a plan per package (pinned tag, latest release, branch and title, the diff and the pull request
body) and leaves the working tree as it found it: no push, no pull request, no change left in `package.json` or
the lockfile.

A pull request opened with `GITHUB_TOKEN` starts no workflow, so the job dispatches the checks of `ci.yml` on its
branch (`gh workflow run ci.yml --ref <branch> -f flows=false`, the one event a `GITHUB_TOKEN` may start). The Playwright
flows stay out of it: a bump is reviewed like a release candidate, and the release run gates it (`release.yml`).
Dispatched by hand, `ci.yml` keeps its meaning (every flow); `-f flows=false` is the checks only. The owner reviews and
merges; the bump is never automatic. If the dispatch fails, run `gh workflow run CI --ref chore/<ui|chat>-bump-<tag> -f flows=false`.
