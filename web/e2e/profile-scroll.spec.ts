import { expect, test } from './fixtures'
import { openProfile, signedIn, untilStill } from './support'

// Back from a subpage of the Profile restores the scroll position (Profile → People),
// as the tabs' places do: she is back at the row she left, not at the top.
// Forward into a page not yet visited still opens at the top.
test('back from People restores the Profile scroll position', async ({ page }) => {
  await signedIn(page)

  await openProfile(page)
  const peopleRow = page.getByTestId('profile.people')
  // Down to the settings rows, so the row is on screen where a member taps it
  // (as friends.spec.ts does): Playwright's click must have nothing to scroll.
  await page.evaluate(() => {
    const row = document.querySelector('[data-testid="profile.people"]')!
    // The row 200 px above the viewport's bottom edge, the way she stops with it on screen.
    window.scrollTo(0, row.getBoundingClientRect().top + window.scrollY - window.innerHeight + 248)
  })
  await untilStill(page)
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  const scrolled = await page.evaluate(() => window.scrollY)
  expect(scrolled).toBeGreaterThan(0)

  await peopleRow.click()
  await expect(page).toHaveURL(/\/friends\/people\/?$/)
  await untilStill(page)

  // Back (the pushed screen's own round back, as the report's Back is).
  await page.getByTestId('people.back').click()
  await expect(page).toHaveURL(/\/profile\/?$/)
  await expect(peopleRow).toBeVisible()
  await untilStill(page)
  // The page may still be shorter than it was (its data comes in again): a place
  // beyond its end lands as far down as it goes (PLACE_PATIENCE, untilReachable).
  const { y, max } = await page.evaluate(() => ({ y: window.scrollY, max: document.documentElement.scrollHeight - window.innerHeight }))
  expect(y).toBeGreaterThan(0)
  expect(Math.abs(y - Math.min(scrolled, max))).toBeLessThan(4)
})
