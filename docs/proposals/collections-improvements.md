# Collections improvements — proposal for owner review

Planning only. Reviewed against `a9661c2d` (main after 1.85.1); collections code is unchanged since the earlier baseline `91bba42e`. No implementation code or production database was touched; findings come from the repo, GitHub, Linear search and the two Vue Bits pages (their rendered pages are JS-only, so their published source/registry files on `DavidHDev/vue-bits` were read).

---

## Owner decisions (2027-01-01) — plan at a glance

This section records the owner's answers and supersedes the earlier option lists in sections 4–6 where they differ.

**Release shape:** one release with all six improvements. Implementation can still land as separate conflict-free PRs/lanes, but they merge to `main` before a single release is cut.

1. **Collection cover (req 1) — uploaded image only, mosaic remains default.**
   - Keep the current four-book mosaic as the default; no Book-picker cover mode.
   - Add an optional custom uploaded image as the Collection's cover; when none is set (or the image cannot load), show the mosaic exactly as today.
   - Reuse the profile-photo flow (`components/profile/Photo.vue`, `data/avatar.ts`, crop/zoom controls, canvas encode, error states, private bucket upload/cleanup) as much as makes sense, adapted to a 2:3 portrait collection cover instead of a circle.
   - Store in private object storage: the recommended bucket is Supabase Storage `collection-covers` — the same S3-compatible object storage and client/RLS/cleanup pattern already used for profile photos (`avatars`). Not AWS S3 and not the public catalogue R2 `libellus-covers` cache (which is served through `/c/`); confirm only if owner specifically wants R2/AWS instead.
   - Crop client-side to 2:3 portrait (~512 px wide, WebP with JPEG fallback, no EXIF/GPS), cache the small result in IndexedDB for offline display, fall back to mosaic while uncached/offline. No server resize.
   - Custom cover may be set on an empty Collection (lists show the cover; the page keeps its empty state). Changing/removing a cover counts as an edit and moves the Collection to the top (`updated_at` bumps). Replacing/removing/deleting clears old files through the Storage API; account deletion clears the member's cover folder client-first (no hard DB refusal in the first cut). Cover bytes are not in the nightly backup; after restore, paths remain but images fall back to mosaic.
   - Additive migration only: `collections.cover_path` + constraints/trigger/RPC (`set_collection_cover`) + `restore_collection_entry` (below); snapshot + pgTAP + docs (OPERATIONS backup note, covers, parity). Keep the existing ambient/colour behaviour; no cover-book colour lookup.

2. **Swipe-to-remove (req 2) — Vue Bits SwipeRow behaviour, repo-native implementation.**
   - Match the interaction and feel of `https://vue-bits.dev/c/micro/swipe-row`: pointer swipe on the row body (touch, pen and mouse), 10 px hysteresis and axis lock so vertical scroll wins, velocity/flick + projected settle, rubber-band resistance, ~80 px left action rail, full swipe commits primary **Remove** at ~60% width, short swipe reveals the rail for tap-to-remove; one open row at a time; grip and hold-to-lift drag keep working and cancel swipe; swipe disabled while a row is lifted.
   - Model the implementation on the SwipeRow source but implement with the repo's own pointer/WAAPI/CSS tokens; do not add `motion-v` or Hugeicons dependencies. Reduced Motion skips spring/settle animation; following the finger stays 1:1.
   - Keyboard/focusable action toggle (hidden until focus, `aria-expanded`/`aria-controls`, rail `inert`/`aria-hidden` when closed, Enter/Space/Delete/Escape handling, polite live region) plus the existing tap-only Book-page Collections picker as the non-swipe alternative. No visible per-row overflow button in the first cut.
   - Swipe removal is allowed while a sort view is active. Removal uses existing `remove_from_collection`; offline queued removal and refused/failed rollback keep the row/error honest.
   - **Undo:** a floating toast/pill above the tab bar, reusing the `components/ebooks/LinkNote.vue` pattern (`bottom: calc(var(--float-bottom) + var(--size-tab-bar) + var(--spacing-sm) - var(--viewport-pan, 0px))`, raised pill, polite `role="status"`, fade/slide in and out): “Removed {title} from {name}” + **Undo** button for 5 s. Undo restores the book to its exact prior position through a new atomic `restore_collection_entry` RPC (additive migration + snapshot + pgTAP), serialized with the removal in the offline queue; focus and live-region announcements handled.
   - Row list uses `UiListMotion` for add/remove/undo room-open/close + fade; see item 3 for the AnimatedList-inspired entrance feel. The drag transform stays on `<li>`, swipe transform on the inner track, and leave height/padding/opacity on the outer row, so they compose without fighting.

3. **List presentation/animation (req 3) — Vue Bits AnimatedList feel, adapted to real Collection rows.**
   - Borrow the AnimatedList look/motion from `https://vue-bits.dev/c/components/animated-list` — soft item entrance/exit with scale/opacity/translate, gentle stagger on first paint, room opening/closing for add/remove/undo and subtle press/glow feedback — implemented with the repo's motion tokens and `UiListMotion`/CSS.
   - Do not replace the Collection with AnimatedList's self-contained scrollable selection listbox: no wheel interception, no custom page scroll, no listbox/selection semantics, no Hugeicons/motion dependencies. Keep real `<ol>`/`<li>` rows, links, drag handles, swipe transforms and existing list semantics; drag and swipe remain first-class.
   - No move animation for sort changes (sort swaps stay instant/still); Reduce Motion skips travel/stagger/spring while state changes instantly; animate only visible rows; avoid per-frame Vue renders.

4. **Drag last-position bug (req 4) + auto-scroll drift:** direction-aware `targetFor` comparator so the last position is reachable for equal and uneven rows; pure unit matrix + mouse/touch Playwright (first/middle/last, 1/2/many rows, uneven heights, offline, Reduce Motion). Fix the known `useDragReorder` auto-scroll stale-rect drift in the same drag lane (re-read rects on auto-scroll/layout changes and cover with a long-list regression).

5. **Sort control (req 5):** move sort out of the page header into the top bar as a round icon-only button immediately beside `+` — trailing order **Sort · + · More**. Keep the existing sort sheet and `sortedHint`; when a sort view is active show an accent/filled active state on the round button. Add the `sort` icon to `@fabkho/ui` (with an active/pressed prop if needed); accessible label carries the current action/state, not icon alone.

6. **Empty-state padding (req 6):** add `px-screen` to both pushed Collection empty states (`/collections` and `/collections/[id]`); keep shared `UiSearchPrompt` inner padding at `px-md` for now (changing it also changes Home/Library); align the `.new` dashed box height mismatch with the mosaic box as part of the cover work. Audit other pushed empty states separately, not silently.

**Implementation lanes (all merge before the one release):**
- **Lane A — drag + auto-scroll fix** (`useDragReorder.ts`, tests, new e2e).
- **Lane B — sort button + empty-state padding** (`collections/[id].vue`, `collections/index.vue`, UI `sort` icon/pressed state, i18n, docs, tests); coordinate with A on `[id].vue`.
- **Lane C — swipe remove, Undo toast, restore RPC, list motion** (`EntryList.vue`, new swipe row/composable, collections store, i18n, `LinkNote`-style toast, migration for `restore_collection_entry`, snapshot/pgTAP, `UiListMotion`/AnimatedList-feel entry motion, docs/MOTION, tests); branch after A to avoid `EntryList`/drag conflicts.
- **Lane D — custom collection cover** (`collections.cover_path`, `set_collection_cover` RPC + bucket/RLS migration, shared crop/encode helper adapted from profile photo, IndexedDB cover cache, effective cover in Mosaic/LibraryLink/PickerSheet, cover sheet/upload UI, docs/covers + OPERATIONS backup note, tests); no Book-picker path. D's migration and C's restore migration must be ordered/disjoint (separate migration files; snapshot regenerated).

Still to confirm only: storage target — recommended private **Supabase Storage `collection-covers`** (S3-compatible, same as profile photos) vs AWS S3/R2; everything else above is the agreed direction.


## 1. Existing issue / PR / doc findings

### 1.1 GitHub and Linear

Searches run on `fabkho/libellus`: `gh issue list --state all --search …` and
`gh pr list --state all --search …` for `collection(s)`, `reorder`, `drag`, `dnd`, `swipe`, `mosaic`,
`empty state`, `sort`, `cover`. Linear was only searched read-only through `orca linear search`
(`collection(s)`, `swipe`, `reorder`, `drag`, `empty state`, `cover`) and returned no relevant open ENG
issue (only ENG-9, Done, Hardcover import planning). No Contact intake was read.

**Relevant closed/tracked work**

| Item | State | Relevance |
|---|---|---|
| [#14 Collections](https://github.com/fabkho/libellus/issues/14) | closed | Original feature issue: collections, picker, drag reorder, mosaic of first 3–4 covers, pgTAP/Vitest. |
| [#31 feat: collections — group books your own way](https://github.com/fabkho/libellus/pull/31) | merged | Initial implementation: tables, RLS, RPCs, `/collections`, `/collections/[id]`, drag/hold/keyboard reorder, picker. |
| [#313 feat(collections): a + on the Collection page to add from search, and a sort for its books](https://github.com/fabkho/libellus/pull/313) | merged | Added the top-bar `+` and the **sort pill under the count**, the `SortSheet`, `collectionSort` view-only sort and device memory. This is the chip requirement 5 wants to move. |
| [#302 feat(collections): list Collections by last edited](https://github.com/fabkho/libellus/pull/302) | merged | `collections.updated_at` + triggers; “cover is the first Book's, so it changes with an add or a reorder.” Requirement 1 changes that sentence. |
| [#597 refactor(collections): the drag's physics out of EntryList, into useDragReorder](https://github.com/fabkho/libellus/pull/597) | merged | Pure `targetFor` / `clampDy` / `offsetsFor` in `useDragReorder.ts`; unit tests in `web/tests/drag-reorder.test.ts`. **Explicitly kept one known drift**: rows measured once at lift, stale during auto-scroll. |
| [#256 feat(collections): bookends instead of a bare rectangle in the Library's Collections row](https://github.com/fabkho/libellus/pull/256) | merged | The Library row fan and bookends use `collection.covers[0]` / bookends. Cover display touches this row too. |
| [#248 docs: prototypes for the hero cover and the Collections empty state](https://github.com/fabkho/libellus/pull/248) | closed, not merged | No collection empty-state prototype is present under `docs/prototypes/` now; only `docs/images/` and other mocks exist. |
| [#358 Spec: Tags: what a Book is beyond its genre](https://github.com/fabkho/libellus/issues/358) | open | Related vocabulary only. Tags are a separate model; do **not** fold collections into tags. |
| [#331 open sign-up](https://github.com/fabkho/libellus/issues/331), [#449 pg-delta schemas](https://github.com/fabkho/libellus/issues/449) | open | Unrelated. |
| Open PRs #909, #908, #904, #881, #880, #750 | open | Unrelated (Android push, release PR, Dependabot, manga proposal). |

**Duplicate/overlap warning:** none of the six requirements has an open GitHub/Linear issue or PR. The only
overlaps are historical: #597 owns `useDragReorder` (fix must not reintroduce its auto-scroll drift), #313 owns
the sort pill and tests/docs (moving it changes `collection.sort` markup placement, not its behavior), #302's
“cover is the first Book's” wording/docs (“Last edited”) must be revised when a cover override exists.

**Docs read and current contracts**

- `docs/parity.md` Collections section (lines ~919–995): every screen, ID, copy key and edge case.
  Key points: Collection page has the sort pill under the count; drag/hold/keyboard reorder calls
  `reorder_collection(id, [all entry ids])`; Edge case says Reduce Motion: nothing glides; a reorder error
  shows `collection.reorderError` above the list and reloads the DB order; the empty state uses
  `UiEmptyState` + `UiSearchPrompt`; “the cover is the first Book's” in *Last edited*.
- `docs/MOTION.md`: laws (“arrive slow, leave fast”; “move only what changed”; “follow the finger”; state
  before motion), tokens in `design/tokens.json` (`quick` 150 ms, `standard` 250 ms, `exit` 200 ms, curves
  standard/exit/sheet…), list-change section for `UiListMotion`, Collections ordering section, Reduce Motion
  global rule in `main.css` (all transition/animations finish at once; `transition-property: none`), drag
  follow/reorder behavior.
- `docs/covers.md` (especially “Own covers”, lines ~670–760), `docs/HOSTING.md` (“Own covers”, ~236–290),
  `docs/OPERATIONS.md` (backups: Storage objects excluded; profile photos in `avatars` are not in nightly
  backup), `docs/proposals/social-v1-contract.md` (collections are private and never shown to others).
- `docs/DEVELOPMENT.md`: local stack, throwaway stack recipe, tests (`pnpm test`,
  `pnpm test:unit`, `pnpm check:sfc`, `supabase test db`, Playwright), schema snapshot via `pnpm
  schema:snapshot`, `pnpm i18n:*`.
- `docs/TESTING.md`: pgTAP/Vitest/Playwright split, full-e2e label, touch pointer simulation patterns.

---

## 2. Current architecture and constraints

### 2.1 Database, RLS and offline

- `supabase/migrations/20261003110515_collections.sql`:
  - `public.collections (id uuid pk, member_id uuid -> auth.users, name text, position int, created_at)`.
    Unique name per member lower-cased; name trimmed/1–80 chars; RLS enabled; authenticated gets **select only**.
  - `public.collection_entries (collection_id, entry_id -> library_entries on delete cascade, position int,
    added_at timestamptz)`, PK `(collection_id, entry_id)`, unique `(collection_id, position)` deferrable.
    RLS select own only; a trigger `collection_entries_same_member` keeps entries and collection same member.
  - All writes are security-definer RPCs: `create_collection`, `rename_collection`, `delete_collection`,
    `add_to_collection`, `remove_from_collection`, `reorder_collection`; `own_collection(id)` raises
    `collection_missing`. Members never insert/update/delete table rows directly. Any new write (cover) should
    follow the same RPC pattern rather than opening direct table updates.
  - `remove_from_collection(p_collection, p_entry)` deletes only the membership (Book stays in Library).
    It raises `not_in_collection` if missing.
  - `reorder_collection(p_collection, p_entries uuid[])` validates exact set of entries, then sets
    `position = ordinality`; refusal `order_mismatch`. Client sends entry ids in first-to-last order. The
    RPC is not the cause of the last-position bug (keyboard `End` and direct store moves already work).
  - `20261026020000_collections_updated_at.sql`: `updated_at` column, defaults now, triggers
    `collections_touch` (name change only) and `collection_entries_touch` (insert/delete/position update)
    bump `updated_at`; indexes `(member_id, updated_at desc)`; `sortByEdited` on device.
  - Imports use `import_place_in_collections` (`20261007120000_import_books_reads_shelves.sql`) which creates
    missing collections by name (`collections` insert only name/position — any new cover columns must stay
    nullable with a default/fallback so imports are untouched).
- Client repo `web/app/data/collections.ts`: `createCollections` maps RPCs/PostgREST; `CollectionSummary`
  has `{id,name,position,createdAt,updatedAt,count,covers: Book[]}`; `Collection` has entries and `addedAt`.
  `list()` embeds `count` and `firsts` (first `MOSAIC_SIZE = 4` entries ordered by position). `mapCollectionError`
  maps DB codes plus `not_signed_in`, `offline`, `unknown`.
- Store `web/app/stores/collections.ts`: list/page/memberships; optimistic patches (`setEntries`,
  `patchSummary` bumps `updatedAt` and sorts); `move()` applies entry move immediately then queues
  `reorder_collection` calls serially (`saving = saving.then(...)`), on error sets `reorderError` and reloads.
  `removeEntry()` calls repository, removes from memberships and page entries (or decrements summary + reloads
  list); treats `not_in_collection` as success. Note current `removeEntry` updates state only after the await
  returns; offline `queued()` returns immediately.
- Offline (#93): `data/queuedWrites.ts` includes `add_to_collection`, `remove_from_collection`,
  `reorder_collection`, `rename_collection`, `delete_collection`; repository `queued(...)` writes into outbox
  when offline or while earlier writes wait, only if the collection summary is known on device
  (`queue.collection(id)`), else returns `offline`. `data/outbox.ts` stores JSON writes in IndexedDB, flushes
  oldest-first, refused writes become `SyncFailure` (dismissible in `SyncSheet`) and `stores/sync.ts` calls
  `collections.refresh()`, i.e. the DB state replaces local optimistic state. `data/deviceLibrary.ts` keeps the
  collections summary/pages/memberships in `localStorage['libellus.collections']` (version 1).
- Offline device copy includes summary covers only (first 4 `Book` objects). A cover override must be
  represented in `CollectionSummary`/`Collection`/device copy in a backward-compatible way (old copy lacks
  new fields → treat as mosaic; no need to force-drop all offline copies unless shape validation demands it).
- Tests: `web/tests/collections.test.ts` (repository against local stack), `collections-edited.test.ts`
  (store/mocks), `collection-sort.test.ts` (pure sort/device memory), `drag-reorder.test.ts` (pure drag math).
  pgTAP: `supabase/tests/collections_test.sql` (47 assertions), `collections_edited_test.sql` (13). No
  Playwright flow currently covers collections (only `pwa-precache`, `german-pass` touch `/collections`).

### 2.2 Covers and storage

- **Book covers (catalogue)** are public artwork: `books.cover_url`, `cover_key`, `cover_widths`; own covers
  stored by `supabase/functions/cover-store` into private R2 `libellus-covers`, served at same-origin
  `/c/<32-hex-key>/<width>` by `web/functions/c/[[path]].js`. That endpoint is **unauthenticated**, cached
  immutably for a year in `caches.default` and sends no per-member auth. It is only for public catalogue
  book covers.
- **Profile photo** is the existing private-user-image pattern (`20261009120000_avatars.sql`,
  `web/app/data/avatar.ts`, `web/app/components/profile/Photo.vue`, `stores/avatar.ts`):
  private Supabase Storage bucket `avatars` (256 KB, webp/jpeg); RLS policies restrict object name to
  `<member id>/<hash>.webp|jpg` for insert/update/delete/select; client picks file, crops and resizes in
  canvas (`useImageCrop`, `utils/avatarRaster.ts`) to 512/128 px, encodes WebP with JPEG fallback, steps
  quality down to ≤100 KB, strips EXIF/metadata, hashes SHA-256, uploads, then calls RPC `set_avatar(path)`
  which verifies both files exist in `storage.objects`; returns previous path so client cleans old files.
  Device caches blobs in IndexedDB store `avatars` (`LOCAL_STORES`, `LOCAL_DATABASE_VERSION = 5`);
  displayed via object URLs. Writing is online-only; downloaded with member session, never public URLs.
  `delete_my_account` refuses with `photo_remains` while the member's `avatars` folder is non-empty;
  `data/auth.ts deleteAccount` clears the folder first.
- **Backups**: nightly DB backup excludes the `storage` schema and all Storage objects; `docs/OPERATIONS.md`
  says profile photos are not in backup and a restore shows initials until re-picked. The R2 cover bucket is
  also not in nightly backup. This precedent matters for custom collection covers.
- **Social privacy**: `docs/proposals/social-v1-contract.md` (line ~278) lists collections among data that
  never appears to other members. A custom collection cover is therefore private member content; it must
  not go on the public `/c/` immutable cache or any public Storage bucket.

### 2.3 Motion, components, dependencies and test setup

- `web/package.json` dependencies include Nuxt 4.7, Vue 3.5, Pinia, `@fabkho/ui` (GitHub tag `v0.17.0`),
  Tailwind 4. **No** `motion-v`, `@vueuse/*`, `@hugeicons/*`, `vue-bits` package or component-mount test
  library. TypeScript 7, Vitest, Playwright, sharp (dev) for image pipeline tests.
- UI base (`web/node_modules/@fabkho/ui/app/components/ui`) provides `UiListMotion.vue` (TransitionGroup
  wrapper; JS hooks animate `height/padding/border/margin` over `standard`, opacity over `exit`, move class
  over `standard`; `tag` prop; `still` disables move class; `data-moving`; `data-detached` guard for
  kept-alive/off-page screens), `UiEmptyState.vue`, `UiPill.vue`, `UiRoundButton.vue`, `UiTopBar.vue`,
  `UiSheet.vue`, `UiIcon.vue`, `UiAmbient`, `UiBookCover` etc.
- `UiIcon` allowed icon names are a closed union (`IconName` in `@fabkho/ui/app/components/ui/Icon.vue`,
  Lucide mapping in `utils/icons.ts`); there is **no `sort` or `filter` icon** today. App-level custom icons
  exist only via `app.config.ts ui.icons` keyed by existing names (`accordion`, `depth`).
- `UiPill` is a 32 px visual button with 44 px `::after` touch target, `aria-pressed`, optional count.
  `UiRoundButton` is 44×44 outer, 40×40 glass circle, icon-only with `aria-label`, active press scale etc.
  `UiTopBar` is fixed, `px-inset` (14 px), trailing slot is `<span class="pointer-events-auto flex gap-sm">`;
  actions expected to be `UiRoundButton`s. It pins under status bar.
- `UiEmptyState`: section is full width, no own horizontal padding; slot wrapper is
  `<div class="mt-xl flex w-full flex-col items-stretch px-xs">` (4 px each side). `UiSearchPrompt` is a
  button (not an input) with `h-(--size-tab-bar)` = 62 px, `px-md` = 16 px, raised field with lamp halo,
  19 px search icon, `search.placeholder`; used on Home, Library and Collection empty states.
- `tabs.vue` layout: `<main :class="!pushed && 'px-screen'">`; `px-screen` is 20 px. Home and Library are
  tab pages (not pushed) so they get 20 px outer padding. `/collections` and `/collections/[id]` are
  `pushed: true`, so they get none from main.
- Vue Bits references (source read from `DavidHDev/vue-bits` `main`):
  - **SwipeRow** (`src/content/Micro/SwipeRow/SwipeRow.vue`, registry `public/r/SwipeRow.json`):
    copy-in Vue SFC, not an npm package; depends on `motion-v` (`animate`, `motionValue`, `useReducedMotion`)
    and `@hugeicons/vue` + `@hugeicons/core-free-icons`. Pointer events with capture; hysteresis 10 px, flick
    110 px/s, velocity over last 4 samples, deceleration projection, rubber-band resistance, clamp; action
    drawer width 80 px default, direction left/right; short drag reveals actions, full swipe commits primary
    action at `commitAt` (default 0.6 × width); single-row open via controlled `open` prop; `collapseMs`
    collapse animation; keyboard focusable hidden toggle button (`aria-expanded`, `aria-controls`,
    ArrowLeft/Right/Escape/Enter/Space/Delete), closed rail is `inert`/`aria-hidden`, live region
    (“1 action revealed”); `touch-pan-y` on surface, `touch-action`/no callout; reduced motion skips spring
    and uses duration 0.2 or instant; SSR-safe only in the sense that all DOM access is on mounted/handlers.
  - **AnimatedList** (`src/content/Components/AnimatedList/AnimatedList.vue`, 865 lines; registry
    `public/r/AnimatedList.json`): copy-in Vue component + `@hugeicons/vue`/`core-free-icons`; no motion
    package. It is a **self-contained scrollable listbox** (items array with title/description/icon/image/meta,
    internal selection, hover/arrow navigation, wheel handling, edge gradients/frame, custom scroll
    inertia, CSS `linear(0,1)` spring easing, scale/opacity/translate entry) rather than a generic
    enter/leave/move wrapper. It does not accept arbitrary links/drag handles/swipe rows, does not know
    about app motion tokens, and replaces native page scroll. Copying it would add dependencies and conflict
    with the existing drag/swipe model and accessibility semantics.

---

## 3. Root causes confirmed from the code

### 3.1 Drag cannot drop at the last position (requirement 4)

All in `web/app/composables/useDragReorder.ts`; call site `web/app/components/collections/EntryList.vue`.

- `clampDy(rows, index, dy)` limits the lifted row so its bottom cannot pass the last row's bottom:
  `max = last.top + last.height - own.height - own.top`.
- For **equal-height rows**, at maximum downward travel the lifted row's centre equals the last row's centre.
- `targetFor(rows, index, centerY)` counts rows whose centre is **strictly** less than `centerY`:
  ```ts
  if (j !== index && row.top + row.height / 2 < centerY) target++
  ```
  At max travel the last row's centre is equal, not less, so it is never counted. The result caps at
  `n - 2`, never `n - 1`. Moving up works because the default target is `0` and clamping to the first row's
  centre still lands on `0`.
- With uneven row heights the symptom depends on the ratio of the dragged row to the last row: a shorter
  dragged row in a list ending with a taller row can pass the last centre and work; equal heights (the common
  single-line case) or a taller dragged row fail. This matches the intermittent “must drag the last one away
  first” feel (changing which row is last changes the height relationship).
- Store and RPC are correct: `move()` allows `to = entries.length - 1`; keyboard `End` uses `count - 1` and
  works; `reorder_collection` applies ordinal positions 1…n. The bug is purely the client geometry.
- Secondary known issue (#597 comment in `autoScroll()`): rows are measured once at lift. Page coordinates of
  rows do not change under ordinary window scroll, but any layout change during drag (fonts/images, list
  growth) can stale them. Fixing that is optional hardening; the last-position failure is the comparator.

### 3.2 Empty-state search prompt padding (requirement 6)

- `web/app/pages/collections/[id].vue:183–193`: `<UiEmptyState ... class="relative pt-lg">` (no horizontal
  padding). `web/app/pages/collections/index.vue:113–133`: `<UiEmptyState ... class="pt-lg">` (no horizontal
  padding, button sits nearly edge-to-edge).
- `UiEmptyState` itself contributes only `px-xs` (4 px) around its slot; `UiSearchPrompt` contributes
  `px-md` (16 px) inside the field. Because pushed pages do not receive `main`'s `px-screen` (20 px), the
  prompt's left edge on a Collection empty state is 4 px from the viewport edge and the icon/text starts
  20 px from the edge; Home/Library have 20 px outer + 4 px slot + 16 px inner = 40 px to text.
- `web/app/pages/import.vue:116–122` already uses the correct pattern: `<UiEmptyState class="px-screen pt-md">`.

### 3.3 Sort chip placement (requirement 5)

`web/app/pages/collections/[id].vue:145–165`:
- Header (`class="relative px-screen pt-bar"`): `h1` title, summary line, then
  `<div v-if="entries.length > 1" class="mt-ms flex min-h-(--size-button-sm) items-center gap-sm">`
  containing `UiPill` (`data-testid="collection.sort"`, `:pressed="sorted"`,
  `t('collection.sortBy', { sort: sortName })`), and below it `<p v-if="sorted && entries.length > 1">`
  `collection.sortedHint`.
- Top bar `#trailing` currently has two `UiRoundButton`s: `plus` (`collection.add`) and `more`
  (`collection.more`). `UiTopBar` has no centred `title` on this page. Menu/sheet is `CollectionsSortSheet`
  (a `UiSheet` with 5 rows `collectionSort.order/title/author/year/added`).

---

## 4. Requirement analysis and plans

### 4.1 Collection cover image (requirement 1)

**Recommended:** support **both** cover sources behind one model, built in two steps:
1. **Choose one of the Collection's own Books as its cover** (`cover_entry_id`), and
2. **Upload a custom image** (`cover_path`) for members who want their own art.

When neither is set, keep today's four-book mosaic exactly as the fallback. If scope must be trimmed, ship
step 1 alone first: it is low-risk, needs no new storage bucket, and already removes the “always a mosaic”
limitation. Custom upload reuses the profile-photo pattern and is the larger part.

#### UX

- Entry: Collection `more` sheet gets a row **Cover** (new), opening a `UiSheet` “Collection cover”.
  - Shows current cover preview.
  - Options: **Mosaic** (default, current mosaic; clears override) · **Choose a book** (grid/list of the
    Collection's current Books, each a cover thumbnail with title; tap selects; empty Collection shows a
    quiet note) · **Upload image** (file picker `accept="image/*"`; opens a crop sheet with move/zoom,
    keyboard arrows/+- and slider, like `Photo.vue`; Save uploads; Replace/Remove when a custom image exists).
  - Upload is online-only (like profile photo), with offline action labelled; choosing a Book cover or
    clearing can work offline if we queue the metadata RPC (same outbox) or can be online-only if simpler —
    owner decision.
- Display: resolve a single **effective cover** per Collection:
  1. custom uploaded image (`cover_path`) → rounded portrait image filling the mosaic slot (same box as
     mosaic);
  2. chosen Book (`cover_entry_id`) → single cover (same layout/size as a mosaic slot, not a 4-up grid);
  3. else existing 2×2 mosaic of first four Books.
- Use the effective cover everywhere a Collection face is shown: `/collections` rows, Library row fan
  (`CollectionsLibraryLink`), picker rows (`PickerSheet`), and the Collection page could use its chosen
  cover as the page identity/ambient (or keep ambient from first entry — open question).
- Empty Collection with custom cover: allowed (nice for a planned shelf); mosaic fallback remains the lamp
  empty state? Decide: an empty Collection can still show its cover in lists while page shows empty state.
- Note while implementing: `Mosaic.vue` lays out two 40 px cover rows (~92×132 px incl. gaps/padding), while
  `index.vue .new` uses a one-row height formula (`40 * 1.5 + 2 * 4 = 68 px`). Confirm/fix this mismatch
  when the cover box becomes interchangeable with a single cover image.

#### Data / API / migration

Additive migration only (new file under `supabase/migrations/`, no edits to applied ones):

- `collections` new nullable columns:
  - `cover_entry_id uuid references public.library_entries(id) on delete set null`
  - `cover_path text`
  - constraints: format/path validity (e.g. `<member_id>/<collection_id>/<32-hex>.(webp|jpg)` if using
    per-collection folder), `cover_entry_id is null or cover_path is null` (one override at a time).
  - trigger ensuring a chosen `cover_entry_id` belongs to the collection's member (and optionally is on the
    collection; see open question). On removal of an entry from the Collection, clear `cover_entry_id` (or
    let query ignore it and clear via trigger); `ON DELETE SET NULL` handles Library entry deletion.
- New security-definer RPC (keep select-only RLS and write-through-functions contract), e.g.
  `set_collection_cover(p_collection uuid, p_entry uuid, p_path text)` (or split set-book / set-image):
  verifies `own_collection`, validates entry membership and/or path shape, verifies uploaded file exists in
  `storage.objects` like `set_avatar`, updates `collections`, returns previous `cover_path` so client can
  delete the old file; null/null returns to mosaic.
- Does setting a cover count as an “edit” for `collections.updated_at`? Today `collections_touch` only fires
  on name change. Recommended **yes, it is a Collection edit** (it changes its face/list order) — update
  trigger in the new migration and extend `collections_edited_test.sql`; or explicitly **no** if owner
  prefers the list order not to jump on a cover change. Owner decision.
- List query: `CollectionSummary` needs effective cover data, e.g. `coverPath` and `coverBook: Book | null`.
  Extend `list()` select with the chosen entry's Book (`cover_entry:library_entries(... book:books!inner(*))`
  or a separate lightweight query mapping `cover_entry_id` → Book); detail `get()` returns raw
  `coverEntryId`, `coverPath`. Update `data/collections.ts`, store `setEntries`/`patchSummary`, device copy
  reader (old copies default to mosaic; optional fields, no destructive storage migration).
- Storage (custom upload): new private Supabase Storage bucket `collection-covers` (mirrors `avatars`:
  `public=false`, size limit ~256 KB, allowed `image/webp`, `image/jpeg`), RLS policies for insert/update/
  delete/select restricted to the member's own folder/path shape, path per collection so a deleted
  Collection's folder can be cleared. No public URLs, no reuse of `/c/` (public immutable catalogue cover
  cache and unauthenticated). Client canvas encode is the image processing (no server resize/R2 edge job):
  crop to the mosaic's portrait ratio (~2:3), encode one image ~400–512 px wide (≈ 384–512 × 576–768),
  WebP with JPEG fallback, quality steps, strip EXIF (reuse/generalize `data/avatar.ts` helpers and
  `canvasRaster`, driven by sharp tests like `web/tests/avatar.test.ts`).
- Device display/offline: download custom cover blob with the member's Supabase session, cache in
  IndexedDB (new store, e.g. `collectionCovers`, add to `LOCAL_STORES` and bump `LOCAL_DATABASE_VERSION`
  from 5 to 6) or memory; render object URL; if no cached blob or download fails → fall back to chosen book
  or mosaic. Never persist binary in localStorage/device collections JSON.
- Cleanup/delete account: `data/avatar.ts` pattern. On replace/remove/delete Collection, client deletes the
  previous/ all objects in that collection's folder via Storage API. `delete_my_account` (or client
  `deleteAccount`) must also clear `collection-covers`; if DB adds refuse code, update client + pgTAP
  `delete_my_account_test.sql`. **Rollback risk:** changing `delete_my_account` to refuse while
  `collection-covers` objects remain means rolling the client back while migration stays would block account
  deletion for members with custom covers; mitigation options in risks section.
- Backup/docs: Storage objects are not in nightly backup; after restore, paths remain but files missing →
  fallback to book/mosaic (same behaviour as avatar → initials). Document in `docs/OPERATIONS.md` (backup)
  and `docs/covers.md` (new “Collection covers” subsection), plus `docs/HOSTING.md` if a bucket is added to
  setup steps (migration creates it; no external R2 bucket needed).

#### Files likely touched

`supabase/migrations/<new>.sql` + regenerated `supabase/schema-snapshot/` (`pnpm schema:snapshot`),
`supabase/tests/collections_test.sql` / new pgTAP cover test + `delete_my_account_test.sql`;
`web/app/data/collections.ts`; `web/app/stores/collections.ts`; `web/app/data/deviceLibrary.ts`;
`web/app/data/localData.ts`; new `web/app/data/collectionCover.ts` (or shared image module) +
`web/app/stores/collectionCover.ts`; `web/app/components/collections/Mosaic.vue`,
`LibraryLink.vue`, `PickerSheet.vue`, `BookRow.vue?` (only uses book), new `CoverSheet.vue` /
`CoverBookPicker.vue`; `web/app/pages/collections/[id].vue` (options sheet row); `web/i18n/locales/{en,de}.json`;
`docs/parity.md`, `docs/covers.md`, `docs/OPERATIONS.md`; tests.

#### Edge cases

- Chosen Book later removed from Collection (clear pointer → fallback mosaic; or keep book? owner decision) or
  removed from Library (FK clears).
- Custom image deleted/missing after restore/GC → fallback gracefully; keep path or clear on next open?
  Avatar pattern keeps path and shows initials; recommend fallback without clearing silently.
- Offline: cached custom cover shows from IndexedDB; uncached shows mosaic until online. Changing cover:
  upload online-only; book choice/clear can queue (if chosen) or be online-only; optimistic UI with rollback
  via existing `mirror`/sync refusal flow.
- Account deletion with files remaining; old-cover cleanup failures leave orphan files (bounded; could add
  GC/cleanup on next edit).
- 320–390 px: cover box same dimensions as mosaic; no layout shift; `UiBookCover`/image `object-fit: cover`,
  rounded corners matching mosaic; dark/light both use same hairline surface frame; RTL: cover images are
  content, not mirrored; labels/flows use logical layout.
- Reduce Motion: no extra animation; image swaps at once.
- Content validation: file type rejected by Storage policy + client; oversized/undecodable image shows
  `photo.error.unreadable`-style error; EXIF/GPS stripped; no SVG uploads (XSS).
- Privacy: private bucket only; list query returns only own rows via RLS; no public cache; custom cover never
  sent to other members (social v1).

#### Effort / risk and alternatives

- Book-picker only: ~0.5–1 dev day (migration + RPC + list query + UI sheet + tests), low risk.
- Custom upload on top: ~2–3 dev days (bucket/RLS/cleanup, image pipeline, crop UI, IndexedDB cache,
  integration tests), medium risk around delete-account/backup/offline cache.
- Alternatives:
  - **Mosaic only (status quo)** — no work, misses owner request.
  - **Custom upload only** — loses the easy “use the cover already in the shelf”; still needs same DB/storage.
  - **External image URL** — reject: CSP `img-src`, `/cover` host allowlist, third-party terms, hotlink
    breakage, SSRF/DNS issues (`docs/covers.md` explicitly excludes other hosts), no privacy.
  - **Reuse R2 `libellus-covers` / `/c/`** — reject: public immutable cache, catalogue-cover GC/storage keyed
    by Book, would leak private member image; a separate authenticated R2 path + Pages Function + upload
    auth would be much more work than Supabase Storage (which already backs profile photos).
  - **Store data URL in DB/localStorage** — reject: localStorage quota, DB bloat, sync payload, service
    worker cache.

#### Open questions for owner

1. Both book choice and custom upload, or book choice only first? If both, one release or two?
2. May the chosen cover be any Book in her Library, or only one currently on that Collection?
   If the chosen Book is taken off the Collection, fall back automatically to mosaic?
3. Does changing a cover count as an “edit” (bumps `updated_at` and moves Collection to top of list)?
4. Custom image: single crop ratio (2:3 portrait like a book cover) and max ~512 px okay? Or should it
   allow a wider crop? Should a custom cover be allowed on an empty Collection?
5. Ambient on Collection page: keep first entry's book colours, use chosen book's colours, or sample custom
   image colours client-side (extra tiny metadata)? (Default recommendation: book colour when chosen book,
   first entry/mosaic colours otherwise; no sampling for custom uploads initially.)
6. Accept private Supabase Storage bucket not included in DB backup (restore → fallback mosaic) and
   client-side image encoding only? Accept account-deletion cleanup tradeoff described below?

---

### 4.2 Swipe-left to remove an item (requirement 2)

**Recommended:** implement a repo-native swipe-row gesture (behaviour modeled on Vue Bits SwipeRow, not a
copy-in) with one action: **Remove from this collection**. Copying SwipeRow would add `motion-v` and
Hugeicons dependencies and its styling/icon assumptions; the repo already has `UiIcon`, motion tokens and
pointer-gesture patterns (`useDragReorder`, `useSwipeDown`, `librarySwipe`, `friends`). Build a small
`useSwipeRow` composable (pure math + DOM wiring) or a `CollectionSwipeRow.vue` wrapper; one open row at a
time owned by `EntryList.vue`.

#### Gesture and interaction behavior

- Row structure: `<li>` (drag transform) → swipe track wrapper (`transform: translateX`) containing the
  Book row surface and a rail behind it with a single danger action button. Separate transforms compose:
  vertical drag lives on the `<li>`, horizontal swipe on the inner track, so no fighting over `transform`.
- Activation: left swipe on row body (not on the grip, not on buttons; pointerdown `button === 0`). Hysteresis
  10 px horizontal and `|dx| > |dy|` axis lock; otherwise vertical movement cancels swipe and scrolls page
  (`touch-action: pan-y` on surface; vertical drag scroll works). Support touch/pen; mouse drag optional
  (Vue Bits supports mouse; desktop may prefer a menu fallback — open question) — recommend supporting
  pointer for all types on row body because grip already stops propagation, and mouse users can discover it
  or use the accessible fallback.
- Follow finger 1:1 up to action width (e.g. 80 px or `--size-touch * 1.75`); rubber-band resistance past it
  (~0.55); release settles open at action width or closed to 0 based on projection/velocity (flick ~
  110 px/s) and past half width; short swipe reveals action, does not remove by itself.
- Full swipe: if dragged beyond `commitAt` (~0.6 × row width) primary action commits immediately (matches
  SwipeRow `fullSwipe`). Recommended so “swipe-left to remove” can be one gesture; full swipe + reveal-tap
  both available. Haptic pulse on commit if `navigator.vibrate` available (repo already uses on lift).
- One open row: opening a row closes any other open row; starting a drag lift closes it; a tap on another
  row / page scroll / tapping the open row's surface closes it without opening the Book (prevent click when
  a swipe occurred; swallow trailing click).
- Do not trigger swipe on `grip` (grip pointerdown calls preventDefault/stopPropagation and starts drag);
  row hold-to-lift (350 ms) shares pointerdown: horizontal/vertical move > 8 px cancels hold (already
  `HOLD_SLOP`), so a swipe cancels hold and a held row enters drag mode; once held, swipe disabled. Swipe
  disabled while any row is lifted; drag disabled while a swipe is being manipulated? At least close row and
  allow drag.
- While a sort view is active: swipe removal still edits membership behind the view (allowed; sorted view
  updates and undo restores into sorted position). Or disable if owner prefers; recommend allowed because
  removing from a sorted view is natural.
- Semantics: call `collections.removeEntry(collectionId, entryId)` → `remove_from_collection` RPC. The Book
  remains in Library and other Collections. Summary count/covers update; `updated_at` bumps via triggers.
- Undo: 5 s Undo pill/toast above tab bar (existing patterns: `ReadsSheet` quick-rate undo, `LinkNote` undo)
  with polite live region: “Removed {title} from {name}. Undo.” Undo restores the **same position**: guard
  that the Library entry still exists; then restore memberships and exact order. With current RPCs that is
  `add_to_collection` (returns the existing entry for a Book still in Library) followed by
  `reorder_collection` with the saved order; serialize both behind the removal (online: await removal before
  add/reorder; offline: outbox already orders writes; watch `reorder_collection` order/`saving` queue).
  Alternatively add a new `restore_collection_entry(p_collection,p_entry,p_position)` RPC (additive
  migration) to do it atomically and refuse if the entry left the Library — safer, one call, testable.
  Recommend the single RPC if a migration is already being added for covers, otherwise existing two-step
  with edge handling.
- Removal animation: row collapses height/fades over `standard`/`exit` (as `UiListMotion`) and following
  rows slide up; no animation under Reduce Motion (global CSS already kills transitions; JS waits need to
  check reduced motion like `durationOf` in `useDragReorder`). Undo reinserts and opens room + fades in.
- Reduce Motion: finger still moves row 1:1 (motion law “follow the finger”/drag precedent), release snaps
  without spring/animation; full swipe removes immediately; room collapse instant; no press/haptic travel
  animation. Haptics optional.
- Accessibility:
  - Action rail is a real `<button>` with name “Remove {title} from {collection}”; closed rail is `inert` /
    `aria-hidden` so it is not tabbable or announced until revealed.
  - Keyboard: focusable action toggle (like SwipeRow's visually hidden button shown on focus, or a row
    overflow button); Enter/Space opens/closes rail, Arrow/Delete/Backspace removes when open, Escape closes;
    live region announces “Actions opened” / removed.
  - **Single-pointer, non-path alternative** (WCAG 2.5.1): the existing Book page → Collections picker
    already removes the Book via tap-only controls; additionally recommend a discoverable row action for
    non-swipe users. Two options for owner: (a) invisible-until-focus toggle like SwipeRow (keyboard/screen
    reader only; touch non-swipe users use the picker path), or (b) visible row `more`/overflow button
    opening a small action sheet/menu with “Remove from collection”. Option (b) is clearer and satisfies
    tap-only directly but adds a 44 px button to each row (tight at 320 px; test). Recommendation: implement
    the keyboard toggle + keep picker path, and decide on the visible overflow menu with owner; if space
    allows, add it.
  - Focus management after removal: focus moves to next row's link/action or the collection heading; Undo
    announces restoration; `aria-live` region already in `EntryList.vue` (`collection.announcement`) can be
    reused/extended.
- Offline queue/sync and failure rollback:
  - `remove_from_collection` already queued in `data/queuedWrites.ts`/`data/collections.ts`; offline store
    removes locally and outbox syncs later. If `queue.collection(id)` does not know the collection (page not
    in device copy) offline removal returns `offline` — show error and keep row.
  - Online failure (e.g. `not_in_collection`, `collection_missing`) returns error: row stays/returns and an
    inline error line/alert shows `collections.error.<code>`; store only updates on success, so no phantom
    removal. For immediate swipe animation, either await result then animate or optimistically remove and
    restore on error; recommend await with busy state for online (fast) and immediate for queued success,
    then animate. Offline queued, sync refusal later appears in `SyncSheet` and refresh restores state; note
    undo after queued removal adds restoration writes after removal in the queue.
  - If row removal causes last item → empty state appears (possibly with `px-screen` fix; animate/list
    swap); 1-item swipe should leave a clean empty state, Undo still possible.
- 320–390 px: action width 72–80 px leaves readable row; verify rail button touch target 44 px high/wide;
  avoid horizontal page overflow (`overflow-x: clip`/row overflow hidden; check Android scroll-x test);
  dark/light uses error/danger tokens; RTL: swipe direction would mirror if app supports RTL (currently
  en/de only; use logical left/right if trivial, else note LTR assumption).

#### Files likely touched

`web/app/composables/useSwipeRow.ts` (new pure helpers mirroring SwipeRow math + DOM wiring),
`web/app/components/collections/EntryList.vue` (+ new `CollectionSwipeRow.vue` if split),
`web/app/pages/collections/[id].vue` (undo toast placement/state), `web/app/stores/collections.ts`
(`removeEntry` promise/undo helper), maybe `web/app/data/collections.ts`/outbox for restore RPC,
`web/i18n/locales/{en,de}.json` (remove, undo, removed announcement, action-labels), `docs/parity.md`,
`docs/MOTION.md`, tests (`web/tests/swipe-row.test.ts`, `collections.test.ts`/`collections-edited.test.ts`,
new e2e spec).

#### Effort / risk / alternatives / open questions

- Effort: ~2–3 dev days including tests and gesture tuning; medium risk (gesture conflicts with page scroll
  and hold-drag, cross-browser pointer/touch behavior, offline undo).
- Alternatives: link/long-press delete (conflicts with hold-drag and Book open); keep picker-only removal
  (no work, doesn't satisfy); full-swipe-only with no action rail (less discoverable, no tap alternative);
  Vue Bits SwipeRow copy-in (rejected: new deps, styling/hugeicons, internal state not aligned with our
  store, collapse + undo not built in; could vendor math logic instead if preferred).
- Open questions:
  1. Reveal-tap only, or also full-swipe-to-remove? (Recommend both; full swipe threshold ~60%.)
  2. Undo duration 5 s and exact-position restore okay? Is a new atomic `restore_collection_entry` RPC
     acceptable?
  3. Swipe enabled on mouse too, or touch/pen only?
  4. Accessible single-pointer fallback: row overflow menu button (visible, uses row width) vs keyboard
     toggle + existing Book-page picker path?
  5. Allow swipe removal while a sort view is active?

---

### 4.3 Nicer list presentation / animation (requirement 3)

**Recommended:** do **not** copy Vue Bits AnimatedList. Reuse the repo's motion language and
`UiListMotion` for calm room-open/close and fade/entry animation, and polish the row list within the
existing `<ol>`/`<li>` semantics. AnimatedList is a scrollable selection listbox with wheel interception,
edge gradients, arrow-key selection and Hugeicons; its items are not NuxtLinks/drag handles/swipe rows, and
its CSS spring/selection model is not the app's token system. It would conflict with the existing drag
offsets and swipe transforms.

#### Plan

- Wrap the Collection page `<ol>` in `<UiListMotion tag="ol" still>` (or a local variant using the same
  enter/leave JS hooks) so:
  - an added Book opens its room and fades in over `standard` (for search adds; the list is `still` so no
    FLIP move that would fight drag);
  - a removed Book fades/collapses over `exit`/`standard` and rows after it close the gap smoothly;
  - Undo reinserts and opens its room;
  - sort view swaps and drag reorder do **not** animate moves through TransitionGroup (`still` removes
    `.list-motion-move`; drag continues to use its own `offsetsFor` + CSS `transform` over `quick`, and
    settle one-frame `still` remains). If `UiListMotion` cannot accept drag inline transforms cleanly,
    keep the leave/enter hooks in a small wrapper / extend the UI base prop — verify in Playwright.
  - `useSettled` isn't needed for Collection items (no sheet precedes these changes except adding from search
    palette, where the Book appears when the palette closes/at once per parity; check existing behavior).
- Presentation polish (low-risk, no new dependencies): consistent row rhythm and touch feedback on press
  (like Library rows), subtle enter stagger on first page open? Motion law says page entrance already
  handled by PageReveal; avoid re-animating every tab/push. Keep it to state changes (add/remove/undo) and
  maybe row press fill; the owner can review a mock first.
- Interaction layering explicitly:
  - `<li>`: drag `translateY` from `offsetsFor`, `quick` transition; `still` during commit frame.
  - inner swipe track: horizontal `translateX`; no CSS transition while following finger, spring/snap on
    release; closed/reset when row enters/leaves.
  - rail action behind track: opacity/translate; clipped by row; inert when closed.
  - `UiListMotion` leave hooks manipulate height/padding/border/margin/opacity on the `<li>`; avoid setting
    transform there.
- Performance: collections are capped practically by Library size/paged read (allPages); no virtualization
  needed. Use CSS transitions/compositor transforms, no per-frame Vue renders (drag already writes offsets
  per computed change; swipe should write refs/DOM directly or minimal reactive state like SwipeRow). Avoid
  animating `filter`/backdrop per row. Only animate visible rows.
- Reduce Motion: global CSS makes transition/animation durations 1 ms; JS timers in drag/swipe must return 0
  (as `durationOf` does); no entrance travel/stagger; state still changes. Ensure `UiListMotion`'s
  `whenSettled` fallback timer uses computed duration (1 ms under Reduce Motion) and cleans up.
- Accessibility: keep `<ol>`/`<li>` list semantics; announce added/removed/restored via live region; focus
  survives; no focusable elements inside inert rail; no motion-only feedback (count and list update).
  `data-moving` from `UiListMotion` helps tests wait for layout.
- 320–390 px, dark/light, text wrapping: rows can grow with long titles/authors; no fixed row heights for
  animation (UiListMotion measures actual height); ensure hairlines and drag lift box shadow hold.
- Edge cases: spill of entering/leaving while another drag/swipe is active; removal last row → empty state
  transition (decide whether empty state fades in; keep instant under Reduce Motion); kept-alive screen off
  page guard (UiListMotion handles `data-detached`; Collection page is not keepalive? check; UI base safe).

#### Files likely touched

`web/app/components/collections/EntryList.vue` (wrap/replace list with UiListMotion/enter-leave wiring,
row wrapper structure), maybe `web/app/components/collections/Mosaic`/list page polish; `docs/MOTION.md`;
`docs/parity.md` (animation notes); tests.

#### Effort / risk / alternatives / open questions

- Effort: ~1–1.5 days together with 4.2 (shared EntryList work); low–medium risk of transform/TransitionGroup
  interaction — covered by Playwright.
- Alternatives: copy AnimatedList (rejected above); use `motion-v`/`@vueuse/motion` (new dependency; repo
  deliberately uses custom WAAPI/CSS + tokens); add only opacity fade with no room collapse (cheaper but
  rows jump); keep list static (status quo).
- Open questions: does the owner want extra entrance stagger/press motion beyond enter/leave/undo? Should
  the Collections list screen (already `UiListMotion`) get any change? Probably no.

---

### 4.4 Drag-and-drop reorder last-position bug (requirement 4)

**Recommended fix (client geometry only; no DB/API change):**

- Make `targetFor` direction-aware at equality, or adjust the clamp/target rule so the last place is
  reachable. Cleanest pure rule: for each other row `j`, count it when
  - `j > index` and `rowCenter <= centerY` (moving down: equality counts, so clamping to last row's centre
    selects last index), or
  - `j < index` and `rowCenter < centerY` (moving up: equality does not count, preserving top index 0 at
    min clamp).
  Equivalent: count `rowCenter < centerY || (rowCenter === centerY && j > index)`.
  This keeps existing tests for non-boundary drags and fixes equal-height and uneven-height last drops.
  Verify `clampDy` still keeps row inside list; with the new rule max downward dy reaches `n - 1` even when
  own height ≥ last height; max upward still reaches `0`.
- Keep `offsetsFor` unchanged (it already moves passed rows by own height and lands correctly for target
  = n-1).
- Optional hardening from #597: re-read row rects on auto-scroll/layout change or guard stale rects; not
  required for the described bug, but if a drag with many items (page scroll) shows wrong places, include
  it. At minimum add a regression for a list long enough to auto-scroll.

#### Regression tests

- Unit (`web/tests/drag-reorder.test.ts`):
  - Equal-height 4 rows: drag index 0/1/2 to max clamp → target 3; first/middle/last; index 3 dragging
    back up → 0/1.
  - 1-row, 2-row (0→1, 1→0), many-row.
  - Uneven heights: dragged row taller than last, shorter than last, mixed; target at max = n-1; at min = 0.
  - Cancel still returns target index and all offsets 0.
  - `offsetsFor` at target n-1 with max dy yields expected transforms; store `move` to `entries.length-1`.
- E2E/Playwright (new collection flow spec or `collection-reorder.spec.ts`):
  - Seed a member with Collections and 1, 2, 5+ Books (varying title lengths so rows have different
    heights).
  - Mouse drag via grip on desktop/WebKit: move first → last, last → first, middle → last, assert row order
    DOM + announcement `collection.moved` + reload persisted DB order.
  - Touch pointer drag: use `pointerType: 'touch'` event helper (existing pattern in
    `web/e2e/friends-social.spec.ts` / `library-swipe.spec.ts`) and real hold path (`rowDown` 350 ms) plus
    grip path; verify same targets; include auto-scroll case with many items (scroll near bottom edge) if
    feasible.
  - Offline: `context.setOffline(true)`, reorder to last, assert UI order + queued write; back online, assert
    sync + order after reload; refusal path (`order_mismatch` maybe by concurrent change) keeps DB order and
    shows error.
  - 320–390 px viewport check; Reduce Motion drag still moves with finger and drops at last.
- pgTAP: existing `collections_test.sql` already verifies reorder; add an assertion that RPC accepts the
  reversed/full array to last? It already works; no DB change needed unless touching server.

#### Files likely touched

`web/app/composables/useDragReorder.ts`, `web/tests/drag-reorder.test.ts`, new e2e spec/helpers,
`docs/parity.md`/`docs/MOTION.md` only if behavior notes change.

Effort ~0.5–1 day; risk low (pure function fix + tests). Alternatives: special-case `target = n - 1` when
at max dy (less general, brittle); clamp own centre past last centre (would overhang row outside list);
direction-aware comparator recommended. Open question: also fix auto-scroll rect drift now or defer?

---

### 4.5 Sorting chip placement (requirement 5)

**Recommended:** move sorting out of the page header into the **top bar trailing slot as a round icon-only
button immediately beside (+)**: trailing order **Sort · plus · more** (or plus · sort · more? see open
question). Keep the sheet unchanged.

Why this over “same row as title”:

- Top bar is fixed while scrolling: sort stays reachable on long collections; title row scrolls away.
- Trailing flex is compact: three 44 px touch targets + `gap-sm` (8) = 148 px; with 14 px side inset and
  back button 44 px, fits 320 px (320 − 28 inset − 88 − 148 = 56 px spare) and any wider phone.
- The round glass button matches `+` and `more` over the ambient cover light; a full text pill in the top
  bar would not fit: `Sort: Your order` / `Sortieren: Deine Reihenfolge` is ~100–220 px depending on locale,
  would collide with the back button / overflow at 320–390 px.
- Same-row-as-title alternative: long title (`wrap-anywhere`) + text pill fights for width, wraps header to
  multiple lines, pushes content down, and is not pinned; could work if the control were also icon-only or
  if the title allowed truncation, but top bar is cleaner and matches existing actions. Alternative 3
  keeping pill under count is status quo the owner dislikes.

#### Concrete behavior

- Show only when `entries.length > 1` (same as today). Use new round button (`collection.sort` testid)
  with a sort icon; opens existing `CollectionsSortSheet` (`v-model:open="sortOpen"`).
- Active state: when `sorted` (non-default sort view) is on, light the button's inner disc/icon (accent
  or filled/ink state, or a small accent dot) so the active view is visible; still keep
  `collection.sortedHint` line under count (`Sorted for now…`) so the current sort is readable in text.
  When default order, normal glass button.
- Accessible name: icon-only needs a label that communicates action/current state; use existing
  `collection.sortBy` interpolation, e.g. `aria-label="Sort: Title"` / `"Sortieren: Titel"`, plus
  `aria-haspopup="dialog"` (sheet). `aria-pressed` is ambiguous for a sheet trigger; prefer
  `aria-haspopup` + visible active styling, or keep `aria-pressed` if owner/design wants; ensure current
  sort is also in `sortedHint`/sheet. Do not rely on icon shape alone.
- If changing active state style requires props on `UiRoundButton`, either add optional `pressed`/active
  prop to `@fabkho/ui` (new tag/version release of UI base) or implement a local
  `CollectionSortButton.vue` using the same classes/CSS variables; also need a `sort` icon: closed
  `IconName` union has no sort; add one to UI base (preferred, one-line Lucide mapping) or use an inline
  SVG in the local button. Mention both; no new npm dependency.
- Layout checks at 320/360/390, long title, iPhone safe-area insets, German labels, Light/Dark, Reduce
  Motion (button press scale disabled by global/Tailwind reduce? check UiRoundButton), keyboard focus ring.
- Remove the header pill markup/`mt-ms` row from `[id].vue`; update tests/docs IDs: `collection.sort` now
  top bar button, `collection.sortedHint` stays; docs parity layout/copy keys update. `collections.sort`
  choice device memory unaffected.

#### Files likely touched

`web/app/pages/collections/[id].vue`, new `web/app/components/collections/SortButton.vue` (or UI base
change for `sort` icon/`UiRoundButton` active prop), `web/i18n/locales/{en,de}.json` (accessible label if
new), `docs/parity.md`, e2e/a11y test updates. Effort ~0.5 day; low risk. Alternatives evaluated above.

Open questions: Sort button before or after `+`? (Recommend before `+` so `+` remains the primary rightmost
action? Or plus then more keeps `+` where it is; owner said beside plus; confirm order.) Active state visual
(lamp dot vs filled circle)? Accept adding `sort` icon to UI base vs local SVG?

---

### 4.6 Empty-state search input padding (requirement 6)

**Root cause:** on the pushed Collection page `UiEmptyState` has no horizontal padding; `UiEmptyState`'s
slot only adds `px-xs` (4 px); `UiSearchPrompt`'s own left/right padding is `px-md` (16 px). Home/Library get
`px-screen` (20 px) from the tabs layout because they are not pushed, so the prompt aligns with page content
there; Collection does not. `/collections` empty state has the same missing padding around its
`collections.new` button.

**Recommended fix:** add `px-screen` to the `UiEmptyState` class on both pushed collection screens:
- `web/app/pages/collections/[id].vue`: `class="relative px-screen pt-lg"` (or keep `relative` if needed).
- `web/app/pages/collections/index.vue`: `class="px-screen pt-lg"`.
This matches `web/app/pages/import.vue` (`class="px-screen pt-md"`) and the `px-screen` header already used
on both screens; prompt box becomes 20 px from screen edges and its inner text 36 px, matching Home/Library
(where prompt box is 24 px from edge and text 40 px; slight 4 px difference can be normalized by also making
slot padding consistent or adding `px-screen` + `pe`? Compare visually). Keep `UiSearchPrompt`'s own `px-md`
unless owner still wants more inner padding after the outer alignment. If more inner padding is wanted,
changing `UiSearchPrompt` from `px-md` (16) to `px-lg` (24) affects Home and Library too — deliberate shared
change, not a Collection-only patch; owner decision after seeing preview.

**Files touched:** `[id].vue`, `index.vue` (classes only); possible `UiSearchPrompt.vue` if shared bump
chosen; docs parity maybe not needed; add visual/Playwright geometry assertion (e.g. prompt bounding box left
≥20 px at 320/390) and a11y scan. Effort ~10 minutes + review; risk very low. Also audit other pushed
`UiEmptyState` uses without `px-screen` (e.g. profile/feedback, waitlist, errors, ebooks, friends) for the
same pattern as a follow-up, not silently in this release.

Open question: is outer `px-screen` alignment sufficient, or does the prompt itself also need larger inner
horizontal padding (which changes Home/Library)?

---

## 5. Phased implementation, lanes and release batching

### Suggested order and disjoint lanes

| Phase / lane | Scope | Depends on | Migration / snapshot | Primary files |
|---|---|---|---|---|
| **0. Owner decisions** | Answer list in §6 | — | — | this proposal |
| **A. Drag fix (req 4)** | `targetFor` direction-aware comparator + pure tests + e2e reorder (mouse/touch, 1/2/many, offline) | decisions only | none | `useDragReorder.ts`, `tests/drag-reorder.test.ts`, new e2e spec |
| **B. UI polish (req 5 + 6)** | Move sort to top-bar round button + active state/icon; add `px-screen` to both empty states; i18n; parity | sort icon/active-state choice; can run parallel with A (different files except `[id].vue`; land A first or coordinate) | none | `[id].vue`, `index.vue`, new `SortButton` or UI base bump if chosen, `en/de.json`, `docs/parity.md`, tests |
| **C. Swipe remove + list motion (req 2 + 3)** | `useSwipeRow`/row wrapper, one-open-row, full swipe/reveal, Undo restore, offline/rollback, `UiListMotion` enter/leave with drag/swipe layering, a11y + e2e | A merged first (same `EntryList`/`useDragReorder` area); B for `[id].vue` rebase | none (optional `restore_collection_entry` RPC if owner wants atomic Undo, else existing RPCs) | `EntryList.vue`, new swipe composable/component, store `collections.ts`, `en/de.json`, docs, tests |
| **D1. Cover from a Book (req 1a)** | DB columns/trigger/query/RPC + snapshot/pgTAP; list/detail summary cover model; cover sheet with book picker; effective-cover rendering in Mosaic/LibraryLink/PickerSheet; docs | decisions (scope, book source, edit semantics) | **yes**: additive migration + `pnpm schema:snapshot` + pgTAP | migrations, snapshot, `data/collections.ts`, `stores/collections.ts`, components, docs |
| **D2. Custom cover upload (req 1b)** | Private Storage bucket + RLS + set-cover RPC + cleanup/delete-account; client crop/encode (shared image helper + sharp tests); cover store/IndexedDB cache + LOCAL_DATABASE_VERSION bump; offline/fallback; docs OPERATIONS/covers | D1 (shared fields/UI), owner privacy/backup/account choices | **yes** in same or follow-up migration; snapshot/pgTAP | bucket/RLS/RPC migration, `data/collectionCover.ts` or shared encode, `localData.ts`, `stores`, `CoverSheet.vue`, docs, tests |

Lanes A and B can start immediately after decisions; C should branch after A to avoid conflicts in
`EntryList`/`useDragReorder`. D1 is largely disjoint from C except shared `Mosaic`/`LibraryLink`/`Picker`
and `stores/collections.ts` (`addEntry`/summary patches); rebase D1 on latest main or sequence after C if
capacity is limited. D2 depends on D1 and should not run concurrently with D1's migrations.

### Suggested release batching

- **Release 1:** A + B (bug fix + sort chip + empty-state padding). Low risk, no DB migration, fast owner
  feedback. Could also include C if ready, but C carries the main gesture risk; keep it separately reviewable.
- **Release 2:** C (swipe removal + list animation). No DB migration unless atomic Undo RPC chosen; if a
  migration is added, it ships with snapshot/pgTAP.
- **Release 3:** D1 (+ D2 if ready, else D2 in Release 4). All cover migrations additive; existing rows/imports
  unchanged (null → mosaic).

Merge order matters for release-please; merge A/B first, then C, then cover lanes. Every PR updates
`docs/parity.md` (and `docs/MOTION.md` for C), every migration PR runs `pnpm schema:snapshot` and commits
the generated snapshot and pgTAP additions; every i18n change adds both en/de strings and passes
`pnpm i18n:verify`.

### Tests and docs checklist

- Unit/Vitest: `drag-reorder.test.ts`; new swipe-row math tests; `collections.test.ts`/`collections-edited.test.ts`
  for remove/restore/cover fields; image encode tests driven with `sharp` (`avatar.test.ts` style);
  source-contract tests maybe for icon/labels; `i18n` key completeness.
- pgTAP: collections RLS/write rules for new RPC/columns/bucket policies where testable, updated
  `collections_edited_test.sql` if cover bumps `updated_at`, `delete_my_account_test.sql` for new bucket
  cleanup, plus storage/RLS patterns like `avatars_test.sql` (read it before D2).
- Playwright: new collection flow spec covering A/C/E2E last-position mouse+touch, swipe remove + undo +
  offline + rollback, sort button opening sheet, empty-state inset geometry, cover picker/upload (upload can
  be a fixture PNG/WebP; assert list face changes and fallback), a11y scan (`@axe-core/playwright` pattern in
  `a11y.spec.ts`); update existing tests that reference `collection.sort` placement/markup.
- Visual/manual: 320/360/390 px viewport, Light/Dark, Reduce Motion, long German labels, 1-row/2-row
  lists, offline toggling, dark/light cover masks.
- Docs: `docs/parity.md` (Layout, States, actions, Edge cases, Copy keys, IDs, Flow, Native), `docs/MOTION.md`
  (drag fix note, swipe row, list enter/leave, sort button if active motion), `docs/covers.md` (collection
  covers/storage/encoding/fallback), `docs/OPERATIONS.md` (Storage backup gap and delete-account cleanup),
  optionally `docs/SETUP.md`/`docs/HOSTING.md` if a bucket/setup step is mentioned.

### Rollback and risk notes

- A is a pure client math fix; revert is trivial. Keep existing tests green.
- B is class/markup moves; old test IDs preserved mostly; rollback trivial.
- C is mostly client; if a new `restore_collection_entry` RPC is added it is additive (old clients unaffected);
  rollback can leave an unused function safely. Gesture regressions (scroll locking, conflict with hold-drag)
  are the main risk; feature-flag-free revert possible.
- D1 additive nullable columns + new function/trigger: old app ignores columns; existing rows remain null
  (mosaic); imports untouched. If cover change is made an “edit”, `collections.updated_at` trigger change
  affects new writes only; existing data unchanged; rollback leaves columns.
- D2 storage bucket/RLS is additive; old app ignores. Risks:
  - **Account deletion coordination:** if `delete_my_account` is changed to refuse while custom cover files
    remain, rolling back only the client would block account deletion for members with covers. Either
    (preferred) coordinate DB+client release and test rollback path, or do not add a DB refusal in the first
    cut (client clears folder; orphaned files are a bounded cleanup issue, can add a prune later), or add a
    cleanup step in `deleteAccount` before RPC and keep DB check behind a compatible error message only after
    client rollout. Owner should pick.
  - **Backup gap:** Storage bucket not in nightly backup; restore loses custom cover bytes, paths remain,
    app falls back to book/mosaic. Document in `docs/OPERATIONS.md`; acceptable for user-uploaded images like
    avatars, but tell owner.
  - **Old cover file cleanup:** replacing/deleting Collections should remove old objects; failures leave
    orphans; acceptable bounded risk, optionally follow-up GC.
  - **Privacy:** never route private custom covers through `/c/` public immutable cache or public bucket.
- Migration/snapshot: never edit applied migrations; run snapshot generation against a private throwaway
  stack per `docs/DEVELOPMENT.md`; CI fails stale snapshot or hand-edited schema files.

---

## 6. Owner decisions — plain-language questions

Recommended answer in brackets after each.

1. **What can a Collection's cover be?** Should we offer both picking a book from the Collection and uploading your own picture, or start with books only? If it is a book, must it be one currently in that Collection, or any book in your Library? If that book later leaves the Collection, should the cover go back to the mosaic automatically? Can a custom cover be set on an empty Collection?
   *Recommended: both book and upload; book must be on the Collection; removal falls back to mosaic; custom cover allowed on an empty Collection.*

2. **Should changing a cover move the Collection to the top of the list?** Choosing or uploading a cover counts as editing the Collection, so it would move to the top like a rename. Is that what you want, or should the order stay as it is?
   *Recommended: yes, count it as an edit.*

3. **Are you happy with how custom covers are stored?** Private storage (only you can see them), cropped to a 2:3 portrait on the phone at about 512 px wide, no server resize, not included in the nightly backup (if restored from backup they show the mosaic instead), and removed by the app when you replace/remove/delete the Collection. For account deletion the app clears your cover files; should the database also refuse deletion until files are gone (safer cleanup, but could block deletion if the app is rolled back)?
   *Recommended: accept the storage/backup/cleanup approach; app clears files, no database refusal for now.*

4. **How should swipe-to-remove work?** Swiping left shows a red **Remove** button you tap, or a long enough swipe removes the book immediately? Should it also work with a mouse on desktop? Should it work while a sort view is active?
   *Recommended: both reveal-and-tap and full swipe; yes to mouse; yes in sorted views.*

5. **How should Undo behave after removing a book?** A 5-second Undo that puts the book back in exactly the same position (needs a small new database function for reliability), or just add it back at the end? Keep 5 seconds?
   *Recommended: 5 seconds, exact position restored, with the new function.*

6. **How should people who cannot swipe remove a book?** Keep the existing tap-only path (open the book → Collections) plus a keyboard-accessible action on the row, or add a visible menu button to every row? A visible button takes about 44 px and gets tight on 320 px screens.
   *Recommended: keyboard action + existing book-page path; no visible per-row button for now.*

7. **Where should the Sort button live and look like?** In the top bar as a round icon button beside **+** (suggested order: **Sort · + · More**) or on the title row? When a sort is active, show it with an accent/filled circle plus the existing “Sorted for now…” line? Is it OK to add the sort icon to the shared `@fabkho/ui` kit?
   *Recommended: top-bar round icon beside +, order Sort · + · More; accent active state + hint text; add the icon to `@fabkho/ui`.*

8. **What should the empty Collection pages look like?** Add the same side padding as the rest of the app to both empty Collection pages? Leave the shared search prompt padding as it is for now (changing it also affects Home and Library)? Fix the “New collection” dashed box height mismatch together with the cover work?
   *Recommended: padding on both; leave shared prompt padding for now; fix the dashed box height with cover work.*

9. **How much list animation do you want?** Animate only when books are added, removed or restored by Undo; do not animate rows moving when the sort changes; no extra entrance stagger or press effects?
   *Recommended: exactly that.*

10. **How should this be released?** Three releases — quick fixes (drag, sort, padding), then swipe + animation, then covers (book cover first, upload second) — or all in one release? Should the drag auto-scroll positioning drift fix ship in the drag lane?
    *Recommended: three releases; fix drag drift in the drag lane.*

Also accept the eight default recommendations in the “Recommended plan at a glance” table if you prefer to decide everything in one go.
