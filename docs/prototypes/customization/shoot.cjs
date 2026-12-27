// Run from the repository root: node docs/prototypes/customization/shoot.cjs
// Captures five 390 × 844 PNGs into docs/images/customization/.
// Emulate a dark device colour scheme so the follow-device default renders dark.
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require(process.env.PLAYWRIGHT || '../../../web/node_modules/@playwright/test')
const captures = [
  ['?idea=1', '1-illustrated-tiles'],
  ['?idea=2&reading=1', '2-live-shelf-spine-shelf'],
  ['?idea=2&reading=2', '2-live-shelf-progress-board'],
  ['?idea=2&reading=3', '2-live-shelf-page-deck'],
  ['?idea=3', '3-colour-focus'],
]

;(async () => {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
    await page.emulateMedia({ colorScheme: 'dark' })
    const url = pathToFileURL(path.join(__dirname, 'index.html'))
    for (const [query, name] of captures) {
      url.search = query
      await page.goto(url.href)
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: path.resolve(__dirname, `../../images/customization/${name}.png`), animations: 'disabled' })
    }
  } finally {
    await browser.close()
  }
})()
