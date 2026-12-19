# Settings organization on the Profile — assessment and two clickable mocks

Date: 2026-12-18. Status: assessment and design mocks only; no app code changed. Mocks:
[`docs/prototypes/settings-organize/index.html`](../prototypes/settings-organize/index.html) links
[A](../prototypes/settings-organize/a.html) and [B](../prototypes/settings-organize/b.html) — static HTML + vanilla JS, phone-width, both screens clickable and
back to the Profile.

Short answer: **B (gear → one Settings page) is the better fit** — it shortens the Profile the
most, makes Settings findable from anywhere on the Profile with one tap, and puts every setting
on one screen with no hidden second door. The cost is a slightly larger implementation and
moving the Friends and Share sections too, which is the one thing the owner should confirm
(§5). If the owner wants the settings to stay on the Profile, A is the cheaper, incremental
version and the trade-offs are in §3.

## 1. What is there now

The Profile (`web/app/pages/profile/index.vue`) is a pushed screen in the tab layout: hero, year
pills, figures, chart, reading days, ratings, shelf, genres, records, authors, reviews, years in
review, then the settings area at the bottom — `ProfileFriends` (Friends), `ProfileSharing`
(Share), `ProfileAccount` (Account, one `UiRowGroup`), `ProfileContactRow` (Contact, plus the
owner's Feedback), and `ProfileLegal` (Privacy · Imprint). `ProfileAccount` is the block with one
flat 16-row `UiRowGroup` (17 rows once the Edit book row lands) and the email on its eyebrow line.

The rows, in the order they render:

| Section | Row | What it does | Who | Where it lives now | Rough frequency |
|---|---|---|---|---|---|
| Friends | Your friends | Opens the Friends feed | all | row → `/friends` (`components/profile/Friends.vue`) | often |
| Friends | People | Opens People; shows waiting follow requests when any | all | row → `/friends/people` | sometimes |
| Friends | Your follow link | Opens the follow-link sheet (share, copy, new link) | all | row → `FriendsLinkSheet` | once, then rarely |
| Friends | Privacy | Opens the privacy sheet; value Private / Public | all | row → `FriendsPrivacySheet` | once, rarely |
| Share | Reading page | Opens the reading-page sheet (on/off, link, sections); value On / Off | all | row → `SharingSheet` (`Sharing.vue`) | once, occasionally |
| Account | Photo | Opens the Move and scale photo sheet (the hero avatar opens it too) | all | row button → `ProfilePhoto` sheet | once, replace occasionally |
| Account | Name | Opens the name sheet (the hero name opens it too) | all | row button → `ShellNameSheet` | once, occasionally |
| Account | Book links | Her own label/address templates on Book pages; value count / None | all | row button → `LinksSheet` (`links.row`) | once (setup), rarely |
| Account | Profile links | Her profiles elsewhere (Goodreads, Reado and so on) + visibility; value count / None | all | row button → `SocialLinksSheet` (`socialLinks.row`) | once, rarely |
| Account | Errors | Owner error log, with new-in-24h badge | **owner** | row → `/profile/errors` | often for owner |
| Account | Waitlist | Invite-request list; value waiting count | **owner** | row → `/profile/waitlist` | occasionally for owner |
| Account | Dark mode | Switch light/dark (theme store) | all | `UiSwitchRow` (no sheet) | occasionally |
| Account | Language | Segmented English / Deutsch (locale store) | all | row with `UiSegmented` (no sheet) | once |
| Account | Glass | Segmented Strong / Medium / Off for glass chrome | **owner** | row with `UiSegmented` (no sheet) | occasionally for owner |
| Account | Ebooks | Opens the Ebooks on this device page; value linked count or needs you | all, where `ebooks.supported` | row → `/ebooks` | occasionally |
| Account | Import books | Opens the import page (Goodreads / Hardcover) | all | row → `/import` | once (or at onboarding) |
| Account | Install app | Asks the browser to install the app (Android Chrome, once offered) | all, where `installApp.canInstall` | row button → `installApp.install()` | once |
| Account | Check for new version | Checks now, installs a waiting worker; result line under the group | all | row button → `appUpdate.check` + status line | rarely |
| Account | Edit book | Owner-only row being built on another branch (not on main) | **owner** | row → Edit book page (in flight) | occasionally for owner |
| Account | Friends tab | Switches the Friends tab in the tab bar on/off (middleware) | all | `UiSwitchRow` (no sheet) | once, occasionally |
| Account | Sign out | Signs out; asks Sync first when writes are waiting | all | row button → `UiConfirm` | rarely |
| Account | Delete account | Deletes the account after a confirm; disabled offline | all | row button → `UiConfirm` | once |
| Contact | Contact | Opens the Contact sheet (bug, feature, other) | all | row button → `ContactSheet` | rarely |
| Contact | Feedback | Owner inbox of Contact messages; value open count | **owner** | row → `/profile/feedback` | occasionally for owner |

24 row types today including the in-flight Edit book row: 19 for everyone (Ebooks and Install app
only where supported/offered) and 5 owner-only (Errors, Waitlist, Glass, Feedback, Edit book).
Two things under the rows are not rows: the quiet `Version x.y.z · What's new` line (opens the
What's new sheet) and the legal line `Privacy · Imprint` (open to everyone, not a setting).

Note the code order inside `Account.vue` is Photo, Name, Book links, Profile links, Errors,
Waitlist, Dark mode, Language, Glass, Ebooks, Import books, Install app, Check for new version,
Friends tab, Sign out, Delete account — the summary in the brief put Name before Links; the file
is the source of truth.

## 2. The two ideas, as mocked

**[Idea A — grouped settings on the Profile + an Advanced page](../prototypes/settings-organize/a.html).** The Profile keeps the
settings at the bottom, regrouped into eyebrow sections in the order **Account · Reading ·
Friends · Share · Owner**, then the `Advanced` row (a pushed page), Sign out / Delete account, the
version line, Contact, legal. Account holds Photo, Name, Dark mode, Language; Reading holds
Ebooks, Import books, Edit book (owner); Friends holds the four Friends rows; Share holds Reading
page; Owner holds Errors, Waitlist, Feedback. **Advanced** holds Glass (owner), Book links,
Profile links, Check for new version and the Friends tab switch. Both screens are the app's
pushed-page shape (round back, large title, groups); Back returns to the Profile. The interpretation
of the owner's candidate list "profile links, book/social links" is that **both link rows** (Book
links and Profile links) go to Advanced; either is rare, both are setup-like. The mock marks
owner-only rows with an `owner` badge and the in-flight Edit book row with `owner · in flight`;
those badges are mock annotations, not app UI.

**[Idea B — gear icon → one Settings page](../prototypes/settings-organize/b.html).** The Profile's top bar gains a gear round
button at the top right (the `UiTopBar` trailing slot already exists). The settings rows leave the
Profile's bottom entirely: after the reading sections the Profile ends with legal. One pushed
**Settings** page holds one list, grouped with eyebrows: **Friends** (Your friends, People, Your
follow link, Privacy, Friends tab), **Share** (Reading page, Book links, Profile links), **Account**
(Photo, Name, Dark mode, Language, Ebooks, Import books, Edit book, Install app, Check for new
version, Contact), **Owner** (Errors, Waitlist, Feedback, Glass), then Sign out / Delete account
and the version line. No Advanced screen. The gear opens Settings, Back returns to the Profile.
The owner grouping hint "friends, share, account, then advanced-ish things" is read as moving the
existing Friends and Share sections too; if only the Account block moves, see §5 Q1.

Both mocks reuse the app's tokens (`tokens.css` copied from `tokens.generated.css`), row metrics
and components' look (`base.css` approximates `UiTopBar`, `UiRowGroup`/`UiRow`, `UiSwitchRow`,
`UiSegmented`, the Profile hero, figures, pills, chart, icons and tab bar). The reading sections
above the settings are abbreviated in both; they are unchanged. The mocks do not work around the
Profile's scroll-restoration bug being fixed elsewhere.

## 3. A vs B

| | A — grouped on Profile + Advanced | B — gear → Settings page |
|---|---|---|
| **Discoverability** | Better than today: eyebrows name the groups. But the settings are still at the bottom of a long Profile (far below the fold), and five settings (both link editors, Glass, check for new version, Friends tab) are one screen deeper behind `Advanced`. | Strongest: a gear in the pinned top bar is the standard "settings" affordance and is reachable without scrolling; the Settings page is one named screen with every group visible. Nothing is hidden behind a second screen. |
| **One-tap access to frequent actions** | For someone already at the bottom of the Profile, frequent rows (People, Dark mode, Reading page) are zero extra taps. From the top of the Profile, any Row is scroll + one tap; Advanced adds a tap. | Gear + row = two taps to any setting from anywhere on the Profile, no scroll; the back control returns. For frequent rows (People / Your friends if they move) this adds one tap compared with having them inline on the Profile. |
| **Profile length and scroll** | Shorter by only four rows: Book links, Profile links, Glass, Check for new version and Friends tab collapse into the one Advanced row; the reading sections, Friends, Share, Account, Contact and the owner rows stay. The bottom of the Profile stays heavy. | Shorter by about twenty rows: the whole settings tail (Friends, Share, Account, Contact) leaves; the Profile becomes reading-only. Returning from Settings should land at the Profile's previous scroll position once the scroll-restoration fix elsewhere lands; nothing in either mock works around that bug. |
| **Where owner-only rows belong** | Split: Errors, Waitlist and Feedback sit in the **Owner** group on the Profile; Glass sits alone in **Advanced**; Edit book sits in **Reading**. The owner has to remember owner rows live in three places (Profile Owner, Advanced, Reading). For everyone else all three groups vanish (Owner renders only when it has rows). | Mostly together: Errors, Waitlist, Feedback and Glass are in the **Owner** group at the end of Settings; Edit book sits in **Account** (where the other book-facing rows are). For everyone else the Owner group is omitted. One place to look, plus one exception that reads naturally next to Ebooks/Import. |
| **Navigation and motion conventions** | Both screens are ordinary pushed pages (`layout: 'tabs'`, `pushed: true`, `UiTopBar` round back, large title, `px-screen pt-lg` content, tab bar stays) — the same pattern as Ebooks, Import, Errors, Waitlist. The Advanced row is an ordinary row-to-route. No new motion needed; the Profile's own push/back transition is unchanged. | Same pushed-page conventions for Settings; the only new affordance is a `UiRoundButton` with the gear icon in `UiTopBar`'s existing `trailing` slot. Push and Back follow the existing push patterns (`docs/MOTION.md`); nothing custom, no sheet needed. The tab bar stays. |
| **Accessibility** | Rows keep 48 px height and 44 px targets; group eyebrows are real headings (`h2`). But the long Profile stays one very tall page with many `h2` sections, and five settings sit a navigation level deeper for every member (screen-reader and switch users included) with no indication on the Advanced row what it holds. Glass/language segmented controls remain radiogroups. | Better landmark structure: a single Settings screen with one `h1` and clear `h2` groups, shallower navigation (gear → row), no hidden second door. The gear is icon-only, so it must carry an accessible name (`aria-label="Settings"`, mock does this) and keeps the 44 px target. Rows, switches and radiogroups are unchanged. Back restores the Profile's scroll once the fix lands. |
| **Implementation cost** | Lower: split `Account.vue`'s single `UiRowGroup` into sections (or small group components), add one pushed route for Advanced (5 rows; stores glass, appUpdate, friendsTab, linkTemplates, profileLinks), keep all other rows and components on the Profile. Existing Profile testids survive except the moved rows. | Higher: new pushed Settings route holding all groups; Friends, Share, Account and Contact markup/components move off `profile/index.vue` onto it; Profile drops those components; new gear button in the top bar; the moved stores load on /profile/settings; e2e selectors for the moved rows must be updated (not weakened). Still no DB, migration, dependency or API change, and both ideas reuse the existing row components and sheets. |

Cost in detail: both are front-end only and both add one pushed page. A moves five rows off the
Profile group; B moves essentially the whole settings tail (`ProfileFriends`, `ProfileSharing`,
`ProfileAccount`, `ProfileContactRow`) plus the version line into a new page and removes them from
the Profile. The sheets (Photo, Name, Book links, Profile links, follow link, privacy, reading
page, Contact) already live in `components/profile/*` / `components/friends/*` and are reused
as-is in either layout; no sheet changes. No store or API changes.

## 4. Recommendation

**Ship B (gear → Settings page), mocked with all groups on one Settings page.** It wins on the
two things that hurt today — the Profile is very long and the settings are buried at its bottom —
and it adds no second settings screen for the owner or anyone else to remember. A gear in the
pinned top bar is the platform's own setting affordance and fits the existing `UiTopBar` slot; the
Settings page reuses the pushed-page pattern of Ebooks/Import and the existing row components.

Trade-off stated plainly: B costs more to implement (the Friends, Share, Account and Contact
sections move to a new route, and their tests move with them), it removes the settings rows from
the Profile where a returning member may look for them, and it adds one tap for the social rows
(Your friends / People) if those move into Settings. If the owner wants to keep Friends and Share
as Profile content, the fallback is a **B-hybrid**: gear → Settings holding only the Account,
Owner and Contact rows, with Friends and Share left on the Profile above where Account was; that
keeps the discoverability and most of the Profile shortening with less movement. If the owner
wants the settings to stay on the Profile, **A** is the right shape, but its Advanced screen
should be reconsidered for the Friends tab toggle and Glass, which are easier to find in their
natural groups (Friends / Account) than behind a generic "Advanced" label.

## 5. Open questions for the owner

1. **Scope of Settings in B.** Do the existing Profile sections **Friends** (Your friends, People,
   follow link, Privacy) and **Share** (Reading page) move into Settings, as the mocks assume from
   the "friends, share, account" ordering hint? Or does "friends" mean only the Friends tab
   switch, with the Friends/Share sections staying on the Profile? Moving "Your friends" and
   "People" adds a tap for social actions that are not strictly settings.
2. **"Profile links, book/social links" in A.** The mocks assume both link rows (Book links and
   Profile links/Your profiles elsewhere) move to Advanced. Confirm both, or keep one on the
   Profile.
3. **Owner-only rows as a group.** Should Glass and Edit book join one **Owner** group with
   Errors, Waitlist and Feedback (rather than Glass in Advanced / Account and Edit book in
   Reading / Account)? The mocks currently keep Glass with Appearance/Owner and Edit book near
   Ebooks/Import because of what they edit.
4. **Edit book is in flight.** Its placement (and whether it lands before or after this
   reorganisation) should be settled on the same branch that adds it; the mocks show it with the
   owner badge only as a placeholder.
5. **Version / What's new line.** In B the mocks move `Version x.y.z · What's new` to the bottom
   of Settings with the rows. Does it move, or stay as a quiet footer on the Profile?
6. **Contact and Feedback.** B's mocks move Contact (and the owner's Feedback row) into Settings
   (Feedback in the Owner group, Contact at the end of Account); A keeps Contact as the quiet
   row under the groups. Confirm the preferred home.
7. **Sign out / Delete account.** Both mocks keep them as their own group at the end of the list,
   unchanged behind the existing confirms; is a separate destructive area wanted instead?
8. **Gear availability.** Only the Profile's top bar in the mock. Should the same Settings page
   also be reachable from the avatar menu (or other screens) later? Not in this scope.

## What was checked

`web/app/components/profile/Account.vue`, `profile/Friends.vue`, `profile/Sharing.vue`,
`profile/ContactRow.vue`, `profile/Legal.vue`, `profile/Language.vue`, `profile/LinksSheet.vue`,
`profile/SocialLinksSheet.vue`, `pages/profile/index.vue`, `stores/glass.ts` by reference,
`utils/friendsTab.ts`, the `@fabkho/ui` `Row`, `RowGroup`, `SwitchRow`, `Switch`, `Segmented`,
`TopBar`, `RoundButton` and `Icon` components, `docs/DESIGN.md` (rows, eyebrows, Profile, tab
bar, pushed screens), `docs/MOTION.md` (push patterns), `web/app/assets/css/main.css`,
`tokens.generated.css`, and the mock conventions in `docs/prototypes/book-detail/` and
`docs/proposals/social/mock.html`. Mocks smoke-tested locally with Playwright (hash routing, gear
and Advanced navigation, Back, switches, segmented choices, update status, no console errors); no
app tests or typecheck were run because no app code changed.
