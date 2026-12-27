import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, type Page } from '@playwright/test'
import en from '../i18n/locales/en.json' with { type: 'json' }
import type { BookSnapshot } from '../app/data/books'
import { createLibrary, type LibraryEntry } from '../app/data/library'
import { addDays, isoDay } from '../app/utils/dates'
import type { TestMember } from '../tests/support/member'
import { runTitle, sql, TEST_PUBLISHER, uniqueAppleId } from '../tests/support/stack'
import { test } from './fixtures'
import { keepShell } from './offlineShell'
import { goto, recordedApple, signedIn, untilStill } from './support'

/**
 * Manga V1 format integration (I2): CBZ and loose image sets on the real static build, D1
 * comic store in OPFS and local stack. Same one picker/link/read/turn/exact-resume-offline/
 * ordinary-progress/explicit-Finish/unlink path as the PDF flow; image sets go through the
 * explicit order preview (natural/reverse/move), and a failed replacement leaves the old copy.
 * Also the CBZ/limit refusals, approximate Library progress, and lazy asset requests.
 */
test.use({
  browserName: 'chromium',
  launchOptions: { args: ['--disable-features=LocalNetworkAccessChecks'] },
  chunksMayBeMissing: true,
})

test.beforeEach(async ({ page }) => {
  await recordedApple(page)
})

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

const RASTER_FIXTURES = new URL('../packages/reader-engine/fixtures/raster/', import.meta.url)
const IMAGE_FIXTURES = new URL('../packages/reader-engine/fixtures/images/', import.meta.url)
const rasterFixture = (name: string) => readFileSync(fileURLToPath(new URL(name, RASTER_FIXTURES)))
const imageFixture = (name: string) => readFileSync(fileURLToPath(new URL(name, IMAGE_FIXTURES)))

const image = (name: string, bytes: Buffer, mimeType = 'image/png') => ({ name, mimeType, buffer: bytes })

/** PNG width/height from the IHDR chunk (our generated fixtures only). */
function pngSize(bytes: Buffer): { width: number; height: number } {
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

function crc32(bytes: Buffer | Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let k = 0; k < 8; k += 1) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
  }
  return (crc ^ 0xffffffff) >>> 0
}

/** A minimal stored (unencrypted) ZIP archive, like CBZ fixtures in the package tests. */
function zipStored(entries: readonly { name: string; data: Buffer }[]): Buffer {
  const local: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8')
    const crc = crc32(entry.data)
    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0)
    localHeader.writeUInt16LE(20, 4)
    localHeader.writeUInt16LE(0, 6)
    localHeader.writeUInt16LE(0, 8)
    localHeader.writeUInt16LE(0, 10)
    localHeader.writeUInt16LE(0, 12)
    localHeader.writeUInt32LE(crc, 14)
    localHeader.writeUInt32LE(entry.data.length, 18)
    localHeader.writeUInt32LE(entry.data.length, 22)
    localHeader.writeUInt16LE(name.length, 26)
    localHeader.writeUInt16LE(0, 28)
    local.push(localHeader, name, entry.data)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014b50, 0)
    centralHeader.writeUInt16LE(20, 4)
    centralHeader.writeUInt16LE(20, 6)
    centralHeader.writeUInt16LE(0, 8)
    centralHeader.writeUInt16LE(0, 10)
    centralHeader.writeUInt16LE(0, 12)
    centralHeader.writeUInt16LE(0, 14)
    centralHeader.writeUInt32LE(crc, 16)
    centralHeader.writeUInt32LE(entry.data.length, 20)
    centralHeader.writeUInt32LE(entry.data.length, 24)
    centralHeader.writeUInt16LE(name.length, 28)
    centralHeader.writeUInt16LE(0, 30)
    centralHeader.writeUInt16LE(0, 32)
    centralHeader.writeUInt16LE(0, 34)
    centralHeader.writeUInt16LE(0, 36)
    centralHeader.writeUInt32LE(0, 38)
    centralHeader.writeUInt32LE(offset, 42)
    central.push(centralHeader, name)
    offset += localHeader.length + name.length + entry.data.length
  }
  const centralBytes = Buffer.concat(central)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralBytes.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)
  return Buffer.concat([...local, centralBytes, eocd])
}

function cbzFixture(entries: readonly { name: string; data: Buffer }[]): Buffer {
  return zipStored(entries)
}

const cbz = (name: string, bytes: Buffer) => ({ name, mimeType: 'application/vnd.comicbook+zip', buffer: bytes })

function threePageCbz(): Buffer {
  return cbzFixture([
    { name: 'pages/01.png', data: rasterFixture('tiny.png') },
    { name: 'pages/02.png', data: imageFixture('wide-page.png') },
    { name: 'pages/03.webp', data: rasterFixture('tiny.webp') },
    { name: 'notes.txt', data: Buffer.from('ignored sidecar\n') },
  ])
}

function twoPageCbz(): Buffer {
  return cbzFixture([
    { name: 'pages/001.png', data: rasterFixture('tiny.png') },
    { name: 'pages/002.webp', data: rasterFixture('tiny.webp') },
  ])
}

function bookSnapshot(title: string, pageCount: number | null): BookSnapshot {
  return {
    title: runTitle(title),
    authors: ['Franz Kafka'],
    isbn13: null,
    isbn10: null,
    pageCount,
    year: 1915,
    language: 'en',
    publisher: TEST_PUBLISHER,
    description: null,
    coverUrl: null,
    coverThumbhash: null,
    coverColors: null,
    source: 'apple',
    appleId: uniqueAppleId(),
    openLibraryEditionKey: null,
    openLibraryWorkKey: null,
  }
}

async function shelveReading(member: TestMember, title: string, pageCount: number, progressPage: number | null = null): Promise<LibraryEntry> {
  const added = await createLibrary(member.client).addToLibrary(bookSnapshot(title, pageCount), {
    status: 'reading',
    startedOn: addDays(isoDay(), -1),
  })
  const entry = added.data!
  if (progressPage !== null) {
    await sql('update public.reading_sessions set progress_page = $2, progress_updated_at = now() where entry_id = $1 and outcome is null', [entry.id, progressPage])
  }
  return entry
}

async function openBook(page: Page, entry: LibraryEntry) {
  await goto(page, `/book/${entry.book.id}`)
  await expect(page.getByTestId('book.title')).toContainText(entry.book.title)
  await untilStill(page)
}

async function openOptions(page: Page) {
  await untilStill(page)
  await page.getByTestId('book.options').click()
  await expect(page.getByTestId('bookOptions')).toBeVisible()
}

async function pickFile(page: Page, testId: string, file: { name: string; mimeType: string; buffer: Buffer }) {
  await openOptions(page)
  await page.getByTestId(testId).setInputFiles(file)
  await untilStill(page)
}

async function linkCbz(page: Page, entry: LibraryEntry, name: string, bytes: Buffer) {
  await openBook(page, entry)
  await expect(page.getByTestId('book.ebook')).toHaveCount(0)
  await pickFile(page, 'bookOptions.addEbook', cbz(name, bytes))
  await expect(page.getByTestId('book.ebook')).toContainText(en.bookEbook.cbzLine, { timeout: 20_000 })
  await expect(page.getByTestId('book.ebookReadiness')).toHaveText(en.comics.readiness.ready, { timeout: 20_000 })
  await openOptions(page)
  await expect(page.getByTestId('bookOptions.prepareOffline')).toBeVisible()
  await page.getByTestId('bookOptions.prepareOffline').click()
  await expect(page.getByTestId('bookOptions.prepareOffline')).toContainText(en.bookOptions.prepareOffline)
  await page.getByTestId('bookOptions.cancel').click()
  await expect(page.getByTestId('bookOptions')).toBeHidden()
}

async function openComic(page: Page, pages: number) {
  await page.getByTestId('book.read').click()
  await expect(page.getByTestId('comic.reader')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('comic.pageIndicator')).toHaveText(`Page 1 of ${pages}`, { timeout: 20_000 })
  await expect(page.locator('[data-testid="comic.pageCanvas"], [data-testid="comic.pageImage"]').first()).toBeVisible({ timeout: 20_000 })
}

async function showControls(page: Page) {
  const panel = page.getByTestId('comic.controlsPanel')
  if (!(await panel.isVisible().catch(() => false))) await page.getByTestId('comic.controls').click()
  await expect(panel).toBeVisible()
}

async function closeComic(page: Page) {
  await page.getByTestId('comic.close').click()
  await expect(page.getByTestId('comic.reader')).toHaveCount(0)
}

const recordShell = (email: string, title: string) =>
  sql<{ outcome: string | null; progress_page: number | null; status: string }>(
    `select s.outcome::text, s.progress_page, e.status::text
       from public.reading_sessions s
       join public.library_entries e on e.id = s.entry_id
       join public.books b on b.id = e.book_id
       join auth.users u on u.id = e.member_id
      where u.email = $1 and b.title = $2
      order by s.created_at desc limit 1`,
    [email, runTitle(title)],
  )

const placeKey = (memberId: string, entryId: string) => `libellus.comic.place.${memberId}.${entryId}`

/** The comic records in the device's IDB `ebooks` store (not the EPUB partition). */
async function comicRecords(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('libellus')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      const records = await new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
        const request = db.transaction('ebooks', 'readonly').objectStore('ebooks').getAll()
        request.onsuccess = () => resolve(request.result as Array<Record<string, unknown>>)
        request.onerror = () => reject(request.error)
      })
      return records.filter((record) => record?.kind === 'comic')
    } finally {
      db.close()
    }
  })
}

/** Every file under `ebooks/` in the origin private file system. */
async function localFiles(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const found: string[] = []
    async function walk(dir: FileSystemDirectoryHandle, prefix: string) {
      for await (const [name, handle] of (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
        if (handle.kind === 'directory') await walk(handle as FileSystemDirectoryHandle, `${prefix}${name}/`)
        else found.push(`${prefix}${name}`)
      }
    }
    const root = await navigator.storage.getDirectory()
    try {
      await walk(await root.getDirectoryHandle('ebooks'), 'ebooks/')
    } catch {
      // None yet.
    }
    return found
  })
}

async function readStoredManifest(page: Page, indexPath: string) {
  return page.evaluate(async (path) => {
    const parts = path.split('/').filter(Boolean)
    let dir = await navigator.storage.getDirectory()
    for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part)
    const file = await (await dir.getFileHandle(parts.at(-1)!)).getFile()
    return JSON.parse(await file.text()) as { manifest: { format: string; pageCount: number; pages: Array<{ width?: number; height?: number }> } }
  }, indexPath)
}

async function openImageSetPicker(page: Page, entry: LibraryEntry, files: { name: string; mimeType: string; buffer: Buffer }[], replacing = false) {
  if (!replacing) await openBook(page, entry)
  await openOptions(page)
  await page.getByTestId(replacing ? 'bookOptions.replaceImageSet' : 'bookOptions.addImageSet').setInputFiles(files)
  await expect(page.getByTestId('comicImageSet')).toBeVisible()
  await expect(page.getByTestId('image-set-order')).toBeVisible()
}

const orderNames = async (page: Page) => page.locator('[data-testid="image-set-order"] .image-set-order__name').allTextContents()

async function linkImageSet(page: Page, entry: LibraryEntry, files: { name: string; mimeType: string; buffer: Buffer }[]) {
  await openImageSetPicker(page, entry, files)
  await page.getByTestId('comicImageSet.confirm').click()
  await expect(page.getByTestId('book.ebook')).toContainText(en.bookEbook.imagesLine, { timeout: 25_000 })
  await expect(page.getByTestId('book.ebookReadiness')).toHaveText(en.comics.readiness.ready, { timeout: 25_000 })
}

test('links a CBZ, reads it, resumes the exact place and layout offline, syncs progress, finishes and cleans up', async ({ page, baseURL }) => {
  const requests: string[] = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/_nuxt/comic-') || path.startsWith('/pdfjs/')) requests.push(path)
  })
  const network = await keepShell(page, baseURL!)
  const member = await signedIn(page)
  const entry = await shelveReading(member, 'CBZ Flow', 3)
  await openBook(page, entry)
  await expect(page.getByTestId('book.ebook')).toHaveCount(0)
  // No comic asset is requested before a comic is picked or opened.
  expect(requests).toEqual([])

  await linkCbz(page, entry, 'flow.cbz', threePageCbz())
  expect((await comicRecords(page)).filter((record) => record.state === 'linked')).toHaveLength(1)
  expect((await localFiles(page)).some((path) => path.includes('/comics/objects/'))).toBe(true)
  // The CBZ group loaded lazily; no PDF.js assets for a CBZ-only member.
  expect(requests.some((path) => path.includes('/_nuxt/comic-cbz'))).toBe(true)
  expect(requests.some((path) => path.startsWith('/pdfjs/') || path.includes('/_nuxt/comic-pdf'))).toBe(false)

  // Read online, rotate (layout), turn to page 2, close: place + layout saved, progress flushes.
  await openComic(page, 3)
  await showControls(page)
  await page.getByTestId('comic.rotate').click()
  await expect(page.getByTestId('comic.reader')).toHaveAttribute('data-rotation', '90')
  await page.getByTestId('comic.next').click()
  await expect(page.getByTestId('comic.pageIndicator')).toHaveText('Page 2 of 3')
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null')?.page ?? null, placeKey(member.id, entry.id))).toBe(1)
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null')?.layout?.rotation ?? null, placeKey(member.id, entry.id))).toBe(90)
  await closeComic(page)
  await expect(page.getByTestId('book.ebook')).toContainText(en.bookEbook.cbzLine)
  await expect.poll(async () => (await recordShell(member.email, 'CBZ Flow'))[0]?.progress_page ?? null).toBe(2)

  // Offline: reload from the kept shell, reopen at the exact place with its rotation, turn to the end.
  await goto(page, '/')
  await expect(page.getByTestId('home.entryTitle')).toContainText(entry.book.title)
  await openBook(page, entry)
  await network.goOffline()
  await page.reload()
  await expect(page.getByTestId('book.title')).toContainText(entry.book.title)
  await untilStill(page)
  await expect(page.getByTestId('book.ebook')).toContainText(en.bookEbook.cbzLine)
  await page.getByTestId('book.read').click()
  await expect(page.getByTestId('comic.reader')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('comic.pageIndicator')).toHaveText('Page 2 of 3', { timeout: 20_000 })
  await expect(page.getByTestId('comic.reader')).toHaveAttribute('data-rotation', '90')
  await showControls(page)
  await page.getByTestId('comic.next').click()
  await expect(page.getByTestId('comic.pageIndicator')).toHaveText('Page 3 of 3')
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null')?.page ?? null, placeKey(member.id, entry.id))).toBe(2)
  await closeComic(page)
  await expect.poll(async () => (await recordShell(member.email, 'CBZ Flow'))[0]?.progress_page ?? null).toBe(2)

  // Back online: ordinary Library progress syncs; Finish stays explicit on the Book.
  await network.goOnline()
  await expect.poll(async () => (await recordShell(member.email, 'CBZ Flow'))[0]?.progress_page ?? null, { timeout: 15_000 }).toBe(3)
  await page.getByTestId('book.updateProgress').click()
  await expect(page.getByTestId('progress.sheetTitle')).toBeVisible()
  await page.getByTestId('progress.finish').click()
  await expect(page.getByTestId('finish')).toBeVisible()
  await page.getByTestId('finish.submit').click()
  await expect(page.getByTestId('finish')).toBeHidden()
  await expect(page.getByTestId('book.status')).toHaveText(en.status.finished)
  await expect.poll(async () => (await recordShell(member.email, 'CBZ Flow'))[0]?.outcome ?? null).toBe('finished')

  // Cleanup: Unlink removes the local comic record and copy.
  await openOptions(page)
  await page.getByTestId('bookOptions.unlinkEbook').click()
  await expect(page.getByTestId('unlinkEbook')).toBeVisible()
  await page.getByTestId('unlinkEbook.confirm').click()
  await expect(page.getByTestId('book.ebook')).toHaveCount(0)
  await expect.poll(async () => (await comicRecords(page)).length).toBe(0)
  await expect.poll(async () => (await localFiles(page)).some((path) => path.includes('/comics/'))).toBe(false)
})

test('links loose images with explicit order correction, reads, resumes offline, syncs progress, finishes and cleans up', async ({ page, baseURL }) => {
  const requests: string[] = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/_nuxt/comic-') || path.startsWith('/pdfjs/')) requests.push(path)
  })
  const network = await keepShell(page, baseURL!)
  const member = await signedIn(page)
  const entry = await shelveReading(member, 'Images Flow', 3)
  await openBook(page, entry)
  await expect(page.getByTestId('book.ebook')).toHaveCount(0)
  expect(requests).toEqual([])

  const tall = imageFixture('tall-strip.png')
  const wide = imageFixture('wide-page.png')
  const tiny = rasterFixture('tiny.png')
  const dimensions = [pngSize(tiny), pngSize(wide), pngSize(tall)]
  // Picked out of natural order; the sheet previews natural order first.
  await openImageSetPicker(page, entry, [
    image('03-tiny.png', tiny),
    image('01-tall.png', tall),
    image('02-wide.png', wide),
  ])
  expect(await orderNames(page)).toEqual(['01-tall.png', '02-wide.png', '03-tiny.png'])
  await expect(page.getByTestId('image-set-order').locator('img')).toHaveCount(3)
  await page.locator('[data-testid="image-set-order"] [data-action="reverse"]').click()
  expect(await orderNames(page)).toEqual(['03-tiny.png', '02-wide.png', '01-tall.png'])
  // Move page 2 up once (still a correction), then back down so the reversed order is committed.
  const orderList = page.locator('[data-testid="image-set-order"] .image-set-order__item')
  await orderList.nth(1).locator('button[data-move="up"]').click()
  expect(await orderNames(page)).toEqual(['02-wide.png', '03-tiny.png', '01-tall.png'])
  await orderList.nth(0).locator('button[data-move="down"]').click()
  expect(await orderNames(page)).toEqual(['03-tiny.png', '02-wide.png', '01-tall.png'])
  await page.getByTestId('comicImageSet.confirm').click()
  await expect(page.getByTestId('book.ebook')).toContainText(en.bookEbook.imagesLine, { timeout: 25_000 })
  await expect(page.getByTestId('book.ebookReadiness')).toHaveText(en.comics.readiness.ready, { timeout: 25_000 })
  expect(requests.some((path) => path.includes('/_nuxt/comic-images'))).toBe(true)
  expect(requests.some((path) => path.startsWith('/pdfjs/') || path.includes('/_nuxt/comic-pdf'))).toBe(false)

  // Stored manifest keeps the corrected explicit order (widths of page 1..3 = tiny, wide, tall).
  const records = await comicRecords(page)
  const linked = records.find((record) => record.state === 'linked')!
  expect(String(linked.format)).toBe('images')
  const stored = await readStoredManifest(page, String(linked.indexPath))
  expect(stored.manifest.format).toBe('images')
  expect(stored.manifest.pageCount).toBe(3)
  expect(stored.manifest.pages.map((page) => page.width)).toEqual([dimensions[0]!.width, dimensions[1]!.width, dimensions[2]!.width])
  expect((await localFiles(page)).some((path) => path.includes('/comics/objects/'))).toBe(true)

  await openOptions(page)
  await expect(page.getByTestId('bookOptions.prepareOffline')).toBeVisible()
  await page.getByTestId('bookOptions.prepareOffline').click()
  await expect(page.getByTestId('bookOptions.prepareOffline')).toContainText(en.bookOptions.prepareOffline)
  await page.getByTestId('bookOptions.cancel').click()
  await expect(page.getByTestId('bookOptions')).toBeHidden()

  await openComic(page, 3)
  await showControls(page)
  await page.getByTestId('comic.next').click()
  await expect(page.getByTestId('comic.pageIndicator')).toHaveText('Page 2 of 3')
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null')?.page ?? null, placeKey(member.id, entry.id))).toBe(1)
  await closeComic(page)
  await expect.poll(async () => (await recordShell(member.email, 'Images Flow'))[0]?.progress_page ?? null).toBe(2)

  await goto(page, '/')
  await expect(page.getByTestId('home.entryTitle')).toContainText(entry.book.title)
  await openBook(page, entry)
  await network.goOffline()
  await page.reload()
  await expect(page.getByTestId('book.title')).toContainText(entry.book.title)
  await untilStill(page)
  await expect(page.getByTestId('book.ebook')).toContainText(en.bookEbook.imagesLine)
  await page.getByTestId('book.read').click()
  await expect(page.getByTestId('comic.reader')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('comic.pageIndicator')).toHaveText('Page 2 of 3', { timeout: 20_000 })
  await showControls(page)
  await page.getByTestId('comic.next').click()
  await expect(page.getByTestId('comic.pageIndicator')).toHaveText('Page 3 of 3')
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null')?.page ?? null, placeKey(member.id, entry.id))).toBe(2)
  await closeComic(page)

  await network.goOnline()
  await expect.poll(async () => (await recordShell(member.email, 'Images Flow'))[0]?.progress_page ?? null, { timeout: 15_000 }).toBe(3)
  await page.getByTestId('book.updateProgress').click()
  await expect(page.getByTestId('progress.sheetTitle')).toBeVisible()
  await page.getByTestId('progress.finish').click()
  await expect(page.getByTestId('finish')).toBeVisible()
  await page.getByTestId('finish.submit').click()
  await expect(page.getByTestId('finish')).toBeHidden()
  await expect(page.getByTestId('book.status')).toHaveText(en.status.finished)

  await openOptions(page)
  await page.getByTestId('bookOptions.unlinkEbook').click()
  await expect(page.getByTestId('unlinkEbook')).toBeVisible()
  await page.getByTestId('unlinkEbook.confirm').click()
  await expect(page.getByTestId('book.ebook')).toHaveCount(0)
  await expect.poll(async () => (await comicRecords(page)).length).toBe(0)
  await expect.poll(async () => (await localFiles(page)).some((path) => path.includes('/comics/'))).toBe(false)
})

test('CBZ refusals: a failed replacement keeps the old copy, and an unsupported CBZ is refused safely', async ({ page }) => {
  const member = await signedIn(page)
  const entry = await shelveReading(member, 'CBZ Replace', 3)
  await linkCbz(page, entry, 'old.cbz', threePageCbz())
  const before = await comicRecords(page)
  const linked = before.find((record) => record.state === 'linked')!
  const oldPath = String(linked.path)

  await pickFile(page, 'bookOptions.replaceEbook', cbz('broken.cbz', Buffer.from('this is not a zip archive')))
  await expect(page.getByTestId('book.ebookError')).toBeVisible()
  await expect(page.getByTestId('book.ebookError')).toHaveText(en.comics.error.corrupt)
  const after = await comicRecords(page)
  expect(after.filter((record) => record.state === 'linked')).toHaveLength(1)
  expect(String(after.find((record) => record.state === 'linked')!.id)).toBe(String(linked.id))
  expect(await localFiles(page)).toContain(oldPath)
  await page.reload()
  await expect(page.getByTestId('book.title')).toContainText(entry.book.title)
  await untilStill(page)
  await expect(page.getByTestId('book.ebook')).toContainText(en.bookEbook.cbzLine)
  await openComic(page, 3)
  await closeComic(page)

  // A ZIP with only an unsupported story image (GIF) is refused with the safe unsupported copy.
  const other = await shelveReading(member, 'CBZ Unsupported', 3)
  await openBook(page, other)
  await pickFile(page, 'bookOptions.addEbook', cbz('unsupported.cbz', cbzFixture([{ name: 'page.gif', data: rasterFixture('gif.gif') }])))
  await expect(page.getByTestId('book.ebookError')).toBeVisible()
  await expect(page.getByTestId('book.ebookError')).toHaveText(en.comics.error.unsupported)
  expect((await comicRecords(page)).filter((record) => record.entryId === other.id)).toHaveLength(0)
})

test('image-set refusals: failed replacement keeps the old copy; over-limit strip and unsupported image are refused safely', async ({ page }) => {
  const member = await signedIn(page)
  const entry = await shelveReading(member, 'Images Replace', 3)
  const tiny = rasterFixture('tiny.png')
  const wide = imageFixture('wide-page.png')
  const tall = imageFixture('tall-strip.png')
  await linkImageSet(page, entry, [image('01-tiny.png', tiny), image('02-wide.png', wide), image('03-tall.png', tall)])
  await openOptions(page)
  await expect(page.getByTestId('bookOptions.prepareOffline')).toBeVisible()
  await page.getByTestId('bookOptions.prepareOffline').click()
  await expect(page.getByTestId('bookOptions.prepareOffline')).toContainText(en.bookOptions.prepareOffline)
  await page.getByTestId('bookOptions.cancel').click()
  await expect(page.getByTestId('bookOptions')).toBeHidden()
  const linked = (await comicRecords(page)).find((record) => record.state === 'linked')!
  const oldPath = String(linked.path)

  await openImageSetPicker(page, entry, [image('too-tall.png', imageFixture('strip-too-tall.png'))], true)
  await page.getByTestId('comicImageSet.confirm').click()
  await expect(page.getByTestId('order-notice')).toHaveText(en.comics.imageSet.error.stripTooLarge, { timeout: 20_000 })
  const after = await comicRecords(page)
  expect(after.filter((record) => record.state === 'linked')).toHaveLength(1)
  expect(String(after.find((record) => record.state === 'linked')!.id)).toBe(String(linked.id))
  expect(await localFiles(page)).toContain(oldPath)

  // Unsupported story image (GIF) refused with the image-set notice; the old copy stays linked.
  await page.getByTestId('comicImageSet.cancel').click()
  await expect(page.getByTestId('comicImageSet')).toBeHidden()
  await openOptions(page)
  await page.getByTestId('bookOptions.replaceImageSet').setInputFiles(image('page.gif', rasterFixture('gif.gif'), 'image/gif'))
  await expect(page.getByTestId('comicImageSet')).toBeVisible()
  await page.getByTestId('comicImageSet.confirm').click()
  await expect(page.getByTestId('order-notice')).toHaveText(en.comics.imageSet.error.unsupported, { timeout: 20_000 })
  await page.getByTestId('comicImageSet.cancel').click()
  expect((await comicRecords(page)).filter((record) => record.state === 'linked')).toHaveLength(1)
  expect(await localFiles(page)).toContain(oldPath)

  // The old image set still opens and reads after the failed replacements.
  await page.reload()
  await expect(page.getByTestId('book.title')).toContainText(entry.book.title)
  await untilStill(page)
  await expect(page.getByTestId('book.ebook')).toContainText(en.bookEbook.imagesLine)
  await openComic(page, 3)
  // Vertical mode works for loose images too; switch back to paged before closing.
  await showControls(page)
  await page.getByTestId('comic.modeVertical').click()
  await expect(page.getByTestId('comic.reader')).toHaveAttribute('data-mode', 'vertical')
  await page.getByTestId('comic.modePaged').click()
  await expect(page.getByTestId('comic.reader')).toHaveAttribute('data-mode', 'paged')
  await closeComic(page)
})

test('replacing a linked CBZ asks Replace/Keep, swaps the copy on Replace and opens the new copy at page 1', async ({ page }) => {
  const member = await signedIn(page)
  const entry = await shelveReading(member, 'CBZ Swap', 3)
  await linkCbz(page, entry, 'old.cbz', threePageCbz())
  const old = (await comicRecords(page)).find((record) => record.state === 'linked')!
  const oldPath = String(old.path)
  await openComic(page, 3)
  await showControls(page)
  await page.getByTestId('comic.next').click()
  await expect(page.getByTestId('comic.pageIndicator')).toHaveText('Page 2 of 3')
  await closeComic(page)
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null')?.page ?? null, placeKey(member.id, entry.id))).toBe(1)

  await pickFile(page, 'bookOptions.replaceEbook', cbz('new.cbz', twoPageCbz()))
  await expect(page.getByTestId('ebookCopy')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('ebookCopy.current')).toHaveText(en.ebooks.cbzName)
  await expect(page.getByTestId('ebookCopy.file')).toHaveText(en.ebooks.cbzName)
  await page.getByTestId('ebookCopy.replace').click()
  await expect(page.getByTestId('ebookCopy')).toBeHidden()
  await expect(page.getByTestId('book.ebook')).toContainText(en.bookEbook.cbzLine, { timeout: 20_000 })
  await expect(page.getByTestId('book.ebookReadiness')).toHaveText(en.comics.readiness.ready, { timeout: 20_000 })
  await expect(page.getByTestId('book.ebookApprox')).toBeVisible()
  await expect.poll(async () => (await comicRecords(page)).filter((record) => record.state === 'linked').length).toBe(1)
  const swapped = (await comicRecords(page)).find((record) => record.state === 'linked')!
  expect(String(swapped.id)).not.toBe(String(old.id))
  expect(Number(swapped.pageCount)).toBe(2)
  expect(String(swapped.path)).not.toBe(oldPath)
  await expect.poll(async () => (await localFiles(page)).includes(oldPath), { timeout: 10_000 }).toBe(false)

  // The saved exact place belonged to the old copy identity; the new copy starts at page 1.
  await openComic(page, 2)
  await closeComic(page)
})

test('replacing a linked image set asks Replace/Keep after order confirm, swaps the copy and removes the old one', async ({ page }) => {
  const member = await signedIn(page)
  const entry = await shelveReading(member, 'Images Swap', 3)
  const tiny = rasterFixture('tiny.png')
  const wide = imageFixture('wide-page.png')
  const tall = imageFixture('tall-strip.png')
  await linkImageSet(page, entry, [image('01-tiny.png', tiny), image('02-wide.png', wide), image('03-tall.png', tall)])
  const old = (await comicRecords(page)).find((record) => record.state === 'linked')!
  const oldPath = String(old.path)
  await openImageSetPicker(page, entry, [image('new-b.webp', rasterFixture('tiny.webp'), 'image/webp'), image('new-a.png', tiny)], true)
  expect(await orderNames(page)).toEqual(['new-a.png', 'new-b.webp'])
  await page.getByTestId('comicImageSet.confirm').click()
  await expect(page.getByTestId('ebookCopy')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('ebookCopy.current')).toHaveText(en.ebooks.imagesName)
  await expect(page.getByTestId('ebookCopy.file')).toHaveText(en.ebooks.imagesName)
  await page.getByTestId('ebookCopy.replace').click()
  await expect(page.getByTestId('ebookCopy')).toBeHidden()
  await expect(page.getByTestId('book.ebook')).toContainText(en.bookEbook.imagesLine, { timeout: 20_000 })
  await expect.poll(async () => (await comicRecords(page)).filter((record) => record.state === 'linked').length).toBe(1)
  const swapped = (await comicRecords(page)).find((record) => record.state === 'linked')!
  expect(String(swapped.id)).not.toBe(String(old.id))
  expect(Number(swapped.pageCount)).toBe(2)
  await expect.poll(async () => (await localFiles(page)).includes(oldPath), { timeout: 10_000 }).toBe(false)
  await openComic(page, 2)
  await closeComic(page)
})

test('a comic whose file page count differs from the Library count shows approximate progress and offers an explicit jump', async ({ page }) => {
  const member = await signedIn(page)
  const entry = await shelveReading(member, 'CBZ Approx', 6, 4)
  // The entry was added through the API and its progress was written by SQL after that: reload so the
  // app reads the Library lists with that progress (the initial Home load may hold the entry without it).
  await page.reload()
  await expect(page.getByTestId('home.title')).toBeVisible()
  await expect(page.getByTestId('home.entryTitle')).toContainText(entry.book.title)
  await openBook(page, entry)
  await expect(page.getByTestId('book.progressText')).toContainText('p. 4 of 6')
  await pickFile(page, 'bookOptions.addEbook', cbz('approx.cbz', threePageCbz()))
  await expect(page.getByTestId('book.ebook')).toContainText(en.bookEbook.cbzLine, { timeout: 20_000 })
  await expect(page.getByTestId('book.ebookApprox')).toBeVisible()
  await expect(page.getByTestId('book.ebookApprox')).toContainText('3')
  await expect(page.getByTestId('book.ebookApprox')).toContainText('6')

  await page.getByTestId('book.read').click()
  await expect(page.getByTestId('book.approxResume')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('book.approxText')).toContainText('page 2 of 3')
  await expect(page.getByTestId('comic.reader')).toHaveCount(0)
  // Start from page 1 is the other explicit choice; here jump to the clearly marked approximate page.
  await page.getByTestId('book.approxJump').click()
  await expect(page.getByTestId('comic.reader')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('comic.pageIndicator')).toHaveText('Page 2 of 3', { timeout: 20_000 })
  await closeComic(page)
  await page.waitForTimeout(500)
  // Opening + approximate jump writes no Library progress: the saved page stays where it was.
  expect((await recordShell(member.email, 'CBZ Approx'))[0]?.progress_page ?? null).toBe(4)
})

test('system Back after a reload closes the reopened comic controls, then the reader (no stale layer marker)', async ({ page }) => {
  const member = await signedIn(page)
  const entry = await shelveReading(member, 'CBZ Back', 3)
  await linkCbz(page, entry, 'back.cbz', threePageCbz())
  const layers = () => page.evaluate(() => (history.state as { uiLayer?: number } | null)?.uiLayer ?? 0)
  await openComic(page, 3)
  await showControls(page)
  await expect.poll(layers).toBe(1)

  // Reload with the reader layer current, then reopen: startup normalization drops the stale marker.
  await page.reload()
  await expect(page.getByTestId('book.title')).toContainText(entry.book.title)
  await untilStill(page)
  await expect(page.getByTestId('book.ebook')).toContainText(en.bookEbook.cbzLine, { timeout: 20_000 })
  await expect.poll(layers).toBe(0)

  await openComic(page, 3)
  await showControls(page)
  await expect.poll(layers).toBe(1)
  // Back closes the controls panel first, keeping the reader and its layer; the next Back closes the reader.
  await page.goBack()
  await expect(page.getByTestId('comic.controlsPanel')).toBeHidden()
  await expect(page.getByTestId('comic.reader')).toBeVisible()
  await page.goBack()
  await expect(page.getByTestId('comic.reader')).toHaveCount(0)
  await expect(page.getByTestId('book.read')).toBeVisible()
  await untilStill(page)
  await expect.poll(layers).toBe(0)
})
