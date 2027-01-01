# Collections improvements — implementation plan

Status: proposed split for owner go-ahead (2027-01-01). Product proposal and agreed owner
answers: `docs/proposals/collections-improvements.md` (PR #916). All six improvements ship in
**one release** (`1.86.0` expected); work lands as separate PRs/lanes and merges before the
release is cut.

Storage assumption: covers use private **Supabase Storage `collection-covers`** (the S3-compatible
object storage already used by profile photos); no AWS S3/R2 cover bucket.

## Executors and difficulty

- **High / Astra 6.3 sub-agent** — complex UI motion and gesture work. Astra runs only as a
  sub-agent launched from inside a DeepSeek `normal` Orca worker; never as an Orca worker itself.
  The DeepSeek worker owns integration, store wiring, tests, docs and commits.
- **Medium / DeepSeek `normal` Orca worker** — schema/storage/RLS decisions, store/offline queue,
  drag math, image pipeline, cover UI integration, preflight.
- **Low / DeepSeek `simple` Orca worker** — mechanical UI-base change, page chrome/sort/padding,
  toast hookup, i18n/docs/tests.
- All Orca workers run `pi` (`--agent pi`); tiers resolve through the machine profile. No Qwen
  or other local models. No hard-tier worker is needed for this plan.
- Reasoning levels: every DeepSeek worker and DeepSeek sub-agent is dispatched at the highest reasoning (`:xhigh`; never `max`, which scores lower). Astra 6.3 sub-agents use `:high` or `:medium` only — never `:xhigh` (and not `max`); H1/H2 default to `:high`.
- One worker/worktree per task; disjoint files parallelize. Astra work packages live in the same
  DeepSeek interaction worker's worktree so they do not collide on `EntryList.vue`.

## Tasks sorted by difficulty

| ID | Difficulty / executor | Concern | Depends on | Scope and files | Done when |
|---|---|---|---|---|---|
| **H1** | High — Astra 6.3 sub-agent inside DeepSeek `normal` worker | AnimatedList-inspired list motion | M3 (drag) merged | Adapt Vue Bits AnimatedList feel to real Collection `<ol>` rows: soft scale/opacity/translate entrance with gentle first-paint stagger, press/glow feedback, room-open/close for add/remove/undo; `UiListMotion`/CSS + repo motion tokens; no wheel interception, custom scroll, listbox semantics, Hugeicons or `motion-v`; sort swaps stay instant; drag transforms remain on `<li>`; Reduce Motion skips travel/stagger. `EntryList.vue`, motion helpers/styles, `docs/MOTION.md`, `docs/parity.md`, unit/Playwright motion+a11y tests. | Motion matches AnimatedList feel in real rows; drag remains clean; 320–390 px, Light/Dark, long titles, Reduce Motion and a11y tests pass; no new runtime deps. |
| **H2** | High — separate Astra 6.3 sub-agent inside the same DeepSeek `normal` worker | Swipe-to-remove gesture and row action | H1, M2 (store contract) merged | Repo-native `useSwipeRow` + row wrapper modelled on Vue Bits SwipeRow: pointer touch/pen/mouse, 10 px hysteresis + axis lock, flick/velocity + projected settle, rubber band, ~80 px left action rail, full-swipe commit at ~60%, reveal-tap Remove, one open row, close on other open/scroll/row tap, cancel with grip/hold-drag, swipe disabled while lifted; keyboard focusable toggle, closed rail inert/aria-hidden, live region, focus after remove; Reduced Motion snap; sorted views allowed; offline/error rollback; integrate into `EntryList.vue`; Playwright touch/mouse/keyboard/a11y/reduced-motion/320 px; `docs/MOTION.md`, `docs/parity.md`. | All SwipeRow interactions work touch/pen/mouse; drag/grip/hold and page scroll never fight swipe; keyboard/action accessible; no new runtime deps; tests pass. |
| **M1** | Medium — DeepSeek `normal` | Database, Storage and RPC contract | none | One worker owns both migrations to avoid snapshot/pgTAP merge races: (a) `restore_collection_entry(p_collection, p_entry, p_position)` additive security-definer RPC, membership/order/Library validation; (b) `collections.cover_path` nullable text + path constraint, edit trigger bumps `updated_at` on cover change, `set_collection_cover(p_collection, p_path)` (own collection, path shape, uploaded object exists, returns previous path); private Storage bucket `collection-covers` (size/type limits, per-member folder RLS); no DB refusal on account deletion (client clears folder). New migration file(s), regenerated `supabase/schema-snapshot/`, pgTAP tests (restore, cover, updated_at, RLS/storage where testable), docs if backend contract notes. | Migrations + snapshot clean; pgTAP passes; RPCs enforce own member/path; no applied migration edited. |
| **M2** | Medium — DeepSeek `normal` | Undo restore store and offline queue | M1 | `data/collections.ts`, `stores/collections.ts`, `queuedWrites.ts`/outbox ordering: `restoreCollectionEntry` exact position; remove → undo serialization online/offline; count/cover summary patches; refusal/rollback leaves rows honest; unit tests (`collections.test.ts`, `collections-edited.test.ts`, queued writes); contract helpers exposed for UI/toast. Merge before M4/L3/H2 integration. | Online and offline remove + Undo restores exact position; queued order is deterministic; refused/restore failure handled; unit tests pass. |
| **M3** | Medium — DeepSeek `normal` | Drag last-position bug + auto-scroll stale rect drift | none | `useDragReorder.ts`: direction-aware comparator (`rowCenter < centerY \|\| (rowCenter === centerY && j > index)`), clamp/offsets preserved; re-read row rects on auto-scroll/layout changes to remove stale-rect drift; unit matrix in `drag-reorder.test.ts` (equal/uneven, 1/2/many, cancel, offsets); Playwright mouse/touch reorder first/middle/last, long-list auto-scroll, offline, Reduce Motion, 320 px; docs parity/MOTION if behavior wording changes. | Reaching last position works for equal/uneven rows; long-list auto-scroll drops at correct place; all drag tests pass; merge early (unblocks H1/H2). |
| **M4** | Medium — DeepSeek `normal` | Custom cover data, crop/encode, cache, upload | M1; merge after M2 for shared collections data/store | Generalize profile-photo crop/encode helpers (`Photo.vue`, `data/avatar.ts`, `utils/avatarRaster.ts`) for 2:3 portrait ~512 px WebP/JPEG no EXIF; `data/collectionCover.ts` + `stores/collectionCover.ts`: private bucket paths, upload/replace/remove via `set_collection_cover`, download + IndexedDB cache (`LOCAL_DATABASE_VERSION` bump, store in `LOCAL_STORES`), offline/restore fallback to mosaic, clear folder on delete/account deletion; extend collection summary/detail data with `cover_path`; sharp encode tests + cache/store tests. No page UI yet. | Avatar-style upload/cleanup reused; cached cover works offline; missing/failed image falls back to mosaic; encode tests pass; no binary in localStorage. |
| **M5** | Medium — DeepSeek `normal` | Cover UI, effective cover display, dashed-box height | M4; merge after L2 and L3 (shared `[id].vue`/list files) | Collection options sheet row **Cover** opens cover sheet with preview, **Choose image**/Replace/Remove, crop/zoom sheet adapted from profile `Photo.vue` (keyboard/slider, 2:3, upload online-only error if offline); default mosaic restored when cleared; effective cover shown everywhere a Collection face appears (`/collections`, Library Collections row, PickerSheet, Collection page identity where applicable); custom cover allowed on empty Collection; `.new` dashed box height aligned with mosaic; i18n en/de; `docs/covers.md`, `docs/parity.md`, `docs/OPERATIONS.md` backup note; Playwright upload fixture/crop/remove/fallback/empty/offline/320/a11y. | Cover upload/replace/remove works from options sheet; mosaic default and fallback intact; all Collection faces show custom cover; docs/tests pass. |
| **P1** | Medium — DeepSeek `normal` | Full release preflight | All above merged | Fresh private throwaway stack (Realtime included, db reset); `pnpm e2e:build`; full Playwright `--retries=0 --workers=3`, unit suite, pgTAP; fix only proven test flakes/required assertions with evidence; report `/tmp/preflight-flows-collections-report.md`; stop stack/server. | Full suites clean with documented counts; no product/test weakening; report delivered. |
| **L1** | Low — DeepSeek `simple` | `@fabkho/ui` sort icon + active button state | none (separate `fabkho/ui` repo) | Add `sort` icon to `IconName` union + Lucide mapping; optional active/pressed visual prop on `UiRoundButton` (accent/filled disc) and Storybook/check if present; docs check; release new `@fabkho/ui` tag/version for the app to consume. | UI package release published; icon/active prop available; tests/storybook/docs check pass. |
| **L2** | Low — DeepSeek `simple` | Sort button + empty-state padding | L1 | Bump `@fabkho/ui`; move sort from header pill to top-bar round icon before `+` (order **Sort · + · More**), opens existing sort sheet, active state + `sortedHint`, accessible label includes current sort; remove header pill; add `px-screen` to both pushed Collection empty states (`/collections`, `/collections/[id]`); keep `UiSearchPrompt` padding unchanged; i18n en/de; `docs/parity.md`; Playwright sort + empty padding geometry/a11y. Merge before L3/M5 due `[id].vue`. | Sort works from top bar with active state; empty states aligned with app padding; no overflow at 320 px; tests/docs pass. |
| **L3** | Low — DeepSeek `simple` | Undo toast component and page hookup | M2; merge after L2 | New `CollectionUndoNote.vue` modeled on `components/ebooks/LinkNote.vue` (fixed above tab bar using `--float-bottom`/`--size-tab-bar`, raised pill, polite `role="status"`, fade/slide): “Removed {title} from {name}” + **Undo** for 5 s; hook to store undo state in `[id].vue`; exact-position restore; focus/live-region; offline/queued/refusal behavior; i18n en/de; e2e remove+Undo exact position, timeout, offline. Merge before M5. | Toast floats above tab bar, Undo restores exact position, timeout/offline/failure handled, tests/a11y pass. |

## Waves and merge order

1. **Wave 1 (parallel):** `L1` (UI base repo), `M1` (DB/storage contract), `M3` (drag fix +
   auto-scroll). These touch disjoint files/repos. Merge `M3` first in libellus, then `M1` (when
   its checks pass).
2. **Wave 2:** `L2` (sort + empty padding) after `L1`; `M2` (undo store) after `M1`;
   `H1` (Astra list motion) after `M3`; `M4` (cover data/cache) can start on `M1` and merges
   after `M2` to avoid shared collections-data conflicts.
3. **Wave 3:** `H2` (Astra swipe row) after `H1` and `M2` in the same interaction worker
   worktree/branch as H1 (two Astra sub-agent passes); `L3` (Undo toast) after `M2` and `L2`.
   `H2` and `L3` can proceed in parallel (different files while `[id].vue` is held by L3).
4. **Wave 4:** `M5` (cover UI/display) after `M4`, `L2`, `L3`. Then `P1` (full preflight) on
   `origin/main`.
5. **Release:** curate member-friendly notes for the single release (all six improvements),
   merge release PR, watch release to production, verify tag/production ref/migrations/functions/
   Pages/betterreads.de/release flows. No Android shell change expected (web-only), so no new APK
   unless something native changes.

## Agent boundaries for Astra work

- **H1/H2 live in one DeepSeek `normal` worker** (`collections-interactions`) so both Astra
  sub-agents edit the same worktree sequentially: Astra #1 does H1 list motion; DeepSeek verifies
  and commits; Astra #2 does H2 swipe row on top; DeepSeek integrates store callbacks, tests, docs
  and commits. This avoids two Orca workers colliding on `EntryList.vue`.
- **H1/H2 DeepSeek worker is not alone in starting before all data exists:** H1 only needs M3;
  H2 needs M2's remove/restore store contract. If M2 is not merged when H2 starts, H2 uses a
  thin callback interface and DeepSeek wires it once M2 lands; no duplicate store logic.
- **Astra** is asked for the difficult motion/gesture implementation and visual feel only; it
  does not change store/outbox/migrations, add dependencies, or merge. DeepSeek verifies actual
  diffs, runs tests, handles regressions and commits.
- **No Astra for M5 cover crop UI:** it reuses the profile-photo flow (`Photo.vue`/`avatar.ts`)
  and is DeepSeek `normal`. If the crop sheet turns into bespoke visual work, escalate only that
  slice to an Astra sub-agent inside the same M5 DeepSeek worker — never a standalone Astra worker.
- Every task: branch from latest `origin/main`, targeted checks (unit/e2e, ESLint, `check:sfc`,
  docs check, `git diff --check`), no full typecheck; migrations run snapshot + pgTAP; stop any
  private stack/server before reporting; report to `/tmp/<task>-report.md` and do not push until
  the coordinator/worker protocol says so (orchestration dispatches push/PR per task).
