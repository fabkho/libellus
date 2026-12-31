# UiSheet detents, `@fabkho/ui` uplift and removing `vaul-vue` from Trappist

**Status:** queued — start only after the Book detail sheet parity work (PR #848 and the active `bd-astra-parity` follow-ups) is merged, previewed and accepted by the owner.
**Date:** 2026-12-30.
**Repos:** `fabkho/ui` (package work), `fabkho/trappist` (migration), then version bumps in `libellus` and `einkauf`.
**Source:** PWA UI library research (`/tmp/twa-ui-research-report.md`) plus the read-only investigation reported by the `bd-astra-parity` session on 2026-12-30.

## Starting facts (snapshot 2026-12-30)

- The research found **no meaningful PWA/TWA-specific UI component library**. Full mobile frameworks (Ionic, Framework7, Konsta, Vant, Varlet, Quasar, Nuxt UI) duplicate the owner's token contract and sheet/back/keyboard machinery; `vaul-vue` is unmaintained, and `@use-gesture/*` / `@vueuse/gesture` are dormant.
- `@fabkho/ui` already carries most of the hard PWA-native behaviour: `UiSheet` (focus/inert/Esc/restore, `useBackDismiss`, keyboard viewport/pin, safe areas, reduced motion, swipe/dismiss), `sheetDrag`/`useSheetTouch` (iOS scroll handoff, axis lock, thresholds), and the newer detent engine: tags **v0.16 / v0.17** and commit `5171dee` (`feat(sheet): add opt-in detents, elastic over-drag and drag progress #75`) with `useSheetDetents`, `detents`, `elastic`, `pose`, `keepDismissOffset`, preview detent geometry and progress.
- `libellus` pins `@fabkho/ui` **v0.17.0**; `trappist` still pins **v0.15.2**. The local `/Users/fabkho/code/fabkho-ui` checkout was behind `origin/main` at v0.15.2 when inspected — check out/fetch the real latest tags before starting.
- **Trappist already depends on `vaul-vue` 0.4.1** (`MemberSheet.vue` plus a heavy custom patch layer: `detents.ts`, MutationObserver `--sheet-shift`, custom `useSheetTouch` takeover, `data-vaul-no-drag`, pointercancel patch, slow-drag/close overrides, `!important` motion overrides, `[data-vaul-*]` CSS block). Its README says it is no longer maintained.
- **Decision on #3:** do **not** adopt Reka UI Drawer (Alpha, v3 alpha in progress) or Zag Drawer as the `UiSheet` engine now; keep and extend the own engine. Borrow patterns only: safe-area bleed recipe (`padding-bottom: calc(env(safe-area-inset-bottom) + bleed); margin-bottom: -bleed`), `data-no-drag` / `preventDragOnScroll` semantics, stack/indent CSS vars. No new sheet dependency unless the owner later asks for a timeboxed Storybook shadow trial (Reka first, Zag fallback; see guardrails below).
- **Book sheet parity adds package candidates:** the parity follow-up currently implements app-level polish that `@fabkho/ui` v0.17 does not yet ship — squircle masking (`corner-shape` + masked `clip-path` fallback), dev-selectable settle bounce, and drag hot-path observations. Review the final parity branch before the package release and fold in what is stable and general.

## Phase 0 — preconditions (owner / coordinator)

- Wait until Book sheet parity and current `bd-astra-parity` follow-ups are merged, the preview has been refreshed and the owner has accepted the visual result. Do not run a second writer on `@fabkho/ui` while the parity session is still editing sheet behaviour/CSS.
- Capture from the parity branch: any app-level CSS/JS that should move into `@fabkho/ui` next minor (squircle/`corner-shape`, masked fallback, settle bounce, drag hot-path fixes), and any API additions `UiSheet` needed for it.
- Confirm the Trappist baseline on its current `main` (the file names from the investigation may have moved): `MemberSheet.vue`, `detents.ts`, `tests/components/member-photo-viewer.test.ts`, `web/e2e/sheet.spec.ts`, `map.spec.ts`, `main.css` `[data-vaul-*]` block, `package.json`/lockfile.
- Confirm owner sign-off before releasing/tagging `@fabkho/ui` or merging into downstream apps; no production writes or pushes without the usual owner confirmation.

## Phase 1 — `@fabkho/ui` next minor (additive, release before Trappist migration)

One coherent next minor containing the additive sheet API needed by Trappist plus the own-engine/Book-sheet uplift. Keep the CSS-variable-only token contract, `Ui*` API ownership, contract tests/Storybook, and doc updates.

**Required for Trappist `MemberSheet`:**

1. **Headerless mode / custom header:** `headerMode: 'none'` (or an equivalent bare header mode/slot) with an `sr-only` title still wired to `aria-labelledby`, so a sheet with only a grabber/head does not get the legacy Cancel/title/action row.
2. **Footer slot outside the body scroller:** a `#footer` slot in `UiSheet` outside the body scroller, plus a `--sheet-offset` CSS variable (visual offset px) and panel attributes such as `data-dragging`/current-detent index on the panel. `MemberSheet`'s fixed `MemberConnect` footer must stay pinned to the viewport bottom and translate with the test detent (`transform: translateY(calc(-1 * min(var(--sheet-offset), mediumOffset)))`) without a MutationObserver. Verify a footer inside a shorter detent panel does not sit below the viewport.
3. **Current-detent styling/hook:** expose the current detent index/name and allow CSS to lock the body scroller (or an opt-in `lockScrollBelowTallest`/equivalent) so the map/head stay fixed at the medium detent until the large detent. Verify scrim opacity/fade behaviour with `--sheet-progress`; if Trappist’s thin-under-medium fade is kept, map it through app CSS or a clean package hook. Verify `dismissible`/nested-layer semantics while `ProfileBookSheet` is open (inert/scrim cover; add a prop only if a nested-sheet test fails).
4. **Detent precision:** allow/pass the large detent as `'92dvh'` (CSS string), not numeric `0.92`; numeric shares resolve against `available ceiling` (viewport − bar-top − spacing-sm), not a full 100dvh, so `0.92` would not leave Trappist’s exact 8dvh map strip. `useSheetDetents` already accepts CSS strings; add tests for `'92dvh'` + px medium detent.
5. Tests (Storybook/unit/contract): headerless accessible name, footer slot/offset, detent hook/lock, `'92dvh'`, nested drawer dismissal, keyboard/safe areas, reduced motion, pointer/touch drag thresholds, SSR/Nuxt smoke if the package lifecycle needs it. Run package contract/token checks and Storybook build.

**Own-engine + Book-sheet uplift (same minor, when settled by parity/owner):**

- Per-gesture owner/momentum lock and 8–10 px touch slop (currently `AXIS_SLOP = 4`) to avoid accidental grabs/scroll conflicts.
- Reduce per-`touchmove` reactive writes: current `useSwipeDown`/`Sheet.vue` update reactive `raw`/`offset`, rewrite `panelStyle` and `--sheet-progress` every move. Publish progress only when consumed, or write transform/CSS vars directly in the move handler; keep API and reduced-motion/token behaviour.
- Generalize only what parity proved stable: squircle `corner-shape` + masked `clip-path` fallback (Chromium/WebKit), optional settle bounce, and any shared Book-sheet display essentials. Do not hard-code Book-specific selectors/tokens; keep them opt-in/overridable via existing tokens.
- No new colour/curve tokens without contract updates; no new runtime dependencies. No Three/Regal imports.

**Deliverable:** additive commit(s) on a `fabkho/ui` branch, package contract tests/Storybook, CHANGELOG/release notes, version tag + GitHub release through the owner’s UI repo process, and a clean “what changed in vNext” note for downstream pin bumps.

## Phase 2 — Trappist `MemberSheet` migration (delete `vaul-vue`)

**Branch:** `feat/member-sheet-ui-sheet` (or equivalent) on current Trappist `main`.

1. Bump `@fabkho/ui` to the Phase 1 tag (or next minor) and update the lockfile.
2. Rewrite `MemberSheet.vue` around `<UiSheet v-model:open v-model:detent="activeDetent" :title="…" :detents="[`${mediumPx}px`, '92dvh']" header-mode="none">` with `#footer` for `MemberConnect`; keep `mediumHeight` measurement, `ProfileHead`/`ProfileBody`/`MemberConnect`, assist buttons and grabber toggle. Opening at the lower detent (`startEnterFromBottom`/`v-model:detent`) must give the medium state; large must allow normal scroll handoff.
3. Delete the Vaul layer:
   - `vaul-vue` imports and package entry (and transitive lockfile entries)
   - `Drawer*` template, `release` + `closesOnRelease` override + `stale`/generation key
   - custom `useSheetTouch` block (`touchSheet`, `touchOverlay`, `placeSheet`, `holding`, `member-touching`)
   - MutationObserver `shiftFooter` and `--sheet-shift`/`!important` CSS overrides
   - all `data-vaul-no-drag`/`use-vaul` plumbing and pointercancel patch
   - `.member-leave`/dim keyframes and `main.css` `[data-vaul-*]` token block
4. Shrink `detents.ts` to `mediumHeight` (and `scrimAt` only if the medium scrim fade is kept). `LARGE`/`CLOSE_SHARE` move to the `UiSheet` detent/close-threshold configuration (`'92dvh'`, existing 0.35 close share).
5. Update `tests/components/member-photo-viewer.test.ts` (currently imports Vaul Drawer components to model focus scope) to mount the real `UiSheet`; add/retain unit coverage for mediumHeight, two-detent settle/close thresholds and footer offset.
6. Run existing Trappist e2e (`web/e2e/sheet.spec.ts`, `map.spec.ts`, and any member/book sheet specs) and add checks: medium-open (map/head strip visible, footer at viewport bottom), large scroll handoff, slow drag past 35% closes, flick closes, footer translation at medium, nested `ProfileBookSheet` inert/scrim/dismiss, route `?mitglied` Back/drop-query, reduced motion, focus/Esc/restore. Verify in WebKit/Chromium and on the owner’s phone preview if available.
7. Acceptance: no `vaul-vue` in `package.json`/lockfile/source, same MemberSheet behaviour and visuals as before at medium/large/close, no new dependency/alpha risk, tests/e2e green.

## Phase 3 — downstream bumps and cleanup

- **Libellus:** bump `@fabkho/ui` to vNext; remove any parity app-level overrides now provided by the package (squircle/settle/drag fixes) only after verifying the Book sheet against the four `idea-1-*` captures; keep the Book sheet’s own guards/contracts and rerun targeted tests/visual comparisons.
- **Einkauf:** bump `@fabkho/ui` to vNext when convenient (currently older pin); MemberSheet isn’t there, so this is mostly pin + regression smoke of `UiSheet` consumers.
- Update `docs/MOTION.md` / `docs/parity.md` in Libellus (and Trappist equivalents if present) to describe the package-owned sheet shell/gesture/fallback behaviour; note any remaining app-level differences (e.g. Book-only squircle masking if not fully generalized).
- No `vaul-vue`, no Reka/Zag engine adoption, no new full UI framework in any repo.

## Guardrails / non-goals (#3)

- Keep `UiSheet`/`useSheetTouch`/`sheetDrag`/`useBackDismiss`/`useKeyboardViewport` as the single source of truth; no parallel sheet engine.
- Do **not** adopt Reka UI Drawer or Zag Drawer now. If the owner later requests a trial: Storybook-only shadow behind `UiSheet` with a feature flag, documented headless exception + exit path; test SSR/hydration in Nuxt, WAI-ARIA/Esc/scrim, nested focus/inert restore, history Back, detents/slow-drag/flick thresholds, scroll handoff/lock, iOS Safari `visualViewport` keyboard + stranded viewport, Android Chrome `interactive-widget`, pointercancel/WebKit native drag, reduced motion, safe-area bleed, axe/Storybook, dependency size. Reka first, Zag fallback; never swap the engine silently.
- Avoid as dependencies: `vaul-vue`, `@use-gesture/*`, `@vueuse/gesture`, Onsen UI, Material Web, wholesale Ionic/Framework7/Konsta/Vant/Quasar/Nuxt UI; pwalive/pwa-ui/Telegram-TWA kits.
- Preserve `@fabkho/ui` rules: mobile/touch first, 44×44 targets, VoiceOver/ARIA, reduced motion via tokens, safe areas, keyboard pinning, history-based Back, one `UiSheet` API and CSS-variable token contract.

## Open questions / risks to verify before/while implementing

1. Exact current Trappist `MemberSheet` behaviour to preserve: medium scrim fade, footer translation, slow-drag close vs flick, nested sheet interaction, `?mitglied` route query drop and image viewer focus; write baseline tests before deleting Vaul.
2. `@fabkho/ui` release cadence/ownership: who tags/publishes the next minor and how downstream pins update (`@fabkho/ui#vNext` vs tag); don’t start Phase 2 until the tag is available.
3. WebKit/Chromium differences for squircle/clip-path, pointercancel, nested scroll handoff, iOS band-keyboard/visualViewport; verify with targeted automation + owner phone preview where it matters.
4. `useSheetDetents` string detent `'92dvh'` interaction with resize/orientation/visualViewport and the available-ceiling clamp; pin with tests.
5. Impact of any Book-sheet parity follow-up changes still in flight when Phase 1 begins; re-read the merged parity diff before editing package code.
