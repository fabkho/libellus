import { afterAll, describe, expect, it } from 'vitest'
import { mapGenres, type GenreSignal, type RankedGenre } from '@/data/enrich/genres'
import { runTitle, sql, TEST_PUBLISHER, uniqueAppleId } from './support/stack'

/**
 * The genres stored for a Book are what its signals resolve to (docs/plans/genres.md, PR 1).
 *
 * Every later slice of Tags claims "no Book's genres moved". This is the test that claim gets
 * checked against: for a Book that has a stored `book_enrichment.signals` array *and* a
 * `book_genres` row, `mapGenres` over the stored signals must reproduce exactly the genre ids
 * stored today, in the order stored. `rank` 1..3 is the mapping's own output order: both
 * writers (`enrich_save` and `enrich_save_genres`) insert
 * `mapGenres(...).map((g, index) => ({ ...g, rank: index + 1 }))`, so the stored rows are
 * genuinely ordered and the comparison is an ordered list, not a set.
 *
 * What it deliberately says nothing about: the enriched Books with **no** `book_genres` row.
 * In production there are 386 of them (`docs/plans/genres.md`, "the 386"), and their emptiness
 * is correct output rather than a gap — 204 have an empty `signals` array, and 182 hold signals
 * that map onto none of the twenty, so `mapGenres` keeps nothing above `THRESHOLD` and writes
 * no row. Asserting emptiness for those would pin a coincidence of today's data, since the 182
 * may legitimately gain a genre as the vocabulary grows. This file therefore walks the Books
 * that *have* a row and is silent about the rest.
 *
 * Where the Books come from: the signals are the `enrich` function's own recordings
 * (`supabase/functions/enrich/fixtures`, replayed through `enrichBook` once to capture what it
 * stored), so the vectors below are real shapes — 96 Open Library subjects on one Book, Apple's
 * umbrella shelves on another, a Book that is one Wikidata item and nothing else — rather than a
 * handful of tidy signals. The **stored** genres are pinned here as literals, not recomputed at
 * seed time: seeding `book_genres` from `mapGenres` would make the assertion compare `mapGenres`
 * with itself. They are written to the database through `enrich_save`, the same function that
 * writes them in production, so the rows this test reads back have the shape production's have.
 */

/** A Book's stored enrichment, as `enrich_save`'s payload carries it. */
type Fixture = {
  name: string
  signals: GenreSignal[]
  /** What was stored for it — the mapping's output at the time, pinned. */
  genres: (RankedGenre & { rank: number })[]
}

const FIXTURES: Fixture[] = [
  // Apple, Open Library and Wikidata together: Apple's umbrella shelves
  // ("Books", "Sci-Fi & Fantasy", "Fiction & Literature") sit beside a real genre.
  // 25 signals, 1 genre stored.
  {
    name: 'pratchett-small-gods',
    signals: [
      { source: 'apple', value: 'Fantasy' },
      { source: 'apple', value: 'Sci-Fi & Fantasy' },
      { source: 'apple', value: 'Contemporary' },
      { source: 'apple', value: 'Fiction & Literature' },
      { source: 'apple', value: 'Science Fiction' },
      { source: 'apple', value: 'Literary Fiction' },
      { source: 'apple', value: 'Horror' },
      { source: 'apple', value: 'Action & Adventure' },
      { source: 'openlibrary', value: 'Discworld (Imaginary place)' },
      { source: 'openlibrary', value: 'Science fiction' },
      { source: 'openlibrary', value: 'Fantasy fiction' },
      { source: 'openlibrary', value: 'Fiction' },
      { source: 'openlibrary', value: 'Fantasy' },
      { source: 'openlibrary', value: 'Discworld (imaginary place), fiction' },
      { source: 'openlibrary', value: 'Fiction, fantasy, general' },
      { source: 'openlibrary', value: 'Fiction, humorous' },
      { source: 'openlibrary', value: 'Comics & graphic novels, fantasy' },
      { source: 'openlibrary', value: 'Science fiction, fantasy, horror' },
      { source: 'openlibrary', value: 'Fiction, humorous, general' },
      { source: 'openlibrary', value: 'English literature' },
      { source: 'openlibrary', value: 'Fiction, humorous, general' },
      { source: 'openlibrary', value: 'Fiction, fantasy, general' },
      { source: 'openlibrary', value: 'Discworld (imaginary place), fiction' },
      { source: 'wikidata', id: 'Q132311', value: 'fantasy' },
      { source: 'wikidata', id: 'Q5977103', value: 'humorous literature' },
    ],
    genres: [
      { genre: 'fantasy', source: 'wikidata', confidence: 1, rank: 1 },
    ],
  },
  // Wikidata alone: three genre items of which two map to one genre.
  // 3 signals, 1 genre stored.
  {
    name: 'le-guin-earthsea',
    signals: [
      { source: 'wikidata', id: 'Q132311', value: 'fantasy' },
      { source: 'wikidata', id: 'Q326439', value: 'high fantasy' },
      { source: 'wikidata', id: 'Q223945', value: 'Bildungsroman' },
    ],
    genres: [
      { genre: 'fantasy', source: 'wikidata', confidence: 1, rank: 1 },
    ],
  },
  // 27 Open Library subjects, mostly noise ("Aging", "Fiction in English",
  // award flags), beside the two Wikidata items that decide it.
  // 29 signals, 1 genre stored.
  {
    name: 'haldeman-forever-war',
    signals: [
      { source: 'openlibrary', value: 'Aging' },
      { source: 'openlibrary', value: 'Hugo Award Winner' },
      { source: 'openlibrary', value: 'Fiction in English' },
      { source: 'openlibrary', value: 'Aging in fiction' },
      { source: 'openlibrary', value: 'Space and time' },
      { source: 'openlibrary', value: 'Fiction' },
      { source: 'openlibrary', value: 'Space and time in fiction' },
      { source: 'openlibrary', value: 'Space warfare' },
      { source: 'openlibrary', value: 'Science fiction comic books, strips' },
      { source: 'openlibrary', value: 'award:hugo_award=1976' },
      { source: 'openlibrary', value: 'Space warfare in fiction' },
      { source: 'openlibrary', value: 'award:hugo_award=novel' },
      { source: 'openlibrary', value: 'Long Now Manual for Civilization' },
      { source: 'openlibrary', value: 'Fiction, science fiction, military' },
      { source: 'openlibrary', value: 'Fiction, science fiction, hard science fiction' },
      { source: 'openlibrary', value: 'Mandella, william (fictitious character), fiction' },
      { source: 'openlibrary', value: 'Human-alien encounters' },
      { source: 'openlibrary', value: 'award:nebula_award=novel' },
      { source: 'openlibrary', value: 'Comic books, strips' },
      { source: 'openlibrary', value: 'Comics & graphic novels, science fiction' },
      { source: 'openlibrary', value: 'Envejecimiento' },
      { source: 'openlibrary', value: 'Ficción' },
      { source: 'openlibrary', value: 'Espacio y tiempo' },
      { source: 'openlibrary', value: 'Science-fiction americaine' },
      { source: 'openlibrary', value: 'Fiction, science fiction, hard science fiction' },
      { source: 'openlibrary', value: 'Mandella, william (fictitious character), fiction' },
      { source: 'openlibrary', value: 'Fiction, science fiction, military' },
      { source: 'wikidata', id: 'Q904447', value: 'military science fiction' },
      { source: 'wikidata', id: 'Q24925', value: 'science fiction' },
    ],
    genres: [
      { genre: 'sci-fi', source: 'wikidata', confidence: 1, rank: 1 },
    ],
  },
  // 93 Open Library subjects and two Wikidata items: two genres, Wikidata
  // first, and the ordering the stored ranks have to keep.
  // 96 signals, 2 genres stored.
  {
    name: 'rowling-feuerkelch',
    signals: [
      { source: 'openlibrary', value: 'orphans' },
      { source: 'openlibrary', value: 'foster homes' },
      { source: 'openlibrary', value: 'Waisenkind' },
      { source: 'openlibrary', value: 'Intrige' },
      { source: 'openlibrary', value: 'Wiederbelebung' },
      { source: 'openlibrary', value: 'Bewährung' },
      { source: 'openlibrary', value: 'Wettkampf' },
      { source: 'openlibrary', value: 'Junge' },
      { source: 'openlibrary', value: 'Sport' },
      { source: 'openlibrary', value: 'Rettung' },
      { source: 'openlibrary', value: 'Jugendbuch' },
      { source: 'openlibrary', value: 'Mord' },
      { source: 'openlibrary', value: 'magier' },
      { source: 'openlibrary', value: 'fictitious schools' },
      { source: 'openlibrary', value: 'juvenile works' },
      { source: 'openlibrary', value: 'juvenile audience' },
      { source: 'openlibrary', value: 'juvenile literature' },
      { source: 'openlibrary', value: 'children\'s stories' },
      { source: 'openlibrary', value: 'Fiction' },
      { source: 'openlibrary', value: 'Hugo Award Winner' },
      { source: 'openlibrary', value: 'Wizards' },
      { source: 'openlibrary', value: 'New York Times bestseller' },
      { source: 'openlibrary', value: 'nyt:series_books=2006-09-16' },
      { source: 'openlibrary', value: 'Schools' },
      { source: 'openlibrary', value: 'award:hugo_award=novel' },
      { source: 'openlibrary', value: 'School' },
      { source: 'openlibrary', value: 'Magic' },
      { source: 'openlibrary', value: 'Open Library Staff Picks' },
      { source: 'openlibrary', value: 'Sorcellerie' },
      { source: 'openlibrary', value: 'Écoles' },
      { source: 'openlibrary', value: 'award:hugo_award=2001' },
      { source: 'openlibrary', value: 'Sorciers' },
      { source: 'openlibrary', value: 'Romans nouvelles etc. pour la jeunesse' },
      { source: 'openlibrary', value: 'Hogwarts School of Witchcraft and Wizardry (Imaginary organization)' },
      { source: 'openlibrary', value: 'Hermione Granger (Fictitious character)' },
      { source: 'openlibrary', value: 'Juvenile fiction' },
      { source: 'openlibrary', value: 'Ron Weasley (Fictitious character)' },
      { source: 'openlibrary', value: 'Harry Potter (Fictitious character)' },
      { source: 'openlibrary', value: 'Magia' },
      { source: 'openlibrary', value: 'Magos' },
      { source: 'openlibrary', value: 'Ficción juvenil' },
      { source: 'openlibrary', value: 'Escuelas' },
      { source: 'openlibrary', value: 'Ficción' },
      { source: 'openlibrary', value: 'Translations from English' },
      { source: 'openlibrary', value: 'Magi' },
      { source: 'openlibrary', value: 'Chinese fiction' },
      { source: 'openlibrary', value: 'Family' },
      { source: 'openlibrary', value: 'Fantasy fiction' },
      { source: 'openlibrary', value: 'Hogwarts School of Witchcraft and Wizardry (Imaginary place)' },
      { source: 'openlibrary', value: 'Orphans & Foster Homes' },
      { source: 'openlibrary', value: 'Social Themes' },
      { source: 'openlibrary', value: 'Fantasy & Magic' },
      { source: 'openlibrary', value: 'Friendship' },
      { source: 'openlibrary', value: 'Hugo Award' },
      { source: 'openlibrary', value: 'School stories' },
      { source: 'openlibrary', value: 'Harry Potter (Fictional character)' },
      { source: 'openlibrary', value: 'Reading Level-Grade 9' },
      { source: 'openlibrary', value: 'Reading Level-Grade 11' },
      { source: 'openlibrary', value: 'Reading Level-Grade 10' },
      { source: 'openlibrary', value: 'Reading Level-Grade 12' },
      { source: 'openlibrary', value: 'Large type books' },
      { source: 'openlibrary', value: 'Potter, harry (fictitious character), fiction' },
      { source: 'openlibrary', value: 'Children\'s fiction' },
      { source: 'openlibrary', value: 'England, fiction' },
      { source: 'openlibrary', value: 'Schools, fiction' },
      { source: 'openlibrary', value: 'Wizards, fiction' },
      { source: 'openlibrary', value: 'Magic, fiction' },
      { source: 'openlibrary', value: 'Hogwarts school of witchcraft and wizardry (imaginary organization), fiction' },
      { source: 'openlibrary', value: 'English literature' },
      { source: 'openlibrary', value: 'Potter, harry (fictitious character)' },
      { source: 'openlibrary', value: 'Fantasy' },
      { source: 'openlibrary', value: 'Juvenile films' },
      { source: 'openlibrary', value: 'Drama' },
      { source: 'openlibrary', value: 'Películas cinematográficas juveniles' },
      { source: 'openlibrary', value: 'Film adaptations' },
      { source: 'openlibrary', value: 'Hechiceros' },
      { source: 'openlibrary', value: 'Potter, Harry (Personaje literario)' },
      { source: 'openlibrary', value: 'Novela juvenil' },
      { source: 'openlibrary', value: 'Inglaterra' },
      { source: 'openlibrary', value: 'Novelas inglesas' },
      { source: 'openlibrary', value: 'Children\'s stories, English' },
      { source: 'openlibrary', value: 'Adventure and adventurers, fiction' },
      { source: 'openlibrary', value: 'Action & Adventure' },
      { source: 'openlibrary', value: 'Friendship, fiction' },
      { source: 'openlibrary', value: 'Poudlard (Organisation imaginaire)' },
      { source: 'openlibrary', value: 'Romans, nouvelles, etc. pour la jeunesse' },
      { source: 'openlibrary', value: 'French language' },
      { source: 'openlibrary', value: 'Reading materials' },
      { source: 'openlibrary', value: 'Korean language materials' },
      { source: 'openlibrary', value: 'Angol irodalom' },
      { source: 'openlibrary', value: 'Ifjúsági regény' },
      { source: 'openlibrary', value: 'English Fantasy literature' },
      { source: 'openlibrary', value: 'Translations into Marathi' },
      { source: 'wikidata', id: 'Q132311', value: 'fantasy' },
      { source: 'wikidata', id: 'Q21802675', value: 'adventure fiction' },
      { source: 'wikidata', id: 'Q111984153', value: 'young adult fiction' },
    ],
    genres: [
      { genre: 'fantasy', source: 'wikidata', confidence: 1, rank: 1 },
      { genre: 'ya', source: 'wikidata', confidence: 1, rank: 2 },
    ],
  },
  // A novel of a series: one Wikidata item and 24 Open Library subjects.
  // 25 signals, 1 genre stored.
  {
    name: 'williams-dragonbone-chair',
    signals: [
      { source: 'openlibrary', value: 'Fantasy' },
      { source: 'openlibrary', value: 'Fiction' },
      { source: 'openlibrary', value: 'American Fantasy fiction' },
      { source: 'openlibrary', value: 'Magic' },
      { source: 'openlibrary', value: 'Fiction, fantasy, general' },
      { source: 'openlibrary', value: 'Castles' },
      { source: 'openlibrary', value: 'Magical creatures' },
      { source: 'openlibrary', value: 'Courage in men' },
      { source: 'openlibrary', value: 'Brothers' },
      { source: 'openlibrary', value: 'Priests' },
      { source: 'openlibrary', value: 'Betrayal' },
      { source: 'openlibrary', value: 'Rulers' },
      { source: 'openlibrary', value: 'Wizards' },
      { source: 'openlibrary', value: 'Young men' },
      { source: 'openlibrary', value: 'Dragons' },
      { source: 'openlibrary', value: 'Boys' },
      { source: 'openlibrary', value: 'Quests (Expeditions)' },
      { source: 'openlibrary', value: 'Fiction, general' },
      { source: 'openlibrary', value: 'Fiction, fantasy, epic' },
      { source: 'openlibrary', value: 'Wizards -- Fiction' },
      { source: 'openlibrary', value: 'Young men -- Fiction' },
      { source: 'openlibrary', value: 'Dragons -- Fiction' },
      { source: 'openlibrary', value: 'Jeunes hommes -- Romans, nouvelles, etc' },
      { source: 'openlibrary', value: 'Dragons -- Romans, nouvelles, etc' },
      { source: 'wikidata', id: 'Q132311', value: 'fantasy' },
    ],
    genres: [
      { genre: 'fantasy', source: 'wikidata', confidence: 1, rank: 1 },
    ],
  },
  // The smallest real case: a single signal.
  // 1 signals, 1 genre stored.
  {
    name: 'williams-dragonbone-part-1',
    signals: [
      { source: 'wikidata', id: 'Q132311', value: 'fantasy' },
    ],
    genres: [
      { genre: 'fantasy', source: 'wikidata', confidence: 1, rank: 1 },
    ],
  },
  // Google Books, and only Google: a Book the other three sources could not place. Its signal's
  // `value` is already one of the twenty ids (the raw BISAC categories are never kept), so
  // `mapGenres` has to read it as an id rather than look it up as an alias. Two signals, two
  // genres, both from `google`, which is what makes the ordered comparison meaningful here.
  // 2 signals, 2 genres stored.
  {
    name: 'google-only',
    signals: [
      { source: 'google', value: 'crime' },
      { source: 'google', value: 'thriller' },
    ],
    genres: [
      { genre: 'crime', source: 'google', confidence: 0.6, rank: 1 },
      { genre: 'thriller', source: 'google', confidence: 0.6, rank: 2 },
    ],
  },
]

/** The Books this file put into the Catalogue, by id, removed again afterwards. */
const seeded: string[] = []

/**
 * Writes a fixture the way the `enrich` function does: a Catalogue Book, and one `enrich_save`
 * with the signals it kept and the genres it computed. The stored genres are the literals above.
 */
async function seed(fixture: Fixture): Promise<string> {
  const [book] = await sql<{ id: string }>(
    `insert into public.books (title, authors, source, apple_id, publisher)
     values ($1, $2, 'apple', $3, $4) returning id`,
    [runTitle(fixture.name), ['A Test Author'], uniqueAppleId(), TEST_PUBLISHER],
  )
  const id = must(book).id
  seeded.push(id)
  await sql('select public.enrich_save($1::jsonb)', [{
    book: {
      id,
      work: null,
      matchedBy: null,
      authors: [],
      status: 'enriched',
      sources: [...new Set(fixture.signals.map((signal) => signal.source))],
      signals: fixture.signals,
      mapVersion: 1,
      genres: fixture.genres,
    },
  }])
  return id
}

/** What the database holds for one Book: the signals it kept, and the genre ids in stored order. */
async function stored(bookId: string) {
  const [enrichment] = await sql<{ signals: GenreSignal[] }>(
    'select signals from public.book_enrichment where book_id = $1',
    [bookId],
  )
  const rows = await sql<{ genre_id: string; source: string; rank: number }>(
    'select genre_id, source, rank from public.book_genres where book_id = $1 order by rank',
    [bookId],
  )
  return {
    signals: must(enrichment).signals,
    genreIds: rows.map((row) => row.genre_id),
    bySource: rows.map((row) => ({ genre: row.genre_id, source: row.source })),
  }
}

describe('the genres stored for a Book', () => {
  afterAll(async () => {
    if (seeded.length) await sql('delete from public.books where id = any($1::uuid[])', [seeded])
  })

  it('are exactly what its stored signals resolve to, for every Book that has a row', async () => {
    for (const fixture of FIXTURES) await seed(fixture)

    // Every Book in the stack with signals worth resolving *and* a stored genre row: the
    // population the claim is about. Not just the fixtures above — if another file left a Book
    // whose stored genres disagree with its signals, that is a real disagreement and this test
    // is the place it shows up.
    const books = await sql<{ id: string; title: string }>(
      `select b.id, b.title
         from public.book_enrichment be
         join public.books b on b.id = be.book_id
        where jsonb_array_length(be.signals) > 0
          and exists (select 1 from public.book_genres bg where bg.book_id = be.book_id)
        order by b.title`,
    )
    // A test that passes over an empty set proves nothing; this is the failure it exists to prevent.
    expect(books.length, 'no Book in the stack has both stored signals and a genre row').toBeGreaterThan(0)

    const disagreements: string[] = []
    for (const book of books) {
      const held = await stored(book.id)
      const recomputed = mapGenres(held.signals)
      const genreIds = recomputed.map((entry) => entry.genre)
      // Ordered, and the source that said it loudest, since both are stored columns.
      if (JSON.stringify(genreIds) !== JSON.stringify(held.genreIds)) {
        disagreements.push(
          `${book.title} (${book.id}): stored ${JSON.stringify(held.genreIds)}, ` +
          `its signals resolve to ${JSON.stringify(genreIds)}`,
        )
      } else if (JSON.stringify(recomputed.map((e) => ({ genre: e.genre, source: e.source }))) !== JSON.stringify(held.bySource)) {
        disagreements.push(
          `${book.title} (${book.id}): the same genres, a different source: ` +
          `stored ${JSON.stringify(held.bySource)}, recomputed ${JSON.stringify(recomputed.map((e) => ({ genre: e.genre, source: e.source })))}`,
        )
      }
    }
    expect(disagreements).toEqual([])
  })

  it('covers the fixtures it seeded, and the order it checks is not vacuous', async () => {
    const books = await sql<{ id: string }>(
      `select be.book_id as id from public.book_enrichment be
        where be.book_id = any($1::uuid[]) and jsonb_array_length(be.signals) > 0`,
      [seeded],
    )
    expect(books.length).toBe(FIXTURES.length)

    // A one-genre Book cannot catch an ordering mistake: at least one fixture holds two, and the
    // pinned rows for it are in rank order rather than alphabetical.
    const multi = FIXTURES.filter((fixture) => fixture.genres.length > 1)
    expect(multi.length).toBeGreaterThan(0)
    for (const fixture of multi) {
      const ranks = fixture.genres.map((genre) => genre.rank)
      expect(ranks).toEqual(ranks.map((_, index) => index + 1))
    }
  })

  it('keeps a Google signal visible to the mapping, though its value is already a genre id', async () => {
    // Google's `categories` are resolved to the app's ids before they are stored (`googleGenres`),
    // so the signal's `value` is one of the twenty and never an alias (docs/plans/genres.md, §3).
    // Later work excludes `google` from tag resolution; it must not stop `mapGenres` reading it.
    const google = FIXTURES.find((fixture) => fixture.signals.some((signal) => signal.source === 'google'))
    expect(google, 'a fixture whose signals come from Google').toBeDefined()

    const held = await stored(must(seeded[FIXTURES.indexOf(must(google))]))
    expect(held.signals.filter((signal) => signal.source === 'google').length).toBeGreaterThan(0)
    expect(mapGenres(held.signals).map((entry) => entry.genre)).toEqual(held.genreIds)
  })
})

function must<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('Expected a non-null value')
  return value as T
}
