import { test } from './fixtures'
import { checkLibraryToolbar } from './libraryToolbarChecks'

/**
 * The Library tabs row with the icon-only Filter and Sort buttons, at 320/360/390: WebKit.
 * The same checks run in Chromium in library-toolbar-chromium.spec.ts.
 */
test.describe('Library toolbar', () => {
  test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference', colorScheme: 'dark' })

  test('the tabs, round filter/sort buttons and chips fit one row at 320/360/390 with pressed states and no count', async ({ page }) => {
    test.setTimeout(120_000)
    await checkLibraryToolbar(page)
  })
})
