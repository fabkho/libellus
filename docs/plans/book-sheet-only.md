# Book sheet-only: the only Book presentation

Status: implemented on `feat/book-sheet-only`; owner decision: "Completely move to the Book sheet. Right now we have an admin/owner-only toggle in Customization to switch between sheet and page — this should now default to sheet, remove the old page variant completely, every book now should open in a sheet. Remove this option."

## What changed

- **Every signed-in member, every width**: the rollout gate removed (`NUXT_PUBLIC_BOOK_SHEET`, `runtimeConfig.public.bookSheet`, `bookSheetAllowed`/`sheetEnabled`, `useBookPresentation`, `utils/bookPresentation`), the 48rem wide-viewport page fallback removed, and every Book link (`BookLink`, Search, Notes, buddy suggestions, authors, Collections, Library, Home) opens the Book sheet. `NUXT_PUBLIC_SHELF_OWNER_ID` stays for the unrelated owner features (published shelf, notifications, errors).
- **Owner toggle removed**: `components/customization/BookOpen.vue`, `composables/useBookPresentation.ts`, `utils/bookPresentation.ts`, `libellus-book-presentation`, its Customization section/IDs/copy keys (en/de), reset call and tests (`tests/book-presentation.test.ts`). Customization has no Book-open section for anyone; no stored key is read or cleared by Reset.
- **Old page removed**: `pages/book/[key].vue` is only a minimal route host (`layout: false`, `screen: 'book'`, sr-only `book.routeHost`); the old topbar/back (`book.back` copy key removed), page `frame="page"` branch and page-only CSS/section code are gone from `DetailBody`/`DetailSheet`/sections. The shared `DetailBody` renders only the sheet frame.

## Direct/cold `/book/<key>` route host

- `middleware/book-route.global.ts` (client only) handles `/book/<key>` after auth middleware. Signed-out addresses keep auth middleware's behavior (redirect to sign-in/verify; public `/r/[token]/book/[book]` stays public and untouched).
- `parseBookTarget(path, query)` accepts only `/book/<key>` with a valid `parseBookKey` key and no query or only `?with=<id>` (invalid/duplicate/empty `with` is ignored). Anything else is `invalid` (`key` or `query`) or `other`.
- **In-app link while already in the signed-in shell** (`canHostBookOver(from)` — layout `tabs` and not the initial navigation): returns `false` from middleware and queues `{ kind: 'open', href, key, withMember, stepBack: false }`; the shell controller opens the sheet without a route change. The sheet's base `UiSheet` owns the layer entry and its `layerHref` (`/book/<key>[?with=]`), so the URL changes to the Book address while Home/Library stays mounted underneath. This is the normal path for `BookLink`/PressLink taps, Search, collections, etc.
- **Cold load or page outside the shell**: middleware queues `{ kind: 'open', ..., stepBack }` and `navigateTo(origin, { replace: true })`. `origin` is `bookRouteOrigin(history.state.back)` when it is a safe internal, non-Book, non-auth, non-share reading page and `state.position > 0`; otherwise Home `/`. The invalid target queues `missing` instead. After the origin page settles, `provideBookDetail()` drains the queue:
  - `stepBack` (reload of a layer entry whose history remembers the origin): `history.back()` to the real origin entry first, so a reload leaves no duplicate history entry, then opens the sheet.
  - `openBook(href)` opens over Home/origin; the sheet's layer entry pushes `/book/<key>[?with=]` again, so Back closes to the origin (Home for cold loads), reload reopens over Home, `?with=` is preserved on the layer address and in the request, and invalid/unsupported keys land on the origin with the dismissible missing notice (`book.sheetError[data-kind=missing]`) — never the old page or a blank error.
  - A failed lazy sheet chunk catches in the controller, reports `{ kind: 'chunk', key, href, withMember }` in the shell (`SheetFailure.vue`, Retry retries the same open, Close dismisses); no navigation to the old page. The sheet stays unmounted until Retry succeeds.
- **No reopening loop**: draining guards `/^\/book(?:\/|$)/` route paths and opens sequentially; a stale pending activation is invalidated by route/context changes, account/member changes clear the queue on shell disposal, and the watch on `route.fullPath`/`search.isOpen` dismisses failures/closes pending requests.
- **History/back/focus**: layer Back closes the sheet to the origin; reload of `/book/<key>` reopens over Home (or remembered safe origin) with the layer address intact; in-app close restores the origin scroll (Home acts as the tab place plus `keepPlace`; the shell also holds the origin page's scroll for 1.5 s while the sheet leaves so rows that give way cannot clamp Home to the top); focus returns to the trigger or page heading; Notes → Back restores the sheet, expanded About and scroll as before.

## Shelf bridge and public exception

- Regal shelves hand verified Book addresses to the same controller:
  - Profile **Your shelf**: `components/profile/Shelf.vue` passes `ownMemberShelfBookSheet([...library.reading, ...library.finished])` (or `publishedMemberShelfBookSheet()` for the owner's published file, whose ids fail closed) to `ShelfRowCard`.
  - Friend profile and full friend shelf: `pages/friends/[member]/{index,shelf}.vue` use `friendMemberShelfBookSheet(...)` over the shown finished records; unverified/Manual Books stay unreachable and keep Regal's native detail.
  - Year in review: `pages/profile/[year].vue` passes the same book-sheet map to `ShelfYearRow`.
  - Full-screen stack: `components/shelf/Stage.vue` watches the picked Book synchronously, resolves its verified target, `putAway()`s the pick and calls `bookDetail.openBook(href, { origin: sheet.origin, trigger })`; unavailable mappings keep Regal's detail. Close returns to the shelf and restores its state.
- Public `/r/[token]/book/[book]` reading-page cards remain public reading-page views outside the signed-in shell.

## Edge cases and decisions

- Invalid key/unsupported query: origin (Home or remembered) with a graceful dismissible missing notice; no URL rewrite to `/book/...`, no old page; `?with=` invalid values silently ignored.
- Signed-out `/book/<key>`: auth middleware redirects as any protected path; pending share/follow/buddy links stay auth's.
- Chunk failure: recoverable in-shell error with Retry + Close; never fallback navigation; sheet request/body not mounted.
- Quota/storage/offline behavior is unchanged inside the sheet; direct cold `/book` in the service-worker shell opens over Home and reloads offline (see `comics-release-sw.spec.ts`).
- Sheet loading layout: series slot sticks once a preview/Book has a series; the loading action card matches the sheet reading card (`--size-row` 48 px and no title-row top margin) and speculative rating chip space is not reserved for an unknown Book outside the Library, so opening from Home does not move above-the-fold/action boxes when the Book arrives.
- Author line: `AuthorLine` sheet line-height is 22 px and the loading skeleton uses the same `author-line` height; the author chevron is boxed to line height so async author links do not shift the series line.
- Scroll hold: the shell keeps the origin page at its pre-sheet scroll for 1.5 s after close (with the same `keepPlace` rules as router navigation), stopping on member input.

## Tests and checks

- Unit (`pnpm test:unit`): 287 files, all passing, including `book-route-host.test.ts` (origin/queue/middleware/page-shell source contracts, removed files/flag/toggle, shelf bridge wiring, SheetFailure), `book-sheet-host.test.ts` (all members/widths, chunk failure/retry, side effects, pager/history), `book-sheet-discovery/lifecycle/return/pager/core/cover-light/cover-fit/cover-source/cover-motion/close-target/flight`, `book-detail-extraction/sections`, `member-shelf-row`, `shelf-row-bridge`, `book-sheet-astra`, `comic-reader-surface`.
- SFC gate `pnpm check:sfc` (317 files) and `pnpm lint` clean; `pnpm i18n:verify` 0 errors; `node scripts/check-docs.mjs` clean.
- E2E (built static flows app, WebKit + Chromium, local throwaway stack): direct/cold `/book/<key>` sheet over Home with `?with=`, reload/Back, invalid key, chunk failure Retry, wide 1024px and non-owner member (`book-sheet.spec.ts`); close-origin/pager/cover-flash/swipe-fixes/collections/astra/real-astra; customization has no Book-open section; book-open WebKit+Chromium; ebooks; first-published; google-books; offline; comics-pdf (PDF link/read/resume, system Back after reload); comics-release + SW; reader and reader-stale-chunk; book-notes; buddy-read/suggestions/page-ref; friends/social/pulse-heart; collections cover/drag/swipe/motion/undo; library sweep; progress/start-finish/finish-slide/reading-log-edit/add-finished/edit-total; a11y; sharing/search/reading-page/rate-from-sheet; etc. See `/tmp/book-sheet-only-report.md` for counts and commands.
- Evidence screenshots in ignored `web/test-results/book-sheet-only/`, copied to `/Users/fabkho/code/libellus/web/test-results/book-sheet-only/`, key shots opened with `orca file open` from main worktree.

## Residual risks / notes

- The `back.ts` and other Android emulator scripts are updated for the sheet flow but were not run on a device in this pass.
- `book.since` in the sheet uses the sheet copy "since 3 Oct" (previously the old page's "Since 3 Oct · day 4"); Library cards keep their existing since/day copy.
- The legacy `Back` key `book.back` was removed from locales as unused; `book.sheet.close` is the sheet's close control/testid.
- Perf `flight-soak.spec.ts` keeps its script updated to the sheet close, not part of the default CI run.
- Full suite was not run end to end; affected suites and all changed paths were covered by the targeted WebKit/Chromium runs listed above.
