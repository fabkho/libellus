import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page } from '@playwright/test'
import sharp from 'sharp'
import { createLibrary } from '../app/data/library'
import { catalogueEdition } from '../tests/support/buddy'
import { test } from './fixtures'
import { recordedShelf, SHELF_OWNER_ID } from './shelfOwner'
import { recordedApple, signedIn, untilStill } from './support'

/**
 * The owner's three Book-sheet reports (390 × 844, motion on): every cover
 * surface fits tall artwork without cropping or stretching (Home Accordion,
 * Library cards), the paged Book's hero cover and glow hand over without a
 * flash after the settle, and the bottom fade stays fixed over the pager and
 * its peeks through drags, settles and commits.
 */

test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference' })

const SHOT_DIR = join(process.env.BOOK_SHOT_DIR ?? '/tmp/book-sheet-swipe-shots')

const need = <T>(value: T | null | undefined): T => {
  if (value == null) throw new Error('expected a value')
  return value
}

function svg(width: number, height: number, label: string, color: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="${width}" height="${height}" fill="#eee"/>
  <rect x="0" y="0" width="${width}" height="${Math.round(height / 3)}" fill="${color}"/>
  <rect x="0" y="${Math.round(height / 3)}" width="${width}" height="${Math.round(height / 3)}" fill="#333"/>
  <rect x="0" y="${Math.round((2 * height) / 3)}" width="${width}" height="${Math.round(height / 3)}" fill="#f4f0e9"/>
  <text x="${width / 2}" y="${height / 2}" font-size="${Math.round(width / 6)}" fill="#fff" text-anchor="middle">${label}</text>
</svg>`
}

async function isolatedOwner(page: Page) {
  await page.addInitScript(() => localStorage.setItem('libellus-reading-layout', 'accordion'))
  const member = await signedIn(page)
  expect(await page.evaluate(([oldId, newId]) => {
    const global = window as unknown as { __NUXT__?: { config?: { public?: Record<string, unknown> } } }
    const pub = global.__NUXT__?.config?.public
    if (!pub || pub.shelfOwnerId !== oldId) return false
    pub.shelfOwnerId = newId
    return true
  }, [SHELF_OWNER_ID, member.id])).toBe(true)
  return member
}

type CoverGeometry = {
  frame: [number, number, number, number]
  cover: [number, number, number, number]
  natural: [number, number] | null
}

async function coverGeometry(frame: ReturnType<Page['locator']>): Promise<CoverGeometry> {
  return frame.evaluate((element) => {
    const cover = element.querySelector<HTMLElement>('[data-cover]')
    const image = cover?.querySelector<HTMLImageElement>('img:not(.halo):not(.backing)')
    const fb = element.getBoundingClientRect()
    const cb = cover?.getBoundingClientRect()
    return {
      frame: [fb.left, fb.top, fb.width, fb.height],
      cover: cb ? [cb.left, cb.top, cb.width, cb.height] : [0, 0, 0, 0],
      natural: image ? [image.naturalWidth, image.naturalHeight] : null,
    }
  })
}

function expectFitted(geometry: CoverGeometry, kind: 'tall' | 'std') {
  const [, , frameWidth, frameHeight] = geometry.frame
  const [, , coverWidth, coverHeight] = geometry.cover
  expect(geometry.natural).not.toBeNull()
  const naturalRatio = (geometry.natural?.[0] ?? 0) / (geometry.natural?.[1] ?? 1)
  expect(coverWidth / coverHeight).toBeCloseTo(naturalRatio, 1)
  expect(Math.abs(coverHeight - frameHeight)).toBeLessThan(1.5)
  expect(coverWidth).toBeLessThanOrEqual(frameWidth + 0.5)
  if (kind === 'tall') expect(coverWidth).toBeLessThan(frameWidth - 4)
  else expect(Math.abs(coverWidth - frameWidth)).toBeLessThan(1.5)
}

async function waitForCovers(page: Page) {
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('[data-cover] img:not(.halo):not(.backing)')]
    .filter((img) => img.getBoundingClientRect().width > 0)
    .every((img) => img.complete && img.naturalWidth > 0 && getComputedStyle(img).opacity === '1'))
}

test('tall covers fit, the paged cover hands over without a flash, and the bottom fade stays put', async ({ page, browserName }) => {
  test.setTimeout(120_000)
  const dir = join(SHOT_DIR, browserName)
  mkdirSync(dir, { recursive: true })
  const tall = await sharp(Buffer.from(svg(300, 600, 'TALL', '#2255aa'))).png().toBuffer()
  const standard = await sharp(Buffer.from(svg(300, 450, 'STD', '#aa5522'))).png().toBuffer()
  await recordedShelf(page)
  await recordedApple(page)
  await page.route(/^https:\/\/is\d-ssl\.mzstatic\.com\//, (route) => {
    const url = route.request().url()
    return route.fulfill({
      status: 200,
      contentType: 'image/png',
      headers: { 'access-control-allow-origin': '*' },
      body: url.includes('tall') ? tall : standard,
    })
  })

  const owner = await isolatedOwner(page)
  const library = createLibrary(owner.client)
  const books: { key: string, title: string, kind: 'tall' | 'std' }[] = []
  for (const [i, kind] of (['tall', 'std', 'tall'] as const).entries()) {
    const base = catalogueEdition(`Cover Swing ${kind} ${i + 1}`)
    const book = { ...base, coverUrl: `https://is1-ssl.mzstatic.com/image/thumb/${kind}-${i + 1}/600x900bb.jpg` }
    const added = await library.addToLibrary(book, { status: 'reading', startedOn: '2026-01-01' })
    if (added.error || !added.data) throw new Error(String(added.error))
    books.push({ key: added.data.book.id, title: added.data.book.title, kind })
  }
  const titleOf = (key: string) => books.find((book) => book.key === key)?.title ?? ''

  // Library Reading: the shared cover frame fits a tall next to standard cards.
  await page.getByTestId('shell.tab.library').click()
  await expect(page).toHaveURL(/\/library\/?$/)
  await untilStill(page)
  await page.getByTestId('library.segment.reading').click()
  await expect(page.getByTestId('library.entry')).toHaveCount(3)
  await waitForCovers(page)
  const libraryCards = page.getByTestId('library.readingCard')
  await expect(libraryCards).toHaveCount(3)
  for (let i = 0; i < 3; i++) {
    const card = libraryCards.nth(i)
    const title = await card.getByTestId('library.entryTitle').textContent() ?? ''
    const book = books.find((candidate) => title.includes(candidate.title))
    expect(book).toBeDefined()
    expectFitted(await coverGeometry(card.locator('.book-cover-frame').first()), need(book).kind)
  }
  await page.screenshot({ path: join(dir, 'library-reading-tall-covers.png') })

  // Home Accordion: all three covers in the owner's folded card row.
  await page.getByTestId('shell.tab.home').click()
  const gallery = page.getByTestId('home.readingGallery')
  await expect(gallery).toHaveAttribute('data-layout', 'accordion')
  await waitForCovers(page)
  const activeCard = gallery.locator('article:not([inert])')
  const activeTitle = (await activeCard.getByTestId('home.entryTitle').textContent()) ?? ''
  const activeBook = books.find((candidate) => activeTitle.includes(candidate.title))
  expect(activeBook).toBeDefined()
  expectFitted(await coverGeometry(activeCard.locator('.book-cover-frame')), need(activeBook).kind)
  const frameSizes = await gallery.locator('.book-cover-frame').evaluateAll((frames) => frames.map((frame) => {
    const style = getComputedStyle(frame)
    return [Number.parseFloat(style.width), Number.parseFloat(style.height)]
  }))
  for (const [width, height] of frameSizes) expect(height).toBeCloseTo(width * 1.5, 0)
  await page.screenshot({ path: join(dir, 'home-accordion-tall-covers.png') })

  // Open the active Currently reading Book from Home: the sheet pages its reading list.
  await activeCard.getByTestId('home.entry').click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await expect(page).toHaveURL(/\/book\/[0-9a-f-]{36}$/)
  await untilStill(page)
  await expect(page.getByTestId('book.title')).toHaveText(need(activeBook).title)
  await expect(page.getByTestId('book.sheet.pagerNext')).toBeVisible()
  await waitForCovers(page)
  await page.waitForTimeout(350)
  const haloBase = await page.getByTestId('book.sheet').locator('[data-testid="book.cover"] .halo').evaluate((element) => Number(getComputedStyle(element).opacity))
  expect(haloBase).toBeGreaterThan(0.3)

  const firstKey = new URL(page.url()).pathname.split('/').pop() ?? ''
  const secondKey = await page.getByTestId('book.sheet.peekNext').getAttribute('data-key') ?? ''
  const secondTitle = titleOf(secondKey)
  expect(secondTitle).not.toBe('')
  const thirdKey = await page.getByTestId('book.sheet.pagerNextBeyond').getAttribute('data-key') ?? ''
  const thirdTitle = titleOf(thirdKey)
  expect(thirdTitle).not.toBe('')

  const fade = page.getByTestId('book.sheet.bottomFade')
  await expect(fade).toBeVisible()
  const fadeBase = await fade.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    const style = getComputedStyle(element)
    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, height: rect.height, background: style.backgroundImage, position: style.position, zIndex: Number(style.zIndex), pointerEvents: style.pointerEvents }
  })
  expect(fadeBase.position).toBe('fixed')
  expect(fadeBase.bottom).toBeCloseTo(844, 0)
  expect(fadeBase.left).toBeCloseTo(16, 0)
  expect(fadeBase.right).toBeCloseTo(374, 0)
  expect(fadeBase.height).toBeGreaterThan(60)
  expect(fadeBase.background).toContain('linear-gradient')
  expect(fadeBase.pointerEvents).toBe('none')
  expect(await page.getByTestId('book.sheet').locator('[data-sheet-body]').evaluate((element) => getComputedStyle(element).maskImage)).toBe('none')
  await page.screenshot({ path: join(dir, 'book-sheet-idle.png') })

  // Sample every frame across a button page (standard cover) and a drag page (tall cover).
  await page.evaluate(() => {
    const w = window as unknown as { __frames?: unknown[] }
    w.__frames = []
    let count = 0
    const sample = () => {
      count++
      const sheet = document.querySelector<HTMLElement>('[data-testid="book.sheet"]')
      const cover = sheet?.querySelector<HTMLElement>('[data-testid="book.cover"]')
      const img = cover?.querySelector<HTMLElement>('[data-cover] img:not(.halo):not(.backing)')
      const halo = cover?.querySelector<HTMLElement>('.halo')
      const pool = cover?.querySelector<HTMLElement>('.pool')
      const box = cover?.getBoundingClientRect()
      const fadeEl = document.querySelector<HTMLElement>('[data-testid="book.sheet.bottomFade"]')
      const fadeBox = fadeEl?.getBoundingClientRect()
      const body = sheet?.querySelector<HTMLElement>('[data-sheet-body]')
      const opacity = (element: HTMLElement | null) => (element ? getComputedStyle(element).opacity : null)
      const frames = (w.__frames = w.__frames ?? [])
      frames.push({
        title: sheet?.querySelector<HTMLElement>('[data-testid="book.title"]')?.textContent?.trim() ?? null,
        translate: sheet?.style.translate ?? '',
        settling: sheet?.hasAttribute('data-book-pager-settling') ?? false,
        instant: sheet?.querySelector('[data-cover-instant]') !== null,
        box: box ? [box.left, box.top, box.width, box.height] : null,
        imgOpacity: opacity(img),
        haloOpacity: opacity(halo),
        poolOpacity: opacity(pool),
        fade: fadeBox ? [fadeBox.left, fadeBox.right, fadeBox.top, fadeBox.bottom, fadeBox.height] : null,
        mask: body ? getComputedStyle(body).maskImage : null,
      })
      if (count < 220) requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  })

  await page.getByTestId('book.sheet.pagerNext').click()
  await expect(page.getByTestId('book.title')).toHaveText(secondTitle)
  await untilStill(page)
  await page.waitForTimeout(350)

  // Drag to the next tall Book while the pager is settled; sample the handover.
  await page.mouse.move(310, 420)
  await page.mouse.down()
  await page.mouse.move(170, 420, { steps: 6 })
  await page.waitForTimeout(60)
  await expect(page.getByTestId('book.sheet.bottomFade')).toBeVisible()
  await page.screenshot({ path: join(dir, 'book-sheet-mid-swipe.png') })
  await page.mouse.move(60, 420, { steps: 4 })
  await page.mouse.up()
  await expect(page.getByTestId('book.title')).toHaveText(thirdTitle)
  await untilStill(page)
  await page.waitForTimeout(500)
  await page.screenshot({ path: join(dir, 'book-sheet-paged.png') })

  const frames = await page.evaluate(() => (window as unknown as { __frames: { title: string | null, translate: string, settling: boolean, instant: boolean, box: number[] | null, imgOpacity: string | null, haloOpacity: string | null, poolOpacity: string | null, fade: number[] | null, mask: string }[] }).__frames ?? [])
  expect(frames.length).toBeGreaterThan(30)
  expect(frames.some((frame) => frame.settling || frame.translate !== '')).toBe(true)
  expect(new Set(frames.map((frame) => frame.title)).size).toBeGreaterThanOrEqual(3)
  const kinds = new Map(books.map((book) => [book.title, book.kind]))
  for (const frame of frames) {
    const title = need(frame.title)
    expect(kinds.has(title)).toBe(true)
    const imgOpacity = need(frame.imgOpacity)
    expect(Number(imgOpacity)).toBeGreaterThanOrEqual(0.99)
    if (frame.haloOpacity !== null) expect(Math.abs(Number(frame.haloOpacity) - haloBase)).toBeLessThan(0.02)
    if (frame.poolOpacity !== null) expect(Number(frame.poolOpacity)).toBeLessThanOrEqual(0.01)
    expect(frame.mask).toBe('none')
    const fadeBox = need(frame.fade)
    expect(fadeBox[0]).toBeCloseTo(fadeBase.left, 0)
    expect(fadeBox[1]).toBeCloseTo(fadeBase.right, 0)
    expect(fadeBox[2]).toBeCloseTo(fadeBase.top, 0)
    expect(fadeBox[3]).toBeCloseTo(fadeBase.bottom, 0)
    const [, , width, height] = need(frame.box)
    const ratio = kinds.get(title) === 'tall' ? 0.5 : 2 / 3
    expect(Math.abs(width / height - ratio)).toBeLessThan(0.06)
  }

  // A neighbouring Book's own page key opened the sheet; paging changed the address at once.
  expect(firstKey).not.toBe('')
  expect(secondKey).not.toBe(firstKey)
  expect(thirdKey).not.toBe(secondKey)
  await page.getByTestId('book.sheet.close').click()
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
})
