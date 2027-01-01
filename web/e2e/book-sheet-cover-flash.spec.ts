import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page, type Route } from '@playwright/test'
import sharp from 'sharp'
import { createLibrary } from '../app/data/library'
import { catalogueEdition } from '../tests/support/buddy'
import { test } from './fixtures'
import { recordedShelf, SHELF_OWNER_ID } from './shelfOwner'
import { recordedApple, signedIn, untilStill } from './support'

/**
 * A cold open keeps the list artwork and ratio until the hero decodes. Paging
 * transfers the one shadow and glow without losing the cover, metadata or
 * reading card, including the first frame after the copy is removed.
 */

test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference', colorScheme: 'dark' })

const SHOT_DIR = join(process.env.BOOK_SHOT_DIR ?? '/tmp/book-sheet-swipe-shots', 'cover-flash')

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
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

async function isolatedOwner(page: Page, theme: 'dark' | 'light' = 'dark') {
  await page.addInitScript((value) => {
    localStorage.setItem('libellus-reading-layout', 'accordion')
    localStorage.setItem('libellus-theme', value)
  }, theme)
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

async function waitForCardCovers(page: Page, testid: string) {
  await page.waitForFunction((id) => {
    const images = [...document.querySelectorAll<HTMLImageElement>(`[data-testid="${id}"] [data-cover] img:not(.halo):not(.backing)`)]
    return images.length > 0 && images.every((img) => img.complete && img.naturalWidth > 0 && getComputedStyle(img).opacity === '1')
  }, testid)
}

async function waitForPeekCovers(page: Page) {
  await page.waitForFunction(() => {
    const images = [...document.querySelectorAll<HTMLImageElement>('[data-testid="book.sheet.pager"] .book-sheet-peek [data-cover] img:not(.halo):not(.backing)')]
    return images.length > 0 && images.every((img) => img.complete && img.naturalWidth > 0 && getComputedStyle(img).opacity === '1')
  })
}

test('cold uncached open holds the list cover and its frame until the hero image decodes', async ({ page, browserName }) => {
  test.setTimeout(120_000)
  const dir = join(SHOT_DIR, browserName)
  mkdirSync(dir, { recursive: true })
  const tall = await sharp(Buffer.from(svg(300, 600, 'TALL', '#2255aa'))).png().toBuffer()
  await recordedShelf(page)
  await recordedApple(page)
  const requests: { url: string, at: number }[] = []
  const started = Date.now()
  await page.route(/^https:\/\/is\d-ssl\.mzstatic\.com\//, async (route: Route) => {
    const url = route.request().url()
    requests.push({ url, at: Date.now() - started })
    const headers = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' }
    if (url.includes('coldflash') && url.includes('600x900bb')) {
      await delay(700)
      return route.fulfill({ status: 200, contentType: 'image/png', headers, body: tall })
    }
    return route.fulfill({ status: 200, contentType: 'image/png', headers, body: tall })
  })
  const owner = await isolatedOwner(page)
  const library = createLibrary(owner.client)
  const base = catalogueEdition('Cover Flash Cold')
  const added = await library.addToLibrary({ ...base, coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/coldflash/600x900bb.jpg' }, { status: 'reading', startedOn: '2026-01-01' })
  if (added.error || !added.data) throw new Error(String(added.error))

  await page.getByTestId('shell.tab.library').click()
  await page.getByTestId('library.segment.reading').click()
  await expect(page.getByTestId('library.readingCardCover')).toBeVisible()
  await page.getByTestId('shell.tab.home').click()
  await expect(page.getByTestId('home.readingCard')).toBeVisible()
  await waitForCardCovers(page, 'home.readingCardCover')
  await untilStill(page)

  await page.evaluate(() => {
    const w = window as unknown as { __coldFrames?: unknown[], __sample?: () => void, __stop?: () => void }
    const frames: Record<string, unknown>[] = w.__coldFrames = []
    const sample = () => {
      const sheet = document.querySelector<HTMLElement>('[data-testid="book.sheet"]')
      const hero = sheet?.querySelector<HTMLElement>('[data-testid="book.cover"]')
      const img = hero?.querySelector<HTMLElement>('[data-cover] img:not(.halo):not(.backing)')
      const rect = hero?.getBoundingClientRect()
      const heroLoaded = Boolean(img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0 && img.classList.contains('opacity-100'))
      const heroShadows = hero ? [...hero.querySelectorAll<HTMLElement>('.sheet')].filter((element) => {
        const style = getComputedStyle(element)
        const box = element.getBoundingClientRect()
        return style.boxShadow !== 'none' && style.visibility !== 'hidden' && box.width > 0 && box.height > 0
      }).length : 0
      frames.push({
        sheet: Boolean(sheet),
        instant: Boolean(sheet?.querySelector('[data-cover-instant]')),
        handoff: document.querySelectorAll('[data-cover-handoff]').length,
        heroLoaded,
        heroRect: rect && rect.width > 0 ? [rect.left, rect.top, rect.width, rect.height] : null,
        heroShadows,
      })
    }
    w.__sample = sample
    const timer = window.setInterval(sample, 16)
    w.__stop = () => window.clearInterval(timer)
    sample()
  })
  await page.getByTestId('home.entry').click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await expect(page.locator('[data-cover-handoff]')).toHaveCount(1)
  await expect(page.locator('[data-testid="book.sheet"] [data-cover-handoff-plain]')).toHaveCount(1)
  const coldGlow = await page.evaluate(() => {
    const hero = document.querySelector<HTMLElement>('[data-testid="book.sheet"] [data-testid="book.cover"]')
    const halo = hero?.querySelector<HTMLElement>('.book-sheet-cover-art .halo')
    const cloneHalo = document.querySelector('[data-cover-handoff] .halo')
    return {
      haloVisibility: halo ? getComputedStyle(halo).visibility : null,
      cloneHalo: Boolean(cloneHalo),
    }
  })
  expect(coldGlow.cloneHalo).toBe(false)
  expect(coldGlow.haloVisibility).toBe('visible')
  await expect(page.locator('[data-testid="book.sheet"] [data-cover-instant]')).toHaveCount(1)
  await page.screenshot({ path: join(dir, 'cold-open-handoff.png') })
  await expect(page.locator('[data-testid="book.sheet"] [data-cover-instant]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('[data-cover-handoff]')).toHaveCount(0)
  await untilStill(page)
  await page.waitForFunction(() => {
    const img = document.querySelector<HTMLImageElement>('[data-testid="book.sheet"] [data-testid="book.cover"] [data-cover] img:not(.halo):not(.backing)')
    return Boolean(img && img.complete && img.naturalWidth > 0 && img.classList.contains('opacity-100'))
  })
  await page.waitForTimeout(250)
  await page.screenshot({ path: join(dir, 'cold-open-final.png') })
  const frames = await page.evaluate(() => {
    const w = window as unknown as { __coldFrames?: Record<string, unknown>[], __stop?: () => void }
    w.__stop?.()
    return w.__coldFrames ?? []
  })

  expect(requests.some((request) => request.url.includes('/240x360bb.jpg'))).toBe(true)
  expect(requests.some((request) => request.url.includes('/600x900bb.jpg'))).toBe(true)
  expect(frames.some((frame) => frame.sheet && frame.instant && frame.handoff === 1)).toBe(true)
  expect(frames.some((frame) => frame.sheet && !frame.instant && frame.heroLoaded)).toBe(true)
  const opening = frames.filter((frame) => frame.sheet && Array.isArray(frame.heroRect))
  expect(opening.length).toBeGreaterThan(5)
  for (const frame of opening) {
    const [, , width, height] = frame.heroRect as [number, number, number, number]
    expect(Math.abs(width / height - 0.5)).toBeLessThan(0.02)
    if (!frame.heroLoaded) expect(frame.handoff).toBe(1)
    expect(Number(frame.heroShadows)).toBeLessThanOrEqual(1)
  }
})

test('dark pager swipes keep one hero shadow from commit through handoff release', async ({ page, browserName }) => {
  test.setTimeout(120_000)
  const dir = join(SHOT_DIR, browserName)
  mkdirSync(dir, { recursive: true })
  const tall = await sharp(Buffer.from(svg(300, 600, 'TALL', '#2255aa'))).png().toBuffer()
  const standard = await sharp(Buffer.from(svg(300, 450, 'STD', '#aa5522'))).png().toBuffer()
  await recordedShelf(page)
  await recordedApple(page)
  await page.route(/^https:\/\/is\d-ssl\.mzstatic\.com\//, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/png',
      headers: { 'access-control-allow-origin': '*', 'cache-control': 'no-store' },
      body: route.request().url().includes('swing-tall') ? tall : standard,
    }),
  )
  const owner = await isolatedOwner(page)
  const library = createLibrary(owner.client)
  const books: { key: string, title: string }[] = []
  for (let i = 0; i < 3; i++) {
    const base = catalogueEdition(`Cover Flash Swing ${i + 1}`)
    const added = await library.addToLibrary({ ...base, coverUrl: `https://is1-ssl.mzstatic.com/image/thumb/swing-${i === 1 ? 'std' : 'tall'}-${i + 1}/600x900bb.jpg` }, { status: 'reading', startedOn: '2026-01-01' })
    if (added.error || !added.data) throw new Error(String(added.error))
    books.push({ key: added.data.book.id, title: added.data.book.title })
  }
  await page.getByTestId('shell.tab.library').click()
  await page.getByTestId('library.segment.reading').click()
  await expect(page.getByTestId('library.readingCardCover')).toHaveCount(3)
  await page.getByTestId('shell.tab.home').click()
  await expect(page.getByTestId('home.readingGallery')).toHaveAttribute('data-layout', 'accordion')
  await waitForCardCovers(page, 'home.readingCardCover')
  await untilStill(page)
  const activeCard = page.getByTestId('home.readingGallery').locator('article:not([inert])')
  await activeCard.getByTestId('home.entry').click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await untilStill(page)
  await waitForCardCovers(page, 'book.cover')
  await expect(page.locator('[data-testid="book.sheet"] [data-cover-instant]')).toHaveCount(0, { timeout: 15_000 })

  // The active hero image's decode is held a few frames so the handoff copy is observable in the settle.
  await page.evaluate(() => {
    const original = HTMLImageElement.prototype.decode
    HTMLImageElement.prototype.decode = function (this: HTMLImageElement) {
      const hero = this.closest('[data-testid="book.sheet"] [data-testid="book.cover"]')
      if (hero && !this.closest('[data-cover-handoff]')) {
        return new Promise<void>((resolve, reject) => {
          window.setTimeout(() => {
            Promise.resolve(typeof original === 'function' ? original.call(this) : undefined).then(resolve, reject)
          }, 120)
        })
      }
      return typeof original === 'function' ? original.call(this) : Promise.resolve()
    }
  })

  const sampleScript = () => {
    const w = window as unknown as { __swingFrames?: Record<string, unknown>[], __sample?: () => void, __stop?: () => void }
    const frames: Record<string, unknown>[] = w.__swingFrames = []
    const sample = () => {
      const sheet = document.querySelector<HTMLElement>('[data-testid="book.sheet"]')
      const hero = sheet?.querySelector<HTMLElement>('[data-testid="book.cover"]')
      const rect = hero?.getBoundingClientRect()
      const heroShadows = hero ? [...hero.querySelectorAll<HTMLElement>('.sheet')].filter((element) => {
        const style = getComputedStyle(element)
        const box = element.getBoundingClientRect()
        return style.boxShadow !== 'none' && style.visibility !== 'hidden' && box.width > 0 && box.height > 0
      }).length : 0
      const heroHalo = hero?.querySelector<HTMLElement>('.book-sheet-cover-art .halo')
      const heroPool = hero?.querySelector<HTMLElement>('.book-sheet-cover-art .pool')
      const cloneHalo = document.querySelector<HTMLElement>('[data-cover-handoff] .halo')
      const clonePool = document.querySelector<HTMLElement>('[data-cover-handoff] .pool')
      const visibility = (element: Element | null | undefined) => element ? getComputedStyle(element).visibility : null
      const painted = (element: Element | null | undefined) => {
        if (!(element instanceof HTMLElement)) return false
        const style = getComputedStyle(element)
        const box = element.getBoundingClientRect()
        return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0.01 && box.width > 0 && box.height > 0
      }
      frames.push({
        title: sheet?.querySelector<HTMLElement>('[data-testid="book.title"]')?.textContent?.trim() ?? null,
        settling: sheet?.hasAttribute('data-book-pager-settling') ?? false,
        instant: Boolean(sheet?.querySelector('[data-cover-instant]')),
        handoff: document.querySelectorAll('[data-cover-handoff]').length,
        heroRect: rect && rect.width > 0 ? [rect.left, rect.top, rect.width, rect.height] : null,
        heroShadows,
        heroHaloVisibility: visibility(heroHalo),
        heroPoolVisibility: visibility(heroPool),
        cloneHaloVisibility: visibility(cloneHalo),
        paintedGlow: [heroHalo, heroPool, cloneHalo, clonePool].filter(painted).length,
      })
    }
    w.__sample = sample
    const timer = window.setInterval(sample, 16)
    const observer = new MutationObserver(sample)
    observer.observe(document.body, { subtree: true, attributes: true, childList: true, attributeFilter: ['data-cover-instant', 'data-book-pager-settling', 'data-cover-handoff', 'class'] })
    w.__stop = () => { window.clearInterval(timer); observer.disconnect() }
    sample()
  }

  async function swipe(direction: 'next' | 'prev', label: string) {
    await waitForPeekCovers(page)
    await page.evaluate(sampleScript)
    const before = await page.getByTestId('book.title').textContent()
    const from = direction === 'next' ? 310 : 80
    const to = direction === 'next' ? 60 : 330
    await page.mouse.move(from, 420)
    await page.mouse.down()
    await page.mouse.move((from + to) / 2, 420, { steps: 6 })
    await page.mouse.move(to, 420, { steps: 4 })
    await page.mouse.up()
    await expect(page.getByTestId('book.title')).not.toHaveText(before ?? '')
    await expect(page.locator('[data-testid="book.sheet"] [data-cover-instant]')).toHaveCount(0, { timeout: 10_000 })
    await expect(page.locator('[data-cover-handoff]')).toHaveCount(0)
    await untilStill(page)
    await page.waitForTimeout(150)
    await page.screenshot({ path: join(dir, `dark-swipe-${label}.png`) })
    const frames = await page.evaluate(() => {
      const w = window as unknown as { __swingFrames?: Record<string, unknown>[], __stop?: () => void }
      w.__stop?.()
      return w.__swingFrames ?? []
    })
    expect(frames.some((frame) => frame.handoff === 1)).toBe(true)
    expect(frames.some((frame) => frame.title !== before)).toBe(true)
    const heroFrames = frames.filter((frame) => Array.isArray(frame.heroRect))
    expect(heroFrames.length).toBeGreaterThan(3)
    expect(Math.max(...heroFrames.map((frame) => Number(frame.heroShadows)))).toBeLessThanOrEqual(1)
    for (const frame of heroFrames) {
      if (frame.handoff === 1 || (!frame.instant && frame.title !== before)) expect(frame.heroShadows).toBe(1)
    }
    expect(Math.max(...heroFrames.map((frame) => Number(frame.paintedGlow)))).toBeLessThanOrEqual(1)
    const handoffFrames = heroFrames.filter((frame) => frame.handoff === 1)
    expect(handoffFrames.length).toBeGreaterThan(0)
    for (const frame of handoffFrames) {
      expect(frame.instant).toBe(true)
      expect(frame.heroHaloVisibility).toBe('hidden')
      expect(frame.heroPoolVisibility).toBe('hidden')
    }
    expect(handoffFrames.some((frame) => frame.cloneHaloVisibility === 'visible' && frame.paintedGlow === 1)).toBe(true)
    const releasedFrames = heroFrames.filter((frame) => !frame.instant && frame.handoff === 0)
    expect(releasedFrames.length).toBeGreaterThan(0)
    for (const frame of releasedFrames) {
      expect(frame.heroHaloVisibility).toBe('visible')
      expect(frame.paintedGlow).toBe(1)
    }
  }

  await swipe('next', 'next-1')
  await swipe('next', 'next-2')
  await swipe('prev', 'prev-1')
  expect(books.length).toBe(3)
})

type WarmSwipe = {
  frames: { instant: boolean, handoff: boolean, cloneLoaded: boolean | null }[]
  cloneAtMount: { complete: boolean, naturalWidth: number, currentSrc: string } | null
  commitAt: number | null
  releaseAt: number | null
  stableLayers: boolean
}

type WarmBook = { key: string, rgb: readonly [number, number, number] }

test('warm pager swipes keep the textured cover, genres, meter and Update progress painted through glow release', async ({ page, browserName }) => {
  test.setTimeout(120_000)
  const palette = [
    { label: 'RED', color: '#cc2222', rgb: [204, 34, 34] as const },
    { label: 'GREEN', color: '#22aa44', rgb: [34, 170, 68] as const },
    { label: 'BLUE', color: '#2244cc', rgb: [34, 68, 204] as const },
  ]
  // High-contrast bars around a solid centre: a cloth or blurred colour match isn't the artwork.
  const covers = await Promise.all(palette.map(({ color }) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900">
    <rect width="600" height="900" fill="${color}"/>
    <path d="M90 90H510V180H90Z M90 630H510V720H90Z" fill="#fff"/>
    <path d="M90 180H510V270H90Z M90 720H510V810H90Z" fill="#111"/>
  </svg>`)).png().toBuffer()))
  await recordedShelf(page)
  await recordedApple(page)
  await page.route(/^https:\/\/is\d-ssl\.mzstatic\.com\//, (route) => {
    const match = /warm-(\d)\/\d+x\d+bb\.jpg/.exec(route.request().url())
    const index = Number(match?.[1] ?? 1) - 1
    return route.fulfill({
      status: 200,
      contentType: 'image/png',
      headers: { 'access-control-allow-origin': '*', 'cache-control': 'no-store' },
      body: covers[index] ?? covers[0],
    })
  })
  const owner = await isolatedOwner(page)
  const library = createLibrary(owner.client)
  const books: WarmBook[] = []
  for (const [i, cover] of palette.entries()) {
    const base = catalogueEdition(cover.label)
    const added = await library.addToLibrary({
      ...base, coverColors: { dominant: cover.color, secondary: '#302a28' },
      coverUrl: `https://is1-ssl.mzstatic.com/image/thumb/warm-${i + 1}/600x900bb.jpg`,
    }, { status: 'reading', startedOn: '2026-01-01' })
    if (added.error || !added.data) throw new Error(String(added.error))
    expect((await library.updateProgress(added.data.id, { page: 100 })).error).toBeNull()
    books.push({ key: added.data.book.id, rgb: cover.rgb })
  }
  await page.getByTestId('shell.tab.library').click()
  await page.getByTestId('library.segment.reading').click()
  await expect(page.getByTestId('library.readingCardCover')).toHaveCount(3)
  await page.getByTestId('shell.tab.home').click()
  await expect(page.getByTestId('home.readingGallery')).toHaveAttribute('data-layout', 'accordion')
  await waitForCardCovers(page, 'home.readingCardCover')
  await untilStill(page)
  await page.getByTestId('home.readingGallery').locator('article:not([inert])').getByTestId('home.entry').click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await untilStill(page)
  await waitForCardCovers(page, 'book.cover')
  await expect(page.locator('[data-testid="book.sheet"] [data-cover-instant]')).toHaveCount(0, { timeout: 15_000 })
  await checkWarmSwipe(page, browserName, books, 'next')
  await checkWarmSwipe(page, browserName, books, 'next')
  await checkWarmSwipe(page, browserName, books, 'prev')
})

async function checkWarmSwipe(page: Page, browserName: string, books: WarmBook[], direction: 'next' | 'prev') {
  const context = page.context()
  await waitForPeekCovers(page)

  const incoming = page.getByTestId(direction === 'next' ? 'book.sheet.peekNext' : 'book.sheet.peekPrev')
  const targetKey = await incoming.getAttribute('data-key')
  const target = books.find((book) => book.key === targetKey)
  expect(target).toBeDefined()
  const before = await page.getByTestId('book.title').textContent()

  await page.evaluate(() => {
    const w = window as unknown as { __warmSwipe?: WarmSwipe, __stopWarmSwipe?: () => void }
    const record: WarmSwipe = { frames: [], cloneAtMount: null, commitAt: null, releaseAt: null, stableLayers: true }
    w.__warmSwipe = record
    const track = document.querySelector<HTMLElement>('.book-sheet-pager')
    const cloneImage = () => document.querySelector<HTMLImageElement>('[data-cover-handoff] img:not(.halo):not(.backing)')
    const sample = () => {
      const sheet = document.querySelector<HTMLElement>('[data-testid="book.sheet"]')
      const instant = Boolean(sheet?.querySelector('[data-cover-instant]'))
      const handoff = document.querySelector('[data-cover-handoff]') !== null
      const image = cloneImage()
      if (sheet && (instant || record.commitAt !== null)) {
        const cover = sheet.querySelector<HTMLElement>('[data-testid="book.cover"]')
        const halos = cover?.querySelectorAll('.halo')
        record.stableLayers &&= Boolean(track?.inert && track.getAttribute('aria-hidden') === 'true'
          && getComputedStyle(track).pointerEvents === 'none'
          && Number(getComputedStyle(track).zIndex) < Number(getComputedStyle(sheet).zIndex)
          && cover && Number(getComputedStyle(cover).zIndex) > 0
          && halos?.length && [...halos].every((halo) => getComputedStyle(halo).transform === 'none'))
      }
      if (instant && record.commitAt === null) record.commitAt = Date.now()
      if (!instant && record.commitAt !== null && record.releaseAt === null) record.releaseAt = Date.now()
      record.frames.push({
        instant,
        handoff,
        cloneLoaded: image ? image.complete && image.naturalWidth > 0 : null,
      })
      if (!record.cloneAtMount && image) {
        record.cloneAtMount = { complete: image.complete, naturalWidth: image.naturalWidth, currentSrc: image.currentSrc || image.src }
      }
    }
    const observer = new MutationObserver(sample)
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-cover-instant', 'data-cover-handoff', 'class'] })
    const timer = window.setInterval(sample, 4)
    sample()
    w.__stopWarmSwipe = () => { window.clearInterval(timer); observer.disconnect() }
  })

  const shotFrames: { t: number, data: string }[] = []
  let cdp: Awaited<ReturnType<typeof context.newCDPSession>> | null = null
  if (browserName === 'chromium') {
    cdp = await context.newCDPSession(page)
    // Force compositor damage even when peek and live pixels match, so CDP
    // emits frames on both sides of the swap rather than just during the drag.
    await page.evaluate(() => {
      const marker = document.createElement('span')
      marker.id = 'swipe-frame-marker'
      marker.style.cssText = 'position:fixed;top:0;left:0;width:4px;height:4px;pointer-events:none;z-index:9999'
      document.body.append(marker)
      marker.animate([{ background: 'black' }, { background: 'white' }], { duration: 250, iterations: Infinity, direction: 'alternate' })
    })
    cdp.on('Page.screencastFrame', (frame) => {
      shotFrames.push({ t: Math.round((frame.metadata.timestamp ?? 0) * 1000), data: frame.data })
      void cdp?.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => undefined)
    })
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 88, everyNthFrame: 1 })
  }

  const from = direction === 'next' ? 310 : 80
  const to = direction === 'next' ? 60 : 330
  await page.mouse.move(from, 420)
  await page.mouse.down()
  await page.mouse.move((from + to) / 2, 420, { steps: 6 })
  await page.mouse.move(to, 420, { steps: 4 })
  await expect(incoming.getByTestId('book.genresEdit')).toBeVisible()
  await expect(incoming.getByTestId('book.updateProgress')).toBeVisible()
  await page.mouse.up()
  await expect(page.getByTestId('book.title')).not.toHaveText(before ?? '')
  await expect(page.locator('[data-testid="book.sheet"] [data-cover-instant]')).toHaveCount(0, { timeout: 10_000 })
  await expect(page.locator('[data-cover-handoff]')).toHaveCount(0)
  await expect(page.getByTestId('book.updateProgress')).toHaveCount(1)
  if (cdp) {
    await page.waitForTimeout(250)
    await page.evaluate(() => document.getElementById('swipe-frame-marker')?.remove())
  }
  await untilStill(page)
  if (!cdp) await page.waitForTimeout(250)

  const boxes = await page.getByTestId('book.sheet').evaluate((sheet) => {
    const box = (selector: string) => {
      const rect = sheet.querySelector(selector)?.getBoundingClientRect()
      if (!rect?.width || !rect.height) throw new Error(`Missing region ${selector}`)
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
    }
    return {
      cover: box('[data-testid="book.cover"] .book-sheet-cover-art .sheet'),
      genres: box('[data-testid="book.genresEdit"]'), state: box('[data-testid="book.state"]'),
      meter: box('[data-testid="book.progressBar"]'), log: box('[data-testid="book.progressText"]'),
      button: box('[data-testid="book.updateProgress"]'),
    }
  })
  const heroRect = boxes.cover
  if (cdp) {
    await cdp.send('Page.stopScreencast')
    await cdp.detach().catch(() => undefined)
  }
  const record = need(await page.evaluate(() => {
    const w = window as unknown as { __warmSwipe?: WarmSwipe, __stopWarmSwipe?: () => void }
    w.__stopWarmSwipe?.()
    return w.__warmSwipe ?? null
  }))
  const commitAt = need(record.commitAt)
  const releaseAt = need(record.releaseAt)
  expect(record.stableLayers).toBe(true)
  expect(releaseAt).toBeGreaterThan(commitAt)
  const cloneAtMount = need(record.cloneAtMount)
  expect(cloneAtMount.complete).toBe(true)
  expect(cloneAtMount.naturalWidth).toBeGreaterThan(0)
  expect(cloneAtMount.currentSrc).toMatch(/warm-\d\/600x900bb\.jpg/)
  const handoffFrames = record.frames.filter((frame) => frame.instant)
  expect(handoffFrames.length).toBeGreaterThan(0)
  for (const frame of handoffFrames) expect(frame.cloneLoaded).toBe(true)
  expect(record.frames.every((frame) => !frame.handoff || frame.cloneLoaded === true)).toBe(true)

  if (browserName === 'chromium') {
    const inspected = shotFrames.filter((frame) => frame.t >= commitAt - 5 && frame.t <= releaseAt + 250)
    expect(inspected.some((frame) => frame.t >= commitAt && frame.t < releaseAt), 'captured a handoff paint').toBe(true)
    expect(inspected.some((frame) => frame.t >= releaseAt), 'captured the live glow').toBe(true)
    expect(inspected.length).toBeGreaterThan(2)
    const [expectedR, expectedG, expectedB] = need(target).rgb
    for (const frame of inspected) {
      const { data: pixels, info } = await sharp(Buffer.from(frame.data, 'base64')).removeAlpha().raw().toBuffer({ resolveWithObject: true })
      const scaleX = info.width / 390
      const scaleY = info.height / 844
      const when = `${direction} at ${frame.t} (commit ${commitAt}, release ${releaseAt})`
      const fraction = (box: typeof heroRect, matches: (r: number, g: number, b: number) => boolean) => {
        const x0 = Math.round(box.left * scaleX), x1 = Math.round((box.left + box.width) * scaleX)
        const y0 = Math.round(box.top * scaleY), y1 = Math.round((box.top + box.height) * scaleY)
        let count = 0
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            const i = (y * info.width + x) * 3
            if (matches(pixels.readUInt8(i), pixels.readUInt8(i + 1), pixels.readUInt8(i + 2))) count++
          }
        }
        return count / ((x1 - x0) * (y1 - y0))
      }
      const stripe = (y: number) => ({
        left: heroRect.left + heroRect.width * 0.25, width: heroRect.width * 0.5,
        top: heroRect.top + heroRect.height * y, height: heroRect.height * 0.05,
      })
      for (const y of [0.125, 0.725]) {
        expect(fraction(stripe(y), (r, g, b) => Math.min(r, g, b) > 200), `white stripe ${y} ${when}`).toBeGreaterThan(0.8)
        expect(fraction(stripe(y + 0.1), (r, g, b) => Math.max(r, g, b) < 60), `dark stripe ${y} ${when}`).toBeGreaterThan(0.8)
      }
      const ink = (r: number, g: number, b: number) => Math.min(r, g, b) > 115
      const amber = (r: number, g: number, b: number) => r > 165 && g > 120 && r > g + 25 && g > b + 35
      for (const name of ['genres', 'state', 'log'] as const) {
        expect(fraction(boxes[name], ink), `${name} text ${when}`).toBeGreaterThan(0.012)
      }
      expect(fraction(boxes.meter, amber), `progress fill ${when}`).toBeGreaterThan(0.1)
      expect(fraction(boxes.button, amber), `Update progress fill ${when}`).toBeGreaterThan(0.45)
      const left = Math.max(0, Math.round((heroRect.left + heroRect.width * 0.5 - 3) * scaleX))
      const top = Math.max(0, Math.round((heroRect.top + heroRect.height * 0.5 - 3) * scaleY))
      let r = 0, g = 0, b = 0
      for (let y = top; y < top + 6; y++) {
        for (let x = left; x < left + 6; x++) {
          const i = (y * info.width + x) * 3
          r += pixels.readUInt8(i); g += pixels.readUInt8(i + 1); b += pixels.readUInt8(i + 2)
        }
      }
      const mean = [r / 36, g / 36, b / 36] as const
      expect(Math.abs(mean[0] - expectedR), `cover center red at ${frame.t} (commit ${commitAt}, release ${releaseAt})`).toBeLessThan(55)
      expect(Math.abs(mean[1] - expectedG), `cover center green at ${frame.t} (commit ${commitAt}, release ${releaseAt})`).toBeLessThan(55)
      expect(Math.abs(mean[2] - expectedB), `cover center blue at ${frame.t} (commit ${commitAt}, release ${releaseAt})`).toBeLessThan(55)
    }
  }
}

test.describe('light and Reduce Motion', () => {
  test.use({ colorScheme: 'light', reducedMotion: 'reduce' })

  test('a paged handoff keeps one glow in the light theme with Reduce Motion', async ({ page, browserName }) => {
    test.setTimeout(120_000)
    const dir = join(SHOT_DIR, browserName)
    mkdirSync(dir, { recursive: true })
    const standard = await sharp(Buffer.from(svg(300, 450, 'STD', '#aa5522'))).png().toBuffer()
    await recordedShelf(page)
    await recordedApple(page)
    await page.route(/^https:\/\/is\d-ssl\.mzstatic\.com\//, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'image/png',
        headers: { 'access-control-allow-origin': '*', 'cache-control': 'no-store' },
        body: standard,
      }),
    )
    const owner = await isolatedOwner(page, 'light')
    const library = createLibrary(owner.client)
    for (let i = 0; i < 3; i++) {
      const added = await library.addToLibrary({ ...catalogueEdition(`Cover Light Swing ${i + 1}`), coverUrl: `https://is1-ssl.mzstatic.com/image/thumb/light-${i + 1}/600x900bb.jpg` }, { status: 'reading', startedOn: '2026-01-01' })
      if (added.error || !added.data) throw new Error(String(added.error))
    }
    await page.getByTestId('shell.tab.library').click()
    await page.getByTestId('library.segment.reading').click()
    await expect(page.getByTestId('library.readingCardCover')).toHaveCount(3)
    await page.getByTestId('shell.tab.home').click()
    await expect(page.getByTestId('home.readingGallery')).toHaveAttribute('data-layout', 'accordion')
    await waitForCardCovers(page, 'home.readingCardCover')
    await untilStill(page)
    const activeCard = page.getByTestId('home.readingGallery').locator('article:not([inert])')
    await activeCard.getByTestId('home.entry').click()
    await expect(page.getByTestId('book.sheet')).toBeVisible()
    await untilStill(page)
    await waitForCardCovers(page, 'book.cover')
    await expect(page.locator('[data-testid="book.sheet"] [data-cover-instant]')).toHaveCount(0, { timeout: 15_000 })
    await waitForPeekCovers(page)
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('light')

    await page.evaluate(() => {
      const original = HTMLImageElement.prototype.decode
      HTMLImageElement.prototype.decode = function (this: HTMLImageElement) {
        const hero = this.closest('[data-testid="book.sheet"] [data-testid="book.cover"]')
        if (hero && !this.closest('[data-cover-handoff]')) {
          return new Promise<void>((resolve, reject) => {
            window.setTimeout(() => {
              Promise.resolve(typeof original === 'function' ? original.call(this) : undefined).then(resolve, reject)
            }, 300)
          })
        }
        return typeof original === 'function' ? original.call(this) : Promise.resolve()
      }
    })

    const before = await page.getByTestId('book.title').textContent()
    await page.getByTestId('book.sheet.pagerNext').click()
    await expect(page.getByTestId('book.title')).not.toHaveText(before ?? '')
    await expect(page.locator('[data-cover-handoff]')).toHaveCount(1)
    await expect(page.locator('[data-testid="book.sheet"] [data-cover-instant]')).toHaveCount(1)
    const held = await page.evaluate(() => {
      const sheet = document.querySelector<HTMLElement>('[data-testid="book.sheet"]')
      const hero = sheet?.querySelector<HTMLElement>('[data-testid="book.cover"]')
      const heroHalo = hero?.querySelector<HTMLElement>('.book-sheet-cover-art .halo')
      const heroPool = hero?.querySelector<HTMLElement>('.book-sheet-cover-art .pool')
      const cloneHalo = document.querySelector<HTMLElement>('[data-cover-handoff] .halo')
      const clonePool = document.querySelector<HTMLElement>('[data-cover-handoff] .pool')
      const painted = (element: Element | null | undefined) => {
        if (!(element instanceof HTMLElement)) return false
        const style = getComputedStyle(element)
        const box = element.getBoundingClientRect()
        return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0.01 && box.width > 0 && box.height > 0
      }
      const visibility = (element: Element | null | undefined) => element ? getComputedStyle(element).visibility : null
      return {
        instant: Boolean(sheet?.querySelector('[data-cover-instant]')),
        handoff: document.querySelectorAll('[data-cover-handoff]').length,
        heroHaloVisibility: visibility(heroHalo),
        heroPoolVisibility: visibility(heroPool),
        cloneHaloVisibility: visibility(cloneHalo),
        cloneHaloOpacity: cloneHalo ? getComputedStyle(cloneHalo).opacity : null,
        paintedGlow: [heroHalo, heroPool, cloneHalo, clonePool].filter(painted).length,
      }
    })
    expect(held.handoff).toBe(1)
    expect(held.instant).toBe(true)
    expect(held.heroHaloVisibility).toBe('hidden')
    expect(held.heroPoolVisibility).toBe('hidden')
    expect(held.cloneHaloVisibility).toBe('visible')
    expect(Number(held.cloneHaloOpacity)).toBeGreaterThan(0.3)
    expect(held.paintedGlow).toBe(1)
    await page.screenshot({ path: join(dir, 'light-reduced-handoff.png') })
    await expect(page.locator('[data-testid="book.sheet"] [data-cover-instant]')).toHaveCount(0, { timeout: 10_000 })
    await expect(page.locator('[data-cover-handoff]')).toHaveCount(0)
    await untilStill(page)
    const released = await page.evaluate(() => {
      const hero = document.querySelector<HTMLElement>('[data-testid="book.sheet"] [data-testid="book.cover"]')
      const halo = hero?.querySelector<HTMLElement>('.book-sheet-cover-art .halo')
      const pool = hero?.querySelector<HTMLElement>('.book-sheet-cover-art .pool')
      return {
        haloVisibility: halo ? getComputedStyle(halo).visibility : null,
        haloOpacity: halo ? getComputedStyle(halo).opacity : null,
        haloTransitions: halo ? halo.getAnimations().filter((animation) => animation.playState === 'running').length : -1,
        poolVisibility: pool ? getComputedStyle(pool).visibility : null,
        handoff: document.querySelectorAll('[data-cover-handoff]').length,
        instant: Boolean(document.querySelector('[data-testid="book.sheet"] [data-cover-instant]')),
      }
    })
    expect(released).toMatchObject({ haloVisibility: 'visible', poolVisibility: 'visible', handoff: 0, instant: false, haloTransitions: 0 })
    expect(Number(released.haloOpacity)).toBeGreaterThan(0.3)
    await page.screenshot({ path: join(dir, 'light-reduced-released.png') })
  })
})
