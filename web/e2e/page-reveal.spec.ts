import { expect, type Page } from '@playwright/test'
import { createLibrary } from '../app/data/library'
import { dayBook } from '../tests/support/progressDays'
import { test } from './fixtures'
import { signedIn, untilStill } from './support'

/**
 * The first-load page entrance (docs/MOTION.md, Page entrance; docs/parity.md,
 * Tab shell). Only the hooks are checked — the one-shot wrapper's `data-moving`,
 * the blocks it tagged, and Reduce Motion skipping it — never the motion's
 * pixels. The suite's default is Reduce Motion on; the motion case opts out.
 */
type RevealState = {
  moving: boolean
  seen: number
  cleared: number
  maxBlocks: number
  maxReveal: number
  bad: number
}

function revealState(page: Page) {
  return page.evaluate(() => {
    const state = (window as unknown as { __pageReveal: RevealState }).__pageReveal
    return { ...state }
  })
}

async function watchReveal(page: Page) {
  await page.addInitScript(() => {
    const state: RevealState = { moving: false, seen: 0, cleared: 0, maxBlocks: 0, maxReveal: 0, bad: 0 }
    ;(window as unknown as { __pageReveal: RevealState }).__pageReveal = state
    const check = () => {
      const moving = Boolean(document.querySelector('[data-page-reveal][data-moving]'))
      if (moving && !state.moving) {
        state.moving = true
        state.seen++
      } else if (!moving && state.moving) {
        state.moving = false
        state.cleared++
      }
      if (!moving) return
      const blocks = document.querySelectorAll<HTMLElement>('.page-reveal-block')
      state.maxBlocks = Math.max(state.maxBlocks, blocks.length)
      state.maxReveal = Math.max(state.maxReveal, document.querySelectorAll('.page-reveal-block.reveal').length)
      for (const el of blocks) {
        const position = getComputedStyle(el).position
        if (position === 'fixed' || position === 'sticky' || position === 'absolute') state.bad++
        if (el.matches('.bar-top, .ambient, .sr-only, [aria-hidden="true"], [data-top-bar]')) state.bad++
      }
    }
    new MutationObserver(check).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-moving'] })
    check()
  })
}

test.describe('page entrance', () => {
  test.describe('with motion', () => {
    test.use({ reducedMotion: 'no-preference' })

    test('reveals the first page once, never on tab switches or pushes, and again on a fresh deep link', async ({ page }) => {
      await watchReveal(page)
      await signedIn(page)

      // The first tabs-layout page (Home, whose content waits for the Library) enters once and settles.
      await expect.poll(async () => (await revealState(page)).seen).toBe(1)
      await expect.poll(async () => (await revealState(page)).cleared).toBe(1)
      await untilStill(page)
      let state = await revealState(page)
      expect(state.moving).toBe(false)
      expect(state.maxBlocks).toBeGreaterThan(0)
      expect(state.bad).toBe(0)

      // A tab switch and Back in the same document never replay it.
      await page.getByTestId('shell.tab.library').click()
      await expect(page.getByTestId('library.title')).toBeVisible()
      await untilStill(page)
      await page.getByTestId('shell.tab.home').click()
      await expect(page.getByTestId('home.title')).toBeVisible()
      await untilStill(page)
      state = await revealState(page)
      expect(state.seen).toBe(1)
      expect(await page.locator('.page-reveal-block').count()).toBe(0)

      // A push (the avatar opens the Profile) in the same document is not a fresh load.
      await page.getByTestId('shell.avatar').click()
      await expect(page).toHaveURL(/\/profile\/?$/)
      await expect(page.getByTestId('profile')).toBeVisible()
      await untilStill(page)
      state = await revealState(page)
      expect(state.seen).toBe(1)
      expect(await page.locator('.page-reveal-block').count()).toBe(0)

      // A deep link in a fresh document (a reload) is a first load again: Settings enters once.
      await page.goto('/profile/settings')
      await expect(page.getByTestId('settings.title')).toBeVisible()
      await expect.poll(async () => (await revealState(page)).seen).toBe(1)
      await expect.poll(async () => (await revealState(page)).cleared).toBe(1)
      await untilStill(page)
      state = await revealState(page)
      expect(state.moving).toBe(false)
      expect(state.maxBlocks).toBeGreaterThan(0)
      expect(state.bad).toBe(0)
      expect(await page.locator('.page-reveal-block').count()).toBe(0)
      expect(await page.locator('[data-page-reveal][data-moving]').count()).toBe(0)
    })

    test('includes an open UiReveal wrapper as a top-level block on Home', async ({ page }) => {
      await watchReveal(page)
      const member = await signedIn(page, { importHint: true })
      // One Book in the Library brings Home's real template and its open Import offer (UiReveal) wrapper.
      const added = await createLibrary(member.client).addToLibrary(dayBook('Open reveal on Home', 200), { status: 'want_to_read' })
      expect(added.error).toBeNull()

      await page.reload()
      await expect(page.getByTestId('home.importOffer')).toBeVisible()
      await expect.poll(async () => (await revealState(page)).seen).toBe(1)
      await expect.poll(async () => (await revealState(page)).cleared).toBe(1)
      await untilStill(page)
      const state = await revealState(page)
      expect(state.moving).toBe(false)
      expect(state.maxBlocks).toBeGreaterThan(0)
      expect(state.maxReveal).toBeGreaterThan(0)
      expect(state.bad).toBe(0)
      expect(await page.locator('.page-reveal-block').count()).toBe(0)
    })
  })

  test.describe('with Reduce Motion', () => {
    test.use({ reducedMotion: 'reduce' })

    test('skips the tags and leaves the page still', async ({ page }) => {
      await watchReveal(page)
      await signedIn(page)
      await untilStill(page)
      await page.waitForTimeout(150)
      const state = await revealState(page)
      expect(state.seen).toBe(0)
      expect(state.moving).toBe(false)
      expect(await page.locator('.page-reveal-block').count()).toBe(0)
      expect(await page.locator('[data-page-reveal][data-moving]').count()).toBe(0)
    })
  })
})
