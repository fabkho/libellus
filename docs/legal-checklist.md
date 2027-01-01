# Legal pages: checklist for the owner

The privacy notice (`/privacy`), the account-deletion page (`/delete-account`) and the imprint (`/imprint`) are
**drafts**: written against what the app does, **not legal advice**, and not reviewed by a lawyer. The deletion page is
the public address Google Play's account-deletion requirement asks for (issue #90): how a member deletes her account in
the app and what happens to her data; it is always on and linked from the privacy notice's *Your rights* section. The
full imprint (`/imprint`) is **postponed** (below): the friends round ships with the privacy notice and the deletion
page only. All pages carry English and German text on the same page (`web/app/legal/`), because the app's own German
catalogue does not exist yet (issue #257). While a placeholder is left in the text, the page shows a "Draft" note; it
goes away by itself when the last one is filled.

## Placeholders

**None are left** on the pages that are on. `web/tests/legal.test.ts` fails when the texts of those pages hold a
`[[…]]` placeholder that is not listed in a table here, so a new one cannot slip in unlisted; while one is left the
page shows a "Draft" note, which goes away by itself when the last one is filled. The values live in
`web/app/legal/placeholders.ts` (the e-mail address) and in `web/app/legal/privacy.ts` (the supervisory authority, the
mail provider's lines). The imprint's two placeholders, not shown while it is postponed, are in the next section.

**A postal address is customary** and recommended before a wider launch. Art. 13 GDPR asks the notice for the
controller's identity and contact details, which the name and the e-mail address give; most notices add the postal
address too. It comes back with the imprint (below), or earlier by hand: add `X.address` to the "Who is responsible"
lines in `privacy.ts` (and list it in a table here).

## Owner checks before the friends round

- **The alias must receive mail.** The notice names `privacy@fabkho.dev` (a Cloudflare Email Routing alias) as the contact
  and for rights requests: send it a test mail and see that it arrives.
- **Resend's sending region.** The notice says Ireland (EU): confirm in the Resend dashboard under Domains that the
  sending region is Ireland.
- **What Resend sends.** The notice says it sends the sign-in codes (Supabase Auth's SMTP) and the waitlist invites (the
  `waitlist-invite` function), nothing else. Anything new sent by mail (a notification, a digest) changes that paragraph
  and the version date first.
- **The address.** The imprint names `betterreads.de` as the site and says the old address, `libellus.fabkho.dev`, still
  reaches the same app (docs/HOSTING.md, "Addresses"); drop that sentence if the alias is ever removed.
- **A lawyer's glance** before a wider launch.

## The imprint is postponed: what turning it on needs

The owner decided to leave the full imprint (Impressum, § 5 DDG) out of the friends round. Its text stays in
`web/app/legal/imprint.ts` and the postal address stays in `privacy.ts`, both inactive behind one constant,
`IMPRINT_ENABLED` in `web/app/legal/config.ts` (`false`). While it is `false`, `/imprint` is an address that does not
exist (a 404 for a signed-in member, the sign-in for anyone else), nothing links to it (the sign-in, sign-up and verify
screens and the Profile show "Privacy" alone), and the privacy notice names its controller by name and e-mail only.

To turn it on:

1. Fill the two placeholders it brings back: `[[STREET, POSTCODE, CITY]]` (your postal address; a P.O. box does not
   satisfy § 5 DDG) and `[[PHONE OR CONTACT FORM]]` (a second, fast way to reach you: a phone number, or a contact form
   if you build one). Write the real values in `web/app/legal/placeholders.ts`, or keep the markers and list each in a
   table row here (the first cell the marker in backticks); `web/tests/legal.test.ts` wants one or the other.
2. Set `IMPRINT_ENABLED = true`. The route, the "Privacy · Imprint" lines, the cross-reference in the privacy notice and
   the postal address in "Who is responsible" all come back with it.
3. Have the imprint read by a lawyer: whether anything more is needed (a content-responsible person under § 18 MStV, a
   consumer-arbitration notice) is theirs to say; the text claims neither.

The supervisory-authority line stays with the privacy notice either way.

## Things to check against reality

The notice says these; confirm each, or change the text (and the version date) when it is not so.

- **Supabase** project region is `eu-central-1` (dashboard → Project settings), and the provider is named correctly
  (Supabase Pte. Ltd., Singapore) with its data processing agreement accepted.
- **Cloudflare**: Web Analytics stays cookieless and stores nothing on the device (docs/HOSTING.md); the data processing
  terms are accepted; the R2 bucket `libellus-backups` has its location hint `weur` and the 35-day rule; and, once the
  stored covers are on, the bucket `libellus-covers` is private (no public access, no `r2.dev` address, no custom domain),
  location hint `weur`, with **no lifecycle rule** (the 30-day grace is the cover job's own, docs/OPERATIONS.md) and not in
  the backup.
- **The stored covers** (*Own covers* in docs/THIRD-PARTY.md): the notice says my server fetches the covers of books in
  members' Libraries once and keeps them in a private storage space, that no name in there can be traced to a cover or a
  member, and that a cover goes 30 days after no Library holds its book. Confirm against
  `select public.owner_cover_status();` and the take-down steps (docs/OPERATIONS.md, "Own covers") when the feature is
  turned on.
- **Resend**: the data processing agreement is accepted, and the notice's lines on its region, transfer basis and sub-processors still match its pages.
- **Member feedback → Linear**: the privacy notice has a *Messages through Contact* bullet, a line in the legal basis, Linear in *Who receives data* and a retention line (in EN and DE), and the deletion page says a Contact message's Linear issue has no identity and is deleted on request. Before enabling the `feedback-linear` function address, check: the Linear workspace `BetterReads` is in the EU region, the DPA is accepted (US parent, EU SCCs + UK Addendum, subprocessors in Exhibit B), the API key has only Create and update issues on team ENG, the contact sheet says the message goes to the project's issue tracker (Linear, EU) without name or email, and the procedure in docs/OPERATIONS.md, "Member feedback → Linear" is understood. Deleting a member's account removes the Supabase message and queue reference but not the Linear issue: delete it by hand when asked.
- **Sign-in sessions**: the notice says Supabase Auth keeps time, IP address and browser of sign-ins. That is what its
  session and audit tables hold today; check again after an upgrade.
- **Email**: the notice promises that a deleted waitlist entry goes on request (`owner_waitlist_delete`, the Waitlist
  screen) and that a data export is "on request by email" until the in-app export exists. Remove that sentence when the export ships.
- **Ages**: "not for under 16" is a choice, not a legal limit; keep or change it.
- **Account deletion** (issue #90, the `delete-account.vue` page and `legal/deletion.ts`): the page names both the app's
  path (Profile → the gear for Settings → Delete account) and the email route at the top; check its statements against
  `stores/session.ts` `deleteAccount`, `data/auth.ts`, the storage sweep (`docs/OPERATIONS.md`, "Voice messages") and
  the retention section of `privacy.ts` whenever any of them changes. An email request (`privacy@fabkho.dev`) must be
  verified and carried out within a month: write back from the address on file if the sender is unclear; find the
  account in Supabase Auth by email; delete `avatars/<user id>/` in Storage through the Storage API/dashboard (the
  database refuses `photo_remains` while avatar files remain, and a direct SQL delete would leave them behind); delete
  the auth user (`delete from auth.users where id = …` as the database owner, or the Dashboard); the cascade removes the
  member's rows and queues voice message, voice note and photo note objects for `buddy-voice-sweep` (check the queue
  empties, normally within the hour); remove any waitlist entry for that address separately if asked (`owner_waitlist_delete`).
  The address is the one declared to Google Play (Data safety → data deletion URL).
- **Google Play submission materials** (docs/ANDROID.md, "Google Play"): before submitting, confirm the live instance's
  configuration matches the Data safety answers — whether `NUXT_PUBLIC_SENTRY_DSN` is set in the Cloudflare Pages
  Production environment, whether `NUXT_PUBLIC_ERROR_LOG` is off (default: production builds send to the instance's
  error log), that the `google-books` function and its cache purge are deployed, and that the Play listing screenshots
  are regenerated with cleared/own art (no Apple cover art).
- **Social (V1, V2a and V3/F5a progress and follow graph, 31 December 2026)**: the notice covers following, blocking, the
  follow link and its visitors, the activity followers see, the reading page, reading progress with the last 7 days'
  reading log and accepted follow counts and lists. Both new switches (`show_progress`, `show_follows`) default on, are
  independently switchable off in Settings → Friends → Privacy, and share only to viewers allowed by profile visibility
  (public: any signed-in non-blocked member; private: accepted followers); pending and declined requests never appear,
  blocks are excluded both ways, the existing read-state switches and hidden Books apply, and no notes, reasons, reviews,
  update timestamps or times are revealed. Check against `member_profile`, `member_follows`, `member_reading_log` and the
  privacy sheet; add anything new that is stored or shown to others to "What data I process" and bump the version date.
- **Buddy reads**: the notice has a *Buddy reads* paragraph (and lines in the legal basis, "what you show to others", *Other members* and
  retention) saying the one thing about her reading a co-member sees is her Section, never a page, a percent or a date, only
  while she is a member of that read. Its date is the release that carries the feature; check it against the plan
  (`docs/plans/buddy-read-shared.md`, part 5.5) when the feature changes what a co-member sees or what is kept.
- **Notes on books** (7 November 2026): the notice has a *Notes on books (only if you write one)* bullet beside *Buddy reads* under "What data I
  process" (the audience of a note, name and photo shown to its readers, her chapter used only to keep later chapters closed for her, the shared
  chapter count without her name), a clause in the photo bullet ("and to the readers of your public notes"), in "what you show to others" ("a note for
  friends or everyone"), in *Other members*, and a line in *How long I keep data* (her notes until she deletes them or her account; a note the owner
  removes after a report keeps its text, the reason and the date for 12 months, then the monthly job `purge-note-moderation-log` deletes the record).
  Check it against the plan (`docs/plans/book-notes.md`, part 4) when Notes changes what a member sees or what is kept; **when sign-up opens, turn
  Everyone off first** (docs/OPERATIONS.md, "Notes").
- **Voice messages** (5 November 2026): the notice has a *Voice messages (only if you record one)* bullet under "What data I process" and
  lines in *Who receives data* (Supabase: voice message storage), *How long I keep data* (a voice recording goes with its message, with a
  member who leaves choosing to delete her messages, with her account and with a deleted room, shortly after, normally within the hour; an upload that was never sent within hours; not part
  of the backups). It is true only while the sweep runs (the Edge Function `buddy-voice-sweep`, docs/OPERATIONS.md, "Voice messages"):
  **check the queue empties before the release that carries voice messages goes to members.**

- **Private voice notes** (7 November 2026): the notice has a *Voice notes (only if you record one)* bullet under "What data I process" and extends
  *Who receives data* (Supabase: voice storage) and *How long I keep data* (a voice note goes with the note, with the account, shortly after, normally within the
  hour; not part of the backups). A voice note is only ever Only me and only its author can hear it. It is true only while the sweep runs (the same Edge Function
  `buddy-voice-sweep`, docs/OPERATIONS.md, "Voice messages"): **check the queue empties after the release that carries it.**

- **Push notifications** (28 December 2026; payload wording 31 December 2026; full display name 1 January 2027): the notice has a *Push notifications (only if you turn them on)* section in
  EN and DE covering the `push_subscriptions` row (endpoint, keys, locale, last confirmation), general notification
  preferences (category switches, reminder time, quiet hours, device timezone) and the private event queue (7 days),
  the three browser push services (Apple APNs, Google FCM/Chrome, Mozilla autopush; encrypted payload, no name/email/
  account id from us), what is sent and when (display name + event kind, plus the in-app link and thread tag/local goal
  date for routing/grouping, no note/review/book title/message text),
  and deletion with the account or on turning off this device. It is the legal copy for `private.push_settings`
  (default off until the owner enables it) and `NUXT_PUBLIC_NOTIFICATIONS`; re-check it whenever a new event kind,
  payload field or push service is added. The import notification ("Notify me when it's done") keeps its own explicit
  consent and is not merged into the general opt-in.

## Whenever the app changes what it does with data

A new third-party service, a new kind of stored data, a new log, a new place where something is shown to other people:
change `web/app/legal/privacy.ts` (and `legal/deletion.ts` when the deletion flow or what is kept changes) in both
languages and the version line, and tell the members what changed (the notice promises it). The README's "Privacy" section and docs/THIRD-PARTY.md say the same things in the repository's words.
