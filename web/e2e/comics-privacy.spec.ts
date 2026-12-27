import { randomUUID } from 'node:crypto'
import { expect, devices, type BrowserContext, type Page, type Request } from '@playwright/test'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { createLibrary } from '../app/data/library'
import { test } from './fixtures'
import {
  closeComic,
  comicRecords,
  image,
  imageFixture,
  localFiles,
  openBook,
  openComic,
  openImageSetPicker,
  pdf,
  pickFile,
  rasterFixture,
  placeKey,
  recordShell,
  shelveReading,
  showControls,
  unlinkComic,
} from './comicsRelease'
import { goto, recordedApple, signedIn, untilStill } from './support'
import { runTitle, sql, TEST_PUBLISHER, uniqueAppleId } from '../tests/support/stack'
import type { BookSnapshot } from '../app/data/books'

/**
 * Manga V1 privacy/network audit, Chromium on the static build + real local stack.
 * Two browser contexts (two members) with every request captured: during comic
 * import, open, read, failed replacement and unlink, no comic bytes, filename,
 * path/job hint, local cover, page text, copy hash, exact place or local metadata
 * may leave the device. Only the app's normal same-origin assets and the existing
 * Library/auth REST calls are allowed; the other member's context hears nothing
 * of them and `reader_places` stays prose-only. Evidence recorded in the test
 * annotations is redacted (counts and endpoint classes only, no tokens or bodies).
 */
test.use({
  browserName: 'chromium',
  launchOptions: { args: ['--disable-features=LocalNetworkAccessChecks'] },
})

type Seen = { who: 'A' | 'B'; method: string; url: string; body: string; headers: string }

function capture(context: BrowserContext, who: 'A' | 'B', list: Seen[]) {
  context.on('request', (request: Request) => {
    const buffer = request.postDataBuffer()
    list.push({
      who,
      method: request.method(),
      url: request.url(),
      body: request.postData() ?? (buffer ? buffer.toString('utf8') : ''),
      headers: Object.values(request.headers()).join('\n'),
    })
  })
}

function book(title: string): BookSnapshot {
  return {
    title: runTitle(title),
    authors: ['Franz Kafka'],
    isbn13: null,
    isbn10: null,
    pageCount: 3,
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

/** A valid three-page synthetic PDF whose visible text is the privacy sentinel. */
function markedPdf(marker: string): Buffer {
  const obs: Buffer[] = []
  const add = (value: Buffer) => {
    obs.push(value)
    return obs.length
  }
  const catalog = add(Buffer.from(''))
  const pages = add(Buffer.from(''))
  const font = add(Buffer.from('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'))
  const resources = Buffer.from(`<< /Font << /F1 ${font} 0 R >> >>`)
  const content = Buffer.from(`q 0 0 0 rg BT /F1 24 Tf 60 750 Td (${marker}) Tj ET Q\n`)
  const contents = add(Buffer.concat([Buffer.from(`<< /Length ${content.length} >>\nstream\n`), content, Buffer.from('endstream')]))
  const kids: number[] = []
  for (let i = 0; i < 3; i++) {
    kids.push(add(Buffer.from(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 600 900] /Resources ${resources} /Contents ${contents} 0 R >>`)))
  }
  obs[catalog - 1] = Buffer.from(`<< /Type /Catalog /Pages ${pages} 0 R >>`)
  obs[pages - 1] = Buffer.from(`<< /Type /Pages /Kids [${kids.map((n) => `${n} 0 R`).join(' ')}] /Count 3 >>`)
  const chunks: Buffer[] = [Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n')]
  let offset = chunks[0]!.length
  const offsets: number[] = []
  for (let i = 0; i < obs.length; i++) {
    offsets[i] = offset
    const obj = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), obs[i]!, Buffer.from('\nendobj\n')])
    chunks.push(obj)
    offset += obj.length
  }
  const xrefLines = ['xref', `0 ${obs.length + 1}`, '0000000000 65535 f ', ...offsets.map((n) => `${String(n).padStart(10, '0')} 00000 n `)]
  const tail = `${xrefLines.join('\n')}\ntrailer\n<< /Size ${obs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${offset}\n%%EOF\n`
  return Buffer.concat([...chunks, Buffer.from(tail)])
}

// Existing Library metadata lookup on the local stack; not a comic/upload endpoint.
const allowedStackPath = (pathname: string) =>
  pathname.startsWith('/auth/v1/') ||
  pathname.startsWith('/rest/v1/') ||
  pathname.startsWith('/realtime/v1/') ||
  pathname === '/functions/v1/goodreads-rating'

test('comic bytes, names, covers, text, hashes, places and local metadata never leave the device', async ({ page, context, browser, baseURL }, testInfo) => {
  await recordedApple(page)
  const requests: Seen[] = []
  capture(context, 'A', requests)

  const member = await signedIn(page)
  const marker = `PRIVACY_PAGE_${randomUUID().slice(0, 8)}`
  const tag = marker.slice(-8)
  const fileName = `sealed-${tag}.pdf`
  const badName = `failed-${tag}.pdf`
  const entry = await shelveReading(member, 'Privacy Volume', 3)

  // Second member's live context, signed in and showing her own Library.
  const other = await browser.newContext({ ...devices['iPhone 15'], baseURL: baseURL!, serviceWorkers: 'block', reducedMotion: 'reduce' })
  capture(other, 'B', requests)
  let otherPage: Page | undefined
  try {
    otherPage = await other.newPage()
    const ben = await signedIn(otherPage)
    const added = await createLibrary(ben.client).addToLibrary(book('Someone Else'), { status: 'want_to_read' })
    expect(added.error, 'second member add').toBeNull()
    const otherEntry = added.data!
    await goto(otherPage, '/library')
    await untilStill(otherPage)
    await expect(otherPage.getByTestId('library.entryTitle')).toContainText(otherEntry.book.title)

    // Import/open/read: marked PDF and private filename.
    await openBook(page, entry)
    await pickFile(page, 'bookOptions.addEbook', pdf(fileName, markedPdf(marker)))
    await expect(page.getByTestId('book.ebook')).toContainText(en.bookEbook.pdfLine, { timeout: 20_000 })
    await expect(page.getByTestId('book.ebookReadiness')).toHaveText(en.comics.readiness.ready, { timeout: 25_000 })
    const linked = (await comicRecords(page)).find((record) => record.state === 'linked')!
    expect(typeof linked.hash).toBe('string')
    const hash = String(linked.hash)
    const recordId = String(linked.id)
    const objectPath = String(linked.path)
    const jobId = /\/comics\/objects\/([^/]+)\//.exec(objectPath)?.[1] ?? ''
    const coverPath = linked.coverPath ? String(linked.coverPath) : ''
    expect(jobId).not.toBe('')

    const files = await localFiles(page)
    expect(files).toContain(objectPath)
    const coverPaths: string[] = []
    const coverPrefixes: string[] = []
    const readCoverPrefix = async (path: string) => page.evaluate(async (coverFile) => {
      const root = await navigator.storage.getDirectory()
      const parts = coverFile.split('/').filter(Boolean)
      let dir = root
      for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part)
      const file = await (await dir.getFileHandle(parts.at(-1)!)).getFile()
      const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer())
      return btoa(String.fromCharCode(...bytes))
    }, path)
    if (coverPath) {
      expect(files).toContain(coverPath)
      coverPaths.push(coverPath)
      coverPrefixes.push(await readCoverPrefix(coverPath))
    }

    const beforeProgress = requests.length
    await openComic(page, 3)
    await showControls(page)
    await page.getByTestId('comic.next').click()
    await expect(page.getByTestId('comic.pageIndicator')).toHaveText('Page 2 of 3')
    const key = placeKey(member.id, entry.id)
    const exactPlace = await page.evaluate((storageKey) => localStorage.getItem(storageKey), key)
    expect(JSON.parse(exactPlace!)).toMatchObject({ page: 1 })
    await closeComic(page)
    const progressRequests = requests.slice(beforeProgress).filter((r) => new URL(r.url).pathname === '/rest/v1/rpc/update_progress')
    expect(progressRequests).toHaveLength(1)
    const progressBody = JSON.parse(progressRequests[0]!.body) as Record<string, unknown>
    expect(Object.keys(progressBody).sort()).toEqual(['p_day', 'p_entry_id', 'p_page', 'p_page_count', 'p_percent', 'p_set_page_count'])
    expect(progressBody.p_entry_id).toBe(entry.id)
    expect(progressBody.p_page).toBe(2)
    await expect.poll(async () => (await recordShell(member.email, 'Privacy Volume'))[0]?.progress_page ?? null).toBe(2)

    // Failed replacement error path with a private filename; the old copy stays linked.
    await pickFile(page, 'bookOptions.replaceEbook', pdf(badName, Buffer.from(`%PDF-1.7\n%${marker}\ncorrupt\n`)))
    await expect(page.getByTestId('book.ebookError')).toHaveText(en.comics.error.corrupt)
    const still = (await comicRecords(page)).filter((record) => record.state === 'linked')
    expect(still).toHaveLength(1)
    expect(String(still[0]!.id)).toBe(recordId)

    // Cleanup: unlink removes the local record and bytes.
    await unlinkComic(page)
    expect((await localFiles(page)).some((path) => path.includes('/comics/'))).toBe(false)

    // Loose images carry a local cover: it exists only in OPFS and leaves no request mention either.
    const imageEntry = await shelveReading(member, 'Privacy Images', 3)
    const imageNames = [`local-${tag}-a.png`, `local-${tag}-b.png`, `local-${tag}-c.webp`]
    await openImageSetPicker(page, imageEntry, [
      image(imageNames[0]!, rasterFixture('tiny.png')),
      image(imageNames[1]!, imageFixture('wide-page.png')),
      image(imageNames[2]!, rasterFixture('tiny.webp'), 'image/webp'),
    ])
    await page.getByTestId('comicImageSet.confirm').click()
    await expect(page.getByTestId('book.ebook')).toContainText(en.bookEbook.imagesLine, { timeout: 25_000 })
    await expect(page.getByTestId('book.ebookReadiness')).toHaveText(en.comics.readiness.ready, { timeout: 25_000 })
    const imageRecord = (await comicRecords(page)).find((record) => record.state === 'linked' && record.entryId === imageEntry.id)!
    expect(imageRecord.coverPath).toBeTruthy()
    const imageCoverPath = String(imageRecord.coverPath)
    const imageObjectPath = String(imageRecord.path)
    const imageJobId = /\/comics\/objects\/([^/]+)\//.exec(imageObjectPath)?.[1] ?? ''
    expect(imageJobId).not.toBe('')
    expect(await localFiles(page)).toContain(imageCoverPath)
    coverPaths.push(imageCoverPath)
    coverPrefixes.push(await readCoverPrefix(imageCoverPath))
    await openComic(page, 3)
    await closeComic(page)
    await unlinkComic(page)
    await expect(page.getByTestId('book.ebook')).toHaveCount(0)
    expect((await localFiles(page)).some((path) => path.includes('/comics/'))).toBe(false)

    // Second member's live page never saw the first member's Book or copy.
    await expect(otherPage.getByTestId('library.entryTitle')).toHaveText(runTitle('Someone Else'))
    await expect(otherPage.getByText(runTitle('Privacy Volume'))).toHaveCount(0)
    const otherLocal = await otherPage.evaluate((k) => ({ place: localStorage.getItem(k), storage: JSON.stringify({ ...localStorage }) }), key)
    expect(otherLocal.place).toBeNull()
    expect(otherLocal.storage).not.toContain(marker)

    // No private value in any captured request URL, header value or body (both contexts).
    const forbidden = [
      fileName,
      badName,
      marker,
      ...imageNames,
      imageObjectPath,
      imageJobId,
      imageCoverPath,
      ...coverPrefixes,
      hash,
      hash.slice(0, 32),
      recordId,
      objectPath,
      jobId,
      'comics/objects',
      'part.bin',
      'cover.bin',
      ...coverPaths,
      'libellus.comic.place',
      'offsetFraction',
      'orderVersion',
      'file_hash',
      'fileHash',
      '\u0000\u0001\u0000\u0000',
      '%PDF-',
      '\x89PNG',
      '\xff\xd8\xff',
    ].filter(Boolean)
    for (const seen of requests) {
      const haystack = `${seen.url}\n${seen.body}\n${seen.headers}`
      for (const value of forbidden) {
        expect(haystack.includes(value), `${seen.who} ${seen.method} request carried a private comic value`).toBe(false)
      }
    }

    // The other member's requests never carry this member's ids either (the normal progress call may carry its own entry id).
    for (const seen of requests.filter((r) => r.who === 'B')) {
      const haystack = `${seen.url}\n${seen.body}\n${seen.headers}`
      for (const value of [member.id, entry.id, entry.book.id]) {
        expect(haystack.includes(value), 'B request carried member A ids').toBe(false)
      }
    }

    // Only the app and the local stack were contacted; no share/upload/storage endpoint; no reader_places writes.
    const stackOrigin = new URL(process.env.SUPABASE_URL ?? 'http://127.0.0.1:55321').origin
    const appOrigin = new URL(baseURL!).origin
    const classes = new Set<string>()
    let nonGetApp = 0
    const stackEndpoints: string[] = []
    for (const seen of requests) {
      const url = new URL(seen.url)
      if (url.origin === appOrigin) {
        expect(seen.method, `app request ${url.pathname}`).toBe('GET')
        expect(url.pathname, 'share upload').not.toBe('/share')
        classes.add('app-static')
        continue
      }
      if (url.origin === stackOrigin) {
        expect(allowedStackPath(url.pathname), `unexpected stack endpoint ${seen.method} ${url.pathname}`).toBe(true)
        if (url.pathname.startsWith('/rest/v1/') && /reader_places/.test(url.pathname)) {
          expect(seen.method, 'reader_places write').toBe('GET')
        }
        expect(url.pathname, 'storage object upload').not.toMatch(/^\/storage\/v1\/object/)
        classes.add(url.pathname.startsWith('/auth/v1/') ? 'auth' : url.pathname.startsWith('/rest/v1/') ? 'rest' : url.pathname.startsWith('/functions/v1/') ? 'existing-book-metadata-function' : 'realtime')
        if (url.pathname.startsWith('/rest/v1/')) stackEndpoints.push(`${seen.method} ${url.pathname.replace(/^\/rest\/v1\//, '')}`)
        continue
      }
      // No third-party host was reached (the recorded covers are the only external URLs, and this Book has none).
      throw new Error(`unexpected external request from ${seen.who}: ${seen.method} ${url.hostname}${url.pathname}`)
    }
    if (requests.some((r) => r.method !== 'GET' && new URL(r.url).origin === appOrigin)) nonGetApp++
    expect(nonGetApp).toBe(0)

    // The database holds no exact comic place and no other member's copy. `reader_places` stays prose-only.
    const rows = await sql<{ count: number }>('select count(*)::int as count from public.reader_places where member_id = $1', [member.id])
    expect(rows[0]!.count).toBe(0)
    const locationWrites = requests.filter((r) => /reader_places/.test(r.url) || /\bcfi\b|file_hash|fraction/.test(r.body))
    expect(locationWrites).toEqual([])

    // Redacted evidence for the report: counts and endpoint classes only, no URLs, tokens, bodies or PII.
    testInfo.annotations.push({
      type: 'privacy-audit',
      description: JSON.stringify({
        browserRequestsA: requests.filter((r) => r.who === 'A').length,
        browserRequestsB: requests.filter((r) => r.who === 'B').length,
        requestClasses: [...classes].sort(),
        stackRestCalls: stackEndpoints.length,
        updateProgressCalls: progressRequests.length,
        readerPlacesRows: rows[0]!.count,
        localCoverLocalOnly: coverPaths.length > 0,
        crossContextLeaks: 0,
      }),
    })
  } finally {
    await other.close()
  }
})
