import { test } from './fixtures'
import { checkLibraryToolbar } from './libraryToolbarChecks'

/**
 * The Library's refined toolbar at 320/360/390 in English and German: left-spaced tabs with
 * two-digit counts, one quiet icon-only Filter & sort button, the borderless chips row, and the
 * unified friends-style Filter & sort sheet. WebKit; the same checks run in Chromium in
 * library-toolbar-chromium.spec.ts.
 */
test.describe('Library toolbar', () => {
  test.use({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference', colorScheme: 'dark' })

  test('EN: tabs, single quiet view button, chips and unified sheet fit 320/360/390', async ({ page }) => {
    test.setTimeout(180_000)
    await checkLibraryToolbar(page, 'en')
  })

  test('DE: tabs, single quiet view button, chips and unified sheet fit 320/360/390', async ({ page }) => {
    test.setTimeout(180_000)
    await checkLibraryToolbar(page, 'de')
  })
})
