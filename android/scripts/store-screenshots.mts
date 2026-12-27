/** Real dark-mode captures only. Run after play-seed.mts, before play-compose.mts (docs/ANDROID.md). */
import { api } from './play-stack.mts'
import { shots, work, type Seed } from './play-shots.mts'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import type { Page } from '@playwright/test'
import { mailCount, readMailedCode, sql } from '../../web/tests/support/stack'

const require = createRequire(new URL('../../web/package.json', import.meta.url))
const { chromium, expect } = require('@playwright/test') as typeof import('@playwright/test')
const sharp = require('sharp') as typeof import('sharp')
const { values: { base, only } } = parseArgs({ options: { base: { type: 'string' }, only: { type: 'string', multiple: true } } })
assert(base && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(base), 'Pass --base http://localhost:<port>')
for (const name of only ?? []) assert(shots.some(shot => shot.name === name), `Unknown --only shot: ${name}`)
const seed: Seed = JSON.parse(readFileSync(join(work, 'seed.json'), 'utf8'))
const raw = join(work, 'raw')
mkdirSync(raw, { recursive: true })
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })

async function signIn(email: string) {
  const page = await browser.newPage({
    baseURL: base, viewport: { width: 390, height: 844 }, deviceScaleFactor: 3,
    colorScheme: 'dark', reducedMotion: 'reduce', isMobile: true, hasTouch: true,
    serviceWorkers: 'block', locale: 'en-US', timezoneId: process.env.TZ ?? 'UTC',
  })
  page.setDefaultTimeout(15_000)
  const missing = new Set<string>()
  const loaded = new Set<string>()
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    const source = url.pathname === '/cover' ? new URL(url.searchParams.get('u')!) : url
    if (source.hostname === 'covers.openlibrary.org') {
      const key = source.origin + source.pathname.replace(/-[SM]\.jpg$/, '-L.jpg')
      const file = seed.covers[key]
      if (file) {
        loaded.add(key)
        return route.fulfill({ path: join(work, 'covers', file), contentType: 'image/jpeg', headers: { 'access-control-allow-origin': '*' } })
      }
      missing.add(key)
      return route.abort()
    }
    // Do not run external enrichment (e.g. Goodreads) through the local edge runtime.
    if (url.origin === api && url.pathname.startsWith('/functions/')) return route.abort()
    if (url.origin === base || url.origin === api) return route.continue()
    if (route.request().resourceType() === 'image') missing.add(url.hostname)
    // Only the private catalogue may return search results.
    if (['itunes.apple.com', 'openlibrary.org', 'www.googleapis.com'].includes(url.hostname)) {
      return route.fulfill({ json: { resultCount: 0, results: [], numFound: 0, docs: [], items: [] }, headers: { 'access-control-allow-origin': '*' } })
    }
    return route.abort()
  })
  await page.addInitScript(() => {
    localStorage.setItem('libellus-theme', 'dark')
    localStorage.setItem('libellus-reader', JSON.stringify({ theme: 'dark' }))
  })
  const response = await page.goto('/sign-in')
  assert((await response?.text())?.includes(api), 'Serve the Play stack build with play-stack.mts')
  const count = await mailCount(email)
  await page.getByTestId('signIn.email').fill(email)
  await page.getByTestId('signIn.submit').click()
  await page.waitForURL(/\/verify$/)
  await page.getByTestId('verify.code').fill(await readMailedCode(email, count + 1))
  await page.getByTestId('home.readingCard').first().waitFor()
  await page.waitForLoadState('networkidle')
  for (let i = 0; i < 4; i++) {
    const button = page.locator('[data-testid="featureIntro.close"]:visible, [data-testid="whatsNew.action"]:visible, [data-testid="whatsNew.close"]:visible').first()
    if (!await button.count()) break
    await button.click()
    await button.waitFor({ state: 'hidden' })
  }
  return { page, missing, loaded }
}

// Read the composited pixels, not WebGL's already-cleared drawing buffer. Exclude the card's edges.
async function shelfReady(page: Page) {
  // Inspecting a book moves the row canvas out of its card and over the viewport.
  const canvas = page.locator('canvas:visible').first()
  await expect.poll(async () => {
    const image = sharp(await canvas.screenshot({ scale: 'css' }))
    const { width, height } = await image.metadata()
    const centre = await image.extract({ left: 20, top: 40, width: width - 40, height: height - 80 }).png().toBuffer()
    const { channels } = await sharp(centre).stats()
    return Math.max(...channels.slice(0, 3).map(c => c.stdev))
  }, { timeout: 30_000, message: 'Regal shelf canvas stayed blank' }).toBeGreaterThan(18)
}

async function checkImages(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready
    for (const el of document.querySelectorAll('img, [data-cover]')) {
      const r = el.getBoundingClientRect()
      if (!r.width || !r.height || r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight) continue
      if (!(el instanceof HTMLImageElement)) {
        const art = el.querySelector('img:not([aria-hidden])')
        if (!art || Number(getComputedStyle(art).opacity) < 0.99) throw Error('Placeholder cover on screen')
        continue
      }
      const img = el
      await img.decode()
      if (!img.complete || !img.naturalWidth) throw Error('Unloaded image')
      if (img.closest('[data-cover]') && (img.naturalWidth < 150 || (() => {
        try {
          return new URL(img.currentSrc).hostname !== 'covers.openlibrary.org'
        } catch {
          return true
        }
      })())) throw Error('Unexpected cover')
    }
  })
}

try {
  const pages = new Map<string, Awaited<ReturnType<typeof signIn>>>()
  for (const shot of shots) {
    if (only && !only.includes(shot.name)) continue
    console.log('Capturing', shot.name)
    const email = ['book', 'reader', 'search'].includes(shot.name) ? seed.readerEmail : seed.viewer
    if (!pages.has(email)) pages.set(email, await signIn(email))
    const { page, loaded, missing } = pages.get(email)!
    loaded.clear()
    missing.clear()
    await page.goto(shot.route(seed))
    try {
      await shot.ready(page)
      await page.waitForLoadState('networkidle')
      if (shot.name === 'shelf' || shot.name === 'pick') await shelfReady(page)
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
      await expect(page.locator('[data-testid="featureIntro.close"]:visible, [data-testid="whatsNew.action"]:visible')).toHaveCount(0)
      await checkImages(page)
      assert(!missing.size, 'Missing cached images: ' + [...missing].join(', '))
      console.log(shot.name, loaded.size, 'distinct cover requests')
      const png = await page.screenshot({ animations: 'disabled', caret: 'hide' })
      if (shot.name === 'reader') {
        const fraction = Number(await page.getByTestId('reader').getAttribute('data-fraction'))
        assert(fraction > 0 && fraction < 1)
        await page.getByTestId('reader.back').click()
        await expect.poll(async () => {
          const rows = await sql(
            `select 1 from public.reader_places p join public.reading_sessions s using (entry_id)
              where p.entry_id = $1 and abs(p.fraction - $2) < 0.001 and s.progress_percent = $3`,
            [seed.readerEntry, fraction, Math.round(fraction * 100)],
          )
          return rows.length
        }, { message: 'EPUB place and reading progress did not sync' }).toBe(1)
      }
      writeFileSync(join(raw, shot.name + '.png'), png)
    } catch (error) {
      console.error(`Capture failed: ${shot.name}`)
      throw error
    }
  }
} finally {
  await browser.close()
}
