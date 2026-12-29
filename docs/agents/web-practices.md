# Web app agent notes — shared layers and features

Detailed rules moved out of `web/AGENTS.md` to keep startup context small. Read the relevant section before touching the shared UI base, the shared chat package, portable components, Regal, the ebook reader, or buddy reads. Storybook/base and package READMEs in `node_modules/@fabkho/{ui,chat}/README.md` remain authoritative for APIs.

- **The shared UI base** (fabkho/ui, a Nuxt layer; `@fabkho/ui` pinned to a tag in `package.json`, never a branch) is
  the app's UI kit. Its components, props, slots, states and accessibility are documented in Storybook
  (https://fabkho.github.io/ui/) and its README (`node_modules/@fabkho/ui/README.md`). Look there before writing a
  component. The app takes from the base everything with the base's name; nothing of the app replaces it
  (`tests/ui-layer-shadow.test.ts`; the allow-list of intended overrides, `tests/ui-layer-overrides.test.ts`, is empty).
  - `UI_LAYER=/path/to/ui-checkout` points the app at a local checkout (`ui.config.ts`; `#layers/ui`, which `main.css`
    imports its stylesheet by, and the Vitest alias follow it). The base checkout on this machine is `~/code/fabkho-ui`;
    inspect another release read-only with `mkdir -p /tmp/ui-vX.Y.Z && git -C ~/code/fabkho-ui archive vX.Y.Z | tar -x -C /tmp/ui-vX.Y.Z`.
  - Top-layer Escape: a listener that closes on Escape defers to `useModalLayer` / `useModalDepth` (`@fabkho/ui`,
    `isTop()`, `event.stopImmediatePropagation()`); see `Sheet.vue`'s `onKeydown` in `node_modules/@fabkho/ui/app/components/ui/`.
    Never close a surface from a window-bubble listener while a layer sits above it.
  - Scoped CSS over teleported sheet content (`UiSheet`): put the whole ancestor→descendant selector inside one
    `:global(...)` (`:global([data-theme='light'] .panel)`), not `:global([data-theme='light']) .panel` — the scoped
    attribute breaks the descendant part.
  - `ui.config.ts` says which of the base's plugins run (`touch-active`, `stranded-viewport`) and why `no-focus-zoom`
    is held.
  - App-set values live in `app/app.config.ts`: `ui.text` (words set from the messages by `plugins/ui-text.ts`; a word
    the base adds needs a line in `utils/uiText.ts` (and its blank, `{count}` or `{name}`, a name in `UI_TEXT_BLANKS`: vue-i18n turns a blank it is
    given no value for into nothing), `tests/ui-text.test.ts`; a variable it reads needs a token,
    `tests/ui-layer.test.ts`), `ui.icons` (the option for an app's own drawings over the base's Lucide set; none today), `ui.cover`
    (sources and artwork) and `ui.ambient.grain: 'inline'` (the grain as an inline SVG, not a `background-image`, which
    Chrome counts as the LCP element: `../docs/perf/client-1-startup.md` F-12).
  - Cover helpers, motion and cover-tilt utils, keyboard, haptics, hide-on-scroll and swipe-down come from the base
    (`#layers/ui/app/utils/motion`, so the app's flights and a leaning cover share one `addMover` list). Do not copy them.
  - Bottom chrome of the app's own (reader bars, toasts, import status) subtracts `--viewport-pan` from its `bottom`
    (`stranded-viewport`, `tests/viewport-pan.test.ts`); use `float-bottom` or `screen-bottom` for a new one.
  - A link that flies a cover (`UiPressLink` to a book page) gets the flight from the app: `v-on="flightOf(path)"`
    (`composables/useBookFlight.ts`).
  - A link to a Book page that may open a Book the device has not read yet (a friend's tile, a work of a series) hands the
    page what the card shows on the touch-down: `@press="books.prefetch(book.id, book)"`, or `rememberPreview(key, ...)`
    (`utils/bookPreview.ts`), so the page's hero is drawn in the first frame and the rest waits in placeholders of its size
    (docs/MOTION.md, "A book opens at once"). A Book in her Library needs none.
- **The shared chat package** (fabkho/chat, a Nuxt layer of chat logic; `@fabkho/chat` pinned to a tag in `package.json`,
  never a branch; its README: `node_modules/@fabkho/chat/README.md`) is the send queue, threads and chapters, the chapter
  veil, photo and GIF helpers and a Realtime core, framework-free behind an adapter. Taken in `chat.config.ts`
  (`extends`, the last layer; `CHAT_LAYER=/path/to/chat-checkout` points at a local checkout, and `#layers/chat`, which
  the Vitest alias follows, too); `tests/chat-layer.test.ts` keeps it registered once and the app's names the app's.
  - Its rules: **no words** (it returns codes and state; the app's components word them in the message files), **no app
    imports** (nothing of `~`, stores or `#imports` goes in; the app's side stays in `app/`), **no Supabase and no
    `@supabase/realtime-js`**: the app provides the adapter (`ChatAdapter`, `RealtimeLike`) in `app/data/`, and the
    Realtime client it gives is the lazy `import('#realtime-client')` door below, never the stub. A fix to the layer is
    a release of fabkho/chat and a bump here (`docs/DEVELOPMENT.md`, "The package bumps"), not an edit under `node_modules`.
  - Its first user is the buddy read (`data/buddyReads.ts`, `data/buddyLive.ts`, `stores/buddyRead.ts`): the store is imported only by
    buddy read screens, which `retain()` the live channel (the real client loads lazily through the store's
    `import('#realtime-client')`; Home and the Book page read `my_buddy_reads()` through the small store `stores/buddyInvites.ts` instead), and
    `tests/buddy-read-entry.test.ts` keeps the big store, the live module and the chat layer out of the entry, Home and the Book page. A refusal code is worded under `buddyRead.error.<code>`.
    The screens: `pages/together/[id]/index.vue` (the room) and `[section].vue` (a thread: the base's chat screen over the store; the room's own
    thread is the segment `room`), `components/together/*`, `utils/buddyRoom.ts`, `utils/buddyThread.ts` (the veil, in the view model) and
    `utils/buddyRoute.ts`. A page's `validate` is the address only (an address that is not a read id is the app's 404).
  - **Voice messages** (`data/buddyVoice.ts`, the voice calls of `data/buddyReads.ts`, the store's `sendVoice` and `voiceUrl`, `utils/buddyThread.ts` for the bubble): the recording and the
    sound are the base's (`UiComposer` `voiceMaxMs`, `UiVoiceBubble`, `@fabkho/ui/pure/voice`); the sound is an object in the private bucket `buddy-voice` and **nothing is signed or fetched
    when a thread loads**: the page takes the play button's press first (`voicePress`, capture phase on the thread's root) and asks `voiceUrl` for a URL of five minutes. The recorder and the
    player are in the thread page's lazy chunk, never the entry (`perf:bundle`). A deleted message's sound is removed by the Edge Function `buddy-voice-sweep` (docs/OPERATIONS.md, "Voice messages").
  - **Voice notes in Notes** (`data/noteVoice.ts`, the voice calls of `data/notes.ts`, the store's `sendVoice` and `voiceUrl`): **only for her own notes at Only me or Friends** (Everyone is a text note's audience; a voice note at Everyone is refused with `voice_private_only`). The microphone is passed to the composer (`voiceMaxMs`) only at those levels and only on a note that may be answered so (a new note, or her own live note — a private one, or a Friends voice one — never wider); at Everyone it is not offered.
    The sound is an object in the private bucket `note-voice` that only the note's viewers can read (they read the note, they may hear it); the thread JSON carries the object's name to exactly those viewers; **nothing is signed or fetched when a chapter loads** (asked for when she presses play, like a buddy voice message's); deleting a note removes its object and any answer to it leaves the chapter too.
    (the play is the page's `voicePress`, as a buddy read's). Never add a path that shows a voice note, its count, its length or its name to anyone who cannot read the note: every read goes through `private.can_see_note` / `visible_notes`.
  - `entry-guard.config.ts` fails a production build if any chunk the entry loads statically holds
    `@supabase/realtime-js` (the stub is fine; `tests/entry-guard.test.ts`).
- **Portable by default** (rules: the base README): a component that could ever be generic is written so it moves to
  the base by copying the file. A presentational component holds no app state (no `~/stores`, Pinia, Supabase or i18n
  calls: data and copy come in by props, slots or `ui.text`); pure helpers are fine, `~/utils` and `~/composables` that touch app
  state stay in the app; role names, not domain names; tokens only; one component, one file.
- **Regal** (the owner's shelf, #23; `regal.config.ts`), a Nuxt layer from the public repo
  `fabkho/regal`, is opt-in: `LIBELLUS_REGAL=1` plus `REGAL_LAYER=/path/to/regal-checkout` (local
  checkout on this machine: `~/code/regal`) or
  `GIGET_AUTH=<a GitHub token that can read it>` (CI and Cloudflare Pages have the secret) and
  `NUXT_PUBLIC_REGAL_LIBRARY_SRC` (the published library file). Without the flag `dev`, `e2e` and
  `build` run without it: `ShelfStage`/`ShelfRow` resolve to `app/regal/Absent.vue`, nobody is the
  shelf's owner. With it, a missing layer or file stops `dev`/`generate`.
  Regal stays in its own chunks (`regal-reel`: the reel of "You both read", three.js and what they draw with, which a friend's page fetches alone, and the feed and People fetch ahead on idle; `regal`: only the shelf's Stack, Row and Bookcase), loaded only by `LazyShelfStage`, `LazyShelfRow` and `LazyFriendsBothReadReel` and never precached; the
  build fails if the entry ever imports it.
  The ebook reader (`components/reader`, foliate-js, DOMPurify) is the `ebook-reader*` chunks, also never
  precached (`globIgnores`): `data/reader/prefetch.ts` says when they are fetched ahead (a member with an
  ebook on this device, online, no Save-Data), a CacheFirst rule keeps them. Keep the group's modules apart
  from the two files imported dynamically (nuxt.config.ts says why), and a prefetch trigger behind `prefetchReader`.
- **Buddy reads are for every member**: no build flag, no Profile switch, no route middleware (they had both for the first release; 1.34 removed them,
  with the turn-off confirm, `docs/parity.md`). What protects a member is in the rooms: leave (with the choice to delete her messages), a Host removing a
  member, block, report, delete account, and the rule that a co-member sees a Section only. Keep the entry lean: the chat layer, the big store
  (`stores/buddyRead.ts`) and the Realtime client are lazy chunks loaded by a room, never by Home, a Book page or Friends.
  - `stores/buddyInvites.ts` is the small door the shell, Home, a Book page and Friends use: her `my_buddy_reads()` list (invitations and reads), the repository
    loaded by a dynamic `import()`, nothing asked while signed out. The lamp dot, *Reading together* on Home and the Book page's action read it; a room's screen
    uses the big store.
  - The entry points: **the Book page's action** (`components/together/BookRow.vue`, in the action area of `pages/book/[key].vue` on every Book, in her Library or
    not: Read together, Open the buddy read, or disabled for a Manual book), Home's *Reading together* card and a Currently reading card's ⋯ menu
    (`components/home/{Together,TogetherMenu}.vue`). The setup sheet (`components/together/SetupSheet.vue`) is built when she presses an action, not with the page,
    and adds a Book that is not in her Library as Currently reading when she presses Start (`stores/library.ts` `addReading`). View models: `utils/buddyEntry.ts`;
    `tests/buddy-entry.test.ts` pins where they sit. Home reads the list on focus (`onMounted` and `onActivated`, no Realtime).
  - The link `/t/<token>` needs the sign-in (`utils/publicPath.ts` is untouched) and is kept through it by `utils/pendingLink.ts` (the one owner of share, follow and buddy read links kept through the sign-in); an open link shows the join card.
