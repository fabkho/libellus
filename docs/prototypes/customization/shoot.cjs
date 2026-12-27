// Run from the repository root: node docs/prototypes/customization/shoot.cjs
// Captures one 390 × 844 PNG per idea into docs/images/customization/.
// Emulate a dark device colour scheme so the follow-device default renders dark.
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require(process.env.PLAYWRIGHT || '../../../web/node_modules/@playwright/test')
const names = ['illustrated-tiles', 'live-shelf', 'colour-focus']

;(async () => {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
    await page.emulateMedia({ colorScheme: 'dark' })
    const url = pathToFileURL(path.join(__dirname, 'index.html'))
    for (const [i, name] of names.entries()) {
      url.search = `?idea=${i + 1}`
      await page.goto(url.href)
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: path.resolve(__dirname, `../../images/customization/${i + 1}-${name}.png`), animations: 'disabled' })
    }
  } finally {
    await browser.close()
  }
})()
