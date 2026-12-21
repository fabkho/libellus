# BetterReads — Domain glossary

The words BetterReads uses for its domain, in code, copy, tests and issues alike. Terms only; how they
are stored and enforced is in [SPEC.md](SPEC.md) and issue #1.

- **Member** — a signed-in user.
- **Invite code** — what lets a new Member sign up. Has a use limit and may expire.
- **Book** — one *edition* of a title: its own ISBN, cover and page count. There is no work level
  above it.
- **Catalogue** — the shared set of Books that Members have added from Apple Books or OpenLibrary.
  Readable by every Member.
- **Manual book** — a Book a Member typed in by hand. Private to her Library, never in the Catalogue: no
  other Member finds it. Her Followers see it with her reads, but cannot open it, unless she hides it
  (*Hidden from followers*).
- **Own edition** — a Member's own edition of a Book no source knows (Change edition → "My edition isn't
  listed"): a Manual book with the Book's title and authors and her copy's details.
- **Format** — what an edition is: hardcover, paperback, ebook or audiobook. The source's, or the Member's
  own word on her entry's edition.
- **Library** — a Member's books.
- **Library entry** — one Book in one Member's Library.
- **Status** — the exclusive state of a Library entry: *Want to read*, *Currently reading* or
  *Finished*. Follows from the entry's Reading sessions.
- **Reading session** — one read of a Library entry: start date, end date, outcome (*finished* or
  *abandoned*), Rating, review, abandon reason. An **open** session has no outcome yet.
- **Abandoned** (DNF) — a session that ended without finishing. Shown under a *Not finished* filter,
  not a Status of its own.
- **Read again** — starting a new Reading session on a *Finished* entry; earlier sessions are kept.
- **Read as** — how a Member read a Library entry: *physical*, *ebook* or *audiobook* (or not said).
  Hers, not the edition's; where she has not said, the edition's format is the default.
- **Rating** — quarter stars from 0.25 to 5, per finished session. Optional.
- **Review** — optional text on a closed session.
- **Collection** — a Member's custom shelf. Non-exclusive: an entry can be in any number of
  Collections.
- **Cover** — a Book's front image, resolved once when the Book enters the Catalogue.
- **Placeholder cover** — a generated Cover (title and author on a colour surface) when no image
  exists.
- **Want to read row** — the short row of *Want to read* entries on Home (it was called "Up next").
- **Read in <year>** — the count of finished sessions with an end date in the current year,
  re-reads included.
- **Profile** — the member's page behind the avatar: her reading in figures (by year or all years), her
  Friends (Your friends, People, Your follow link, Privacy) and her account.
- **Year in review** — one calendar year of the Profile on a page of its own: its finished reads by
  month, its favourite, its records.
- **Follower** — a Member who follows another Member, once accepted (a Follow request) or at once (a Public
  account). A follower sees what the Member lets others see: her switches, her figures, her Books that
  are not hidden. The same link seen from the other side is *following*.
- **Follow request** — a Member's ask to follow a Private account, waiting for the owner's answer. Accept
  makes the asker a follower; Decline tells nobody, and the asker still sees "Requested".
- **Private account** — a Member's account switched private (any account can). Nobody follows her except
  by her Accept; someone who can still reach her profile (for example through her Follow link or a
  pending or accepted Follow request) can see her name and photo, but not her reading. Turned off, it is
  a Public account.
- **Public account** — the default for every Member (existing and new). Any signed-in Member who is not
  blocked can see her name, photo, the profile links she shows them and the sections she switched on,
  and follow her at once, without a Follow request or her Follow link. Her switches still apply.
- **Follow link** — a Member's link (`/f/<token>`, 128 random bits) that opens her profile for a signed-in
  visitor, who may then follow her or ask to. It finds and shares the profile, not an access boundary: a
  Public account is reachable without it. A new link kills the old one at once; followers stay.
- **Friends** — the Members a Member follows, and what they read: *Your friends* on Home and the feed (it was called "Circle" / "Your circle"; the database functions `circle_reading`, `circle_want`, `circle_of` and the data layer that mirrors them (`circleReading`, `circleWant`, `CircleBook`) keep the old word, because renaming a deployed RPC would break installed apps). Not
  her followers.
- **Hidden from followers** — a Book a Member hides from her followers (the Book's ⋯): gone from their
  feed, her profile, her counts and her figures. It stays in her own Library and figures.
- **Buddy read** — one Book read together by 2 to 12 Members in a room of its own, divided into Sections, with
  a thread for each (German: *Buddy-Read*). A Member joins by an invitation from the Host or by the read's link;
  she can leave at any time. Not a Follow: a co-member need not follow her, and sees only what the room shows.
- **Notes** — what a Member writes on a Book, chapter by chapter, for herself, her friends or everyone: one Notes page a Book (shared by every edition of its Work), not a Buddy read and with no members of its own (German: *Notizen*).
- **Chapter** — one of the numbered parts of a Book's Notes, then *The whole book* (German: *Kapitel*). Whoever has the Book makes the list once and anyone with it adds at the end. Which chapter a Member is on is worked out from her reading or set by her, keeps later chapters closed for her, and nobody else sees it.
- **Only me / Friends / Everyone** — the audience of one note, chosen when she writes it: only she (*Nur ich*), the Members she follows who follow her back (*Freunde*, the default), every signed-in Member of the app with her name and photo (*Alle*). Everyone can be switched off by the owner; a public note then reads as a friends' note.
- **Host** — the Member who started a Buddy read, or the one it passed to: she invites, turns the link on or off,
  removes members (who stay out until she invites them again), changes the Sections, finishes and archives
  it. When she leaves, the Member who joined earliest becomes Host; when the last one leaves, the Buddy read
  is gone.
- **Section** — one of the parts a Buddy read divides its Book into, by count, by pages or by a list, each
  ending at a fraction of the Book; the last is always *The whole book* (German: *Abschnitt*).
- **Position (where she is)** — the Section a Member is in, worked out from her progress or set by her; the only
  thing about her progress that leaves her account, and only to the members of a Buddy read she joined, while
  she is in it. Shown as "Section k", "the whole book" or "not set", never as a page, a percent or a date.
  Between two members of whom one blocked the other it is not shown at all, either way.
