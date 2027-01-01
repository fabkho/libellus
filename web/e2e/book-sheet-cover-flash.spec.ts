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
 * The owner's two remaining 1.84.0 Book-sheet cover flashes (390 x 844, dark
 * mode, motion on): a cold first open with an uncached xl hero cover holds the
 * list artwork and its frame until the hero image is accepted, and a pager
 * settle in dark mode never paints two cover shadows behind the hero.
 */

test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference', colorScheme: 'dark' })

const SHOT_DIR = join(process.env.BOOK_SHOT_DIR ?? '/tmp/book-sheet-swipe-shots', 'cover-flash')

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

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
    const [, , width, height] = frame.heroRect as number[]
    expect(Math.abs(width / (height as number) - 0.5)).toBeLessThan(0.02)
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
      const visibility = (element: Element | null) => element ? getComputedStyle(element).visibility : null
      const painted = (element: Element | null) => {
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
      const painted = (element: Element | null) => {
        if (!(element instanceof HTMLElement)) return false
        const style = getComputedStyle(element)
        const box = element.getBoundingClientRect()
        return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0.01 && box.width > 0 && box.height > 0
      }
      const visibility = (element: Element | null) => element ? getComputedStyle(element).visibility : null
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
