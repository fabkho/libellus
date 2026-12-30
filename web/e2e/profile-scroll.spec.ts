import { expect, test } from './fixtures'
import { openProfile, signedIn, untilStill } from './support'

// Back from a subpage of the Profile restores the scroll position (Profile → Settings → People),
// as the tabs' places do: she is back where she left, not at the top.
// Forward into a page not yet visited still opens at the top.
test('back from People restores the Profile scroll position', async ({ page }) => {
  await signedIn(page)

  await openProfile(page)
  // Down the Profile, the way she stops with the settings gear in the pinned top bar.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await untilStill(page)
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  const scrolled = await page.evaluate(() => window.scrollY)
  expect(scrolled).toBeGreaterThan(0)

  // The gear in the pinned top bar opens Settings; the People row lives there now.
  await page.getByTestId('profile.settings').click()
  await expect(page).toHaveURL(/\/profile\/settings\/?$/)
  await untilStill(page)
  const peopleRow = page.getByTestId('profile.people')
  // The row on screen where a member taps it (as friends.spec.ts does): Playwright's
  // click must have nothing to scroll.
  await page.evaluate(() => {
    need(document.querySelector('[data-testid="profile.people"]')).scrollIntoView({ block: 'center' })
  })
  await untilStill(page)

  await peopleRow.click()
  await expect(page).toHaveURL(/\/friends\/people\/?$/)
  await untilStill(page)

  // Back (the pushed screen's own round back, as the report's Back is), then Settings' back.
  await page.getByTestId('people.back').click()
  await expect(page).toHaveURL(/\/profile\/settings\/?$/)
  await untilStill(page)
  await page.getByTestId('settings.back').click()
  await expect(page).toHaveURL(/\/profile\/?$/)
  // The landing is async (page:loading:end, a frame, untilReachable): poll for the restored
  // place instead of asserting the frame the URL changes. The page may still be shorter than
  // it was (its data comes in again): a place beyond its end lands as far down as it goes.
  await expect
    .poll(
      async () => {
        const { y, max } = await page.evaluate(() => ({ y: window.scrollY, max: document.documentElement.scrollHeight - window.innerHeight }))
        return Math.abs(y - Math.min(scrolled, max))
      },
      { timeout: 8000 },
    )
    .toBeLessThan(4)
})

function need<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('expected value')
  return value
}
