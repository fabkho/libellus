import { randomUUID } from 'node:crypto'
import { defineConfig, devices } from '@playwright/test'
import { stack } from '../tests/support/stack'

for (const url of [stack.url, stack.dbUrl, stack.mailUrl]) {
  if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname)) {
    throw new Error('The PWA update gate requires a loopback Supabase and Mailpit stack.')
  }
}

process.env.LIBELLUS_TEST_RUN ??= `pwa${randomUUID().slice(0, 5)}`

// Real built PWA, two deployments on one loopback origin. Run serially on its
// own port; this gate is separate from the user flows' shared static server.
export default defineConfig({
  testDir: '.',
  outputDir: '../test-results/pwa-update',
  globalTeardown: '../e2e/global-teardown.ts',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    ...devices['Pixel 7'],
    baseURL: `http://127.0.0.1:${process.env.LIBELLUS_UPDATE_FIXTURE_PORT ?? 3106}`,
    browserName: 'chromium',
    reducedMotion: 'reduce',
    serviceWorkers: 'allow',
    trace: 'retain-on-failure',
  },
})
