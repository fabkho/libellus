/** Lamplit display. No server, stack, network or edits to the app captures. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { shots, work } from './play-shots.mts'

const web = new URL('../../web/', import.meta.url)
const require = createRequire(new URL('package.json', web))
const { chromium } = require('@playwright/test') as typeof import('@playwright/test')
const sharp = require('sharp') as typeof import('sharp')
const out = fileURLToPath(new URL('../../docs/play/', import.meta.url))
const review = join(work, 'review')
mkdirSync(review, { recursive: true })

function checkIcon() {
  const sha = createHash('sha256').update(readFileSync(join(out, 'icon-512.png'))).digest('hex')
  assert.equal(sha, 'c03c02dede49be2deac97ef748990fbbed3c19ccad75d60ac78d351c593cffe7', 'Store icon changed')
}
checkIcon()
const font = (file: string) => readFileSync(new URL('node_modules/@fontsource/' + file, web)).toString('base64')
const style = `<!doctype html><meta charset="utf-8"><style>
  @font-face { font-family: Newsreader; font-style: italic; src: url(data:font/woff2;base64,${font('newsreader/files/newsreader-latin-400-italic.woff2')}) }
  @font-face { font-family: Mono; src: url(data:font/woff2;base64,${font('geist-mono/files/geist-mono-latin-400-normal.woff2')}) }
  body { margin: 0; height: 100vh; display: grid; place-items: center; color: #f1e3c8;
    background: radial-gradient(70% 45% at 68% 18%, rgba(239,183,104,.16), transparent 70%), #0e0c0a; }
  header { position: absolute; inset: 88px 90px auto; text-align: center; }
  small { display: block; font: 22px/28px Mono; opacity: .55; letter-spacing: .32em; padding-left: .32em; }
  h1 { margin: 24px 0 0; font: italic 64px/1.1 Newsreader; text-wrap: balance; }
  section { position: absolute; left: 180px; top: 330px; width: 720px; height: 1558px; box-sizing: border-box;
    background: #1b1815; border: 14px solid #1b1815; border-radius: 96px;
    box-shadow: 0 28px 80px #000b, 0 0 100px #efb7680d, 0 0 0 1px #f1e3c81a; }
  section img, section::after { position: absolute; inset: 0; width: 100%; height: 100%; border-radius: 82px; }
  section::after { content: ''; box-shadow: inset 0 0 0 1px rgba(241,227,200,.10); }
  .pair section { left: 36px; top: 344px; transform-origin: top left; transform: scale(.68); }
  .pair section + section { left: 554px; top: 696px; }
  main { display: flex; gap: 56px; align-items: center; font: italic 108px/1 Newsreader; }
  main img { width: 200px; height: 200px; border-radius: 44px; }
</style>`

const browser = await chromium.launch()
const page = await browser.newPage()
const tiles: { input: Buffer; left: number; top: number }[] = []
async function render(file: string, width: number, height: number, html: string) {
  await page.setViewportSize({ width, height })
  await page.setContent(style + html)
  await page.evaluate(async () => {
    await document.fonts.ready
    await Promise.all([...document.images].map(image => image.decode()))
    if ([...document.fonts].some(font => font.status === 'error')) throw Error('Missing composition font')
    const headline = document.querySelector('header')
    const phones = document.querySelectorAll('section')
    const margin = phones.length > 1 ? 32 : 90
    for (const section of phones) {
      if (!headline) throw Error('Missing headline')
      const phone = section.getBoundingClientRect()
      const copy = headline.getBoundingClientRect()
      if (phone.left < margin || phone.right > innerWidth - margin || phone.top < 0 || phone.bottom > innerHeight - 32 ||
          copy.bottom >= phone.top || copy.height > 194 || headline.scrollWidth > copy.width) throw Error('Invalid phone or headline bounds')
    }
    const lockup = document.querySelector('main')?.getBoundingClientRect()
    if (lockup && (lockup.left < 60 || lockup.right > innerWidth - 60)) throw Error('Lockup too wide')
  })
  const image = await page.screenshot()
  const path = join(out, file)
  const info = await sharp(image).removeAlpha().toColourspace('srgb').png().toFile(path)
  assert(info.width === width && info.height === height && info.size < 8_000_000, file)
  console.log(file, info.width, info.height, info.size)
  return image
}

async function phone(name: string) {
  const raw = sharp(join(work, 'raw', name + '.png'))
  const { width, height } = await raw.metadata()
  assert(width === 1170 && height === 2532, 'Expected 390 × 844 at DPR 3: ' + name)
  // Pad the bezel aperture instead of stretching or cropping the screen.
  const screen = await raw.resize(692).extend({
    top: 16, bottom: 16, background: '#0e0c0a', extendWith: name === 'book' || name === 'pick' ? 'copy' : 'background',
  }).png().toBuffer()
  return `<section><img src="data:image/png;base64,${screen.toString('base64')}"></section>`
}

try {
  for (const [i, shot] of shots.entries()) {
    const screen = await phone(shot.name)
    const image = await render(`phone-${i + 1}-${shot.name}.png`, 1080, 1920, `
      <header><small>BETTERREADS</small><h1>${shot.headline}</h1></header>
      ${shot.name === 'pick' ? `<div class="pair">${await phone('pick-rest')}${screen}</div>` : screen}`)
    tiles.push({ input: await sharp(image).resize(360).toBuffer(), left: (i % 3) * 368, top: Math.floor(i / 3) * 648 })
  }
  const icon = readFileSync(new URL('../../design/icons/app/icon.svg', import.meta.url)).toString('base64')
  const feature = await render('feature-graphic.png', 1024, 500, `
    <main>BetterReads<img src="data:image/svg+xml;base64,${icon}"></main>`)
  tiles.push({ input: await sharp(feature).resize(640).toBuffer(), left: 412, top: 1460 })
  await sharp({ create: { width: 1096, height: 1936, channels: 3, background: '#28221b' } })
    .composite(tiles).png().toFile(join(review, 'contact-sheet.png'))
  checkIcon()
} finally {
  await browser.close()
}
