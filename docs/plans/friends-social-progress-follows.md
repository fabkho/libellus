# Friends: read-only reading progress, recent reading log, and the follow graph

**Status:** decisions recorded in §6 (owner decisions + recommended defaults applied; `show_progress` default **on**). No code, migration, test or data change yet; Astra 6.3 friend-page mock is in progress for final visual validation of the read-only progress presentation.
**Date:** 2026-12-31.
**Branch:** `plan/friends-social-progress-follows`.
**Scope:** the Friends area only — the member profile `/friends/[member]` (`pages/friends/[member]/index.vue`, `MemberHero`) and the data behind it. Not the year page, shelf page, feed, Book page readers, likes or public reading page (`/r/<token>`).

## 1. Recommendation in one page

1. **Reading progress (owner's idea A, read-only Accordion preview):** show the friend's currently reading in **an immutable preview of Home's Accordion reading shelf** — one open jacket plus up to two titled cloth spines, so 3 books show in one row (tap spine / swipe / keyboard / picker for more) — with the same progress facts (cover, title, authors, percent/bar, page/total when unfolded, Started date), inert: no Update/Finish/Undo/⋯/writes (see §3.1). It sits where the cover-only **Currently reading** row sits today. Chosen after the Astra 6.3 mock (Idea 2 over stacked cards).
2. **Reading log (owner's idea B):** add a **last 7 days** activity list under Currently reading, grouped by day, showing each Book that moved and how much (pages or percent), newest first. On the profile it shows the newest 3 busy days with **Show all days** opening up to 7; if there were no progress days in the window, the section is simply absent.
3. **A vs B:** they answer different questions ("where is she now" vs "what did she do recently"), share one privacy switch and one visibility gate. **Recommend both, with A first (P1), B second (P2).** Neither alone replaces the other; the log is optional extra value.
4. **Follow graph (Instagram-like in the hero):** add a second quiet line under the Library line: **`N following · N followers`**. Each count is a button (44 pt target) opening a `UiSheet` list of member rows. A row taps through to `/friends/<id>`; rows optionally carry Follow/Requested and the existing `MemberSheet` ⋯ actions. Counts come with `member_profile`; pages come on demand from one paginated RPC. Only **accepted** follows appear; pending, declined, blocked and private-profile-hidden connections never do.
5. **Privacy defaults:** `show_progress` and `show_follows` are new per-member switches in Settings → Friends → Privacy, with new DB columns on `social_settings`.
   - **`show_progress` default `true` (on).** Owner decision: all current production accounts are public and friends should see progress without enabling anything. Every member gets an off switch in Privacy; private accounts still expose nothing inside to non-followers. The old "progress never shown" promise is replaced in Privacy and the legal notice.
   - **`show_follows` default `true` (on).** Accounts are public by default (migration `20261221010000_public_accounts_by_default.sql`) and the owner's ask is discovery; an off switch is added, and private accounts only expose the graph to accepted followers (same `private.visible` gate as the rest of the profile).
   - Both defaults and all remaining decisions are recorded in §6.
6. **Database:** one additive migration chain: two `social_settings` columns (`show_progress`, `show_follows`), updated `private.social_of` / `my_social_json` / `set_social_sections` / `member_profile`, one new index on `follows`, and two new read-only RPCs: `member_follows(...)` and `member_reading_log(...)`. No table RLS is loosened; `reading_progress_days` stays owner-only and is only read through the definer RPC for a visible member unless the switch is off. Hidden Books and switched-off sections never leak.

## 2. Findings

### 2.1 The friend profile today

- Route `/friends/[member]` (`web/app/pages/friends/[member]/index.vue`), pushed in `tabs` layout; `MemberHero.vue` renders the centred hero: large avatar ring, `h1` name, "Reading here since …", the mono Library line (`{read} read · {reading} reading · {want} to read`), profile links chips, nothing else. The Library line uses `counts` from `member_profile` (`read`, `reading`, `want`), so the hero already has one place for countable, tappable-looking facts and no extra requests for them.
- The page loads on every show through `stores/memberProfile.ts` (`load(id)`), reading:
  - `member_profile` (`data/social.ts`) → hero card, `sections`, `counts`, `reading` (max 6, `{book, startedOn}`), `want` (12), `finished` (latest 12). `visible: false` gives only a private card; `null` (unknown/blocked/unreachable) gives the missing state.
  - `member_reading_record` via `createMemberStats` (`data/memberStats.ts`) → closed reads for figures/year chart; `member_finished` for the shelf row; `member_want`; `both_read`; profile links.
- Sections on the page, by switch: Currently reading (cover-only horizontal row, no progress or dates), Want to read, Potential buddy reads, figures/chart/ratings/records/authors, Recently finished, Shelf, Years in review. A switched-off section is absent, not empty.
- Sheet pattern already exists for member lists (`memberWant`, `memberFinished` = `UiSheet` with `UiRow` rows), with focus/back handled by `@fabkho/ui`'s `UiSheet` and `useBackDismiss`. `FriendsMemberSheet` (`MemberSheet.vue`) is the existing action sheet (Unfollow, Remove as follower, Block) opened from People rows and the profile ⋯.
- `People` (`pages/friends/people.vue`, `PersonRow.vue`) is the closest existing list-of-members UI: avatar + name link to `/friends/<id>`, trailing Follow back / Requested, trailing ⋯ opening `FriendsMemberSheet`; pages in 30 at a time via `my_people_page` keyset, ending when a page is short, with "loading more" placeholders and an end sentinel.
- Visibility: `private.reachable(caller, owner)` = not self, no block either way, and (public account OR any follow row in either direction OR follow-link view). `private.visible(caller, owner)` = reachable AND (public OR accepted follow). Accounts are public by default (`20261221010000_public_accounts_by_default.sql`); no `social_settings` row means public with every section on. A private account not accepted shows the closed card; blocked either way gets the same missing answer as an unknown id. `member_profile` returns early with the closed shape when not visible.

### 2.2 Reading progress today: private to the owner

- The **only** progress readers show is the owner's own card. The friend profile's `reading` entries carry `{book, startedOn}` only; `docs/parity.md` (*A member's profile*) states explicitly "Her reading days and progress are never shown", and `docs/proposals/social-v1-contract.md` §1.5 lists progress and reading days among what never leaves the database. The only progress-like sharing is buddy reads' **Section** (never a page, percent or date).
- Data model:
  - `reading_sessions` (`20261003122500_reading_progress.sql`, `20261004085449_reading_progress_days.sql`, later migrations): `started_on`, `ended_on`, `outcome` (`finished`/`abandoned`/null), `rating`, `review`, plus `progress_page` or `progress_percent` (mutually exclusive, latest only), `progress_updated_at`, `review_spoilers`.
  - `reading_progress_days` (PK `session_id, day`): `day` (member's local calendar day as sent by the client), `start_page`/`start_percent`, `end_page`/`end_percent`, `updated_at`. One row per read per day where progress moved; days kept after Finish/DNF; deleted with the session. RLS: `reading_progress_days_own`, select only if the entry belongs to `auth.uid()`; written only by `update_progress`/`set_progress_day`/`delete_progress_day`. There is no public or friend read path.
  - Effective page count for a read: `coalesce(library_entries.page_count_override, books.page_count)`. Stored progress is either a page or a percent; the day rows keep the stored unit, and conversion between page/percent needs that page count (`data/progressDays.ts` `unitOf`/`valueIn`/`amountOf`).
  - `library_entries.hidden` removes an entry from every social answer (feed, profile, counts, figures, shelf).
- Owner Home card and accordion:
  - `web/app/components/reading/Card.vue` is the one V2 card for Home/Library/Customization: cover + glow (`UiAmbient`, `UiCover`), serif title, author line, progress bar with page reached pinned over the fill and total at right (`home.progressValue`, `home.progressTotal`), whole percent below (`home.progressPercent`), and one action (`Update` / `Undo` / `Finish`) plus menu (`Read together`) and link wrapper. It takes a full `LibraryEntry` and uses `stores/reading.ts` + `useReadingDays` for undo/actions; its `preview` prop is **not** a friend mode: it removes navigation/links and actions and is used only in Customization's preview.
  - `web/app/components/home/ReadingGallery.vue` + `composables/useReadingGallery.ts` is the Accordion/Gallery layout: gesture-driven, keyboard/swipe/picker, layout preference from device `stores/readingLayout.ts` (owner defaults to accordion; everyone else list), 3D fold on switch. It assumes `LibraryEntry[]`, the owner's local layout preference and interactive focus management; **owner decision after the mock: reuse its Accordion presentation as a read-only preview** (3 books in one row), built without owner-store/write actions or device layout preference so Home keeps its behavior.
  - Shared presentational pieces that are safe to reuse: `UiCover`, `UiAmbient`, `UiProgress`, `useProgressText` (`composables/useProgressText.ts`), `progressOf`/`progressFraction`/`progressPercentOf`/`pageCountOf` (`data/progress.ts`), `formatAuthors`.
  - `components/book/ProgressLog.vue` is the per-read editing log (rows are buttons opening the edit sheet; *Add day*); `components/book/ProgressSummary.vue` carries the editable total; neither is read-only today.
- So the gap is: no progress fields in `member_profile`, no friend-facing days endpoint, no read-only card/log component, and an explicit privacy promise that progress is not shared.

### 2.3 Follow graph today

- `public.follows(follower_id, followee_id, requested_at, accepted_at, declined_at)` PK `(follower_id, followee_id)`, no direct grants; read only through definer functions. Requests/pending/declined live in the same table (`accepted_at is null`; `declined_at` visible only to the asker as "requested"). `public.blocks` (pair) removes follows both ways in `block()`; `follows` deletions cascade from `auth.users`.
- Existing follow reads:
  - `my_people()` returns the caller's own first page of following (30) and followers (30), `requests` (pending, not declined), `requested` (caller's pending, declined included as requested), and `followingIds`. `my_people_page(p_list, p_before, p_before_id, p_limit)` pages the caller's own lists by keyset `(accepted_at desc, member id desc)`, limit 1..50.
  - `member_profile` returns per-target `state` (`self`/`none`/`requested`/`following`) for the caller and `followsYou` boolean, but **no counts and no lists** of the target's connections.
  - No endpoint lets a member read another member's following or followers. `social.md` and `social-v1.md` deliberately left out a directory/suggestions ("no search by name, a directory, suggestions").
- `private.member_card(caller, owner)` returns `{id, name, photo}`; name always (if set), photo path only when `can_see_photo` (self or reachable), never email. Cards are used in People, feed, likes, readers, buddy members.
- Existing indexes: PK `(follower_id, followee_id)`, `follows_followee (followee_id)`, `follows_followee_accepted (followee_id, accepted_at desc, follower_id desc) where accepted_at is not null`. **No matching partial index for the following side** `(follower_id, accepted_at desc, followee_id desc)` — the new paginated following list needs it.
- Existing limits: 150 follow rows total, 20 open requests, 30 follow calls/hour. These stay; a follow button inside a follow list uses the same `follow()` and refusals (`follow_limit`, `rate_limited`, `follow_self`, `not_found`).
- `MemberSheet` already offers Unfollow / Remove as follower / Block given `{following, follower}` booleans; `PersonRow` already gives the row layout and Follow back / Requested face. `Follow back` currently appears only on the caller's own followers list; a follow list on a friend's page can reuse the row and button with a row relation payload.

### 2.4 What exists in docs and tests to stay consistent with

- `docs/proposals/social.md` (§4 "Another member's profile"): progress and reading days never shown to followers; "no directory / suggestions". `docs/proposals/social-v1-contract.md` (§1.5, §4) and `docs/proposals/social-v2a-contract.md` (likes, both-read, readers) define the JSON shapes, refusals, privacy gates and test patterns; replays of these contracts are the norm in `supabase/migrations/` (latest `member_profile`/`member_reading_record` in `20261025010000_social_v2a.sql` etc., `member_finished` in `20261122090000_member_shelf_paging.sql`/`20261219010000_member_shelf_back_metadata.sql`).
- `docs/parity.md` *A member's profile* / *A member's year in review* / *People* / *Privacy* / *Follow requests*: behaviour, copy keys, test IDs and flows to extend. `progress` is currently promised never shown in `privacy.never` (`en.json`: "Followers never see your reasons for not finishing, your progress or your notes…") and in `web/app/legal/privacy.ts` (EN + DE, version date).
- `docs/plans/ui-sheet-detents-vaul-removal.md`: `@fabkho/ui` `UiSheet` is the only sheet; no new sheet/drawer dependency. Reuse `UiSheet`, `UiRowGroup`/`UiRow`, `UiSeeAll`.
- `web/AGENTS.md`: page → Pinia store → repository (`app/data/`) → client; rules in SQL; no Supabase calls in pages; tokens only; mobile first 44 px targets, 360/390 px; every interactive element and test target gets `data-testid="<screen>.<element>"`; copy in `en.json` + `de.json` (`pnpm i18n:translate` + `.i18n-kit.lock.json`); entry in `docs/parity.md`; no full typecheck; targeted Vitest/pgTAP/e2e.
- Existing tests to extend: `supabase/tests/social_settings_test.sql`, `social_readers_test.sql`, `social_people_pages_test.sql`, `social_follows_test.sql`; `web/tests/social.test.ts`, `social-store.test.ts`, `member-profile.test.ts`, `member-profile-store.test.ts`, `people.test.ts`; `web/e2e/friends.spec.ts`, `web/e2e/a11y.spec.ts`; `web/app/legal/privacy.ts` plus `docs/legal-checklist.md`.
- Related named plans `docs/plans/backdated-progress.md` and `docs/plans/shared-books-slideshow.md` are referenced in code/parity but not present in this checkout (only `shared-books-w6-verification.md` remains); the code and parity entries are the source of truth for the progress-day rules (`data/progressDays.ts`, `data/progressDayView.ts`, `useReadingDays`). Do not reimplement those rules; reuse `dayFromRow`/`amountOf` and the existing progress functions.

## 3. Proposed UX

### 3.1 Progress A — read-only Accordion preview

**Owner decision (after Astra 6.3 mock): use the Accordion presentation**, immutable, so 3 currently-reading books sit in one row (mock Idea 2 chosen over stacked cards). Based on `docs/prototypes/friends-social/` (mock worktree `friends-social-mocks`).

**Placement:** the existing **Currently reading** section on `/friends/[member]`, directly below the hero/Follow button. Keep the `member.reading` section id.

**When shown:**
- `section.reading` on AND `section.progress` on → read-only Accordion preview (below).
- `section.reading` on and `section.progress` off → exactly today's cover row (`FriendsMemberCovers`, covers only, no progress, no dates).
- `section.reading` off → section absent, regardless of `show_progress`.
- Private account not followed → closed private card, no progress section (unchanged).
- Missing/blocked → same missing state (unchanged).

**Accordion preview (immutable):**
- One row reproducing Home's Accordion reading presentation: **one open book jacket plus up to two titled cloth spines**, so **three books show in one row** at 390/360 px; more than three books adds Home's picker (spines remain the way to switch). Newest started first (existing `member_profile` reading order, max 6).
- Selected/open book unfolds (tap its spine, side drag/swipe, keyboard arrows; Home's gesture/focus conventions; Reduce Motion skips the fold animation). The open jacket shows cover, serif title, authors, the read's percent and progress bar with page reached/total where available, using Home's `useProgressText` rules: at the end "The end." and full bar; a percent-only read or page without page count keeps Home's fallback; no progress yet = empty bar and **"Not started yet"**, not "0 %"; quiet **Started {day month}** (`startedOn`), no "updated X minutes ago".
- Spines show the book's title and percent where one exists; exact page/total appear when that book is unfolded (mock trade-off: the row fits and the week log stays above the fold; one tap sees each book's exact position).
- **Inert controls:** no Update/Finish/Undo, no ⋯ menu, no editable total, no reading-session sheet, no writes to `stores/reading`. Only navigation: cover/title links to `/book/<id>` via `FriendsMemberBookLink` (Manual/unverified opens nothing, matching `MemberCovers`). No Regal/3D, no Gallery/Depth layout switch, no device `readingLayout` preference.
- Data needed per read: `book` (existing social book JSON incl. cover colors/thumbhash/manual), `startedOn`, `progress {page|null, percent|null, total|null}`. `total` is `coalesce(page_count_override, books.page_count)`; never expose the override column or edition internals separately.

**Implementation choice (avoid Home regressions):** create an immutable preview component (`web/app/components/friends/MemberReadingAccordion.vue`, or extract a shared read-only presentational accordion shell used by both if clean) built on Home Accordion's markup/class structure and shared primitives (`UiCover`, `UiAmbient`, `UiProgress`, `useProgressText`, `data/progress.ts`). Do **not** add friend data to `LibraryEntry`, reuse editable `components/reading/Card.vue`, or wire the interactive `ReadingGallery` owner flows. Keep `Card.vue`, `ReadingGallery.vue` and Home/Library/Customization behavior untouched; a pure mapper in `data/memberProgress.ts` (or `utils/memberProgress.ts`) converts `{page, percent, total}` to `ProgressValue` + `pageCount` and computes display facts; unit-tested.

**States:** loading placeholders already held by the page until profile arrives → no extra loading state; load error/offline/missing/private unchanged; progress data is part of `member_profile`, so there is no second spinner inside the section.

**A11y/mobile:** spines/open book are real buttons or links with accessible names including title/percent and selected state; keyboard arrows switch books, focus visible, 44 pt touch targets; cover/title links via `FriendsMemberBookLink`; progress bar uses `UiProgress` with `aria-valuetext` (same as Home); one `h2` "Currently reading"; `data-testid`s under `member.readingAccordion` (container, spine/open book, progressValue/Total/Percent, theEnd, picker); no horizontal overflow at 360/390 px; long titles wrap/truncate like Home; reduced-motion path skips fold.
### 3.2 Progress B — reading log: Days week strip (owner chose mock variant 2)

**Placement:** directly under the **Currently reading** section (before Want to read), as a quiet section headed **Reading this week** (`member.logTitle`; eyebrow style like other section heads). Gated by `section.progress`; each day/book row also follows the read-state switch (`show_reading` open, `show_finished` finished, `show_abandoned` DNF); hidden Books excluded. If the friend shows finished reads but no open reading, finished progress days can still appear; the header stays “Reading this week”.

**Visual / interaction — implement the Astra 6.3 mock `Days` variant exactly** (`/Users/fabkho/orca/workspaces/libellus/friends-social-mocks/docs/prototypes/friends-social/index.html?log=2`, styles `profile.css`, data/logic `profile.js`, baseline screenshots `…/web/test-results/mock-shots/friends-log-2-days.png`; keep that worktree/mock and screenshots intact for comparison):
- A compact **seven-place week shelf** (“almanac”), one place per calendar date of the last 7 days including quiet days: weekday + date and **miniature stacked cover thumbnails** for the Books that moved that day (no titles on the strip). Today/Yesterday labels where applicable; days are real buttons with accessible names (weekday, date, titles or “No reading logged”).
- Tapping a date shows **one date in detail at a time** below/beside the strip (default selected day: the newest day with activity, or as mock): day heading (`Today · …` / `Yesterday · …` / `Wed 31 Dec`), then one line per Book that moved that day with miniature cover, title, change amount in the progress colour (`+24 pages`, `+5 %`; correction shows quiet negative `−6 pages` like the own log) and end position (`p. 188`, `42 %`) in quiet mono, using existing `book.progress.*` wording / `dayFromRow`/`amountOf`. A quiet day shows its quiet/no-reading state. Finished/DNF reads included when their switches are on; never show reasons for stopping/times. No mixing pages and percentages per Book.
- The whole week is visible compactly at once; no “Show all days”/collapse needed (unlike the List variant). One date in detail at a time.
- **Read-only:** no Add day, no editing, no row buttons except Book links (`FriendsMemberBookLink`; manual/unverified opens nothing); the only state change is selecting a day. No Regal/3D; no extra request per day (system uses the one 7-day `member_reading_log` answer).
- States: no rows in window or `show_progress` off → section absent; load error/refused → quiet hidden (no error banner), loading → quiet placeholder/absent until profile answer so no jump.

**Data:** last 7 days (`p_days = 7`) from one `member_reading_log` RPC answer, capped 60 rows (max 100); rows grouped by the friend's recorded calendar day; newest first ordering; follow `show_progress` + per-read state switch + hidden entries; finished reads also appear on their finish day (`ended_on`, marked `finished`) even without a progress row that day. Cover thumbnails use the social book JSON smaller cover asset in the existing row/thumb sizes (no new cover proxy).

**Implementation:** `web/app/components/friends/MemberReadingDays.vue` (or `MemberReadingLog.vue` with the Days strip + leaf), plus pure grouping/selection helpers in `data/memberProgress.ts`/`utils/memberProgress.ts`; reuse `FriendsMemberCover`/miniature cover primitives and `FriendsMemberBookLink`; wire in `pages/friends/[member]/index.vue`; store loads log after profile when allowed. Match the mock's spacing, typography, dark tokens, motion/reduced-motion and 320/360/390 px behavior; `data-testid`s under `member.log` (`member.log`, `member.logDay`, `member.logLeaf`, `member.logBook`, `member.logAmount`, `member.logEnd`); keyboard arrow/tab behavior, 44 pt targets, `aria-controls`/selected state; one `h2` “Reading this week”.

**Alternatives (kept for reference only):** List (mock `?log=1`), Books weekly bars (mock `?log=3`), 7-day dots sheet/per-card sparkline — rejected by owner in favour of Days.

**Comparison baseline:** do not modify `/Users/fabkho/orca/workspaces/libellus/friends-social-mocks` (mock worktree, preview server, source, README, `web/test-results/mock-shots/friends-log-*.png`); implementation workers compare against that frozen mock.
### 3.3 A vs B — comparison and recommendation

| | Idea A: read-only Accordion preview | Idea B: recent reading log |
|---|---|---|
| Question answered | Where is she in each open Book right now? | What moved in the last days, across which Books? |
| Data | One object per open read in `member_profile` (no extra call) | Separate `member_reading_log` call (7-day window) |
| UX effort | New read-only component, close visual parity | Days week strip + date-detail leaf, pure helper + second load state |
| Privacy ask | Reveals exact page/percent and total per open read | Reveals day-by-day activity (a diary excerpt) |
| Value if only one | Core answer; replaces covers with the useful fact | Interesting, but without A the page still has no "where now" |
| Recommendation | **P1 — do first** | **P2 — add with the same switch** |

**Combined recommendation:** A + B under one `show_progress` switch. If the owner wants the smallest privacy step first, ship A only; B plugs into the same contract (`sections.progress`, `member_reading_log`) and does not need another switch. If the owner wants the log only, still gate it with `show_progress` and keep covers for currently reading.

### 3.4 Follow graph in the hero (counts → list sheet)

**Hero layout:** in `MemberHero.vue`, below the Library line, add a quiet mono/footnote row, centred like the hero:
```
{following} following   ·   {followers} followers
```
- Counts are shown only when `visible` and `sections.follows` is on and `profile.follows` is present. If the switch is off (or old server: field missing), **no row** (do not show zeros).
- Each side is a button when count > 0, with an accessible name including the count and action (e.g. "12 following, show list"), `aria-haspopup="dialog"`, 44 pt target; when count is 0 it is a plain quiet span (not a dead button). `data-testid="member.followingCount"` / `"member.followersCount"`.
- Counts are part of `member_profile` (no extra request on page open). Tapping reads the list only then.

**List sheet (`FriendsMemberFollowsSheet.vue`):**
- One `UiSheet` reused for both lists, titled **"Following"** / **"Followers"** (with the target's name in a quiet subtitle or title: `member.followsTitle` e.g. "{name} follows" / "Follows {name}" — copy will be pinned in the slice). Opening `members: 'following' | 'followers'` passed as prop; sheet state resets per list/target.
- Rows reuse the visual grammar of `PersonRow`: `FriendsAvatar`, name, trailing Follow/Requested or ⋯. Row tap → `/friends/<other id>`. On tap, close the sheet first, then push the route (avoid a sheet over the next profile; return via existing history back).
- Row trailing action:
  - If caller does not follow the row: **Follow** (`t('member.followList.follow')`) or **Requested** text when the caller already asked (payload `requested`). Follow calls `social.follow(id)` (same limits/refusals; offline disabled and labelled Offline). A public account follows at once; a private one becomes Requested. Update row and any visible counts optimistically from the answer? At minimum update the row state; refresh profile counts on next load/return (or decrement/increment local counts).
  - If caller already follows the row: no Follow button (or a quiet Following text); the existing **⋯** opens `FriendsMemberSheet` with `following: true/false` from the row payload so Unfollow/Remove as follower/Block remain available. On a completed action, refresh that page and the profile; if a block happened, remove the row (it is excluded server-side) and reload.
  - **Self row:** if the target follows the caller (or the caller appears in the target's followers list), the row is the caller herself. Mark it **You** (new copy `member.followList.you`), non-link, no Follow/⋯; tapping does nothing.
- Load states:
  - Loading first page: 5–7 placeholder rows (`aria-busy`), inside the sheet.
  - Content: list of rows, `role="list"`/`role="listitem"` (`UiRowGroup` if appropriate; rows are not buttons, links + buttons inside).
  - Pagination: `member_follows` returns up to 30; append more when near the end (IntersectionObserver like People's `useMoreWhenNear`/end sentinel) plus an explicit **Show more** button for keyboard/VoiceOver. A short page means the end. Loading-more placeholders under the last row.
  - Empty (`items.length === 0`, total count 0 would not open a button, but a direct/edge case): quiet line `member.followList.emptyFollowing` ("Not following anyone yet.") / `emptyFollowers` ("No followers yet.").
  - Error: quiet error line `member.followList.loadError` + **Try again** (`member.retry`); offline: `member.offline` wording or `people.offline`; sheet does not close. Refusal (`null` when switch was toggled off between profile and tap): show empty/quiet "Not available" or close; prefer reloading profile and not opening.
  - **Pending/declined never appear:** the RPC only reads `accepted_at is not null`. Counts use the same predicate, so the count and the list agree. A pending request the caller sent to the target does not change the target's counts/lists.
  - **Blocks:** if either party blocked the other, the caller never sees the target at all (existing missing state). In the target's lists, rows where the caller and the row member have a block in either direction are excluded from both list and counts. A row member who blocked the target has no accepted follow (block deletes it).
  - **Private target:** the graph is gated by `private.visible` — public account: any signed-in, non-blocked caller; private account: accepted followers only. A follow-link visitor of a private account sees only the closed card (no hero graph/progress).
  - **Private rows in a public account's list:** show the row as a regular card (`member_card`: name; photo only when the caller may see her photo, else initials). This is the intended discovery surface; flag as an owner decision because it exposes names of private accounts to non-followers (§6).
  - **Nested sheets:** the follow list is a sheet over the profile; it does not open another sheet on top of itself except the existing `MemberSheet` action sheet (a legitimate nested sheet supported by `@fabkho/ui`; focus returns to the row's ⋯ when it closes). Tapping a row leaves the sheet and pushes the profile page (no nested route sheet), so Back returns to the previous profile with the sheet closed. If the follow list is opened from a fan-out profile (A → B → C), historical back works as today; the profile store keys per member id. Sheet scroll must be independent of the page (UiSheet body scroller).
- **Not changing:** own People page (`/friends/people`), own counts on own Profile (not asked), Book readers, likes lists. A later slice could reuse the new `member_follows` RPC or show counts elsewhere, but v1 only the friend hero.

### 3.5 State matrix

| Situation | Reading Accordion (immutable) | Reading log | Hero follows row |
|---|---|---|---|
| Profile loading | page skeleton (existing) | absent until profile known | absent until profile known |
| Visible, switch on, data present | read-only Accordion preview (3 books in one row; more via picker) | Days week strip (7 dates incl. quiet days) + one selected date's detail | counts + tappable counts |
| Visible, `show_progress` off | covers only (today) | absent | unaffected |
| Visible, `show_follows` off | unaffected | unaffected | row absent |
| Visible, no open reads | section absent | may show finished/DNF progress days if allowed, else absent | counts still shown |
| Visible, no days in window | Accordion as above | section absent | — |
| Private not following | closed card | absent | absent |
| Public not following | cards/log if switches on | as allowed | counts/lists if `show_follows` on |
| Blocked either way | missing page | absent | absent |
| Offline (never loaded) | existing offline copy | absent / last loaded page only | only if profile already loaded in session; sheet shows offline |
| Load error | existing `member.loadError` + retry | quiet hidden (no error line) | counts from profile if profile loaded; sheet error + retry |
| Progress request refused (switch off/private/unreachable) | `progress: null` → covers | `null` → absent | `null`/error → absent |

### 3.6 Copy and test IDs (new; all `en.json` + `de.json`, run `pnpm i18n:translate`)

Suggested keys (names can be adjusted in the slice, but stay under `member.*`/`privacy.*`/`people.*`):
- Privacy: `privacy.section.progress` ("Reading progress and recent activity"), `privacy.section.follows` ("Who you follow and who follows you"); rewrite `privacy.never` so it no longer falsely says progress is never shown (keep "Followers never see your reasons for not finishing or your notes; anything switched off above stays hidden. Hide a single Book in its options. In a buddy read you join, its other members see which Section you are in, never a page or a percent."). `privacy.privateHint` may need a clause if desired.
- Progress: `member.readingCards` (if needed), `member.startedOn` ("Started {day}"), `member.notStarted`, `member.logTitle` ("Reading this week"), `member.logDay` / relative day copy reuse (`common.dayMonth`), `member.logAll` ("Show all {count} days"), `member.logAmountPages/Percent` (reuse `book.progress.*` keys where possible), `member.logEnd`, `member.logEmpty` not needed.
- Follows: `member.followingCount` ("{count} following"), `member.followersCount` ("{count} followers"), `member.followingCountLabel` / `member.followersCountLabel` (accessible names), `member.followsTitle.following` / `.followers`, `member.followList.follow` ("Follow"), `member.followList.requested` (reuse `member.requested`), `member.followList.you` ("You"), `member.followList.emptyFollowing`, `member.followList.emptyFollowers`, `member.followList.loadError`, `member.followList.offline` (or reuse `people.offline`/`member.offline`), `member.followList.showMore`, `member.followList.moreLabel`.
- Test IDs (new): `member.readingCard`, `member.readingCard.<n>`? Prefer `member.readingCards` container + `member.readingCard` per card + `member.readingCard.progressValue|.progressTotal|.progressPercent|.theEnd`; `member.readingMore` (remaining covers) ; `member.log`, `member.logDay`, `member.logBook`, `member.logAmount`, `member.logEndPos`, `member.logAll`; `member.followingCount`, `member.followersCount`, `member.followSheet`, `member.followSheet.title`, `member.followSheet.list`, `member.followRow`, `member.followRowMember`, `member.followRowFollow`, `member.followRowRequested`, `member.followRowMore`, `member.followRowYou`, `member.followSheet.empty`, `member.followSheet.loadMore`, `member.followSheet.loadError`, `member.followSheet.retry`. Tests find by `getByTestId` only, so keep naming consistent with existing `member.*`.

## 4. Privacy & data contract

### 4.1 Settings (`public.social_settings`)

Additive columns (both have constant defaults; PostgreSQL applies the default to existing rows without a table rewrite beyond metadata):

```sql
alter table public.social_settings
  add column if not exists show_progress boolean not null default false,
  add column if not exists show_follows  boolean not null default true;
```

- `private.social_of(member)` constructs a `social_settings` row with a **positional `row(...)::public.social_settings`**. Adding columns changes the arity/order: the new migration must `create or replace private.social_of` with the columns appended in table order (`..., now(), false, true`) for the no-row defaults. (Open decision #1/#2 may flip the defaults before the migration lands; the migration must match the chosen defaults.)
- `set_social_sections` accepts two more keys (`progress` → `show_progress`, `follows` → `show_follows`) and keeps refusing anything else with `social_sections_invalid`. `SOCIAL_SECTIONS` in `web/app/data/socialShapes.ts` gains `'progress'` and `'follows'`; `PrivacySheet.vue` loops over it and gets two new switch rows automatically. `private.my_social_json` / `set_social_sections` return `sections.progress` and `sections.follows` (always keys present, booleans).
- Existing switches keep their meaning and defaults (all on). `privacy.private` stays as is. Both new switches do **not** require private/public; they apply whenever the profile is `visible`.

### 4.2 Visibility rules

- Compute everything at read time in **security definer** functions with pinned `search_path`; never copy settings into rows; grant execute to `authenticated` only after `revoke all ... from public, anon`.
- **`private.visible(caller, owner)`** already means: not blocked either way, and public account or accepted follower. Use as the gate for `member_profile`'s readable shape and for both new RPCs. `private.reachable` stays for cards / public-private-card handling.
- **`library_entries.hidden`** excluded from all new queries (`e.hidden is false`), exactly as `member_profile`/`member_finished`/`member_reading_record` do.
- **Section switches per surface:**
  - Reading cards: `show_reading` (list exists) + `show_progress` (progress object populated; when off, `progress: null`).
  - Reading log row for a session: `show_progress` AND (`outcome is null` → `show_reading`; `outcome='finished'` → `show_finished`; `outcome='abandoned'` → `show_abandoned`). Hidden entries out.
  - Follow counts/lists: `show_follows` AND `visible`; accepted follows only (`accepted_at is not null`); exclude pairs where either party is blocked with the caller (`not private.blocked_either(caller, other)`), for both counts and rows. `declined_at`/pending never included. Self-target request returns `null` (`reachable` excludes self; own People page remains the owner's view). Caller's own row inside a target's list is allowed and labelled You.
- **What still never appears anywhere in these features:** the friend's email/address, abandon reasons, notes, highlights, Collections, reviews not governed by `show_reviews`/`show_ratings`, hidden Books, unaccepted follow requests, declined flags, follow-link tokens/views, or any write capability on the friend's data.
- **No new writes:** `update_progress`, `set_progress_day`, `delete_progress_day`, `update_session` and `set_entry_hidden` already require the entry's owner (`e.member_id = auth.uid()`). The friend UI calls none of them; server checks are the real protection.

### 4.3 `member_profile` changes (same signature, `jsonb`, additive keys)

Existing behaviour stays: `null` for unreachable/unknown, closed card for private not accepted, `sections` and `counts` as today for the readable shape, reading limit 6, hidden excluded, order newest started first for reading.

Additions inside the `visible: true` answer:

```jsonc
{
  "member": { "id": "...", "name": "...", "photo": "..." },
  "private": false,
  "state": "none|requested|following",
  "visible": true,
  "followsYou": true,
  "sections": {
    "reading": true, "want": true, "finished": true, "ratings": true,
    "reviews": true, "abandoned": true, "year": true,
    "progress": false,        // new, boolean (show_progress)
    "follows": true           // new, boolean (show_follows)
  },
  "since": "2024-03-01",
  "counts": { "read": 42, "reading": 2, "want": 17 },
  // new: counts of accepted, non-blocked connections; both null when show_follows is off.
  // Same predicate as member_follows so count and list agree. Caller's own row counts naturally.
  "follows": { "following": 12, "followers": 34 },
  "reading": [
    {
      "book": { /* existing private.social_book_json, incl. manual */ },
      "startedOn": "2026-12-20",
      // null when show_progress is off; otherwise object with exactly one of page/percent when
      // a progress value is set, both null when untracked. total = coalesce(e.page_count_override, b.page_count).
      "progress": { "page": 126, "percent": null, "total": 300 }
    }
  ],
  "want": [ /* unchanged */ ],
  "finished": [ /* unchanged */ ]
}
```

- Keep all keys present in the visible shape (use `null` where no value) as the social contract requires; the closed shape stays `{member, private, state, visible:false}` with no new keys.
- For old clients: extra keys are ignored; new keys never change existing keys. For a new client against an old server (rollback), treat missing `sections.progress`/`sections.follows`/`follows` as false/absent (no cards/log/counts).
- Do not include the friend's `reading_progress_days`, update timestamps, session ids or reading pace in `member_profile`. Only the current value and effective total.
- Extend `private.social_settings`-driven SQL carefully; `member_profile` is large — replay the latest body from `20261025010000_social_v2a.sql` in the new migration (do not edit old files) and add only the new blocks.

### 4.4 New RPC: `public.member_follows(...)`

```sql
create or replace function public.member_follows(
  p_member   uuid,
  p_list     text,
  p_before   timestamptz default null,
  p_before_id uuid default null,
  p_limit    integer default 30
) returns jsonb
```

- **Grants:** security definer, `set search_path = pg_catalog, public, private`; revoke from public/anon, grant execute to authenticated; revoke on any internal helper from all API roles. Refuses `not_signed_in` (42501) with no `auth.uid()`. `people_list_invalid` (22023) if `p_list` not `'following'` or `'followers'`. (Mirror `my_people_page`'s contract and error codes.)
- **Gate:** if `private.visible(caller, p_member)` is not true OR `(private.social_of(p_member)).show_follows` is false → return `null`. Unknown/blocked/private-not-followed all return `null`, never an empty list, so outsiders cannot distinguish "none" from "not for you" (empty list is `[]` only when the list is genuinely empty and allowed).
- **Query:** accepted follows of `p_member` only:
  - `following`: rows `where follower_id = p_member and accepted_at is not null`, ordered `accepted_at desc, followee_id desc`, keyset `(accepted_at, followee_id) < (p_before, p_before_id)`, `limit clamp(p_limit,1,50)`.
  - `followers`: rows `where followee_id = p_member and accepted_at is not null`, ordered `accepted_at desc, follower_id desc`, keyset `(accepted_at, follower_id) < ...`.
  - `and not private.blocked_either(caller, other_id)` and `other_id <> p_member` (self-follow impossible by check, kept for clarity). Caller's own id is allowed as a row.
- **Row JSON** (flat card plus relation fields, consistent with `my_people_page`):
  ```jsonc
  {
    "id": "uuid", "name": "Anna", "photo": "avatars/...|null", // private.member_card(caller, other)
    "at": "2026-12-01T10:00:00+00:00",                         // accepted_at (keyset)
    "following": true,     // caller follows this row (accepted)
    "requested": false,    // caller has an unaccepted request row to this row (quiet: declined shows as requested to asker)
    "followsYou": false    // this row follows the caller (accepted)
  }
  ```
  All keys always present. Never include `requested_at`/`declined_at` of the row or other members' pending relations. Self row has `following/requested/followsYou` false; client identifies by `row.id === session.member.id`.
- Return raw array (like `my_people_page`); a page shorter than `p_limit` means the end. Limit clamped 1..50 (default 30) to match People.
- Optional internal helper to share the predicate/count with `member_profile` (e.g. `private.member_follow_counts(caller, owner)`), revoked from API roles. If SQL duplication is simpler, keep the exact same WHERE in both and pin equality in pgTAP (counts equal list length once fully paged for small fixtures).
- **Indexes:** add (in the same migration or a paired one):
  ```sql
  create index if not exists follows_follower_accepted
    on public.follows (follower_id, accepted_at desc, followee_id desc)
    where accepted_at is not null;
  ```
  Existing `follows_followee_accepted` already covers the followers side. Both are additive; counts use them.

### 4.5 New RPC: `public.member_reading_log(...)`

```sql
create or replace function public.member_reading_log(
  p_member uuid,
  p_days   integer default 7,
  p_limit  integer default 60
) returns jsonb
```

- **Grants/refusals:** same security definer pattern; `not_signed_in` (42501); revoke public/anon, grant authenticated. No list argument (no invalid-list refusal).
- **Gate:** `private.visible(caller, p_member)` true AND `(private.social_of(p_member)).show_progress` true, else `null`.
- **Window:** `v_days = least(greatest(coalesce(p_days, 7), 1), 30)`; `v_limit = least(greatest(coalesce(p_limit, 60), 1), 100)`; `d.day >= current_date - v_days` (the day stored is the friend's local calendar day sent at write time; a ±1-day difference from the caller's calendar is acceptable for "last N days"; document this and let the client label days by the day string). Rows older than the window and hidden entries excluded. Order `d.day desc, d.session_id desc` (newest day first; deterministic within a day); `limit v_limit` (bounded; if exceeded, newest rows win; v1 has no paging for the log, acceptable because the UI shows 3 days by default and 7 at most).
- **Per-session switches:** join `reading_progress_days d → reading_sessions s → library_entries e → public.books b` and include only `e.member_id = p_member and not e.hidden` and:
  ```sql
  (s.outcome is null and v_s.show_reading)
  or (s.outcome = 'finished' and v_s.show_finished)
  or (s.outcome = 'abandoned' and v_s.show_abandoned)
  ```
  (`v_s` from `private.social_of(p_member)`; `show_progress` already checked above.)
- **Row JSON** (one row per progress day per read; client groups by day and applies the existing pure `dayFromRow`/`amountOf` rules):
  ```jsonc
  {
    "day": "2026-12-30",
    "book": { /* private.social_book_json(b), incl. manual */ },
    "startPage": 100, "startPercent": null,
    "endPage": 124,   "endPercent": null,
    "total": 300,      // coalesce(e.page_count_override, b.page_count), null when none
    "finished": true   // session outcome is 'finished' (false for open/DNF rows)
  }
  ```
  All keys always present. Do **not** return `session_id`, `entry_id`, the `outcome` string (the row is already filtered by its switch), `progress_updated_at` or hidden fields. Manual Books are allowed to appear as activity (they are the friend's own edition; the client opens nothing for them via `FriendsMemberBookLink`, matching the rest of the friend page). A book whose catalogue check failed is still represented by `social_book_json` as today; no new risk.
  **Finished reads on their finish day (migration `20270101110000_member_reading_log_finished.sql`):** finishing writes no `reading_progress_days` row, so a finished session (`outcome = 'finished'`, `ended_on` in the same inclusive window) whose `ended_on` has no progress-day row contributes a zero-movement finish-event row on `ended_on` (`startPage = endPage` / `startPercent = endPercent`), using its stored final progress (`progress_page`/`progress_percent`, one kind) else its latest progress day's end, else no end at all. Existing progress days of finished sessions remain, marked `finished: true`; DNF finish days are out of scope. Finish rows count toward `v_limit` and share the order `day desc, session_id desc`; a finished read's progress days stay gated by `show_finished`.
- A refused/failed log request must not break the profile; the client hides the section. The RPC itself is read-only and bounded.

### 4.6 Schema snapshot & grants

- Two or three new migration files under `supabase/migrations/` with timestamps after the latest (`20261227010000_no_default_link_templates.sql` at time of planning), never editing applied migrations. After all migrations are in the tree, run `cd web && pnpm schema:snapshot` and commit the generated `supabase/schema-snapshot/` changes with the migrations. Snapshot regeneration is a **single serialized step** — do not let parallel workers regenerate/commit it independently (see §5).
- Add explicit `revoke all on function ... from public, anon` / `grant execute ... to authenticated` for each new public function; internal helpers stay in `private` revoked from API roles. New `grant select` on `social_settings` is not needed (existing policy `social_settings_select_own` already covers own settings; no new grants on `follows`, `blocks`, `reading_sessions`, `reading_progress_days`, `library_entries`).
- Schema snapshot additions: `social_settings.show_progress`, `social_settings.show_follows`; new functions `public.member_follows`, `public.member_reading_log`; replaced bodies of `private.social_of`, `private.my_social_json`, `public.set_social_sections`, `public.member_profile` (+ internal helper if added); new index `follows_follower_accepted`.
- No destructive change to live tables: adding nullable/defaulted columns is additive metadata; no UPDATE/backfill needed (`DEFAULT` covers existing rows). The migration must say in its header/PR body that it only adds columns/functions/indexes and touches no existing row values. `private.social_of`'s row constructor MUST be updated or every call after the migration fails — pgTAP catches it for members with and without a settings row.

### 4.7 Legal/privacy notice and docs

- `web/app/legal/privacy.ts` (EN + DE) must change with the feature (version date bump, per `docs/legal-checklist.md`):
  - **"Your reading data"**: progress is no longer shared only as a buddy-read Section; unless the member switches off reading progress, accepted followers (and, on a public account, any signed-in non-blocked member who can see the profile) can see current progress (page/percent and effective page count) and recent progress days (last N days, per Book).
  - **"Friends and account visibility"**: mention follower/following counts and lists (accepted follows only; pending never shown), the new `show_progress` / `show_follows` switches and their defaults (both on, each independently switchable off), and that the existing section switches and hidden Books still apply (including per-session section switches for the log).
  - Legal-basis/consent paragraph: progress and follow-graph sharing are on by default with an explicit off switch/withdrawal; the public-account paragraph acknowledges the follow graph and progress sharing. No new processor or third party.
- Update `docs/parity.md`: *A member's profile* (new sections, copy keys, test IDs, states, flows), *People/Follow requests* (cross-reference graph), *Privacy* (two new switches, new `never` copy), *Follow link* if the private-link page wording needs the graph clarification, and *A member's year in review* stays "no progress there" (state it explicitly).
- `docs/proposals/social.md` / `social-v1-contract.md` stay as historical contracts; the new plan/PR notes that this plan supersedes only the "progress never shown / no directory" lines, and record the new contract in this file (or a short `docs/proposals/social-v3-contract.md` if the coordinator prefers contract-before-code, as previous social releases did). Recommend treating §§4.1–4.5 here as the contract for the workers.

## 5. Implementation slices (for separate workers)

All slices: stay on additive migrations; never edit applied migrations; no full typecheck; targeted checks only (`pnpm test:unit -- <files>`, `pnpm test -- <files>`, `pnpm check:sfc <files>`, targeted Playwright, `pnpm schema:snapshot` only after merged migrations); no production writes; no secrets.

| Slice | Size | Depends on | Goal / likely files | Tests & checks | Acceptance | Risk / rollback |
|---|---|---|---|---|---|---|
| **S0 decisions** | — | owner | Recorded in §6: defaults, audience, log/card details, legal copy, rollout | — | Decisions applied in plan/PR | Done (all recommended defaults applied) |
| **D1 DB settings + profile** | M | S0 | New migration(s): `social_settings.show_progress/show_follows`, update `private.social_of` row constructor + `private.my_social_json` + `set_social_sections` incl. new keys; replay `member_profile` with `sections.progress/follows`, `follows` counts, reading `progress`. pgTAP: `social_settings_test.sql`, `social_readers_test.sql` or new `social_progress_profile_test.sql`. Snapshot at end of DB chain. | pgTAP on throwaway stack; `pnpm schema:snapshot` | Defaults per S0; switches round-trip; progress hidden when off and values correct when on; hidden entries excluded; old closed/visible shapes unchanged; snapshot matches | Risk: `social_of` row arity breaks everything — pgTAP must call both no-row and existing-row paths before merge. Rollback: additive; disable via defaults / restore function bodies in next migration. |
| **D2 DB follow graph** | M | D1 | Migration: `public.member_follows`, optional `private.member_follow_counts` helper, `follows_follower_accepted` index. pgTAP `social_follow_graph_test.sql`: accepted-only, pending/declined, blocks both ways, private gate, self row, pagination keyset, limit clamp, invalid list, unsigned, counts == full list, show_follows off → null. | pgTAP; snapshot regenerated only after D2+D3 are both in tree (serialize) | All pgTAP assertions; no pending/declined leak; no `follows` grants | Additive function/index; drop function in a later migration if needed. |
| **D3 DB reading log** | M | D1 | Migration: `public.member_reading_log`. pgTAP `social_reading_log_test.sql`: gate visible+show_progress, window, per-session section filters, hidden excluded, blocked excluded, manual allowed, row shape/order/limit clamp, no session ids/timestamps leak. | pgTAP; snapshot | pgTAP green; refused calls answer `null` not error (except no sign-in); no raw table grants | Additive function; unused if UI never calls; drop later migration if needed. |
| **F1 Data layer + stores + pure utils** | M | D1 (contract shapes fixed in §4) | `data/socialShapes.ts` (`SOCIAL_SECTIONS` + types for progress/follows/log rows, defaults for missing server keys), `data/social.ts` (`memberFollows`, `memberReadingLog`), `utils/memberProfile.ts` (`memberBlocks` new flags: `progressCards`, `readingLog`, `follows`), new `data/memberProgress.ts` or `utils/memberProgress.ts` (pure grouping/amounts/day labels from log rows, card progress mapping), `stores/memberProfile.ts` (log state/loading/error keyed by member, follow-list pages per list/member/keyset, `loadLog`, `loadFollows`/`loadMoreFollows`, invalidation on relation change/unfollow/block/private close/sign-out; no device persistence), `stores/social.ts` if needed for follow requests refresh. Unit: `web/tests/member-profile.test.ts`, `member-profile-store.test.ts`, new `member-progress.test.ts`; stack: `web/tests/social.test.ts` additions, `social-store.test.ts` if touched. | targeted Vitest unit + stack; no SFC changes yet | Missing old-server fields treated as off; log/list load only when gate allows; no request when switch off; relation change clears graph/log; counts/list agree in fixtures | Medium (store cache invalidation). Rollback: client-only revert; old server tolerated by defaults. |
| **F2 Progress Accordion UI** | M | F1, D1 | New immutable `components/friends/MemberReadingAccordion.vue` (or shared read-only accordion shell; Figma-free visual reference `friends-social-mocks/docs/prototypes/friends-social/?idea=2`): one open jacket + up to 2 spines, 3 books in a row, tap/swipe/keyboard, picker for >3, progress facts/percent/Started/Not-started/The end states, no Update/Finish/Undo/⋯/writes; wire `pages/friends/[member]/index.vue` Currently reading section; keys `member.startedOn`, `member.notStarted`, etc.; `data-testid`s under `member.readingAccordion`; update `docs/parity.md` member reading section. Tests: unit/source contract no write actions, links use `FriendsMemberBookLink`; `pnpm check:sfc`; Playwright relevant spec; i18n translate. | targeted Vitest unit; `check:sfc`; Playwright relevant spec; i18n parity | Accordion visually matches Home's 3-book row at 390/360 px; no actions; `show_progress` off → covers unchanged; manual cover opens nothing; progress percent/page/total/end fallbacks match `useProgressText`; keyboard/reduced-motion/a11y | Low-medium (new read-only component; Home untouched; 3D/Regal excluded). Rollback: hide via wiring; data additive. |
| **F3 Reading-log Days UI** | M | F1, D3 | New `components/friends/MemberReadingDays.vue` (+ pure grouping/selection helpers in `data/memberProgress.ts`/`utils/memberProgress.ts`) implementing the frozen Astra mock variant Days exactly (`friends-social-mocks/.../index.html?log=2`, `friends-log-2-days.png`): 7-date week shelf with mini cover stacks, quiet days, tap date → one date detail (heading, per-book rows, amounts/end, corrections negative, finished/DNF allowed), read-only Book links; wire log section into `pages/friends/[member]/index.vue` and store load after profile; keys `member.logTitle`, etc.; `data-testid`s under `member.log`; update `docs/parity.md`. Tests: pure grouping/selection/amount/fallback unit (`member-reading-log.test.ts` or extend `member-progress.test.ts`); source check no editing controls; `pnpm check:sfc`; Playwright e2e log flow incl. quiet day, correction, multiple books, finished/DNF, keyboard/day selection; i18n translate. | targeted unit; `check:sfc`; Playwright relevant spec; i18n parity | Matches frozen mock visually at 390/360/320 px; all 7 dates visible; selecting each shows correct date detail; no rows/off/refused → absent; quiet day state; no editing controls; links via `FriendsMemberBookLink`; a11y names/selection; reduced motion | Low-medium (new component; DB RPC additive). Rollback: hide via wiring; RPC unused. |
| **F4 Follow graph UI** | M | F1, D2 | `MemberHero.vue` counts row (buttons/static), new `components/friends/MemberFollowsSheet.vue` (UiSheet, rows, follow/requested, `MemberSheet` ⋯ reuse, pagination, self row, empty/loading/error/offline), page wiring + sheet close on navigate; reuse `FriendsAvatar`; keys `member.followingCount`, `member.followersCount`, `member.followList.*`; `docs/parity.md` member profile + people cross-ref. Tests: pure row-face util (extend `utils/people.ts`) `web/tests/people.test.ts`/new; e2e `friends.spec.ts` or new `friends-follows.spec.ts` (counts → sheet, pending absent, block row absent, follow from list, navigation, self); a11y scan add sheet/profile (`web/e2e/a11y.spec.ts` if covering social screens). | targeted unit; `check:sfc`; Playwright; axe/a11y spec | Counts from profile; no row when switch off/old server; sheet pages 30; private target only for accepted followers; offline says so and disables writes; focus returns to count on close | Medium (UI + list state, nested MemberSheet). Rollback: hide counts/sheet via wiring; RPC unused. |
| **F5 Privacy copy, legal, parity, cross-cutting e2e** | S | F2, F3, F4 | `PrivacySheet` copy/order + `privacy.never`; `web/app/legal/privacy.ts` EN+DE + version date; `docs/parity.md` final pass; `docs/legal-checklist.md` if required; consolidate e2e fixtures/helpers; final i18n translate + `.i18n-kit.lock.json`; check `README.md` (probably no change; no new service). | targeted unit/i18n parity; relevant e2e incl. `a11y.spec.ts`; `check:sfc`; snapshot already from DB | Copy tells the truth for both switches/defaults; legal EN/DE updated together; translation parity test green; parity entries complete | Low; docs/copy only. |

**Parallelisation and sequencing:**
- **Serialise the DB chain D1 → D2 → D3 in one worker** (or two workers where D2/D3 run sequentially in the same worktree). `supabase/schema-snapshot/` is generated whole; parallel branches regenerating it will conflict. If D2 and D3 are split across workers, have both only add migration files/tests and leave snapshot regeneration to a small final DB/integration step after both merge.
- After D1 (or once §4 shapes are frozen and guarded by tests), **F1** starts; F2/F3/F4 can then be built in parallel as separate components + separate test files. **Shared hotspots** (`pages/friends/[member]/index.vue`, `web/i18n/locales/en.json` + `de.json` + `.i18n-kit.lock.json`, `docs/parity.md`) should be integrated serially (recommended order F4 → F2 → F3, or one integration worker rebasing each slice) to avoid merge conflicts. Each slice runs `pnpm i18n:translate` only when adding keys and commits both locales.
- S0 (decisions) precedes D1 because defaults and legal copy depend on it; everything else can be prepared in parallel with S0 using placeholder defaults if necessary, then flipped before merge.
- No helper workers inside a worker unless the coordinator explicitly asks (per global rules); each slice is one supervised worker.

**Rollback posture:** Database changes are additive columns/functions/indexes; no existing row values change except logical defaults read by `private.social_of`. Reverting behaviour = flipping defaults off (new migration) or reverting client wiring; functions can be dropped by a later migration. Client tolerates missing new keys (`sections.progress === true`, `follows` absent → no row) so a web rollback with the new server is safe; deploy DB before web so new clients replace old function bodies.

## 6. Decisions applied (owner + recommendations)

All earlier open items are settled; recommended defaults applied unless the owner overrode them.

1. **Reading progress default (`show_progress`): ON.** Owner decision: current production accounts are all public; friends should see progress without visiting settings. New column default `true`, existing rows become `true`, `social_of` default `true`. Every member has an explicit off switch in Privacy; private accounts still show nothing inside to non-followers.
2. **Follow graph default (`show_follows`): ON.** Off switch added in Privacy; private accounts expose it only to accepted followers.
3. **Audience on a public account:** any signed-in non-blocked member who can open the profile, same as the other profile sections; on a private account only accepted followers. Applies to both progress and follow graph.
4. **Private-account rows inside a public follow list:** shown as normal cards via `private.member_card` (name; photo only if caller may see it). Counts and lists use the same accepted/visible predicate.
5. **Read-only progress Accordion (owner decided after mock):** immutable preview of Home's Accordion shelf with **3 books in one row** (one open jacket + 2 spines; picker for >3); selected book shows exact page + total + percent and Home's "The end."/percent-only/"Not started yet" fallbacks, spines show title + percent; Started date; no Update/Finish/Undo/⋯/writes; cover/title links via `FriendsMemberBookLink`; no Gallery/Depth switch, no device layout preference. New `MemberReadingAccordion.vue` on shared primitives/Home Accordion classes (or shared read-only shell), keeping editable `Card.vue`/`ReadingGallery.vue`/Home untouched. Followers sheet mock (bottom sheet with rows/Follow/⋯) is approved as mocked.
6. **Reading log window/UI (owner chose mock Days variant 2):** last 7 days from one `member_reading_log` call (max 60 rows), compact seven-date week shelf with miniature cover stacks (quiet days shown), tap a date to show that date’s detail one at a time; no expand/collapse or Show-all; profile only; absent when empty/switch off; implement exactly the frozen Astra mock (`?log=2`, `friends-log-2-days.png`).
7. **Finished/DNF progress days:** included when `show_finished`/`show_abandoned` is on (and `show_progress` on); open reads follow `show_reading`; hidden Books excluded. Negative movements show as negative amounts like the owner's own log.
8. **Follow-list row actions:** Follow/Requested button plus ⋯ existing `MemberSheet` actions (Unfollow / Remove as follower / Block); self row marked "You", non-link; accepted follows only; pending/declined never shown; blocks excluded both ways.
9. **Scope:** member profile `/friends/[member]` only; no changes to own People page, own Profile, year page, feed, Book readers, likes lists or public reading page.
10. **Rollout:** ship to all members in the normal web release once tests/docs are green (no extra owner-only gate; additive DB/client changes and switches allow rollback). Deploy DB before web; snapshot regenerated with the migration chain.
11. **Legal/privacy docs:** update EN+DE privacy notice/checklist for on-by-default progress sharing and follow-graph lists with clear off switches; update `privacy.never` and `docs/parity.md`; no new third-party processor.
