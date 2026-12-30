# Web app — rules for agents

Nuxt 4 SPA (`ssr: false`), Vue 3 `<script setup>`, TypeScript, Tailwind v4, Pinia, `@nuxtjs/i18n`.
This app is the reference for every platform (SPEC.md): what it does is what a native port will copy,
so keep its behaviour explicit and its layers clean. Domain words: `../CONTEXT.md`.

## Commands (from `web/`)
- `pnpm dev` — http://localhost:3020. Needs `.env` (copy `.env.example`) and `supabase start` in the
  repo root (the libellus stack, ports 553xx).

- Phone preview of the real app on the owner's phone (seeded, logged-in dev member, LAN URL): `../docs/DEVELOPMENT.md`, "Phone preview of the real app". QR always in an Orca tab and the reply.
- `pnpm test` — Vitest data-layer suite against the local stack. No mocks.
- `pnpm test:unit` — Vitest without the Supabase stack (`vitest.unit.config.ts`), for pure/source-contract
  and jsdom tests: `pnpm test:unit tests/book-status.test.ts` (bare `pnpm test:unit` runs only the non-stack suite). `pnpm test` always needs the stack.
- `pnpm check:sfc [files]` — compile given `.vue` files (or all of `app/`) with the Vue SFC compiler
  (script setup, template, scoped styles). Fast syntax gate; no full typecheck.
- Throwaway Supabase stack for database/e2e work: `../docs/DEVELOPMENT.md`, "A throwaway stack"
  (`source ../scripts/stack-env.sh <stack-dir>` exports its env). Never the shared stack.
- `pnpm lint` — ESLint over TS, Vue and JS (see **Lint** below). `pnpm lint:fix` autofixes safe rule violations;
  `pnpm lint:prune` drops baseline suppressions a fix made unnecessary.
- `pnpm schema:snapshot` — regenerates `../supabase/schema-snapshot/`, the current definition of every
  database object, from the local stack (up and migrated; one catalog query, about 1 s). Run it after a
  migration and commit the result with it: CI fails on a stale snapshot. The files there are generated,
  read-only, one per object; never edit one by hand (`../docs/TESTING.md`, "The schema snapshot").
- **Never edit an applied migration** (`../supabase/migrations/`): `supabase db push` has recorded its version
  and never reads the file again, so the edit reaches the local and CI stacks only and production keeps the old
  definition. Write a new migration that corrects it; `ci.yml` fails a pull request that does anything but add
  a file there.
- `pnpm e2e` — Playwright, iPhone viewport, WebKit, Reduce Motion on, on the static build served
  like Pages (`e2e/build.ts` + `e2e/serve.mjs`, :4327). `LIBELLUS_E2E_DEV=1` runs it on `nuxt dev`. One Playwright
  run per `LIBELLUS_E2E_PORT` at a time (`reuseExistingServer: false` in `playwright.config.ts`).
- `pnpm build` / `pnpm generate` — `nuxt generate` to `.output/public`.
- `pnpm perf` — the client performance harness (production build, throttled Chromium and WebKit, scripted
  journeys, a table): `perf/README.md`; findings in `../docs/perf/`. Needs its own throwaway stack, never the shared one.
- Sentry (`plugins/sentry.client.ts`, `utils/sentry*.ts`, `utils/uiFrozen.ts`): off without `NUXT_PUBLIC_SENTRY_DSN`; its SDK stays in the lazy `sentry.<hash>.js` chunk, out of the precache. Anything new that can reach an event goes through `scrubEvent` and, if it adds data, into the privacy notice (docs/OPERATIONS.md, "Sentry").
- Shared UI base, shared chat package, portable components, Regal, ebook reader, buddy reads: read `../docs/agents/web-practices.md` before touching them; base APIs are in Storybook and the package READMEs.
- **Mobile first: VoiceOver, touch and gestures before desktop/keyboard** (every swipe, drag and long press has a single-tap alternative; text at 200 % reflows).
- No full typechecks (`nuxi typecheck`, `tsc --noEmit`) unless asked. Before commit run `pnpm check:sfc` and `pnpm test:unit` (targeted), then the stack test if data changed.
- Never read `.env` or `.npmrc` (the safety hook blocks the whole command on either). Pass `NUXT_PUBLIC_*` as exported env vars when a command needs them; pnpm settings live in `pnpm-workspace.yaml` (`pnpm config list`).

## Lint
- `eslint.config.mjs` (flat, ESLint 10; run in CI's `statics` job on web changes): `@eslint/js` recommended,
  `typescript-eslint` `strict` + `stylistic`, `eslint-plugin-vue` `flat/recommended-error`, and only
  `no-comment-slop/max-comment-lines` from eslint-plugin-no-comment-slop, with its defaults: 3 lines per comment,
  5 for a file header or JSDoc section, 10 for an export description, 7 for export tags. The plugin's recommended
  preset is NOT enabled: it also bans em dashes and trailing comments, which this repo uses throughout.
- Type-aware linting runs on Nuxt app files (`app/**/*.ts`, `app/**/*.vue`): `no-floating-promises`,
  `no-misused-promises` and `await-thenable`, with the parser's project service. Tests, scripts, e2e,
  configs and packages stay on the non-typed strict config (outside the Nuxt tsconfigs). There is still no
  full typecheck in required CI. `typescript-eslint@8.79.0` refuses TS 7, so the app keeps
  `typescript@^7.1.2`, and the linter gets TS 6.0.3 from `packages/eslint-tooling/`; `pnpm-workspace.yaml`
  `packageExtensions` gives `eslint-plugin-vue` the same TS 6 for its TS utils. Never downgrade the app's TS.
- Deliberate rule adjustments (each says why in `eslint.config.mjs`): `no-undef` off for TS/Vue (Nuxt auto-imports,
  TS globals); `vue/multi-word-component-names` off for Vue SFCs (Nuxt file-routed pages/layouts and single-word
  components); `vue/require-default-prop` off for Vue SFCs (Vue 3 TS optional props `?` default to `undefined`);
  `@typescript-eslint/consistent-type-definitions` = `type`; `@typescript-eslint/no-unused-vars` ignores `^_` names.
  Unused disable directives are errors. Generated output (`.nuxt/`, `.output*/`, `dist/`, test/e2e reports, `sentry-maps/`),
  `node_modules/`, `perf/.data/` and the vendored `app/reader/foliate-js/` are ignored.
- **Baseline:** legacy violations that predate the strict config are tracked in `web/eslint-suppressions.json`
  (0 entries today). The 12,808 legacy violations from adoption were cleared in the lint cleanup PR stack; the
  baseline is now empty (`{}`). `pnpm lint` runs `scripts/check-lint-baseline.mjs` (fails if the baseline
  gains any entry) and `eslint . --max-warnings=0`, so any error or warning fails, even in an existing file. Never run
  `eslint --suppress-all` to hide new code — new code follows the rules. Keep the baseline empty; run
  `pnpm lint:prune` only if an explicit baseline entry ever needs removing.

## Architecture
- **Page → Pinia store → repository in `app/data/` → client.** Pages and components render state and
  forward actions; stores hold view state and call repositories; repositories hold all data access
  and the client-side domain rules.
- `app/data/` is framework-free TypeScript: no Vue, no Nuxt, no auto-imports. Repositories receive the
  Supabase client (`createSupabaseClient`, handed out by `useBackend()`) and anything else they talk to
  (`fetch` for search) as arguments, so Vitest drives them in plain Node and a native port
  reimplements them 1:1.
- No Supabase calls in pages, components or stores — only through a repository.
- Rules live in the database (constraints, triggers, RPC, RLS), never only in the client. Every
  multi-row change is one RPC, so a native client calls the same function.

## UI
- Mobile first: tab bar, bottom sheets, 44px touch targets (`--size-touch`), `env(safe-area-inset-*)`
  through the `screen-inset` utility. Designed for the phone; on wider screens the same layout sits in
  a centred column and must still look finished. No separate desktop layouts in v1.
- Colours, spacing, radii, type: only Tailwind utilities from the generated theme (`bg-surface`,
  `px-md`, `rounded-md`, `text-body`, `text-ink-muted`). Never hex values, raw colours or arbitrary
  px in components. Tokens come from `design/tokens.json` (`cd design && pnpm tokens`); never edit
  `tokens.generated.css`. Tailwind's default palette, radii, shadows and type scale are switched off.
- The design system is direction D "Night Reader": `../docs/DESIGN.md` (token roles, type,
  components, the theme rule) and `../docs/MOTION.md`. Build screens from the base components in
  `app/components/ui/` (`UiButton`, `UiSheet`, `UiCover`, `UiStars`, `UiRow`, …; the base's, except the domain ones: see above) and the shell in
  `app/components/shell/`. Every token has a light and a dark value, so a component never branches
  on the theme and never uses `dark:` variants. Book titles are `book-title` (serif); dates and
  figures `figures` (mono).
- Accessibility (`../docs/ACCESSIBILITY.md`): WCAG 2.2 AA in both themes. Text only in the text
  tokens (`ink`, `inkMuted`, `inkFaint`, `accentInk`, `error`; never `inkGhost`), a name from
  `en.json` on every icon button, a cover `decorative` where its title is beside it, one `h1` a
  page, a polite status for what comes and goes. A screen or sheet on a critical path (below) gets an
  `expectAccessible` scan in `e2e/a11y.spec.ts`, in one theme, dark (the design's own room); colours
  come from tokens that `../docs/ACCESSIBILITY.md` already checks in both themes. `pnpm dev` shows
  axe's findings in the DevTools' Nuxt a11y tab.
- Every interactive element (and every element a test reads) gets `data-testid="<screen>.<element>"`
  (`start.title`, `search.query`, `book.finish`). It is the native accessibility identifier too, so
  name it for what it is, not how it looks.
- Offline (#15): every action that writes is disabled and says "Offline" while `useOnline()` is false
  (`<UiButton :offline="!online">`, or `:disabled` plus `common.offline` on other controls), and its
  repository refuses it anyway (`{ online: isOnline }`, error `offline`). A new write gets both.
- All copy goes through the message file `i18n/locales/en.json` (`t('home.empty')` / `$t(...)`):
  labels, errors, placeholders, `aria-label`s, the document title. No hard-coded strings in
  templates or stores. Keys are `<screen>.<thing>`.
- Two languages, English and German (issue #257, `docs/i18n/README.md`): a new string is a key in `en.json`
  and gets its German with `pnpm i18n:translate` (it translates only the keys `de.json` lacks; read the
  diff, commit both files and `.i18n-kit.lock.json`). The parity test fails on a missing or extra key or a
  changed `{placeholder}`, `|` form or `@:link`. German is up to half as long again: a label must still fit
  at 360 px (`LIBELLUS_E2E_GERMAN=1 pnpm exec playwright test e2e/i18n` shows what does not). Dates, numbers
  and relative times go through `Intl` with the active locale (`utils/intl.ts`), never a hard-coded
  English format; the order and punctuation around them are copy (`{day}. {month}` in German). The app
  language is chosen by `utils/locale.ts` (the phone's, or the member's choice on the Profile): never read
  `navigator.language` for what is shown.

## Testing seams
- Database rules: pgTAP in `../supabase/tests/`, acting as a real signed-in member.
- Data layer: Vitest in `tests/`, through the repositories against the local stack. Fixtures come from
  `tests/support/stack.ts` and carry the run tag (`uniqueEmail`), so a run only cleans up its own data.
- Pure/component tests: `pnpm test:unit <files>` — `vitest.unit.config.ts`, no stack. Most source-contract
  tests are plain Node `readFileSync` + assertions on source (strip comments before matching; do not
  depend on formatting); set `// @vitest-environment jsdom` per file when a DOM is needed. Compile-check
  an SFC with `pnpm check:sfc [files]` (`vue/compiler-sfc` needs no separate dependency).
- Search: recorded responses through the injectable `fetch`; never call live external APIs in tests.
- User flows: Playwright in `e2e/`, found by `getByTestId`, copy compared against `en.json`.
- No component snapshots, no tests of internal state shapes.

## Definition of done for a screen
1. Works against the local stack on a phone viewport.
2. Data behaviour covered in `tests/` where it touches Supabase.
3. A Playwright flow in `e2e/` only for a critical path: getting in (sign up with an invite code, the
   six-digit code, sign in, sign out); the core loop (search → add → start → update progress →
   finish); offline (the app opens offline on its kept Library, changes made offline sync later);
   what leaves the app (the public reading page, a Book card, the waitlist form); deleting the
   account; and, when it lands, the social loop. Everything else is tested where it is cheapest:
   rules in pgTAP (`../supabase/tests/`), logic in Vitest (`tests/`: pure functions, repositories
   against the local stack). Motion and visual polish are not tested end to end.
4. Entry in `../docs/parity.md`: states, actions, copy keys, test IDs, the Playwright flow.

## Gotchas
- Realtime: the app's Supabase client is built with `@supabase/realtime-js` aliased to a stub (`app/data/realtimeStub.ts`, bundle size). The import job's live feed
  (`data/importJobFeed.ts`) is the one place that loads the real client, as `import('#realtime-client')` (`realtime.config.ts`: its own `realtime` chunk, not precached), only while
  a job of hers is live. A new Realtime use goes through that door, never through `client.channel()` (the stub throws); keep it lazy and off the entry.
- Tailwind v4 only rescans sources when CSS changes. After adding classes in a component, run
  `touch app/assets/css/main.css` or the new utilities are missing in dev.
- pnpm 11+ fails an install on dependency build scripts nobody approved (`ERR_PNPM_IGNORED_BUILDS`).
  Approvals live in the committed `pnpm-workspace.yaml` (`allowBuilds`; pnpm reads it only there, not
  from `package.json`). When a new dependency needs one, `pnpm add` writes a stub
  (`<pkg>: set this to true or false`): decide `true` or `false`, never commit the stub as is.
  Local and CI both use pnpm 12.
- Install packages with `pnpm add <pkg>@latest`.
- The local stack is libellus' own (`project_id = "libellus"`, ports 553xx). Never `supabase stop
  --all` and never reset another project's database.
- `web/dist` is a symlink to `.output/public` created by `nuxt generate`.
