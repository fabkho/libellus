import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { friendPath, friendWithSharedBooks } from './bothRead'
import { signedIn } from './support'

/**
 * "You both read" in 3D (docs/plans/shared-books-slideshow.md, H): Regal's reel, on a member's page, with the
 * owner's decisions as the flow meets them.
 *
 * - It plays one round by itself when it comes in view; a registered swipe takes it over (Manual), the arc
 *   follows the finger, and it stays manual for the visit: Play is the only way back (H, defaults 1–2).
 * - A tap on the Book in front takes it out mid-play too, into the Stack's sheet: her stars and yours,
 *   Show back / Put back / Open book, no blurb. Back closes it and never leaves her page; Open book puts the
 *   Book back and pushes its page.
 *
 * It reads Regal's own reading of its state off the page (`.reel-card`'s `data-mode`, `data-picked`,
 * `data-front`, `data-book-count`, and the pause button's name) rather than its internals, so a change in
 * Regal's markup and wording is what a failure here means.
 *
 * It is in place from its first frame (Regal's own, in the page as soon as the component is: the Books at the
 * places the canvas draws them), the canvas takes over in the same pixels and the card does not change size; the
 * section draws no poster of its own (the owner's rule: never covers or positions that are not the final rendering).
 *
 * Chromium with motion: the suite's WebKit at Reduce Motion never mounts the live reel (that is
 * e2e/both-read.spec.ts's still). It skips itself where the flows' build has no Regal (LIBELLUS_REGAL, the
 * variable e2e/build.ts is told) or the browser no WebGL, where Regal's still is the right answer.
 */

test.use({ browserName: 'chromium', reducedMotion: 'no-preference' })

const REEL = '.reel-card'
const BUILD_HAS_REGAL = /^(1|true)$/i.test(process.env.LIBELLUS_REGAL?.trim() ?? '')

/**
 * A tap on the Book in front, as a member gives it: the arc is between two Books for part of every beat, and a
 * tap that lands there takes the reel over (Manual) instead of opening the sheet — so a tap that did not open
 * it is followed by another, the way a member taps again when nothing happened.
 */
async function tapFrontBook(page: import('@playwright/test').Page) {
  const reel = page.locator(REEL)
  const box = need((await page.locator('.reel-card__view').boundingBox()))
  for (let attempt = 0; attempt < 8; attempt++) {
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    try {
      await expect(reel).toHaveAttribute('data-mode', 'detail', { timeout: 3000 })
      return
    } catch {
      // The reel was moving: it is Manual now, and it stands still for the next tap. A tap that lands between two Books
      // (it hit no Book) takes the reel over where it is, which can be halfway between two (Regal's `takeOver`, no snap):
      // an arrow key steps it onto a Book, then Enter takes it out, as the card's arrow-key instructions say.
      await page.waitForTimeout(600)
      await reel.focus()
      await page.keyboard.press('ArrowRight')
      await page.waitForTimeout(400)
      await page.keyboard.press('Enter')
      try {
        await expect(reel).toHaveAttribute('data-mode', 'detail', { timeout: 3000 })
        return
      } catch {
        await page.waitForTimeout(400)
      }
    }
  }
  await expect(reel).toHaveAttribute('data-mode', 'detail')
  // The sheet's own content settles once: while the caption morphs into its title Regal draws it twice.
}

async function reelPossible(page: Page): Promise<boolean> {
  if (!BUILD_HAS_REGAL) return false
  return page.evaluate(
    "(() => { try { const canvas = document.createElement('canvas'); return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl')) } catch { return false } })()",
  )
}

test.describe('You both read, in 3D', () => {
  test('it is in place from the first frame, holds its box from the first paint, and nothing moves when the canvas takes over', async ({ page }) => {
    test.slow()
    // Sampled every frame from before the app starts: the section's box (heading and card) from its first frame on,
    // the chart under it, the caption's height as the Books change, which Book is in front, and the reel's first look.
    // Regal's entrance is `pop`: the stage stands at its final size, empty, and the Books pop in once their covers are in.
    await page.addInitScript(() => {
      type Sample = { height: number; front: string | null; title: string; resting: string | null }
      const w = window as unknown as {
        __reel: { first?: Sample; ready?: Sample; own: boolean; poster: boolean; section: number[]; chart: number[]; caption: number[]; fronts: string[]; statuses: number; ringNames: string[]; ours: boolean }
      }
      w.__reel = { own: false, poster: false, section: [], chart: [], caption: [], fronts: [], statuses: 0, ringNames: [], ours: false }
      const sample = (): Sample => {
        const reel = document.querySelector('.regal-books-reel')
        if (!reel) throw new Error('expected the reel stage')
        return {
          height: reel.getBoundingClientRect().height,
          front: document.querySelector('.reel-card')?.getAttribute('data-front') ?? null,
          title: document.querySelector('.reel-card [data-testid="member.bothRead.title"]')?.textContent ?? '',
          resting: document.querySelector('.reel-card')?.getAttribute('data-resting') ?? null,
        }
      }
      const tick = () => {
        // A poster of the section's own, or any first frame other than Regal's: never.
        if (document.querySelector('[data-testid="member.bothRead.poster"]')) w.__reel.own = true
        if (document.querySelector('[data-reel-poster]')) w.__reel.poster = true
        const section = document.querySelector('[data-testid="member.bothRead"]')
        // The loading ring is Regal's (role=status on its empty stage, named by our labels.loading): at most one, and
        // nothing of ours that spins or shimmers in the section (no skeleton, no spinner).
        if (section) {
          const statuses = section.querySelectorAll('[role="status"]')
          w.__reel.statuses = Math.max(w.__reel.statuses, statuses.length)
          for (const status of statuses) {
            const name = status.getAttribute('aria-label') ?? status.textContent ?? ''
            if (name && !w.__reel.ringNames.includes(name)) w.__reel.ringNames.push(name)
          }
          if (section.querySelector('.skeleton, .wave, [data-spinner], .spinner')) w.__reel.ours = true
        }
        // The section's own box, from the very first frame it exists in (the room it opens in, UiReveal, glides; the box
        // inside it does not: it is its final size from the first paint).
        if (section) w.__reel.section.push(Math.round(section.getBoundingClientRect().height))
        // What is under it is measured once the page has stopped gliding: the boxes move then, as every block's does.
        if (section && !document.querySelector('.reveal[data-moving]')) {
          const chart = document.querySelector('[data-testid="profile.columns"]')
          if (chart) w.__reel.chart.push(Math.round(chart.getBoundingClientRect().top - section.getBoundingClientRect().bottom))
          const caption = document.querySelector('[data-testid="member.bothRead.caption"]')
          if (caption) w.__reel.caption.push(Math.round(caption.getBoundingClientRect().height))
        }
        const front = document.querySelector('.reel-card')?.getAttribute('data-front')
        if (front && w.__reel.fronts[w.__reel.fronts.length - 1] !== front) w.__reel.fronts.push(front)
        if (!w.__reel.first && document.querySelector('.regal-books-reel .reel-card')) w.__reel.first = sample()
        if (!w.__reel.ready && document.querySelector('.reel-card--ready')) w.__reel.ready = sample()
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    const viewer = await signedIn(page)
    // Disagreement (Book she rated far below you: second line under figures; once grew 20 px when answer came), covers on all but one Book (Placeholder),
    // and newest Book (reel's first) rated by neither: caption has no pills row (once card 50 px shorter at first frame than once next rated Book was in front).
    const friend = await friendWithSharedBooks(viewer, 12, { covers: true, coverless: [1], unrated: [0], disagree: [3] })
    await page.goto(friendPath(friend))
    await expect(page.getByTestId('member.bothRead')).toBeVisible()
    if (!(await reelPossible(page))) test.skip(true, 'no Regal in this build, or no WebGL here: the still stands in')

    // The section stands below the fold on a phone: the reel plays when a third of it is in view.
    await page.getByTestId('member.bothRead').scrollIntoViewIfNeeded()
    await expect(page.locator('.reel-card--ready')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('member.bothRead.disagree'), 'the disagreement line the held box has room for').toBeVisible()
    // Let the arc go through a few Books (no sleep: the Books in front are sampled), so the caption has been through
    // the unrated one, the Placeholder and rated ones.
    await page.waitForFunction(() => (window as unknown as { __reel: { fronts: string[] } }).__reel.fronts.length >= 4, undefined, { timeout: 30_000 })
    type Sample = { height: number; front: string | null; title: string; resting: string | null }
    type Seen = { first?: Sample; ready?: Sample; own: boolean; poster: boolean; section: number[]; chart: number[]; caption: number[]; fronts: string[]; statuses: number; ringNames: string[]; ours: boolean }
    const seen = await page.evaluate(() => (window as unknown as { __reel: Seen }).__reel)
    const spread = (values: number[]) => (values.length ? Math.max(...values) - Math.min(...values) : 0)
    expect(seen.own, 'a poster of the section, drawn at any time').toBe(false)
    expect(seen.poster, "a poster before the canvas: Regal's entrance is `pop`, an empty stage at its final size").toBe(false)
    // One ring at most (Regal's, with our words), and no spinner, skeleton or shimmer of the section's own to double it up.
    expect(seen.statuses, 'status regions in the section while it loaded').toBeLessThanOrEqual(1)
    expect(seen.ringNames.filter((name) => name !== 'Loading books'), "a status that is not Regal's ring, in our words").toEqual([])
    expect(seen.ours, 'a skeleton or spinner of the section\'s own').toBe(false)
    expect(seen.first, "the reel's card was in the page before the canvas took over").toBeTruthy()
    // Every first frame starts on the first Book (index 0, the newest of hers), whether it plays or not.
    expect(need(seen.first).front, "the first frame's front Book").toBe('0')
    expect(need(seen.ready).front, 'still on the first Book when the canvas takes over').toBe('0')
    expect(need(seen.ready).title, "the caption is the first Book's").toMatch(/^Shared 1 \[/)
    expect(seen.fronts.slice(0, 2), 'the beat then brings the next Book forward').toEqual(['0', '1'])
    // The section holds its final box from its first paint (the held placeholder, the reel's empty stage, the canvas:
    // one height) and the chart under it never moves; no height change at the handover, and no band.
    expect(Math.abs(need(seen.ready).height - need(seen.first).height)).toBeLessThanOrEqual(1)
    expect(seen.section.length).toBeGreaterThan(10)
    // From the very first sampled frame (the held placeholder) to the last (the canvas, the beats): one height.
    expect(spread(seen.section), 'the section changed height while it loaded').toBeLessThanOrEqual(1)
    expect(spread(seen.chart), 'the chart under the section moved').toBeLessThanOrEqual(1)
    // Whatever the Book in front (the unrated first one has no pills), the caption is the same height.
    expect(spread(seen.caption), 'the caption changed height between Books').toBeLessThanOrEqual(1)
  })

  test("while its covers come the empty stage shows Regal's ring in our words, once, and it goes when the Books pop in", async ({ page }) => {
    test.slow()
    // The covers are slow (a second and a half each): the stage stays empty long enough for the ring (after 250 ms).
    await page.route(/mzstatic\.com/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      await route.fallback()
    })
    const viewer = await signedIn(page)
    const friend = await friendWithSharedBooks(viewer, 6, { covers: true })
    await page.goto(friendPath(friend))
    await expect(page.getByTestId('member.bothRead')).toBeVisible()
    if (!(await reelPossible(page))) test.skip(true, 'no Regal in this build, or no WebGL here: the still stands in')
    await page.getByTestId('member.bothRead').scrollIntoViewIfNeeded()
    // role=status, its words visually hidden (Regal's `regal-visually-hidden`): found by its text.
    const ring = page.getByTestId('member.bothRead').locator('[role="status"]', { hasText: 'Loading books' })
    await expect(ring, 'Regal\'s ring, worded by our labels.loading').toBeAttached({ timeout: 15_000 })
    await expect(ring).toHaveCount(1)
    await expect(page.locator('.reel-card--ready')).toBeVisible({ timeout: 30_000 })
    await expect(ring, 'gone once the Books pop in').toHaveCount(0, { timeout: 10_000 })
  })

  test('it plays, a swipe takes it over, and only Play brings it back', async ({ page }) => {
    test.slow()
    const viewer = await signedIn(page)
    const friend = await friendWithSharedBooks(viewer, 12)
    await page.goto(friendPath(friend))
    await expect(page.getByTestId('member.bothRead')).toBeVisible()
    if (!(await reelPossible(page))) test.skip(true, 'no Regal in this build, or no WebGL here: the still stands in')

    // The section stands under the figures grid, below the fold on a phone: the reel plays when a third of it is in view.
    await page.getByTestId('member.bothRead').scrollIntoViewIfNeeded()
    const reel = page.locator(REEL)
    await expect(reel).toHaveAttribute('data-mode', 'playing', { timeout: 30_000 })
    // Until the canvas has taken over, Regal's own first frame is what shows and nothing of it takes input: wait for
    // the canvas before touching the Books. The section has no poster of its own, before or after.
    await expect(page.locator('.reel-card--ready')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByTestId('member.bothRead.poster')).toHaveCount(0)
    await expect(reel).toHaveAttribute('data-book-count', '12')
    // The reel is what a screen reader meets: nothing of it is hidden or inert.
    await expect(page.locator('.regal-books-reel')).not.toHaveAttribute('aria-hidden', 'true')
    await expect(page.locator('.regal-books-reel')).not.toHaveAttribute('inert', '')
    // Each slide is named with its place ("1 of 12, Title, Author"): Regal fills {n} and {count} in our label.
    await expect(reel.locator('[aria-roledescription="slide"]')).toHaveAttribute('aria-label', /^\d+ of 12, /)
    // WCAG 2.2.2: what moves on its own can be paused, and the button says what it does.
    await expect(page.getByRole('button', { name: 'Pause slideshow' })).toBeVisible()

    // A horizontal drag on the arc: Manual, another Book in front, and it stays manual.
    const box = need((await page.locator('.reel-card__view').boundingBox()))
    const y = box.y + box.height / 2
    const front = await reel.getAttribute('data-front')
    await page.mouse.move(box.x + box.width - 20, y)
    await page.mouse.down()
    for (const step of [0.8, 0.6, 0.4, 0.2]) await page.mouse.move(box.x + box.width * step, y, { steps: 3 })
    await page.mouse.up()
    await expect(reel).toHaveAttribute('data-mode', 'manual')
    await expect(reel).not.toHaveAttribute('data-front', front ?? '')
    await page.waitForTimeout(4000)
    await expect(reel, 'a swipe leaves it manual for the visit').toHaveAttribute('data-mode', 'manual')
    await expect(page.getByRole('button', { name: 'Play slideshow' }), 'in Manual the button reads Play').toBeVisible()

    // Play is the only way back (H, default 1).
    await page.getByRole('button', { name: 'Play slideshow' }).click()
    await expect(reel).toHaveAttribute('data-mode', 'playing')
    await expect(page.getByRole('button', { name: 'Pause slideshow' })).toBeVisible()
  })

  test('the Book in front comes out with her stars and yours, Back puts it back, Open book opens its page', async ({ page }) => {
    test.slow()
    const viewer = await signedIn(page)
    const friend = await friendWithSharedBooks(viewer, 12)
    await page.goto(friendPath(friend))
    await expect(page.getByTestId('member.bothRead')).toBeVisible()
    if (!(await reelPossible(page))) test.skip(true, 'no Regal in this build, or no WebGL here: the still stands in')

    // The section stands under the figures grid, below the fold on a phone: the reel plays when a third of it is in view.
    await page.getByTestId('member.bothRead').scrollIntoViewIfNeeded()
    const reel = page.locator(REEL)
    await expect(reel).toHaveAttribute('data-mode', 'playing', { timeout: 30_000 })
    // Regal's own first frame takes no input: wait for the canvas to have taken over before touching the Books.
    await expect(page.locator('.reel-card--ready')).toBeVisible({ timeout: 30_000 })
    // A tap on the Book in front takes it out, also mid-play (the owner's decision).
    await tapFrontBook(page)
    const picked = need((await reel.getAttribute('data-picked')))
    expect(picked, 'a Book taken out').toMatch(/^[0-9a-f-]{36}$/)

    // The sheet is the Stack's (`role=dialog`), and Regal draws it twice while the caption morphs into its title
    // (one copy behind `aria-hidden`); the dialog a screen reader is given is the one to read here.
    const sheet = page.getByRole('dialog').first()
    await expect(sheet.getByTestId('member.bothRead.detailMeta')).toContainText('Ida')
    await expect(sheet.getByTestId('member.bothRead.detailMeta')).toContainText('You')
    // Show back / Put back / Open book, and no blurb: `both_read` carries none.
    await expect(sheet.getByTestId('member.bothRead.flip')).toHaveText('Show back')
    await expect(sheet.getByTestId('member.bothRead.putBack')).toHaveText('Put back')
    await expect(sheet.getByTestId('member.bothRead.openBook')).toHaveText('Open book')
    await sheet.getByTestId('member.bothRead.flip').click()
    await expect(sheet.getByTestId('member.bothRead.flip'), 'Show back turns the Book round').toHaveText('Show front')

    // The system Back closes the Book and never leaves her page (H); it stays Manual after that.
    await page.goBack()
    await expect(reel).toHaveAttribute('data-mode', 'manual')
    await expect(reel).toHaveAttribute('data-picked', '')
    await expect(page).toHaveURL(new RegExp(`${friend.id}$`))

    // Taken out again, Open book puts the Book back at once and pushes its page; Back comes home.
    await tapFrontBook(page)
    const bookId = need((await reel.getAttribute('data-picked')))
    await page.getByRole('dialog').first().getByTestId('member.bothRead.openBook').click()
    await expect(page).toHaveURL(new RegExp(`/book/${bookId}$`))
    await page.goBack()
    await expect(page).toHaveURL(new RegExp(`${friend.id}$`))
    // Her page again: the round plays once per app session for her, so the reel finds itself resting (Play plays it).
    await expect(page.locator('.reel-card--ready')).toBeVisible({ timeout: 30_000 })
    await expect(page.locator(REEL)).toHaveAttribute('data-picked', '')
    await page.waitForTimeout(1500)
    await expect(page.locator(REEL), 'a return visit does not replay the round').not.toHaveAttribute('data-mode', 'playing')
  })
})

function need<T>(value: T | null | undefined): T {
  if (value == null) throw new Error('expected value')
  return value
}
