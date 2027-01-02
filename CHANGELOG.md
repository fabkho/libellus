# Changelog

## [1.89.2](https://github.com/fabkho/libellus/compare/v1.89.1...v1.89.2) (2027-01-02)


### Fixes

* **e2e:** take the 3D reel front Book with Enter after a missed tap ([#960](https://github.com/fabkho/libellus/issues/960)) ([ec30421](https://github.com/fabkho/libellus/commit/ec304216e96e254369bbd5b4d8e3d2ef97a156a1))

## [1.89.1](https://github.com/fabkho/libellus/compare/v1.89.0...v1.89.1) (2027-01-02)


### Fixes

* **Collections Undo after the Book sheet:** Removing a Book from a Collection via its Book sheet now keeps the Undo message for the full 5 seconds once you return to the Collection (it pauses while a sheet covers it). Book-link new-tab behaviour and the buddy-read setup flow from direct Book links were hardened and their checks stabilized. ([#957](https://github.com/fabkho/libellus/issues/957)) ([df20046](https://github.com/fabkho/libellus/commit/df2004623846d74e8196ac37c308a7811bcdb86a))

## [1.89.0](https://github.com/fabkho/libellus/compare/v1.88.1...v1.89.0) (2027-01-02)


### Features

* **Every Book opens in the Book sheet:** the old standalone Book page and the owner-only “Open books” switch in Customization are gone. Every signed-in Book tap now opens the sheet on every screen width; direct links and bookmarks to `/book/<key>` (including `?with=`) open the Book sheet over Home or the safe page you came from, with working Back/reload, a friendly notice for unknown Books and a Retry if the sheet cannot load. Books opened from your shelf and friends’ shelves join the same sheet; public reading-page cards stay unchanged. ([#955](https://github.com/fabkho/libellus/issues/955)) ([2177314](https://github.com/fabkho/libellus/commit/217731420e238737017518e8f6b9694f753fd69b))

## [1.88.1](https://github.com/fabkho/libellus/compare/v1.88.0...v1.88.1) (2027-01-02)


### Fixes

* **Library toolbar:** On 341–380 px phones the Filter & sort button now has a little extra clearance so long German tab labels never touch it (the 320 px rule is unchanged); tab-bar flow checks were stabilized. ([#953](https://github.com/fabkho/libellus/issues/953)) ([b7fb39a](https://github.com/fabkho/libellus/commit/b7fb39afef5140563f5e9599f6c21bec8c1687aa))

## [1.88.0](https://github.com/fabkho/libellus/compare/v1.87.0...v1.88.0) (2027-01-02)


### Features

* **Library refinement:** the Status tabs are now left-spaced and stay pinned while scrolling, with one quiet inline-sliders Filter & sort button at the right (active ink + count when filters/sort differ). Filter and Sort now live in one Friends-style sheet with Sort-by pills, a sticky summary and a pinned Apply footer (close discards); active filter chips animate underneath. Currently reading cards are compact to match Home's height, and the old “x books” row is gone.
* **Sheets unified:** all bottom sheets now share the same opinionated card structure as the Following/Followers sheet — left title at the top, an optional subtitle, a round ✕ at the top right, and real Save/Apply/Add actions kept as text buttons before the ✕. Close-only Done/Cancel buttons were removed, the buddy-read wizard keeps its Back step button, nested sheets close correctly (Escape closes only the top sheet and focus returns), and the Book sheet keeps its special glass header. Existing sheet behaviors, offline/error handling and app-specific copy stay intact.

## [1.87.0](https://github.com/fabkho/libellus/compare/v1.86.3...v1.87.0) (2027-01-01)


### Features

* **Finish reading:** the Finish sheet now asks you to slide to finish instead of tapping a button — a spinner while it saves, a done pill on success, and a shake/spring back with the error and retry on failure; the old spark burst is gone.
* **Library:** rows now enter, leave and press with the same soft motion as a Collection; Filter and Sort moved into icon-only round buttons in the tab row (with an active filter count badge), and the “x books” count label was removed.
* **Tab bar:** while a Book sheet is open the navigation tab bar smoothly shrinks to 0.84× (smaller width, height and icons) and grows back to full size when the sheet closes; Reduce Motion switches instantly.
* **Book sheet swiping:** swiping between currently-reading Books no longer flashes the cover, genre chip or reading card for a frame on Android Chrome; first-open and single-glow behavior stay intact.

## [1.86.3](https://github.com/fabkho/libellus/compare/v1.86.2...v1.86.3) (2027-01-01)


### Fixes

* **share:** confirm screen width and layout (max-w-sm is 8px in this theme) ([#938](https://github.com/fabkho/libellus/issues/938)) ([d5b65f2](https://github.com/fabkho/libellus/commit/d5b65f2969ce053e3aaf7476f0b53a51a68f3117))

## [1.86.2](https://github.com/fabkho/libellus/compare/v1.86.1...v1.86.2) (2027-01-01)


### Fixes

* **book-sheet:** Swiping between currently-reading books on the Book sheet no longer flashes a brief doubled shadow/glow behind the cover after the swipe; only one glow is painted during the handoff.

## [1.86.1](https://github.com/fabkho/libellus/compare/v1.85.1...v1.86.1) (2027-01-01)

First production release of the 1.86.0 changes: the 1.86.0 build's release verification hit a CI timing issue and did not deploy; this patch fixes that verification and deploys the full release (plus the EPUB sharing preview and linked-Book landing below).

### Features

* **collections:** Collections got a full round of improvements: swipe a book left to reveal a red Remove drawer (trash icon + label) or swipe further to remove it, with a 5-second Undo toast above the tab bar that restores the book to its exact place; choose a custom cover image for a Collection with a 2:3 crop, shown across the Collections list, Library row, picker and Collection page, with mosaic fallback; a top-bar sort button beside +, animated row entrance/add/remove motion, inset empty states, and a matching New collection box.
* **friends:** The heart on the friends timeline is now an animated heart button with the like count and pop/roll motion; liking, unliking, offline and error behavior stay the same.
* **notifications:** The Notifications "This device" control is now an animated bell toggle with off/on labels, ring and waves; turning notifications on/off, busy and offline states stay the same.
* **ebooks:** Sharing an EPUB now previews what it will link to in your Library before you add it ("Links to …", "already has an ebook", "could be one of … books", "not in your Library yet", or cannot read); adding a single linked EPUB opens its Book page directly instead of the Ebooks list (from the share sheet and Android's Open with BetterReads).
* **ui:** Checkboxes and buddy-read invite checklists use the new spring checkbox animation; tapping row text toggles, checked visuals survive filtering, and disabled rows dim once.


### Fixes

* **collections:** Dragging a row now reaches the last position reliably and stays accurate while the page auto-scrolls.
* **dev:** Phone previews over local HTTP no longer fail with `crypto.randomUUID is not a function`.
* **release:** Stabilized the Collection list-motion verification on CI (no member-facing change).

## [1.86.0](https://github.com/fabkho/libellus/compare/v1.85.1...v1.86.0) (2027-01-01)


### Features

* **collections:** Collections got a full round of improvements: swipe a book left to reveal a red Remove drawer (trash icon + label) or swipe further to remove it, with a 5-second Undo toast above the tab bar that restores the book to its exact place; choose a custom cover image for a Collection with a 2:3 crop, shown across the Collections list, Library row, picker and Collection page, with mosaic fallback; a top-bar sort button beside +, animated row entrance/add/remove motion, inset empty states, and a matching New collection box.
* **friends:** The heart on the friends timeline is now an animated heart button with the like count and pop/roll motion; liking, unliking, offline and error behavior stay the same.
* **notifications:** The Notifications "This device" control is now an animated bell toggle with off/on labels, ring and waves; turning notifications on/off, busy and offline states stay the same.
* **ui:** Checkboxes and buddy-read invite checklists use the new spring checkbox animation; tapping row text toggles, checked visuals survive filtering, and disabled rows dim once.


### Fixes

* **collections:** Dragging a row now reaches the last position reliably and stays accurate while the page auto-scrolls.
* **dev:** Phone previews over local HTTP no longer fail with `crypto.randomUUID is not a function`.

## [1.85.1](https://github.com/fabkho/libellus/compare/v1.85.0...v1.85.1) (2027-01-01)


### Fixes

* **book-sheet:** Closing a book sheet now returns to the cover you tapped only when that exact cover is still visible on the page behind it. If you navigated away, opened Search, paged to another book, or the cover is hidden, covered or offscreen, the sheet slides down normally instead of flying to a stale or wrong cover.

## [1.85.0](https://github.com/fabkho/libellus/compare/v1.84.0...v1.85.0) (2027-01-01)


### Features

* **notifications:** A one-time "Good to know" intro on Home introduces notifications and takes you straight to Settings → Notifications, where you turn them on for this device and choose what you get.
* **library:** When you add a book straight as Finished, you can now enter the page count of your copy right there — no need to edit the reading log afterwards.


### Fixes

* **notifications:** Notifications now show the sender's full display name instead of cutting it off at the first space (e.g. "Mr. …" stays whole).
* **notifications:** On Android, turning on notifications now opens Android's own permission prompt; after one "Don't allow" you can try again, and the Notifications screen no longer flips back to Enable or says blocked after the permission was allowed.
* **notifications:** The enable/disable button on the Notifications screen now fits narrow phones and large text without overflowing.
* **friends:** "Reading this week" now includes books finished that day even when no pages were logged on the finish day.
* **book-sheet:** Opening a book whose cover is not cached yet no longer flickers or jumps, and swiping between books no longer flashes a dark shadow behind the cover.
* **book-sheet:** The Collections row on the book sheet is now tappable anywhere, and the duplicate collection chips underneath are gone.
* **library:** Pinned year headings in Finished now have a soft blur above them so scrolling books no longer show behind the status bar, while the year and count stay below it.

## [1.84.0](https://github.com/fabkho/libellus/compare/v1.83.2...v1.84.0) (2027-01-01)


### Features

* **notifications:** Get push notifications for follow requests and accepted follows, likes on your finished books, replies to your notes, and buddy-read invitations and replies.
* **notifications:** A daily reading-goal reminder at your chosen local time, with quiet hours, and switches for every notification type — everything on by default, each one switchable off in Settings → Notifications.
* **notifications:** Works through Web Push in an installed Home Screen app on iOS and on Android — no extra app needed for the web app; the privacy notice explains what each notification carries.

## [1.83.2](https://github.com/fabkho/libellus/compare/v1.83.1...v1.83.2) (2027-01-01)


### Features

* **friends:** See how far your friends are in the books they are reading, and browse their last seven days in "Reading this week".
* **friends:** Tap following or followers on a friend's page to discover more readers.
* **friends:** New privacy switches for reading progress and follow lists (both on by default — switch either off in Settings → Friends → Privacy), plus a one-time "Good to know" intro on Home introducing the Friends page.

### Fixes

* **book-sheet:** Swiping between books no longer flickers the cover, the bottom fade stays steady while paging, and tall covers display correctly on Home, Library and around the app.
* **catalogue:** Books released as different editions now match in "You both read" — Engine Summer appears for readers who read different editions.
* **reading-log:** Reading log rows with year-bearing dates stay fully readable at large text on narrow phones.

## [1.83.1](https://github.com/fabkho/libellus/compare/v1.83.0...v1.83.1) (2026-12-31)


### Features

* **friends:** See how far your friends are in the books they are reading, and browse their last seven days in "Reading this week".
* **friends:** Tap following or followers on a friend's page to discover more readers.
* **friends:** New privacy switches for reading progress and follow lists (both on by default — switch either off in Settings → Friends → Privacy), plus a one-time "Good to know" intro on Home introducing the Friends page.

### Fixes

* **book-sheet:** Swiping between books no longer flickers the cover, the bottom fade stays steady while paging, and tall covers display correctly on Home, Library and around the app.
* **catalogue:** Books released as different editions now match in "You both read" — Engine Summer appears for readers who read different editions.

## [1.83.0](https://github.com/fabkho/libellus/compare/v1.82.3...v1.83.0) (2026-12-31)


### Features

* **friends:** See how far your friends are in the books they are reading, and browse their last seven days in "Reading this week".
* **friends:** Tap following or followers on a friend's page to discover more readers.
* **friends:** New privacy switches for reading progress and follow lists (both on by default — switch either off in Settings → Friends → Privacy), plus a one-time "Good to know" intro on Home introducing the Friends page.

### Fixes

* **book-sheet:** Swiping between books no longer flickers the cover, the bottom fade stays steady while paging, and tall covers display correctly on Home, Library and around the app.
* **catalogue:** Books released as different editions now match in "You both read" — Engine Summer appears for readers who read different editions.

## [1.82.3](https://github.com/fabkho/libellus/compare/v1.82.2...v1.82.3) (2026-12-31)


### Fixes

* **book-sheet:** keep rest clip on paged bodies and update the veil e2e check ([#878](https://github.com/fabkho/libellus/issues/878)) ([0ce3983](https://github.com/fabkho/libellus/commit/0ce3983437f70e1dc6c9f8be82c14710ba2f1076))

## [1.82.2](https://github.com/fabkho/libellus/compare/v1.82.1...v1.82.2) (2026-12-31)


### Fixes

* **book-sheet:** clear progressive blur falloff for the compact header veil ([#876](https://github.com/fabkho/libellus/issues/876)) ([bc11c7d](https://github.com/fabkho/libellus/commit/bc11c7dc2a09466d3040f2ea83f19da3520d1451))

## [1.82.1](https://github.com/fabkho/libellus/compare/v1.82.0...v1.82.1) (2026-12-31)


### Fixes

* **book-sheet:** cover the safe area above the compact header veil ([#872](https://github.com/fabkho/libellus/issues/872)) ([82ea1f2](https://github.com/fabkho/libellus/commit/82ea1f2b050eced3518e910c02d632bbf039266f))
* **book-sheet:** steady paging hand-offs and Home reading pager context ([#875](https://github.com/fabkho/libellus/issues/875)) ([5afbad4](https://github.com/fabkho/libellus/commit/5afbad4f3cf4c4a44571d5169a2dc8edb4eb102e))
* **reading-log:** restore Add day focus after a removed row's layers leave ([#874](https://github.com/fabkho/libellus/issues/874)) ([df13fb1](https://github.com/fabkho/libellus/commit/df13fb1a3a7eb7e105cbed687f374f95264330ad))

## [1.82.0](https://github.com/fabkho/libellus/compare/v1.81.1...v1.82.0) (2026-12-31)


### Features

* **book-sheet:** show larger covers and keep tabs within reach ([#870](https://github.com/fabkho/libellus/issues/870)) ([c14f38f](https://github.com/fabkho/libellus/commit/c14f38f2957153002d63a9e9fab60cd589c4b3c5))

## [1.81.1](https://github.com/fabkho/libellus/compare/v1.81.0...v1.81.1) (2026-12-31)


### Fixes

* repair release 1.81 user flows and reading-log focus restore ([#868](https://github.com/fabkho/libellus/issues/868)) ([1228e38](https://github.com/fabkho/libellus/commit/1228e380963e3927b1eb177bc7e0c7e661adde03))

## [1.81.0](https://github.com/fabkho/libellus/compare/v1.80.0...v1.81.0) (2026-12-30)


### Features

* **book-sheet:** finish release sheet and add owner page preference ([#860](https://github.com/fabkho/libellus/issues/860)) ([3bc8f4d](https://github.com/fabkho/libellus/commit/3bc8f4d6bffafb58a344f7325973f1ad5705c4db))
* **book-sheet:** owner-gated sheet polish, queued paging and animated incoming previews ([#863](https://github.com/fabkho/libellus/issues/863)) ([4546b59](https://github.com/fabkho/libellus/commit/4546b59c4f0df6bfda7986f7fafc17fbaeba73fc))
* **book-sheet:** swipe between books and grow the sheet from the cover ([#862](https://github.com/fabkho/libellus/issues/862)) ([2bd3bdd](https://github.com/fabkho/libellus/commit/2bd3bdd0810752ce5ca15cf04476e5edac712a79))
* **book:** add Cover light sheet and compact header ([#835](https://github.com/fabkho/libellus/issues/835)) ([fb8a1f3](https://github.com/fabkho/libellus/commit/fb8a1f3c439c1e0ef47844e243854cee7f02bcf9))
* **book:** add live DetailVolume and shelf flight geometry kernel ([#838](https://github.com/fabkho/libellus/issues/838)) ([8bf60a0](https://github.com/fabkho/libellus/commit/8bf60a05711e91bb1dfd1abe3647d835da1c9506))
* **book:** host the detail sheet behind the owner rollout ([#831](https://github.com/fabkho/libellus/issues/831)) ([bd914a2](https://github.com/fabkho/libellus/commit/bd914a2943bf2bf2cc422b149eb25d9cb5e38be7))
* **book:** open discovery and list Books in the detail sheet ([#837](https://github.com/fabkho/libellus/issues/837)) ([74472ca](https://github.com/fabkho/libellus/commit/74472ca1d0aec1d7a4bb46b3c0587595f0a53f60))
* **book:** route core Book entry points through the owner-gated sheet ([#839](https://github.com/fabkho/libellus/issues/839)) ([527c759](https://github.com/fabkho/libellus/commit/527c7593162578214d87fbb934e02d54d51166ff))
* **book:** wire the measured shelf flight into the Book sheet ([#840](https://github.com/fabkho/libellus/issues/840)) ([5b69bda](https://github.com/fabkho/libellus/commit/5b69bdab45d5eac25716cd40276bbe486661349a))
* **shelf:** bridge Regal row selection to the owner-gated Book sheet ([#832](https://github.com/fabkho/libellus/issues/832)) ([c2511cd](https://github.com/fabkho/libellus/commit/c2511cd6890402e0e26b2371b01c7fe675339414))
* **shell:** scroll content under the Android status bar ([#864](https://github.com/fabkho/libellus/issues/864)) ([84fa640](https://github.com/fabkho/libellus/commit/84fa6402b5031024ffd33e4d8a474d8980572bb0))
* **web:** enable type-aware promise lint rules ([87b2014](https://github.com/fabkho/libellus/commit/87b2014a4a1e0531486b7348c2f0fba463b7409d))
* **web:** enable type-aware promise lint rules ([0158c8d](https://github.com/fabkho/libellus/commit/0158c8db705e4ed305957ed35c6cda4ae191d8c4))


### Fixes

* **book-sheet:** address Astra review findings 2-11 ([#845](https://github.com/fabkho/libellus/issues/845)) ([189443a](https://github.com/fabkho/libellus/commit/189443ae191bfbd618ebfc20084d3641c47b04e3))
* **book-sheet:** restore Goodreads hit area and fix sheet parity details ([#861](https://github.com/fabkho/libellus/issues/861)) ([f3373e4](https://github.com/fabkho/libellus/commit/f3373e4f919d1e0f627855e7cf0fca4334aad343))
* **book:** cancel stale N1/N2 activations and scanner lookups ([#843](https://github.com/fabkho/libellus/issues/843)) ([b54bb4a](https://github.com/fabkho/libellus/commit/b54bb4a2dc94523da8c57612a8f7c47385450d81))
* **book:** canonical volume root, cold row seed, reverse hold ([#841](https://github.com/fabkho/libellus/issues/841)) ([f12e0a2](https://github.com/fabkho/libellus/commit/f12e0a274fb8748cdff73ea222b7281d7cd1bde7))
* **ci:** quote lint step name containing a colon ([302e211](https://github.com/fabkho/libellus/commit/302e2116023203b3256f343e426ed21a4188ecc8))
* **ci:** quote lint step name containing a colon ([75aa411](https://github.com/fabkho/libellus/commit/75aa41128d877e052317ff5c0b1f428c29b6cc8c))
* **docs:** handle code blocks, comments and table pipes in guardrails ([b3a021f](https://github.com/fabkho/libellus/commit/b3a021f63608f1efedbf949cc964ec69f513700f))
* **i18n:** refresh stale German translations and lock hashes ([881e58b](https://github.com/fabkho/libellus/commit/881e58bd2be5bb669534afebe9bf88625486df24))
* **i18n:** refresh stale German translations and lock hashes ([fc4acc7](https://github.com/fabkho/libellus/commit/fc4acc7544e2a7d9a7f65978d38c9a92588cd9f6))
* **tooling:** include type-only tests and fix stack-env recipe ([e97396d](https://github.com/fabkho/libellus/commit/e97396dec14ca53454780c64609f1934104933bf))
* **web:** clear lint violations in newer Book-sheet code ([cf0533f](https://github.com/fabkho/libellus/commit/cf0533ffc5fb88569d1ce3d41b9493ffdbd43e7c))
* **web:** clear TypeScript and Vue lint suppressions ([9f5a65a](https://github.com/fabkho/libellus/commit/9f5a65ad84f449368c52278f2c3d55a1b8e595e6))
* **web:** clear TypeScript and Vue lint violations in set B ([36df81b](https://github.com/fabkho/libellus/commit/36df81ba936c51c722b0bd00edf591e212c7f61e))
* **web:** guard lint:fix too ([ae93090](https://github.com/fabkho/libellus/commit/ae93090034f3759526d15f128bc7279b0a1d1311))
* **web:** preserve rendered text spacing in formatted templates ([87eacb1](https://github.com/fabkho/libellus/commit/87eacb110201f4aca0e4c932a4a8bc3e79e2cd34))
* **web:** preserve strict TypeScript types in non-null cleanups ([f076b53](https://github.com/fabkho/libellus/commit/f076b53205e78967ae17a6cfd89378fef13f1e21))
* **web:** remove no-non-null-assertion suppressions in file set B ([d0f0f2b](https://github.com/fabkho/libellus/commit/d0f0f2b8cf7f7f9b96b2bf48a10b9dfca4805083))
* **web:** remove no-non-null-assertion suppressions in set D ([91a12f1](https://github.com/fabkho/libellus/commit/91a12f1f694d2df1d76d5751100bed40dd8f1f90))
* **web:** remove non-null assertion lint suppressions ([b24cc6f](https://github.com/fabkho/libellus/commit/b24cc6feb8bf7cf9eb267a40bdff99c92373bfbd))
* **web:** remove non-null assertions in file set E ([36b1f90](https://github.com/fabkho/libellus/commit/36b1f90bc691b1eacfe34143127c36951450e87f))
* **web:** remove non-null assertions in lint set A ([8df556e](https://github.com/fabkho/libellus/commit/8df556e386b96546c21e47fc2d8f0b19d25153c5))
* **web:** remove non-null assertions in lint set F ([2f51d07](https://github.com/fabkho/libellus/commit/2f51d07e3125137e3c98692579d5bd1916fc1ae5))
* **web:** replace TypeSheet prop proxy with emitted setting updates ([3dc1584](https://github.com/fabkho/libellus/commit/3dc15844d82ccf9ad93b80c5abdd91e48fbd822a))
* **web:** resolve TypeScript/Vue lint violations in file set C ([311771f](https://github.com/fabkho/libellus/commit/311771f076988cc982ee751ba0d1379e5f5abbec))
* **web:** restore idle timeout and widen plugin TS extension ([8517bbe](https://github.com/fabkho/libellus/commit/8517bbee85863b9dbcdbd68045d8f5933abaff3e))
* **web:** shorten comments to fit max-comment-lines (set B) ([3d01817](https://github.com/fabkho/libellus/commit/3d01817f48a4036c883b7df15b8c387ed8559e8d))

## [1.80.0](https://github.com/fabkho/libellus/compare/v1.79.3...v1.80.0) (2026-12-29)


### Features

* **library:** swipe between status tabs ([cfeb6c8](https://github.com/fabkho/libellus/commit/cfeb6c8ed771bfa64eae538a4d5e85badad6507a))
* **library:** swipe between Status tabs ([38b4c52](https://github.com/fabkho/libellus/commit/38b4c52ab9d19997f9320cdbff9dc67a6a6028a2))

## [1.79.3](https://github.com/fabkho/libellus/compare/v1.79.2...v1.79.3) (2026-12-28)


### Fixes

* **web:** keep offline lazy chunks available and only preload the active locale ([#822](https://github.com/fabkho/libellus/issues/822)) ([29a4764](https://github.com/fabkho/libellus/commit/29a47644b1f38eda51a202e3d882e5597ce6a05d))

## [1.79.2](https://github.com/fabkho/libellus/compare/v1.79.1...v1.79.2) (2026-12-28)


### Performance

* **android:** dispatch Chrome before the system AVD ends (boot-speed candidate) ([#819](https://github.com/fabkho/libellus/issues/819)) ([0cc9bcb](https://github.com/fabkho/libellus/commit/0cc9bcb6bac6fc6ee6a8fc53efa722b18e773274))
* **web:** lazy-mount first-screen sheets and preload messages/fonts ([#820](https://github.com/fabkho/libellus/issues/820)) ([c228e56](https://github.com/fabkho/libellus/commit/c228e563a6b8e3e908b20310b7a744713ab4224b))

## [1.79.1](https://github.com/fabkho/libellus/compare/v1.79.0...v1.79.1) (2026-12-28)


### Fixes

* **test:** measure page entrance delay from wave start ([#816](https://github.com/fabkho/libellus/issues/816)) ([4c1bd34](https://github.com/fabkho/libellus/commit/4c1bd34aaf5c1e86234f88792158b7b2894db395))

## [1.79.0](https://github.com/fabkho/libellus/compare/v1.78.2...v1.79.0) (2026-12-28)


### Features

* **customization:** live shelf customization with shared choice tiles ([#813](https://github.com/fabkho/libellus/issues/813)) ([52559ca](https://github.com/fabkho/libellus/commit/52559ca993ee9548ac7915a5305f93853b393d8d))


### Performance

* **android:** shorten the splash animation hold to ~700 ms (boot-speed candidate) ([#811](https://github.com/fabkho/libellus/issues/811)) ([08addf3](https://github.com/fabkho/libellus/commit/08addf33a81e2721f3c710120286379be8611600))

## [1.78.2](https://github.com/fabkho/libellus/compare/v1.78.1...v1.78.2) (2026-12-28)


### Fixes

* **home:** give the page entrance safety net a slow-frame grace ([#809](https://github.com/fabkho/libellus/issues/809)) ([fa36f49](https://github.com/fabkho/libellus/commit/fa36f499886bafd2ee731dfed213bb6dd158c53d))

## [1.78.1](https://github.com/fabkho/libellus/compare/v1.78.0...v1.78.1) (2026-12-28)


### Fixes

* **home:** keep the page entrance marker across Vue class patches ([#807](https://github.com/fabkho/libellus/issues/807)) ([2686ceb](https://github.com/fabkho/libellus/commit/2686ceb384183aa0e1f889eabbf365b32d54964e))

## [1.78.0](https://github.com/fabkho/libellus/compare/v1.77.1...v1.78.0) (2026-12-28)


### Features

* **home:** stage the first-load entrance across Home and tabs ([#802](https://github.com/fabkho/libellus/issues/802)) ([5161928](https://github.com/fabkho/libellus/commit/51619281d53c89cb99e8b7a84402232431e7d9e4))


### Fixes

* **android:** widen and soften the splash glow ([#799](https://github.com/fabkho/libellus/issues/799)) ([f9ed060](https://github.com/fabkho/libellus/commit/f9ed060a17ed55f607bc8078d727adf902423f96))
* **test:** weekly stats expectation on Monday ([#803](https://github.com/fabkho/libellus/issues/803)) ([888e6c6](https://github.com/fabkho/libellus/commit/888e6c6ea0daf22ffdbf151a91670bdc15dd3198))

## [1.77.1](https://github.com/fabkho/libellus/compare/v1.77.0...v1.77.1) (2026-12-27)


### Fixes

* **android:** overlap splash preparation and keep local window until Chrome covers ([#795](https://github.com/fabkho/libellus/issues/795)) ([e31eb30](https://github.com/fabkho/libellus/commit/e31eb30d1c664aea26259d8caceb7447e2adb448))
* **layout:** include open UiReveal blocks in first-load reveal ([bb48332](https://github.com/fabkho/libellus/commit/bb483320beadd0e954def814f2754406c777e37d))
* **layout:** include open UiReveal blocks in first-load reveal ([29949ba](https://github.com/fabkho/libellus/commit/29949ba1355f9f39a1f66f4f0f80aecfaa2de526))

## [1.77.0](https://github.com/fabkho/libellus/compare/v1.76.1...v1.77.0) (2026-12-27)


### Features

* **layout:** reveal page content on first load ([ba6626d](https://github.com/fabkho/libellus/commit/ba6626d02270657522a54e5c375fdf27e155ff48))

## [1.76.1](https://github.com/fabkho/libellus/compare/v1.76.0...v1.76.1) (2026-12-27)


### Fixes

* **android:** revert androidbrowserhelper to 2.7.4 after 17500 splash regression ([#791](https://github.com/fabkho/libellus/issues/791)) ([6a0cc94](https://github.com/fabkho/libellus/commit/6a0cc941460dafd18aec24c3bacb45bc9a3c5cef))
* **home:** reserve tally goal caption line and animate it in ([d6766f8](https://github.com/fabkho/libellus/commit/d6766f8f852ed8b25ffd6f9d2f3d5783e605b757))
* **home:** reserve tally goal line and animate it in ([66cdcc8](https://github.com/fabkho/libellus/commit/66cdcc8cfe8269b78f4b09d53ac8d48b0b3a5f70))

## [1.76.0](https://github.com/fabkho/libellus/compare/v1.75.1...v1.76.0) (2026-12-27)


### Features

* **settings:** add public Customization page for appearance and reading cards ([0b5e7ce](https://github.com/fabkho/libellus/commit/0b5e7ce671ba7633be95a50b8c9afe7f8ff721ca))
* **settings:** add public Customization page for appearance and reading cards ([406e966](https://github.com/fabkho/libellus/commit/406e966d57ed92a0d706a42fe8dee04094b5f700))


### Fixes

* **prototypes:** avoid dynamic method dispatch in customization mock ([b5d43a8](https://github.com/fabkho/libellus/commit/b5d43a863e7e9d10fdba00dd285960d0cb80bb76))

## [1.75.1](https://github.com/fabkho/libellus/compare/v1.75.0...v1.75.1) (2026-12-27)


### Fixes

* **android:** upgrade androidbrowserhelper to 2.8.0 with the flattened splash ([#784](https://github.com/fabkho/libellus/issues/784)) ([d3e7003](https://github.com/fabkho/libellus/commit/d3e7003d6934b7e52a5d289af40b984117fcc486))
* **home:** reserve reading stats height and animate labels in ([b7abf2f](https://github.com/fabkho/libellus/commit/b7abf2fc24acca098d107f0fdf8485415960b4ae))
* **home:** reserve reading stats height and animate labels in ([ef379f0](https://github.com/fabkho/libellus/commit/ef379f0cc1aece3ec7c8814ee6e229c1c4b0a1a3))

## [1.75.0](https://github.com/fabkho/libellus/compare/v1.74.0...v1.75.0) (2026-12-27)


### Features

* **home:** horizontal Accordion/Depth currently-reading gallery ([8b1f5c6](https://github.com/fabkho/libellus/commit/8b1f5c6f42debc2ec22b048f281ae03126d61b2d))
* **home:** let the owner compare Accordion and Depth reading cards ([a661aee](https://github.com/fabkho/libellus/commit/a661aeedfdf5922f2861a4f059ce4cf3b6977f26))


### Fixes

* **android:** flatten the splash icon before the fade to kill the glow pulse ([#780](https://github.com/fabkho/libellus/issues/780)) ([a2a3a0d](https://github.com/fabkho/libellus/commit/a2a3a0d8864c93f02dcad73f9d9c7918193f3d07))

## [1.74.0](https://github.com/fabkho/libellus/compare/v1.73.0...v1.74.0) (2026-12-27)


### Features

* **profile:** enlarge the 3D shelf row card ([56dd221](https://github.com/fabkho/libellus/commit/56dd22160620f4876d556ed865a51db9801bde85))
* **profile:** enlarge the horizontal 3D shelf row card to 22rem ([4300424](https://github.com/fabkho/libellus/commit/4300424db4d0ae7982715d8498b5a08c4d60eeab))


### Fixes

* **android:** 2.8.0 splash transfer and seamless handover ([#777](https://github.com/fabkho/libellus/issues/777)) ([804722b](https://github.com/fabkho/libellus/commit/804722b16a96cdd9e6f09c702e2e41aa0c52d4cc))
* **android:** remove the one-frame blink after the boot splash ([#774](https://github.com/fabkho/libellus/issues/774)) ([d7bc075](https://github.com/fabkho/libellus/commit/d7bc0756733a03af372926816dfc5cc0d57dde35))

## [1.73.0](https://github.com/fabkho/libellus/compare/v1.72.1...v1.73.0) (2026-12-27)


### Features

* **comics:** simplify PDF controls and keep screen on ([1ffb94e](https://github.com/fabkho/libellus/commit/1ffb94e637327c64be60831075457d9e67e93d14))


### Fixes

* **android:** give the launcher icon more padding ([#771](https://github.com/fabkho/libellus/issues/771)) ([0a7811f](https://github.com/fabkho/libellus/commit/0a7811f7d7745e867e79c39e02fd5c3d0cb3ac0a))
* **android:** show the animated system splash ([#769](https://github.com/fabkho/libellus/issues/769)) ([42ec60d](https://github.com/fabkho/libellus/commit/42ec60d2f4a890196b5366e363a8e7a85d65482c))

## [1.72.1](https://github.com/fabkho/libellus/compare/v1.72.0...v1.72.1) (2026-12-27)


### Fixes

* **comics:** wait for controls sheet to hide in room e2e ([80cd13b](https://github.com/fabkho/libellus/commit/80cd13b2f2c3483ec795e7d245d8eca1a427855c))
* **comics:** wait for controls sheet to hide in room e2e ([8abf55a](https://github.com/fabkho/libellus/commit/8abf55a5e97aa97af3c20f04335e43c375294fbe))

## [1.72.0](https://github.com/fabkho/libellus/compare/v1.71.0...v1.72.0) (2026-12-27)


### Features

* **comics:** add pure-black PDF room preference ([122b077](https://github.com/fabkho/libellus/commit/122b07704581ab1a8e8f7dc445492a754ffd581a))
* **comics:** PDF Search, Contents, standalone Jump and pure-black room ([083f742](https://github.com/fabkho/libellus/commit/083f7425e4669b5be45b2d01b887de119bc3b0db))
* **home:** gate Good to know tips and make What’s new manual only ([#763](https://github.com/fabkho/libellus/issues/763)) ([af377bf](https://github.com/fabkho/libellus/commit/af377bf1a9a8cf19fb29650ef986d05a53d3fc57))


### Fixes

* **comics:** wire PDF contents, text search and standalone jump sheet ([1fde8f7](https://github.com/fabkho/libellus/commit/1fde8f7d46a71fb9799908160d98f305261e5ccf))

## [1.71.0](https://github.com/fabkho/libellus/compare/v1.70.2...v1.71.0) (2026-12-27)


### Features

* **comics:** match the e-reader room and chrome in the PDF reader ([8fc059f](https://github.com/fabkho/libellus/commit/8fc059f42334eae48a6c17f4b73f8bb2fc8a4877))
* **links:** new accounts start with no default Book links ([#758](https://github.com/fabkho/libellus/issues/758)) ([5220830](https://github.com/fabkho/libellus/commit/522083016f63ffeb659cfcb86d052b926b744289))


### Fixes

* **comics:** no focus ring on showing the comic chrome ([dc0eeec](https://github.com/fabkho/libellus/commit/dc0eeece9debe7479bda34a1f46ac8c4bf5d367d))
* **comics:** respect viewport pan on comic folio and error toast ([cfb70df](https://github.com/fabkho/libellus/commit/cfb70df32621d2a256cefaaeb2f5e83fa1d1da08))

## [1.70.2](https://github.com/fabkho/libellus/compare/v1.70.1...v1.70.2) (2026-12-27)


### Performance

* **comics:** single-pass PDF staging, instant page turns, initial spinner ([c318c9c](https://github.com/fabkho/libellus/commit/c318c9c3fe63c5c62420e07144f1966d2e12a692))
* **comics:** single-pass staging, turn prefetch, initial loading spinner ([636f34a](https://github.com/fabkho/libellus/commit/636f34a21d4f14b56331a65f981e1a8083b72e9b))

## [1.70.1](https://github.com/fabkho/libellus/compare/v1.70.0...v1.70.1) (2026-12-27)


### Fixes

* **ebooks:** close the comic IndexedDB before device forget ([5d43494](https://github.com/fabkho/libellus/commit/5d43494df26717d32b0876c31806a77a3b558f8e))
* **ebooks:** close the comic IndexedDB before device forget ([7837bb0](https://github.com/fabkho/libellus/commit/7837bb0426f3bd3afd80920ae4cf39288ae864ea))

## [1.70.0](https://github.com/fabkho/libellus/compare/v1.69.0...v1.70.0) (2026-12-27)


### Features

* **comics:** integrate CBZ and loose image sets into the Book flow ([cb731f5](https://github.com/fabkho/libellus/commit/cb731f57797465ac0bcf9d8f631d794c67366a6c))
* **reader:** add bounded CBZ and ComicInfo adapter ([690613d](https://github.com/fabkho/libellus/commit/690613d6374a2a4d62b697bc93a3df081394a5eb))
* **reader:** add bounded raster pipeline for manga pages ([720bf0e](https://github.com/fabkho/libellus/commit/720bf0e3bc4f6f3e02ca0111851372b13f827782))
* **reader:** add bounded ZIP index and resource adapter ([9ce9af0](https://github.com/fabkho/libellus/commit/9ce9af01b75b66ccfc7a69ac31ef908bf0291aa5))
* **reader:** add ordered loose image-set adapter and order component ([5a14ef8](https://github.com/fabkho/libellus/commit/5a14ef8cb1285c76c5c9dd2f7a66af83ad9e37b9))
* **reader:** read local PDF, CBZ and loose image comics on the Book page ([987b64b](https://github.com/fabkho/libellus/commit/987b64b6bba232cb259a092b61a2ef7471b48c85))
* **reader:** wire PDF Book flow, local place and Library progress ([4c64976](https://github.com/fabkho/libellus/commit/4c64976c8bc2a5a10016612c429131634fe1002f))


### Fixes

* **comic:** persist pairing and cover offset in the exact place ([fd61831](https://github.com/fabkho/libellus/commit/fd6183180464e8f0260d6e365f97224312c1ecbd))
* **comics:** give the manifest chunk a build-specific filename ([252605a](https://github.com/fabkho/libellus/commit/252605aed72873b00079ff794b427343cf4cff85))
* **comics:** H2 unreadable picker boundary, M2 manifest build guard, M3 publish fence, L2 error whitelist ([ce7431c](https://github.com/fabkho/libellus/commit/ce7431c39b41481ff466bf7ad15fb2218537a74b))
* **comic:** ship PDF.js licence notices and carry comicWorker assets ([adbb50b](https://github.com/fabkho/libellus/commit/adbb50b032903760c2333f0ac4a8f683b0d2cb0d))
* **comics:** offset the reader error toast by the stranded viewport pan ([eff315c](https://github.com/fabkho/libellus/commit/eff315c5a7f551f9a39192d3771f22bbe24ad869))
* **comics:** survive OPFS rejection, stale readiness and evicted cold offline ([c1968c5](https://github.com/fabkho/libellus/commit/c1968c57932fe9fb5cdeebb9956f50d0e3dc99f8))
* **reader:** clear stale uiLayer history marker at startup ([27249fc](https://github.com/fabkho/libellus/commit/27249fcaf39e9d6ce8d730a9c6209b2398f44c1e))

## [1.69.0](https://github.com/fabkho/libellus/compare/v1.68.3...v1.69.0) (2026-12-26)


### Features

* **android:** add Play app signing key fingerprint to assetlinks.json ([#749](https://github.com/fabkho/libellus/issues/749)) ([9ef8f95](https://github.com/fabkho/libellus/commit/9ef8f95f41c0552425b25f0f23e3bd6c63ab2fb4))

## [1.68.3](https://github.com/fabkho/libellus/compare/v1.68.2...v1.68.3) (2026-12-26)


### Fixes

* **pwa:** keep update reloads in the initiating tab ([993be50](https://github.com/fabkho/libellus/commit/993be508ddf5e64f0bda45ea570d16620560a91d))
* **pwa:** keep update reloads in the initiating tab ([2a5af6c](https://github.com/fabkho/libellus/commit/2a5af6c64c426c5ecaadd53c6dcfa1b76ec27d4a))


### Performance

* **web:** precache only the root HTML shell ([b55f2df](https://github.com/fabkho/libellus/commit/b55f2df7b7f93b468217f6e70de058cb79eb058f))

## [1.68.2](https://github.com/fabkho/libellus/compare/v1.68.1...v1.68.2) (2026-12-25)


### Fixes

* **pages:** retain recent hashed assets across deployments ([e087791](https://github.com/fabkho/libellus/commit/e0877911b8d1713ed55357a78e528bff7127fc32))
* **pages:** retain recent hashed assets across deployments ([473bb11](https://github.com/fabkho/libellus/commit/473bb116619371367a8da257bb30039c2cef52a9))

## [1.68.1](https://github.com/fabkho/libellus/compare/v1.67.0...v1.68.1) (2026-12-22)


### Features

* **goals:** add weekly pages and yearly books reading goals


### Fixes

* **goals:** show only whether reading goals are on in Settings
* **web:** restore service worker update activation
* **import:** guard ISBN lookups against conflicting works and languages

## [1.68.0](https://github.com/fabkho/libellus/compare/v1.67.0...v1.68.0) (2026-12-22)


### Features

* **goals:** add weekly pages and yearly books reading goals ([0dd87db](https://github.com/fabkho/libellus/commit/0dd87dbbeea8882f90da0daaebfa6655b2e2435d))
* **goals:** add weekly pages and yearly books reading goals ([670f9aa](https://github.com/fabkho/libellus/commit/670f9aa2afe7be421f0315f070242bef8a483da1))


### Fixes

* **goals:** show only whether reading goals are on in Settings ([598fe7f](https://github.com/fabkho/libellus/commit/598fe7f720a03e4d12478e2f6b32af53d988e159))
* **web:** restore service worker update activation ([95315ce](https://github.com/fabkho/libellus/commit/95315cebd195c82d5250b98017e76f3eea9cb61f))
* **web:** restore service worker update activation ([028b78f](https://github.com/fabkho/libellus/commit/028b78f27bb2e358eeddcaff74388589f20b60f0))

## [1.67.0](https://github.com/fabkho/libellus/compare/v1.66.0...v1.67.0) (2026-12-22)



## [1.66.0](https://github.com/fabkho/libellus/compare/v1.65.0...v1.66.0) (2026-12-22)


### Features

* **home:** add private reading stats and daily goals ([#733](https://github.com/fabkho/libellus/issues/733)) ([2c1b369](https://github.com/fabkho/libellus/commit/2c1b36999221a085e2e35429ed89bd4c38b110d0))

## [1.65.0](https://github.com/fabkho/libellus/compare/v1.64.0...v1.65.0) (2026-12-22)



## [1.64.0](https://github.com/fabkho/libellus/compare/v1.63.0...v1.64.0) (2026-12-21)


## [1.63.0](https://github.com/fabkho/libellus/compare/v1.62.1...v1.63.0) (2026-12-21)


### Fixes

* **friends:** space the feed row's actor line from the title ([#724](https://github.com/fabkho/libellus/issues/724)) ([f77aab0](https://github.com/fabkho/libellus/commit/f77aab006664231514b9ee5de73524d8ad4bfff1))

## [1.62.1](https://github.com/fabkho/libellus/compare/v1.62.0...v1.62.1) (2026-12-21)


### Chores

* **social:** public accounts by default ([#720](https://github.com/fabkho/libellus/issues/720)) ([faaab57](https://github.com/fabkho/libellus/commit/faaab57db53e33957d2bc4edd12840ff72469f20))

## [1.62.0](https://github.com/fabkho/libellus/compare/v1.61.0...v1.62.0) (2026-12-20)


### Features

* **reading:** stop a read from the Update progress sheet ([c982523](https://github.com/fabkho/libellus/commit/c9825232e23dd6e43444abf83cb2e184fb5df908))
* **reading:** stop a read from the Update progress sheet ([15a8a2e](https://github.com/fabkho/libellus/commit/15a8a2e132e5a843a736f0f33c6302274042a94a))


### Fixes

* **deps:** nuxt 4.7.1 with compilerComponentResolution off ([#657](https://github.com/fabkho/libellus/issues/657)) ([7ac492a](https://github.com/fabkho/libellus/commit/7ac492ab995e6fd8c0bb40aea5099655b46c6c41))
* **deps:** nuxt 4.7.1 with compilerComponentResolution off ([#657](https://github.com/fabkho/libellus/issues/657)) ([706006d](https://github.com/fabkho/libellus/commit/706006d88897a4f6a6a266eec75c1d1145f33351))
* **shelf:** show stored ISBN and backfill verified imprints ([61d838d](https://github.com/fabkho/libellus/commit/61d838d8b5cd410cdcc11b40974b4bde34132fe8))
* **shelf:** show stored ISBN and backfill verified imprints ([3363b54](https://github.com/fabkho/libellus/commit/3363b5412ef2895562251cb8b344fa1615f61455))

## [1.61.0](https://github.com/fabkho/libellus/compare/v1.60.1...v1.61.0) (2026-12-20)


### Features

* **legal:** public account-deletion page, with Google Play listing prep ([#705](https://github.com/fabkho/libellus/issues/705)) ([ae779b7](https://github.com/fabkho/libellus/commit/ae779b79b631a876c756f778db46e1d83632453f))

## [1.60.1](https://github.com/fabkho/libellus/compare/v1.60.0...v1.60.1) (2026-12-20)


### Fixes

* **book:** make flip cover control a native button overlay ([#703](https://github.com/fabkho/libellus/issues/703)) ([571d207](https://github.com/fabkho/libellus/commit/571d207cd7ca6fdc8477ddd2203529a62a418c5f))

## [1.60.0](https://github.com/fabkho/libellus/compare/v1.59.0...v1.60.0) (2026-12-20)


### Features

* **book:** answer a finished read with an original lamp spark burst ([#700](https://github.com/fabkho/libellus/issues/700)) ([be74608](https://github.com/fabkho/libellus/commit/be7460873770b9d42fa7e4c15dffe4a96a7667e9))
* **book:** hero back cover with lazy Regal render and DOM fallback ([#701](https://github.com/fabkho/libellus/issues/701)) ([cab3708](https://github.com/fabkho/libellus/commit/cab3708885adce607e2a864a0bc7eb8df6dc4899))

## [1.59.0](https://github.com/fabkho/libellus/compare/v1.58.1...v1.59.0) (2026-12-20)


### Features

* **notes:** anchor a compact GIF palette with topic pills above the composer rail ([8bf222b](https://github.com/fabkho/libellus/commit/8bf222b4f888230a34fb9c2b32229028a18dbe1d))
* **notes:** compact GIF palette with pill tabs and rail chip redesign ([97eb1d8](https://github.com/fabkho/libellus/commit/97eb1d82873ca59e0ef0ff49ee51e1eb2080412d))
* **notes:** composer rail with page references, photo, GIF and spoiler notes ([259928d](https://github.com/fabkho/libellus/commit/259928d14ea73b85398a0a3e654189fa7dae9a93))


### Fixes

* **notes:** harden GIF palette dismissal and narrow layouts ([f4bb844](https://github.com/fabkho/libellus/commit/f4bb844d93ef3864b0dbe3a09709de4e7400a594))
* **notes:** make the leaving GIF palette inert before it fades ([c10ac1f](https://github.com/fabkho/libellus/commit/c10ac1f6ac258b318775966217474ebc43358f48))
* **notes:** make the leaving GIF palette inert before it fades ([aa6e247](https://github.com/fabkho/libellus/commit/aa6e2472bd8f2f76e8f77f464597818720e2b422))

## [1.58.1](https://github.com/fabkho/libellus/compare/v1.58.0...v1.58.1) (2026-12-19)


### Performance

* **web:** snappy round — layout stability, caching, motion and stale-chunk recovery ([e653033](https://github.com/fabkho/libellus/commit/e653033d317c9f9f75f01f91e40ac8b5cdff1c51))

## [1.58.0](https://github.com/fabkho/libellus/compare/v1.57.0...v1.58.0) (2026-12-19)


### Features

* **shelf:** print member back covers from stored metadata ([b7c6e30](https://github.com/fabkho/libellus/commit/b7c6e30b3cdfbf475f16f6b76a682e4f6d5eb464))
* **shelf:** print member back covers from stored metadata ([99fcefc](https://github.com/fabkho/libellus/commit/99fcefc6a963333890ea86f7e0464c541d6d621b))


### Fixes

* **shelf:** address final review findings ([4ea03ae](https://github.com/fabkho/libellus/commit/4ea03ae0afe83f44b8ec3e2642e06d1509cdfb3d))

## [1.57.0](https://github.com/fabkho/libellus/compare/v1.56.1...v1.57.0) (2026-12-19)


### Features

* **db:** default Book links for every new and existing account ([dfe6405](https://github.com/fabkho/libellus/commit/dfe64058c06e43e8adfe619ad0d2849f28b067ff))

## [1.56.1](https://github.com/fabkho/libellus/compare/v1.56.0...v1.56.1) (2026-12-19)


### Fixes

* **web:** keep scroll place, adopt icon-only send tab, mock owner shelf ([97f6f89](https://github.com/fabkho/libellus/commit/97f6f8977c22c8f10ffaf8f5e2177ab20029e0ad))

## [1.56.0](https://github.com/fabkho/libellus/compare/v1.55.3...v1.56.0) (2026-12-19)


### Features

* **web:** draw the icon set with Lucide through @nuxt/icon ([5bb912f](https://github.com/fabkho/libellus/commit/5bb912f9f9df47bc4e49752d77881566eb251630))
* **db:** owner edits of a shared Catalogue book by ISBN ([62bd8c9](https://github.com/fabkho/libellus/commit/62bd8c92ea359fcfb55d7c6484c9184c3b983299))
* **web:** Settings page behind a gear in the Profile's top bar ([4de5f0d](https://github.com/fabkho/libellus/commit/4de5f0dbdf7345b906d67c6b6840ba61285d2bd8))
* **web:** owner book editor page by ISBN ([10ac4f8](https://github.com/fabkho/libellus/commit/10ac4f8383d597cb17f3a4e350cdbe8055bffa44))

### Fixes

* **web:** Back restores the scroll position on a page that is not a tab ([bfd3f81](https://github.com/fabkho/libellus/commit/bfd3f811d8c5952da921e04f47adf073fe358fbb))

## [1.55.3](https://github.com/fabkho/libellus/compare/v1.55.2...v1.55.3) (2026-12-18)


### Fixes

* **scripts:** make the restore push advice target-neutral ([8a314a3](https://github.com/fabkho/libellus/commit/8a314a3fdb0d3e596ba86a8f888f34fddb4fc7fc))
* **scripts:** push the restore's migrations into the restore target ([24b4006](https://github.com/fabkho/libellus/commit/24b40066fc287bd3278936f0ad650e58494a7921))
* **web:** edit title and author in own edition ([8ebcb79](https://github.com/fabkho/libellus/commit/8ebcb79495ff89a0ce1591bb185978adee9da8bb))
* **web:** find and distinguish every edition ([72218b8](https://github.com/fabkho/libellus/commit/72218b8523ce57e0ce6e76fb4cf6bf6b5ea74157))
* **web:** resolve manual book authors by name ([240c7c6](https://github.com/fabkho/libellus/commit/240c7c63bada40510ebc76a5140eb244cb0f8763))

## [1.55.2](https://github.com/fabkho/libellus/compare/v1.55.1...v1.55.2) (2026-12-17)


### Fixes

* **import:** read zip64 extra fields per spec, refuse broken zip headers ([#685](https://github.com/fabkho/libellus/issues/685)) ([54887dc](https://github.com/fabkho/libellus/commit/54887dcd9e34fb5442a2378a9d8e46bad05abbbd))

## [1.55.1](https://github.com/fabkho/libellus/compare/v1.55.0...v1.55.1) (2026-12-17)


### Fixes

* **e2e:** count the Friends voice note as notesThread.voice, not a text bubble ([#683](https://github.com/fabkho/libellus/issues/683)) ([b2a66c8](https://github.com/fabkho/libellus/commit/b2a66c8495578215ec81367b48f51e85cf692a3a))

## [1.55.0](https://github.com/fabkho/libellus/compare/v1.54.1...v1.55.0) (2026-12-16)


### Features

* **notes:** a voice note at Friends ([#681](https://github.com/fabkho/libellus/issues/681)) ([92ecb54](https://github.com/fabkho/libellus/commit/92ecb547ae684922ee59769bd5a7ad55aa8405a3))

## [1.54.1](https://github.com/fabkho/libellus/compare/v1.54.0...v1.54.1) (2026-12-16)


### Fixes

* **db:** gate set_note_chapter on the Book and rate-limit invite_code_status ([#674](https://github.com/fabkho/libellus/issues/674)) ([5fd4db0](https://github.com/fabkho/libellus/commit/5fd4db02f587760f5dbdcb40deebade5311c86f6))
* **notes:** draw her own avatar on chapter and Section faces ([#680](https://github.com/fabkho/libellus/issues/680)) ([c790077](https://github.com/fabkho/libellus/commit/c7900775c53fb84b9904221f9cc22192f1bafa76))

## [1.54.0](https://github.com/fabkho/libellus/compare/v1.53.0...v1.54.0) (2026-12-16)


### Features

* **notes:** a page reference is recognised while it is typed ([#668](https://github.com/fabkho/libellus/issues/668)) ([2cb1688](https://github.com/fabkho/libellus/commit/2cb1688dbb0115dc75789b9a98e580beaf2482d2))
* **notes:** a page reference shows as a chip in the note ([#664](https://github.com/fabkho/libellus/issues/664)) ([1a882c4](https://github.com/fabkho/libellus/commit/1a882c428215fe1db83f3ed171dd65f0f4d5dfbf))
* **together:** a page reference in a buddy read shows as a chip ([#667](https://github.com/fabkho/libellus/issues/667)) ([5cba856](https://github.com/fabkho/libellus/commit/5cba8561c6e6619c8067ec3bf4d2044976fc8987))

## [1.53.0](https://github.com/fabkho/libellus/compare/v1.52.3...v1.53.0) (2026-12-12)


### Features

* **db:** the chapter count is editable while no note exists, and the instance owner always ([#660](https://github.com/fabkho/libellus/issues/660)) ([ee4ece6](https://github.com/fabkho/libellus/commit/ee4ece61028990ab194bada6066fb4f2fc6afa45))
* **notes:** the chapter count can be changed from the menu while no chapter holds a note ([#662](https://github.com/fabkho/libellus/issues/662)) ([d6d9ffd](https://github.com/fabkho/libellus/commit/d6d9ffdb1ef929e92f4b0ee64a0c9b7cd5836d21))

## [1.52.3](https://github.com/fabkho/libellus/compare/v1.52.2...v1.52.3) (2026-12-11)


### Fixes

* **deps:** hold nuxt at the 4.6 line, whose build of the shelf's chunk loads ([#658](https://github.com/fabkho/libellus/issues/658)) ([56d330d](https://github.com/fabkho/libellus/commit/56d330deff2df4d76d955af921da5293d50e1ec8))

## [1.52.2](https://github.com/fabkho/libellus/compare/v1.52.1...v1.52.2) (2026-12-07)


### Fixes

* **e2e:** a stack that did not come up says so where it broke ([#653](https://github.com/fabkho/libellus/issues/653)) ([0c1abd7](https://github.com/fabkho/libellus/commit/0c1abd7edffcc7872c79844e1574050f4643a912))

## [1.52.1](https://github.com/fabkho/libellus/compare/v1.52.0...v1.52.1) (2026-12-07)


### Fixes

* **db:** a highlight id that is not hers is highlight_invalid on every server build ([#639](https://github.com/fabkho/libellus/issues/639)) ([878f4f2](https://github.com/fabkho/libellus/commit/878f4f27ebd3c82fff7eeae33b624502d31af4d1))

## [1.52.0](https://github.com/fabkho/libellus/compare/v1.51.5...v1.52.0) (2026-11-30)


### Features

* **shelf:** a friend's shelf hero hands off to a header row on scroll ([#629](https://github.com/fabkho/libellus/issues/629)) ([5be0915](https://github.com/fabkho/libellus/commit/5be091596ad0e46cb19b3e40bd7c3f6de37ad764))

## [1.51.5](https://github.com/fabkho/libellus/compare/v1.51.4...v1.51.5) (2026-11-29)


### Fixes

* **shelf:** a friend's shelf carries the blurb for its Book backs ([#626](https://github.com/fabkho/libellus/issues/626)) ([3f2d3d7](https://github.com/fabkho/libellus/commit/3f2d3d7d29437b9c2e6e74d38a5bd024623b1312))

## [1.51.4](https://github.com/fabkho/libellus/compare/v1.51.3...v1.51.4) (2026-11-29)


### Fixes

* **shelf:** her whole history drawn once, and her row's last hundred ([#624](https://github.com/fabkho/libellus/issues/624)) ([a184133](https://github.com/fabkho/libellus/commit/a184133fae511a9d779fcce072f0e28459c579cf))

## [1.51.3](https://github.com/fabkho/libellus/compare/v1.51.2...v1.51.3) (2026-11-28)


### Fixes

* **sentry:** build the maps job with Pages' public config, or name which variable is missing ([#621](https://github.com/fabkho/libellus/issues/621)) ([21a2471](https://github.com/fabkho/libellus/commit/21a2471e80477702b4ed4d2d84018d6a511803c3))

## [1.51.2](https://github.com/fabkho/libellus/compare/v1.51.1...v1.51.2) (2026-11-23)


### Fixes

* **book:** the Finish sheet's stale `spoilers` watch, and a way to prove UIFrozen ([#617](https://github.com/fabkho/libellus/issues/617)) ([64c89fb](https://github.com/fabkho/libellus/commit/64c89fb0d03607671bcd3f4f032819f0528593cd))
* **sentry:** upload source maps under the names the live site serves ([#615](https://github.com/fabkho/libellus/issues/615)) ([9134beb](https://github.com/fabkho/libellus/commit/9134beb01fc28be2b6aa73abd8a918bb6fb45976))
* **shelf:** balance three's Timer so no visibilitychange listener is stranded ([#616](https://github.com/fabkho/libellus/issues/616)) ([fa4e7a8](https://github.com/fabkho/libellus/commit/fa4e7a811193513c560172a100e5439f2d31a8d1))

## [1.51.1](https://github.com/fabkho/libellus/compare/v1.51.0...v1.51.1) (2026-11-21)


### Fixes

* **shelf:** a friend's shelf holds her whole finished history, not the newest 12 ([#613](https://github.com/fabkho/libellus/issues/613)) ([1125ef8](https://github.com/fabkho/libellus/commit/1125ef8076d26ae8d3cec85f7ebd696fa5b9a78d))

## [1.51.0](https://github.com/fabkho/libellus/compare/v1.50.2...v1.51.0) (2026-11-21)


### Features

* **book:** the metadata piles out of the hero and under About ([#611](https://github.com/fabkho/libellus/issues/611)) ([aaec716](https://github.com/fabkho/libellus/commit/aaec7165605872393872141fd8a4e024d8d92986))

## [1.50.2](https://github.com/fabkho/libellus/compare/v1.50.1...v1.50.2) (2026-11-21)


### Fixes

* **notes:** reveal a chapter's thread, and stop the tab bar flashing over it ([b5a67c2](https://github.com/fabkho/libellus/commit/b5a67c266834742efdc9999acf56b9892b3dfb7f))

## [1.50.1](https://github.com/fabkho/libellus/compare/v1.50.0...v1.50.1) (2026-11-19)


### Fixes

* **import:** close two silent-mismatch holes in isSameWork ([#606](https://github.com/fabkho/libellus/issues/606)) ([7044cf0](https://github.com/fabkho/libellus/commit/7044cf0cae976e72359051d7e76d3d909c189599))
* **import:** the zip flag is a boolean, not a getter ([#605](https://github.com/fabkho/libellus/issues/605)) ([60112dc](https://github.com/fabkho/libellus/commit/60112dce3d6af212cc3326678a3b0633632f53f0))

## [1.50.0](https://github.com/fabkho/libellus/compare/v1.49.0...v1.50.0) (2026-11-19)


### Features

* **shelf:** one status module and one shelf-row view model ([#601](https://github.com/fabkho/libellus/issues/601)) ([6ac74d4](https://github.com/fabkho/libellus/commit/6ac74d48fca7a4f6f33a7d055da58abb9e823074))

## [1.49.0](https://github.com/fabkho/libellus/compare/v1.48.2...v1.49.0) (2026-11-18)


### Features

* **update:** the sheet is gone; an update installs itself and arrives on a later start ([#595](https://github.com/fabkho/libellus/issues/595)) ([57c0c79](https://github.com/fabkho/libellus/commit/57c0c795c54431eb1faf9b36073c9330ea6c45cf))

## [1.48.2](https://github.com/fabkho/libellus/compare/v1.48.1...v1.48.2) (2026-11-18)


### Fixes

* **reading:** a long title is cut, not wrapped, so every card is the same height ([#593](https://github.com/fabkho/libellus/issues/593)) ([ade7ecc](https://github.com/fabkho/libellus/commit/ade7ecc647fa0c241eddba0f12d00bca6cbbe497))

## [1.48.1](https://github.com/fabkho/libellus/compare/v1.48.0...v1.48.1) (2026-11-18)


### Fixes

* **e2e:** a cancelled chunk import is not a page error, a lost chunk still is ([#591](https://github.com/fabkho/libellus/issues/591)) ([cb4051d](https://github.com/fabkho/libellus/commit/cb4051d2ce8b72bfdd22728b714fdf88136afafd))
* **reading:** the cover sits centred in the card, not pinned under its top ([#590](https://github.com/fabkho/libellus/issues/590)) ([b01a6d1](https://github.com/fabkho/libellus/commit/b01a6d17ec13094ae655ad75068972742751c2f0))
* **security:** the cover cache outlives the sign-out, twice over ([#589](https://github.com/fabkho/libellus/issues/589)) ([7093045](https://github.com/fabkho/libellus/commit/7093045e7ccc3deaed2422c04585bd8092786102))

## [1.48.0](https://github.com/fabkho/libellus/compare/v1.47.0...v1.48.0) (2026-11-16)


### Features

* **social:** her shelf is the same 3D row as your own ([#587](https://github.com/fabkho/libellus/issues/587)) ([ea50e6e](https://github.com/fabkho/libellus/commit/ea50e6e14023ad6127f7c0498c8027f0fb9396f7))

## [1.47.0](https://github.com/fabkho/libellus/compare/v1.46.0...v1.47.0) (2026-11-16)


### Features

* **home:** the reading card in its V2 shape — its two numbers sit on the bar now, and the Library's reading tab carries the same card ([#584](https://github.com/fabkho/libellus/issues/584)) ([5245e9a](https://github.com/fabkho/libellus/commit/5245e9ab7cf450abaa9042031490d39ae201890f))
* **book:** the edition's format is the answer, so Read as goes: the control in the ⋮ menu and in the Finish sheet, and the Library's Read as filter, are gone ([#583](https://github.com/fabkho/libellus/issues/583)) ([e4bae42](https://github.com/fabkho/libellus/commit/e4bae428998da44fdfa86769880a12d9226e745e))

## [1.46.0](https://github.com/fabkho/libellus/compare/v1.45.0...v1.46.0) (2026-11-15)


### Features

* **book:** her page count in the Edit read sheet ([#579](https://github.com/fabkho/libellus/issues/579)) ([e26606c](https://github.com/fabkho/libellus/commit/e26606c275506c11b70b766e6f2cf9ae0543ab7f))

## [1.45.0](https://github.com/fabkho/libellus/compare/v1.44.2...v1.45.0) (2026-11-15)


### Features

* **book:** the hero shows when the work was first published ([#576](https://github.com/fabkho/libellus/issues/576)) ([4207ac3](https://github.com/fabkho/libellus/commit/4207ac35bfc664e9659ef9545889741215fba845))
* **page-counts:** fill the edition's page count where it is null ([#570](https://github.com/fabkho/libellus/issues/570)) ([3a923c8](https://github.com/fabkho/libellus/commit/3a923c8327eb9f85c404c2beb0a6eab588b2a81a))
* **profile:** set her own page count on a finished read ([#575](https://github.com/fabkho/libellus/issues/575)) ([b2aa025](https://github.com/fabkho/libellus/commit/b2aa02571333c405edc878cf65189c9ad828312b))

## [1.44.2](https://github.com/fabkho/libellus/compare/v1.44.1...v1.44.2) (2026-11-15)


### Fixes

* **book:** the preview from a work knows its author ([#564](https://github.com/fabkho/libellus/issues/564)) ([70442e2](https://github.com/fabkho/libellus/commit/70442e20a7a855f37a5aef0f48311161652e2649))
* **search:** the morph re-measures when the keyboard resizes the page ([#571](https://github.com/fabkho/libellus/issues/571)) ([34e4735](https://github.com/fabkho/libellus/commit/34e47350f04e5f86745580a112f256d7e8710dec))

## [1.44.1](https://github.com/fabkho/libellus/compare/v1.44.0...v1.44.1) (2026-11-15)


### Fixes

* **book:** the Notes and Read together pair above the log, coupled as mocked ([#560](https://github.com/fabkho/libellus/issues/560)) ([04eaf79](https://github.com/fabkho/libellus/commit/04eaf79a6af2c6af961fb50d9144e2be59e33d18))
* **e2e:** the owner's sign-in outlasts the code cooldown instead of throwing ([#553](https://github.com/fabkho/libellus/issues/553)) ([d143685](https://github.com/fabkho/libellus/commit/d143685195b1a973200aaf5f6d367560229c0834))
* **home:** the reading card says how far once, under the bar ([#561](https://github.com/fabkho/libellus/issues/561)) ([44c49eb](https://github.com/fabkho/libellus/commit/44c49eb355bed3ddfa269f03c9cc3d7418f104db))

## [1.44.0](https://github.com/fabkho/libellus/compare/v1.43.0...v1.44.0) (2026-11-14)


### Features

* **authors:** author_page drops thin series, adds the most-read order ([#542](https://github.com/fabkho/libellus/issues/542)) ([6d8351c](https://github.com/fabkho/libellus/commit/6d8351c14165cc8620da1c6a35830b5279d82849))
* **authors:** the author page shows kind, genre filtering and the most-read order ([#551](https://github.com/fabkho/libellus/issues/551)) ([73a4d31](https://github.com/fabkho/libellus/commit/73a4d3164b7c82b9ca0b6bcade281346d78ed3e0))
* **book:** the Book page's action cluster, progressive disclosure (V4) ([#552](https://github.com/fabkho/libellus/issues/552)) ([eee9cb9](https://github.com/fabkho/libellus/commit/eee9cb9151cd0c6e72a0195e870224e6abeefba3))
* **notes:** edit a note in place, and say it was edited ([#549](https://github.com/fabkho/libellus/issues/549)) ([6e275ab](https://github.com/fabkho/libellus/commit/6e275ab72adba79116574664db370b7487e62d1d))
* **social:** the friend page's shelf ([#550](https://github.com/fabkho/libellus/issues/550)) ([9f0501e](https://github.com/fabkho/libellus/commit/9f0501e4ce5a03b80e4b8562ff520442dfe6c4d7))

## [1.43.0](https://github.com/fabkho/libellus/compare/v1.42.1...v1.43.0) (2026-11-14)


### Features

* **enrich:** Open Library popularity counts and the cover fallback ([#541](https://github.com/fabkho/libellus/issues/541)) ([c7076d4](https://github.com/fabkho/libellus/commit/c7076d4815abab5a3bc4e8d5078402eff1e18510))


### Fixes

* **book:** the Book page's action cluster, hint and pace ([#540](https://github.com/fabkho/libellus/issues/540)) ([3991e16](https://github.com/fabkho/libellus/commit/3991e1642d51cfd3e59632989ce1c57864a1b725))
* **members:** stop dropping real photos from the avatar stacks ([#538](https://github.com/fabkho/libellus/issues/538)) ([bee98df](https://github.com/fabkho/libellus/commit/bee98df2cc6fe35b4ccfecd06df101f99d940976))

## [1.42.1](https://github.com/fabkho/libellus/compare/v1.42.0...v1.42.1) (2026-11-09)


### Fixes

* **shell:** no background flash around the tab bar when the page goes back ([#533](https://github.com/fabkho/libellus/issues/533)) ([533f5af](https://github.com/fabkho/libellus/commit/533f5af41af6ee4a981530c1879a710be5ef485e))

## [1.42.0](https://github.com/fabkho/libellus/compare/v1.41.1...v1.42.0) (2026-11-09)


### Features

* **notes:** voice notes, for your own private notes ([#524](https://github.com/fabkho/libellus/issues/524)) ([01896b0](https://github.com/fabkho/libellus/commit/01896b0218c889c6a35b0949713fe9ace3c4a54b))

## [1.41.1](https://github.com/fabkho/libellus/compare/v1.41.0...v1.41.1) (2026-11-07)


### Fixes

* **notes:** no note lost at a page edge, and the right chapter count ([#521](https://github.com/fabkho/libellus/issues/521)) ([6a265ce](https://github.com/fabkho/libellus/commit/6a265cebb84ecaa538f5f78a2dbe37d2b1359816))

## [1.41.0](https://github.com/fabkho/libellus/compare/v1.40.0...v1.41.0) (2026-11-07)


### Features

* **notes:** notes on a Book, per chapter, for friends or everyone ([#520](https://github.com/fabkho/libellus/issues/520)) ([ae8d7a4](https://github.com/fabkho/libellus/commit/ae8d7a4439258549e4e5162c569d37930f87a7ca))
* **notes:** the rules for notes on a Book's chapters (Only me, Friends, Everyone) ([#519](https://github.com/fabkho/libellus/issues/519)) ([0ab6056](https://github.com/fabkho/libellus/commit/0ab6056b7e04b473c670a04d37e4de520a2ceead))


### Fixes

* **ci:** the drift check ignores the backup role and says what else differs ([#515](https://github.com/fabkho/libellus/issues/515)) ([ee6893c](https://github.com/fabkho/libellus/commit/ee6893ce115c2cd0f75cf9e4c1a0247296b8d68d))

## [1.40.0](https://github.com/fabkho/libellus/compare/v1.39.0...v1.40.0) (2026-11-05)


### Features

* Google Books as a fourth book source ([#513](https://github.com/fabkho/libellus/issues/513)) ([1bd9bd6](https://github.com/fabkho/libellus/commit/1bd9bd6e5fcdcfbbd8b3de21800d4078442a0c7d))

## [1.39.0](https://github.com/fabkho/libellus/compare/v1.38.0...v1.39.0) (2026-11-05)


### Features

* **android:** BetterReads as a sideloadable Trusted Web Activity ([#471](https://github.com/fabkho/libellus/issues/471)) ([27bc6dd](https://github.com/fabkho/libellus/commit/27bc6dd2b1ecf7f35de8a5c3f3818547ccd3e54f))
* betterreads.de is the main address ([#512](https://github.com/fabkho/libellus/issues/512)) ([f38f19f](https://github.com/fabkho/libellus/commit/f38f19f0be76419dc11b416616b1d32c39aa599b))


### Fixes

* **web:** a Book opens at once, and Home keeps its place on the way back ([#511](https://github.com/fabkho/libellus/issues/511)) ([ab83846](https://github.com/fabkho/libellus/commit/ab83846de8ec5833363d84298caa7550709b0311))
* **web:** percent on the reading card, a calm Friends empty state ([#509](https://github.com/fabkho/libellus/issues/509)) ([d70fb58](https://github.com/fabkho/libellus/commit/d70fb5868949c72d7acbda5aa1d844d50e1b59a0))
* **web:** reader translate works for books without a language ([#508](https://github.com/fabkho/libellus/issues/508)) ([79e481c](https://github.com/fabkho/libellus/commit/79e481c0f09112be36924e173d870e51826138fa))

## [1.38.0](https://github.com/fabkho/libellus/compare/v1.37.0...v1.38.0) (2026-11-05)


### Features

* **web:** firmer haptics when recording a voice message ([#506](https://github.com/fabkho/libellus/issues/506)) ([70eef0f](https://github.com/fabkho/libellus/commit/70eef0f572a5bc29b7e3e8bff74f611d50b9323d))

## [1.37.0](https://github.com/fabkho/libellus/compare/v1.36.0...v1.37.0) (2026-11-05)


### Features

* **web:** hold to record a voice message, slide up to lock ([#504](https://github.com/fabkho/libellus/issues/504)) ([757ca76](https://github.com/fabkho/libellus/commit/757ca7611ea2e689e922983e1ce838cb86e98730))

## [1.36.0](https://github.com/fabkho/libellus/compare/v1.35.0...v1.36.0) (2026-11-05)


### Features

* voice messages in buddy reads, and the reaction gestures checked ([#502](https://github.com/fabkho/libellus/issues/502)) ([5136e7a](https://github.com/fabkho/libellus/commit/5136e7ab5c8541254a101fa5cb187bb1b743f136))

## [1.35.0](https://github.com/fabkho/libellus/compare/v1.34.0...v1.35.0) (2026-11-05)


### Features

* **web:** a suggestion starts the read with that friend already picked ([#500](https://github.com/fabkho/libellus/issues/500)) ([6ed3583](https://github.com/fabkho/libellus/commit/6ed3583c103127d393659cbf1548920e3b8c644f))

## [1.34.0](https://github.com/fabkho/libellus/compare/v1.33.1...v1.34.0) (2026-11-04)


### Features

* **web:** buddy reads for everyone, a clear start on every Book ([#498](https://github.com/fabkho/libellus/issues/498)) ([3615c22](https://github.com/fabkho/libellus/commit/3615c22b5b7e0df3c74e389ef4da172d36897492))
* **web:** potential buddy reads on a friend's profile ([#497](https://github.com/fabkho/libellus/issues/497)) ([d9f6f06](https://github.com/fabkho/libellus/commit/d9f6f06959ff59e0392208a9917a59cdfb0189d7))

## [1.33.1](https://github.com/fabkho/libellus/compare/v1.33.0...v1.33.1) (2026-11-04)


### Fixes

* **web:** buddy reads after review ([#494](https://github.com/fabkho/libellus/issues/494)) ([37ffaf8](https://github.com/fabkho/libellus/commit/37ffaf8dd292b68e3aa829010f8bd73c7f540fb3))
* **web:** buddy reads, the rehearsal's findings ([#496](https://github.com/fabkho/libellus/issues/496)) ([91d4f84](https://github.com/fabkho/libellus/commit/91d4f842ba6600cb80b5b9e5660e6a8135966c63))

## [1.33.0](https://github.com/fabkho/libellus/compare/v1.32.0...v1.33.0) (2026-11-04)


### Features

* **db:** progress on an earlier day: set_progress_day and delete_progress_day ([#482](https://github.com/fabkho/libellus/issues/482)) ([5351275](https://github.com/fabkho/libellus/commit/535127524f29812a9c51550b6749af9301a9b010))
* **web:** buddy reads, the data layer, the store and the live channel ([#484](https://github.com/fabkho/libellus/issues/484)) ([fd5c46b](https://github.com/fabkho/libellus/commit/fd5c46bdcd0ced7bcaf06b398c5157739eb1d284))
* **web:** progress on an earlier day, the data layer ([#485](https://github.com/fabkho/libellus/issues/485)) ([baea53e](https://github.com/fabkho/libellus/commit/baea53e9b5b2fcec6be26018e5d16762146d28fc))
* **web:** progress on an earlier day, the reading log ([#492](https://github.com/fabkho/libellus/issues/492)) ([fcd242c](https://github.com/fabkho/libellus/commit/fcd242ce8f5a9971f6f7b94df31dc9f320855a89))
* **web:** progress on an earlier day, the sheet's day switch ([#489](https://github.com/fabkho/libellus/issues/489)) ([952dca0](https://github.com/fabkho/libellus/commit/952dca0a67ac2edc0553e37c776ddbdf430b5265))
* **web:** start a buddy read, invite friends, join by link ([#488](https://github.com/fabkho/libellus/issues/488)) ([47b4070](https://github.com/fabkho/libellus/commit/47b4070776006cf63f656cc14082f8b740d09dee))
* **web:** take @fabkho/chat ([#481](https://github.com/fabkho/libellus/issues/481)) ([1752bc3](https://github.com/fabkho/libellus/commit/1752bc3746d90b5438be18c293896ebf57af620e))
* **web:** the Book page row and the Home card ([#490](https://github.com/fabkho/libellus/issues/490)) ([94bc113](https://github.com/fabkho/libellus/commit/94bc113867db3025cf3f37110c3dd7b0b4a7256b))
* **web:** the Buddy reads switch in Profile → Account ([#472](https://github.com/fabkho/libellus/issues/472)) ([39c281d](https://github.com/fabkho/libellus/commit/39c281d47d0d101f788818b2f28fed16f97f5622))
* **web:** the room, a Section's thread, reactions, delete, report, finish ([#487](https://github.com/fabkho/libellus/issues/487)) ([6da5adf](https://github.com/fabkho/libellus/commit/6da5adfc1176b7b003029011d79c40daf2bbaf0a))
* **web:** turn Buddy reads off only after leaving the rooms ([#491](https://github.com/fabkho/libellus/issues/491)) ([19d72dc](https://github.com/fabkho/libellus/commit/19d72dce938cfddb7e6e89e2dc74fbae2c0b0bc9))

## [1.32.0](https://github.com/fabkho/libellus/compare/v1.31.1...v1.32.0) (2026-11-03)


### Features

* **db:** buddy read live updates over private per-member topics ([#477](https://github.com/fabkho/libellus/issues/477)) ([9922b18](https://github.com/fabkho/libellus/commit/9922b189ddb885ca7ceda1d02fbfa77d4a2cffb1))
* **db:** buddy read messages, reactions, delete and reports ([#475](https://github.com/fabkho/libellus/issues/475)) ([4faa821](https://github.com/fabkho/libellus/commit/4faa821817e25a37cd3b645794a46dbd61426f00))
* **db:** buddy reads: a member's Section from her reading progress (D2) ([#474](https://github.com/fabkho/libellus/issues/474)) ([2d000a6](https://github.com/fabkho/libellus/commit/2d000a651d3d65c75dbcd68887aa456cbe7f712e))
* **db:** buddy reads: rooms, members and Sections ([#473](https://github.com/fabkho/libellus/issues/473)) ([9224503](https://github.com/fabkho/libellus/commit/922450338d50f85e71242d33a9e69acbff56ce6e))


### Fixes

* **db:** a member can block a co-member of a buddy read ([#476](https://github.com/fabkho/libellus/issues/476)) ([54b5473](https://github.com/fabkho/libellus/commit/54b5473a4f3b64e1a6d73aed158f3f550d3f8351))

## [1.31.1](https://github.com/fabkho/libellus/compare/v1.31.0...v1.31.1) (2026-11-02)


### Fixes

* **e2e:** the Profile chart's flow runs on a fixed day, in three flows ([#469](https://github.com/fabkho/libellus/issues/469)) ([edb821c](https://github.com/fabkho/libellus/commit/edb821cde9a1fc8919446679616dba43fa7d6d93))

## [1.31.0](https://github.com/fabkho/libellus/compare/v1.30.0...v1.31.0) (2026-11-01)


### Features

* **brand:** the lamp rises on the way in ([#457](https://github.com/fabkho/libellus/issues/457)) ([2dd946d](https://github.com/fabkho/libellus/commit/2dd946dd1850ac8296fb81fecb3a6e955fbc288b))


### Reverts

* **brand:** the launch takeover, and the mark alone on Android's frame ([#464](https://github.com/fabkho/libellus/issues/464)) ([6358dc6](https://github.com/fabkho/libellus/commit/6358dc6021308bad5e8fe0f5c1ad896d1d8bc2f8))

## [1.30.0](https://github.com/fabkho/libellus/compare/v1.29.0...v1.30.0) (2026-11-01)


### Features

* **brand:** the Lamp over the page mark, icons and shortcuts ([#456](https://github.com/fabkho/libellus/issues/456)) ([010d63f](https://github.com/fabkho/libellus/commit/010d63fa514e344c0388fd6a6781e9a6aac39de6))
* **brand:** the launch takeover ([#459](https://github.com/fabkho/libellus/issues/459)) ([49a8be4](https://github.com/fabkho/libellus/commit/49a8be47d2c2ac101e9ac0ab0040174af0bbe180))

## [1.29.0](https://github.com/fabkho/libellus/compare/v1.28.0...v1.29.0) (2026-10-31)


### Features

* **import:** Hardcover's covers as a cover source, inside the app only (PR 3 of 3) ([#455](https://github.com/fabkho/libellus/issues/455)) ([39526d6](https://github.com/fabkho/libellus/commit/39526d6662b040848be4397808fed5ed61a9b863))
* **import:** read Hardcover's everything zip behind a flag (reader and mapping) ([#450](https://github.com/fabkho/libellus/issues/450)) ([0b47c2c](https://github.com/fabkho/libellus/commit/0b47c2cfa61818d68d4f3622c50af133a496bedc))
* **import:** the job takes a Hardcover zip's progress, ranked list order and empty lists ([#454](https://github.com/fabkho/libellus/issues/454)) ([6eab03c](https://github.com/fabkho/libellus/commit/6eab03cf705852cd1c688b4c0a4d6317e1fa54ec))

## [1.28.0](https://github.com/fabkho/libellus/compare/v1.27.0...v1.28.0) (2026-10-31)


### Features

* **profile:** the chart's capsule stays under All, its arrows walk All and the years ([#442](https://github.com/fabkho/libellus/issues/442)) ([66790e1](https://github.com/fabkho/libellus/commit/66790e11018a6db627606f3a4fdbed78b2c0f2ef))
* **web:** Sentry for errors and performance, off without a DSN ([#440](https://github.com/fabkho/libellus/issues/440)) ([805f688](https://github.com/fabkho/libellus/commit/805f6887c7c71cd0ba0a4bbe42480f5695ccec17))


### Fixes

* **stack:** make the shelf's stored cover addresses absolute against the page origin ([#444](https://github.com/fabkho/libellus/issues/444)) ([68d930e](https://github.com/fabkho/libellus/commit/68d930e904f5d3fc0f26fa460d3aa72593876be0))

## [1.27.0](https://github.com/fabkho/libellus/compare/v1.26.0...v1.27.0) (2026-10-30)


### Features

* **covers:** database for owned covers (schema, queue, reconcile, store RPCs), off by default ([#431](https://github.com/fabkho/libellus/issues/431)) ([12b5213](https://github.com/fabkho/libellus/commit/12b5213b7a50dcc220592b0837e879363f136bf1))
* **covers:** delete stored covers no Library holds (GC), off with the feature (PR 6) ([#435](https://github.com/fabkho/libellus/issues/435)) ([3e51ce5](https://github.com/fabkho/libellus/commit/3e51ce540b8c9475d73e1eae89807b86dd77d90c))
* **covers:** draw every Book cover through coverImage, the reel through coverAt ([#437](https://github.com/fabkho/libellus/issues/437)) ([4c775c3](https://github.com/fabkho/libellus/commit/4c775c3307fc8cde96c17c6bb1ecafc55f6b1b84))
* **covers:** serve own covers at /c and read them on the client, off by default ([#434](https://github.com/fabkho/libellus/issues/434)) ([14f6f6f](https://github.com/fabkho/libellus/commit/14f6f6fb05ab3fcd6f1bfb82275a731d5e5dad6f))
* **covers:** the cover-store edge function and its CI job (PR 2) ([#433](https://github.com/fabkho/libellus/issues/433)) ([5dbe89d](https://github.com/fabkho/libellus/commit/5dbe89db17fef6432abeee44b6645e4a5de501be))
* **covers:** the read path hands out cover_key / cover_widths, gated as the cover is ([#432](https://github.com/fabkho/libellus/issues/432)) ([d610c95](https://github.com/fabkho/libellus/commit/d610c95b3ba355164492d8f1ffdfbab61d5e84f1))
* **web:** the Profile chart by month or by week, with a range navigator (WP-08) ([#414](https://github.com/fabkho/libellus/issues/414)) ([a52281a](https://github.com/fabkho/libellus/commit/a52281ad2ff49be6397c847cead55dd3a6b16622))


### Fixes

* **a11y:** names that start with what the avatar, the chart and the rows draw ([#438](https://github.com/fabkho/libellus/issues/438)) ([9a115c2](https://github.com/fabkho/libellus/commit/9a115c2abacc68f558d04c1a7c21c2f8a48c4dba))

## [1.26.0](https://github.com/fabkho/libellus/compare/v1.25.2...v1.26.0) (2026-10-29)


### Features

* **prototype:** chart by month or by week with a navigator — the animated capsule (WP-08) ([#345](https://github.com/fabkho/libellus/issues/345)) ([357667d](https://github.com/fabkho/libellus/commit/357667d5e5753c85180f796162db9ce045362c3a))
* **web:** "You both read" slideshow: poster, list, Regal reel, shared figures (W4) ([#412](https://github.com/fabkho/libellus/issues/412)) ([4056f12](https://github.com/fabkho/libellus/commit/4056f1227cceda3c8529a9437f7ccd8aff95da8e))


### Performance

* **covers:** sized cover helper and an own edge cache at /cover ([#417](https://github.com/fabkho/libellus/issues/417)) ([d252117](https://github.com/fabkho/libellus/commit/d252117dca779a5b8586783b884bb7f31d3bff3f))

## [1.25.2](https://github.com/fabkho/libellus/compare/v1.25.1...v1.25.2) (2026-10-28)


### Fixes

* **web:** the header avatar shows her photo from the first frame after a tab switch ([#409](https://github.com/fabkho/libellus/issues/409)) ([dcd8759](https://github.com/fabkho/libellus/commit/dcd8759daba787fc2a6709551215494a9e1f584e))

## [1.25.1](https://github.com/fabkho/libellus/compare/v1.25.0...v1.25.1) (2026-10-23)


### Fixes

* **e2e:** the import flows wait for the feed's own subscription, and the app is reopened as a document ([#401](https://github.com/fabkho/libellus/issues/401)) ([b831f4a](https://github.com/fabkho/libellus/commit/b831f4a37dd7fc18659a4216554ebba2ad14ee32))
* **web:** the author name on a Book page always links to her page ([#404](https://github.com/fabkho/libellus/issues/404)) ([35a60fa](https://github.com/fabkho/libellus/commit/35a60faff21c9d062308aa3c8bb92cd3b40ce76c))
* **web:** the avatar's push to the Profile captures its photo in one shape and no longer freezes or skips ([#403](https://github.com/fabkho/libellus/issues/403)) ([1437d8d](https://github.com/fabkho/libellus/commit/1437d8dd461b4ea2ceeb849891b9eb15a110d7ae))

## [1.25.0](https://github.com/fabkho/libellus/compare/v1.24.2...v1.25.0) (2026-10-20)


### Features

* **import:** tell her by Web Push when the server import is done or stopped ([#398](https://github.com/fabkho/libellus/issues/398)) ([95964b6](https://github.com/fabkho/libellus/commit/95964b6118debaae8a46560af1f6faf6b7934b72))


### Fixes

* **e2e:** the flows excuse WebKit's refused reads as a page goes, and the push build carries its VAPID key ([#400](https://github.com/fabkho/libellus/issues/400)) ([7d8ffd7](https://github.com/fabkho/libellus/commit/7d8ffd76c58481e144aedf0a76e6fbac8910bcde))

## [1.24.2](https://github.com/fabkho/libellus/compare/v1.24.1...v1.24.2) (2026-10-20)


### Fixes

* **a11y:** reader controls and page turns without a tap or swipe, large text in the wheel and Add sheet, no orientation lock, axe in the light room too ([#394](https://github.com/fabkho/libellus/issues/394)) ([69e0abc](https://github.com/fabkho/libellus/commit/69e0abcca9edb2a04582182e360848cfe9f80992))
* **functions:** the service role's secret key is read from apikey, so the import job's Goodreads and DNB asks are answered in production ([#396](https://github.com/fabkho/libellus/issues/396)) ([b5e6031](https://github.com/fabkho/libellus/commit/b5e60310ece656e7c541fa1d0330277536618fda))
* **import:** the job's progress reaches the page when Realtime starts late ([#397](https://github.com/fabkho/libellus/issues/397)) ([fd2f249](https://github.com/fabkho/libellus/commit/fd2f249d80a81caf04496990d0bd6e715975bfb4))

## [1.24.1](https://github.com/fabkho/libellus/compare/v1.24.0...v1.24.1) (2026-10-20)


### Fixes

* **ci:** pin the user flows to Ubuntu 24.04; the browser cache key names the image ([#390](https://github.com/fabkho/libellus/issues/390)) ([0f19adb](https://github.com/fabkho/libellus/commit/0f19adb5efe49e49981e0348fb67b05ffb25f00c))

## [1.24.0](https://github.com/fabkho/libellus/compare/v1.23.0...v1.24.0) (2026-10-20)


### Features

* **import:** the import as a server job, part 1: jobs, rows and the chunk runner ([#329](https://github.com/fabkho/libellus/issues/329)) ([#379](https://github.com/fabkho/libellus/issues/379)) ([2aeeaeb](https://github.com/fabkho/libellus/commit/2aeeaeba400d9d29e55c2e3f2bdc80d799680180))
* **import:** the import as a server job, part 2: the shared matching and the server matching worker ([#329](https://github.com/fabkho/libellus/issues/329)) ([#382](https://github.com/fabkho/libellus/issues/382)) ([67c6a69](https://github.com/fabkho/libellus/commit/67c6a692e20d397d39f300eff4d74354a550d234))
* **import:** the import as a server job, part 3: the cover stage ([#329](https://github.com/fabkho/libellus/issues/329)) ([#385](https://github.com/fabkho/libellus/issues/385)) ([13d02b5](https://github.com/fabkho/libellus/commit/13d02b5df83ef49a10565e4022a21e19dfda7cb6))
* **import:** the import as a server job, part 4: the write phase ([#329](https://github.com/fabkho/libellus/issues/329)) ([#386](https://github.com/fabkho/libellus/issues/386)) ([9a0db34](https://github.com/fabkho/libellus/commit/9a0db34c1596a278166f2af921287507c77f0aca))
* **import:** the import as a server job, part 5: the app switches to the server job ([#329](https://github.com/fabkho/libellus/issues/329)) ([#387](https://github.com/fabkho/libellus/issues/387)) ([a8178a8](https://github.com/fabkho/libellus/commit/a8178a8a43b396e02b513c875bb5787270559c91))
* sheets, confirms and the system Back come from the UI base (wave 6a) ([#375](https://github.com/fabkho/libellus/issues/375)) ([2d79ca6](https://github.com/fabkho/libellus/commit/2d79ca66c04e2f85f858c02107458162254db349))

## [1.23.0](https://github.com/fabkho/libellus/compare/v1.22.0...v1.23.0) (2026-10-19)


### Features

* **import:** Goodreads cover search by ISBN first, whole title, then short title; empty lists never cached; shared fuzzy title rule ([#372](https://github.com/fabkho/libellus/issues/372)) ([fe9a583](https://github.com/fabkho/libellus/commit/fe9a583e14cee79f39af49a5eadd5770c8ba826e))
* **import:** Goodreads covers in their own lane; one-time Apple cover upgrade after an import ([#366](https://github.com/fabkho/libellus/issues/366)) ([#374](https://github.com/fabkho/libellus/issues/374)) ([5b7b58e](https://github.com/fabkho/libellus/commit/5b7b58ef999159c96305e05467970084d90b659d))
* **import:** one import at a time, one shared Open Library pace ([#368](https://github.com/fabkho/libellus/issues/368)) ([6bfc79e](https://github.com/fabkho/libellus/commit/6bfc79eec9759a90c39c9d654013e641a4f574f8))
* **import:** the Catalogue is the first source, by title and by ISBN ([#364](https://github.com/fabkho/libellus/issues/364)) ([45f8cac](https://github.com/fabkho/libellus/commit/45f8cac82148cb0913f7b951dca6f222b7ea0ab9))
* **import:** the import's progress on every screen, and a closed app picks it up again ([#371](https://github.com/fabkho/libellus/issues/371)) ([2c08a97](https://github.com/fabkho/libellus/commit/2c08a97ad655ad058008750db5faf19a4ddd51e9))


### Fixes

* **import:** one Open Library timeout is retried through the function; direct fallback after 3 failures, back after 60 s ([#362](https://github.com/fabkho/libellus/issues/362)) ([33e6df3](https://github.com/fabkho/libellus/commit/33e6df393cc9f02d8f3e5986692201712e97f658))

## [1.22.0](https://github.com/fabkho/libellus/compare/v1.21.1...v1.22.0) (2026-10-14)


### Features

* **app:** a new release is offered, never swapped in under the page ([#354](https://github.com/fabkho/libellus/issues/354)) ([e68b43f](https://github.com/fabkho/libellus/commit/e68b43f4be4bfa767b920332c86e3a016248e722))

## [1.21.1](https://github.com/fabkho/libellus/compare/v1.21.0...v1.21.1) (2026-10-14)


### Fixes

* **covers:** one Book, one cover: a row and the Book's page always show the same picture ([#352](https://github.com/fabkho/libellus/issues/352)) ([66f8eb6](https://github.com/fabkho/libellus/commit/66f8eb699a9af4e9fcc15f7cedac0da70b28fdf8))

## [1.21.0](https://github.com/fabkho/libellus/compare/v1.20.0...v1.21.0) (2026-10-14)


### Features

* **import:** the German National Library in the import's match ([#351](https://github.com/fabkho/libellus/issues/351)) ([40aded2](https://github.com/fabkho/libellus/commit/40aded2cbb6a2009b47e9ba282513c254fcd87ef))
* **import:** the import's Open Library through our own server, identified and paced ([#349](https://github.com/fabkho/libellus/issues/349)) ([40f504d](https://github.com/fabkho/libellus/commit/40f504d88a84d3b72619e5e4a52877ec38b73aac))


### Fixes

* **import:** match as many rows as possible to a real Book, a refusal is no miss, no cover is never probably fine ([#348](https://github.com/fabkho/libellus/issues/348)) ([bf826bf](https://github.com/fabkho/libellus/commit/bf826bffb525769af8b0150a422043dcaa42bd83))

## [1.20.0](https://github.com/fabkho/libellus/compare/v1.19.1...v1.20.0) (2026-10-13)


### Features

* **profile:** rate a book from the unrated sheet ([#346](https://github.com/fabkho/libellus/issues/346)) ([29b1268](https://github.com/fabkho/libellus/commit/29b1268e2ef126232775039a91653a60f4943f35))

## [1.19.1](https://github.com/fabkho/libellus/compare/v1.19.0...v1.19.1) (2026-10-13)


### Fixes

* **reader:** Read now on a build a release left behind says the book could not be opened ([#341](https://github.com/fabkho/libellus/issues/341)) ([cfea6d6](https://github.com/fabkho/libellus/commit/cfea6d65c241c735b6aced8c586013ea9f2870cd))

## [1.19.0](https://github.com/fabkho/libellus/compare/v1.18.1...v1.19.0) (2026-10-12)


### Features

* **profile:** links to her profiles on other platforms (Goodreads, Reado, YouTube, Instagram, TikTok) ([#339](https://github.com/fabkho/libellus/issues/339)) ([f915e6e](https://github.com/fabkho/libellus/commit/f915e6e67c81d917117b0e3f56cb0473e99b290c))
* **profile:** tap an author, a genre or "not rated yet" for those books ([#12](https://github.com/fabkho/libellus/issues/12), [#16](https://github.com/fabkho/libellus/issues/16), [#15](https://github.com/fabkho/libellus/issues/15), [#14](https://github.com/fabkho/libellus/issues/14)) ([#335](https://github.com/fabkho/libellus/issues/335)) ([50b2c82](https://github.com/fabkho/libellus/commit/50b2c822ed60f311593549d1d5de5b1908e53cbd))


### Fixes

* **profile:** a test id on the tappable author rows ([#340](https://github.com/fabkho/libellus/issues/340)) ([896ed99](https://github.com/fabkho/libellus/commit/896ed998a13f9b44b709ce5a31edc9c76040c67f))

## [1.18.1](https://github.com/fabkho/libellus/compare/v1.18.0...v1.18.1) (2026-10-12)


### Fixes

* **auth:** clear the code-sent cooldown when a member deletes her account ([#336](https://github.com/fabkho/libellus/issues/336)) ([c5bfdad](https://github.com/fabkho/libellus/commit/c5bfdadbb55917c09998de483dbfda1f73ca6f71))

## [1.18.0](https://github.com/fabkho/libellus/compare/v1.17.0...v1.18.0) (2026-10-12)


### Features

* **import:** Goodreads as the last-resort cover source (flagged, owner decides on terms) ([#327](https://github.com/fabkho/libellus/issues/327)) ([0a07d1c](https://github.com/fabkho/libellus/commit/0a07d1ca97dd7be8c2eb56569dd3462df8913256))
* **import:** mergeSources, the field-level merge with provenance (one module, Vitest) ([#328](https://github.com/fabkho/libellus/issues/328)) ([d2162d1](https://github.com/fabkho/libellus/commit/d2162d1ebc98cb1e0e07f09f04ee7d3e1dd56773))


### Fixes

* sign-in 'code just sent' cooldown, shelf Try again ([#332](https://github.com/fabkho/libellus/issues/332)) ([b21f9d4](https://github.com/fabkho/libellus/commit/b21f9d4ab8266b4c1005808794265a29809270fc))

## [1.17.0](https://github.com/fabkho/libellus/compare/v1.16.0...v1.17.0) (2026-10-12)


### Features

* **i18n:** German outside the app shell: mails, link previews, manifest, lock ([#324](https://github.com/fabkho/libellus/issues/324)) ([844f632](https://github.com/fabkho/libellus/commit/844f63294691f6810c87afb2bbcc920a03759c59))
* **import:** covers: lost-at-write fix, one ranking (ebook route), low-res accepted, fill for Catalogue and Manual books ([#326](https://github.com/fabkho/libellus/issues/326)) ([438b0d9](https://github.com/fabkho/libellus/commit/438b0d9f61014ff3bb13e5f0de531633b8aced28))

## [1.16.0](https://github.com/fabkho/libellus/compare/v1.15.1...v1.16.0) (2026-10-12)


### Features

* **profile:** the reads sheet shows its rows in pages and one switch says what each sheet lists ([#322](https://github.com/fabkho/libellus/issues/322)) ([c3c42fa](https://github.com/fabkho/libellus/commit/c3c42fa5e642818412f5c074234195bc10bf34f9))
* **profile:** the year in review shows every five-star book, not one favourite ([#321](https://github.com/fabkho/libellus/issues/321)) ([632ffa4](https://github.com/fabkho/libellus/commit/632ffa4ec63e430d8d743fba11c13b06a6f3af16))


### Fixes

* **e2e:** wait for &lt;html lang&gt; and for requests in flight, the two races that stopped release 1.15.1 ([#320](https://github.com/fabkho/libellus/issues/320)) ([61328b0](https://github.com/fabkho/libellus/commit/61328b0ba8a32c5996b0e89c0a956278cc7c6f21))

## [1.15.1](https://github.com/fabkho/libellus/compare/v1.15.0...v1.15.1) (2026-10-12)


### Fixes

* **catalogue:** the check keeps what a Book has when its source says nothing ([#317](https://github.com/fabkho/libellus/issues/317)) ([a5c92e9](https://github.com/fabkho/libellus/commit/a5c92e9310da169033391ed5bea7263b0a09a1db))
* **friends:** feed rows keep 24 px targets ([#318](https://github.com/fabkho/libellus/issues/318)) ([4ffbc7d](https://github.com/fabkho/libellus/commit/4ffbc7d527b000a5f4c563edb1230abb18366605))

## [1.15.0](https://github.com/fabkho/libellus/compare/v1.14.0...v1.15.0) (2026-10-11)


### Features

* **collections:** a + on the Collection page to add from search, and a sort for its books ([#313](https://github.com/fabkho/libellus/issues/313)) ([a9ec02d](https://github.com/fabkho/libellus/commit/a9ec02d70f92e0dd93740bc4f8f873b7e535a5f2))
* **friends:** compact feed rows, three lines beside a 40 px cover ([#314](https://github.com/fabkho/libellus/issues/314)) ([8729daa](https://github.com/fabkho/libellus/commit/8729daa048c83b96c4399d5ab9345cf74683fad4))
* **import:** fill missing covers in the background while the import runs ([#315](https://github.com/fabkho/libellus/issues/315)) ([fa46650](https://github.com/fabkho/libellus/commit/fa466500757e53ce3cad0209addcbb310162c268))
* **import:** Reado import, stage 1 (finished pile, shelves, Collections) ([#294](https://github.com/fabkho/libellus/issues/294)) ([6530ad0](https://github.com/fabkho/libellus/commit/6530ad08a3ab71f11f6a0b6059f8a45846fed8bb))
* **profile:** tap your name on the Profile to edit it ([#310](https://github.com/fabkho/libellus/issues/310)) ([14a71eb](https://github.com/fabkho/libellus/commit/14a71ebcbbb61f7d59713d189c85871287fb8093))


### Fixes

* **profile:** name the member in her authors title, drop the in-review pill ([#309](https://github.com/fabkho/libellus/issues/309)) ([e90f699](https://github.com/fabkho/libellus/commit/e90f69953afe84a51f19940ae379af53dea797b6))

## [1.14.0](https://github.com/fabkho/libellus/compare/v1.13.0...v1.14.0) (2026-10-11)


### Features

* **editions:** German editions from the German National Library for the scan, ISBN lookups and the edition picker ([#307](https://github.com/fabkho/libellus/issues/307)) ([50b1e75](https://github.com/fabkho/libellus/commit/50b1e75fab92af2e139e8c8c2edbbf3db3d08fb6))


### Fixes

* **import:** Goodreads import reaches the preview, matches the right volume and edits less to review ([#303](https://github.com/fabkho/libellus/issues/303)) ([a5b6225](https://github.com/fabkho/libellus/commit/a5b6225a3ec541a944dc03b1191389f470a17d6e))

## [1.13.0](https://github.com/fabkho/libellus/compare/v1.12.2...v1.13.0) (2026-10-11)


### Features

* **collections:** list Collections by last edited, most recently edited first ([#302](https://github.com/fabkho/libellus/issues/302)) ([a5d1dd8](https://github.com/fabkho/libellus/commit/a5d1dd8fe7982a4c22d3e5c02f012447966e6c3a))
* **friends:** a Friends tab in the tab bar, on by default, switchable in Profile ([#298](https://github.com/fabkho/libellus/issues/298)) ([3be8542](https://github.com/fabkho/libellus/commit/3be8542b0c6270bb72e2b8966eedb8448eeb328e))
* **history:** 'more' under a cut review in the reading history ([#301](https://github.com/fabkho/libellus/issues/301)) ([06256a9](https://github.com/fabkho/libellus/commit/06256a977c64747c4a3d36a02212fd06625a17d4))
* **i18n:** German is registered: phone language, Profile language row, Intl formatting, 390 px pass ([#296](https://github.com/fabkho/libellus/issues/296)) ([7dfc80d](https://github.com/fabkho/libellus/commit/7dfc80d4239927a8b7057205e9c0e253237a996b))
* **profile:** Your shelf right under the ratings ([#299](https://github.com/fabkho/libellus/issues/299)) ([237b666](https://github.com/fabkho/libellus/commit/237b6669e0e9e69b38def5de24e70bd293c54bff))
* **shelf:** no loading pile; the Stack arrives with Regal's entrance, like the row ([473d136](https://github.com/fabkho/libellus/commit/473d1368a34edad3cf84b0ce53201ab6eb1d2d66))


### Fixes

* **series:** split volumes ("..., part N") are not series members ([#297](https://github.com/fabkho/libellus/issues/297)) ([22f1bb4](https://github.com/fabkho/libellus/commit/22f1bb42be2c8eea4114e8d0c6d705db8e0faa88))
* **shelf:** a member's shelf waits for her Books' blurbs, so every back is printed with one; her row never shows the published file meanwhile ([284cf28](https://github.com/fabkho/libellus/commit/284cf285fb80c581dbc3f4e9e036d15d8f931e89))

## [1.12.2](https://github.com/fabkho/libellus/compare/v1.12.1...v1.12.2) (2026-10-11)


### Fixes

* **test:** give the v2a feed assertions the whole page ([1d8932a](https://github.com/fabkho/libellus/commit/1d8932a8ba27885dde7c1805ebe3b42b5a2428f7))
* **test:** give the v2a feed assertions the whole page ([78f53d9](https://github.com/fabkho/libellus/commit/78f53d97f01d8c57b192ade8f8da6ec27e2906f9))

## [1.12.1](https://github.com/fabkho/libellus/compare/v1.12.0...v1.12.1) (2026-10-11)


### Fixes

* **import:** match an Apple title that carries its series after a hyphen ([0595747](https://github.com/fabkho/libellus/commit/05957473a66aee4f9d8835e5e071cb572ffeade0))
* **import:** match an Apple title that carries its series after a hyphen ([ddf2826](https://github.com/fabkho/libellus/commit/ddf282688e703dd6aec216f23993be61f0cd62d1)), closes [#17](https://github.com/fabkho/libellus/issues/17)

## [1.12.0](https://github.com/fabkho/libellus/compare/v1.11.0...v1.12.0) (2026-10-11)


### Features

* **social:** Version 2a — likes, spoilers, In your circle, Your reviews, checked Catalogue ([3d84301](https://github.com/fabkho/libellus/commit/3d8430115d971a294445f4ed79c462759ca3ce01))


### Fixes

* **book:** the page shows the description a search result brought until the check writes one ([4fb7df4](https://github.com/fabkho/libellus/commit/4fb7df4098096cf3c54d9fa50fc8fb86f0cf8f83))
* **catalogue-check:** strip tags by walking the text, not by a pattern CodeQL reports ([207b20f](https://github.com/fabkho/libellus/commit/207b20f410e602a8f0e41d08a4593898c9058b3d))
* **catalogue-check:** strip tags until the text stops changing, and escape every comma ([bf526fa](https://github.com/fabkho/libellus/commit/bf526fa0e8e724f0a250dbf40deecb81836a78e0))

## [1.11.0](https://github.com/fabkho/libellus/compare/v1.10.0...v1.11.0) (2026-10-11)


### Features

* **legal:** fill the privacy notice's last placeholders ([9364650](https://github.com/fabkho/libellus/commit/9364650afb48e6040783ba241a5ae40040913606))
* **legal:** postpone the imprint, ship the privacy notice alone ([712c81b](https://github.com/fabkho/libellus/commit/712c81bd7d1f7e8b6d11b20364cb620a807f7b01))
* **legal:** privacy notice and imprint (draft text) ([d866535](https://github.com/fabkho/libellus/commit/d86653541debb219db8e2ef6fcbe3c50754ff087))

## [1.10.0](https://github.com/fabkho/libellus/compare/v1.9.2...v1.10.0) (2026-10-11)


### Features

* **contact:** report a problem or ask for a feature from Profile ([84d91e1](https://github.com/fabkho/libellus/commit/84d91e11bbae3395b8eeba11a55ad3e38e6304ce))
* **contact:** report a problem or ask for a feature from Profile ([2a78852](https://github.com/fabkho/libellus/commit/2a7885288556269fe1a7fb419ee3f0355e240b97))


### Fixes

* **build:** install the Regal layer with its own workspace ([07d4214](https://github.com/fabkho/libellus/commit/07d4214eaf50f4d0d0f4b481422109598fc1f616))


### Performance

* **auth:** draw the sign-in wall's covers after the form, preconnect to the API ([9bc2350](https://github.com/fabkho/libellus/commit/9bc23501159017ab95bba90e1134d26085c5d9fb))
* **auth:** sign-in wall covers after the form, preconnect to the API ([150acbf](https://github.com/fabkho/libellus/commit/150acbf4ad51a9137553d57577bd56e25c25a479))
* do not disable certificate validation in the wall measurement script ([827daac](https://github.com/fabkho/libellus/commit/827daac14271caca51eebce36689853f24525e0b))

## [1.9.2](https://github.com/fabkho/libellus/compare/v1.9.1...v1.9.2) (2026-10-10)


### Fixes

* **security:** a shared ebook is imported only after the member taps Add (F4) ([b17acd3](https://github.com/fabkho/libellus/commit/b17acd33cad1256f9de54759ce732fd7d13a2760))
* **security:** bound the search_books query to 200 characters (F14) ([1515122](https://github.com/fabkho/libellus/commit/15151224a48a4bffcece8265be222ea89bb12cf6))
* **security:** Catalogue input: cover host list, Open Library keys, search query bound (F1, F17, F14) ([c1e55e1](https://github.com/fabkho/libellus/commit/c1e55e173dcae3808502ebfaa94be239b63c4b81))
* **security:** constrain Open Library keys on books (F17) ([cfd4e79](https://github.com/fabkho/libellus/commit/cfd4e7968b106d234ac3cfeb40bd7f3b1a5c26b0))
* **security:** Dependabot version updates for npm and github-actions (F7) ([bf48c7c](https://github.com/fabkho/libellus/commit/bf48c7ceea5671dd5b20e5e5eacc48d674d6bef2))
* **security:** docs for a public repository: third-party terms, no 'private repository' statements, neutral wording (F22, F23, F24) ([fdce2bc](https://github.com/fabkho/libellus/commit/fdce2bc5b8f19d01a186129b89067ee852d11f96))
* **security:** forget every device key and cache on sign-out and on a dead session (F10, F11) ([11d3a23](https://github.com/fabkho/libellus/commit/11d3a23583e2b59cb40c97e41c590b9987e04132))
* **security:** Goodreads hardening, package B (F2, F3, F15, F16, F18, I1, I2) ([e0d1bb9](https://github.com/fabkho/libellus/commit/e0d1bb93a907aa8fc714786189d8f2e01986d39a))
* **security:** goodreads-rating cache, bounds, rate limit; close the title cache (F2, F3, F15, F16, I1, I2) ([7c0e992](https://github.com/fabkho/libellus/commit/7c0e992de3cfee488073013fa03c88fc1e5882db))
* **security:** never ask Goodreads by title for a Manual book (F3) ([f18f087](https://github.com/fabkho/libellus/commit/f18f087edf6e9870a9f83e102614c6f867c14cc6))
* **security:** no account-wide secret in pull request jobs (F8) ([2727c74](https://github.com/fabkho/libellus/commit/2727c740fc0541d078e6b726d808b0e5d09a9a8b))
* **security:** per-member rate limit on enrich, constant-time secret check (F16, I1) ([3caab89](https://github.com/fabkho/libellus/commit/3caab890a09f5c1ceb7331c9d50d14d08359b044))
* **security:** pin third-party actions by full commit SHA (F6) ([85c40d2](https://github.com/fabkho/libellus/commit/85c40d2ca0f8295785294dc61d275c3225df8197))
* **security:** reading-page-og fetches covers only from the cover hosts, redirects hop by hop (F18) ([834afc2](https://github.com/fabkho/libellus/commit/834afc23f4ac82175cc81577084772e765238672))
* **security:** refuse a Catalogue cover off the host allow-list (F1) ([fb8bcfe](https://github.com/fabkho/libellus/commit/fb8bcfe2737f41f44bdb88ceeaa3eaf8d02a055a))
* **security:** repository and public-repo hygiene (F5-F8, F12, F20-F24) ([caa5f89](https://github.com/fabkho/libellus/commit/caa5f89158cf66f6a52adc014b251ff27fb320dd))
* **security:** robots.txt and .well-known/security.txt (F12) ([82047af](https://github.com/fabkho/libellus/commit/82047af537c3b4c378a713f97d7b476f55482369))
* **security:** share target confirmation, device data after sign-out and a dead session (F4, F10, F11) ([4e1166d](https://github.com/fabkho/libellus/commit/4e1166d3985b3d63233bd4e1ac2409839623c90f))

## [1.9.1](https://github.com/fabkho/libellus/compare/v1.9.0...v1.9.1) (2026-10-10)


### Fixes

* **web:** a failed reader prefetch must not break Read now ([3179f1f](https://github.com/fabkho/libellus/commit/3179f1f9e8a1c4529d0d2b31f1d9334d9beb5cf2))
* **web:** More from the author shows the author's newest works ([f8e5529](https://github.com/fabkho/libellus/commit/f8e5529c4aec98fc893162ca7b6c575f6ea45298))
* **web:** More from the author shows the author's newest works ([a1a4a44](https://github.com/fabkho/libellus/commit/a1a4a44f614eac2416686325f9236ced9d858fc7))


### Performance

* **web:** bundle trims (F1 sign-in guard, F2 vitals chunk, F4 Options API) ([ea340c9](https://github.com/fabkho/libellus/commit/ea340c92be92e12cc1ecfd7b9bd009fb706818d9))
* **web:** ebook reader out of the precache, fetched ahead for members with ebooks ([6949cc4](https://github.com/fabkho/libellus/commit/6949cc441b4309d1d5e57382f6b3d5e70c34fcc7))
* **web:** lazy images audited, message compiler dropped, list measurement scripts ([63dd8b9](https://github.com/fabkho/libellus/commit/63dd8b94b21ecdd238b78021a5ea9dcc8366a04e))
* **web:** take the ebook reader out of the precache and fetch it ahead for members who use ebooks ([d4a9a37](https://github.com/fabkho/libellus/commit/d4a9a37f483317e125c03df762ba2b02aeb9ad9c))

## [1.9.0](https://github.com/fabkho/libellus/compare/v1.8.0...v1.9.0) (2026-10-10)


### Features

* **collections:** bookends instead of a bare rectangle in the Library's Collections row ([d98d3a3](https://github.com/fabkho/libellus/commit/d98d3a358a36d557cf976c0596333036d63bb141))
* **collections:** bookends instead of a bare rectangle in the Library's Collections row ([565e95a](https://github.com/fabkho/libellus/commit/565e95a95cb72ccf2387bb0fbf8b999455ca2161))


### Fixes

* **library:** read every row of the Library past PostgREST's 1,000-row cap ([a59481c](https://github.com/fabkho/libellus/commit/a59481ca03218c1d2b522c9d1f13ad47e256da19))


### Performance

* **client:** Profile, genres and Collections list are not refetched on a quick revisit ([93ee2c4](https://github.com/fabkho/libellus/commit/93ee2c430ed6e5de47c378cf59f4b8223c6754ed))
* page the Library past 1,000 rows, gate Profile/genres/Collections refetches (F4) ([8d890db](https://github.com/fabkho/libellus/commit/8d890db450245fc110e49fce69d5f8f3c1027b4e))

## [1.8.0](https://github.com/fabkho/libellus/compare/v1.7.0...v1.8.0) (2026-10-10)


### Features

* **book:** the hero cover leans under the finger ([8e75565](https://github.com/fabkho/libellus/commit/8e755659049703fe7622fb0ebf937fd1fe6f44ba))


### Fixes

* **library:** load the Library one read at a time ([c30d65b](https://github.com/fabkho/libellus/commit/c30d65b3356c39d3a9bfab0b17bb91b8174ad8b6))
* **library:** one Library read at a time; measure the flight over many round-trips (A10) ([fa5a338](https://github.com/fabkho/libellus/commit/fa5a338ab76c748a8b405532b5eb64fe84dd0076))


### Performance

* **db:** Home's two series lists from one call (F5) ([e44577f](https://github.com/fabkho/libellus/commit/e44577f9a5d63c99aaec535103bc125d51657557))
* Library payload and refetch (F4), one call for Home's series (F5) ([f278d3c](https://github.com/fabkho/libellus/commit/f278d3c2cfb1240e498ee1cbd7bb4f4d6ce29608))
* **web:** decode a cover's thumbhash once, not on every mount ([d763860](https://github.com/fabkho/libellus/commit/d763860ef75ffa099d1a1f0ff376d4d1fafa3a57))
* **web:** leave Supabase Realtime out of the build ([e76fb96](https://github.com/fabkho/libellus/commit/e76fb9629efed7467bb78fbf7a6f62940b2c2b97))
* **web:** no prefetch links for the route chunks ([4c117ec](https://github.com/fabkho/libellus/commit/4c117eca18d65c9511c64e1934edca299037f910))
* **web:** startup bundle and boot fixes (Realtime stub, thumbhash cache, no prefetch, grain) ([3e7c17a](https://github.com/fabkho/libellus/commit/3e7c17ac0c2f2dcf6968d345b6cc4719aad08ee3))
* **web:** the film grain is an inline SVG, so it is not the LCP element ([173d625](https://github.com/fabkho/libellus/commit/173d625bdd2127ce45f58db0418ee3f363896d49))
* **web:** the lists leave the description out and a fresh Library is not read again (F4) ([7db03ca](https://github.com/fabkho/libellus/commit/7db03ca350936eaf74a6670bd35ac65079a86636))

## [1.7.0](https://github.com/fabkho/libellus/compare/v1.6.0...v1.7.0) (2026-10-10)


### Features

* **covers:** offer Apple covers at their neighbouring sizes with srcset and sizes ([d52d40d](https://github.com/fabkho/libellus/commit/d52d40d2d100e7b24f2fb1b0fa93088da2b3b0f8))
* **goodreads:** rate Books without an ISBN by title and author ([5ceff67](https://github.com/fabkho/libellus/commit/5ceff67936233a6950860d7a833f46b50eb9bfbe))
* **goodreads:** rate Books without an ISBN by title and author, misses kept 7 days ([275b601](https://github.com/fabkho/libellus/commit/275b6018a8768ff72885e162b43b518392e580d7))
* **social:** keyset paging for People's Following and Followers ([57a60d7](https://github.com/fabkho/libellus/commit/57a60d7a23ef634fe4fd0a283045cfc659aa1818))
* **social:** People loads the next page when the end of a list shows ([6880ea9](https://github.com/fabkho/libellus/commit/6880ea96bbf2f9a122cb7f63727ff31eec9285de))
* **social:** the member profile's See all say how many, as the shelf's does ([5461a3e](https://github.com/fabkho/libellus/commit/5461a3e5b9440245cf6e30f9afe7f9d138895321))
* **social:** v1.1 — HTTP codes, People paging, page-error guard, polish ([67545bb](https://github.com/fabkho/libellus/commit/67545bb74752c8fa47751262ace81b00e9c46726))
* **web:** author page lists standalone and other works newest first ([22c87b6](https://github.com/fabkho/libellus/commit/22c87b68266042b532fc2d28ae65eb22acaf2a8a))
* **web:** author works newest first; muted series open in place on Home ([65335c6](https://github.com/fabkho/libellus/commit/65335c69349f55bb8d3d4bc3165d5e594c74883d))
* **web:** Change edition for a Book that is not in the Library ([678d45a](https://github.com/fabkho/libellus/commit/678d45a072fd4bada7b013e733b370e9b8d56cdd))
* **web:** Change edition for a Book that is not in the Library ([b96c42a](https://github.com/fabkho/libellus/commit/b96c42a21cdba5dcb6db280d609932407c69ea51))
* **web:** Home's series pill says how many series are open and opens the sheet ([004a4fe](https://github.com/fabkho/libellus/commit/004a4fe08ec0552217fa06685b78c884b2c03eae))


### Fixes

* **covers:** a cover in view is not replaced by another artwork unless it fails ([0157deb](https://github.com/fabkho/libellus/commit/0157deb4f34819b2ce6dc52ed9abe8ba00d53fdf))
* **social:** raise the named refusals with PostgREST's HTTP codes ([f9ef6d6](https://github.com/fabkho/libellus/commit/f9ef6d67b83c559d5fe4954a7df554f747f10c87))
* **ui:** a sheet's fallback field focus waits for the panel to stop moving ([1a2c9d2](https://github.com/fabkho/libellus/commit/1a2c9d26148b8c62c837acacfff7c2650b143f58))
* **ui:** dim the Android status bar with a sheet's scrim ([a8b6982](https://github.com/fabkho/libellus/commit/a8b69821843b3e18c959ca8fb63a4d4f5ac8ba18))
* **ui:** dim the status bar with a sheet's scrim on Android ([fad6570](https://github.com/fabkho/libellus/commit/fad657065f7017dbaaf80d8e8027810252f69787))
* **web:** a sheet's field takes focus once the sheet has finished rising ([23efb45](https://github.com/fabkho/libellus/commit/23efb451e1827544d810d50fe0a3208bc8060db3))
* **web:** a sheet's field takes focus once the sheet has finished rising ([c497cb5](https://github.com/fabkho/libellus/commit/c497cb5b094bc5b23380c9b53a132d77c3bff927))
* **web:** a two-digit batch in the feed keeps to one line at 390 px ([b3a0837](https://github.com/fabkho/libellus/commit/b3a0837512f24425ca338feea3230961a58caa68))
* **web:** drop the format row's hint from Change edition ([7acb421](https://github.com/fabkho/libellus/commit/7acb421d2ebf1a3a23e737a591c366e586cbe00d))
* **web:** sheet focus waits for the rise, and the status-bar dim reads 8-digit hex ([4379b39](https://github.com/fabkho/libellus/commit/4379b391928f9afe31c048bf64be40e1294427f9))
* **web:** the status-bar dim reads the minifier's 8-digit hex ([3443d00](https://github.com/fabkho/libellus/commit/3443d00ef6c4d044957dda0ee3a69de96e971483))


### Performance

* **covers:** ready the covers of More from the author before their rows are seen ([dec897f](https://github.com/fabkho/libellus/commit/dec897f78d7a26325bdc6899b3a53ea4af87235b))
* **covers:** srcset, covers that stay, ready covers in More from the author ([cdf040d](https://github.com/fabkho/libellus/commit/cdf040d43feb7bcd8d82a17914e2fa3e20fc061d))
* **db:** import title index, social FK indexes, cron log purge, muted list shortcut ([ef2c8af](https://github.com/fabkho/libellus/commit/ef2c8af55e18bf9a86d016c152ba72c26bb16513))
* **db:** index blocks.blocked_id and follow_link_views.member_id ([ae167d4](https://github.com/fabkho/libellus/commit/ae167d4c756dcddad923d32e4cbba5cb08e0b90b))
* **db:** index work_title_key(title) for import_books' title match ([7d2c915](https://github.com/fabkho/libellus/commit/7d2c91558ac7ac2ab3a643d0b30c83b79cdabb82))
* **db:** muted_series_list skips the series chain when nothing is muted ([e0b0f74](https://github.com/fabkho/libellus/commit/e0b0f7466f375934312cf8f001755efa28bada32))
* **db:** purge pg_cron's run log after 7 days ([ca9af6e](https://github.com/fabkho/libellus/commit/ca9af6e1d20a9d6adf7a59683d7008477aad6e41))
* **db:** search_books matches against stored, indexed words ([c882b5b](https://github.com/fabkho/libellus/commit/c882b5bdd39181b9aec8b7d8a02c0f6a9fbde9cf))
* **db:** search_books uses an index (F1): definer function over stored search words ([c06af30](https://github.com/fabkho/libellus/commit/c06af30f68403ad80e9b2eff59b3eb57e080df2a))

## [1.6.0](https://github.com/fabkho/libellus/compare/v1.5.1...v1.6.0) (2026-10-09)


### Features

* **book:** more from the author ([3e3eff1](https://github.com/fabkho/libellus/commit/3e3eff13f2a370459113e8d3c99e26d1b7e449fd))
* **book:** more from the author, a first section below About ([c526ae7](https://github.com/fabkho/libellus/commit/c526ae710fd7411ceba7c5c939698cf1c8ef1c6a))
* **book:** pick an author's other works for the Book page ([1f34585](https://github.com/fabkho/libellus/commit/1f345854e34dca207c7eb4b5b201911adb55076e))
* **db:** following, requests and blocking (social v1, D2) ([f4669c2](https://github.com/fabkho/libellus/commit/f4669c22a6ee9d5eb8aa60cca5fd6e7c44de0d5c))
* **db:** mute a started series ([fda549c](https://github.com/fabkho/libellus/commit/fda549cddd61b7fe9f3a31c953a24025dbd22579))
* **db:** social settings, follows and blocks (social v1, D1) ([1d9232b](https://github.com/fabkho/libellus/commit/1d9232b1c9d1eb8499913e0d4685cd9d631c5396))
* **db:** the activity a member's reading writes (social v1, D3) ([4418245](https://github.com/fabkho/libellus/commit/4418245b19f1a82fa91c12f8c7fa73a4df0946d7))
* **db:** what a member reads of others (social v1, D4) ([f6f9f2e](https://github.com/fabkho/libellus/commit/f6f9f2e9411260b0984a4e59a08aa2cd4ccc18fe))
* **home:** mute a started series ([6332b31](https://github.com/fabkho/libellus/commit/6332b31a520a896ac445a462778ead9b4a13df42))
* **home:** mute a started series from its row ([0009a15](https://github.com/fabkho/libellus/commit/0009a15499be81835d7efffe21b4646789c80bcb))
* **social:** a follow link opens where it should, signed in or not (social v1, U2) ([f24707e](https://github.com/fabkho/libellus/commit/f24707ef0947641962fccb99e13d66d425fbb54f))
* **social:** a follow request waits at the top of Your circle on Home ([fa4b4ef](https://github.com/fabkho/libellus/commit/fa4b4efdd6ca2263deefa767873c58476d6d96da))
* **social:** a lamp dot on the avatar while a follow request waits (social v1, U3) ([5bc60e5](https://github.com/fabkho/libellus/commit/5bc60e57eb8775d3c7b25365c5b9002c1a88b087))
* **social:** a member's figures, from the same rows as one's own (social v1, W3) ([1e5b872](https://github.com/fabkho/libellus/commit/1e5b872ba8b808cca8c852f7512c21974f09c74d))
* **social:** a member's profile and her year in review (social v1, U4) ([fa07f41](https://github.com/fabkho/libellus/commit/fa07f41442824eb2682ad40ae27dda46af9b94cb))
* **social:** her figures follow her Ratings switch (social v1, U4) ([6c5455c](https://github.com/fabkho/libellus/commit/6c5455c685400e8d96fa32af31c177eb4bfa61e5))
* **social:** her privacy and her follow link on the Profile (social v1, U1) ([c472803](https://github.com/fabkho/libellus/commit/c47280302757792d0b2a77371884d92a3099fa34))
* **social:** hide a Book from followers in its options (social v1, U6) ([0004a8d](https://github.com/fabkho/libellus/commit/0004a8d96f47d1e2744a1f6cd79974a82f30bae5))
* **social:** hide a Book from followers, offline too (social v1, W3) ([ca082f4](https://github.com/fabkho/libellus/commit/ca082f4580c9fb4d291353bb5efea29b62df14f2))
* **social:** members' photos in their avatars, and the follow link from the empty feed ([80f4e95](https://github.com/fabkho/libellus/commit/80f4e95719e879333c032725ffb6109cbf805fad))
* **social:** People, follow requests and blocking (social v1, U3) ([9a48da6](https://github.com/fabkho/libellus/commit/9a48da6fd2304194524bc0a07137e64c5a3b2825))
* **social:** Recently finished shows the newest 3, See all opens the rest in a sheet ([4fecf20](https://github.com/fabkho/libellus/commit/4fecf20e35cf9d9cb1029abcccb7207a2cf24019))
* **social:** social v1 — follow friends, see their reading ([02a900c](https://github.com/fabkho/libellus/commit/02a900c6de93b6eb81a2a6279bf3f3c95b741f63))
* **social:** the ⋯ on a member's profile opens the member sheet ([999291d](https://github.com/fabkho/libellus/commit/999291d38a67ab1f3bb84293dce50caeb0f4f76e))
* **social:** the blocks of a member's profile (social v1, U4) ([d370edf](https://github.com/fabkho/libellus/commit/d370edfd39b9e43a3748466678a53b452dbd74bc))
* **social:** the feed page, its rows, batches and sheet (social v1, U5) ([8099e4c](https://github.com/fabkho/libellus/commit/8099e4c42334cbc2eb09882fffe70a7743176c00))
* **social:** the feed's repository and its batching (social v1, W2) ([ea2dc8e](https://github.com/fabkho/libellus/commit/ea2dc8e3ff36fbdac1868d8465917c5f2ed357fa))
* **social:** the feed's store and what the screens decide (social v1, U5) ([1d10f57](https://github.com/fabkho/libellus/commit/1d10f578fa2b61940f4b2d68fd7f8a3534759935))
* **social:** the photos of the people in her circle (social v1, U7) ([b342e5a](https://github.com/fabkho/libellus/commit/b342e5a6260449bfb1c742d8446e8ad1a0786f6c))
* **social:** the repository of following (social v1, W1) ([54db98e](https://github.com/fabkho/libellus/commit/54db98e1f4434e3c919aeb3b77b7cdebe5330498))
* **social:** the shapes the social repositories share ([c7546a9](https://github.com/fabkho/libellus/commit/c7546a9db925cb31e5986f580fe34225f21838c6))
* **social:** the store and rules behind a member's profile (social v1, U4) ([82015e1](https://github.com/fabkho/libellus/commit/82015e18e92ac3fe76d0bf91cee386bc800ef76f))
* **social:** the store of following and the Friends rows' rules (social v1, U1) ([91f282e](https://github.com/fabkho/libellus/commit/91f282e88f6878cd65f5d71f2660676d22c7e1de))
* **social:** the words of following and the feed (social v1, W4) ([847acbd](https://github.com/fabkho/libellus/commit/847acbd326a811bd1feddd20552fd80fd8027e0b))
* **social:** what People and the member sheet decide (social v1, U3) ([d6d462a](https://github.com/fabkho/libellus/commit/d6d462a4b98000701d82cc5e344d18301e36d232))
* **social:** Your circle as the first row of the Profile's Friends block ([c603f87](https://github.com/fabkho/libellus/commit/c603f87a57a613da4fe2d53e3f1daa44cef2ec0f))
* **social:** Your circle on Home (social v1, U5) ([faf6a07](https://github.com/fabkho/libellus/commit/faf6a072f452d20f6dc2c53e3ae60c76620f117e))
* **vitals:** build long animation frame reports ([db8884e](https://github.com/fabkho/libellus/commit/db8884e3e996b6786e962cbf4d03c7745610f17d))
* **vitals:** observe long animation frames once idle ([be9861a](https://github.com/fabkho/libellus/commit/be9861abb85708cfcfc1251a92492bb810798c28))
* **vitals:** report long animation frames ([0b7f27c](https://github.com/fabkho/libellus/commit/0b7f27c1e421e0bb5b6ae6096b056a959350e393))
* **web:** decide Your circle's card and rows in a pure function ([0d177c6](https://github.com/fabkho/libellus/commit/0d177c690133b6b801afe6b578d8aa6b0d32916a))
* **web:** link Your circle's title to the feed, and show it on an empty Home ([74bac7f](https://github.com/fabkho/libellus/commit/74bac7fec664679eda6700ad70dcc29dc64828cc))
* **web:** mute and unmute a series in the series repository and store ([478ec20](https://github.com/fabkho/libellus/commit/478ec201928426e583c20a4b258e01d5580e1852))
* **web:** Your circle on Home as a request, a finished-book card and one row per member ([c6154d3](https://github.com/fabkho/libellus/commit/c6154d3c5404c33f966421f7c11bd5a8e20a8371))


### Fixes

* **book:** late series line and Goodreads rating wait for the cover's flight ([d2f81a9](https://github.com/fabkho/libellus/commit/d2f81a956e00e4994609c7dee4b6c92b5dc044a4))
* **book:** late series line and Goodreads rating wait for the cover's flight ([28b900e](https://github.com/fabkho/libellus/commit/28b900e269b51ecf446120820cc9d68835853705))
* **db:** close what gate 1 found in the social migrations (social v1, D5) ([ed59977](https://github.com/fabkho/libellus/commit/ed599777d9f746f73b9566d31d94012af12f04dc))
* **db:** S1 security round, covers of Catalogue Books, follow_target lock, follow before limits ([0bd6698](https://github.com/fabkho/libellus/commit/0bd669830323c4bb5bb5b39e95e3458de91b017a))
* **db:** social gate 2 — typed covers, follow/block race, avatar folder, reviewed rows ([f3e3d7b](https://github.com/fabkho/libellus/commit/f3e3d7b5194604a37b585384a9d94ac5ef5e04f3))
* **errors:** a follow link with a trailing slash goes in by its pattern too ([1049552](https://github.com/fabkho/libellus/commit/10495527ae79e59099c60c8652d2a16bae8c18d6))
* **errors:** report a member's page and a follow link by their pattern (social v1, W5) ([d999ee4](https://github.com/fabkho/libellus/commit/d999ee4082d488aff5ca99d85e8569ba54e71079))
* **social:** setHidden is the Library store's own function, not inside setReadAs ([e6e91d8](https://github.com/fabkho/libellus/commit/e6e91d87f7369341c2b6b185501d478994b5a255))
* **vitals:** an interaction frame is one that handled an event ([e1f87a9](https://github.com/fabkho/libellus/commit/e1f87a95f9ed4ece17f112c2dfdb4efa57966d87))
* **web:** a call that got no answer reads as offline in Following and the feed ([a284c15](https://github.com/fabkho/libellus/commit/a284c159c959931e5b9506af5300aed46c6e74bd))
* **web:** a feed row's member and title links reach 44 px ([dd5ee51](https://github.com/fabkho/libellus/commit/dd5ee51cd5ddd6699a52f998d1a3692659d91181))
* **web:** a figures read that failed no longer looks like a dead link ([12f85f6](https://github.com/fabkho/libellus/commit/12f85f6a630792a14886cf3dd34dd139b0949057))
* **web:** a follower cannot open another member's Manual book from her figures ([d2d6163](https://github.com/fabkho/libellus/commit/d2d616339c6407464c9386e959e2d4b64382af7d))
* **web:** a people icon in the set, used by the feed's button and the Profile's row ([785a013](https://github.com/fabkho/libellus/commit/785a013bc249c255f1884bf3e66147cfa6ca02c5))
* **web:** a refresh keeps older feed entries only of the people she follows now ([e5788db](https://github.com/fabkho/libellus/commit/e5788dbdb0eb4b94f30b4232409174547381f473))
* **web:** a refresh no longer throws when older entries are kept ([9550595](https://github.com/fabkho/libellus/commit/95505954556a092e8bc2cfa19d53aa6f2d652b83))
* **web:** a relationship change tells the feed and the member's profile ([eab0b7b](https://github.com/fabkho/libellus/commit/eab0b7b2b0a4407b7695b7a141d238da15444fbc))
* **web:** Accept, Decline and Unblock say whose they are ([0eaf8bc](https://github.com/fabkho/libellus/commit/0eaf8bc5cc4b4e68e065836137ee6e4da7f4d03a))
* **web:** an open member profile reads again when the app is back online ([a6952a3](https://github.com/fabkho/libellus/commit/a6952a3d8219c20fd4150ad62a1c7512858e91c2))
* **web:** copy for the hide hint, the ⋯ notes, the batch title and the load error ([217b1da](https://github.com/fabkho/libellus/commit/217b1da0db2af84aefffe7a7b2210009459740a9))
* **web:** follow link, Privacy switches and Home's friend row read better ([29751c6](https://github.com/fabkho/libellus/commit/29751c68efb9089c36e8a4faf662bf74ed3ac569))
* **web:** Home's Accept and Decline say when the answer was refused ([29c856c](https://github.com/fabkho/libellus/commit/29c856c3d2f7375fda7ea2fa5ff652e2c822fb9c))
* **web:** Home's cover is drawn from the lg file; the request's ✕ is a pill button ([0f78ea3](https://github.com/fabkho/libellus/commit/0f78ea3c13ec8f004a8bdd2bb3169a73e2833842))
* **web:** light a coverless card by its cloth, one phrase for two events of a kind ([4c59db0](https://github.com/fabkho/libellus/commit/4c59db05317bed90a9f595e60c9a8144e520f9eb))
* **web:** member pages have an h1 in every state, See all is named, names are trimmed ([70033f9](https://github.com/fabkho/libellus/commit/70033f99486602375714d358dc56b82ffb05fc8f))
* **web:** More hands focus to the review it unfolds ([a3236ba](https://github.com/fabkho/libellus/commit/a3236bafa0aa8821fb8c8ceaf9e572f1b7454490))
* **web:** nothing of a member stays on the device after block, unfollow or remove ([89b463e](https://github.com/fabkho/libellus/commit/89b463e3d6bc5977bd8f2bc21c5e8bf4d8894739))
* **web:** offline feed, follow link and Blocked row say so ([a9ffcaa](https://github.com/fabkho/libellus/commit/a9ffcaa742daaf93780fe7bbbb08d6e8ac8e39a2))
* **web:** one link per Book on a member's profile, and test ids on them ([199c256](https://github.com/fabkho/libellus/commit/199c2563078a68184794b6942ad9610b06466887))
* **web:** People and Blocked use the lists' hairline; Blocked uses the shared parts ([4759958](https://github.com/fabkho/libellus/commit/475995845a57b16630a586b969896e24c8ba979d))
* **web:** People says it is offline and every unread part reads again on reconnect ([51bd501](https://github.com/fabkho/libellus/commit/51bd50188f4a63732fe126410cb45a78edbd7b84))
* **web:** People, a member and Blocked say what an action did and keep focus ([2c7a175](https://github.com/fabkho/libellus/commit/2c7a17502cd57662421c759ceef8eefbedf69c93))
* **web:** read again once back online after a write that got no answer ([89c9c43](https://github.com/fabkho/libellus/commit/89c9c43994d047965b396167651ea0f9d239a8cf))
* **web:** the batch sheet's rows are light and the batch row's text column lines up ([9ab40d9](https://github.com/fabkho/libellus/commit/9ab40d9ffd92973c7bcb51dd470cee5eaff567f9))
* **web:** the error log scrubs any member id and follow token, wherever it stands ([d9240ac](https://github.com/fabkho/libellus/commit/d9240acc970bf239f93aa937481f6e45bf19165a))
* **web:** the feed and People hold their place while they load ([8b771af](https://github.com/fabkho/libellus/commit/8b771af5b01bfde531e7d1f02b1fc38aff54e0cd))
* **web:** the feed shows a review once ([a381f9f](https://github.com/fabkho/libellus/commit/a381f9fb4b660c55ce32b1e25efab536e63ff6dc))
* **web:** the feed's load-more observer arms again on reconnect ([36e2db4](https://github.com/fabkho/libellus/commit/36e2db4e6626025a77d9a0b35de06d5c9ac13588))
* **web:** the hide switch says when its call was refused, and takes one call at a time ([38cc786](https://github.com/fabkho/libellus/commit/38cc7869fd30eec85df41e9bb1e0e42ede9caa18))

## [1.5.1](https://github.com/fabkho/libellus/compare/v1.5.0...v1.5.1) (2026-10-08)


### Fixes

* **e2e:** read the cover's flight time off its animation, not off sampled frames ([5f7b838](https://github.com/fabkho/libellus/commit/5f7b8383c1dc9571fae8579ab07dbd8b321181b7))
* **e2e:** read the cover's flight time off its animation, not off sampled frames ([27b1401](https://github.com/fabkho/libellus/commit/27b1401ea35b0638a1d7da82eecc8508ee7c3366))

## [1.5.0](https://github.com/fabkho/libellus/compare/v1.4.0...v1.5.0) (2026-10-08)


### Features

* **book:** a calmer action area — one action per state, Finish and DNF in Update progress ([db532bb](https://github.com/fabkho/libellus/commit/db532bbd3827f573ec0e931e7cd6b49274087a48))
* **reader:** say what the Justify switch does ([a91aa02](https://github.com/fabkho/libellus/commit/a91aa021ce7da9f2ac10e9e6ad252b12e74818f5))


### Fixes

* **flight:** land on a Book page still loading, fly back into the tapped cover, no flash when turned around ([1af7026](https://github.com/fabkho/libellus/commit/1af702647a164d8958e8e2068f81646dff49d1c8))
* **tabbar:** do not hide the bar on a page only a little longer than the screen ([9fe6b66](https://github.com/fabkho/libellus/commit/9fe6b667374d96bc64c4421254323ee0932e0375))
* **tabbar:** keep the bar on a page only a little longer than the screen ([80b2c79](https://github.com/fabkho/libellus/commit/80b2c7911137b4af94a8c4fbbd9eb7f899dcf8af))

## [1.4.0](https://github.com/fabkho/libellus/compare/v1.3.0...v1.4.0) (2026-10-08)


### Features

* **data:** add a Book optimistically through the outbox ([9b15b88](https://github.com/fabkho/libellus/commit/9b15b88784d57c572f2e1a8f68468f04443a8b3c))
* **db:** started_series, the series she has started and not finished ([9b4e81a](https://github.com/fabkho/libellus/commit/9b4e81a01c429e0463ea1608f7e525d0c7d6e163))
* **edition:** changing edition presets Read as from the new edition's format ([61bf2a6](https://github.com/fabkho/libellus/commit/61bf2a665f467cb81c7fca03af8450c6a17551be))
* **edition:** the editions move in as the sources answer ([e7b3111](https://github.com/fabkho/libellus/commit/e7b3111e61e2bf926bfe3ccc96bc8ea968b2c358))
* **edition:** the editions move in, the format row says what it does, Read as follows the edition ([a5d35d1](https://github.com/fabkho/libellus/commit/a5d35d161ef43ce4cf2378130190205186a484db))
* **edition:** the format row says what it does and goes along with the change ([80509b5](https://github.com/fabkho/libellus/commit/80509b54e8b02015bd9b004af8312d7eae6d7b3f))
* **home:** the data layer for the series she has started ([d81cfc4](https://github.com/fabkho/libellus/commit/d81cfc42e062f1964d8f03c939d094108d01bdfc))
* **home:** the series she has started, five at a time, with a See more sheet ([674e7d1](https://github.com/fabkho/libellus/commit/674e7d1a39d7be66defd6e543fda253c608a86a7))
* **home:** the series she has started, five at a time, with a See more sheet ([dd38584](https://github.com/fabkho/libellus/commit/dd38584c833924718d3c26e6f77e2e8b9e028dc7))
* **profile:** open the books read on a day from the Reading days ([b61ef57](https://github.com/fabkho/libellus/commit/b61ef57b22bde45c807ca907fa6b6ea88c3b3878))
* **profile:** open the books read on a day from the Reading days ([c416ec5](https://github.com/fabkho/libellus/commit/c416ec586ff47fbb7598b55933fa27b035c1991a))
* **profile:** open the books without a page count from the Pages card ([c32fc89](https://github.com/fabkho/libellus/commit/c32fc8910e62a2fcec16a7e2a2c5bedc89994c5d))
* **profile:** open the books without a page count from the Pages card ([3845e95](https://github.com/fabkho/libellus/commit/3845e959ec3548d6da54d3944c738b954695f7e2))
* **search:** make adding from the palette optimistic ([203fada](https://github.com/fabkho/libellus/commit/203fada485c7300ba7b1cffec214c05caa986010))
* **search:** make the palette's add optimistic ([399add6](https://github.com/fabkho/libellus/commit/399add6773acfc7ba1919201606a787a7baeec0a))
* **stats:** name the reads each reading day was read in ([25eb798](https://github.com/fabkho/libellus/commit/25eb79864888e7694d355ec19e059ffb6281b58b))
* **stats:** read the books without a page count ([2e15d1d](https://github.com/fabkho/libellus/commit/2e15d1db78e993ecee074b48442b4d10ef06282f))


### Fixes

* **db:** give the change-edition read-as migration its own version ([1e0492b](https://github.com/fabkho/libellus/commit/1e0492bc12ee79a202b49347e161fcaab3215cf3))
* **db:** give the change-edition read-as migration its own version ([7a4c552](https://github.com/fabkho/libellus/commit/7a4c552d08695c7424474340dcc2bde66616143e))

## [1.3.0](https://github.com/fabkho/libellus/compare/v1.2.0...v1.3.0) (2026-10-08)


### Features

* **email:** a mail an edge function sends can be generated from the shell ([0a509c6](https://github.com/fabkho/libellus/commit/0a509c665014e055ddd0941db789ddab49201e41))
* **email:** design the sign-in code mail in the app's look ([ea99e78](https://github.com/fabkho/libellus/commit/ea99e7822cd735a66c8e05ee3050b4ad2d4778b7))
* **email:** generate the sign-in mail from the design tokens ([4047185](https://github.com/fabkho/libellus/commit/404718569ef03f1bddf01da6dd09cd34d98eaab1))
* **email:** preview the mail light and dark with Playwright ([3b8073e](https://github.com/fabkho/libellus/commit/3b8073e311e2a4aefcf65c368e91049ac1ba2396))
* **waitlist:** an Invite button on the owner's Waitlist ([2a0bc4a](https://github.com/fabkho/libellus/commit/2a0bc4a0daba6c6329bef904445e6c18ecd1f41c))
* **waitlist:** an Invite button that mails a waitlist entry its code ([429ab19](https://github.com/fabkho/libellus/commit/429ab1962b0be07f1dde834fc239c192bd60cbfe))
* **waitlist:** an invite code per waitlist entry for the owner ([114f0e9](https://github.com/fabkho/libellus/commit/114f0e9e88f1224ec78af760f43be51ec5124535))
* **waitlist:** invite an entry from the data layer ([80bfe66](https://github.com/fabkho/libellus/commit/80bfe668c78f65af449cba5c715b6f770eadad6f))
* **waitlist:** the invite mail in Libellus' design ([f84f2a0](https://github.com/fabkho/libellus/commit/f84f2a097d18ca1d3cf1c580a3583564a9ba764a))
* **waitlist:** the waitlist-invite edge function mails an entry its code ([eac589b](https://github.com/fabkho/libellus/commit/eac589bbd95fb0d5809bf4338d4b7f420c4f060f))


### Fixes

* **e2e:** keep Home's greeting out of the avatar flight's ring probe ([28121cd](https://github.com/fabkho/libellus/commit/28121cdff13e7d9f014f4120a206de0d2c647a0f))
* **e2e:** keep Home's greeting out of the avatar flight's ring probe ([a8611be](https://github.com/fabkho/libellus/commit/a8611beb1a948b8d7fc34277cf81e175b34eebd9))
* **e2e:** open an address only from a page the app has finished starting ([a50e28e](https://github.com/fabkho/libellus/commit/a50e28e89fe26bd1a0d4acf49382dce8435ac454))

## [1.2.0](https://github.com/fabkho/libellus/compare/v1.1.0...v1.2.0) (2026-10-07)


### Features

* a waitlist on the reading page instead of "Ask for an invite", the owner's list, the cover flight and a Favourites inset fix ([0adbe00](https://github.com/fabkho/libellus/commit/0adbe0018a4c1b48d1db0a07f6be8dc809aaa12f))
* **book:** show Read as as one row of icon segments like the format row ([ff78a2d](https://github.com/fabkho/libellus/commit/ff78a2dedc548013f05c66d38c39baa1cbfcfe55))
* **db:** add the waitlist for visitors of a reading page ([932cae7](https://github.com/fabkho/libellus/commit/932cae75de315cd7ed1ed1ff33e56b7837cc88fa))
* **db:** give a list's rows their linked authors in one call ([4b2bc2b](https://github.com/fabkho/libellus/commit/4b2bc2b616098515eee6e5eb9fa0eb5865b8919e))
* genres in the app (chips, editor, Library filter, Profile figures) ([b224303](https://github.com/fabkho/libellus/commit/b2243036ff99de79398d2289cf68035da376fe73))
* **web:** "Next in your series" on Home ([588a29a](https://github.com/fabkho/libellus/commit/588a29af6904eb9748f2896830abc1bdff8d7e89))
* **web:** add Profile → Account → Waitlist for the instance owner ([e9f628c](https://github.com/fabkho/libellus/commit/e9f628ca0dee58329795e3680788bfb77bdef4ee))
* **web:** add the waitlist repository, its store and data-layer tests ([171e1ff](https://github.com/fabkho/libellus/commit/171e1ff70ff657733076146543688de9e5e68ef7))
* **web:** author pages and series ([#167](https://github.com/fabkho/libellus/issues/167)) ([17a7321](https://github.com/fabkho/libellus/commit/17a732121305cbb40e01e0f492d27eb08aedf229))
* **web:** fly a tapped cover into its Book card on the public reading page ([be8a14a](https://github.com/fabkho/libellus/commit/be8a14a6ccb866512d2f00238b8c65ea99704524))
* **web:** name the author page's genres with the canonical labels ([f4bf504](https://github.com/fabkho/libellus/commit/f4bf5049c1ef298dd39438039768fb0787c5f578))
* **web:** open an author's page from the Book page and from Library rows ([9392dfc](https://github.com/fabkho/libellus/commit/9392dfc735995e3ab3a3a336dadb1b97889f2b07))
* **web:** replace "Ask for an invite" with a waitlist form on the reading page ([48a157c](https://github.com/fabkho/libellus/commit/48a157ccf6ef6fc47daf378b541a1dde047d83a4))
* **web:** stores for author pages and series, kept on the device ([04ed876](https://github.com/fabkho/libellus/commit/04ed876543b2ffcd0ee8a7dd7df5026e25430c50))
* **web:** the author page ([668e8ea](https://github.com/fabkho/libellus/commit/668e8ea10c9096b545e71d8906bdd3dfdc220d2f))
* **web:** the series line, the series sheet and her correction on the Book page ([7133ceb](https://github.com/fabkho/libellus/commit/7133ceba80353f95196fd4aa01e008058b2d614d))


### Fixes

* **a11y:** reach What's new's notes by keyboard and scan the Profile only once it has faded in ([a1b84d4](https://github.com/fabkho/libellus/commit/a1b84d4b210f9d0fa9148317d0ed42a840108303))
* **a11y:** What's new notes reachable by keyboard, Profile scanned only once settled ([effe7ab](https://github.com/fabkho/libellus/commit/effe7abccb779821ead089e6b88deb5cc74cafc1))
* **edition:** keep Look up only as the button in Find your edition ([3a1a7b8](https://github.com/fabkho/libellus/commit/3a1a7b8895b3b8536c77522439828e83a447ca09))
* **enrich:** name works in her language, else English, never another language by default ([44e7b2d](https://github.com/fabkho/libellus/commit/44e7b2d6489df1857c3ed3da44a8ab00cca9648d))
* **glass:** make Off mean no transparency, and rename the levels Strong, Medium, Off ([598443d](https://github.com/fabkho/libellus/commit/598443dd2cd5f6103d78f7af785b4bef386e768a))
* **glass:** make Strong heavier and Medium clearly in between ([7855ae2](https://github.com/fabkho/libellus/commit/7855ae2ea630a86d08d99508c5ce6eea91515771))
* **profile:** fly the avatar's ring with its photo ([ea4a0e2](https://github.com/fabkho/libellus/commit/ea4a0e2419e87b11181fe1f6761c38361245666c))
* **profile:** fly the avatar's ring with its photo ([8c21e8f](https://github.com/fabkho/libellus/commit/8c21e8f5a5eb76df3510b61e0f1f937495afdd2d))
* **release:** let the summary say 'none' when no migration was pending ([5d44433](https://github.com/fabkho/libellus/commit/5d44433c9e21f47ec84ffafcb808fa07d2aff6fb))
* **release:** summary step fails when no migration was pending ([b563b8e](https://github.com/fabkho/libellus/commit/b563b8eb0ee20c79e0d2f18f54878ee717b47910))
* **web:** keep the reading page's cover rows inside the side padding ([465a121](https://github.com/fabkho/libellus/commit/465a121f02d7578b8b4ac461331f356f1c987de0))
* **web:** let the reader's book pages load their stylesheets under the site's policy ([8680430](https://github.com/fabkho/libellus/commit/868043010078992f5be1b7485d99fa9acd88da20))
* **web:** under Reduce Motion, only what has a transition takes the 1 ms one ([b5912df](https://github.com/fabkho/libellus/commit/b5912df3098367492374148c5eb263a9e172b407))


### Performance

* **book:** measure whether the title is cut once the cover has landed ([5c61020](https://github.com/fabkho/libellus/commit/5c61020d03489a33023e848b7f173bf38820e543))
* **book:** send a book page's requests once per open ([45ca8f1](https://github.com/fabkho/libellus/commit/45ca8f1224b3ec0322f0d450e85e1c65234ddbd1))
* **dates:** build each Intl formatter once per locale and options ([0a70c78](https://github.com/fabkho/libellus/commit/0a70c7841433ad8cbd1e683f864d287665f9182e))
* **library:** apply a refreshed Library once motion has settled, and save it on idle ([960cdb9](https://github.com/fabkho/libellus/commit/960cdb9e7fa44c91c6172d4303e879a43bcfb1d2))
* **library:** keep unchanged entries across a refresh and hold the lists shallowly ([96562eb](https://github.com/fabkho/libellus/commit/96562eb7c68e186244b0d7c63b51a621b6c63214))
* the remaining quick wins and structural sharing in the library store ([eae9d12](https://github.com/fabkho/libellus/commit/eae9d12fe6ecb527ca6d5271511ffe2b72e6eabc))

## [1.1.0](https://github.com/fabkho/libellus/compare/v1.0.0...v1.1.0) (2026-10-07)


### Features

* **db:** add reading pages and Book cards for sharing with friends ([624e2ea](https://github.com/fabkho/libellus/commit/624e2ea82c9875404d1fac8b4c0044ce634b6d45))
* **db:** authors, works and series beside the Catalogue, with her corrections ([9e492d9](https://github.com/fabkho/libellus/commit/9e492d9d8a124d5c567cfe12cbca56121793c57b))
* **db:** one canonical genre list, computed genres and the member's own ([3747fb4](https://github.com/fabkho/libellus/commit/3747fb46da9a62640e023b9a09373b40eb514eae))
* **db:** queue Catalogue Books for enrichment and store what is found ([72e2ff9](https://github.com/fabkho/libellus/commit/72e2ff94b77ada22274bd408d1f5aabbed888887))
* filter and sort the Library and say how each book was read ([b3093ad](https://github.com/fabkho/libellus/commit/b3093ad477477424a388c36ccc4e19b2d91f1c86)), closes [#169](https://github.com/fabkho/libellus/issues/169)
* filter and sort the Library, and Read as on each book ([9aaed8f](https://github.com/fabkho/libellus/commit/9aaed8f1e32a711d3099e4022e5d0b411c388e0c))
* **functions:** the enrich edge function for authors, series and genres ([9f963bb](https://github.com/fabkho/libellus/commit/9f963bbc79ac73a613ac236822393008da48dc77))
* **og:** draw the link-preview images of a reading page ([63235e5](https://github.com/fabkho/libellus/commit/63235e5033ced9228534cd1e4c4b12d8efd970fc))
* **web:** add sharing settings and Share on a Book's options ([9840ec2](https://github.com/fabkho/libellus/commit/9840ec24b7db97ee12a9d1aa914016cf766dfcba))
* **web:** add the public reading page and Book cards ([e36fdde](https://github.com/fabkho/libellus/commit/e36fdde4fdfcb766ba33417aab93251b2cc025ef))
* **web:** add the reading page repository ([1ac645e](https://github.com/fabkho/libellus/commit/1ac645ebc585d3a16bdca75fc43abf75b27ad107))
* **web:** answer a shared reading page's link with its preview ([73119e8](https://github.com/fabkho/libellus/commit/73119e84424d112a77e6ef3b9fbe4d0304fb5d6f))
* **web:** data-layer repositories for authors, series and genres ([610a35c](https://github.com/fabkho/libellus/commit/610a35c36365bc402e51d3fb64bd86768e9fcb59))
* **web:** move Not finished into the Library filters so the bar stays one row ([04663e7](https://github.com/fabkho/libellus/commit/04663e77b6fcf3746c73328f0d57b527c20287e2)), closes [#169](https://github.com/fabkho/libellus/issues/169)
* **web:** open /r/* to everyone and leave it to the network ([211f8a9](https://github.com/fabkho/libellus/commit/211f8a9f7133b5664a328253c30f94610be334c2))
* What's new after an update, and the version on the Profile ([711e066](https://github.com/fabkho/libellus/commit/711e0665ff9e462cb305b9d7d43e68446be7add8))


### Fixes

* **db:** let one drain finish before the next is called ([e576feb](https://github.com/fabkho/libellus/commit/e576febc9bb4dd5614c772c748dbf51119ae968d))
* **enrich:** accept a work only when its title is the Book's ([d608a7e](https://github.com/fabkho/libellus/commit/d608a7e2b971eea5d99042bdff3d87ec14a52526))
* **enrich:** keep publishers' series and sub-genres out of series and genres ([fc02e54](https://github.com/fabkho/libellus/commit/fc02e54a0ffbaa444940777e858919ed28a7c4ad))
* **enrich:** link a Book to the author page that exists, not a second one by name ([0647fb0](https://github.com/fabkho/libellus/commit/0647fb001cbb9e2d9b2a28c8cf49e18f2a030319))
* **functions:** name a Wikidata series that has no label in the app's languages ([d9a1e86](https://github.com/fabkho/libellus/commit/d9a1e86dce142719bc505e051685043d31441e60))
* **og:** keep titles literal, ship the font licences and the full headers ([12ceb55](https://github.com/fabkho/libellus/commit/12ceb556cdfd55ef3b9ace3f4ea18aba3ca75f54))
* **share:** 404 for a reading-page address that leads nowhere ([ca3705c](https://github.com/fabkho/libellus/commit/ca3705cda5a3b48d80ec4dc06f17822ed27390b4))
* **share:** answer 404 for a reading-page address that leads nowhere ([280d9d1](https://github.com/fabkho/libellus/commit/280d9d105e910b4053265ef0c93545d4dc6417aa))
* **web:** keep Clear all in the Filter sheet in place and fade it in ([6978b75](https://github.com/fabkho/libellus/commit/6978b7578b1445b01035060eed4e5e3b679dd114)), closes [#169](https://github.com/fabkho/libellus/issues/169)
* **web:** treat a view without a Status choice as none ([2a48b16](https://github.com/fabkho/libellus/commit/2a48b16deda856587003c99359877523420de228)), closes [#169](https://github.com/fabkho/libellus/issues/169)

## 1.0.0 (2026-10-07)

The first versioned release: Libellus as it was on `main` when releases began
([101d996](https://github.com/fabkho/libellus/commit/101d9968d6403b4713ac6d38e4cce883cc04ae8f)).
What came before is in the git history and the closed pull requests. From here on,
release-please writes this file from the conventional commits merged into `main`
(docs/OPERATIONS.md, "Releases").
