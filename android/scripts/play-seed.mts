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
import { buildEpub, MOBY_DICK_GUTENBERG } from '../../web/tests/support/epub'
import { signUpMember, type TestMember } from '../../web/tests/support/member'
import { befriend, makeChapters, notesOf, writeNote } from '../../web/tests/support/notes'
import { bookDays, utcToday } from '../../web/tests/support/progressDays'
import { sql } from '../../web/tests/support/stack'

const require = createRequire(new URL('../../web/package.json', import.meta.url))
const sharp = require('sharp') as typeof import('sharp')
type Book = Pick<BookSnapshot, 'title' | 'authors' | 'coverColors' | 'pageCount' | 'year' | 'openLibraryEditionKey' | 'openLibraryWorkKey'> & {
  coverUrl: string
  status: AddWith['status']
  genres?: GenreId[]
  startedAgo?: number
  endedAgo?: number
  rating?: number
}
const books: Book[] = JSON.parse(readFileSync(new URL('../../docs/play/seed-books.json', import.meta.url), 'utf8'))
const covers: Record<string, string> = {}
mkdirSync(join(work, 'covers'), { recursive: true })
for (const { coverUrl, title } of books) {
  assert(/^https:\/\/covers\.openlibrary\.org\/b\/id\/\d+-L\.jpg$/.test(coverUrl), title)
  const file = createHash('sha256').update(coverUrl).digest('hex') + '.jpg'
  const path = join(work, 'covers', file)
  let bytes: Buffer
  if (existsSync(path)) bytes = readFileSync(path)
  else {
    const response = await fetch(coverUrl, { signal: AbortSignal.timeout(30_000) })
    assert(response.ok, `${title}: cover HTTP ${response.status}`)
    bytes = Buffer.from(await response.arrayBuffer())
  }
  const image = sharp(bytes)
  const { width, height, format } = await image.metadata()
  assert(format === 'jpeg' && width >= 150 && height >= 200 && (await image.stats()).entropy > 1, `${title}: missing or blank cover`)
  if (!existsSync(path)) writeFileSync(path, bytes)
  covers[coverUrl] = file
}

// Public domain. Opening of chapter 1, Herman Melville, Moby-Dick (1851), Project Gutenberg #2701.
const whale = books.find(b => b.title === 'Moby Dick')!
writeFileSync(join(work, 'whale.epub'), buildEpub({
  ...MOBY_DICK_GUTENBERG, version: 3, title: whale.title,
  coverImage: readFileSync(join(work, 'covers', covers[whale.coverUrl]!)),
  chapters: [{ title: 'Loomings', paragraphs: [
    'Call me Ishmael. Some years ago—never mind how long precisely—having little or no money in my purse, and nothing particular to interest me on shore, I thought I would sail about a little and see the watery part of the world. It is a way I have of driving off the spleen and regulating the circulation. Whenever I find myself growing grim about the mouth; whenever it is a damp, drizzly November in my soul; whenever I find myself involuntarily pausing before coffin warehouses, and bringing up the rear of every funeral I meet; and especially whenever my hypos get such an upper hand of me, that it requires a strong moral principle to prevent me from deliberately stepping into the street, and methodically knocking people’s hats off—then, I account it high time to get to sea as soon as I can. This is my substitute for pistol and ball. With a philosophical flourish Cato throws himself upon his sword; I quietly take to the ship. There is nothing surprising in this. If they but knew it, almost all men in their degree, some time or other, cherish very nearly the same feelings towards the ocean with me.',
    'There now is your insular city of the Manhattoes, belted round by wharves as Indian isles by coral reefs—commerce surrounds it with her surf. Right and left, the streets take you waterward. Its extreme downtown is the battery, where that noble mole is washed by waves, and cooled by breezes, which a few hours previous were out of sight of land. Look at the crowds of water-gazers there.',
    'Circumambulate the city of a dreamy Sabbath afternoon. Go from Corlears Hook to Coenties Slip, and from thence, by Whitehall, northward. What do you see?—Posted like silent sentinels all around the town, stand thousands upon thousands of mortal men fixed in ocean reveries. Some leaning against the spiles; some seated upon the pier-heads; some looking over the bulwarks of ships from China; some high aloft in the rigging, as if striving to get a still better seaward peep. But these are all landsmen; of week days pent up in lath and plaster—tied to counters, nailed to benches, clinched to desks. How then is this? Are the green fields gone? What do they here?',
  ] }],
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
  const { status, rating, startedAgo, endedAgo, genres, ...edition } = book
  const added = await createLibrary(user.client).addToLibrary({
    ...edition, source: 'openlibrary', appleId: null, isbn10: null, isbn13: null, description: null,
    language: title.startsWith('Harry Potter') ? 'de' : 'en', publisher: null, coverThumbhash: null,
  }, override ?? {
    status, rating,
    startedOn: startedAgo === undefined ? null : ago(startedAgo),
    endedOn: endedAgo === undefined ? null : ago(endedAgo),
  })
  assert(added.data, `${title}: ${added.error}`)
  assert.equal(added.data.book.coverUrl, book.coverUrl)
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
let detail: string | undefined
for (const { title, status } of books) {
  // Use only the ranked picks for the invented shelves, including three future reads and a catalogue hit.
  if (title === whale.title || title === 'Disquiet Gods') continue
  const want = ['Demon in White', 'The Things We Never Say', 'Engine Summer'].includes(title)
  const entry = await shelve(ada, title, want ? { status: 'want_to_read' } : undefined)
  if (title === 'Piranesi') detail = entry.book.id
  if (status === 'reading') {
    const session = (await library.sessions(entry.id)).data![0]!
    await bookDays(session.id, Array.from({ length: 7 }, (_, i) => [6 - i, i * 32, (i + 1) * 32]), 224)
  }
}
assert(detail)
assert(await createHomeReadingStats(ada.client, { online: () => true }).saveGoal(ada.id, { yearlyBooks: 30, dailyPages: null, weeklyPages: null }))
// Import in isolation: the EPUB affects neither Home nor the friends' feed.
const readerAccount = await member('Robin')
const reader = await shelve(readerAccount, whale.title)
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
const read = await buddyOf(ada).create({ bookId: detail, clientId: randomUUID(), sections: sectionsOf(7), link: true })
assert(read.data?.linkToken, read.error ?? 'No buddy link')
await joinRead(mira, read.data.linkToken)
for (const [author, body] of [[mira, 'Shall we compare maps on Sunday?'], [ada, 'Yes! I’m still counting the staircases.']] as const) {
  const post = await buddyOf(author).post({ readId: read.data.id, sectionId: null, clientId: randomUUID(), body })
  assert.equal(post.error, null)
}
const seed: Seed = { covers, detail, reader: reader.book.id, readerEntry: reader.id, viewer: ada.email, readerEmail: readerAccount.email }
writeFileSync(join(work, 'seed.json'), JSON.stringify(seed))
console.log(`Play fixture ready: ${books.length} editions, ${Object.keys(covers).length} covers, five invented members.`)
