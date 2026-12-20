# klipy-gif

The GIF picker's provider call, **server-side** (docs/plans/composer-rail.md): the Notes composer's GIF chip searches KLIPY through this function, so the app's key never reaches the browser and the provider never sees a member. The app side is `web/app/data/klipy.ts` (one call per page, every failure a code the app words); the shared constants and answer parsing are `supabase/functions/_shared/klipy.ts`, copied from `@fabkho/chat/app/utils/klipy.ts` and kept equal to it by `web/tests/klipy-shared-parity.test.ts`.

```
POST /functions/v1/klipy-gif   { "q": "booktok", "page": 1, "feed": "trending", "locale": "de" }

200 { "items": [{ id, width, height, preview, url, sentWidth, sentHeight }], "next": 2 | null }
200 { "error": "not_configured" }     no KLIPY_API_KEY set: nothing is asked
200 { "error": "gif_unavailable" }    KLIPY down, slow, or not answering as it should
400 query_invalid · 401 unauthorized · 405 method_not_allowed · 413 payload_too_large · 429 rate_limited
```

`q` is trimmed and cut to 50 characters; with no `q` the `feed` decides — `booktok`, `lesen` (searches "reading"), `buecher` ("books"), and `trending`, an empty or an unknown feed ask KLIPY's trending. `locale` is KLIPY's country code: `en` becomes `us`, another valid two-letter code passes through, anything else is `de`. Every request carries `content_filter=high` (the strictest), `format_filter=webp` and `per_page=12`; the key is in the request path, as KLIPY has it. **No customer_id, no member id, no share ping, no ads** — what leaves the function is the words, the page and the locale. A member is held to 30 calls a minute (`edge_rate_hit`, bucket `klipy-gif`); the service role is not.

The two `error` answers are 200 on purpose: supabase-js turns a non-2xx into an invoke error, and the picker words a clean answer.

## The key

The API key is the function secret **`KLIPY_API_KEY`**, read from the environment on every request; it is in no file of the repository, no test and no log. Until it is set the function answers `{ "error": "not_configured" }`, asks KLIPY nothing, and the picker says GIFs are unavailable.

```
supabase secrets set KLIPY_API_KEY=<the key>     # production, once; it takes effect on the next request
supabase secrets unset KLIPY_API_KEY             # back to "not_configured"
```

Create the key in KLIPY's Partner Panel (docs.klipy.com). It is only ever sent from this function, in the request path.

## Running and tests

`verify_jwt` is off (`supabase/config.toml`); the function checks the caller itself (`_shared/caller.ts`): a signed-in member's access token, or the service-role key — the anon key does not pass. Locally: `supabase functions serve klipy-gif --no-verify-jwt` with `KLIPY_API_KEY` in `supabase/.env` (never committed). Tests, with a fake upstream (no test reaches KLIPY): `deno task test`, plus `deno lint` and `deno check *.ts` in this folder.
