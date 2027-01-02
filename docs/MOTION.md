# BetterReads — Motion Language

Motion in D is quiet: things arrive softly and leave quickly, nothing bounces, nothing moves for
its own sake. Every duration and curve is a token in `design/tokens.json` (`duration.*`,
`easing.*`), exposed as `--duration-*` and Tailwind's `ease-*`; no other value is written anywhere.

## Laws

1. **Arrive slow, leave fast.** Entrances use `standard` or `sheet` easing at their duration;
   exits use `exit` easing and a shorter duration. A morph is not an exit: the search palette
   turns back into the tab bar on the curve it came with, only quicker, and lands softly.
2. **Move only what changed.** A sheet slides, the page under it does not; the tab dot fades, the
   tab bar stays.
3. **Follow the finger.** Anything that can be swiped follows the drag 1:1 and either lets go
   (dismiss) or springs back with its own enter curve.
4. **State before motion.** With Reduce Motion, every transition finishes at once; the state still
   changes.

## Tokens

| Token | ms | Easing | Used for |
|---|---|---|---|
| `instant` | 100 | `standard` | Press feedback: a button scales to 0.97 |
| `quick` | 150 | `standard` | Small state changes: a tab lighting up, the switch, a field's rule, code cells |
| `standard` | 250 | `standard` | Crossfades, a cover fading in over its thumbhash, a Profile column growing, the push to a book |
| `exit` | 200 | `exit` | Anything small leaving; back from a book (on the `standard` curve) |
| `sheet` | 380 | `sheet` | A sheet rising, its scrim fading in |
| `sheetExit` | 260 | `exit` | A sheet falling away |
| `overlay` | 340 | `standard` | The tab bar turning into the search palette, the veil fading in |
| `overlayExit` | 240 | `standard` | The palette turning back into the tab bar, the veil fading out |
| `keyboard` | 250 | `keyboard` | The palette riding up and down with the iOS keyboard |
| `caret` | 1100 | steps | One blink of a drawn caret (the code input) |
| `wave` | 1600 | `wave` | One swell of the Profile's loading wave, repeating while the record loads |
| `gentle` | 450 | `standard` | The way in's mark: the pages of the open book arriving (below, The lamp rising) |
| `unfold` | 600 | `unfold` | A tap on a Currently reading spine |

| Easing | Curve | Character |
|---|---|---|
| `standard` | `cubic-bezier(0.2, 0, 0, 1)` | Fast out of the gate, long soft landing |
| `unfold` | `cubic-bezier(0.3, 0, 0.53, 1)` | The jacket opens and closes softly, sharing its width with the next |
| `exit` | `cubic-bezier(0.4, 0, 1, 1)` | Accelerates away |
| `sheet` | `cubic-bezier(0.32, 0.72, 0, 1)` | The iOS sheet curve |
| `keyboard` | `cubic-bezier(0.1, 0.76, 0.55, 0.9)` | Close to the iOS keyboard's own spring (curve 7, nominally 0.25 s) |
| `wave` | `cubic-bezier(0.45, 0, 0.55, 1)` | An even swell up and down, for a loop with no edge to catch the eye |

Swift gets the same values (`Tokens.Duration`, `Tokens.Easing` as `TimingCurve`).

Code that animates with the Web Animations API reads the durations back from the CSS variables
(`durationToken`, the UI base's `utils/motion.ts`) in either unit: the source writes milliseconds, but the built
stylesheet is minified to the shortest form (`--duration-standard: .25s`). Read as a bare number that
was a quarter of a millisecond, and every such motion jumped to its end in the built app while the
dev server showed it running (`tests/motion.test.ts`, and on the emulator `e2e/android/flight.ts`).

## Named motions

- **Home reading gallery (owner).** A tap hands Accordion's one open width to the chosen spine over `unfold`.
  Interruptions take the widths on screen. Gallery moves the jackets on a critically damped spring. Switching between Accordion and Gallery runs a 3D fan of the jackets over `unfold` (spines fold out into receding Gallery covers and gather back); Reduce Motion swaps at once. A horizontal drag
  takes over either motion; release projects the flick one book at most and settles from the finger's speed. A
  cancellation returns to the selected book. Reduce Motion: no travel, immediate selection on tap or release.

- **Press.** Buttons scale to 0.97 over `instant`; no colour flash. Rows darken to `fillStrong`
  while pressed. Safari on iOS applies `:active` only under a touch listener: one passive no-op
  `touchstart` on the document does it (the UI base's `plugins/touch-active.client.ts`).
- **Friends heart** (`components/friends/LikeButton.vue`, the shared `UiPulseHeart` pill): a pointer like swells the
  glyph from its centre with a small overshoot (560 ms), beats the pill in 3 % and rolls the changed count cell
  (350 ms); the idle heart is an outline in the faint ink, the liked one filled in the accent. Keyboard activation and
  Reduce Motion flip state, count and fill at once, with no pop, beat or roll; offline and busy are `aria-disabled`
  and never animate a tap away. (`e2e/friends-pulse-heart.spec.ts`.)
- **Notifications bell toggle** (Notifications → This device, the UI base's `UiBellToggle`). Turning the device on morphs the off label into the on label in a clipped pill: the label cross-fades over the base's 200 ms crossfade while the pill's width follows its labels with a spring (`motion-v`); the bell swings over 820 ms with five decaying passes and waves drawn on both sides (this screen shows no badge and no clapper). Press scales the pill to 0.97 over `quick`. With Reduce Motion the state jumps, the label still cross-fades over 200 ms, and there is no spring, ring swing or wave; the off label is "Turn on for this device", the on label "You'll be notified" (German: "Für dieses Gerät einschalten" / "Du wirst benachrichtigt").
- **Tab.** The new tab's icon goes full ink and its lamp dot fades in over `quick`; the old one
  recedes. The page itself swaps without a transition (tabs are places, not a sequence), at the
  place it was left. The tab already showing, tapped again, scrolls smoothly to its top (at once
  with Reduce Motion).
- **Page entrance** (first load only; `components/shell/PageReveal.vue`, `utils/pageReveal.ts`). On a
  fresh document load — a hard refresh, a deep link, a fresh PWA start — the first tabs-layout page enters
  once, quietly, as one timeline. A screen stages its own units with `data-page-reveal-item` markers; the
  layout header marks its parts (avatar, date, greeting, action, reading-streak stats items) too. On Home
  that is the avatar, date and greeting, the install hint, the import offer, the reading heading and each
  list card (or the gallery as one unit), reading-together, the tally (on a stable wrapper, so the count
  arriving from its RPC does not remount it) and its goal caption, the up-next heading and each book,
  next-in-series and your friends; other screens fall back to the page root's top-level blocks. Each unit
  fades in and rises the last `xs` over `standard` on the `standard` curve, 60 ms (two fifths of `quick`)
  after the one before in DOM order, capped at ten steps (600 ms of delay; under 900 ms with the fade),
  with `animation-fill-mode: both` before its turn (no flash of the final state). Fixed, sticky and
  absolute layers, the fixed top bar and known overlays/portals are skipped, as are existing `arrive`
  widgets; a page whose root is itself a fixed screen (an immersive thread or the shelf) is left alone.
  Parts that arrive after the first content — Home's next-tick lists, the lazy reading gallery, the
  stats and tally goal from their RPC, the social sections — are observed and join the entrance: while
  its wave runs they take the next step of its timeline, and once it has landed a new batch staggers from
  zero with the same curve and travel, so late content never pops. The wrapper carries `data-moving`
  while any unit is animating and its marker attribute and inline styles are removed once it lands. The observer
  stops at the member's first interaction (then Reading Stats and the tally goal play their own quiet
  arrivals for later content); a route change or unmount clears everything, and the entrance is never
  replayed by a tab switch, a push, Back, a kept-alive page or a layout mounted again in the same
  document (a module one-shot). Reduce Motion skips it entirely: no tags, no stagger, content is there
  at once. Flow: `web/e2e/page-reveal.spec.ts` (all Home units including late ones, stagger/delay/travel
  evidence, one-shot, Reduce Motion and a fresh deep link).
- **Friends tab on or off** (Profile → Account → Friends tab). The tab's width opens or closes to 0
  under a fade over `standard`, so the capsule (centred on the screen) grows or shrinks about its middle
  and the tabs beside it slide to their new places; the page does not move. With Reduce Motion it is a swap.
  (Width is laid out for a 62 px bar, and only while the switch is turned: nothing else of the page is.)
- **Friends profile: Days log and Accordion** (owner review after F5a/F5b). The Days log's selected day uses
  Customization's selected-tile motion: its accent wash and inset accent ring ease in over `quick` on `standard`, an
  outgoing day clears over `instant` on the same curve, and a press scales the whole day to 0.97; with Reduce Motion it
  is a plain state change with no press scale. Switching the selected day rolls the date heading like a counter wheel:
  a clipped vertical reel of the seven week dates shifts one cell so the old date leaves and the new one arrives over
  `standard` on `standard`, the reel keeping one cell's height and width throughout (the screen reader's heading text
  changes at once; the reel is `aria-hidden`). The Books that leave fade and scale to 0.96 out over `instant` on
  `exit`, then the keyed list patches; new Books fade and scale in from 0.96 over `quick` on `standard`, the leaf
  easing its height when the row count changes; a Book that remains on the new day keeps its row element with no
  animation, its figures updated in place. With Reduce Motion the day, date and rows swap at once and no animation runs.
  A horizontal drag over the Accordion preview's open jacket — cover and title links included — follows the
  finger and switches books on release like Home's Accordion; a vertical drag is left to the page's scroll, a tap still
  opens the Book, a pointer cancellation settles back on the open book, and Reduce Motion selects at once on release.
  (`components/friends/MemberReadingDays.vue`, `MemberReadingAccordion.vue`, `utils/memberReadingAccordion.ts`;
  `web/e2e/friends-social.spec.ts`.)

- **Push to the Profile** (#78). Tapping the avatar in a tab's header grows it into the Profile's
  ring over `standard`, as a cover flies into a book's hero: the Profile fades in as the tab fades
  out (one's opacity the other's complement) and rises `md` into place; the tab bar does not move,
  the Profile's pinned top bar only fades in. The bar is the same capsule in both states, so its
  snapshot stands still on top of the two pages while they cross-fade — and that snapshot is a bitmap
  of the bar's box: a `backdrop-filter` is painted into it as the whole box, square in the four corners
  the capsule's radius leaves empty (Chrome; WebKit paints none into it), a rectangle of the blurred
  page behind for the length of the transition. The bar's group therefore carries the capsule's own
  shape (`clip-path`, its `--radius-pill`), which is the only one of the transition's four
  pseudo-elements that clips what is under it. Back (the round button or the system's) plays it the
  other way over `exit` on the `standard` curve: the ring shrinks into the avatar, the Profile fades
  out and sinks `md`, the tab fades in at its place. Into a tab whose avatar is scrolled out of
  view, the ring leaves with the Profile instead of flying off the screen. A Back the browser
  animates itself (iOS Safari's edge swipe) gets nothing on top; Reduce Motion, or a browser
  without the View Transitions API, just changes the page. Unlike the cover's flight (a FLIP of
  its own, interruptible), this one is the browser's View Transitions API
  (`plugins/profile-transition.client.ts`, the names in `main.css`): one ring between two fixed
  places needs nothing more, and a second Back mid-way simply completes it. Kept light for a phone:
  the browser's own keyframes grow the ring by `width` and `height` (layout on the main thread every
  frame, while the Profile is being set up), so once the transition starts they are rewritten to
  `transform` alone, the group at its end size and scaled from the start (`scaleInsteadOfResize`,
  `utils/viewTransition.ts`): the same pixels, run by the compositor. The loading wave holds still
  until it has landed, and the reading record that comes in meanwhile is applied after it
  (`afterTransition`), so the page is not set up again under the moving ring.
  The named element (`data-profile-avatar`) is the plain round photo, in both places: the header's avatar,
  and in the hero the disc inside the ring button, without its shadow (that lies in a sibling under it and
  fades in with the page). Both snapshots are then the same circle, so the group's scale is uniform
  (no squish from a padded or shadowed box), and the ring's shadow does not stand at its place from the first
  frame. The photo is in the new state: the hero draws the header's small copy at once (already decoded there)
  and the large one over it only after the transition has landed, and the new state waits (up to 250 ms) for
  the photo to decode; while it runs the avatar's own fade-in is off (`main.css`), so a Back into a header that
  is new does not capture initials. The ring's two snapshots are not cross-faded (two scaled bitmaps of one
  photo smear): only the larger one is shown, the Profile's (the new one on the push, the old one on Back), and
  the group alone moves and scales it. The ring's group keyframes are not read from the browser (WebKit's group
  positions and `getKeyframes()` have been wrong, with a scrolled page especially): the plugin measures the ring itself
  (`getBoundingClientRect`, viewport coordinates: the old one before the old state is taken, the new one when the new
  state is, after the scroll and the photo's decode) and sets the keyframes from the two, a translate and one uniform
  scale (`groupKeyframes`); without a usable box (not drawn, off screen) it falls back to the browser's. A new state that is still not in after 600 ms skips the transition
  (the page just changes) instead of freezing the screen. Seen on a real iPhone only; no flow.
- **The avatar to a member's page** (social v2a). Tapping a member's avatar or name (the feed's rows and
  batch rows, Home's card and rows, People, the Readers rows, the likers and friends sheets) moves the page as
  the push to an author does, and her avatar morphs into the hero's: the avatar tapped and the page's are one
  element (`view-transition-name: member-avatar`, set inline by `plugins/author-transition.client.ts` while it runs),
  growing over `standard`; Back shrinks the hero's into the avatar it left from (the first of hers on screen
  when that one is gone; none on screen: it fades with the page). The year page's Back, a link or a redirect
  to her page have no avatar to fly and navigate as before. Nothing with Reduce Motion, on a Back the browser
  animates itself, or without the API.
- **Push to an author** (#167). Tapping an author (the Book sheet's author line, a list row's author)
  moves the page as the push to the Profile does, without a ring and with its wave held still the
  same way: the author's page fades in as the
  page left fades out and rises `md` into place over `standard`; the tab bar stands and the round back
  button only fades. Back (the round button or the system's) plays it the other way over `exit` on the
  `standard` curve, the page sinking `md`. A work tapped on the author's page flies its cover into the
  Book's page like any push to a book, and Back from there flies it home. The View Transitions API
  (`plugins/author-transition.client.ts`, `data-push-transition` in `main.css`); nothing with Reduce
  Motion, on a Back the browser animates itself, or without the API. The first opening of an author
  on a device stands in placeholders of its shape (the hero's ring and lines, four rows) in the
  Profile's wave, and the page replaces them whole when it comes, so nothing on it moves; opened again,
  it is there from the device's copy. A Book's series line, the first time, opens its room like a
  `Reveal` (Goodreads' line does the same); after that it is there in the first frame.
  **Late arrivals wait for the cover.** The hero's cover is at the top of the page and nothing that
  arrives can move it (its box is the stand-in's, and the flight's end, to the pixel: measured on
  Chromium at 4x CPU and on WebKit), but the series line (about 22 px) and the rating (about 26 px)
  open their rooms under the title and push the state line and the action down. An answer that came
  while the cover was still in the air did that on top of the hero's rise, two motions on one
  stretch of page, so both wait until nothing moves (`useAfterMotion`, `afterMotion`: the flight and
  its hand-over) and then open their room as above; what the device already knows stands in the
  first frame. No space is reserved for them: a Book without a series or a rating would carry a gap
  of that height (`BookGenres` reserves a row only for a Library Book, whose chips are almost
  always on the device).
- **Hero cover** (A11, prototype in `docs/prototypes/`). The Book sheet's hero cover turns to the
  finger: the touched side comes up towards it, at most 8° at the cover's edge, in perspective. The
  lean comes in over `instant` (the Press duration) on the `standard` curve, then follows the finger
  frame by frame; let go, it comes back flat over `standard` (a Web Animation), and a new press
  mid-way starts from what is on screen. Only the sheet leans (`[data-cover]`); the halo and the pool
  of light behind it stay where they are. It is the UI base's own `coverTilt`: the hero passes `tilt`
  to its `UiCover` (`#layers/ui/app/utils/coverTilt.ts`, `TILT_MAX_DEG`/`leanAt`/`mayLean`), so the
  hero and every other cover that asks to lean share one implementation and `stillCovers()` knows
  it. `UiFlipCover` owns only the flip and the drag-vs-tap gesture (a drag past the threshold
  swallows the click that follows its release, also with Reduce Motion on). A vertical move that
  starts on the cover scrolls the page (`touch-action: pan-y`): the browser takes it, the pointer is
  cancelled and the cover comes back as on a release; a move that starts sideways keeps it. A long
  press opens no image menu (`-webkit-touch-callout: none`, `contextmenu` prevented, the image not
  draggable). The pointer only: the phone's own movement (DeviceOrientation) does nothing, so
  nothing leans while the page is just held.
  **With the flight.** A press does nothing while anything moves (`moving()`: the cover's flight, its
  hand-over, a View Transition) or while the sheet is hidden for a copy flying in its place. Whatever
  measures the hero next calls `stillCovers()` first: Back (`leaving`, before `heroBoxOf()` and
  `coverCopy()`; `heroBoxOf` takes out only the page's rise, so a lean would move the box the copy
  starts from), a push from the Book sheet, Read now and its return, Change edition. The lean is put
  back at once, with no animation, and the flight measures the cover's own box. **Cost.** One
  `transform` write per frame (batched in `requestAnimationFrame`), the cover's box read once at the
  press, `will-change: transform` on the sheet from the press until it is flat again and not
  otherwise: no layout and no paint per frame, a style recalculation of the sheet alone. Measured in
  Chromium at CPU 6x (`pnpm perf:flows`, flows `book-tilt`, `book-back-held`, `home-to-book-pressed`,
  which read the lean off the sheet's inline `transform`): no dropped frame while dragging, about 1 ms
  of style work per frame at 6x, and the flight in and out unchanged against the build without it.
  **Flip and back** (`UiFlipCover`, `BookBackCover`): a tap, or Enter/Space while the cover has
  focus, flips the cover over `standard` to the Book's drawn back (Regal's flat `drawBack` in the
  Book's one shelf colour: genre, praise quotes, blurb, imprint and EAN-13 barcode, or a DOM fallback
  with the same fields — praise quotes included, so a quote-only description is not blank — on that
  colour when the build has no Regal or the tiny `regal-face` chunk cannot be fetched offline). The
  back is decorative at the 140 px hero size — the type is not meant to be read there and the full
  blurb stays in About below — and the fallback is `aria-hidden` because the summary already says
  its content. The action's label says what a tap will show ("Show the back/front cover"; no
  `aria-pressed`), and the sr-only summary (title, author, blurb, ISBN, with its words from the
  message file) stands outside the activation button (an empty native `<button>` overlay; the
  faces are `aria-hidden` decoration), which names it through `aria-describedby` while the back
  is showing (and updates a polite status). The face renderer is imported only on the
  first flip, never on page mount, and unflipping does not repaint it. With Reduce Motion the flip
  lands at once on the other face, with no lean.
- **Collections row** (the Library's way into Collections, A13). With no covers to fan (no
  Collections, only empty ones, or the list still loading) the row shows bookends in the fan's
  place. Covers that arrive while the row is on screen (the list loading, a first cover added) fade
  in over the bookends as they fade out, over `standard`, in place; the last cover gone, the other
  way. Nothing travels or resizes, and covers the row opens with are simply there. With Reduce
  Motion, a swap.
- **Profile photo** (#156). A photo that arrives while its avatar is on screen (the first download,
  a new one saved) fades in over `standard` on the initials under it; one the avatar opens with is
  simply there. The crop's picture follows the finger 1:1 and never animates; its sheet rises and
  falls like every sheet.
- **Collection cover.** The cover and crop sheets rise and fall like every `UiSheet`; the crop picture
  follows the finger 1:1 and never animates. A saved or removed cover swaps the custom image and the
  mosaic in place at the same 92 × 132 size (rows, header, fan, picker), so nothing moves; with Reduce
  Motion the same.
- **Profile** (#78). The year pills
  change the figures in place; the columns grow or shrink to their new height over `standard`
  (at once with Reduce Motion). Flipping the theme in the account rows crossfades nothing — the
  colours change at once, the switch's knob slides over `quick`.
- **Month rows** (a year in review). The Books of each month are a row of small covers
  (`ProfileMonthBooks`). When the page opens they slide in from the right, one after another, as
  Books pushed onto a shelf: each cover goes from 56 px to the right of its place and from invisible
  to 0 and full over `sheet` with the `sheet` curve, the covers of a row 40 ms apart (240 ms at most)
  and the rows 40 ms apart from the top (500 ms at most). `transform` and `opacity` only, no layout.
  A row below the fold waits and does it, once, as it scrolls into view (`IntersectionObserver`);
  rows that come into view together run top to bottom. Only the page's first open: a year switched to
  opens a fresh page and plays it; the page showing again or its data reloading does not. Covers
  stay tappable throughout. Reduce Motion: no animation, the covers stand at rest. Regal's row has no
  entrance of its own; this takes the stagger (40 ms a step, 500 ms budget) from the cascade of
  Regal's pile (`staggerIn`, `utils/stack/shuffle.ts`) and D's `sheet` token for the landing. The
  numbers live in `utils/monthIntro.ts`.
- **Loading** (the Profile and a year in review). The page stands in its final shape from the
  first frame, so nothing under it moves when the reading record lands: every section that will
  be there is there, at its height, its labels and frames real (the eyebrows, All lit, the grid's
  hairlines, the chart's height, the calendar's weeks up to today — today already lit — the star
  rows, the year cards) and a quiet placeholder in the `fillStrong` colour (`skeleton`,
  `main.css`) wherever a figure, a cover or a line of text will be. The placeholders breathe in
  one slow wave (`wave`: brighter, then back, over `wave` on the `wave` curve), each a little
  behind the one before, so the wave travels across a row of figures, down the star rows,
  corner to corner across the calendar; the chart's bars rise and fall in it the same way
  (`transform` alone). When the record comes, the figures, lines and covers arrive in place:
  they fade in and rise the last `xs` over `standard` (`arrive`, the UI base's `useArrival`); each bar grows
  from where the wave left it to its own height over `standard` (Web Animations from the measured
  height), the calendar's dots grow and tint into their days, the rating bars fill. A section
  the record turns out not to have (Reading days without days kept, Ratings with nothing rated,
  Records, Authors, the year in review's favourite) was guessed present — a member who reads has
  it — and closes like a `Reveal`, over `exit`, taking its space with it, so the page below
  glides up instead of jumping. A year in review's month rows hold a cover's placeholder
  each and, when the record comes, open as in Month rows. Guesses where the record can't be known before it comes: the Profile
  under All has four years and four authors, a year in review a cover in every month (none in the
  months still to come). A member whose Library (as this device holds it) has nothing finished
  (a new member, or one with only Books to read) gets no placeholders: the empty state is there in
  the first frame, over the account rows, which therefore never move when the record comes (it
  closes, like a `Reveal`, only if the record turns out to have finished Books after all). A Library
  the device has not seen yet (a direct load of the Profile on a fresh device) is not guessed at:
  the Profile asks for it next to the record, nothing but the hero stands under the name until one of
  them has answered (a moment), and the page then fades in whole, in the shape it is going to keep
  (opacity only; `quick` with Reduce Motion). The device keeps the
  last record (`stats` in the device's copy), so only the first visit on a device shows any of
  this: the next opens with the figures and refreshes them where they stand.
- **Sheet.** Rises from below the screen edge (`translateY(100%)` → 0) over `sheet` with the
  `sheet` curve; the scrim fades in alongside. Leaves over `sheetExit` with `exit`. Swipe down on
  it: it follows the finger, and closes when dragged more than 80 px or flicked faster than
  0.5 px/ms, otherwise it settles back (the UI base's `composables/useSwipeDown.ts`, `utils/sheetDrag.ts`).
  A finger does it the iOS way (`useSheetTouch`): a drag that starts in the sheet's scrolled list
  scrolls it until it is at the top, and from there the same drag moves the sheet.
  **Focus and the keyboard.** In two stages: focus moves into the panel at once (the focus trap and
  VoiceOver need it), and a sheet's `data-autofocus` field (Collection name, member name, series
  edit, own edition) takes it only once the rise is over — when `data-moving` clears — so the
  keyboard does not arrive on its own curve while the panel is still on `sheet` (the panel moves on
  `keyboard` while the keyboard is up: `lift`). Not `requestAnimationFrame` (one frame, not the
  rise). Guards: focus the member has put inside the sheet meanwhile is left alone; a sheet that is
  put back (`restore`) and Reduce Motion (nothing moves) focus the field at once; a fallback timer
  of `sheet` + 200 ms focuses it if the end-of-rise signal comes late or never (as `afterMotion`'s
  patience does); closing first drops the wait. `UiSheet`'s `deferFocus` (default true) switches it
  per sheet; `FIELD_FOCUS_AFTER_RISE` in the UI base's `utils/sheetFocus.ts` switches it per
  platform. It ships `{ ios: false, elsewhere: true }`: on an iPhone the field takes focus in the
  opening tap (iOS raises the keyboard only for a `focus()` inside the member's gesture, and no
  iPhone has shown it raised from a deferred one yet), everywhere else after the rise. Flipping
  `ios` to true defers on iPhone too, once a device check shows the keyboard still comes up.
- **A sheet comes back.** A sheet that leads to a Book sheet (Home's *Read in 2026*, the Profile's and a
  year in review's rows of Books) is open again when the member returns from that Book by Back (the
  system's or the page's own), and it comes back as if it had simply stayed open under the Book sheet:
  at its resting place, with its scrim full, its list scrolled where it was, and none of the sheet's
  own motion — nothing rises, the scrim does not fade in, and it is there from the page's first frame
  (`restore` on `UiSheet`, which turns its enter transitions off for that one opening; the page keeps
  what was open and puts it back: `composables/useSheetRestore.ts`). What plays is the page's: the
  cover flies back over the sheet (the flying layer goes above it, `data-over-sheet`) and lands on its
  row in the sheet. A fresh opening (the tally tapped again) rises as always, and the way out is
  unchanged. Reduce Motion: as for every sheet, nothing moves either way (checked by eye; no flow).
- **Book sheet expands with scroll.** On the new Book sheet (narrow screens, motion allowed,
  scroll-driven animation support) the sheet body's 0–64 px scroll drives paint/composite properties only:
  a constant full-viewport panel is clipped from the inset rounded sheet to full-bleed via `clip-path`,
  the header settles to the page bar by `transform`, the grabber fades, and constant surface padding keeps
  the scroller geometry fixed so content scrolls 1:1. The reading card stays a raised card over the
  cover-light hero; below the hero action the rest of the Book is one flat reading page on the sheet
  surface (hairline-divided sections, serif section headings, no separate card boxes), drawn the same on
  inert neighbours. Horizontal line breaks and the measure width do not change while the mask and
  controls travel. Expansion reverses on scroll back using CSS alone. Reduce Motion or unsupported clients
  keep the fixed rounded sheet. The scrim's translucent wash and `--blur-chrome` backdrop blur are static
  (no blur radius recomputation while dragging); reduced transparency and glass-off keep the opaque wash.
  The compact header's progressive blur veil (four masked layers adding up to `--blur-chrome` at the
  top, falling to clear content with no solid backing; opaque gradient fallback for glass off and
  reduced transparency) and title (no bottom border) fade out together over the instant token; a fast
  upward scroll back to the sheet drops both at once. A fast upward scroll (or touch momentum)
  reaching the top of the sheet, when it is open, topmost and the pager idle, springs the panel down
  16–42 px and back over `unfold` (Web Animations on `translate`); pointer input, a horizontal gesture,
  downward wheel, Reduce Motion or a moving/pager/keyboard state cancels it. A Book → Notes → Back return
  puts the same sheet back at its remembered scroll (expanded when scrolled past the range) with no rise
  or flight.
- **Tab bar over a Book sheet.** The open Book sheet keeps the same floating bar
  (`components/shell/TabBar.vue`, `layouts/tabs.vue`, `utils/tabBar.ts`) visible, tappable and
  keyboard-reachable over the panel, but minimized: a uniform `scale` of `0.84`
  (`TAB_BAR_MINIMIZED_SCALE`) about its bottom centre (`transform-origin: 50% 100%`). The
  capsule keeps its aspect, glass, edge, shadow and pill radii, and its icons shrink with
  everything inside it (26 px → 21.84 px; 72 × 62 tab slots → 60.48 × 52.08, still above the
  44 px touch target); the 296 px layout box and the floating bottom gap stay where they are
  (`offsetWidth` and the sheet's content room do not change; only visual scale, so nothing
  reflows and `data-morph` measures what is drawn). The bar never fades or hides. Opening the
  Book shrinks it over `standard` on the `standard` curve only after the Teleport into the
  Book panel has painted (two animation frames), so the transition runs in the panel instead
  of being cut by the host swap; `still` holds the away slide while `.bar.still.over-book`
  keeps the `scale` transition. Closing the Book — ✕, Escape/Back, scrim, swipe down, cover
  origin/morph, tab or Search, a programmatic close — starts the grow-back at the logical
  close while the bar is still in the panel, over the same token and curve, so it lands at
  full size as the panel leaves and the Teleport back to `body` after after-leave has no
  jump, flash or replay. A child sheet above the Book keeps the minimized state (the bar
  returns to the page behind it and back into the panel without a scale change); Search from
  Book closes the Book and morphs from the capsule as drawn, the returning bar full in the
  page. Closing before the shrink has started cancels the pending frames and leaves the bar
  full. Reduce Motion flips between full and minimized geometry at once with no travel (the
  0.84 geometry is kept), and the bar stays reachable.
- **Book sheet pager and cover origin.** From an ordered list (Library's active
  segment with filters/sort, Search results, Collections, Home's Up next, profile/member lists) the Book
  sheet carries the list's ordered keys (a tap-time snapshot extended by keys the still-mounted list loads
  since). At rest the active sheet is capped at `--size-max-content` (480 px) and inset by
  `max(--spacing-md, (100vw - 480px) / 2)` on both sides (16 px on a 390 px phone; on 513–767 px it is
  centred in the viewport). Neighbours sit `--spacing-xs` (4 px) behind it with the same width, rounded
  top and cover-light surface, 16 px lower, dimmed above the scrim, `aria-hidden`/`inert`; no peek beyond
  an end. A 390 px phone shows 12 px of each neighbour at the viewport edge; on 513–767 px the visible side
  margin grows with the centred sheet inset (about 106 px at 700 px, up to ~140 px at 767 px) while the
  cards keep their 4 px gap (every width opens the Book sheet with its peeks; no 48rem page fallback). The larger cover frame
  narrows to fit tall artwork without cropping, both on the active Book and on its peeks. Wider art keeps
  the standard frame width. The incoming peek's measured cover ratio carries into the committed body; its
  painted peek artwork and glow are retained over the new hero until UiCover accepts and decodes its own
  foreground candidate (a blank 1 × 1 stand-in never counts, a fallback still waits, and a stale decode is
  ignored), so neither the cover nor its glow flashes or empties after the settle. The handoff copy is
  captured and its images decoded while the settle runs, before it is inserted, so its first painted frame
  already carries the peek cover rather than the sheet underlay (a warm swipe's whole-cover flash); an
  immediate or Reduce Motion move waits for that decode before committing (bounded at 400 ms). The inert
  track stays behind the live panel. On a paged handoff the glow moves from the copy onto the flip face,
  unlike a plain list copy. Neither halo gets a separate 3D layer, and the cover paints after the genre
  chips and reading card so Chrome need not rebuild their overlapping layer at release.
  A cold first open from a list cover holds that loaded cover sheet over the hero and seeds the hero frame
  with the list artwork's measured ratio until the hero's own xl image is accepted and decoded, so the first uncached open matches
  the warm one. While a handoff copy is held the hero's own elevation shadow is suppressed so the copy's
  single shadow never doubles in dark mode and returns with the hero on release; the copy owns the glow too,
  with the hero's own halo and pool hidden without a transition until the copy leaves, so the blurred halo is
  never painted twice or pops on release. A fixed bottom fade in the
  sheet surface sits above the pager and its peeks (below the top-layer tab bar) and stays at the screen's
  bottom edge through drags, settles and commits instead of travelling with the sheet. It is shown only
  while the open sheet surface covers the bottom (hidden while entering and throughout a cover-flight leave
  over the scrim/origin) and follows iOS's stranded-viewport pan with `screen-bottom`; it is the same opaque
  surface gradient as before, unchanged by glass-off, reduced transparency and Reduce Motion. The scroll clip opens the sides in step
  with the top, covering both peeks at 64 px without reflow; the flat reading page and its horizontal
  measure stay put through the expansion and on the peeks. On horizontal intent the incoming
  card draws its header, metadata, reading actions, About and Notes pair from the same components and
  caches as the live sheet, its revealed content fading/sliding in from the edge it enters from. Both
  sides ahead (up to two Books each way) are warmed (page, description and cover) when the sheet opens or
  the active Book changes, and the second-next/second-previous peek cards are mounted offscreen in the
  same pager track (`next-beyond`/`prev-beyond`) and translate with the drag/settle, so every peek edge
  is already populated and already in the track as it arrives (no entrance animation or pop at commit).
  It lifts and undims over the centre-to-centre distance, including the gap.
  A horizontal drag tracks the finger 1:1 with a rubber-band at the ends, axis-locked
  against the sheet's vertical scroll/dismiss and ignored on controls, horizontal scrollers and child
  layers; release settles on distance or a directional flick (`standard`) and replaces the layer address; a swipe begun while a settle is still running queues behind it (bounded, newest dropped past four) and runs after the commit's DOM update, so fast successive swipes all land.
  `/book/<key>` (with `?with=` when present) as an edition replace, with a fresh body/hero and scroll
  reset; no wrap. Back closes to the origin list and focus returns to the active Book's visible row
  (original trigger/heading fallback); a swipe clears a stale Notes return and Notes Back restores the
  active Book at its remembered scroll. Ordinary 2D list taps grow the sheet out of the tapped cover
  instead of rising from the bottom: the panel clips from the cover rect to the scroll mask's rounded
  rest shape over 315 ms (midway between `standard` and `sheet`). The cover and content grow together
  around the jacket, blending from the list copy to the live hero before the glass chrome fades in.
  Scrolling or swiping can take over immediately. Covers carry an explicit identity for the return:
  `data-book-cover-key` (their Book sheet key, on `BookLink` anchors and `UiBookCover`, optional `bookKey`)
  and a per-rendered-instance `data-book-flight-id` (`UiBookCover`'s frame); `data-cover` is unchanged, and
  snapshot, handoff, edition-copy, flight-copy and held copies scrub both identifiers so only live page
  covers count. Closing reverses to the active Book's visible origin cover or falls back to the base sheet
  leave; the close target is resolved before any flight layer is built
  (`utils/bookSheetCloseTarget.ts`). The exact captured cover (the tapped cover, or the paging return
  cover for the active Book) wins; only when that node is gone may a nearest valid same-key live cover
  stand in, and only while the activation's origin context (the route's full path, whether Search was
  open when the sheet opened, and Search's query and own/other result keys) is present and unchanged. A candidate must be connected, have a finite box,
  be visible through its ancestors (`display`, `visibility`, `opacity`, `content-visibility`; nested
  `inert` fails, a body-level modal inert does not), keep at least 24 px visible on each axis and half its
  area inside the viewport and ancestor overflow/`contain: paint`/`clip-path` clips, and not be hit-test
  occluded (the closing sheet's own layers are ignored); covers inside the sheet, pager, peeks,
  flight/handoff layers or hidden layers are rejected, and a Search result cover is valid only when Search
  was the underlying origin and is still open and unchanged. A paged close targets the active Book's own
  cover (never the originally tapped Book) and an edition replace targets only the new key; a programmatic
  open without a captured cover may use a valid same-key cover only with its origin context present and
  unchanged. Navigation, tab, context and Search closes (including a navigation already pending when a cold
  activation opens) take the standard leaf slide-down (`translateY(100%)` over `sheetExit`, 260 ms, `exit`
  easing, scrim fading) even while the sheet is open at rest; logout/member reset disposes the host and an
  edition/target change aborts an in-flight flight (a later close after an edition replace targets only the
  new key). Layer Back keeps morph eligibility while the route and Search query/results state are unchanged,
  and a cancelled or failed navigation clears its marked reason for the next ordinary close. With no valid target (a leaf reason, a missing cover, or the captured node still connected
  but hidden) the close falls back immediately to that leaf leave and leaves no flight layer,
  `data-book-sheet-hidden`, clip-path, will-change or handoff residue. Reduce Motion and restored sheets
  skip the growth; Regal's measured 3D shelf flight (its 140 ms / 6 px fade fallback unchanged) keeps its
  own motion; cold bodies keep the tap cover sheet and its measured ratio until the hero's own cover is
  accepted and decoded.
- **Reveal.** Something that was not there until it had something to say (the Book sheet's figures,
  chart and reading log before any progress was tracked, `UiReveal`) opens its room and fades in over
  `standard`, so what sits under it glides down instead of jumping; it closes over `exit`. Clipped only
  while it moves. With Reduce Motion a short fade over `quick`, no travel. The room carries
  `data-moving` while it moves.
  Home's small import offer (one to three entries, `HomeImportOffer`) is one: it stands in the first frame when the
  device's Library says so (no opening, nothing moves when the lists arrive) and closes like a Reveal when
  the × is tapped, or when the one question about an import on another device says yes.
  The Book sheet's sections below About (`BookSection`: More from the author, Similar books next) are
  one too, whole (heading and content) in one room: nothing is reserved for them and they have no
  placeholders, because they sit at the page's foot and start their data only when they near the
  viewport (one IntersectionObserver on the section's root); they open when the data is in and are
  not in the page at all when there is nothing to show (offline without a copy, an error, no data).
- **Search morph.** As iOS 26 and Apple Books do it, the tab bar's capsule turns into the search
  palette (`overlay`, `standard`) and back (`overlayExit`, `standard`):
  - the capsule widens into the palette: its outline grows from the capsule's to the palette's
    and its glass becomes the palette's raised surface, which covers it early on;
  - Search's icon flies from the capsule to the front of the query row (from the tab bar's 26 px
    to the row's 19 px, from faint to lamp), pulling the query in behind it; Home and Library stay put in the
    capsule, which stays where it is under the veil until the palette has covered it. Cancel
    fades in at the row's end (Home and Library come back into the row once the keyboard is
    down);
  - the page behind blurs and dims (the veil fades in);
  - the results area (whatever the overlay's slot holds: the list, or a single quiet loading
    hint; there is no source strip) unrolls upwards as the outline's top edge rises, fading in
    until 70 % of the way;
  - the shadow grows out of the capsule's and fades in;
  - the capsule's Home and Library fade out before the flying icon reaches them, and on the way
    back return only once it has passed, so the icon never crosses a visible tab.

  Closing — Cancel, a tap on the page behind, a swipe down, Escape, or going to another page —
  plays the same keyframes back to front, landing softly on the capsule; the tab bar takes over
  at the very end, pixel for pixel. The morph can be turned around at any point (Search tapped
  again while it closes, the page tapped while it opens): the new direction starts from the
  progress already on screen. Swipe down follows the finger 1:1 and lets go or settles back as
  on a sheet; letting go far enough runs the close from there.

  The keyboard: once the query has it, the palette sits `--spacing-sm` above it, moved there by a
  transform over `keyboard` with the `keyboard` curve as soon as the visual viewport reports the
  new height. In the installed app (and in Safari with its toolbar collapsed) that happens as the
  keyboard starts to rise, so the palette rises with it; with Safari's toolbar expanded WebKit
  reports it only at the end (WebKit bug 265578), and the palette follows after.
- **Push to a book.** Tapping a book wherever it shows its cover — Home's reading card (its cover or
  its title) and Want to read, a Library row or card, a search result, a Collection's row — flies that
  cover from where it is on screen into the Book sheet's hero over `standard`. The Book sheet fades in
  as the page left fades out (one's opacity the other's complement, so the two never both read at
  full strength), and its content from the hero down rises `md` into place; its pinned top bar and
  its light (the ambient glow, the cover's own halo) only fade in, they do not fly. The cover in the
  air is the one that was tapped, showing exactly what it showed (its image, its thumbhash, or the
  cloth); laid out at the hero's size, it lands on the hero's pixels. The tapped image is sized for
  its row, so it is never shown blown up: the hero's own image (asked for when the finger went down)
  is laid over it in the air as soon as it is decoded — from the first frame when it is in, faded in
  over `quick` when it arrives on the way — and until then the row's image fades to the thumbhash
  under it as the cover grows past its own pixels. A Placeholder hero's cloth, with its type, fades
  in over the tapped cloth on the way. A cover that lands with the hero's image stays on the hero —
  in its sheet, so it scrolls and fades with the page — until the hero's own image is decoded and
  has faded in, so it never shows twice; one that lands without it (a slow network) lands on its
  thumbhash, and the hero's image fades in there. A cover's image (and the halo made of it) fades in only once it
  is decoded, and the halo cross-fades with the pool of colour it replaces. A Placeholder flies as
  cloth and gains its title on the way. The tab bar does not move; the search palette, when the tap
  was on a result, turns back into the tab bar under the flying cover as it does for any navigation.

  The same flight serves the public reading page (#171): a cover tapped in its rows (Currently reading,
  Favourites, the shelf, Recently finished) flies into the hero of that Book's card (`/r/<token>/book/<id>`),
  the card's content below it rising in, and Back — the card's link to her page, or the browser's — flies
  it back into its row with the page as it was (scroll included); a card opened from a link has no page
  behind it and goes to the page without a flight. Both pages sit in the `reading` layout, which holds
  the flight's two layers, so they stay installed while one page replaces the other. The hero is marked
  `data-flight="hero"` (the Book sheet's too), the page `data-flight="page"`.

  The hand-off is the same on every device, however slow: from the tap until the flight starts, a
  still copy of the page being left stands in for the live page, so the frame in which the router
  has drawn the new page but the flight has not started never shows it bare; and the flight's first
  frame shows where it starts, held still until it is on screen (a busy first frame would otherwise
  show the cover half way there — on `standard` the first 50 ms are half the travel).

  Back — the back button or the browser's — plays it the other way over `exit` (on the `standard`
  curve, landing softly): the hero flies back into its row, the Book sheet fades out and sinks `md`,
  and the list fades in exactly where it was (same scroll, same tab place: the flight never moves
  the page). The cover is as sharp on the way back as on the way out: the hero's own image flies the
  whole way, never cross-faded with the row's small one (blown up on the way it would be a blur), and
  it hands over to the row only once landed on it: it stays there, in the row's sheet, until the
  row's own image is decoded and showing (the row was off the document while the Book sheet was open, so a
  browser may have dropped what it had decoded; a row opened before its image came has only its
  thumbhash), then fades out over `quick` at the same size. A cover that left without the hero's
  image on screen flies the row's, which goes to its thumbhash while the cover is larger than it
  holds sharply, as on the way out. Only into the page it came from, and only if its row is on screen: a row scrolled away,
  a book opened from search (the palette is gone), or a list still loading → the cover leaves with
  its page in a cross-fade. A Back the browser animates itself (iOS Safari's edge swipe) gets no
  flight on top of its own. Tabs and links from the Book sheet are new places: no flight.

  Interruptible like the search morph: Back tapped while the cover is still flying in turns it
  around from the point on screen, and the same book tapped again while it flies back sends it in
  again from there; anything else lands the running flight at once. A Book this device has not
  seen yet (an author's work, the next of a series) has no hero for a moment: its page stands a
  quiet box at the hero cover's place, the cover flies there as to any hero, lands and waits on it,
  and the hero takes over in the same place once drawn. A page with neither (a public Book card
  still loading) is waited for a frame or so, at most `standard`, and the cover then fades where
  it is. What goes wrong, and what the flight does instead, is listed under *How the push to a
  book is built*.
- **A book opens at once** (a Book this device has not read yet: a work of a series, an author's page, a
  friend's shelf). The page used to show only the flying cover (landed on a stand-in) until the Book's own read
  came back, a second or two on a slow line. Now the link that opens it hands the page what it knows, on the
  touch-down (`rememberPreview`, `utils/bookPreview.ts`: its title, its cover as the row shows it, the authors and
  the page count where the card has them, and where it stands in its series: Home's "Book 2 of 9 · The Expanse"),
  and the page reads it once in its setup, so the first frame has the hero: the cover, the title, the series line.
  A card that carries the Book whole (a Library row, the Currently reading card) needs no preview: the page is
  hers from the first frame (`stores/book.ts`, `page`). What the page cannot know waits in placeholders of the
  size of what comes (the Profile's `skeleton wave`, still under Reduce Motion): the author's line, the facts, her
  state and its one action (a line and a full-width button, the commonest, a Book not in her Library), the
  description (four lines). The Book's own answer replaces the preview in place: the same title and cover (a
  Placeholder cover keeps its identity through the swap, so it is not started afresh), the authors and the rest
  arrive where their placeholders were (`arrive`), and nothing above the fold moves (`e2e/book-open*.spec.ts` measures
  the title, the series line, the facts and the action before and after). Nothing in a preview is given as the
  Book's data: no action works on it (no Add, no options) until the Book is there, and a year the card has is the
  *work's* first year, so it is left out. A Book that turns out missing drops the hero and says so; one that fails
  to load keeps it with Retry. Opened cold (an address, a reload) nothing is known: the page's shape in
  placeholders, with the stand-in at the cover's place for a cover that flies in. With the hero there from the
  first frame, Back during the load flies the cover home like any other (the hero is the cover it flies from).
- **Home keeps its place** on the way back. The tab pages are kept alive (their DOM stays) and the router restores
  the place the browser saved for the entry (`router.options.ts`), once the page is tall enough for it
  (`untilReachable`). Back to a shell page that is not a tab root (the Profile and the settings pages it opens)
  first tries the app's own remembered place for that page (the tab bar's router hook records `tabPlaces.leave`
  while the old page is still in the document; `scrollBehavior` runs too late and would record the top): the
  browser's push-time save can be shrunk when the page re-renders between the
  tap and the push, and the member would land well above where she left it. A page that has landed then holds it for `KEEP_PATIENCE` (1.5 s): rows that come in after the
  landing can make the document shorter for a frame before it is taller again, which clamps the scroll to the
  document's end, and the member found Home at the top (`keepPlace`, `utils/tabPlaces.ts`: put back only upwards, only
  when the place is within reach again, never against a member who scrolls or taps, never against the browser's own
  scroll anchoring pushing the page down). `e2e/book-open*.spec.ts` shrinks Home right after it landed and checks it is
  back at its place (WebKit and Chromium), `tests/tab-places.test.ts` holds the rule.
- **Tab bar away.** On every page (Home, Library, Friends, the Profile, a book, Collections, a Collection, Import) the tab bar
  slides down past the screen edge and fade out while the member scrolls down, and
  come back on a short scroll up — away over `exit` with the `exit` curve, back over `standard` —
  by `transform` and `opacity` alone, so the page under it is never laid out again. The scroll counts
  as intent only once it has gone 10 px in one direction from where it last turned
  (the UI base's `utils/hideOnScroll.ts`), and the bar is always there at the top and at the very end of the page.
  It only makes way where there is something to read for it: a page that scrolls less than `MIN_END_PX`
  (640, about one screen of the phone) past the fold keeps it, however far down she is (#205).
  It is never away while search opens, is open or closes, while a sheet or
  confirmation is on screen, while a field has the keyboard, or with Reduce Motion on, and focus
  moving into it (a screen reader's, a keyboard's) brings it back: search opened with the bar away puts
  it in its resting place first, with no transition, and the morph grows out of it there. A change
  of page (Back included) brings it back on the way. A screen that fills the room (`immersive`:
  Your shelf, a Book's chapter of Notes, a buddy read's thread) has it away for as long as it shows,
  and **draws it away from its first frame** — no slide over that screen's own content (`utils/tabBar.ts`).
  On the Book sheet the same bar stays visible and interactive, minimized over the open sheet (see *Tab bar over a Book sheet*). Choosing a tab or Search closes the
  Book and opens the destination; the page
  fades and pads out under it.
  The bar belongs to the page being left and leaves with it: entered from a tab it used to stay where the
  old page rested and animate out over the thread's composer for `exit`, so the same screen entered from a
  reload (nothing had to change for it to be away, so nothing was drawn) and from a tab looked like two
  different screens. Reduce Motion and the `immersive` rule reach the same result: the bar is not drawn.
- **A chapter's notes** (a Book's chapter of Notes, a buddy read's Section). A thread the **store already
  held** — the chapter opened before, back to the overview, and in again: the page is destroyed and built
  again (`definePageMeta` `key`), and the store answers `loaded: true` in the first frame — is revealed as
  it arrives: the thread fades in and rises the last `xs` over `standard` on the `standard` curve, **one
  motion for the whole thread**, the same for six notes and for forty, never a per-message cascade
  (`utils/threadReveal.ts`). Keyed on that one case only (`useThreadScreen`'s `revealed`, read
  synchronously at setup): a thread that had to be read arrives from under its skeleton with the motion its
  own arrival already plays (the base's `chat-arrive`), so a reload is unchanged. **The scroll does not
  move**: the motion is on the thread's scroller, not on the list inside it — a `translateY` on the list
  grows the scroller's own content by its 4 px and the scroller slides them back as it ends (measured on
  the production build) — and `transform`/`opacity` lay nothing out, so the newest note stays where the
  base put it. Reduce Motion: no travel, the state arrives over `quick`.
- **You both read** (a member's profile; docs/plans/shared-books-slideshow.md, B and H; `components/friends/BothRead*.vue`,
  Regal's `RegalBooksReel`). An exception to "nothing moves for its own sake", granted by the owner (variation A,
  the Reel, exactly as mocked): after the section has come into view, once per app session for each friend (coming back to her page finds it resting), the Books stand on an arc
  and the one in front changes by itself, one round of 3.2 s beats (0.8 s move on `standard`, 2.4 s hold), then it
  rests on the newest Book and stays still. It stops at once on any swipe, tap or key (Manual: only Play on the pause
  button starts it again, also after the detail closes; Regal's own button), off screen, in a hidden tab and when the page is kept
  alive away. A swipe follows the finger 1:1 and a flick glides and snaps to a Book (Regal's row drag); a vertical drag
  still scrolls the page. The pills and the caption under the Book in front come in over `standard` once landed and
  leave over `exit` before the next move. A tap on the front Book takes it out as Your shelf's row does (Inspect
  pose, the sheet over `sheet`, the caption morphing into the sheet's title). The poster under it (the covers
  drawn flat) changes the front Book over `standard` (transform and opacity) and cross-fades with the canvas over
  `standard` when the 3D has its first frame. Regal's pause button (WCAG 2.2.2) is a control, not a motion. A reel that rests off screen goes on when it is back in view.
  Reduce Motion: no 3D at all (not even fetched), no auto-play, no glide: the poster, where a neighbour tapped
  comes to the front at once.
- **Your shelf** (#23). The shelf page has no stand-in, like the cards: the room is its plain surface
  while Regal's code comes, and the Stack arrives with Regal's own entrance, the settle-in a re-sort
  ends with (the Books drop a little into their places from the bottom of the view up; Regal holds it,
  unseen, up to 0.8 s for the faces in view), not at all with Reduce Motion, where the pile simply
  stands. The cards' row (the Profile's, a year in review's, Home's *Read in*
  sheet) has no stand-in and no fade of ours: the owner's screens warm it on idle (anyone's card warms
  its own when it mounts), and the card, which keeps its size, is its plain surface until the row has
  drawn the Spines in view; then Regal's intro
  plays, the Stack's turned for a row (each Book pops in a little to the right of its place and slides
  home, cascading from the left, the newest last, 0.7 s; the month sheets, dates, focus label and scroll
  bar fade in as they settle), once per mount and not at all with Reduce Motion, where the row simply
  shows. The row mounts with its screen and draws its Spines off screen; Regal holds the intro until
  the card is first seen (`intro="visible"`, regal#80), so the Books are there as she scrolls to them and
  the intro plays where it is seen. The 3D itself moves as Regal decides (the Stack's scroll and flick,
  the row's sideways scroll with the Books tipping towards you as they pass the middle, a Book coming
  out and turning, a Book breaking out of the row to the middle of the screen and landing back where it
  was shown): Regal's own motion, which honours Reduce Motion itself. A member's shelf (every Book in
  its one colour, flat faces) adds no motion of its own: a Book far from the view starts as its plain
  colour and its title is printed on before it scrolls in (a view height ahead, further ahead in a
  fling), so a Spine is never seen changing; the low-power and Reduce Motion rules are Regal's Stack
  rules, unchanged (on-demand frames on phones, no intro or shuffle with Reduce Motion).
- **Change edition.** The Book sheet stays the same page (and where it was scrolled) when its entry
  changes to another edition: the old cover, title, author and facts (and what the Book is about)
  lie over the new ones, and once the Change edition sheet has fallen away and the new cover's
  image is decoded (at most twice `sheet`, then the new cover shows what it has and fades its image
  in itself) the old ones fade out as the new ones fade in, over `standard` — the cover cross-fades
  in place, the 2:3 box being the same — and the light in the room turns from the old cover's
  colours to the new one's (the colours themselves animate: a fading light would draw its grain on
  its own). The content below (status, actions, history) is the entry's and does not change; if
  the new title takes more or fewer lines it slides from where it was to where it is now over
  `standard`. Interruptible: leaving the page or another change ends it at
  once, the new edition in place. Reduce Motion: the cross-fade alone, nothing slides.
  The same plays for a Book that is not in the Library when she picks another edition to look at
  (Change edition's read-only form, `edition.viewing`): the page's Book changes, nothing is saved.
- **A list changes.** Finish, Abandon or Start moves a Book from one list to another: the list on
  screen holds still until the sheet has fallen away (`useSettled`), then the card or row that
  leaves fades over `exit` while its room closes over `standard`, so the ones after it slide up and
  the page shortens as smoothly; one that arrives opens its room and fades in over `standard`
  (`UiListMotion`). A change made on another screen (a Start on the Book sheet) plays when the list
  is back on screen. Interruptible: an item reverses from the height it has. A list never moves
  items it measured off the page (a kept-alive tab in the background re-rendering): coming back to a
  tab shows its list in place (checked by eye; no flow).
  The lists' quiet refresh when a tab comes back waits for whatever is moving (the cover flying back
  into its row and handing over, the Profile's View Transition: `afterMotion`, the UI base's `utils/motion.ts`)
  before it is applied, and an entry that did not change stays the same object, so a refresh
  that changed nothing re-renders nothing (`reuseEntries`).
- **Collection rows.** The Books on a Collection's page keep their real `<ol>`/`<li>`, links, drag
  handles, live region and native page scroll; only their presentation follows the quiet
  AnimatedList feel (no copied listbox, selection, wheel or scroll). Each row is layered: the `<li>`
  carries the drag transform (`useDragReorder`), the track inside it carries the horizontal swipe
  (below), and the surface inside that carries the visual motion, so the layers compose. When the page
  opens, its rows enter once: opacity 0 to 1, a rise of `sm` and a scale 0.98 to 1 over `standard`
  on `standard`, two fifths of `instant` (40 ms) after the one before, capped after seven steps
  (280 ms) so the eighth and later rows land together. The list carries `data-moving` until the last
  row lands; a pointer press, focus, order change, hidden tab or unmount lands them at once. It never
  replays on a sort, drag, scroll or re-render, and Reduce Motion skips it entirely. A Book added
  (search, the Book's picker, or a future Undo restore) opens its room and fades in over `standard`
  (`UiListMotion`) while its surface rises and scales in alongside; one removed closes its room and
  fades out over `exit` while its surface settles down `xs` and to scale 0.98. `UiListMotion` is
  `still` (no FLIP move), so sort swaps and drag commits stay instant; a leaving row is inert for
  drag measurements until it goes or comes back. Hover fills the surface (`fill`) where the device
  hovers; a press fills `fillStrong` and scales the surface to 0.99 over `instant` (no filter or
  backdrop animation), suppressed while the row is lifted or making room during a drag. Reduce
  Motion: no entrance, travel, scale, stagger or press scale; rows are at rest at once and insertion,
  removal and sort change state at once. Flow: `web/e2e/collections-list-motion.spec.ts` (entrance
  stagger and once-only, press, add/remove/re-add rooms, instant sort, Reduce Motion, 320 px and axe
  in both rooms), `web/tests/collection-list-motion.test.ts` (the stagger helper and source
  contracts), with the drag flows in `web/e2e/collections-drag.spec.ts` and
  `web/e2e/collections-drag-chromium.spec.ts`.
- **Library lists.** The Library's three Status lists (Want to read and Finished rows, Currently reading compact cards)
  reuse the Collection row motion through the same shared composable and stylesheet
  (`composables/useEntryListMotion.ts`, `assets/css/entry-motion.css`): real `<ul>`/`<li>` lists whose
  rows are `li > .track > .surface` (`LibraryEntryRow` and `ReadingCard` are the surface). Opening a
  segment staggers its rows once with the same 40 ms steps capped after seven, rise of `sm`, scale
  0.98 → 1 and fade over `standard` (`entry-in`), with `data-moving` on the host until they land; a
  press, focus, order change (sort/filter/chip), hidden tab or unmount lands them at once. A sort
  reorders at once (`still`), and no sort, filter, chip, Undo or quiet refresh replays the opening
  stagger. Behind the initial mount `UiListMotion`'s room hooks would see rows that were already there
  (the Library mounts its lists after the store loads, and a cached list can fill in later): those rows
  skip the enter hook and stay at their full box (`data-entry-opening`) while the surfaces carry the
  stagger, so only a genuine later addition opens its room and rises/scales in, and a removal closes
  its room and settles/fades out (`entry-out`). Finished's years are staggered as one list across their
  year groups; the sticky headings stay still and another sort swaps to one heading-less list without
  replaying the opening. Rows fill on hover (`fill`) and press (`fillStrong`) and scale their surface
  to 0.99 over `instant`; Reading cards take the press scale without the fill (no double animation with
  their internal links). Reduce Motion: no stagger, travel, scale or press scale; rows are at rest at
  once.
- **Library sticky toolbar, year headings and veil.** The Status tabs and the quiet single view button
  share a sticky row (`top: var(--safe-area-top)`, plain CSS, no animation) that stays pinned on every
  segment; a fixed strip over the status-bar inset above it (`library.toolbarVeil`: the Book sheet's
  masked blur layers tinted to the surface, solid fallback with Glass off or reduced transparency)
  never shows raw content under the clock. Finished's year headings pin at
  `calc(var(--safe-area-top) + var(--library-toolbar-h))`, the measured height of the row (ResizeObserver,
  fallback 44 px), so they sit exactly beneath it with no overlap or jitter at 320/360/390, also with
  Reduce Motion. The active filter chips row sits outside the sticky block (no border; it scrolls with
  the list): when the first chip appears or the last leaves, `UiListMotion` opens/collapses its room
  (height, padding, opacity over `standard`, `data-moving` until it lands, Reduce Motion swaps at once);
  individual chips join/leave through `TransitionGroup` (opacity + `xs` lift + scale 0.96 over `quick`)
  while neighbours slide over `standard`; when the last chip goes, the row itself takes the leave
  (no chip-level leave on top of it). Flow: `web/e2e/library-motion.spec.ts`
  (opening stagger on the three lists, enter/leave on filter/chip, sort no replay, sticky years across
  sorts with the toolbar veil, pointer cancellation, Reduce Motion), `web/e2e/library-refine.spec.ts`
  (chip row enter/leave and single-chip leave transitions, reading cards vs Home, axe in both rooms),
  `web/e2e/library-toolbar.spec.ts` and `web/e2e/library-toolbar-chromium.spec.ts` (320/360/390 EN/DE
  with two-digit counts, single quiet view button, borderless chips, unified Filter & sort sheet),
  `web/e2e/library-sticky-year.spec.ts` and `web/tests/library-year-veil.test.ts` (sticky row across
  all segments, year headings beneath the measured height, veil layers/Glass states/fallback),
  `web/tests/library-motion.test.ts` and `web/tests/library-refine.test.ts` (source contracts); the
  swipe flow is `web/e2e/library-swipe.spec.ts`; Collection's own flow is
  `web/e2e/collections-list-motion.spec.ts` above.
- **Collection row swipe.** A row's `.track` follows the finger 1:1 from closed or its current position
  up to the 80 px guard, then resists past it as the danger Remove action block emerges behind it: an
  80 px full-height rail in `--color-error` with a 20 px Lucide `trash` icon over the 11 px medium
  `collection.remove` label in `--color-on-ink`, 4 px apart and centred (the Vue Bits action look). On
  hover-capable devices it takes an 8 % `on-ink` overlay; pressing it scales to 0.97 over `instant` on
  `ease-standard`. Horizontal
  movement locks after a 10 px hysteresis only when `|dx| > |dy|`, so vertical drags scroll and cancel
  the swipe. On release the track and rail settle over `quick` on `ease-standard`, chosen from the last
  pointer samples' velocity (~110 px/s flick opens or closes) and the projected resting position;
  opening another row, tapping another row, the open surface or scrolling closes an open row with the
  same quick settle. Past ~60% of the row width a full swipe commits the removal on release (with a
  10 ms haptic pulse where available) and the row leaves through `UiListMotion`'s room close and
  surface exit. The layers compose: `<li>` drag transform, `.track` swipe `translateX`, `.surface`
  press/entrance/exit; a lifted or settling drag disables swipe, and a drag lift closes any open swipe.
  Reduce Motion: the finger still moves the row 1:1, release/full-swipe/keyboard open-close snap at
  once with no settle animation, the action takes no press scale or hover transition, and the list
  change stays instant. Flow:
  `web/e2e/collections-swipe.spec.ts`, `web/e2e/collections-swipe-chromium.spec.ts`,
  `web/tests/collection-swipe.test.ts`.
- **Collections are listed by last edited** (docs/parity.md, Collections): an edit moves a Collection
  to the top, but a list that is on screen never reorders under her. The Collections page and the
  picker take their order when they are entered (`useEditedOrder`) and keep it; the page's list holds
  still under a sheet and changes after it (`useSettled`): a new Collection opens its room at the top
  (`UiListMotion`, `standard`), the ones below glide down; one that is gone closes its room. The picker
  adds a new Collection at the end and never moves a row (the sheet may still be rising). Reduce Motion:
  the list simply changes (checked by eye; no flow).
- **Collection Undo toast** (docs/parity.md, Collection): a waiting removal rises the last `sm` and
  fades in over `standard` above the floating tab bar; it leaves with a fade over `exit` (its 5 s,
  Undo, or leaving the page), and a replacement swaps its words in place without a second toast.
  Reduce Motion: it appears and goes in place with no travel (`transition: none`).
- **Change edition's list.** The editions arrive from several sources while the sheet is open. Each
  one that arrives opens its room and fades in over `standard` (`UiListMotion`, as a list that
  changes), so the rows after it, the line under the list and "My edition isn't listed" glide down
  instead of the sheet popping; the current edition is first and picked and never moves (rows are
  only ever added at the end, so the list is `still`: nothing is moved to a new place, or the
  sheet's own rise between two renders would be read as every row's move). The line under the list ("Looking for other editions…", "didn't
  load", "No other editions found") is a `UiReveal`, so it opens and closes its room too. A sheet
  that opens again starts its list afresh, without animating out what it kept while it slid away.
  Reduce Motion: the list simply changes (checked by eye; no flow).
- **Reading stats.** The quiet line under Home's greeting (`HomeReadingStats`) is there from the first
  frame in its one-line height (`text-footnote`'s line height, an invisible `aria-hidden` placeholder when
  there are no stats), so the Currently reading cards and everything below the header never move when the
  stats arrive. The labels fade in and rise the last `xs` over `standard` on the `standard` curve, each a
  `quick` behind the one before; a header that opens with them already there (a tab switch back to Home)
  shows them at rest. Reduce Motion: no travel and no wait; the labels simply appear.
- **Yearly goal caption.** Home's tally keeps the yearly-goal caption's one-line height
  (`text-footnote`'s line height, an invisible `aria-hidden` placeholder while there is no caption —
  no goal included), so the tally marks and everything below the strip never move when the caption
  arrives. The caption fades in and rises the last `xs` over `standard` on the `standard` curve; a
  Home that opens with it already there (a tab switch back) shows it at rest. A long German caption on
  a narrow phone wraps and grows the strip naturally. Reduce Motion: no travel, the caption simply
  appears.
- **Tally mark.** A finish adds a mark to Home's tally: it fades in at full lamp with its glow and
  settles to the others' strength over twice `sheet`. Only a mark added to a count already on
  screen lights up.
- **Finish slide commit.** Finishing is a slide-to-confirm pill (`UiSlideCommit`,
  `components/book/FinishSheet.vue`): the handle drags along the track with velocity, squash and a
  landing dip and commits at the end (keyboard End commits, arrows step 10 %, Home/Escape resets);
  while the write is in flight it stays in its spinner for at least 300 ms. Success unfurls the pill
  in `--color-success` with `finish.done` and holds it 600 ms as the sheet falls away over `sheetExit`;
  a refusal shakes the track, shows `finish.failed` in `--color-error` and springs the handle home,
  ready to retry. Reduce Motion: states flip at once with no spring, dip or shake, and the spinner
  breathes instead of spinning. The sheet closes over it, with no separate spark burst.
- **Want to read, added in a row.** A row that offers a work (Home's *Next in your series*, its sheet,
  the author page, the series sheet) has a pill, + Want to read; when the Add sheet is confirmed her status
  takes its place. The two share one grid cell, so the row keeps its height: the pill fades away over
  `exit` (to 0.97), and once the Add sheet has fallen away (an animation delay of `sheetExit`) the status
  fades in and rises the last `xs` over twice `sheet` on the `standard` curve, in the accent colour
  (`accentInk`) that settles to its quiet one, as the tally's new mark lights and settles. Only a change on
  screen plays; a row drawn with the status in it just has it. Reduce Motion: no delay, the status is there
  at once (checked by eye; no flow).
- **Sheet on the keyboard.** A sheet whose field has the iOS keyboard rides up on it like the search
  palette, over `keyboard` with the `keyboard` curve, and its focused field scrolls into view.
- **Hover.** With a mouse (only where the device hovers), rows and menu items take the `fill`,
  pills deepen by it, the lit button lets a little of the room through. No transition beyond the
  existing ones.
- **Sign-in wall.** The cloth boards of the wall behind the way in are there from the first frame; their covers are asked for after the form has been painted (`components/auth/Frame.vue`) and each fades in over its board over `standard`, `opacity` only, when it has been drawn (`WallCover.vue`). Nothing moves with it and nothing waits for it. With Reduce Motion there is no transition: the cover is there at once.
- **The lamp rising** (the way in; `components/auth/Mark.vue`). The mark above the wordmark, the open book
  with the lamp rising behind it like the sun (the picture is `design/logo-options/6-lamp-over-page/`,
  its motion `motion/mark-animated-dark.svg`), plays once: the pages of the book arrive over `gentle` on
  the `standard` curve (fading in and rising 6 of the viewBox's units), the lamp comes up from behind
  them over `wave` on the `standard` curve `quick` later (150 ms in the source drawing), and its halo
  swells in over `wave` on the `wave` curve at twice `quick` (300 ms there), then it rests on the static
  mark — under two seconds, `transform` and `opacity` only. Nothing waits for it: the wordmark, the
  tagline and the form are the screen's text and paint in the first frame, and the mark, an inline
  `<svg>` rather than an `<img>`, is never the largest contentful paint (the element is the wordmark;
  docs/perf/client-1-startup.md, F-12). It plays once per visit to the way in: sign in → sign up →
  verify are three mounts of the same wall, and the second and third find the lamp already up (a module
  flag, as `wallWarm` keeps the covers). Reduce Motion: the mark is there at once, at rest.
- **Cover.** The image fades in over its thumbhash or colour over `standard` once decoded; no
  zoom, no slide.
- **Search results.** A new answer replaces the list in place, best match at the bottom; while a
  newer query is on its way the old list dims to 60 % over `standard` instead of emptying. The far
  end of the list fades out under a mask, and the note at that end is padded by the fade's height
  so it rests below it.
- **Search loading.** Before the first answer a little book riffles its pages (five, hinged at the
  spine, flipping over and back) over one quiet line, "Looking through the shelves…", and a
  lamp-coloured hairline sweeps left to right along the edge above the query. It shows nothing for
  the typing pause plus `quick` (an answer that comes straight back shows no loading at all), then
  fades in over `standard`; the loops run on `caret` times a fixed factor, the pages staggered by
  `instant`. The palette glides to the height it needs over `standard` (it grows from the query
  upwards, and only once the state shows; the height is drawn, not laid out: the palette's boxes are
  as tall as it may grow from the start, so no answer moves them and the browser counts no layout
  shift, `usePaletteRoom.ts`), the state fades out over `exit` where it stood, and
  the first five results rise `sm` and fade in over `standard`, 50 ms apart. With Reduce Motion
  the book rests half fanned, the hairline is not drawn and the height just changes.
- **Caret.** The lamp caret in the code input blinks in steps over `caret`, like a text caret.
- **Reader** (#131 phase 2, `components/reader/`). *Read now* flies the Book sheet's cover to where
  the book's own first page will be (a copy in a fixed layer, `transform` and `clip-path` only,
  `utils/readerFlight.ts`), the room fades to the reader's own over `standard` beneath it, and the
  copy hands off to the page; Back flies it home the same way. The printed page turns with a short
  dip: the page fades out over `instant` (`exit`) and the next one fades in over `standard`, no
  slide; the classic style slides the page under the finger (foliate-js's own paginator). A turn
  asked for while the page still settles is made right after, never lost. A tap in the middle
  floats the capsule (or the classic bars) in over `standard` and out over `exit`; the page
  slider grows out of the capsule. Search in a book is the app's palette and morph (see *How the
  search morph is built*), out of the capsule or the bottom bar; its only loading sign is the
  lamp hairline above the query, from the first keystroke until the answer is in. Sheets are the
  app's. Android's Back puts the chrome away, then closes the book.

## How the search morph is built

`web/app/components/shell/SearchOverlay.vue`, with `TabBar.vue` and `useSearchChrome` saying who
draws the chrome (`tabs`, `morph`, `palette`). The palette is laid out at its open size from the
first frame and never changes size; what moves is

- a `clip-path: inset(… round …)` on the palette's body, from the capsule's outline to its own —
  the widening and the unrolling, with no width or height animated and nothing laid out again;
- `transform` and `opacity`: the Search icon's flight (a FLIP from the tab bar's icon), the
  query, the shadow (scaled from the capsule's box, since a clip cannot hold a shadow), the veil;
- `color` on the one small icon.

Everything is one Web Animations timeline per direction (`element.animate`, keyframes measured
when a direction starts, `fill: both`), cancelled once it has landed, so nothing keeps a layer or
a `will-change` while the palette sits open. An interruption reads the progress on screen
(`getComputedTiming().progress`), finds the time at which the other direction's curve shows the
same progress (`timeAt` in the UI base's `utils/motion.ts`) and starts there. Durations and curves are
read from the token variables, so the script carries no numbers of its own.

Why not the View Transitions API: Safari has same-document view transitions (18+), but they
animate snapshots — the old and the new state as flat images, stretched into each other — while
the page waits underneath. They cannot be turned around halfway (a new transition skips the
running one to its end), cannot be driven by a finger, cannot follow the keyboard while they
run, and the stretched snapshot of a pill into a panel smears icons and text. A FLIP with WAAPI
keeps live elements, is interruptible by construction, and runs in every WebKit the app
supports. Why not animating width and height: every frame would lay the palette and its results
out again, the first thing to drop frames on a phone; `clip-path` repaints the palette only.

## How the push to a book is built

`web/app/composables/useBookFlight.ts` with its two layers in `components/shell/BookFlight.vue`
(mounted once in the tabs layout), the arithmetic in `web/app/utils/flight.ts` and the page copy in
`web/app/utils/snapshot.ts`. The router swaps pages at once (the tab pages are kept alive off the
document), so the page being left is copied while it is still there — in the tap (`UiPressLink`
hands the flight the link it was tapped on) or, for Back, in the router's `beforeEach` — into a fixed
layer under the chrome. Only what is on screen is copied in full; everything off screen becomes an
empty box of its size, so a long Library costs a screenful of nodes. The flight starts when the
router has drawn the new page and resolves where to scroll it: that place is applied first, the
boxes are measured there, and the animations start in the same frame, before it is painted. The
router then scrolls to the same place; its scroll behaviour (`app/router.options.ts`,
`utils/tabPlaces.ts`) is unchanged.

The flying cover is a copy of the tapped cover's sheet (`[data-cover]` in `UiCover`) in a box laid
out at the hero's size, drawn at the row's by a FLIP transform (`translate` then `scale`, origin top
left), so it is moved by `transform` alone and `will-change` lives only on that box while it flies.
The live covers at both ends hold their place unseen (`data-flight-hidden`) while the copy stands in
for them. Everything else is `opacity` (the pages) and `translateY` (the rise and the sink).

On Back the copy carries the hero's own image over the row's (`pop`), opaque for the whole flight. Once
landed (`land`, only for a flight that ran its course, not one cut short) `handOff` moves it into the
row's sheet, as `hold` does into the hero, until the row's image is decoded (`decode()`) and showing,
and then fades it out over `quick`. Back-to-front keyframes keep their `offset`s turned round
(`oriented`), or `animate` throws.

Each part — the cover's travel, the Book sheet, the list — is a channel whose value says how far
towards the Book sheet it shows. All of them are Web Animations (`fill: both`) cancelled once landed;
an interruption reads each channel's value off the screen (`getComputedTiming().progress`) and starts
the new direction's animation at the time its curve shows the same value (`startAt`, built on
`timeAt` in the UI base's `utils/motion.ts`), exactly as the search morph turns around.

Not the View Transitions API, for the reasons above: a flight turned around mid-air, a page that keeps
its scroll and its live state, and covers that land on their own pixels need live elements.

Looked at again when the flight was reported glitchy and sometimes absent (the avatar's View
Transition felt steadier): recorded frame by frame on a slowed CPU and network, with long Libraries,
in Chromium and WebKit, the motion itself ran smooth and landed on its pixels; every fault was in
what flies where (the cases above). A View Transition would need the same answers (which cover
carries the name, where it lands while the Book loads) and would freeze the screen until the new
page is drawn, so the FLIP stays.

On a phone the flight is the compositor's, not the main thread's: every part is `transform` or
`opacity` in Web Animations, which Chromium and WebKit hand to the compositor (iOS Safari to another
process), so the page's own work mid-flight (a list rendering, a store answering) cannot make it
stutter. The first frame's hold (`playbackRate` 0, then 1) shows in a Chromium trace as a failure to
composite (`compositeFailed` 12) but the animation is composited once let go;
`updatePlaybackRate(1)` instead would keep it on the main thread for good. What the main thread
still does is the tap's work before the first frame (the page's copy, the measuring) and the
bookkeeping between frames (landing, the hand-over), so a busy main thread delays the start or the
hand-over, never the motion. Holding the main thread for 200 ms mid-flight and watching the cover keep moving
in the frames the compositor sends showed it (a flow, removed with the motion flows; `e2e/android/flight.ts`
is what is left, on the emulator).

### After many flights

Reported (A10): the avatar's transition stays smooth a hundred times in a row, but after ten to fifteen
round-trips from Home into a Book and back every transition is glitchy for a while, then recovers.
`e2e/perf/flight-soak.spec.ts` drives that by hand (tagged `@perf`, only with `LIBELLUS_E2E_PERF=1`,
never in CI): N round-trips (tap a cover, Back; the next cover each round) in Chromium at 412 × 915 with
the CPU slowed 4×, or in WebKit; per flight the time from the tap to its first frame, its length, the
frames it dropped and the long animation frames (LoAF) from the tap to the hand-off; per round, at rest
and after a garbage collection, what the flight left (`.flight-cover`, `.flight-held`,
`[data-flight-hidden]`, `data-moving`), `document.getAnimations()`, covers and elements in the
document, all DOM nodes (detached ones too), listeners and the JS heap, and the stack's requests (how
many, how many still on their way at each tap, how many failed). `e2e/perf/summarize.ts` turns the
runs into the tables below.

```sh
LIBELLUS_E2E_PERF=1 LIBELLUS_E2E_PORT=3103 FLIGHT_OUT=/tmp/flight-soak pnpm exec playwright test e2e/perf --repeat-each 5 --workers 1
pnpm tsx e2e/perf/summarize.ts /tmp/flight-soak
```

Measured 10 October 2026 on an M-series Mac (18 cores; the load average 4–9, other agents' builds
running), 5 runs of 30 round-trips each, every value the median over the runs and [min–max]:

**The flight itself does not wear.** On a local stack (Home with 3 being read, 8 wanted and 12–40 finished
Books; the Library with 51), rounds 2–11 against the last ten, in Chromium ÷4: tap to first frame
48 ms [48–64] → 48.5 [48–56], push 300 ms, Back 250 ms both times, 0–4 frames dropped in ten flights
both times, no long frame after round 1 (which loads the Book sheet's code), 0 elements left behind in
any of the 150 rounds, `getAnimations()` 0 at rest, the document's elements constant (347; the
Library's 309), all DOM nodes constant (886), listeners constant (215), the heap 10 → 11 MB (0.06 MB a
round, the Book store's pages). WebKit: tap to first frame 58.5 ms → 58, push 273.5 → 273.5, Back 225 →
224, 0 frames dropped, elements constant. `will-change` is already only on the box in the air
(`.flight-cover` exists only while it flies; the page's copy carries `will-change: opacity` and leaves
with it), so scoping it is not an experiment to run.

**What grows is the Library's reads.** Home asks for the whole Library each time it is shown again
(`onActivated`), so every Back into Home started a read of all three lists, whether or not the last one
had come back. With 400 finished Books (the finished list ≈ 800 kB) over a phone's connection (300 ms
round trip, 1.6 Mbit/s, `FLIGHT_NET=slow FLIGHT_FINISHED=400`) a read takes longer than a round-trip,
so they piled up, shared the bandwidth with the Book sheet's own reads, and the Book sheet's reads sent as
`POST` (`rpc/book_authors_of`, `book_genres`, `book_series_info`, `my_people`, `feed`, …) were cut off
at 8 s (`WRITE_TIMEOUT_MS`, data/network.ts), which counts the device offline until the probe answers:
for 7–8 rounds the app asked the stack nothing, then the pile drained and it recovered. The fix
(`stores/library.ts`, `load`): one load at a time, and one more after it for all that asked meanwhile
(`tests/library-load.test.ts`).

| per run of 30 rounds (400 Books, slow connection, CPU ÷4) | before | after |
|---|---|---|
| most of the stack's requests on their way at a tap | 55–56 | 3–4 |
| requests cut off (failed) | 22–25 | 0 |
| rounds that asked the stack nothing (counted offline) | 7–8 | 0 |
| frames dropped in all 60 flights | 1–6 | 2–4 |
| long animation frames, ms in all rounds | 72–78 | 67–129 |

The pile never cost the flight a frame in Chromium ÷4 (an 800 kB answer parses in well under a long
frame there): what it costs is the Book sheet's content and the app's writes, which a member sees as
the app going wrong for a while. Not run, as there was a growing quantity to fix and the flight's
frames do not degrade: `content-visibility` on long lists and deferring heavy sections until the flight
has landed. Neither has a measurement behind it yet.

**Reading the field log for a flight.** A flight that stutters on a member's phone shows only in the
LoAF rows of Profile → Account → Errors (docs/OPERATIONS.md, Stutters), and only from Chromium
(Android): WebKit reports no long animation frames, so an iPhone sends none. A push stutters on
`/book/:key` (the route has changed when the flight starts), a Back on the page it lands on (`/`,
`/library`). `during: interaction (click)` is the tap's own frame (the page's copy and the measuring,
`launch` and `snapshotOf` in the chunk of `useBookFlight`, by the names the build gave them);
`Window.requestAnimationFrame` with that chunk is the flight's bookkeeping between frames (`track`,
`land`, `keep`); a script from a store's or a
page's chunk with `TimerHandler` or a promise is work that landed on the flight. Rows that come in
bursts on one member after many Book sheets, from the stores' chunks, are what this section describes.

### What can go wrong, and what the flight does instead

The flight never animates towards a box that is not on screen or has no size, always ends on the
live hero (or row) pixel for pixel, and its one fallback is a short fade, never a half state. Each
case below was a flow in `book-flight.spec.ts`, removed with the motion flows (docs/TESTING.md, "Which
flows"); the flight's geometry is `tests/flight.test.ts`.

| What happens | Without care | What the flight does |
|---|---|---|
| The Book's page is still loading (a Book this device has not seen: an author's work, the next of a series) | No hero to aim at: the cover waited `standard`, then faded where it was. The second time (the page cached) it flew, so it looked as if it worked only sometimes. The page showed only that cover for as long as the read took, and **Back during the load had no hero to fly from: no flight at all** | The link hands the page what it knows (`utils/bookPreview.ts`, "A book opens at once"): the hero is drawn from the first frame, the cover flies into it as into any hero and Back flies from it. Opened cold (nothing known), the page's loading box is a stand-in at the hero cover's place (`data-flight-stand-in`): the cover flies there and lands, waits on it (the hero's image if it came, else the thumbhash), and moves into the hero once that is drawn, staying until the hero's image is in (`wait`, `keep`) |
| Home's sections give way for a moment after it is back (the document gets shorter than the place) | The browser clamps the scroll to the end of the shorter document; when the rows are back it stays there: Home at the top, or well above where she left it | The place is held for 1.5 s after it landed and put back when it is within reach again (`keepPlace`) |
| The Book turns out missing or fails to load | — | The waiting copy fades out over `quick` |
| A page with neither hero nor stand-in (a public Book card loading) | — | The cover waits up to `standard`, then fades where it is |
| The same Book twice on a page (Home: Want to read and Next in your series) | Back flew into the first one in the page, not the one tapped | The push remembers the cover it left from (`Origin.cover`, a weak reference: the tab page is kept alive); Back flies into that one while it is on screen |
| A title tapped whose cover is elsewhere (Home's reading card) | The first cover of that Book in the page, even one scrolled away | The nearest cover of that Book on screen; none on screen → the cross-fade |
| Back mid-flight, or the same Book again while it flies back | Until the turned-around flight started, the router's new page showed at the strength the other page had, with its own cover beside the one in the air (a frame or two of flicker) | The turn-around poses like any departure: the copy of the page being left at the strength the screen showed it, the live page hidden, until the new flight takes over |
| The new page is slow to draw (its code still loading) | The new page bare before the flight | The pose holds the screen as it was, up to 1 s |
| The hero's large image is not in yet | The row's small image blown up to the hero's size | The row's image fades to the thumbhash before it is blown up; the large one fades in when decoded (`sharpen`, `fadeSoft`) |
| The row's image was dropped while the Book sheet was open | A blur or the thumbhash on the row for a moment after Back | The copy stays on the row until the row's image is decoded (`handOff`) |
| Back (or Read now) while a finger holds the hero cover leaning, or while it comes back flat | The copy would start from the leaned box (`heroBoxOf` takes out only the rise) and jump onto the flat one | The lean is put back at once before anything is measured (`stillCovers`); a press while anything moves does nothing (Hero cover) |
| iOS Safari's edge swipe, Reduce Motion, a book opened from search, a row scrolled away | — | No flight: the browser's own motion, a cross-fade, or the cover leaves with its page |

## Reduce Motion

`prefers-reduced-motion: reduce` sets every transition and animation to 1 ms in
`web/app/assets/css/main.css`, so sheets, menus and the keyboard lift appear and disappear in
place and the caret stops blinking. Nothing depends on an animation finishing. The search morph
is one exception, as iOS does it: nothing travels or grows, the palette and the veil
cross-fade over the tab bar in place over `standard` (Web Animations, which the CSS rule does
not touch). The push to a book is another: no cover flies and nothing rises, the Book sheet and the
page left cross-fade in place over `standard`, both ways. Change edition is the third: the old
edition's hero cross-fades into the new one over `standard`, and the content below takes its new
place at once. The tab bar away does not hide at all: a bar that pops in and out in place
is more motion than one that stays. The tab bar over an open Book sheet keeps its 0.84 minimized geometry, flipping between full and minimized at once with no travel. You both read: no 3D, no auto-play, the poster changes its front Book at once. The month rows of a year in review do not open: their covers
stand at rest at once. Your shelf: no entrance, the Stack stands in its place as soon
as it has drawn. The Profile's loading: the placeholders stand still (no wave; the chart's bars at
half their wave), and the figures replace them at once. The reader: no cover flies (the reader
cross-fades in and out in place), the printed page turns at once, and its search palette
cross-fades like the app's. The sign-in wall's covers do not fade (they are there at once). A chapter's
notes: the thread does not rise and nothing travels, the notes stand where the base put them and only the
opacity arrives, over `quick`. The hero cover does not lean: it is a picture like any other, and the
page scrolls from it. Collection rows are there at rest at once: no entrance, travel, scale or stagger. The Notifications bell toggle: no spring, ring swing or waves, the off/on label cross-fades in place and its state changes at once. The Book sheet's fast top return does not play.

## Non-motions

No parallax, no bouncing or overshoot, no skeleton shimmer elsewhere (thumbhashes and the search
palette's one quiet loading hint say "loading"; the Profile's loading wave is the one exception, the
owner's wish, because its figures take a moment to come and the page must not move when they do),
no page transitions between tabs, no animated theme change.
