import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { squash } from './support/source'
import type { Book } from '../app/data/books'
import type { LibraryEntry } from '../app/data/library'
import { friendMemberShelfBookSheet, ownMemberShelfBookSheet, publishedMemberShelfBookSheet } from '../app/data/memberShelf'
import type { MemberFinished, ShelfBook } from '../app/data/socialShapes'

/**
 * Her shelf on her profile (wave E): the same 3D row as the Profile's own Your shelf, drawn in place, not the link card
 * it used to be (the count, one cover and a tap to see anything). Read off the sources, since what is asserted is which
 * component the section is made of and where the document comes from: the section hands `ShelfRowCard` a document built
 * on the device from `open.finished` (`memberShelfFromFinished`, data/memberShelf.ts), never the signed-in member's own
 * Library and never a fetch of her own.
 */
const app = fileURLToPath(new URL('../app/', import.meta.url))
const read = (path: string) => readFileSync(`${app}${path}`, 'utf8')

const MEMBER = 'pages/friends/[member]/index.vue'
const SHELF_PAGE = 'pages/friends/[member]/shelf.vue'
const ROW_CARD = 'components/shelf/RowCard.vue'

/** The member profile's shelf section, from its `UiReveal` to the closing of the `<section>` inside it. */
function section(): string {
  const source = read(MEMBER)
  const start = source.indexOf('<UiReveal :show="shelfRows.length > 0">')
  expect(start, 'her profile has no shelf section gate').toBeGreaterThan(-1)
  const end = source.indexOf('</section>', start)
  return source.slice(start, end)
}

describe('her shelf on her profile', () => {
  it('is the 3D row in place, not a card that opens the page', () => {
    const shelf = section()
    expect(shelf).toMatch(/<ShelfRowCard\b[^>]*data-testid="member\.shelfRow"/)
    // The link card is gone: no NuxtLink, no cover, no "Newest" line where the row stands.
    expect(shelf).not.toMatch(/<NuxtLink\b/)
    expect(shelf).not.toMatch(/<UiCover\b/)
    expect(shelf).not.toMatch(/shelfNewest/)
  })

  it('is gated on her finished reads, as before: her *Finished* off, or nothing finished, draws nothing', () => {
    expect(section()).toContain('<UiReveal :show="shelfRows.length > 0">')
    const source = read(MEMBER)
    // Her *Finished* switch and Regal's build decide `shelfRows`; a build without Regal has no row at all.
    expect(source).toMatch(/const shelfRows = computed\(\(\) => \{\s*if \(useAppConfig\(\)\.regal !== true \|\| !open\.value\?\.sections\.finished\) return \[\]/)
    // And nothing of her history is asked for before her profile says it is hers to show.
    expect(source).toMatch(/watch\(\(\) => open\.value\?\.sections\.finished, \(finished\) => finished && void readShelfRows\(\), \{ immediate: true \}\)/)
  })

  it('draws the first page of her finished history, not the twelve her profile carries', () => {
    const source = read(MEMBER)
    // `member_finished`'s first page (`SHELF_PAGE` rows), kept for the session by the store — and nothing before it:
    // the twelve drawn first and replaced by the hundred are two documents in sequence, a reload of the row's scene.
    expect(source).toMatch(/const shelfRows = computed\(\(\) => \{\s*if \(useAppConfig\(\)\.regal !== true \|\| !open\.value\?\.sections\.finished\) return \[\]\s*return view\.value\.shelf\.items/)
    expect(source).not.toMatch(/return shelf\.items\.length \? shelf\.items : open\.value\.finished/)
    expect(source).toMatch(/await members\.loadShelf\(id\.value\)/)
    // The profile asks nothing new of the database: her history is the store's own call, as the Stack's is.
    expect(source).not.toMatch(/rpc\(|createSocial|useBackend/)
    // The row is a card with its own limit: it is not paged further.
    expect(source).not.toMatch(/loadMoreShelf|loadWholeShelf/)
  })

  it('builds one document for the row, from the one list, never two in sequence', () => {
    const source = read(MEMBER)
    // One document, built once per list: a second build would be a second Library to Regal, not an append.
    expect(source).toMatch(/let builtFrom: readonly MemberFinished\[\] \| null = null/)
    expect(source).toMatch(/let built: ReturnType<typeof memberShelfFromFinished> \| null = null/)
    expect(source).toMatch(/if \(rows !== builtFrom\) \{/)
    expect(source).toMatch(/return built\b/)
    expect(source).toContain('memberShelfFromFinished(rows, { timeZone:')
    expect(source).not.toMatch(/memberShelfFromFinished\(shelfRows\.value/)
  })

  it('hands the row her finished reads, built on the device exactly as her shelf page builds them', () => {
    const source = read(MEMBER)
    const shelfPage = read(SHELF_PAGE)
    for (const page of [source, shelfPage]) {
      expect(page).toContain('memberShelfFromFinished')
      expect(page).toMatch(/timeZone: Intl\.DateTimeFormat\(\)\.resolvedOptions\(\)\.timeZone \|\| 'UTC'/)
    }
    // One mapping: the document is her finished reads, and nothing else of her Library is read here.
    expect(source).toMatch(/memberShelfFromFinished\(rows, \{ timeZone:/)
    expect(source).toContain('const covers = { ...useCoverHosts(), proxy: false }')
    expect(source).toContain('const origin = useRequestURL().origin')
    expect(section()).toMatch(/<ShelfRowCard\b[^>]*:library="shelfLibrary"/)
    // Its `limit` is the row's own cap: 100 since #623, which is her history's first page too.
    expect(section()).toMatch(/<ShelfRowCard\b[^>]*:limit="SHELF_ROW_LIMIT"/)
    // Not the signed-in member's Library (her own shelf's store), and nothing fetched for it.
    expect(source).not.toMatch(/useShelfStore/)
    // Her row opens the Book sheet through verified addresses from her visible finished records.
    expect(section()).toContain(':book-sheet="shelfBookSheet"')
    expect(source).toContain('friendMemberShelfBookSheet')
  })

  it('keeps the whole shelf one tap away, from the section head', () => {
    const shelf = section()
    expect(shelf).toMatch(/<UiSeeAll\b[^>]*:to="`\/friends\/\$\{id\}\/shelf`"/)
    expect(shelf).toMatch(/<UiSeeAll\b[^>]*data-testid="member\.shelfAll"/)
    // Its own name for a screen reader: the shelf is hers, not the caller's (`shelf.card.allLabel` says "your shelf"),
    // with the count of her whole shelf (`counts.read`), not of the newest twelve this page carries.
    expect(shelf).toMatch(/:aria-label="t\('member\.shelfAllLabel', \{ name, count: count\(shelfTotal\) \}/)
    // The page is still there.
    expect(read(SHELF_PAGE)).toContain("screen: 'memberShelf'")
  })
})

describe('ShelfRowCard can be handed its document', () => {
  it('takes a `library` prop and passes it to the row', () => {
    const card = read(ROW_CARD)
    expect(card).toMatch(/library\?: RegalLibraryFile \| null/)
    expect(card).toMatch(/<LazyShelfRow\b[^>]*:library="file"/)
    // Given one, the row is what it was handed: never the published file, never her own Library's document.
    expect(card).toMatch(/props\.library !== undefined \? props\.library : shelf\.document/)
    expect(card).toMatch(/if \(props\.published\) return null/)
  })

  it('wires your shelf and the year-in-review row to the Book sheet; Tally and the public reading page stay outside it', () => {
    const own = read('components/profile/Shelf.vue')
    expect(squash(own)).toContain(squash('<ShelfRowCard v-else :limit="SHELF_ROW_LIMIT" :label="t(\'shelf.card.rowLabel\')" :book-sheet="shelfBookSheet" data-testid="profile.shelfRow" />'))
    expect(own).not.toContain(':library=')
    expect(own).toContain('ownMemberShelfBookSheet([...library.reading, ...library.finished])')
    expect(own).toContain('publishedMemberShelfBookSheet()')
    const year = read('components/shelf/YearRow.vue')
    expect(squash(year)).toContain(squash('<ShelfRowCard :year="year" :label="t(\'shelf.year.rowLabel\', { year })" :book-sheet="bookSheet ?? null" data-testid="yearInReview.shelfRow" />'))
    expect(year).not.toContain(':library=')
    expect(year).toContain('bookSheet?: MemberShelfBookSheet | null')
    expect(read('pages/profile/[year].vue')).toContain(':book-sheet="shelfBookSheet"')
    expect(read('components/home/TallySheet.vue')).not.toContain(':book-sheet=')
    // The public reading page still shows the owner's published file, outside the signed-in Book sheet mapping.
    const reading = read('pages/r/[token]/index.vue')
    expect(squash(reading)).toMatch(/<ShelfRowCard\b[\s\S]{0,200}published/)
    expect(reading).not.toContain(':book-sheet=')
  })
})

describe('her shelf page reads her whole history, and the row stays a glance', () => {
  it('asks for all of it once her profile says her *Finished* switch is on', () => {
    const page = read(SHELF_PAGE)
    // The pages are the store's (`stores/memberProfile.ts` `loadWholeShelf`), never a Supabase call in the page.
    expect(page).toMatch(/await members\.loadWholeShelf\(id\.value\)/)
    expect(page).not.toMatch(/rpc\(|createSocial|useBackend/)
    // Gated on her switch, the way the document is: nothing is asked for a member it is not hers to show.
    expect(page).toMatch(/watch\(\(\) => open\.value\?\.sections\.finished, \(finished\) => finished && void readWholeShelf\(\), \{ immediate: true \}\)/)
  })

  it('reads every page before it draws, one at a time and never in parallel', () => {
    const page = read(SHELF_PAGE)
    // One read, and it is the store's loop over the keyset: a page after the one before it, never a wall of requests.
    expect(page).toMatch(/await members\.loadWholeShelf\(id\.value\)/)
    expect(page).not.toMatch(/loadMoreShelf|onIdle|Promise\.all/)
    // One read at a time, however many times the page shows.
    expect(page).toMatch(/if \(reading \|\| !open\.value\?\.sections\.finished\) return/)
  })

  it('reads her whole history before drawing anything, and builds the document once from all of it', () => {
    const page = read(SHELF_PAGE)
    // Every page, sequentially, before there is a list to draw: the store's `loadWholeShelf` (one page after the other).
    expect(page).toMatch(/await members\.loadWholeShelf\(id\.value\)/)
    expect(page).not.toMatch(/loadMoreShelf/)
    expect(page).not.toMatch(/onIdle/)
    // The document's rows are her whole list and nothing else: her profile's twelve are never a stand-in.
    expect(page).toMatch(/const books = computed\(\(\) => \(whole\.value \? view\.value\.shelf\.items : \[\]\)\)/)
    expect(page).toMatch(/const whole = computed\(\(\) => view\.value\.shelf\.whole\)/)
    // The count is her whole shelf once it is read, what the first page knows until then, and nothing at all when a
    // page did not come back: never more than the pile holds.
    expect(page).toMatch(/const total = computed\(\(\) => \(shelfFailed\.value \? 0 : whole\.value \? books\.value\.length : \(view\.value\.shelf\.total \?\? 0\)\)\)/)
    expect(page).toMatch(/t\('shelf\.count', \{ count: count\(total\.value\) \}, total\.value\)/)
  })

  it('draws nothing while her history is read: the plain surface and the quiet line, no partial pile', () => {
    const page = read(SHELF_PAGE)
    // The stage mounts only once there is a document, and the document only from the whole list.
    expect(page).toMatch(/const library = computed\(\(\) =>/)
    expect(page).toMatch(/const pending = computed\(\(\) => !library\.value && !shelfFailed\.value/)
    expect(squash(page)).toMatch(/<div v-if="pending"[\s\S]{0,300}data-testid="memberShelf\.loading"/)
    expect(squash(page)).toMatch(/<LazyShelfStage [^>]*:library="library"/)
    // A page counts as busy while it is on its way, so the failure line never sits over a read that is still going.
    expect(page).toMatch(/const busy = computed\(\(\) => view\.value\.shelf\.loading \|\| view\.value\.shelf\.more\)/)
  })

  it('says so where a page of her history could not be read, and asks again on a tap', () => {
    const page = read(SHELF_PAGE)
    // A page missing (a refusal, or a keyset still left): nothing is drawn, so no pile claims to be all of her.
    expect(page).toMatch(/const shelfFailed = computed\(\(\) => !whole\.value && !busy\.value && \(!!view\.value\.shelf\.error \|\| !!view\.value\.shelf\.next\)\)/)
    expect(page).toMatch(/<FriendsNote\s+v-else-if="shelfFailed"/)
    // The tap resumes the read where it stopped (the store asks only for the pages it has not got).
    expect(page).toMatch(/function retryShelf\(\) \{\s*void readWholeShelf\(\)/)
    expect(page).toContain('data-testid="memberShelf.moreRetry"')
  })

  it('keeps the taller 22rem card so the 3D row scales up with it', () => {
    const card = read(ROW_CARD)
    // Regal's row scales its books and camera from the card's height: 22rem (was 18rem).
    expect(card).toMatch(/\.card\s*\{\s*height: 22rem;\s*\}/)
    expect(card).not.toContain('height: 18rem')
  })
})


const ID_A = '11111111-1111-4111-8111-111111111111'
const ID_B = '22222222-2222-4222-8222-222222222222'
const ID_C = '33333333-3333-4333-8333-333333333333'
const ID_MANUAL = '44444444-4444-4444-8444-444444444444'

function ownEntry(book: Partial<Book> & { id: string }, status: LibraryEntry['status'] = 'finished'): LibraryEntry {
  return {
    id: `entry-${book.id}`,
    status,
    addedAt: '2026-01-01',
    book: { title: 'Book', authors: ['A. Writer'], source: 'import', ...book } as Book,
    pageCountOverride: null,
    latestSession: null,
  }
}

function friendFinished(book: Partial<ShelfBook> & { id: string }, over: Partial<MemberFinished> = {}): MemberFinished {
  return {
    book: {
      title: 'Shared Title',
      authors: ['A. Writer'],
      year: 2020,
      coverUrl: null,
      coverThumbhash: null,
      coverColors: null,
      coverKey: null,
      coverWidths: null,
      manual: false,
      unverified: false,
      ...book,
    },
    endedOn: '2026-02-02',
    rating: 16,
    review: 'private review text that must not be harvested',
    spoilers: false,
    folded: false,
    sessionId: 's1',
    likes: 0,
    liked: false,
    ...over,
  } as unknown as MemberFinished
}

describe('R2 safe row mapping: own, friend, published and inaccessible', () => {
  it('maps own device entries (her own Manual Books included) and never an invalid route key', () => {
    const sheet = ownMemberShelfBookSheet([
      ownEntry({ id: ID_A, source: 'import' }, 'reading'),
      ownEntry({ id: 'apple-1504159680', source: 'apple' }),
      ownEntry({ id: ID_MANUAL, source: 'manual' }),
      ownEntry({ id: 'not-a-book-key', source: 'import' }),
    ])
    expect(sheet.origin).toBe('profile-row')
    expect(sheet.provenance).toBe('own')
    expect(sheet.targets).toEqual({
      [ID_A]: `/book/${ID_A}`,
      'apple-1504159680': '/book/apple-1504159680',
      // Own Manual Book: `linkOf(..., false)` keeps it hers, unlike a friend's Manual Book.
      [ID_MANUAL]: `/book/${ID_MANUAL}`,
      // An id that is not a Book route key is not fabricated into a target (`not-a-book-key` omitted).
    })
    expect(sheet.targets['not-a-book-key']).toBeUndefined()
  })

  it('maps a friend only from visible finished records; manual, unverified and unknown ids have no target', () => {
    const sheet = friendMemberShelfBookSheet([
      friendFinished({ id: ID_A, title: 'Same Title' }),
      friendFinished({ id: ID_B, manual: true, title: 'Same Title' }),
      friendFinished({ id: ID_C, unverified: true, title: 'Same Title' }),
      friendFinished({ id: 'not-a-book-key', title: 'Same Title' }),
    ])
    expect(sheet.origin).toBe('member-row')
    expect(sheet.provenance).toBe('friend')
    expect(sheet.targets).toEqual({ [ID_A]: `/book/${ID_A}` })
    // Same-title records do not stand in for each other; a review never leaves the record.
    expect(sheet.targets[ID_B]).toBeUndefined()
    expect(sheet.targets[ID_C]).toBeUndefined()
    expect(sheet.targets[ID_MANUAL]).toBeUndefined()
    expect(JSON.stringify(sheet)).not.toContain('private review')
    expect(JSON.stringify(sheet)).not.toContain('Same Title')
  })

  it('fails closed for the published file (ids unverified here) and for a missing target', () => {
    const published = publishedMemberShelfBookSheet()
    expect(published).toEqual({ origin: 'profile-row', provenance: 'published', targets: {} })
    // The target map never contains an id that was not in the authorized source.
    expect(ownMemberShelfBookSheet([]).targets[ID_A]).toBeUndefined()
    expect(friendMemberShelfBookSheet([]).targets[ID_A]).toBeUndefined()
  })
})
