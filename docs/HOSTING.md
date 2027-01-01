# Hosting

BetterReads is static files on **Cloudflare Pages**, project `libellus`, served at
https://betterreads.de (the main address; `libellus.fabkho.dev` stays a working alias, see "Addresses"). Supabase (eu-central-1) is the backend; the owner's shelf reads
its library file from `books.fabkho.dev` (R2 bucket `portfolio-books`, published by Regal's
workflow, docs/OWNER.md "Feeding Regal"). The database is backed up every night into the private R2
bucket `libellus-backups` (docs/OPERATIONS.md, "Backups"). This page is what is set up outside the repository and
what the repository decides itself.

## Builds and deployments

Pages builds from GitHub (fabkho/libellus). Its **production branch is `production`**, which only the
release workflow moves: merging the release pull request tags `vX.Y.Z`, pushes the migrations and the
edge functions, then points `production` at the tag (docs/OPERATIONS.md, "Releases"; a manual run of
the workflow deploys an older tag again, which is the rollback). Every other branch, `main` included,
is a preview at `<branch>.libellus-3q1.pages.dev` (and `<deployment id>.libellus-3q1.pages.dev`):
`main.libellus-3q1.pages.dev` is what the next release will be (signed out only, like every preview:
the Supabase variables below are set for production alone).

Until the one-time switch (Settings → Builds → Branch control → Production branch: `production`,
after the branch exists; docs/OPERATIONS.md, "The first release") a push to `main` is still production.

| Setting | Value |
| --- | --- |
| Production branch | `production` (moved by `.github/workflows/release.yml` only) |
| Root directory | `web` |
| Build command | `pnpm generate` (`nuxt generate`; on Pages, Nitro picks its `cloudflare-pages-static` preset by itself). It reads `../version.txt` and `../CHANGELOG.md` for the app's version and What's new. |
| Output directory | `dist` |
| `NODE_VERSION` | `24` (production and preview) |
| `LIBELLUS_REGAL` | `1`: build with the Regal layer (`regal.config.ts`; without it the shelf is left out). Production and preview. |
| `GIGET_AUTH` (secret) | A GitHub token that can read fabkho/regal: where the Regal layer comes from. Production and preview. |
| `NUXT_PUBLIC_REGAL_LIBRARY_SRC` | `https://books.fabkho.dev/v2/library.json`, the library file the shelf shows (the build stops without it when `LIBELLUS_REGAL=1`). Production and preview. |
| `NUXT_PUBLIC_SENTRY_DSN` | The Sentry project's DSN (EU, `*.ingest.de.sentry.io`), **Production only** (previews stay without Sentry). Empty or missing: Sentry is off, no request, no download. Set it only once the privacy notice's Sentry text is approved (docs/OPERATIONS.md, "Sentry"). |
| `NUXT_PUBLIC_SUPABASE_URL`, `NUXT_PUBLIC_SUPABASE_ANON_KEY`, `NUXT_PUBLIC_SHELF_OWNER_ID` | Production only. Previews have no backend: they show the signed-out screens and cannot sign in, so a branch never touches production data. |

A deploy is atomic and a rollback is one click (Workers & Pages → libellus → Deployments →
⋯ → Rollback); the next release replaces it. The release workflow's own rollback (an older tag,
with its edge functions) is in docs/OPERATIONS.md, "Releases". The same commit can be built again with "Retry deployment", which is also how
a change to the project's settings (below) reaches the live site without a commit.

### Recent assets across deploys

An open tab or installed app can still request a lazy chunk from its old build after Pages switches
snapshots. `pnpm generate` runs `web/scripts/carry-assets.mjs` as `postgenerate`, **after** Nuxt and
Workbox finish. It runs only with Pages' `CF_PAGES=1` and `CF_PAGES_BRANCH=production`; local and
preview builds make no requests and publish no release inventory. The build command and upload
directory stay the same. With the Pages preset Nitro writes `web/dist` directly; where Nuxt uses a
`dist` symlink, the script resolves it once and refuses links inside the output.

The script inventories the fresh output, then reads the outgoing deployment at the fixed
`https://libellus-3q1.pages.dev` address (not the branch preview alias or custom domain). The
`/libellus-release-assets.json` inventory is a static response with `Cache-Control: no-store`; no
browser needs it. Schema v1 has `version: 1`, `current: { buildId, files }` and
`retained: [{ buildId, retiredAt, files }]`. `buildId` is Nuxt's ID from `/_nuxt/builds/latest.json`,
`retiredAt` is UTC epoch milliseconds, and each file has `path`, decoded `bytes` and a hex `sha256`.
Files claimed by a newer build are not repeated. The fresh inventory stays distinct from copies.

Only observed, hashed `/_nuxt/` and `/_fonts/` files qualify: JS (including the dedicated ebook
worker and format workers named `comic-<format>-worker-<hash>.js`), CSS, WOFF/WOFF2 and WASM
(including `zxing_reader.<hash>.wasm`). Regal's fixed-name `/models/bookcase.glb` is excluded by
Libellus' Regal build and is not carried. The fixed same-origin PDF.js helper tree `/pdfjs/**`
(CMaps, standard fonts, ICC, WASM fallbacks, text CSS) is emitted fresh by every build and is not
carried: its build-time manifest records byte lengths and SHA-256 hashes, so an old shell whose PDF.js
pin changed detects the mismatch and recovers as `update_required` instead of mixing versions. No
HTML, Nuxt build metadata, source maps, service worker or its feature scripts are copied. The new
worker and its precache list are unchanged. The script rechecks the source manifest and `latest.json` before
publishing any copy and checks each file's MIME type, decoded size and SHA-256. A bad or missing
asset is skipped; an unavailable, invalid or changing source discards the batch. The first release
with this step seeds the inventory without copies. The app's update and missing-chunk recovery
still handle old clients in that cutover and after history is pruned.

The build keeps up to **three previous builds**, for **less than seven days after first observing
that build as the outgoing live one**. Time on the live site does not use up the window. It drops
oldest generations first to stay within **2,000 added files**, **64 MiB decoded added bytes** and
**18,000 total output files** including the inventory; it will not delete any fresh file to fit.
Each copy is at most **25 MiB**. The optional carry phase uses up to **eight concurrent fetches** and
an **18-second deadline**; expiration is evaluated at deploy, not by a scheduled deletion job.

**Security releases:** set `LIBELLUS_DISABLE_ASSET_CARRY=1` in the Pages production build environment
before the release. It makes no source requests, uploads only fresh assets and seeds a fresh
inventory. Remove the setting to resume carry from that clean snapshot. This does not purge prior
snapshots, a browser's cache or code already loaded in an open tab. A Pages snapshot rollback
cannot add files from the build it replaces; do not roll back to a snapshot containing code you
meant to stop serving.

**Verify on an authorized rollout:**

1. In the first production build log, check the pnpm version and the `[asset-carry]` marker after
   Workbox, with the current ID, `copied=0` and a source skip reason (a missing inventory can be an
   HTML SPA response). Check that its inventory is JSON with `Cache-Control: no-store` and its
   `current.buildId` matches `/_nuxt/builds/latest.json`.
2. Before the next deployment, leave a tab open with the service worker active and an unvisited
   lazy feature, and record one current hashed path that will change. After cutover check the
   log's `sourceBuild`, `retained`, copy/miss/prune counts, bytes and elapsed time. The old path
   should return `200` with the original content type, and the feature should open without a
   reload. A nonexistent `/_nuxt/` URL should still return a real `404`. Compare `chunk` errors by
   build after cutover ([OPERATIONS.md](OPERATIONS.md#client-errors)).
3. To exercise the same checks locally without Pages or Supabase, run
   `pnpm exec playwright test -c e2e-assets/playwright.config.ts` from `web/` with Chromium installed.

## The Pages Functions

Pages builds `web/functions/` beside the output by itself (no setting), and generates the
`_routes.json` that decides which addresses invoke a Function from the files it finds there: with
the ones below (`/share`, `/r/*`, `/manifest.webmanifest`, `/cover`, `/c/*`, `/csp-report`), everything else stays a free static request.
Nitro's `cloudflare-pages-static` preset writes no `_routes.json` of its own, so nothing overrides
that (checked with `npx wrangler pages functions build --output-routes-path`).

**`web/functions/share.js`** — a share to the installed app is a `POST /share` (the manifest's share
target, #91 and #131) that the service worker answers on the device. Only when it reaches Pages
instead (the very first share right after installing, before the service worker took over) does the
function answer: a 303 to `/share?title=&text=&url=`, plus `ebooks=missed` when files were shared,
so the app asks for the share again. It keeps nothing; a `GET /share` is not handled by it and gets
the static page. A POST that the browser says came from another site (`Sec-Fetch-Site` not
`same-origin`/`none`, or an `Origin` that is another origin) is sent Home unread, here and in the
service worker (security round F4: any page can submit that form). Whatever the worker keeps still
waits for the member's tap on `/share` (Add / Not now); nothing is imported by a POST.

**`web/functions/r/[[path]].js`** — the link previews of a shared reading page (#171). The app
renders `/r/<token>` and `/r/<token>/book/<id>` in the browser, which is enough for a visitor but
not for the crawlers that make a preview of a pasted link (WhatsApp, Signal, iMessage, Mastodon,
Slack): they read the HTML and run no JavaScript. So the function answers those two addresses with
the same app shell (`ASSETS.fetch('/')`) and writes into its `<head>`, by string replacement: the
title, `og:title`, `og:description` (what she is reading, her year, her Rating, an excerpt of a
review she shared), `og:url`, `og:image` and its size, `twitter:card`, and `noindex, nofollow`.

- It reads what it says from the two public database functions `public_reading_page` and
  `public_book_card` with the **publishable key** — exactly what the app reads — out of
  `NUXT_PUBLIC_SUPABASE_URL` and `NUXT_PUBLIC_SUPABASE_ANON_KEY` (production only; a preview
  deployment has neither, so the shell goes out untouched). `null` from the database (the page is
  off, the link was renewed, the Book is not published) is a **404**, with the shell all the same,
  so the app shows its own "no such page" screen. The two functions never raise for an unknown
  token, they answer `200` with `null`, so that is the only "no such page" the database gives.
  Anything else it answers (a 5xx, a rejected key) or a network error means it could not be asked,
  which is **not** a 404: the plain shell goes out with 200 and the app asks again in the browser.
- Any address under `/r/` that is not shaped like a token (22 characters of `A-Za-z0-9_-`, then
  optionally `/book/<uuid>`), such as `/r/nonsense`, is a 404 with the shell too, and a plain 404
  for an `…/og.png`, without asking the database: the SPA fallback must not tell a crawler that a
  page which cannot exist is there.
- `/r/<token>/og.png` and `/r/<token>/book/<id>/og.png` are the picture. The token is checked
  against the database first, so a renewed link stops serving its image at once; then the image
  comes from the `reading-page-og` edge function (below) and is kept in `caches.default` under an
  address that carries a short hash of the published data (`?v=…`), so a changed page gets a new
  one. A day of `max-age`, `immutable`. While the renderer is not deployed or fails, the preview
  falls back to the Book's own cover (a card) or `/icon-512.png`.
- Headers: `X-Robots-Tag: noindex, nofollow` — a link she hands out is never a search result — and
  `Cache-Control: no-store` on the HTML: it is one member's page, and she can switch it off between
  two views of the same address, so neither a CDN nor the service worker may keep it.
- `web/public/_headers` does **not** reach a Function's response in production (Cloudflare's
  documentation says so for every rule in the file, and `ASSETS.fetch` hands back the asset without
  them too); `npx wrangler pages dev` does apply them locally, which hides it. The function
  therefore sets the headers of the `/*` rule itself where the shell's response does not already
  carry them (`SITE_HEADERS` in the file); the report-only CSP and its `Reporting-Endpoints`
  come from `web/app/utils/csp.ts`, the same source the generated block of
  `web/public/_headers` is written from, and the rest stay in step with `_headers`.
- Web Analytics: Pages adds its beacon to the Function's HTML as to any other page (checked on
  the pull request's preview, `curl -s <deployment>/r/<token> | grep cloudflareinsights`), so a
  visit to a reading page is counted like any page load, without cookies.

**`web/functions/csp-report.js`** — the report-only CSP's endpoint, `/csp-report` (issue #142).
Browsers post violations there through `Reporting-Endpoints`/`report-to` (and the legacy
`report-uri`), in either `application/csp-report` or `application/reports+json` (or
`application/json` by shape). `POST` only: anything else is a 405 with `Allow: POST`, a body
over 16 KiB is a plain 413, and every other answer is 202 with no body and no internal detail.
Each request is counted in a small bounded per-address window in the Function's isolate (best
effort), and the signed-out caller's address is passed on as `x-forwarded-for` so the database's
own per-address and global limits apply to the reporter. Every report is reduced to the violated
directive, the blocked origin or keyword and the page's path (no query, fragment, credentials,
full URL, referrer, source file, sample or origin policy; follow, buddy-read and reading-page
tokens are masked as in the app's error log), and identical reports in one batch are folded into
one `p_count`. The scrubbed rows are written through `public.log_client_error` with **the publishable
key** and `kind = 'csp'` (no secret key, no new setting). It reads the same production-only
`NUXT_PUBLIC_SUPABASE_URL` and `NUXT_PUBLIC_SUPABASE_ANON_KEY` as `/r/`; a preview has neither,
so reports are accepted and dropped quietly. Nothing is logged or stored raw. The policy is still
`Content-Security-Policy-Report-Only`: enforcement is the later rename in issue #142, after a
quiet soak (docs/OPERATIONS.md, Client errors).

**`web/functions/manifest.webmanifest.js`** (German group B of #257) — the web app manifest, in German for a German
browser. A manifest has no per-language members, but the browser asks for it with its own `Accept-Language` at install
and at every update check: the Function answers the built file untouched, and, when the browser's first language the app
speaks is German, the same file with `lang: de`, a German `description` and German shortcut names (`app/utils/manifestText.ts`;
`name` and `short_name` are the brand and never change). It sets `Vary: Accept-Language` and `Cache-Control: no-cache` itself
(`_headers` does not reach it), and hands the asset back as it is when it cannot read it. Not verified on Cloudflare itself
(no production access here): after the first deploy, `curl -H 'Accept-Language: de' https://<site>/manifest.webmanifest` should
say `"lang":"de"`.

Everything else stays static, and only `/share`, `/r/*`, `/manifest.webmanifest`, `/cover`, `/c/*` and `/csp-report` invoke a Function.

## The cover cache

**`web/functions/cover.js`** answers `/cover?u=<cover URL>&w=<width>`: our own cache in front of the cover
hosts (Apple's `*.mzstatic.com`, `covers.openlibrary.org` and Hardcover's `assets.hardcover.app`). Open Library's covers take 0.7–3 s (a redirect
to archive.org and a storage host of its own); a cover at an address never changes, so the first request pays
and the rest are answered from Cloudflare's Cache API (`caches.default`) in a few milliseconds. The answer
carries `Cache-Control: public, max-age=31536000, immutable`, the image's own `Content-Type`, `Vary: Origin` and, for
a page that names itself by `Origin`, `Access-Control-Allow-Origin` for that origin (never `*`; the app's own pages
load it same-origin, a WebGL texture needs a CORS-clean image, so does a canvas read).

- **Who may ask.** A request that carries an `Origin` or a `Referer` (an `<img>` sends the page as `Referer`) must name
  this host (either address of the instance: a request is judged against the host it was made to) or an origin in the
  Pages project's `COVER_ALLOWED_ORIGINS` variable (comma-separated: a second domain, a preview), otherwise it is a 403 with `no-store`, no CORS, and no host asked. A request with neither (curl) is
  not judged. **That keeps other sites from embedding our cache, no more. The guard against a flood burning the 100,000
  Function requests a day (shared with `/r`, `/share`, `/c/*` and `/csp-report`) is a Cloudflare rate-limiting rule on `/cover`**
  (Security → WAF → Rate limiting rules, by IP, on the path), which no code in a Function can be; set it up in the
  dashboard. In the `betterreads.de` zone a **WAF custom rule** answers `/cover` with a 403 when the request carries no
  `Referer` or a foreign one (the app always sends one; `curl` sends none). `/c/` belongs in both rules, in both zones
  (*Own covers*, below).

- **An allowlist, not a proxy.** `parseCoverRequest` (`web/app/utils/coverSize.ts`, which the browser builds
  addresses with and the Function enforces) accepts `https://<n>.mzstatic.com/image/thumb/…/<w>x<h>bb.jpg` and
  `https://covers.openlibrary.org/b/<id|isbn|olid|oclc|lccn>/<key>-<S|M|L>.jpg[?default=false]` and
  `https://assets.hardcover.app/<path>` (a Hardcover export's cover: one image, no size variants, a plain path without a
  query, fetched as the address says), and the widths
  120, 240, 360, 480 and 600 only (each width is an entry; no width asks for any size). Anything else is a 400
  with `no-store`, and no host is asked. Redirects from a host are followed by hand, at most 3 hops, each one https, without credentials or a port and on the same allowlist (Apple's, Open Library's, Hardcover's, and `archive.org` for Open Library's older covers); any other `Location` is a 502 and is never asked. The sized address (Apple's `<w>x<1.5w>bb`, Open Library's `-M` up to
  180 px, else `-L`) is computed here from `u` and `w`, and is the cache key: a stored `-L` and a `-M`, a
  600×900 and a 120×180 `u`, are one entry at one width.
- **When the host fails.** A cover in the cache is served as it is; one older than 30 days is served and
  fetched again behind the answer (stale-while-revalidate), the old copy kept (and left alone for an hour)
  when the host does not answer. A cover not in the cache and not fetchable is a 502 (404 for a cover the
  host says it has not) with `no-store`: the app never keeps it, and its chain tries the host's own address
  next (`coverChain`, `web/app/utils/cover.ts`), so the cache is never the reason a cover is missing. The
  host's answer must be an image under 2 MB, from the host (or Open Library's archive.org) after redirects.
- **No paid feature.** Only `caches.default` and `fetch`: no Cloudflare Images / Image Resizing (sizes are the
  hosts' own), no KV, R2 or Workers paid plan. What it uses up is the Workers **free plan's 100,000 Function
  requests a day** (docs above: only `/cover`, `/share`, `/r/*`, `/c/*`, `/csp-report` and the manifest are Function requests; every
  other file is a free static one). Past it Pages answers the Function's addresses with an error, not a
  bill, and the chain falls back to the hosts' own covers. A device that has a cover in its service worker's
  `libellus-cover-cache` (CacheFirst, 300 entries, 180 days, emptied on sign-out with the other member
  caches) does not ask again.
- **In the app.** `runtimeConfig.public.coverProxy` (`NUXT_PUBLIC_COVER_PROXY`, `on`/`off`; unset: on in a
  Cloudflare Pages build, `CF_PAGES`, else off, so `nuxt dev`, the e2e build and a static host without Functions
  ask the hosts directly). `coverSrc(url, size, useCoverProxy())` is the app's covers through it (the Library's rows, `EntryRow`);
  `coverFor(url, { height, dpr, proxy })` is a cover at a size no token names (`coverSize.ts`).
- **Check it locally.** `pnpm dlx wrangler pages dev <a folder with an index.html> --port 3110` from `web/`
  (it serves `functions/` and a real `caches.default`), then `curl -si 'http://127.0.0.1:3110/cover?u=<encoded cover URL>&w=240'`:
  `X-Cover-Cache: miss`, then `hit`. Tests: `tests/cover-size.test.ts`, `tests/cover-function.test.ts`.

## Own covers

**`web/functions/c/[[path]].js`** answers `/c/<key>/<width>` on the app's own origin: the stored copies of covers of
Books in a member's Library (docs/plans/owned-covers.md, option B). The images are in the private R2 bucket
`libellus-covers` (no public access, no custom domain), read through an **R2 binding named `COVERS`**; the app builds the
address from a Book's `cover_key` and `cover_widths` (`web/app/utils/coverRef.ts`), and falls back to `/cover`, then the
source, so a copy that is missing is never a missing cover. The Function accepts exactly `/c/<32 hex>/<whole width, 16–2000>`,
`GET`/`HEAD` only, and answers a hit from `caches.default`, a miss from the bucket (the stored `Content-Type`,
`Cache-Control: public, max-age=31536000, immutable`, put into the cache behind the answer). Anything else, a missing
object, and **a bucket that is not bound yet** are a 404 with `no-store`. Who may ask is `/cover`'s rule
(`web/app/utils/coverSender.ts`, `COVER_ALLOWED_ORIGINS`).

- **Where the objects come from: one Supabase edge function, never a device.** `supabase/functions/cover-store` (its
  README has the detail) writes `c/<key>/<width>` through the S3 API. The **database** decides: the reconcile
  (`private.cover_store_tick`, pg_cron `cover-store-tick`, every minute) queues every Book in a Library whose `cover_key`
  is null, the tick kicks the function through pg_net and the Vault secret `cover_store_token`, and the function leases a
  few, fetches the images from their host (Apple, Open Library, Goodreads, Hardcover's `assets.hardcover.app`, `books.fabkho.dev`) identified and paced, and
  PUTs every width before it writes the key. **Its secrets live on Supabase, not on Pages** (`R2_COVERS_*`,
  `COVER_KEY_SECRET`, `COVER_STORE_TOKEN`; docs/SETUP.md, Every setting). Nothing is stored while
  `private.cover_store_settings.enabled` is false, which is how it ships.
- **One Supabase setting the owner adds before the release:** `[functions.cover-store] verify_jwt = false` in
  `supabase/config.toml` — the function checks its own bearer, and the release workflow deploys whatever that file says.
- **The bucket** is `libellus-covers`, created once (`npx wrangler r2 bucket create libellus-covers --location weur`),
  **private**: no public access, no `r2.dev` address, no custom domain. It has **no lifecycle rule**: nothing expires by
  age, because a stored image is kept while any Library holds its Book — the weekly pg_cron job `cover-store-gc`
  (`cover_gc_mark`, Sunday 02:30) marks what no Book in a Library uses and the function deletes it 30 days later
  (docs/plans/owned-covers.md §6; docs/OPERATIONS.md, "Own covers"). **The bucket is not in the nightly backup** (the
  database's record of it is; docs/OPERATIONS.md, "Backups").
- **The binding is an owner step of the release, not a file in the repo** (this project keeps its Pages settings in the
  dashboard, like `COVER_ALLOWED_ORIGINS`): Pages project → Settings → Bindings → R2 bucket → variable name `COVERS`, bucket
  `libellus-covers`, for production (and previews, if previews should show own covers). Nothing is deployed or created by
  the code.
- **Rate limiting and the WAF.** The `/cover` WAF custom rule (a `/cover` request that does not carry the app's
  `Referer` is a 403; already in place in the `betterreads.de` zone) and the rate-limiting rule on `/cover` get `/c/`
  added, **in both zones** (`betterreads.de`, and `fabkho.dev` for the `libellus.fabkho.dev` alias). They are the real guard on the
  100,000 Function requests a day that `/share`, `/r/*`, `/cover`, `/c/*` and `/csp-report` share; the Function's own sender check only
  keeps other sites from embedding it.
- **In the app.** `runtimeConfig.public.ownCovers` (`NUXT_PUBLIC_OWN_COVERS`, `on`/`off`; unset: **off in every build**).
  `coverImage(book, size, useCoverHosts())` is a cover at a token size, `coverAt(book, { height, dpr, origin, ...hosts })` one at
  any other size; the address is `/c/<cover_key>/<width>` with the stored widths as its `srcset`, and the fallbacks are
  today's chain for the same artwork. Turning it on is a rebuild of the production deployment, never a release; unset it
  to go back. **The screens do not call these helpers yet**: the client work that moves the ~45 `UiCover` sites to
  `coverImage`, the reel to `coverAt` and gives the service worker its `/c/` rule is in progress, so until it lands every
  screen draws today's addresses whatever the switch says.
- **What it costs** (plan §8, docs/covers.md): a few hundred objects and a few megabytes for this instance's Library,
  against R2's free 10 GB and 1 M Class A operations a month; and one Pages Function invocation per image the service
  worker does not answer — a few thousand a day against the free 100,000. Past it Pages answers an error for those
  paths, never a bill, and the chain falls back to `/cover`, then the host.
- **Check it locally** (verified on workerd): `pnpm dlx wrangler r2 object put libellus-covers/c/<key>/<width> --file <image> --content-type image/webp --local --persist-to /tmp/r2`,
  then `pnpm dlx wrangler pages dev <a folder with an index.html> --port 3110 --r2 COVERS=libellus-covers --persist-to /tmp/r2` from `web/`,
  and `curl -si http://127.0.0.1:3110/c/<key>/<width>`: `X-Cover-Cache: miss`, then `hit`. Tests: `tests/cover-own-function.test.ts`,
  `tests/cover-ref.test.ts`. The storing half runs against the local stack (supabase/functions/cover-store README, "To run it
  against the local stack").

## The reading page's Open Graph image

`supabase/functions/reading-page-og/` (its README has the details) draws the 1200×630 PNG behind
`…/og.png`: satori lays the image out, resvg rasterises it, the fonts are latin subsets bundled
with the function, and the covers are fetched with a short timeout. It asks the same two public
database functions with the publishable key and answers 404 for a token that leads nowhere.

It is a Supabase edge function and not the Pages Function in front of it because a render costs
about a hundred milliseconds of CPU: Pages Functions on the Workers free plan get roughly ten
milliseconds per request, while a Supabase edge function may take two seconds. The stack already
runs Deno edge functions with their Deno tests in CI, and with the image cached at the edge for a
day the render happens once per link and version. It is deployed by hand like the others:
`supabase functions deploy reading-page-og` (docs/OPERATIONS.md, docs/SETUP.md).

## Addresses

- `betterreads.de`: **the main address.** A custom domain of the Pages project, in the `betterreads.de` zone (zone
  settings, the WAF custom rule and the rate-limiting rules apply to it). Links the app makes for other people (a follow
  link, a buddy read's invite, a reading page, a card) are built on it, wherever the member has the app open
  (`web/app/utils/siteOrigin.ts`).
- `libellus.fabkho.dev`: **an alias that stays**, the project's first custom domain, a proxied CNAME to
  `libellus-3q1.pages.dev` in the `fabkho.dev` zone, serving the very same build. It is not redirected: an app installed
  from it, a session signed in on it and every link already sent keep working. A browser keeps its storage, its service
  worker and its installed app **per origin**, so the two addresses are two installs of the one app: a member who moves
  to `betterreads.de` signs in once more there (the e-mail code), and her installed app on the old address is not moved.
  The web app manifest (`id: '/'`, `start_url`, `scope`) is relative on purpose: each address is its own app identity,
  and changing `id` would make an installed app a different app. Do not remove the alias, and keep it in every
  allow-list (Supabase Redirect URLs, `COVER_ALLOWED_ORIGINS`, below), until nobody uses it any more.
- `libellus-3q1.pages.dev`: production's Pages address. It stays reachable and is **not**
  redirected to the custom domain (the owner's decision); it answers with
  `X-Robots-Tag: noindex` instead (`web/public/_headers`). Preview addresses get `noindex` from
  Pages itself.

## Deep links

An address with no file behind it (`/book/<id>`, `/collections/<id>`, `/profile/<year>`, any
unknown path) is answered with `index.html`, the app shell, **status 200**, and the app routes in
the browser (an unknown path ends on the app's own not-found screen). That is Pages' SPA fallback,
which Pages uses when the output has no top-level `404.html`, so the build must not have one:
`nuxt.config.ts` sets `nitro.prerender.ignore: ['/404.html']` (Nuxt adds `/200.html` and
`/404.html` to every static build; with the file gone Nitro also stops writing its
`/* /404.html 404` line to `_redirects`, which Pages rejected anyway: rewrites with a code other
than 200 are not supported). Before this, the shell came as `404.html` with status 404: right in
the browser, wrong for link previews, crawlers and anything that reads the status.

A file under `/_nuxt/` that is gone (a lazy chunk after a deploy replaced it) must stay a real
404, not the shell with 200. Pages looks for the closest `404.html` up the path before it falls
back to the SPA shell, so `web/public/_nuxt/404.html` (a line of text) answers every miss under
`/_nuxt/` with status 404 and `Cache-Control: no-store`, while the rest of the site keeps the
SPA fallback. The service worker never precaches it (`globIgnores` has `**/404.html`). Do not
add a `404.html` anywhere else: a top-level one switches the fallback off again.

A browser that asks for a missing lazy chunk gets an error either way (404 or HTML in a
script's place). Vite's `vite:preloadError` becomes Nuxt's `app:chunkError`, but Nuxt does not
automatically reload. The app logs it as kind `chunk` and owns recovery. It can reload an idle,
online tab once per build and route if a worker waits, or if the tab saw a replacement controller
and confirmed the server is on another build. An open sheet, reader or focused field blocks automatic
recovery. Sentry's chunk is excluded. Caches, the device copy and the offline outbox are not cleared
([App update](parity.md#app-update--web-pluginsapp-updateclientts-storesappupdatets-utilsappupdatets-swswjs-the-row-and-the-status-line-in-componentsprofileaccountvue-nuxtconfigts-pwa-experimental-public_headers)). `SKIP_WAITING` is conditional on an app request; nothing calls
`skipWaiting()` on install.

**First rollout of tab-owned reload:** documents that loaded the old PWA client can still reload
when the first fixed worker takes control. Its listener is already in those documents; deploying new
assets (including #744's asset carry) cannot remove it. On that transition, save drafts in all old tabs
before applying an update, or save and close all old tabs and reopen after the new worker activates.
Once a tab loads the fixed client, another tab applying an update will not reload it. There is no
worker-side bridge that both retains the existing activation behavior and disables the old listener.

`/r/<token>` is the one address that answers 404 on purpose while still sending the shell: the
Function above says so when the link leads nowhere, and the app shows its not-found screen.

After a change here, check a deployment (preview or production) with
`curl -s -o /dev/null -w '%{http_code}\n'` on `/book/x` (200), `/nope` (200),
`/_nuxt/missing.js` (404) and `/sw.js` (200), or locally `pnpm build` with
`NITRO_PRESET=cloudflare-pages-static`, then `npx wrangler pages dev dist`. With the reading page's
Function, also `/r/<22 characters nobody owns>` (404) and `/r/nonsense` (404, the shell).

## Response headers

`web/public/_headers` holds the headers the app decides (the comments say why), and the build
appends Nitro's: `/_nuxt/*` and `/_fonts/*` immutable for a year (their names carry a hash). Its
`Reporting-Endpoints` and `Content-Security-Policy-Report-Only` lines are generated from
`web/app/utils/csp.ts` by `pnpm csp:headers` (run by `pnpm build`/`pnpm generate`); edit the
source, never the block. On top of Pages' defaults (`X-Content-Type-Options: nosniff`,
`Referrer-Policy: strict-origin-when-cross-origin`, `Access-Control-Allow-Origin: *`):

- `Strict-Transport-Security`, `X-Frame-Options: DENY`, a `Permissions-Policy` that allows only
  the camera (the barcode scanner) and the microphone (a voice message in a buddy read), and only to BetterReads;
  the report-only CSP's `media-src` has Supabase Storage (`https://*.supabase.co`: the signed URL a voice message plays from) and `blob:` (the recording she just made).
- `Content-Security-Policy-Report-Only`: violations are reported to `/csp-report` (the Function
  above, `Reporting-Endpoints` + `report-to` and the legacy `report-uri`), scrubbed into the
  client error log with kind `csp`; nothing is blocked. A new host the app talks to (a search
  source, a cover host read with CORS: `i.gr-assets.com`, `assets.hardcover.app`) goes into
  `connect-src` in `web/app/utils/csp.ts` first, then `pnpm csp:headers`. To enforce it, after the
  soak of issue #142 rename the header there (and keep the shared constant), once a while of real
  use reports no violations.
- `Cache-Control: no-cache` on `sw.js`, `sw-sync.js` and `manifest.webmanifest`.

These rules reach **static answers only**: a Pages Function's response goes out as the Function
wrote it, so `web/functions/r/[[path]].js` sets them itself (above; its CSP and reporting headers
are the shared constants). `npx wrangler pages dev` does apply `_headers` to a Function's
response, so the gap only shows in production — a header added to the `/*` rule has to be added
to the Function too (except the CSP block, which both read from `csp.ts`).

To check a change before it ships, build with `CF_PAGES=1 pnpm generate` (writes `dist/` with the
merged `_headers`) and serve it with `npx wrangler pages dev dist`, which applies `_headers` the
way Pages does. Headers a preview deployment sends can be read with `curl -sI`.

The zone's **Browser Cache TTL** (4 hours) raises a shorter `max-age` on the zone's cacheable file
types (scripts, images) of the `fabkho.dev` zone, so on the `libellus.fabkho.dev` alias only: `sw-sync.js` and the icons
arrive there with `max-age=14400`.

## Web Analytics

Cloudflare Web Analytics measures page loads and Core Web Vitals without cookies or any
identifier stored on the device (no consent banner needed). It is switched on in the Pages
project (Metrics → Web Analytics; via the API: `build_config.web_analytics_tag` and
`web_analytics_token` of the project), for the site `betterreads.de`: Pages adds the beacon
(`static.cloudflareinsights.com/beacon.min.js`, reporting to `cloudflareinsights.com`) to every HTML
response of every deployment built after it was switched on, previews and the pages.dev address
included, so the dashboard's host filter separates `betterreads.de` and `libellus.fabkho.dev` from the rest. Route
changes inside the app count as page views. Nothing in the repository loads it; the CSP above
allows it. A browser with an ad blocker sends nothing.

The numbers: dashboard → Analytics & Logs → Web Analytics → betterreads.de (the alias is filtered by its host), or the GraphQL
Analytics API (`rumPageloadEventsAdaptiveGroups`, `rumPerformanceEventsAdaptiveGroups`, filtered
by the site tag). To switch it off: Metrics → Web Analytics → Disable, then retry the latest
production deployment.
