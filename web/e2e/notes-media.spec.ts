import { readFileSync } from 'node:fs'
import { devices, type BrowserContextOptions, type Page, type Route } from '@playwright/test'
import { expect, test } from './fixtures'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { befriend, makeChapters, sharedBook, shelveBook, writeNote } from '../tests/support/notes'
import { sql } from '../tests/support/stack'
import { objectInBucket, runVoiceSweep, watchBucket } from './buddyVoice'
import { goto, signedIn, untilStill } from './support'
import { hasMetadata } from './support/metadata'

function need<T>(value: T | null | undefined, label = 'value'): NonNullable<T> {
  if (value == null) throw new Error(`${label} is missing`)
  return value as NonNullable<T>
}

/**
 * Photo and GIF notes in a chapter (docs/plans/composer-rail.md): two members, two browsers. A landscape JPEG with EXIF is scaled
 * and stripped by the real browser pipeline before its private object is stored; Anna sees the JPEG, opens it full screen, and a
 * spoiler photo is neither signed nor drawn before Show anyway. KLIPY and its CDN are stubbed (no live calls): search/feed, locale,
 * attribution, send and the other member's bubble are real. Quotes say Photo/GIF/Spoiler, and deletion clears both media shapes;
 * the photo sweep removes the object. Tagged @full like the other social flows.
 */

const PHOTO_BUCKET = 'note-photo'
const PHOTO_FIXTURE = readFileSync(new URL('../tests/fixtures/notes/landscape-exif.jpg', import.meta.url))
const KLIPY_FIXTURE = readFileSync(new URL('../tests/fixtures/notes/klipy.webp', import.meta.url))
const GIF = {
  id: 'e2e-gif',
  width: 160,
  height: 120,
  preview: 'https://static.klipy.com/e2e/preview.webp',
  url: 'https://static2.klipy.com/e2e/sent.webp?q=1&r=2',
  sentWidth: 480,
  sentHeight: 360,
}
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type' }

const options = (): BrowserContextOptions => ({
  ...devices['iPhone 15'],
  baseURL: test.info().project.use.baseURL,
  colorScheme: 'dark',
  reducedMotion: 'reduce',
  serviceWorkers: 'block',
})
const media = (page: Page) => page.getByTestId('notesThread.media')
const gifMedia = (page: Page) => page.locator('[data-testid="notesThread.media"][data-media-kind="gif"]')

async function named(member: { id: string }, name: string) {
  await sql(`update auth.users set raw_user_meta_data = raw_user_meta_data || jsonb_build_object('name', $2::text) where id = $1`, [member.id, name])
}

function photoRows(authorId: string) {
  return sql<{ id: string; photo_object: string | null; photo_mime: string | null; photo_width: number | null; photo_height: number | null; spoiler: boolean; deleted_at: string | null }>(
    `select id, photo_object, photo_mime, photo_width, photo_height, spoiler, deleted_at
       from public.room_messages where author_id = $1 and kind = 'photo' order by created_at`,
    [authorId],
  )
}

function gifRows(authorId: string) {
  return sql<{ id: string; gif_url: string | null; gif_width: number | null; gif_height: number | null; spoiler: boolean; deleted_at: string | null }>(
    `select id, gif_url, gif_width, gif_height, spoiler, deleted_at
       from public.room_messages where author_id = $1 and kind = 'gif' order by created_at`,
    [authorId],
  )
}

/** The edge function and provider CDN, answered locally; every function body is recorded without any member data added here. */
async function stubKlipy(page: Page) {
  const asked: Record<string, unknown>[] = []
  await page.route('**/functions/v1/klipy-gif', async (route: Route) => {
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS })
    asked.push(request.postDataJSON() as Record<string, unknown>)
    return route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify({ items: [GIF], next: null }) })
  })
  await page.route('https://static*.klipy.com/**', (route: Route) =>
    route.fulfill({ status: 200, contentType: 'image/webp', body: KLIPY_FIXTURE, headers: { 'access-control-allow-origin': '*' } }),
  )
  return asked
}

async function deleteMedia(page: Page, target: ReturnType<Page['locator']>) {
  await untilStill(page)
  await target.click({ button: 'right' })
  await expect(page.getByTestId('notesThread.reactionBar')).toBeVisible()
  await page.getByTestId('notesThread.reactionAction.delete').click()
  await expect(page.getByTestId('notes.thread.delete')).toBeVisible()
  await page.getByTestId('notes.thread.delete.confirm').click()
  await expect(page.getByTestId('notes.thread.delete')).toBeHidden()
}

test('a prepared photo and a KLIPY GIF reach her friend; spoilers wait, quotes stay veiled, and deletion sweeps the photo @full', { tag: '@full' }, async ({ page: ida, browser }) => {
  test.setTimeout(240_000)
  const context = await browser.newContext(options())
  try {
    const anna = await context.newPage()
    const idaMember = await signedIn(ida)
    const annaMember = await signedIn(anna)
    await Promise.all([named(idaMember, 'Ida'), named(annaMember, 'Anna')])
    await befriend(idaMember, annaMember)
    const snapshot = sharedBook('The Notes Media Flow')
    const bookId = await shelveBook(idaMember, snapshot, 'reading')
    await shelveBook(annaMember, snapshot, 'reading')
    const room = await makeChapters(idaMember, bookId, 2)
    const first = need(room.chapters.find((chapter) => chapter.position === 1))
    const thread = `/notes/${bookId}/1`
    const asked = await stubKlipy(ida)
    await stubKlipy(anna)

    // The picked original really carries EXIF. The prepared object is a 1600 × 1200 JPEG with none of it left.
    await goto(ida, thread)
    await expect(ida.getByTestId('notesThread.screen')).toHaveAttribute('data-status', 'ready')
    expect(hasMetadata(new Uint8Array(PHOTO_FIXTURE))).toBe(true)
    await ida.getByTestId('notesThread.photoInput').setInputFiles({ name: 'landscape-exif.jpg', mimeType: 'image/jpeg', buffer: PHOTO_FIXTURE })
    await expect(media(ida).last()).toHaveAttribute('data-loaded', 'true')
    await expect.poll(async () => (await photoRows(idaMember.id)).length).toBe(1)
    const photo = need((await photoRows(idaMember.id))[0])
    expect(photo).toMatchObject({ photo_mime: 'image/jpeg', photo_width: 1600, photo_height: 1200, spoiler: false, deleted_at: null })
    expect(photo.photo_object).toMatch(/\.jpg$/)
    const { data: stored, error: downloadError } = await annaMember.client.storage.from(PHOTO_BUCKET).download(need(photo.photo_object))
    expect(downloadError).toBeNull()
    expect(stored).not.toBeNull()
    const storedBytes = new Uint8Array(await need(stored).arrayBuffer())
    expect([storedBytes[0], storedBytes[1]]).toEqual([0xff, 0xd8])
    expect(hasMetadata(storedBytes)).toBe(false)

    // Anna's signed URL renders the same JPEG; the full-screen viewer opens and closes.
    await goto(anna, thread)
    await expect(anna.getByTestId('notesThread.screen')).toHaveAttribute('data-status', 'ready')
    await expect(media(anna).last()).toHaveAttribute('data-media-kind', 'image')
    await expect(media(anna).last()).toHaveAttribute('data-loaded', 'true')
    await expect.poll(() => media(anna).last().locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
    await media(anna).last().click()
    await expect(anna.getByTestId('notesThread.viewerImage')).toBeVisible()
    await anna.getByTestId('notesThread.viewerClose').click()
    await expect(anna.getByTestId('notesThread.viewer')).toHaveCount(0)

    // A spoiler photo keeps its frame and words, but no signature or image request is made before the reveal.
    await ida.getByTestId('notesThread.rail.spoiler').click()
    await expect(ida.getByTestId('notesThread.rail.spoiler')).toHaveAttribute('aria-pressed', 'true')
    await ida.getByTestId('notesThread.photoInput').setInputFiles({ name: 'spoiler-exif.jpg', mimeType: 'image/jpeg', buffer: PHOTO_FIXTURE })
    await expect.poll(async () => (await photoRows(idaMember.id)).length).toBe(2)
    const spoiler = need((await photoRows(idaMember.id)).find((row) => row.id !== photo.id))
    expect(spoiler.spoiler).toBe(true)
    await expect(ida.getByTestId('notesThread.rail.spoiler')).toHaveAttribute('aria-pressed', 'false')
    await writeNote(idaMember, room, first.id, 'A normal photo answer', 'friends', photo.id)
    await writeNote(idaMember, room, first.id, 'A spoiler photo answer', 'friends', spoiler.id)

    const annaAsked = watchBucket(anna, PHOTO_BUCKET)
    await goto(anna, thread)
    const veil = anna.getByTestId('notesThread.veil')
    await expect(veil).toHaveText(`${en.uiText.chat.veiled.label} · ${en.uiText.chat.veiled.show}`)
    await expect(media(anna)).toHaveCount(1)
    expect(annaAsked.some((entry) => entry.includes(need(spoiler.photo_object)))).toBe(false)
    await veil.click()
    await expect(media(anna)).toHaveCount(2)
    await expect.poll(() => annaAsked.some((entry) => entry.includes(need(spoiler.photo_object)))).toBe(true)
    await expect(media(anna).last()).toHaveAttribute('data-loaded', 'true')

    // KLIPY is stubbed at the function boundary. The feed opens, attribution is visible, and search forwards words and locale.
    await ida.getByTestId('notesThread.rail.gif').click()
    await expect(ida.getByTestId('notesThread.gif.gifPicker')).toBeVisible()
    await expect(ida.getByTestId('notesThread.gif.gifSearch')).toHaveAttribute('placeholder', en.notes.gif.search)
    await expect(ida.getByTestId('notesThread.gif.gifAttribution')).toHaveText(en.notes.gif.attribution.replace('{brand}', 'KLIPY'))
    await expect(ida.getByTestId('notesThread.gif.gifFeed')).toHaveAttribute('data-feed', 'trending')
    await expect(ida.getByTestId('notesThread.gif.gifFeed')).toHaveAttribute('aria-checked', 'true')
    await expect(ida.getByTestId('notesThread.gif.gif')).toHaveCount(1)
    expect(asked[0]).toEqual({ q: '', page: 1, feed: 'trending', locale: 'us' })
    const gifChip = ida.getByTestId('notesThread.rail.gif')
    const booktok = ida.getByTestId('notesThread.gif.gifFeed.booktok')
    await expect(gifChip).toHaveAttribute('aria-expanded', 'true')
    await expect(ida.getByTestId('notesThread.gif.gifHint')).toHaveText(en.notes.gif.hint)
    await expect(booktok).toHaveAccessibleName(en.notes.gif.booktok)
    await booktok.check()
    await expect.poll(() => asked.some((body) => body.feed === 'booktok')).toBe(true)
    expect(asked.find((body) => body.feed === 'booktok')).toEqual({ q: '', page: 1, feed: 'booktok', locale: 'us' })
    await expect(ida.getByTestId('notesThread.gif.gifFeed')).toHaveAttribute('aria-checked', 'false')
    await ida.getByTestId('notesThread.gif.gifSearch').press('Escape')
    await expect(gifChip).toHaveAttribute('aria-expanded', 'false')
    await expect(gifChip).toBeFocused()
    await gifChip.click()
    await expect(ida.getByTestId('notesThread.gif.gifFeed')).toHaveAttribute('aria-checked', 'true')
    await ida.getByTestId('notesThread.gif.gifSearch').fill('Freude')
    await expect.poll(() => asked.some((body) => body.q === 'Freude')).toBe(true)
    expect(asked.find((body) => body.q === 'Freude')).toMatchObject({ page: 1, feed: 'trending', locale: 'us' })
    // Motion on: the palette fades out over ~200 ms. A second tap in that fade must not send a second GIF: the leaving panel is
    // inert and pickGif ignores a palette already closed.
    await ida.emulateMedia({ reducedMotion: 'no-preference' })
    await ida.evaluate(() => {
      const tile = document.querySelector('[data-testid="notesThread.gif.gif"]')
      const panel = document.querySelector('[data-testid="notesThread.gif.gifPicker"]')
      if (!tile || !panel) throw new Error('expected the GIF tile and picker')
      tile.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      requestAnimationFrame(() => {
        if (!panel.isConnected) throw new Error('the palette left before the second tap')
        if (!panel.closest('[inert]')) throw new Error('the leaving palette was not inert')
        tile.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      })
    })
    await expect(ida.getByTestId('notesThread.gif.gifPicker')).toHaveCount(0)
    await expect.poll(async () => (await gifRows(idaMember.id)).length).toBe(1)
    const gif = need((await gifRows(idaMember.id))[0])
    expect(gif).toMatchObject({ gif_url: GIF.url, gif_width: GIF.sentWidth, gif_height: GIF.sentHeight, spoiler: false, deleted_at: null })
    await writeNote(idaMember, room, first.id, 'A GIF answer', 'friends', gif.id)

    // The other member gets the provider rendition and the three quote forms; a spoiler quote never falls through to Photo.
    await goto(anna, thread)
    await expect(gifMedia(anna)).toHaveAttribute('data-loaded', 'true')
    await expect.poll(() => gifMedia(anna).locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
    const quote = (words: string) => anna.getByTestId('notesThread.bubble').filter({ hasText: words }).getByTestId('notesThread.quote')
    await expect(quote('A normal photo answer')).toContainText(en.notes.thread.photoQuote)
    await expect(quote('A spoiler photo answer')).toContainText(en.notes.thread.spoilerQuote)
    await expect(quote('A spoiler photo answer')).not.toContainText(en.notes.thread.photoQuote)
    await expect(quote('A GIF answer')).toContainText(en.notes.thread.gifQuote)

    // Delete both media notes through the screen. The photo row and GIF row lose their media; the sweep removes the photo bytes.
    await deleteMedia(ida, media(ida).first())
    const [gonePhoto] = await sql<{ photo_object: string | null; photo_mime: string | null; photo_width: number | null; photo_height: number | null; deleted_at: string | null }>(
      'select photo_object, photo_mime, photo_width, photo_height, deleted_at from public.room_messages where id = $1',
      [photo.id],
    )
    expect(gonePhoto).toMatchObject({ photo_object: null, photo_mime: null, photo_width: null, photo_height: null })
    expect(need(gonePhoto).deleted_at).not.toBeNull()
    expect(await objectInBucket(need(photo.photo_object), PHOTO_BUCKET)).toBe(true)
    await runVoiceSweep()
    expect(await objectInBucket(need(photo.photo_object), PHOTO_BUCKET)).toBe(false)

    await deleteMedia(ida, gifMedia(ida))
    const [goneGif] = await sql<{ gif_url: string | null; gif_width: number | null; gif_height: number | null; deleted_at: string | null }>(
      'select gif_url, gif_width, gif_height, deleted_at from public.room_messages where id = $1',
      [gif.id],
    )
    expect(goneGif).toMatchObject({ gif_url: null, gif_width: null, gif_height: null })
    expect(need(goneGif).deleted_at).not.toBeNull()
    await expect(ida.getByTestId('notesThread.removed')).toHaveCount(2)
  } finally {
    await context.close()
  }
})
