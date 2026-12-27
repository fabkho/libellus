import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, type Page } from '@playwright/test'
import en from '../i18n/locales/en.json' with { type: 'json' }
import type { BookSnapshot } from '../app/data/books'
import { createLibrary, type LibraryEntry } from '../app/data/library'
import { addDays, isoDay } from '../app/utils/dates'
import type { TestMember } from '../tests/support/member'
import { runTitle, sql, TEST_PUBLISHER, uniqueAppleId } from '../tests/support/stack'
import { goto, untilStill } from './support'

export type LocalFileInput = { name: string; mimeType: string; buffer: Buffer }

const PDF_FIXTURES = new URL('../packages/reader-engine/fixtures/pdf/', import.meta.url)
const RASTER_FIXTURES = new URL('../packages/reader-engine/fixtures/raster/', import.meta.url)
const IMAGE_FIXTURES = new URL('../packages/reader-engine/fixtures/images/', import.meta.url)

export const pdfFixture = (name: string) => readFileSync(fileURLToPath(new URL(name, PDF_FIXTURES)))
export const rasterFixture = (name: string) => readFileSync(fileURLToPath(new URL(name, RASTER_FIXTURES)))
export const imageFixture = (name: string) => readFileSync(fileURLToPath(new URL(name, IMAGE_FIXTURES)))
export const pdf = (name: string, bytes: Buffer): LocalFileInput => ({ name, mimeType: 'application/pdf', buffer: bytes })
export const cbz = (name: string, bytes: Buffer): LocalFileInput => ({ name, mimeType: 'application/vnd.comicbook+zip', buffer: bytes })
export const image = (name: string, bytes: Buffer, mimeType = 'image/png'): LocalFileInput => ({ name, mimeType, buffer: bytes })

export function crc32(bytes: Buffer | Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let k = 0; k < 8; k += 1) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1
  }
  return (crc ^ 0xffffffff) >>> 0
}

/** A minimal stored (unencrypted) ZIP archive, like CBZ fixtures in the package tests. */
export function zipStored(entries: readonly { name: string; data: Buffer }[]): Buffer {
  const local: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.name)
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

export function threePageCbz(): Buffer {
  return zipStored([
    { name: 'pages/01.png', data: rasterFixture('tiny.png') },
    { name: 'pages/02.png', data: imageFixture('wide-page.png') },
    { name: 'pages/03.webp', data: rasterFixture('tiny.webp') },
    { name: 'notes.txt', data: Buffer.from('ignored sidecar\n') },
  ])
}

export function bookSnapshot(title: string, pageCount: number | null): BookSnapshot {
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

export async function shelveReading(member: TestMember, title: string, pageCount: number, progressPage: number | null = null): Promise<LibraryEntry> {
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

export async function openBook(page: Page, entry: LibraryEntry) {
  await goto(page, `/book/${entry.book.id}`)
  await expect(page.getByTestId('book.title')).toContainText(entry.book.title)
  await untilStill(page)
}

export async function openOptions(page: Page) {
  await untilStill(page)
  await page.getByTestId('book.options').click()
  await expect(page.getByTestId('bookOptions')).toBeVisible()
}

export async function pickFile(page: Page, testId: string, file: LocalFileInput) {
  await openOptions(page)
  await page.getByTestId(testId).setInputFiles(file)
  await untilStill(page)
}

export async function openImageSetPicker(page: Page, entry: LibraryEntry, files: LocalFileInput[], replacing = false) {
  if (!replacing) await openBook(page, entry)
  await openOptions(page)
  await page.getByTestId(replacing ? 'bookOptions.replaceImageSet' : 'bookOptions.addImageSet').setInputFiles(files)
  await expect(page.getByTestId('comicImageSet')).toBeVisible()
  await expect(page.getByTestId('image-set-order')).toBeVisible()
}

export async function openComic(page: Page, pages: number) {
  await page.getByTestId('book.read').click()
  await expect(page.getByTestId('comic.reader')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('comic.pageIndicator')).toHaveText(`Page 1 of ${pages}`, { timeout: 20_000 })
  await expect(page.locator('[data-testid="comic.pageCanvas"], [data-testid="comic.pageImage"]').first()).toBeVisible({ timeout: 20_000 })
}

export async function showControls(page: Page) {
  const panel = page.getByTestId('comic.controlsPanel')
  if (!(await panel.isVisible().catch(() => false))) await page.getByTestId('comic.controls').click()
  await expect(panel).toBeVisible()
}

export async function closeComic(page: Page) {
  await page.getByTestId('comic.close').click()
  await expect(page.getByTestId('comic.reader')).toHaveCount(0)
}

export const recordShell = (email: string, title: string) =>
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

export const progressReceipts = async (memberId: string) =>
  (await sql<{ count: number }>(
    `select count(*)::int as count from public.synced_writes where member_id = $1 and action = 'update_progress'`,
    [memberId],
  ))[0]!.count

export const placeKey = (memberId: string, entryId: string) => `libellus.comic.place.${memberId}.${entryId}`

/** The member's queued outbox line in the device database (`libellus`, store `outbox`). */
export async function outboxFor(page: Page, memberId: string) {
  return page.evaluate(async (id) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('libellus')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      const record = await new Promise<{ items?: Array<{ id: string; action: string; args?: Record<string, unknown> }> } | undefined>((resolve, reject) => {
        const request = db.transaction('outbox', 'readonly').objectStore('outbox').get(id)
        request.onsuccess = () => resolve(request.result as { items?: Array<{ id: string; action: string; args?: Record<string, unknown> }> } | undefined)
        request.onerror = () => reject(request.error)
      })
      return record?.items ?? []
    } finally {
      db.close()
    }
  }, memberId)
}

export const localPlace = (page: Page, key: string) =>
  page.evaluate((storageKey) => JSON.parse(localStorage.getItem(storageKey) ?? 'null'), key) as Promise<{
    page?: number
    offsetFraction?: number
    layout?: Record<string, unknown>
    copy?: { sha256?: string; size?: number; orderVersion?: number }
  } | null>

/** The comic records in the device's IDB `ebooks` store (not the EPUB partition). */
export async function comicRecords(page: Page) {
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
export async function localFiles(page: Page): Promise<string[]> {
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

export async function clearComicCaches(page: Page) {
  // Opening a Book schedules its lazy comic group warm on idle (`onIdle(..., { timeout: 1500 })`),
  // and linking a format warms it at once. Let the 1.5 s idle callback and any warm it starts settle
  // before deleting, so a late warm cannot reopen an empty cache after the clear; then require every
  // `libellus-comic-*` cache to stay gone for a quiet period, clearing again if one appears.
  await page.waitForTimeout(2_000)
  const remaining = () =>
    page.evaluate(async () => (await caches.keys()).filter((name) => name.startsWith('libellus-comic-')))
  const deleteAll = () =>
    page.evaluate(async () => {
      for (const name of await caches.keys()) if (name.startsWith('libellus-comic-')) await caches.delete(name)
    })
  const deadline = Date.now() + 10_000
  let quietSince: number | null = null
  for (;;) {
    const left = await remaining()
    if (left.length === 0) {
      quietSince ??= Date.now()
      if (Date.now() - quietSince >= 1_000) return
    } else {
      quietSince = null
      await deleteAll()
    }
    if (Date.now() > deadline) throw new Error(`comic caches did not stay empty: ${(await remaining()).join(', ')}`)
    await page.waitForTimeout(100)
  }
}

export async function finishExplicitly(page: Page) {
  await page.getByTestId('book.updateProgress').click()
  await expect(page.getByTestId('progress.sheetTitle')).toBeVisible()
  await page.getByTestId('progress.finish').click()
  await expect(page.getByTestId('finish')).toBeVisible()
  await page.getByTestId('finish.submit').click()
  await expect(page.getByTestId('finish')).toBeHidden()
  await expect(page.getByTestId('book.status')).toHaveText(en.status.finished)
}

/** Unlink the linked comic and wait until its local record and OPFS bytes are gone. */
export async function unlinkComic(page: Page) {
  await openOptions(page)
  await page.getByTestId('bookOptions.unlinkEbook').click()
  await expect(page.getByTestId('unlinkEbook')).toBeVisible()
  await page.getByTestId('unlinkEbook.confirm').click()
  await expect(page.getByTestId('book.ebook')).toHaveCount(0)
  await expect.poll(async () => (await comicRecords(page)).length).toBe(0)
  await expect.poll(async () => (await localFiles(page)).some((path) => path.includes('/comics/'))).toBe(false)
}

/** The build's comic manifest, parsed from the real service worker of the static build under test. */
export function builtComicManifest(swUrl: URL = new URL('../.output-e2e/public/sw.js', import.meta.url)) {
  const sw = readFileSync(fileURLToPath(swUrl), 'utf8')
  const match = /`(\{"version":1,"buildId":.*?\})`/.exec(sw)
  if (!match) throw new Error('No comic manifest in the built sw.js')
  return JSON.parse(match[1]!) as {
    version: number
    buildId: string
    groups: Record<string, { id: string; revision: string; cacheName: string; files: string[]; bytes: number }>
  }
}

/** The member's comic caches: cache name -> sorted same-origin path list. */
export async function comicCacheState(page: Page) {
  return page.evaluate(async () => {
    const out: Record<string, string[]> = {}
    for (const name of await caches.keys()) {
      if (!name.startsWith('libellus-comic-')) continue
      const cache = await caches.open(name)
      out[name] = (await cache.keys()).map((key) => new URL(key.url).pathname).sort()
    }
    return out
  })
}

/** Delete specific cached responses from the comic cache that holds them. */
export async function deleteComicCacheEntries(page: Page, paths: string[]) {
  await page.evaluate(async (wanted) => {
    const set = new Set(wanted)
    for (const name of await caches.keys()) {
      if (!name.startsWith('libellus-comic-')) continue
      const cache = await caches.open(name)
      for (const key of await cache.keys()) {
        if (set.has(new URL(key.url).pathname)) await cache.delete(key)
      }
    }
  }, paths)
}
