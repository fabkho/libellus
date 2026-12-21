import { expect, test } from './fixtures'

/**
 * Regression for release run 50914416049: the app's CSP reporting endpoint is absolute
 * (`https://betterreads.de/csp-report`), and a violation report tripped `noLiveApis`, failing every
 * flow whose page reported one. The fixture answers reporting requests with 204 before its guard, so
 * this fetch succeeds and the test's own `noLiveApis` teardown sees nothing to fail on; without the
 * stub, the guard would abort it, reject the fetch, and report the request as live.
 */
test('a CSP report POST to production’s endpoint is answered locally and is harmless', async ({ page }) => {
  const type = await page.evaluate(async () => {
    const response = await fetch('https://betterreads.de/csp-report', {
      method: 'POST',
      mode: 'no-cors',
      body: JSON.stringify({ 'csp-report': { 'effective-directive': 'script-src' } }),
    })
    return response.type
  })
  expect(type).toBe('opaque')
})
