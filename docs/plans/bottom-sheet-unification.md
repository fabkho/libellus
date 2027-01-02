# Bottom-sheet unification rollout plan (Libellus)

**Base:** Libellus origin/main `04761254` (1.87.0); `@fabkho/ui` v0.21.0 (`b1a0f34`).
**Status (2027-01-02):** complete. All 72 remaining `<UiSheet>` instances are pinned: 71 use `header-mode="fixed" header-layout="title"`; `components/book/DetailSheet.vue` is the deliberate `header-layout="centered"` exception. `components/book/SheetPeek.vue` stays a standalone `UiSheetHeader`. `components/library/SortSheet.vue` was removed by the library refinement (#946); `components/library/FilterSheet.vue` uses the base title header there too. The optional global config default (PR 5) is intentionally not flipped; opt-ins remain explicit.
**Scope:** one bottom-sheet language for `<UiSheet>` across the app, built on the base's standard header instead of per-sheet CSS, with explicit exceptions. See [DESIGN.md](../DESIGN.md), [ACCESSIBILITY.md](../ACCESSIBILITY.md) and [parity.md](../parity.md) for the member-facing rules.

## Corrected inventory (verified by Sol 6.2)

- **73 `<UiSheet>` instances in 72 files at start (72 instances in 72 files after the library sort sheet removal)** (not 73 files; `components/comics/ComicReader.vue` has two). Before PR 1, only `book/DetailSheet.vue` and `friends/MemberFollowsSheet.vue` pass `header-mode="fixed"`; none sets `header-layout`; `web/app/app.config.ts:26–28` pins `legacy`.
- **31 `:action` bindings; 18 `:action-disabled`; seven `:cancel` bindings (six literal `false`, one dynamic).** The six literal `:cancel="false"` callers are `notes/{Chapter,Visibility}Sheet.vue`, `pages/notes/[book]/index.vue`, and `together/{Invite,Marker,Members}Sheet.vue`; the dynamic one is `together/SetupSheet.vue` (`!(created || stepAt > 0)`).
- **No app `<UiSheet>` supplies `#footer`, detents, or `action-busy`.** The `#footer` slots in `book/FinishSheet.vue:119` and `book/EditSessionSheet.vue:218` belong to **`UiTextArea`** — keep their submit controls in the scrolling body. No app `UiSheet` footer migration.
- Slots before PR 1: `#title` only on `DetailSheet`/`MemberFollowsSheet`; `#actions` only on `DetailSheet`; `#back` on one sheet; `compact`/`tone`/`show-title` only on `DetailSheet`. PR 1 removes `MemberFollowsSheet`'s `#title` slot; `max-height` is now used by `MemberFollowsSheet` (`85dvh`).
- `web/app/pages/collections/[id].vue` has one sheet instance (listed once, Phase 2).
- `web/app/components/friends/MemberSheet.vue` has no action prop; `MemberFollowsSheet.vue`, `MemberSheet.vue` and `book/DetailSheet.vue` are the only sheets touched in PR 1.

## Base API facts (v0.21.0)

- Opt-in: `header-mode="fixed"` + `header-layout="title"`. Legacy/no header ignore `header-layout`.
- `headerLayout="title"` provides a transparent header, 24/27 left title, optional sibling `subtitle`/`#subtitle` (`aria-describedby`), round ✕ top-right with 32 px face / 18 px icon / 44 px hit, title-layout panel shadow/inset edge, and existing `back`/`action`/`#actions` before the ✕.
- It does **not** set a panel cap automatically: `MemberFollowsSheet` must keep `max-height="85dvh"`.
- Geometry delta with Libellus tokens: the close hit moves from **21 px top / 16 px right** (old MemberFollows custom CSS) to **20 px top / 12 px right** (base). The base subtitle is `text-caption` 13/18 (the old custom line was 13/17), making the header/panel 1 px taller; the heading is now the title alone (the name moves into the separate `aria-describedby` subtitle). Owner accepted the base geometry for the Friends style.
- In fixed/title, `cancel` is legacy-only; ✕ always renders and closes **without** emitting `action`. `actionBusy` disables/marks the action busy, not ✕. `#actions` wins over `action`.
- `book/SheetPeek.vue:69–88` is a standalone `UiSheetHeader` for the pager preview (not one of the 73); its centered default is independent of app config. Leave unchanged; check pager handoff.
- Reader/comic sheets can use title layout: `Reader.vue:177–195` and `ComicReader.vue:214–235` set the document theme, which teleported sheets inherit; test prose light/dark/sepia and comics black/light/sepia.

## Exceptions / decisions

- **Keep `book/DetailSheet.vue`** custom glass/compact/hero header: Pin `header-layout="centered"` now so any later config flip cannot alter it.
- **`MemberFollowsSheet`** migrates to base title layout (`header-mode="fixed" header-layout="title" :subtitle="displayName" max-height="85dvh"`), removes only its **unscoped** header CSS overrides, and keeps scoped follow-list/row styles. The nested `MemberSheet` stays mounted so its modal layer and Escape listener exist before the first row tap; the row's ⋯ focuses itself before opening so dismissal returns focus to it.
- **Done/Cancel semantics must be decided per sheet, not mechanically:**
  - Fixed/title always has ✕ closing only; real Apply/Save/Next stay as `.action` (handlers/disabled/busy preserved).
  - Seven `:cancel` callers: audit all. Drop redundant close-only Done for ✕-only, or keep explicit `legacy` where a single text Done is intentional.
  - Apply the same decision to close-only Done in Friends Privacy/Link, Collections Picker, and What's New.
  - `together/SetupSheet.vue` is a wizard: on later steps/result ✕ closes (exits) while `.back` remains a separate step action; verify Back preserves draft and ✕ exits without starting a read.
- Reader/comics/PDF are not exceptions by default; migrate with theme visual checks. `book/DetailReader.vue:227` approx-resume belongs to the PDF/comic regression batch (opens before comic reader mounts).
- Library files (`pages/library.vue`, `ViewSheet`/ViewBar, Filter/Sort + tests) stay with the active `library-layout-refine` branch until it lands; then re-inventory and do Sort as a follow-up. Filter ✕ must discard draft, Apply commits; update `web/e2e/library-swipe.spec.ts:152` when its close id changes.

## Rollout / PR split

### PR 1 — canonical + exception pin + plan doc (first)

- [x] Add `docs/plans/bottom-sheet-unification.md` (this plan + checklist) — implemented on the branch, check after merge.
- [x] `book/DetailSheet.vue`: explicit `header-layout="centered"` (no visual change) — implemented on the branch; Book tests and pager handoff verified.
- [x] `friends/MemberFollowsSheet.vue`: base title + `subtitle` + `max-height="85dvh"`; remove unscoped overrides; verify old/new header geometry (20/12 target), first row and list; blank name → no subtitle/`aria-describedby`; dialog name exactly Following/Followers — implemented; source-contract/unit/e2e updated.
- [x] `friends/MemberSheet.vue` (friend profile/People): base title layout; nested sheet dismissal restores focus to the row's ⋯ — implemented; nested sheet kept mounted and opener focused.
- [x] Update selectors/tests per sheet: MemberFollows `.title` → `.subtitle`; `.sheetTitle`/`.close` stay; update `web/tests/member-follows-ui.test.ts:65–176`, `web/e2e/friends-social.spec.ts:372,396`, `web/e2e/friends-visual-support.ts:163–187`; docs `DESIGN.md`, `ACCESSIBILITY.md`, `parity.md`; screenshots before/after; run targeted e2e/unit/SFC/lint — implemented; before/after screenshots and geometry measurements are in the PR report (`web/test-results/sheets-unify-canonical/`).

### PR 2 — simple sheets

- Remaining Friends (`MemberWantSheet`, `MemberFinishedSheet`, `LikersSheet`, `BlockedSheet`, `PrivacySheet`, `LinkSheet`, `BatchSheet`, `AlsoAvatars`); close-only Done sheets (`PrivacySheet`, `LinkSheet`, `collections/PickerSheet`, `shell/WhatsNewSheet`) drop the redundant Done for ✕; profile simple sheets; collections simple sheets where not held by the library branch; home/menus; ebook/shell/series/sharing/together simple sheets; `pages/collections/[id].vue`.
- Decide close-only Done removals; update per-sheet `.cancel` selectors, including `web/e2e/android/back.ts:130` if it touches a migrated sheet; no base `.done` ID; `UiConfirm` `.cancel` untouched.
- Then Profile/Notes/Together/Series/Sharing/Home/Ebooks/Shell/Errors/Room/pages batches as listed below.

### PR 3 — action forms

- All `:action`/`:action-disabled` sheets with real action work (except close-only Done handled in PR 2): Book Add/Manual/Edit/Finish/Progress/Genre/Options/OwnEdition/Abandon/Start/Ebook/Readers and other book sheets; Collections Cover/Name; Profile Links/ReadingGoal/Photo/SocialLinks; Notes AddChapters/ChapterCount/ChapterSheet/Visibility and `pages/notes/[book]`; Together Invite/Marker/Members; Ebooks EditionChoice; Errors DetailSheet; Room ReportSheet; Series EditSheet; Shell NameSheet; library Filter/Sort after the library branch lands (Filter ✕ discards draft, Apply commits; Sort follow-up).
- Preserve `.action`, handlers, disabled/busy; decide close-only Done; verify footerless body actions and keyboard.

### PR 4 — wizard + reader/comics/PDF

- `together/SetupSheet` wizard semantics; `book/DetailReader` approx-resume (PDF regression); reader four sheets and comics three sheets with light/dark/sepia + nested book sheet checks.

### PR 5 (optional/separate) — default switch

- Prefer explicit per-sheet opt-ins. If flipping `app.config.ts` default `headerMode: 'fixed'`, `headerLayout: 'title'`, do it in a separate PR; each prop overrides its own default independently; explicitly pin any holdout with `legacy` (centered alone does not preserve legacy); check dependency-owned UiSheet consumers (e.g. `fabkho-ui/app/components/ui/GifPicker.vue:151` when mounted; Libellus Notes uses its own picker). Verify no unmigrated sheet changes.

## Per-sheet conversion rules

- Add `header-mode="fixed" header-layout="title"`; keep `:title`; move subtitle-ish slot content to `subtitle`/`#subtitle` (never concatenate into heading name).
- Keep real actions (`action`, `actionDisabled`, `actionBusy`, `#actions`, `back`) and existing content/footer slots (`#footer` on UiTextArea unaffected; any UiSheet footer/detents preserve if found later).
- Preserve max heights/detents; keep `max-height="85dvh"` on MemberFollows as the reference; don't blindly change others.
- Preserve behavior: nested layers/Back/Escape/swipe-down/focus restore/scroll lock/keyboard/focus rings/`data-no-swipe`/i18n en-de.
- Remove old header CSS overrides only where base covers them; keep sheet-specific content styles and genuine exceptions.
- Update per-sheet test ids/selectors and heading assertions; docs DESIGN/ACCESSIBILITY/parity; axe light/dark 320/390; visual screenshots opened in Orca.

## Checklist of sheets and groups

Check a box only after its PR has merged and its targeted checks have passed. Boxes in PR 1 are implemented on the current branch but intentionally left unchecked until merge.

### PR 1 — canonical, exception pin, docs (3 instances) — done (#948)

- [x] `components/book/DetailSheet.vue` — pin `header-layout="centered"`; no visual/behaviour change.
- [x] `components/friends/MemberFollowsSheet.vue` — base `fixed`/`title`, subtitle prop, `max-height="85dvh"`, unscoped CSS removed.
- [x] `components/friends/MemberSheet.vue` — base `fixed`/`title`, member name heading; nested sheet kept mounted + focus restore.

### PR 2 — simple sheets (merged across batches A/B/C)

- [x] Friends: `components/friends/{MemberWantSheet,MemberFinishedSheet,LikersSheet,BlockedSheet,BatchSheet,AlsoAvatars}.vue`.
- [x] Friends close-only Done: `components/friends/{PrivacySheet,LinkSheet}.vue` (drop Done for ✕).
- [x] Collections close-only Done: `components/collections/PickerSheet.vue`.
- [x] Profile simple: `components/profile/{ContactSheet,ReadsSheet,ReviewsSheet,SocialMenu}.vue`.
- [x] Home/menus: `components/home/{NextMenu,NextSheet,TogetherMenu}.vue`.
- [x] Ebooks/shell/series/sharing: `components/ebooks/{CandidateSheet,CopySheet}.vue`, `components/shell/{SyncSheet,WhatsNewSheet}.vue` (WhatsNew: drop Done for ✕), `components/series/Sheet.vue`, `components/sharing/{BookSheet,Sheet}.vue`.
- [x] Together simple: `components/together/{Invitations,RoomMenu}.vue`; collections page: `pages/collections/[id].vue`.

### PR 3 — action forms (merged across batches A/B/C)

- [x] Book: `components/book/{AbandonSheet,AddSheet,Ebook,EditSessionSheet,EditionPicker,FinishSheet,GenreSheet,ManualSheet,OptionsSheet,OwnEditionSheet,ProgressSheet,ReadersSheet,StartSheet}.vue`.
- [x] Collections: `components/collections/{CoverSheet,NameSheet}.vue`.
- [x] Ebooks/errors/room/series/shell: `components/ebooks/EditionChoiceSheet.vue`, `components/errors/DetailSheet.vue`, `components/room/ReportSheet.vue`, `components/series/EditSheet.vue`, `components/shell/NameSheet.vue`.
- [x] Profile: `components/profile/{LinksSheet,Photo,ReadingGoal,SocialLinksSheet}.vue`.
- [x] Notes: `components/notes/{AddChaptersSheet,ChapterCountSheet,ChapterSheet,VisibilitySheet}.vue`, `pages/notes/[book]/index.vue`.
- [x] Together: `components/together/{InviteSheet,MarkerSheet,MembersSheet}.vue`.
- [x] Library after `library-layout-refine` lands: `components/library/FilterSheet.vue` (Filter ✕ discards draft, Apply commits), then `components/library/SortSheet.vue` as a follow-up; re-inventory first.

### PR 4 — wizard + reader/comics/PDF (merged across batches A/C)

- [x] `components/together/SetupSheet.vue` — wizard: Back preserves draft, ✕ exits without starting a read; audit `:cancel` dynamic.
- [x] `components/book/DetailReader.vue` — approx-resume before comic mounts (PDF/comic regression).
- [x] Reader: `components/reader/{ContentsSheet,DefineSheet,TranslateSheet,TypeSheet}.vue` — light/dark/sepia and nested book sheet.
- [x] Comics: `components/comics/ComicContents.vue` and the two `<UiSheet>` instances in `components/comics/ComicReader.vue` — theme/dark checks.

### Held with the library branch — resolved in #946

- [x] `components/library/FilterSheet.vue` migrated to `header-mode="fixed" header-layout="title"` in #946 (unified Filter & sort sheet); `components/library/SortSheet.vue` removed by #946; Library page/ViewBar contain no `<UiSheet>`. No follow-up sheet needed.

## Risks / verification

- Geometry delta 20/12 vs 21/16, subtitle 13/18 vs 13/17 (1 px header growth), and any visual difference after removing MemberFollows custom CSS; verify first-row layout and nested MemberSheet focus.
- Done/cancel semantics (especially setup wizard, notes chapter/visibility, together invite/marker/members, privacy/link, picker/what-new).
- Reader/comic themes; DetailReader before comic mounts; book sheet SheetPeek handoff.
- Docs/test selectors across sheets; Library branch sequencing; config flip only separately if at all.
