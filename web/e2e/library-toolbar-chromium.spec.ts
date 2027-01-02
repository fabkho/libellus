import { test } from './fixtures'
import { checkLibraryToolbar } from './libraryToolbarChecks'

/** The Library refined toolbar at 320/360/390 in English and German: Chromium. */
test.use({
  browserName: 'chromium',
  viewport: { width: 390, height: 844 },
  reducedMotion: 'no-preference',
  colorScheme: 'dark',
  launchOptions: { args: ['--disable-features=LocalNetworkAccessChecks'] },
})

test('EN: tabs, single quiet view button, chips and unified sheet fit 320/360/390', async ({ page }) => {
  test.setTimeout(180_000)
  await checkLibraryToolbar(page, 'en')
})

test('DE: tabs, single quiet view button, chips and unified sheet fit 320/360/390', async ({ page }) => {
  test.setTimeout(180_000)
  await checkLibraryToolbar(page, 'de')
})
