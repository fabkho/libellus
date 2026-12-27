/** Run once on a clean private Play stack (docs/ANDROID.md). No hosted credentials or project link. */
import './play-stack.mts'
import { work, type Seed } from './play-shots.mts'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { createAuth } from '../../web/app/data/auth'
import type { BookSnapshot } from '../../web/app/data/books'
import type { GenreId } from '../../web/app/data/enrich/genres'
import { createBookGenres } from '../../web/app/data/enrich/bookGenres'
import { createHomeReadingStats } from '../../web/app/data/homeReadingStats'
import { createLibrary, type AddWith } from '../../web/app/data/library'
import { addDays } from '../../web/app/utils/dates'
import { buddyOf, joinRead, sectionsOf } from '../../web/tests/support/buddy'
import { buildEpub } from '../../web/tests/support/epub'
import { signUpMember, type TestMember } from '../../web/tests/support/member'
import { befriend, makeChapters, notesOf, writeNote } from '../../web/tests/support/notes'
import { bookDays, utcToday } from '../../web/tests/support/progressDays'
import { sql } from '../../web/tests/support/stack'

const require = createRequire(new URL('../../web/package.json', import.meta.url))
const sharp = require('sharp') as typeof import('sharp')
type Book = Pick<BookSnapshot, 'title' | 'authors' | 'coverColors' | 'pageCount' | 'year' | 'openLibraryEditionKey' | 'openLibraryWorkKey'> & {
  coverUrl: string
  publisherCoverUrl?: string
  shelfEdition?: Pick<BookSnapshot, 'openLibraryEditionKey' | 'coverColors' | 'year' | 'publisher' | 'isbn10' | 'isbn13' | 'pageCount' | 'description'> & { coverUrl: string }
  status: AddWith['status']
  genres?: GenreId[]
  startedAgo?: number
  endedAgo?: number
  rating?: number
}
const books: Book[] = JSON.parse(readFileSync(new URL('../../docs/play/seed-books.json', import.meta.url), 'utf8'))
const covers: Record<string, string> = {}
mkdirSync(join(work, 'covers'), { recursive: true })
const jackets = books.flatMap(({ title, coverUrl, publisherCoverUrl, shelfEdition }) => {
  const sources = [{ title, coverUrl, publisherCoverUrl }]
  if (shelfEdition) sources.push({ title, coverUrl: shelfEdition.coverUrl, publisherCoverUrl: undefined })
  return sources
})
for (const { coverUrl, publisherCoverUrl, title } of jackets) {
  assert(/^https:\/\/covers\.openlibrary\.org\/b\/id\/\d+-L\.jpg$/.test(coverUrl), title)
  // The local catalogue accepts Open Library addresses. Serve the publisher's matching jacket
  // from the cache where the Open Library edition has different artwork.
  if (publisherCoverUrl) assert.equal(new URL(publisherCoverUrl).origin, 'https://www.hachette.co.uk')
  const source = publisherCoverUrl ?? coverUrl
  const file = createHash('sha256').update(source).digest('hex') + '.jpg'
  const path = join(work, 'covers', file)
  let bytes: Buffer
  if (existsSync(path)) bytes = readFileSync(path)
  else {
    const response = await fetch(source, { signal: AbortSignal.timeout(30_000) })
    assert(response.ok, `${title}: cover HTTP ${response.status}`)
    bytes = Buffer.from(await response.arrayBuffer())
  }
  const image = sharp(bytes)
  const { width, height, format } = await image.metadata()
  assert(format === 'jpeg' && width >= 150 && height >= 200 && (await image.stats()).entropy > 1, `${title}: missing or blank cover`)
  if (!existsSync(path)) writeFileSync(path, bytes)
  covers[coverUrl] = file
}

// Ian Johnston's public-domain translation (October 2003), part I. Gutenberg #5200 is copyrighted.
// https://www.kafka.org/translations/english/the-metamorphosis-transl-ian-johnston/
const kafka = books.find(b => b.title === 'The Metamorphosis')!
writeFileSync(join(work, 'metamorphosis.epub'), buildEpub({
  version: 3, title: kafka.title, language: 'en',
  creators: [{ name: 'Franz Kafka', role: 'aut' }, { name: 'Ian Johnston', role: 'trl' }],
  coverImage: readFileSync(join(work, 'covers', covers[kafka.coverUrl]!)),
  chapters: [{
    title: kafka.title,
    paragraphs: [],
    markup: `<p>Franz Kafka<br/><em>Translated by Ian Johnston</em></p>
      <h3>I</h3>
      <p>One morning, as Gregor Samsa was waking up from anxious dreams, he discovered that in bed he had been changed into a monstrous verminous bug. He lay on his armour-hard back and saw, as he lifted his head up a little, his brown, arched abdomen divided up into rigid bow-like sections. From this height the blanket, just about ready to slide off completely, could hardly stay in place. His numerous legs, pitifully thin in comparison to the rest of his circumference, flickered helplessly before his eyes.</p>
      <p>“What’s happened to me,” he thought. It was no dream. His room, a proper room for a human being, only somewhat too small, lay quietly between the four well-known walls. Above the table, on which an unpacked collection of sample cloth goods was spread out—Samsa was a travelling salesman—hung the picture which he had cut out of an illustrated magazine a little while ago and set in a pretty gilt frame. It was a picture of a woman with a fur hat and a fur boa. She sat erect there, lifting up in the direction of the viewer a solid fur muff into which her entire forearm had disappeared.</p>
      <p>Gregor’s glance then turned to the window. The dreary weather—the rain drops were falling audibly down on the metal window ledge—made him quite melancholy. “Why don’t I keep sleeping for a little while longer and forget all this foolishness,” he thought. But this was entirely impractical, for he was used to sleeping on his right side, and in his present state he couldn’t get himself into this position. No matter how hard he threw himself onto his right side, he always rolled again onto his back. He must have tried it a hundred times, closing his eyes so that he would not have to see the wriggling legs, and gave up only when he began to feel a light, dull pain in his side which he had never felt before.</p>`,
  }],
}))

const ago = (days: number) => addDays(utcToday(), -days)
async function member(name: string) {
  const user = await signUpMember()
  assert.equal((await createAuth(user.client).setName(name)).error, null)
  return user
}
async function shelve(user: TestMember, title: string, override?: AddWith) {
  const book = books.find(b => b.title === title)
  assert(book, `No fixture for ${title}`)
  const { status, rating, startedAgo, endedAgo, genres, shelfEdition, publisherCoverUrl: _source, ...base } = book
  // The profile shelf and the friends' feed can show different editions of the same work.
  const edition = { ...base, ...(user === ada ? shelfEdition : undefined) }
  const added = await createLibrary(user.client).addToLibrary({
    source: 'openlibrary', appleId: null, isbn10: null, isbn13: null, description: null,
    language: title.startsWith('Harry Potter') ? 'de' : 'en', publisher: null, coverThumbhash: null, ...edition,
  }, override ?? {
    status, rating,
    startedOn: startedAgo === undefined ? null : ago(startedAgo),
    endedOn: endedAgo === undefined ? null : ago(endedAgo),
  })
  assert(added.data, `${title}: ${added.error}`)
  assert.equal(added.data.book.coverUrl, edition.coverUrl)
  if (edition.description) {
    // The catalogue discards client blurbs. Supply the local check result instead of contacting enrichment services.
    await sql('select public.catalogue_check_save($1, $2::jsonb)', [added.data.book.id, JSON.stringify({
      title, description: edition.description, publisher: edition.publisher, page_count: edition.pageCount,
    })])
    const blurbs = await createLibrary(user.client).descriptions([added.data.book.id])
    assert.equal(blurbs.data?.get(added.data.book.id), edition.description)
  }
  if (genres && !override) assert.equal((await createBookGenres(user.client).set(added.data.id, genres)).error, null)
  return added.data
}

const ada = await member('Ada')
assert.equal((await ada.client.rpc('set_link_templates', { p_templates: [] })).error, null)
const mira = await member('Mira')
const jonas = await member('Jonas')
const lea = await member('Lea')
for (const friend of [mira, jonas, lea]) await befriend(ada, friend)
const library = createLibrary(ada.client)
let buddyBook: string | undefined
for (const { title } of books) {
  // Use only the ranked picks for the invented shelves, including three future reads and a catalogue hit.
  if (title === kafka.title || title === 'Disquiet Gods') continue
  const want = ['Demon in White', 'The Things We Never Say', 'Engine Summer'].includes(title)
  const reading = title === 'Stoner'
  const entry = await shelve(ada, title, reading ? { status: 'reading', startedOn: ago(8) } : want ? { status: 'want_to_read' } : undefined)
  if (title === 'Ubik') buddyBook = entry.book.id
  if (reading) {
    const session = (await library.sessions(entry.id)).data![0]!
    await bookDays(session.id, Array.from({ length: 7 }, (_, i) => [6 - i, i * 32, (i + 1) * 32]), 224)
  }
}
assert(buddyBook)
assert(await createHomeReadingStats(ada.client, { online: () => true }).saveGoal(ada.id, { yearlyBooks: 30, dailyPages: null, weeklyPages: null }))
// Import in isolation: the EPUB affects neither Home nor the friends' feed.
const readerAccount = await member('Robin')
const reader = await shelve(readerAccount, kafka.title)
// Keep Piranesi's book-detail room separate so Home shows one buddy read: Ubik.
await befriend(readerAccount, mira)
assert.equal((await readerAccount.client.rpc('set_link_templates', { p_templates: [] })).error, null)
const detail = (await shelve(readerAccount, 'Piranesi')).book.id
// A few shared titles next to the query, with other catalogue matches above them.
await shelve(readerAccount, 'The Dregs of Empire')
await shelve(readerAccount, 'The Fall of Hyperion', { status: 'want_to_read' })
await shelve(lea, 'Disquiet Gods', { status: 'want_to_read' })
await shelve(mira, 'Piranesi', { status: 'reading', startedOn: ago(4) })
await shelve(lea, 'Red Rising', { status: 'reading', startedOn: ago(2) })
for (const [friend, title, days, review] of [
  [lea, 'Flowers for Algernon', 0, 'I went back and read the first few pages again as soon as I finished.'],
  [jonas, 'Hyperion', 1, 'The poet had me laughing. The scholar broke my heart.'],
  [mira, 'Ubik', 2, 'I still don’t trust the last page.'],
  [lea, 'Small Gods', 4, 'A tortoise with a lot to say.'],
] as const) {
  await shelve(friend, title, { status: 'finished', startedOn: ago(days + 9), endedOn: ago(days), rating: 19 - days, review })
}
// Model the friends' activity on its reading day, already past the feed's ten-minute settling window.
await sql(`update public.activity set visible_at = least(now(),
  (case when kind = 'want' then current_date - 5 else coalesce(on_day, current_date) end)::timestamptz + interval '12 hours')
  where member_id = any($1::uuid[])`, [[mira.id, jonas.id, lea.id]])
const room = (await notesOf(mira).page(detail)).data?.room ?? await makeChapters(mira, detail, 7)
await writeNote(mira, room, room.chapters[0]!.id, 'I started drawing a map of the halls here.')
await writeNote(mira, room, room.chapters[2]!.id, 'Listen for the tides when you read this one.')
async function startRoom(host: TestMember, bookId: string, question: string, reply: string) {
  const read = await buddyOf(host).create({ bookId, clientId: randomUUID(), sections: sectionsOf(7), link: true })
  assert(read.data?.linkToken, read.error ?? 'No buddy link')
  await joinRead(mira, read.data.linkToken)
  for (const [author, body] of [[mira, question], [host, reply]] as const) {
    const post = await buddyOf(author).post({ readId: read.data.id, sectionId: null, clientId: randomUUID(), body })
    assert.equal(post.error, null)
  }
}
await startRoom(ada, buddyBook, 'Did you notice the ads at the start of each chapter?', 'Yes! I’m keeping a list.')
await startRoom(readerAccount, detail, 'Shall we compare maps on Sunday?', 'Yes! I’m still counting the staircases.')
const seed: Seed = { covers, detail, reader: reader.book.id, readerEntry: reader.id, viewer: ada.email, readerEmail: readerAccount.email }
writeFileSync(join(work, 'seed.json'), JSON.stringify(seed))
console.log(`Play fixture ready: ${jackets.length} editions, ${Object.keys(covers).length} covers, five invented members.`)
