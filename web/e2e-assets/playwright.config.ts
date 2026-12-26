import { defineConfig } from '@playwright/test'

// Standalone: the deploy fixture needs Chromium and a static file server, not
// the app's Supabase stack, test members, or a Nuxt build.
export default defineConfig({
  testDir: '.',
  outputDir: '../test-results/pages-assets',
  use: { browserName: 'chromium', serviceWorkers: 'allow' },
})
