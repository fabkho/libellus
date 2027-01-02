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

type CoverFrame = {
  title: string | null
  translate: string
  settling: boolean
  instant: boolean
  box: number[] | null
  imgOpacity: string | null
  haloOpacity: string | null
  poolOpacity: string | null
  haloVisibility: string | null
  poolVisibility: string | null
  cloneHaloOpacity: string | null
  cloneHaloVisibility: string | null
  paintedGlow: number
  fade: number[] | null
  mask: string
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

async function coverPixel(page: Page, selector: string) {
  const box = await page.locator(selector).boundingBox()
  if (!box) throw new Error('expected a hero cover box')
  const png = await page.screenshot({ clip: { x: Math.floor(box.x + box.width / 2), y: Math.floor(box.y + box.height * 0.15), width: 2, height: 2 } })
  const { data } = await sharp(png).raw().toBuffer({ resolveWithObject: true })
  return { red: data[0] ?? 0, green: data[1] ?? 0, blue: data[2] ?? 0 }
}
async function waitForCovers(page: Page) {
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('[data-cover] img:not(.halo):not(.backing)')]
    .filter((img) => img.getBoundingClientRect().width > 0)
    .every((img) => img.complete && img.naturalWidth > 0 && getComputedStyle(img).opacity === '1'))
}

/**
 * Waits until the sheet hero's own cover transitions (opacity, halo, pool)
 * have finished. `untilStill` follows the app's `data-moving` markers; a cover
 * transition runs without one, and CI can be slow enough that a fixed sleep is
 * either wasted or too short. Scoped to the cover so the sheet's decorative
 * entry animations are not waited on.
 */
async function waitForCoverAnimations(page: Page) {
  const cover = page.getByTestId('book.sheet').locator('[data-testid="book.cover"]')
  await expect.poll(() => cover.evaluate((element) => element.getAnimations({ subtree: true })
    .every((animation) => animation.playState === 'finished' || animation.playState === 'idle'))).toBe(true)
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
  await page.evaluate(() => {
    const w = window as unknown as {
      __openFrames?: { sheet: boolean, fade: boolean, moving: boolean }[]
      __sampleOpenFrame?: () => void
      __stopOpenFrames?: () => void
    }
    w.__openFrames = []
    const sample = () => {
      const sheet = document.querySelector<HTMLElement>('[data-testid="book.sheet"]')
      const fade = document.querySelector('[data-testid="book.sheet.bottomFade"]')
      const frames = (w.__openFrames = w.__openFrames ?? [])
      frames.push({ sheet: Boolean(sheet), fade: Boolean(fade), moving: sheet?.hasAttribute('data-moving') ?? false })
    }
    w.__sampleOpenFrame = sample
    // A fixed timer, not requestAnimationFrame alone: under CI load painted frames can be
    // hundreds of ms apart and miss the opening handover, while a timer still ticks.
    sample()
    const timer = window.setInterval(sample, 16)
    w.__stopOpenFrames = () => window.clearInterval(timer)
  })
  await activeCard.getByTestId('home.entry').click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await expect(page).toHaveURL(/\/book\/[0-9a-f-]{36}$/)
  await untilStill(page)
  await expect(page.getByTestId('book.title')).toHaveText(need(activeBook).title)
  await expect(page.getByTestId('book.sheet.pagerNext')).toBeVisible()
  await waitForCovers(page)
  await waitForCoverAnimations(page)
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
  const openFrames = await page.evaluate(() => {
    const w = window as unknown as {
      __openFrames?: { sheet: boolean, fade: boolean, moving: boolean }[]
      __sampleOpenFrame?: () => void
      __stopOpenFrames?: () => void
    }
    w.__sampleOpenFrame?.()
    const frames = w.__openFrames ?? []
    w.__stopOpenFrames?.()
    return frames
  })
  expect(openFrames.some((frame) => frame.sheet && !frame.fade)).toBe(true)
  expect(openFrames.every((frame) => !frame.fade || (frame.sheet && !frame.moving))).toBe(true)
  expect(openFrames[openFrames.length - 1]).toMatchObject({ sheet: true, fade: true, moving: false })
  const fadeBase = await fade.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    const style = getComputedStyle(element)
    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, height: rect.height, background: style.backgroundImage, position: style.position, zIndex: Number(style.zIndex), pointerEvents: style.pointerEvents, className: element.className }
  })
  expect(fadeBase.position).toBe('fixed')
  expect(fadeBase.className).toContain('screen-bottom')
  expect(fadeBase.bottom).toBeCloseTo(844, 0)
  expect(fadeBase.left).toBeCloseTo(16, 0)
  expect(fadeBase.right).toBeCloseTo(374, 0)
  expect(fadeBase.height).toBeGreaterThan(60)
  expect(fadeBase.background).toContain('linear-gradient')
  expect(fadeBase.pointerEvents).toBe('none')
  const fadeA11y = await fade.evaluate((element) => ({
    ariaHidden: element.getAttribute('aria-hidden'),
    inert: element.hasAttribute('inert'),
    pointerEvents: getComputedStyle(element).pointerEvents,
  }))
  expect(fadeA11y).toEqual({ ariaHidden: 'true', inert: true, pointerEvents: 'none' })
  const glassOff = await page.evaluate(() => {
    const root = document.documentElement
    const previous = root.dataset.glass
    root.dataset.glass = 'off'
    const element = document.querySelector<HTMLElement>('[data-testid="book.sheet.bottomFade"]')
    const result = element ? { opacity: getComputedStyle(element).opacity, background: getComputedStyle(element).backgroundImage } : null
    if (previous === undefined) delete root.dataset.glass
    else root.dataset.glass = previous
    return result
  })
  expect(glassOff?.opacity).toBe('1')
  expect(glassOff?.background).toContain('linear-gradient')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(fade).toBeVisible()
  const reduced = await fade.evaluate((element) => ({ opacity: getComputedStyle(element).opacity, background: getComputedStyle(element).backgroundImage }))
  expect(reduced.opacity).toBe('1')
  expect(reduced.background).toContain('linear-gradient')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect.poll(() => page.getByTestId('book.sheet').locator('[data-sheet-body]').evaluate((element) => getComputedStyle(element).maskImage)).toBe('none')
  await page.screenshot({ path: join(dir, 'book-sheet-idle.png') })

  // Sample every 16 ms on a fixed timer, not rAF: under CI load painted frames can be hundreds
  // of ms apart, so a rAF sampler misses handovers (only 8 frames vs the 30 threshold). The
  // settling attribute is also sampled directly so a fast commit cannot pass between timer ticks.
  await page.evaluate(() => {
    const w = window as unknown as {
      __frames?: CoverFrame[]
      __sampleFrame?: () => void
      __stopFrames?: () => void
    }
    w.__frames = []
    const sample = () => {
      const sheet = document.querySelector<HTMLElement>('[data-testid="book.sheet"]')
      const cover = sheet?.querySelector<HTMLElement>('[data-testid="book.cover"]')
      const img = cover?.querySelector<HTMLElement>('[data-cover] img:not(.halo):not(.backing)')
      const halo = cover?.querySelector<HTMLElement>('.book-sheet-cover-art .halo')
      const pool = cover?.querySelector<HTMLElement>('.book-sheet-cover-art .pool')
      const cloneHalo = document.querySelector<HTMLElement>('[data-cover-handoff] .halo')
      const clonePool = document.querySelector<HTMLElement>('[data-cover-handoff] .pool')
      const box = cover?.getBoundingClientRect()
      const fadeEl = document.querySelector<HTMLElement>('[data-testid="book.sheet.bottomFade"]')
      const fadeBox = fadeEl?.getBoundingClientRect()
      const body = sheet?.querySelector<HTMLElement>('[data-sheet-body]')
      const opacity = (element: HTMLElement | null) => (element ? getComputedStyle(element).opacity : null)
      const visibility = (element: HTMLElement | null) => (element ? getComputedStyle(element).visibility : null)
      const painted = (element: HTMLElement | null) => {
        if (!element) return false
        const style = getComputedStyle(element)
        const rect = element.getBoundingClientRect()
        return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0.01 && rect.width > 0 && rect.height > 0
      }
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
        haloVisibility: visibility(halo),
        poolVisibility: visibility(pool),
        cloneHaloOpacity: opacity(cloneHalo),
        cloneHaloVisibility: visibility(cloneHalo),
        paintedGlow: [halo, pool, cloneHalo, clonePool].filter(painted).length,
        fade: fadeBox ? [fadeBox.left, fadeBox.right, fadeBox.top, fadeBox.bottom, fadeBox.height] : null,
        mask: body ? getComputedStyle(body).maskImage : null,
      })
    }
    w.__sampleFrame = sample
    const timer = window.setInterval(sample, 16)
    const settlingObserver = new MutationObserver((records) => {
      if (records.some((record) => record.attributeName === 'data-book-pager-settling')) sample()
    })
    settlingObserver.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-book-pager-settling'] })
    sample()
    w.__stopFrames = () => {
      window.clearInterval(timer)
      settlingObserver.disconnect()
    }
  })

  await page.getByTestId('book.sheet.pagerNext').click()
  await expect.poll(() => page.evaluate(() => {
    const w = window as unknown as { __frames?: CoverFrame[], __sampleFrame?: () => void }
    w.__sampleFrame?.()
    return (w.__frames ?? []).some((frame) => frame.settling)
  }), { timeout: 10_000 }).toBe(true)
  await expect(page.getByTestId('book.title')).toHaveText(secondTitle)
  await expect(page.getByTestId('book.sheet')).not.toHaveAttribute('data-book-pager-settling')
  await expect(page.locator('[data-testid="book.sheet"] [data-cover-instant]')).toHaveCount(0, { timeout: 15_000 })
  await waitForCoverAnimations(page)
  await page.evaluate(() => { (window as unknown as { __sampleFrame?: () => void }).__sampleFrame?.() })

  // Drag to the next tall Book while the pager is settled; sample the handover.
  await page.mouse.move(310, 420)
  await page.mouse.down()
  await page.mouse.move(170, 420, { steps: 6 })
  await expect.poll(() => page.evaluate(() => {
    const w = window as unknown as { __frames?: CoverFrame[], __sampleFrame?: () => void }
    w.__sampleFrame?.()
    return (w.__frames ?? []).some((frame) => frame.translate !== '')
  }), { timeout: 10_000 }).toBe(true)
  await expect(page.getByTestId('book.sheet.bottomFade')).toBeVisible()
  await page.screenshot({ path: join(dir, 'book-sheet-mid-swipe.png') })
  await page.mouse.move(60, 420, { steps: 4 })
  await page.mouse.up()
  await expect(page.getByTestId('book.title')).toHaveText(thirdTitle)
  await untilStill(page)
  await expect(page.getByTestId('book.sheet')).not.toHaveAttribute('data-book-pager-settling')
  await expect(page.locator('[data-testid="book.sheet"] [data-cover-instant]')).toHaveCount(0, { timeout: 15_000 })
  await waitForCoverAnimations(page)
  await page.evaluate(() => { (window as unknown as { __sampleFrame?: () => void }).__sampleFrame?.() })
  await page.screenshot({ path: join(dir, 'book-sheet-paged.png') })

  const frames = await page.evaluate(() => {
    const w = window as unknown as { __frames?: CoverFrame[], __stopFrames?: () => void }
    const collected = w.__frames ?? []
    w.__stopFrames?.()
    return collected
  })
  expect(frames.length).toBeGreaterThan(30)
  expect(frames.some((frame) => frame.settling || frame.translate !== '')).toBe(true)
  expect(new Set(frames.map((frame) => frame.title)).size).toBeGreaterThanOrEqual(3)
  const kinds = new Map(books.map((book) => [book.title, book.kind]))
  for (const frame of frames) {
    const title = need(frame.title)
    expect(kinds.has(title)).toBe(true)
    const imgOpacity = need(frame.imgOpacity)
    expect(Number(imgOpacity)).toBeGreaterThanOrEqual(0.99)
    expect(frame.paintedGlow).toBeLessThanOrEqual(1)
    if (frame.instant) {
      expect(frame.haloVisibility).toBe('hidden')
      expect(frame.poolVisibility).toBe('hidden')
    } else {
      expect(frame.haloVisibility).toBe('visible')
      if (frame.haloOpacity !== null) expect(Math.abs(Number(frame.haloOpacity) - haloBase)).toBeLessThan(0.02)
      if (frame.poolOpacity !== null) expect(Number(frame.poolOpacity)).toBeLessThanOrEqual(0.01)
    }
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
  const handoffFrames = frames.filter((frame) => frame.instant)
  expect(handoffFrames.length).toBeGreaterThan(0)
  expect(handoffFrames.some((frame) => frame.cloneHaloVisibility === 'visible' && frame.paintedGlow === 1)).toBe(true)
  expect(frames.every((frame) => frame.paintedGlow <= 1)).toBe(true)

  // A neighbouring Book's own page key opened the sheet; paging changed the address at once.
  expect(firstKey).not.toBe('')
  expect(secondKey).not.toBe(firstKey)
  expect(thirdKey).not.toBe(secondKey)
  await page.evaluate(() => {
    const w = window as unknown as { __closeFrames?: { sheet: boolean, fade: boolean }[] }
    w.__closeFrames = []
    const button = document.querySelector<HTMLElement>('[data-testid="book.sheet.close"]')
    button?.addEventListener('click', () => {
      const sample = () => {
        const sheet = document.querySelector('[data-testid="book.sheet"]')
        const fade = document.querySelector('[data-testid="book.sheet.bottomFade"]')
        const frames = (w.__closeFrames = w.__closeFrames ?? [])
        frames.push({ sheet: Boolean(sheet), fade: Boolean(fade) })
      }
      // A timer starts after the click's microtasks (Vue has removed the fade with the
      // closing sheet) and keeps sampling until the sheet is gone, instead of depending
      // on how many paint frames the browser manages under load.
      window.setTimeout(() => {
        sample()
        const timer = window.setInterval(() => {
          sample()
          if (!document.querySelector('[data-testid="book.sheet"]')) window.clearInterval(timer)
        }, 16)
      }, 0)
    }, { capture: true })
  })
  await page.getByTestId('book.sheet.close').click()
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  const closeFrames = await page.evaluate(() => (window as unknown as { __closeFrames?: { sheet: boolean, fade: boolean }[] }).__closeFrames ?? [])
  expect(closeFrames.some((frame) => frame.sheet)).toBe(true)
  expect(closeFrames.some((frame) => frame.fade)).toBe(false)
})

test('blank primary followed by a delayed fallback keeps the peek artwork painted until the hero is ready', async ({ page, browserName }) => {
  test.setTimeout(120_000)
  const dir = join(SHOT_DIR, browserName)
  mkdirSync(dir, { recursive: true })
  const standard = await sharp(Buffer.from(svg(300, 450, 'STD', '#aa5522'))).png().toBuffer()
  const tallB = await sharp(Buffer.from(svg(300, 600, 'BLANK', '#1458c8'))).png().toBuffer()
  const blank = await sharp({ create: { width: 1, height: 1, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 0 } } }).png().toBuffer()
  await recordedShelf(page)
  await recordedApple(page)
  await page.route(/^https:\/\/is\d-ssl\.mzstatic\.com\//, (route) => {
    const url = route.request().url()
    const headers = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' }
    if (!url.includes('blankfallback')) return route.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: standard })
    if (url.includes('120x180bb.jpg')) return route.fulfill({ status: 200, contentType: 'image/png', headers, body: tallB })
    return route.fulfill({ status: 200, contentType: 'image/png', headers, body: blank })
  })

  const owner = await isolatedOwner(page)
  const library = createLibrary(owner.client)
  const add = async (title: string, marker: string) => {
    const base = catalogueEdition(title)
    const added = await library.addToLibrary({ ...base, coverUrl: `https://is1-ssl.mzstatic.com/image/thumb/${marker}/600x900bb.jpg` }, { status: 'reading', startedOn: '2026-01-01' })
    if (added.error || !added.data) throw new Error(String(added.error))
    return { key: added.data.book.id, title: added.data.book.title }
  }
  const bookA = await add('Fallback Plain', 'plain-fallback-a')
  const bookB = await add('Fallback Blank', 'blankfallback')

  await page.getByTestId('shell.tab.library').click()
  await expect(page).toHaveURL(/\/library\/?$/)
  await untilStill(page)
  await page.getByTestId('library.segment.reading').click()
  await expect(page.getByTestId('library.entry')).toHaveCount(2)
  await waitForCovers(page)
  await page.getByTestId('library.entry').filter({ hasText: bookA.title }).click()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/book/${bookA.key}$`))
  await untilStill(page)
  await expect(page.getByTestId('book.title')).toHaveText(bookA.title)

  const nextPeek = page.getByTestId('book.sheet.peekNext')
  const prevPeek = page.getByTestId('book.sheet.peekPrev')
  let side: 'next' | 'prev'
  if ((await nextPeek.count()) && (await nextPeek.getAttribute('data-key')) === bookB.key) side = 'next'
  else if ((await prevPeek.count()) && (await prevPeek.getAttribute('data-key')) === bookB.key) side = 'prev'
  else throw new Error('Book B is not the active pager neighbour')
  const peek = page.getByTestId(side === 'next' ? 'book.sheet.peekNext' : 'book.sheet.peekPrev')
  await expect(peek).toBeVisible()
  await page.waitForFunction((which) => {
    const card = document.querySelector(`[data-testid="book.sheet.peek${which === 'next' ? 'Next' : 'Prev'}"]`)
    const img = card?.querySelector<HTMLImageElement>('[data-cover] img:not(.halo):not(.backing)')
    return Boolean(img && img.complete && img.naturalWidth >= 16 && img.naturalHeight >= 16 && getComputedStyle(img).opacity === '1')
  }, side)

  // The fallback image is already in the page's cache after the peek; hold its decode for the committed
  // body's own hero behind a gate so the blank 1 x 1 primary cannot release the handoff and the real
  // image stays not ready until the test releases it (no timing race with a fixed delay).
  await page.evaluate(() => {
    const w = window as unknown as { __releaseHeroDecode?: () => void }
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    w.__releaseHeroDecode = () => release()
    const original = HTMLImageElement.prototype.decode
    HTMLImageElement.prototype.decode = function (this: HTMLImageElement) {
      const activeHero = this.closest('[data-testid="book.sheet"] [data-testid="book.cover"]')
      if (activeHero && !this.closest('[data-cover-handoff]') && this.currentSrc.includes('120x180bb.jpg')) {
        return gate.then(() => (typeof original === 'function' ? original.call(this) : undefined))
      }
      return typeof original === 'function' ? original.call(this) : Promise.resolve()
    }
  })

  await page.getByTestId(side === 'next' ? 'book.sheet.pagerNext' : 'book.sheet.pagerPrev').click()
  await expect(page.getByTestId('book.title')).toHaveText(bookB.title)
  const handoff = page.locator('[data-cover-handoff]')
  await expect(handoff).toHaveCount(1)
  const heroState = await page.evaluate(() => {
    const sheet = document.querySelector('[data-testid="book.sheet"]')
    const hero = sheet?.querySelector('[data-testid="book.cover"]')
    const img = hero?.querySelector('[data-cover] img:not(.halo):not(.backing)')
    const halo = hero?.querySelector<HTMLElement>('.book-sheet-cover-art .halo')
    const pool = hero?.querySelector<HTMLElement>('.book-sheet-cover-art .pool')
    const cloneHalo = document.querySelector<HTMLElement>('[data-cover-handoff] .halo')
    return {
      loadedClass: img instanceof HTMLElement ? img.classList.contains('opacity-100') : false,
      computedOpacity: img instanceof HTMLElement ? getComputedStyle(img).opacity : null,
      instant: Boolean(sheet?.querySelector('[data-cover-instant]')),
      haloVisibility: halo ? getComputedStyle(halo).visibility : null,
      poolVisibility: pool ? getComputedStyle(pool).visibility : null,
      cloneHaloVisibility: cloneHalo ? getComputedStyle(cloneHalo).visibility : null,
    }
  })
  expect(heroState.instant).toBe(true)
  expect(heroState.loadedClass).toBe(false)
  expect(heroState.computedOpacity).toBe('1')
  expect(heroState.haloVisibility).toBe('hidden')
  expect(heroState.poolVisibility).toBe('hidden')
  expect(heroState.cloneHaloVisibility).toBe('visible')
  const heroPixel = () => coverPixel(page, '[data-testid="book.sheet"] [data-testid="book.cover"]')
  const first = await heroPixel()
  expect(first.blue).toBeGreaterThan(first.red + 80)
  expect(first.blue).toBeGreaterThan(140)
  await page.screenshot({ path: join(dir, 'blank-fallback-handoff.png') })
  const second = await heroPixel()
  expect(second.blue).toBeGreaterThan(second.red + 80)
  expect(await handoff.count()).toBe(1)
  await page.evaluate(() => (window as unknown as { __releaseHeroDecode?: () => void }).__releaseHeroDecode?.())
  await expect(handoff).toHaveCount(0, { timeout: 8000 })
  await untilStill(page)
  await waitForCovers(page)
  expect(await page.getByTestId('book.sheet').locator('[data-testid="book.cover"] [data-cover] img:not(.halo):not(.backing)').evaluate((img) => img.classList.contains('opacity-100'))).toBe(true)
  expect(await page.getByTestId('book.sheet').locator('[data-testid="book.cover"] .book-sheet-cover-art .halo').evaluate((el) => getComputedStyle(el).visibility)).toBe('visible')
  const final = await heroPixel()
  expect(final.blue).toBeGreaterThan(final.red + 80)
  await page.screenshot({ path: join(dir, 'blank-fallback-final.png') })
})

test('direct /book/:key opens the sheet with a tall cover fitted', async ({ page, browserName }) => {
  test.setTimeout(120_000)
  const dir = join(SHOT_DIR, browserName)
  mkdirSync(dir, { recursive: true })
  const tall = await sharp(Buffer.from(svg(300, 600, 'TALL', '#2255aa'))).png().toBuffer()
  await recordedShelf(page)
  await recordedApple(page)
  await page.route(/^https:\/\/is\d-ssl\.mzstatic\.com\//, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/png',
      headers: { 'access-control-allow-origin': '*' },
      body: tall,
    }),
  )
  const owner = await isolatedOwner(page)
  const library = createLibrary(owner.client)
  const base = catalogueEdition('Standalone Tall Cover')
  const added = await library.addToLibrary({ ...base, coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/standalone-tall/600x900bb.jpg' }, { status: 'reading', startedOn: '2026-01-01' })
  if (added.error || !added.data) throw new Error(String(added.error))
  await page.goto(`/book/${added.data.book.id}`)
  await expect(page.getByTestId('book.hero')).toBeVisible()
  await expect(page.getByTestId('book.sheet')).toBeVisible()
  await expect(page.getByTestId('book.back')).toHaveCount(0)
  await waitForCovers(page)
  const geometry = await coverGeometry(page.getByTestId('book.cover'))
  expect(geometry.natural).not.toBeNull()
  const naturalRatio = (geometry.natural?.[0] ?? 0) / (geometry.natural?.[1] ?? 1)
  expect(naturalRatio).toBeCloseTo(0.5, 2)
  const [, , width, height] = geometry.frame
  expect(height).toBeGreaterThan(280)
  expect(height).toBeLessThanOrEqual(312)
  expect(width).toBeLessThanOrEqual(212)
  expect(width / height).toBeCloseTo(0.5, 1)
  expect(geometry.cover[2] / geometry.cover[3]).toBeCloseTo(0.5, 1)
  const pixel = await coverPixel(page, '[data-testid="book.cover"]')
  expect(pixel.blue).toBeGreaterThan(pixel.red + 60)
  await page.screenshot({ path: join(dir, 'direct-book-sheet-tall.png') })
  await page.getByTestId('book.sheet.close').click()
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
})
