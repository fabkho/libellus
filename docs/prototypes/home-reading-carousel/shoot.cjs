// Run from anywhere with the web workspace dependencies and Playwright Chromium installed.
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require(process.env.PLAYWRIGHT || '../../../web/node_modules/@playwright/test')
const names = ['accordion', 'depth', 'swap', 'filmstrip', 'folio']

;(async () => {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
    const url = pathToFileURL(path.join(__dirname, 'index.html'))
    for (const [i, name] of names.entries()) {
      url.search = `?idea=${i + 1}`
      await page.goto(url.href)
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: path.resolve(__dirname, `../../images/home-reading-carousel/${i + 1}-${name}.png`), animations: 'disabled' })
    }
  } finally {
    await browser.close()
  }
})()
