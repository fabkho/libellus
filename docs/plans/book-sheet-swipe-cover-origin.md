# Book sheet: horizontal pager and cover-origin open/close

Date: 2026-12-30 · Branch: `feat/book-sheet-swipe-cover` · Base: `3bc8f4d6` (merged PR #860)

Two connected Book detail sheet behaviours: swipe between the Books of the list the sheet was opened from, with the previous/next sheet cards peeking at the viewport edges; and, for ordinary 2D list taps, grow the sheet out of the tapped cover while that cover flies into the sheet's hero (reverse on close).

## Reference analysis

Assets:
- EpoBooks screenshot: `/Users/fabkho/Pictures/Stitch Project Screenshot Jun 19 2026.png` (738×1600 ≈ 390×846 pt).
- Reference video: `/Users/fabkho/Downloads/WhatsApp Video 2026-12-30 at 10.50.59.mp4` (384×848, 60 fps, 595 frames, 9.918 s). 60 fps extraction frames: `/tmp/astra-frames/png/001..` (filename index = video frame n − 53; e.g. `009.png` = n62 at 1.033 s), plus pre-extracted `/tmp/booksheet-video-frames/open/o-01..o-12.jpg`, `sheet-1.jpg`, `sheet-2.jpg`.

Video beat sheet (t = n/60):
- 0.00–0.85 s: idle Home list.
- 0.85–0.98 s: pressed card scales to ≈0.96 and brightens.
- 1.000 s (n60): expansion starts. Sheet outer width grows 170 → 187 → 222 → 255 → 277 → 305 → 319 → 335 → 343 → 357 → final 355 px over n62–n74 (1.03–1.23 s), strongly decelerating, no overshoot. Scrim reaches its 0.735 wash by n68 (1.13 s). Title/subtitle appear n68–n75; chrome controls fade in n93–n128 (1.55–2.13 s). Perceived open geometry ≈0.25–0.35 s; chrome arrives late and slowly.
- 2.17–2.95 s: rest. 3.22–5.55 s scroll down; 5.6–7.25 s fling back to top; 7.3–9.05 s scroll down/up; ends at rest top. No horizontal swipe and no close occur in the video.

Reference settled geometry (video, ≈pt at 384×848):
- Sheet inset ≈16 pt left / 13 pt right (width ≈355), top y≈62–64 pt, bottom y≈768 pt, top radius ≈36 pt, square bottom; hero cover 192×303 at y≈139 (same rect as open hero); X circle ≈39×39 at (30–68, 78–117); right `+ …` pill x≈270–355; glass over dark hero.
- Right peek visible ≈9 px (375–383), y≈82–776, dimmed ≈0.6 brightness, sheet gap ≈5 pt. No left peek at first item.
- Stitch screenshot (390×845): active sheet x≈15.9–373.6 (inset 16, width 357.7), top y≈66.6, radius ≈36; peeks visible 11–12 pt each side with ≈4.8 pt gap, vertically +16 pt lower top and ≈50 pt shorter bottom, scale ≈0.91–0.94, above the scrim with their own dim.
- Start pose: list card cover 147×243 at x=30, y=176; card at ≈0.96 scale; expansion starts as a mini-sheet at the card rect (≈170 wide) with cover padded inside, then grows around the independently flying cover (cover already ≈90 % of final width while the sheet is ≈60 %).

Adaptation for Libellus (dark sheet, tokens, radius 38):
- Active sheet inset 16 px (`--spacing-md`) on sides that have a neighbour (0 on an edge with no neighbour), width 358 px at 390; peeks visible 12 px with 4 px gap (`--spacing-xs`), top 16 px lower (`--spacing-md`), full bottom (Libellus sheet hides the tab bar and peek cards should not expose it during a drag), same 38 px top radius, opaque cover-light surface with a 38 % scrim overlay (~0.6 luminance), behind the active panel (z = panel z − 1, above the scrim).
- No bottom rise for list taps: panel is clipped from the tapped cover rect (rounded cover radius) to the sheet rest shape over 250 ms (`standard`, `sheet` curve); cover copy flies from source rect to hero rect over ≈86 % of that with radius morph; scrim fades over 150 ms (`quick`); content fades over ≈200 ms starting at ≈110 ms; chrome fades over 250 ms starting after the geometry (+ `instant`). Reduce Motion / restore finish immediately. Closing reverses: panel clips to the active Book's visible origin cover, hero copy flies to that row cover over 225 ms while chrome/content fade over 150 ms and scrim fades over 250 ms; without a matching visible row, base sheet leave (`sheet-exit` slide/fade).
- Reference interactions not observable in the video (swipe/close) are implemented per the task brief: 1:1 finger tracking, rubber band at ends, velocity/distance settle (`standard`, 250 ms), no wrap.

## Current-code findings

- `UiSheet` (read-only `@fabkho/ui` v0.17.0) owns panel/scrim/history/focus/vertical swipe; `enter`/`leave` hooks receive `{ panel, scrim, header, body }`, and `layerHref` reconciles the address entry in place. `Sheet` already has an axis-locking touch route (`useSheetTouch`); horizontal is never its gesture.
- `useBookDetail` had `replaceKey` as an in-place edition change (same request id/body); there was no way to switch the active Book with a fresh body while keeping the open layer. `BookOpen` carried only one `key/href/origin/trigger/shelf`.
- Ordinary 2D origins passed no `enter`/`leave` hooks (`shelfMotion` only for Regal 3D shelf origins); the standalone Book page uses `BookFlight`/`useBookFlight` (`utils/flight.ts`, `utils/snapshot.ts`), which we reuse for capture/FLIP copy rather than a parallel engine.
- Lists had no list-context registry; `BookLink` handled taps with `{ origin, trigger }` only.
- Existing source-contract tests pin `shelfMotion` and the shelf conditional hook wiring, the base 2D no-touch-listener rule in `DetailSheet.vue`, the scroll expansion CSS/keyframes, and `Link.vue`'s `controller.take(to, { origin, trigger })` line.

## Design / architecture

**List context contract (`utils/bookSheetPager.ts`, `composables/useBookPagerSource.ts`, `utils/bookSheetTrigger.ts`)**
- `provideBookPagerSource(() => keys)` registers an ordered, live source (id + getter) and provides it through Vue; `BookLink` captures `{ listId, keys[] }` synchronously on a handled tap into a WeakMap keyed by the trigger element (no DOM in serialized state), plus a `CapturedCoverSource` (rect, radius, dead `coverCopy`, live element) via `findCoverForTrigger`.
- Providers: Library active segment's `arranged` order (filters/sort kept), Search results in visual top-to-bottom order (others reversed then own reversed), Collection shown order (saved/sorted), Home Up Next, Profile month rows, Profile Reads sheet, Profile reviews sheet, Member covers, Member want/finished sheets. Manual/unverified member books are excluded. A list with <2 keys yields no peeks/gesture; no source yields no pager at all.
- At open, the snapshot is kept; `mergePagerKeys(snapshot, live)` appends only keys the still-mounted source loaded since (no placeholders, no removal; filter/order preserved). Source entry is disposed with its scope.

**Pager gesture and settle (`utils/bookSheetPager.ts`, `composables/useBookSheetPager.ts`)**
- Pure rules: sanitize/merge keys, index/neighbours without wrap, axis lock (8 px slop, 1.5 horizontal dominance), damped rubber band at the ends, settle on ≥28 % card width or ≥56 px, or a ≥0.35 px/ms flick after ≥16 px.
- Listener on the active panel (touch/pen/mouse primary), ignored for inputs, marked no-swipe, horizontal scrollers, nested dialogs and while a child layer is above (`layersAbove`); `touch-action: pan-y pinch-zoom` lets UiSheet keep vertical scroll/dismiss. Direct style writes (`translate`) move panel + peek cards per move; no reactive churn; click suppressed after a horizontal drag; settle bounded by timer + finished with cleanup. Gesture disabled during a settle; `data-book-pager-settling` marks it.
- Panel geometry is set by app-level CSS attributes/variables on the stock `UiSheet` panel (`[data-book-pager]`, `--book-pager-left/right`); no `@fabkho/ui` edit.

**Address / history / state (`useBookDetail.ts`, `DetailSheet.vue`, `layouts/tabs.vue`)**
- New `controller.paginate(key, keys)` switches the open sheet to a neighbour with a fresh request id (fresh body, scroll reset to top via existing `useBookSheetScrollReset`), same open layer/history entry, `href = bookOpenHref(key, withMember)` (`?with=` preserved), pager snapshot extended, cleared `restore`/`cover`, and `trigger` resolved to the active Book's visible origin row (default `findBookPagerTrigger`, else original trigger). `clearBookNotesReturn()` runs on each switch so an old Book's Notes return cannot restore over the new one; Notes links remember the active Book's href/key/scroll/pager, and Back restores at the same scroll without enter/flight replay.
- Browser Back from the sheet closes to the origin list (existing layer history marker); focus returns to the active Book's row if connected/visible, else original trigger/heading fallback.
- Active `body`/hero/atmosphere update from the new request; adjacent cards are lightweight `SheetPeek` cards (cover-light surface + hero cover/title) with `aria-hidden`, `inert`, no focusable content; only the active panel is in the modal layer.

**Cover-origin morph (`utils/bookSheetCover.ts`, `composables/useBookSheetCoverMotion.ts`)**
- `BookOpen.cover` carries the tap-captured cover source; existing `coverCopy`/`Box`/`transformFrom`/`lerpBox` are reused (no parallel engine). Controller uses UiSheet's coordinated enter/leave hooks alongside the shelf controller (`v-bind` supplies 2D hooks while shelf keeps its own); the original literal shelf bindings remain for the shelf test contract.
- Opening (motion allowed, non-restore, source present): synchronously builds a fixed flight layer at panel z + 4 with a dead cover copy laid out at the hero box, hides the live source/hero cover, clips the panel from the cover rect (rounded source radius) to rest shape, animates copy/radius, fades scrim; content (`.book-sheet-measure`) and header fade later; at the end reveals the live hero in the same frame. If the hero is not measurable yet (cold body) the source stays hidden under the copy and retries per rAF up to 600 ms, then falls back to base rise. Reduced Motion / restore finish at once; missing cover falls back to base rise; unsupported WAAPI finishes immediately.
- Closing: finds the active Book's visible origin row cover (`findBookPagerCover`); with one, flies a copy of the live hero back to the row, clips panel to the row cover, fades content/header/scrim, unhides the row cover, then done. Without one (row scrolled away, search palette gone, no pager), falls back to the base sheet leave. Close during the opening flight aborts the flight cleanly (layer, styles, hidden attrs, animations, timers removed) and runs the reverse/fallback.
- Pressing Back/Router navigation, logout, edition/target switch or unmount aborts/disposes cleanly; `addMover` marks the motion for focus/waits; flight z sits above the panel and below the next layer's scrim (`layerFlightZ`), pager z is panel z − 1.

## Sub-agent summaries

- **Reference analysis (requested Astra `openai/gpt-6.3-astra` via `reviewer-ui`)**: returned the beat sheet/geometry above; source frames `/tmp/astra-frames/png/`, `/tmp/booksheet-video-frames/open/`. Note: the Agent runner metadata recorded the response under provider `command-code`, model `deepseek/deepseek-v4.1-flash` despite the requested Astra model (usage 141k tokens); the analysis content is recorded here as returned and was checked against the frames by the worker. No 402/quota error was returned.
- **Visual review (requested Astra)** and **code review (requested Sol `openai/gpt-6.2-sol`)** are recorded in the final report at `/tmp/book-sheet-swipe-cover-report.md` (findings applied where confirmed; see report).
- **Worker verification**: targeted Vitest 166 passed across book-sheet/flight/pager/morph/shelf/library-swipe suites; SFC compile passed for all touched Vue files; ESLint targeted passed; e2e `book-sheet-pager.spec.ts` (390×844, dark, motion on) passed 2/2 in WebKit; `book-sheet-core.spec.ts` passed 1/1; renders in `/tmp/book-sheet-swipe-cover-renders/`.

## Open questions / risks

- Existing `e2e/book-sheet.spec.ts` fails at its own `page.evaluate(() => must(...))` helper (`must` is not a browser global) before exercising the sheet; this predates the branch (`git show origin/main` has the same line). Left untouched per test rule; report it.
- The Agent tooling did not honor the requested Astra/Sol model IDs (recorded provider/model in report); reviews still ran on the available model and were verified manually.
- Reference video lacks horizontal swipe and close; pager feel and close easing are adapted from the brief/Stitch screenshot rather than frame-matched.
- Peek cards are lightweight previews, not mounted Book bodies (performance); on a very slow network committing a swipe may show a brief skeleton while the active body loads.
- `@fabkho/ui` proposal (read-only, to move this into the package later): add an optional panel inset (`inset`/`--sheet-inset`) or data-styled panel slot plus a documented `sheetMotion` panel/header/body API and a shared axis-lock/pager hook so `Sheet.vue`'s vertical `useSwipeDown` and a horizontal pager coordinate without app-level CSS overrides; optionally a `neighbours`/peek layer slot at panel z − 1.
