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
import { openReader, shelve, withEbook } from './readerSupport'
import { goto, recordedApple, signedIn, slideToFinish, untilStill } from './support'

const defined = <T>(value: T | null | undefined, what = 'expected a value'): T => {
  if (value == null) throw new Error(what)
  return value
}

/**
 * Manga V1 PDF critical path (I1): real static build, real PDF.js worker/assets, D1 comic store in
 * device origin private file system and real local stack. Member links a PDF from Book picker, reads
 * in comic surface, resumes exact local place offline, saves ordinary Library progress that syncs
 * online, finishes explicitly, removes copy; failed replacement leaves old copy. Also no-progress gates
 * (restore, jump, zoom, rotation, backwards), one-page path, stale build/cold code recovery, EPUB regression.
 */
test.use({
  browserName: 'chromium',
  launchOptions: { args: ['--disable-features=LocalNetworkAccessChecks'] },
  // The stale-build flow takes the comic chunks away on purpose (the 404 route).
  chunksMayBeMissing: true,
})

test.beforeEach(async ({ page }) => {
  await recordedApple(page)
})

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

const PDF_FIXTURES = new URL('../packages/reader-engine/fixtures/pdf/', import.meta.url)
const pdfFixture = (name: string) => readFileSync(fileURLToPath(new URL(name, PDF_FIXTURES)))
const pdf = (name: string, bytes: Buffer) => ({ name, mimeType: 'application/pdf', buffer: bytes })

/** A valid one-page synthetic PDF, like packages/reader-engine/fixtures/make-pdf-fixtures.py's base. */
function onePagePdf(): Buffer {
  const objects: Buffer[] = []
  const add = (value: Buffer) => {
    objects.push(value)
    return objects.length
  }
  const catalog = add(Buffer.from(''))
  const pages = add(Buffer.from(''))
  const font = add(Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'))
  const resources = Buffer.from(`<< /Font << /F1 ${font} 0 R >> >>`)
  const content = Buffer.from(
    'q 0.96 0.94 0.88 rg 0 0 600 900 re f Q\n' +
      'q 0.8 0.2 0.2 rg 40 40 520 120 re f Q\n' +
      'q 0 0 0 rg BT /F1 24 Tf 60 750 Td (One page PDF) Tj ET Q\n',
  )
  const contents = add(Buffer.concat([Buffer.from(`<< /Length ${content.length} >>\nstream\n`), content, Buffer.from('endstream')]))
  const page = add(Buffer.from(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 600 900] /Resources ${resources} /Contents ${contents} 0 R >>`))
  objects[catalog - 1] = Buffer.from(`<< /Type /Catalog /Pages ${pages} 0 R >>`)
  objects[pages - 1] = Buffer.from(`<< /Type /Pages /Kids [${page} 0 R] /Count 1 >>`)
  const chunks: Buffer[] = [Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n')]
  let offset = defined(chunks[0]).length
  const offsets: number[] = []
  for (let i = 0; i < objects.length; i++) {
    offsets[i] = offset
    const obj = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), defined(objects[i]), Buffer.from('\nendobj\n')])
    chunks.push(obj)
    offset += obj.length
  }
  const xref = offset
  const xrefLines = [`xref`, `0 ${objects.length + 1}`, `0000000000 65535 f `]
  for (let i = 0; i < objects.length; i++) xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n `)
  const tail = `${xrefLines.join('\n')}\ntrailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  chunks.push(Buffer.from(tail))
  return Buffer.concat(chunks)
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
  const entry = defined(added.data)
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

async function linkPdf(page: Page, entry: LibraryEntry, name: string, bytes: Buffer) {
  await openBook(page, entry)
  await expect(page.getByTestId('book.ebook')).toHaveCount(0)
  await pickFile(page, 'bookOptions.addEbook', pdf(name, bytes))
  await expect(page.getByTestId('book.ebook')).toContainText(en.bookEbook.pdfLine, { timeout: 20_000 })
  await expect(page.getByTestId('book.ebookReadiness')).toHaveText(en.comics.readiness.ready, { timeout: 20_000 })
}

async function openComic(page: Page, pages: number) {
  await page.getByTestId('book.read').click()
  await expect(page.getByTestId('comic.reader')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('comic.pageIndicator')).toHaveText(`Page 1 of ${pages}`, { timeout: 20_000 })
  await expect(page.locator('[data-testid="comic.pageCanvas"], [data-testid="comic.pageImage"]').first()).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('comic.preparing')).toHaveCount(0, { timeout: 20_000 })
  await expect(page.getByTestId('book.comicOpening')).toHaveCount(0)
}

async function showChrome(page: Page) {
  if (await page.getByTestId('comic.controls').isVisible().catch(() => false)) return
  const stage = page.locator('[data-testid="comic.stage"], [data-testid="comic.scroller"]').first()
  await expect(stage).toBeVisible()
  await expect(page.locator('[data-testid="comic.pageCanvas"], [data-testid="comic.pageImage"]').first()).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('comic.preparing')).toHaveCount(0, { timeout: 20_000 })
  const box = await stage.boundingBox()
  if (!box) throw new Error('comic stage has no box')
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await expect(page.getByTestId('comic.controls')).toBeVisible()
}

async function showControls(page: Page) {
  const panel = page.getByTestId('comic.controlsPanel')
  if (!(await panel.isVisible().catch(() => false))) {
    await showChrome(page)
    await page.getByTestId('comic.controls').click()
  }
  await expect(panel).toBeVisible()
}

async function closeComic(page: Page) {
  const panel = page.getByTestId('comic.controlsPanel')
  if (await panel.isVisible().catch(() => false)) {
    const cancel = page.getByTestId('comic.controlsPanel.close')
    if (await cancel.isVisible().catch(() => false)) await cancel.click()
    await expect(panel).toBeHidden()
  }
  if (!(await page.getByTestId('comic.close').isVisible().catch(() => false))) await showChrome(page)
  await page.getByTestId('comic.close').click()
  await expect(page.getByTestId('comic.reader')).toHaveCount(0)
}

/** Turn a page from the surface itself: close the controls sheet if open, focus the reader and use its keyboard page turn. */
async function turnPage(page: Page, direction: 'next' | 'prev' = 'next') {
  const panel = page.getByTestId('comic.controlsPanel')
  if (await panel.isVisible().catch(() => false)) {
    await page.getByTestId('comic.controlsPanel.close').click()
    await expect(panel).toBeHidden()
  }
  await page.getByTestId('comic.reader').focus()
  await page.keyboard.press(direction === 'next' ? 'PageDown' : 'PageUp')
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
      const records = await new Promise<Record<string, unknown>[]>((resolve, reject) => {
        const request = db.transaction('ebooks', 'readonly').objectStore('ebooks').getAll()
        request.onsuccess = () => resolve(request.result as Record<string, unknown>[])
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

async function clearComicCaches(page: Page) {
  await page.evaluate(async () => {
    for (const name of await caches.keys()) if (name.startsWith('libellus-comic-')) await caches.delete(name)
  })
}

test('links a PDF, reads it, resumes the exact place offline, syncs ordinary progress, finishes explicitly and cleans up', async ({ page, baseURL }) => {
  const network = await keepShell(page, defined(baseURL))
  const member = await signedIn(page)
  const entry = await shelveReading(member, 'PDF Flow', 3)
  await linkPdf(page, entry, 'flow.pdf', pdfFixture('linearized.pdf'))
  expect((await comicRecords(page)).filter((record) => record.state === 'linked')).toHaveLength(1)
  expect((await localFiles(page)).some((path) => path.includes('/comics/objects/'))).toBe(true)

  // Read online, turn to page 2, close: the exact local place is saved and the pending progress flushes.
  await openComic(page, 3)
  await showControls(page)
  await turnPage(page)
  await expect(page.getByTestId('comic.pageIndicator')).toHaveText('Page 2 of 3')
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null')?.page ?? null, placeKey(member.id, entry.id))).toBe(1)
  await closeComic(page)
  await expect(page.getByTestId('book.ebook')).toContainText(en.bookEbook.pdfLine)
  await expect.poll(async () => (await recordShell(member.email, 'PDF Flow'))[0]?.progress_page ?? null).toBe(2)

  // Let Home load the Library on the device (so its snapshot holds the entry for an offline reload), then reopen the Book.
  await page.getByTestId('book.sheet.close').click()
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await goto(page, '/')
  await expect(page.getByTestId('home.entryTitle')).toContainText(entry.book.title)
  await openBook(page, entry)

  // Offline: reload the book from the kept shell, reopen from the exact local place, turn to the end,
  // close: no network is needed and the progress waits for the outbox.
  await network.goOffline()
  await page.reload()
  await expect(page.getByTestId('book.title')).toContainText(entry.book.title)
  await untilStill(page)
  await expect(page.getByTestId('book.ebook')).toContainText(en.bookEbook.pdfLine)
  await page.getByTestId('book.read').click()
  await expect(page.getByTestId('comic.reader')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('comic.pageIndicator')).toHaveText('Page 2 of 3', { timeout: 20_000 })
  await showControls(page)
  await turnPage(page)
  await expect(page.getByTestId('comic.pageIndicator')).toHaveText('Page 3 of 3')
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null')?.page ?? null, placeKey(member.id, entry.id))).toBe(2)
  await closeComic(page)
  await expect.poll(async () => (await recordShell(member.email, 'PDF Flow'))[0]?.progress_page ?? null).toBe(2)

  // Back online: the ordinary Library progress syncs; then Finish is explicit on the Book.
  await network.goOnline()
  await expect.poll(async () => (await recordShell(member.email, 'PDF Flow'))[0]?.progress_page ?? null, { timeout: 15_000 }).toBe(3)
  await page.getByTestId('book.updateProgress').click()
  await expect(page.getByTestId('progress.sheetTitle')).toBeVisible()
  await page.getByTestId('progress.finish').click()
  await expect(page.getByTestId('finish')).toBeVisible()
  await slideToFinish(page)
  await expect(page.getByTestId('finish')).toBeHidden()
  await expect(page.getByTestId('book.status')).toHaveText(en.status.finished)
  await expect.poll(async () => (await recordShell(member.email, 'PDF Flow'))[0]?.outcome ?? null).toBe('finished')

  // Cleanup: Unlink removes the local comic record and copy.
  await openOptions(page)
  await page.getByTestId('bookOptions.unlinkEbook').click()
  await expect(page.getByTestId('unlinkEbook')).toBeVisible()
  await page.getByTestId('unlinkEbook.confirm').click()
  await expect(page.getByTestId('book.ebook')).toHaveCount(0)
  await expect.poll(async () => (await comicRecords(page)).length).toBe(0)
  await expect.poll(async () => (await localFiles(page)).some((path) => path.includes('/comics/'))).toBe(false)
})

test('a failed replacement preserves the old PDF copy and keeps it readable', async ({ page }) => {
  const member = await signedIn(page)
  const entry = await shelveReading(member, 'PDF Replace', 3)
  await linkPdf(page, entry, 'old.pdf', pdfFixture('linearized.pdf'))
  const before = await comicRecords(page)
  const linked = defined(before.find((record) => record.state === 'linked'))
  const oldPath = String(linked.path)
  expect((await localFiles(page)).filter((path) => path.endsWith('/part.bin'))).toHaveLength(1)

  await pickFile(page, 'bookOptions.replaceEbook', pdf('broken.pdf', pdfFixture('corrupt.pdf')))
  await expect(page.getByTestId('book.ebookError')).toBeVisible()
  await expect(page.getByTestId('book.ebookError')).toHaveText(en.comics.error.corrupt)

  // The old record and its bytes are still there, linked, and the old PDF still reads.
  const after = await comicRecords(page)
  expect(after.filter((record) => record.state === 'linked')).toHaveLength(1)
  expect(String(defined(after.find((record) => record.state === 'linked')).id)).toBe(String(linked.id))
  expect(await localFiles(page)).toContain(oldPath)

  await page.reload()
  await expect(page.getByTestId('book.title')).toContainText(entry.book.title)
  await untilStill(page)
  await expect(page.getByTestId('book.ebook')).toContainText(en.bookEbook.pdfLine)
  await openComic(page, 3)
  await expect(page.locator('[data-testid="comic.pageCanvas"], [data-testid="comic.pageImage"]').first()).toBeVisible()
  await closeComic(page)
})

test('restore, jump, zoom, rotation and backwards turns write no Library progress', async ({ page }) => {
  const member = await signedIn(page)
  const entry = await shelveReading(member, 'PDF Still', 3)
  await linkPdf(page, entry, 'still.pdf', pdfFixture('linearized.pdf'))
  const linked = defined((await comicRecords(page)).find((record) => record.state === 'linked'))
  // A saved exact local place makes opening a restore; it must not write Library progress.
  await page.evaluate(
    ([key, place]) => {
      if (!key) throw new Error('expected a storage key')
      localStorage.setItem(key, JSON.stringify(place))
    },
    [
      placeKey(member.id, entry.id),
      {
        version: 1,
        memberId: member.id,
        entryId: entry.id,
        copy: { sha256: linked.hash, size: linked.size, orderVersion: linked.orderVersion },
        page: 1,
        offsetFraction: 0,
        updatedAt: new Date().toISOString(),
      },
    ] as const,
  )
  await page.reload()
  await expect(page.getByTestId('book.title')).toContainText(entry.book.title)
  await untilStill(page)
  await page.getByTestId('book.read').click()
  await expect(page.getByTestId('comic.reader')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByTestId('comic.pageIndicator')).toHaveText('Page 2 of 3', { timeout: 20_000 })

  // Jump forward, zoom, rotate, then go backwards and close. None is deliberate reading progress.
  await showControls(page)
  await page.getByTestId('comic.jump').click()
  await expect(page.getByTestId('comic.controlsPanel')).toBeHidden()
  await expect(page.getByTestId('comic.jumpSheet')).toBeVisible()
  await expect(page.getByTestId('comic.jumpForm')).toBeVisible()
  await expect(page.getByTestId('comic.jumpInput')).not.toBeFocused()
  await page.getByTestId('comic.jumpInput').fill('3')
  await page.getByTestId('comic.jumpGo').click()
  await expect(page.getByTestId('comic.pageIndicator')).toHaveText('Page 3 of 3')
  await showControls(page)
  await page.getByTestId('comic.zoomIn').click()
  await page.getByTestId('comic.rotate').click()
  await turnPage(page, 'prev')
  await expect(page.getByTestId('comic.pageIndicator')).toHaveText('Page 2 of 3')
  await closeComic(page)

  await page.waitForTimeout(500)
  expect((await recordShell(member.email, 'PDF Still'))[0]?.progress_page ?? null).toBeNull()
})

test('the one-page path opens, has no next page, and still finishes explicitly', async ({ page }) => {
  const member = await signedIn(page)
  const entry = await shelveReading(member, 'PDF One Page', 1)
  await linkPdf(page, entry, 'one-page.pdf', onePagePdf())
  await openComic(page, 1)
  await showControls(page)
  await expect(page.getByTestId('comic.fit')).toHaveCount(0)
  await expect(page.getByTestId('comic.previous')).toHaveCount(0)
  await expect(page.getByTestId('comic.next')).toHaveCount(0)
  await expect(page.getByTestId('comic.zoomReset')).toBeDisabled()
  await turnPage(page)
  await expect(page.getByTestId('comic.pageIndicator')).toHaveText('Page 1 of 1')
  await closeComic(page)
  expect((await recordShell(member.email, 'PDF One Page'))[0]?.progress_page ?? null).toBeNull()
  await page.getByTestId('book.updateProgress').click()
  await page.getByTestId('progress.finish').click()
  await expect(page.getByTestId('finish')).toBeVisible()
  await slideToFinish(page)
  await expect(page.getByTestId('finish')).toBeHidden()
  await expect(page.getByTestId('book.status')).toHaveText(en.status.finished)
  await expect.poll(async () => (await recordShell(member.email, 'PDF One Page'))[0]?.outcome ?? null).toBe('finished')
})

test('stale build code and cold code say so safely, then recover without a reload', async ({ page }) => {
  const member = await signedIn(page)
  const entry = await shelveReading(member, 'PDF Recovery', 3)
  await linkPdf(page, entry, 'recover.pdf', pdfFixture('linearized.pdf'))

  // A release pruned this build's comic files: the read says app update needed and never opens a blank reader.
  await clearComicCaches(page)
  await page.route('**/_nuxt/comic-*', (route) => route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' }))
  await page.getByTestId('book.read').click()
  await expect(page.getByTestId('book.comicReadFailed')).toHaveText(en.comics.error.update_required, { timeout: 20_000 })
  await expect(page.getByTestId('comic.reader')).toHaveCount(0)

  // Reachable again: the next tap opens it, nothing kept a failed import for good.
  await page.unroute('**/_nuxt/comic-*')
  await openComic(page, 3)
  await closeComic(page)

  // Cold code: the assets were evicted and the device is offline; the safe cold message shows, not a stall.
  await clearComicCaches(page)
  await page.context().setOffline(true)
  await page.getByTestId('book.read').click()
  await expect(page.getByTestId('book.comicReadFailed')).toHaveText(en.comics.error.cold_offline, { timeout: 20_000 })
  await expect(page.getByTestId('comic.reader')).toHaveCount(0)

  // Online again: the same tap warms the files and opens.
  await page.context().setOffline(false)
  await openComic(page, 3)
  await closeComic(page)
})

test('a comic whose file page count differs from the Library count shows approximate progress and offers an explicit jump', async ({ page }) => {
  const member = await signedIn(page)
  const entry = await shelveReading(member, 'PDF Approx', 6, 4)
  // The entry was added through the API and its progress was written by SQL after that: reload so the
  // app reads the Library lists with that progress (the initial Home load may hold the entry without it).
  await page.reload()
  await expect(page.getByTestId('home.title')).toBeVisible()
  await expect(page.getByTestId('home.entryTitle')).toContainText(entry.book.title)
  await openBook(page, entry)
  await expect(page.getByTestId('book.progressText')).toContainText('p. 4 of 6')
  await pickFile(page, 'bookOptions.addEbook', pdf('approx.pdf', pdfFixture('linearized.pdf')))
  await expect(page.getByTestId('book.ebook')).toContainText(en.bookEbook.pdfLine, { timeout: 20_000 })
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
  expect((await recordShell(member.email, 'PDF Approx'))[0]?.progress_page ?? null).toBe(4)
})

test('Contents, Search and Jump use their own surfaces, and Escape closes Search then chrome then the reader', async ({ page }) => {
  const member = await signedIn(page)
  const entry = await shelveReading(member, 'PDF Surfaces', 3)
  await linkPdf(page, entry, 'surfaces.pdf', pdfFixture('linearized.pdf'))
  await openComic(page, 3)
  await showChrome(page)

  // Contents opens the contents sheet (not the controls sheet or jump) and shows the empty state for a PDF without bookmarks.
  await page.getByTestId('comic.contents').click()
  await expect(page.getByTestId('comic.contentsSheet')).toBeVisible()
  await expect(page.getByTestId('comic.controlsPanel')).toBeHidden()
  await expect(page.getByTestId('comic.jumpSheet')).toBeHidden()
  await expect(page.getByTestId('comic.contentsSheet.none')).toHaveText(en.comics.contents.none)
  await page.getByTestId('comic.contentsSheet.close').click()
  await expect(page.getByTestId('comic.contentsSheet')).toBeHidden()
  await expect(page.getByTestId('comic.controls')).toBeVisible()

  // Search opens the palette, focuses its field (expected for search), finds the PDF text layer, and a hit jumps there.
  await page.getByTestId('comic.search').click()
  await expect(page.getByTestId('comic.searchPalette')).toBeVisible()
  await expect(page.getByTestId('comic.search.query')).toBeFocused()
  await expect(page.getByTestId('comic.controlsPanel')).toBeHidden()
  await expect(page.getByTestId('comic.jumpSheet')).toBeHidden()
  await page.getByTestId('comic.search.query').fill('Fixture')
  await expect(page.getByTestId('comic.search.hit').first()).toBeVisible({ timeout: 10_000 })
  await expect(page.getByTestId('comic.search.count')).toContainText('3')
  const lastHit = page.getByTestId('comic.search.hit').last()
  await expect(lastHit).toContainText('Page 3')
  await lastHit.click()
  await expect(page.getByTestId('comic.searchPalette')).toBeHidden()
  await expect(page.getByTestId('comic.pageIndicator')).toHaveText('Page 3 of 3')

  // Escape closes Search first, keeping the chrome; the next closes the chrome; the last closes the reader.
  await showChrome(page)
  await page.getByTestId('comic.search').click()
  await expect(page.getByTestId('comic.searchPalette')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('comic.searchPalette')).toBeHidden()
  await expect(page.getByTestId('comic.reader')).toBeVisible()
  await expect(page.getByTestId('comic.controls')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('comic.controls')).toBeHidden()
  await expect(page.getByTestId('comic.reader')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('comic.reader')).toHaveCount(0)
  await untilStill(page)
})

test('the PDF room defaults to pure black, switches through Aa swatches, persists across reloads, and leaves prose/app themes untouched', async ({ page }) => {
  const member = await signedIn(page)
  const entry = await shelveReading(member, 'PDF Room', 3)
  await linkPdf(page, entry, 'room.pdf', pdfFixture('linearized.pdf'))
  const appThemeBefore = await page.evaluate(() => ({
    theme: document.documentElement.dataset.theme ?? null,
    stored: localStorage.getItem('libellus-theme'),
  }))
  const room = page.getByTestId('comic.reader')
  const roomBg = () => room.evaluate((el) => getComputedStyle(el).backgroundColor)
  const storedSettings = () => page.evaluate(() => JSON.parse(localStorage.getItem('libellus-reader') ?? 'null') as Record<string, unknown> | null)

  await openComic(page, 3)
  await expect(room).toHaveAttribute('data-room', 'black')
  await expect(room).toHaveAttribute('data-theme', 'dark')
  expect(await roomBg()).toBe('rgb(0, 0, 0)')
  const tags = await page.evaluate(() => [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].map((m) => m.content))
  expect(tags.length).toBeGreaterThan(0)
  expect(tags.every((value) => value.trim().toLowerCase() === '#000')).toBe(true)

  // Aa swatches switch the room live behind the open controls sheet and persist it.
  await showControls(page)
  await expect(page.getByTestId('comic.room')).toBeVisible()
  await expect(page.getByTestId('comic.fit')).toHaveCount(0)
  await expect(page.getByTestId('comic.previous')).toHaveCount(0)
  await expect(page.getByTestId('comic.next')).toHaveCount(0)
  await expect(page.getByTestId('comic.zoomReset')).toBeDisabled()
  await page.getByTestId('comic.zoomIn').click()
  await expect(page.getByTestId('comic.zoomReset')).toBeEnabled()
  await page.getByTestId('comic.zoomReset').click()
  await expect(page.getByTestId('comic.zoomReset')).toBeDisabled()
  await page.getByTestId('comic.room.sepia').click()
  await expect(room).toHaveAttribute('data-room', 'sepia')
  await expect(room).toHaveAttribute('data-theme', 'sepia')
  await expect.poll(roomBg).not.toBe('rgb(0, 0, 0)')
  await expect.poll(async () => (await storedSettings())?.comicTheme ?? null).toBe('sepia')
  await page.getByTestId('comic.controlsPanel.close').click()
  await expect(page.getByTestId('comic.controlsPanel')).toBeHidden()
  await closeComic(page)
  await page.reload()
  await expect(page.getByTestId('book.title')).toContainText(entry.book.title)
  await untilStill(page)
  await expect(page.getByTestId('book.ebook')).toContainText(en.bookEbook.pdfLine)
  await openComic(page, 3)
  await expect(room).toHaveAttribute('data-room', 'sepia')
  await expect(room).toHaveAttribute('data-theme', 'sepia')

  // Light works too and survives a reload; only comicTheme changed, never the prose or app theme.
  await showControls(page)
  await page.getByTestId('comic.room.light').click()
  await expect(room).toHaveAttribute('data-room', 'light')
  await expect(room).toHaveAttribute('data-theme', 'light')
  await expect.poll(async () => (await storedSettings())?.comicTheme ?? null).toBe('light')
  await page.getByTestId('comic.controlsPanel.close').click()
  await expect(page.getByTestId('comic.controlsPanel')).toBeHidden()
  await closeComic(page)
  await page.reload()
  await expect(page.getByTestId('book.title')).toContainText(entry.book.title)
  await untilStill(page)
  await expect(page.getByTestId('book.ebook')).toContainText(en.bookEbook.pdfLine)
  await openComic(page, 3)
  await expect(room).toHaveAttribute('data-room', 'light')
  await expect(room).toHaveAttribute('data-theme', 'light')
  await closeComic(page)
  const settings = await storedSettings()
  expect(settings?.theme).toBe('sepia')
  expect(settings?.comicTheme).toBe('light')
  expect(await page.evaluate(() => ({
    theme: document.documentElement.dataset.theme ?? null,
    stored: localStorage.getItem('libellus-theme'),
  }))).toEqual(appThemeBefore)
  await untilStill(page)
})

test('the screen stays awake while the PDF is open and the Aa Keep the screen on switch controls it', async ({ page }) => {
  const member = await signedIn(page)
  const entry = await shelveReading(member, 'PDF Awake', 3)
  await linkPdf(page, entry, 'awake.pdf', pdfFixture('linearized.pdf'))
  await page.evaluate(() => {
    const state = { requested: 0, released: 0 }
    ;(window as unknown as { __wake: typeof state }).__wake = state
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: {
        request: async () => {
          state.requested += 1
          return {
            release: async () => {
              state.released += 1
            },
          }
        },
      },
    })
  })
  const wake = () => page.evaluate(() => (window as unknown as { __wake: { requested: number; released: number } }).__wake)
  await openComic(page, 3)
  await expect.poll(async () => (await wake()).requested).toBe(1)
  await showControls(page)
  const awake = page.getByTestId('comic.keepAwake')
  await expect(awake).toHaveAttribute('aria-checked', 'true')
  await awake.click()
  await expect(awake).toHaveAttribute('aria-checked', 'false')
  await expect.poll(async () => (await wake()).released).toBeGreaterThanOrEqual(1)
  await awake.click()
  await expect(awake).toHaveAttribute('aria-checked', 'true')
  await expect.poll(async () => (await wake()).requested).toBe(2)
  await closeComic(page)
  await expect.poll(async () => (await wake()).released).toBe(2)
})

test('a delayed wake-lock request resolving after close is released, and returning visible asks again', async ({ page }) => {
  const member = await signedIn(page)
  const entry = await shelveReading(member, 'PDF Wake Race', 3)
  await linkPdf(page, entry, 'wake-race.pdf', pdfFixture('linearized.pdf'))
  await page.evaluate(() => {
    type Pending = (sentinel: { release: () => Promise<void> }) => void
    const state: { requested: number; released: number; resolveNext: Pending | null } = { requested: 0, released: 0, resolveNext: null }
    ;(window as unknown as { __wakeRace: typeof state }).__wakeRace = state
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: {
        request: () => {
          state.requested += 1
          return new Promise<{ release: () => Promise<void> }>((resolve) => {
            state.resolveNext = resolve
          })
        },
      },
    })
  })
  const wake = () => page.evaluate(() => (window as unknown as { __wakeRace: { requested: number; released: number } }).__wakeRace)
  const resolvePending = () =>
    page.evaluate(() => {
      const state = (window as unknown as {
        __wakeRace: { released: number; resolveNext: ((sentinel: { release: () => Promise<void> }) => void) | null }
      }).__wakeRace
      const resolve = state.resolveNext
      state.resolveNext = null
      resolve?.({
        release: async () => {
          state.released += 1
        },
      })
    })
  // The request resolves only after the reader is closed: the late sentinel is released, never kept.
  await openComic(page, 3)
  await expect.poll(async () => (await wake()).requested).toBe(1)
  await closeComic(page)
  await resolvePending()
  await expect.poll(async () => (await wake()).released).toBe(1)
  // Reopened: the lock is kept while visible, released on hidden, and asked for again on visible.
  await openComic(page, 3)
  await expect.poll(async () => (await wake()).requested).toBe(2)
  await resolvePending()
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect.poll(async () => (await wake()).released).toBe(2)
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect.poll(async () => (await wake()).requested).toBe(3)
  await resolvePending()
  await closeComic(page)
  await expect.poll(async () => (await wake()).released).toBe(3)
})

test('system Back after a reload closes the reopened comic controls, then the reader (no stale layer marker)', async ({ page }) => {
  const member = await signedIn(page)
  const entry = await shelveReading(member, 'PDF Back', 3)
  await linkPdf(page, entry, 'back.pdf', pdfFixture('linearized.pdf'))
  const layers = () => page.evaluate(() => (history.state as { uiLayer?: number } | null)?.uiLayer ?? 0)
  await openComic(page, 3)
  await showControls(page)
  await expect.poll(layers).toBe(4)

  // Reload with the reader layer current, then reopen: startup normalization drops the stale reader layers; the address reopens only the Book sheet.
  await page.reload()
  await expect(page.getByTestId('book.title')).toContainText(entry.book.title)
  await untilStill(page)
  await expect(page.getByTestId('book.ebook')).toContainText(en.bookEbook.pdfLine, { timeout: 20_000 })
  await expect.poll(layers).toBe(1)

  await openComic(page, 3)
  await showControls(page)
  await expect.poll(layers).toBe(4)
  // Back closes the controls sheet, then the chrome (capsule), then the reader, each keeping the one below.
  await page.goBack()
  await expect(page.getByTestId('comic.controlsPanel')).toBeHidden()
  await expect(page.getByTestId('comic.reader')).toBeVisible()
  await expect.poll(layers).toBe(3)
  await page.goBack()
  await expect(page.getByTestId('comic.controls')).toBeHidden()
  await expect(page.getByTestId('comic.reader')).toBeVisible()
  await expect.poll(layers).toBe(2)
  await page.goBack()
  await expect(page.getByTestId('comic.reader')).toHaveCount(0)
  await expect(page.getByTestId('book.read')).toBeVisible()
  await untilStill(page)
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await expect.poll(layers).toBe(1)
  await page.goBack()
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await expect(page).toHaveURL(/\/$/)
  await expect.poll(layers).toBe(0)
})

test('an EPUB still links and opens in the prose reader without comic assets', async ({ page }) => {
  const comicRequests: string[] = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/_nuxt/comic-') || path.startsWith('/pdfjs/')) comicRequests.push(path)
  })
  const member = await signedIn(page)
  const entry = await shelve(member, 'Metamorphosis', 'reading')
  await withEbook(page, entry)
  const reader = await openReader(page)
  await expect(reader).toHaveAttribute('data-ready', 'true')
  expect(comicRequests).toEqual([])
})
