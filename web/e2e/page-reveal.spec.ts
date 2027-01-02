import { expect, type Page } from '@playwright/test'
import { createHomeReadingStats } from '../app/data/homeReadingStats'
import { createLibrary } from '../app/data/library'
import { addDays, isoDay } from '../app/utils/dates'
import { buddyOf, sectionsOf } from '../tests/support/buddy'
import { signUpMember } from '../tests/support/member'
import { dayBook } from '../tests/support/progressDays'
import { test } from './fixtures'
import { goto, reopen, signedIn, untilStill } from './support'

const defined = <T>(value: T | null | undefined, what = 'expected a value'): T => {
  if (value == null) throw new Error(what)
  return value
}

/**
 * First-load page entrance (docs/MOTION.md "Page entrance"; docs/parity.md "Tab shell"): only hooks and
 * computed animation style are checked — one-shot wrapper's `data-moving`, units with
 * `[data-page-reveal-block]` and their delay/duration/curve/travel, that each was hidden when tagged
 * (no pop, including late parts), and Reduce Motion skipping it — never pixels. Suite defaults Reduce
 * Motion on; motion cases opt out.
 */
test.use({ timezoneId: 'UTC', locale: 'en-US' })

type RevealEntry = {
  tag: string
  testid: string | null
  innerTestid: string | null
  section: string | null
  marker: boolean
  index: number | null
  delay: number
  duration: number
  easing: string
  fill: string
  name: string
  opacityAtTag: number
  fromOpacity: number | null
  transformAtTag: string
  opacityAtFrame: number | null
  transformAtFrame: string | null
  taggedAt: number
  endedAt: number | null
  landedAt: number | null
  detached: boolean
  text: string
}

type RevealState = {
  moving: boolean
  seen: number
  cleared: number
  maxBlocks: number
  markerLost: number
  bad: number
  entries: RevealEntry[]
}

function revealState(page: Page) {
  return page.evaluate(() => {
    const state = (window as unknown as { __pageReveal: RevealState }).__pageReveal
    return { ...state, entries: state.entries.map((entry) => ({ ...entry })) }
  })
}

async function watchReveal(page: Page) {
  await page.context().addInitScript(() => {
    const state: RevealState = { moving: false, seen: 0, cleared: 0, maxBlocks: 0, markerLost: 0, bad: 0, entries: [] }
    ;(window as unknown as { __pageReveal: RevealState }).__pageReveal = state
    const recorded = new WeakMap<Element, RevealEntry>()
    const live = new Map<RevealEntry, Element>()
    const time = (value: string) => {
      const amount = Number.parseFloat(value)
      return value.trim().endsWith('ms') ? amount : amount * 1000
    }
    const textOf = (el: Element) => (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)
    const startOpacity = (el: Element) => {
      const animations = typeof el.getAnimations === 'function' ? el.getAnimations() : []
      const reveal = animations.find((animation) => (animation as Animation & { animationName?: string }).animationName === 'page-reveal')
      const effect = reveal?.effect as KeyframeEffect | null | undefined
      if (typeof effect?.getKeyframes !== 'function') return null
      const start = effect.getKeyframes().find((frame) => frame.offset === 0)
      return start?.opacity === undefined ? null : Number(start.opacity)
    }
    const record = (el: Element) => {
      if (recorded.has(el)) return
      const html = el as HTMLElement
      const style = getComputedStyle(el)
      const self = el.getAttribute('data-testid')
      const fromOpacity = startOpacity(el)
      const entry: RevealEntry = {
        tag: el.tagName.toLowerCase(),
        testid: self,
        innerTestid: self ? null : (el.querySelector('[data-testid]')?.getAttribute('data-testid') ?? null),
        section: el.closest('[data-testid]')?.getAttribute('data-testid') ?? null,
        marker: el.hasAttribute('data-page-reveal-item'),
        index: html.style.getPropertyValue('--page-reveal-index') ? Number(html.style.getPropertyValue('--page-reveal-index')) : null,
        delay: time(style.animationDelay),
        duration: time(style.animationDuration),
        easing: style.animationTimingFunction,
        fill: style.animationFillMode,
        name: style.animationName,
        opacityAtTag: Number(style.opacity),
        fromOpacity,
        transformAtTag: style.transform,
        opacityAtFrame: null,
        transformAtFrame: null,
        taggedAt: performance.now(),
        endedAt: null,
        landedAt: null,
        detached: false,
        text: textOf(el),
      }
      recorded.set(el, entry)
      live.set(entry, el)
      state.entries.push(entry)
      requestAnimationFrame(() => {
        if (!el.isConnected) return
        const frame = getComputedStyle(el)
        entry.opacityAtFrame = Number(frame.opacity)
        entry.transformAtFrame = frame.transform
        if (entry.fromOpacity === null) entry.fromOpacity = startOpacity(el)
      })
      const position = style.position
      if (position === 'fixed' || position === 'sticky' || position === 'absolute') state.bad++
      if (el.matches('.bar-top, .ambient, .sr-only, [aria-hidden="true"], [data-top-bar]')) state.bad++
    }
    document.addEventListener(
      'animationend',
      (event) => {
        const entry = recorded.get(event.target as Element)
        if (entry && event.animationName === 'page-reveal') entry.endedAt = performance.now()
      },
      true,
    )
    const check = () => {
      const moving = Boolean(document.querySelector('[data-page-reveal][data-moving]'))
      if (moving && !state.moving) {
        state.moving = true
        state.seen++
      } else if (!moving && state.moving) {
        state.moving = false
        state.cleared++
      }
      for (const [entry, el] of live) {
        if (!el.isConnected) entry.detached = true
        else if (entry.endedAt === null && entry.landedAt === null && !el.hasAttribute('data-page-reveal-block')) {
          entry.landedAt = performance.now()
          if (entry.landedAt < entry.taggedAt + entry.delay + entry.duration) state.markerLost++
        }
      }
      const blocks = document.querySelectorAll('[data-page-reveal-block]')
      state.maxBlocks = Math.max(state.maxBlocks, blocks.length)
      if (!moving) return
      for (const el of blocks) record(el)
    }
    new MutationObserver(check).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-moving', 'class', 'data-page-reveal-block'] })
    check()
  })
}

function hasLanded(entry: RevealEntry) {
  return entry.endedAt !== null || entry.landedAt !== null || entry.detached
}

/** Wait for all expected entries to have been tagged and landed, and the page to be still. */
async function settled(page: Page) {
  await untilStill(page)
  await expect.poll(async () => (await revealState(page)).entries.every(hasLanded)).toBe(true)
  await expect(page.locator('[data-page-reveal-block]')).toHaveCount(0)
  await expect(page.locator('[data-page-reveal][data-moving]')).toHaveCount(0)
}

function hasEntry(state: RevealState, match: (entry: RevealEntry) => boolean) {
  return state.entries.some(match)
}

function hiddenAtArrival(entry: RevealEntry) {
  return entry.opacityAtTag < 1 || (entry.fromOpacity !== null && entry.fromOpacity < 1) || (entry.opacityAtFrame !== null && entry.opacityAtFrame < 1)
}

function sharedMotion(state: RevealState) {
  for (const entry of state.entries) {
    expect(entry.name, `${entry.testid ?? entry.innerTestid ?? entry.section ?? entry.tag}: animation`).toBe('page-reveal')
    expect(entry.duration, `${entry.testid ?? entry.tag}: duration`).toBeCloseTo(250, 0)
    expect(entry.easing, `${entry.testid ?? entry.tag}: easing`).toContain('cubic-bezier(0.2, 0, 0, 1)')
    expect(entry.fill, `${entry.testid ?? entry.tag}: fill`).toBe('both')
    expect(entry.delay, `${entry.testid ?? entry.tag}: delay`).toBeGreaterThanOrEqual(0)
    expect(entry.delay, `${entry.testid ?? entry.tag}: delay cap`).toBeLessThanOrEqual(600.5)
    expect(entry.delay, `${entry.testid ?? entry.tag}: step bound`).toBeLessThanOrEqual((entry.index ?? 0) * 60 + 1)
    // The tag lands before paint; the first painted frame is not the final state. An element gone before its
    // first frame was never painted; one that did paint must start hidden — observed at tag/frame, or from the
    // running animation's start keyframe when stalled frames leave computed opacity stale.
    if (entry.detached && entry.opacityAtFrame === null) continue
    expect(hiddenAtArrival(entry), `${entry.testid ?? entry.tag}: hidden at its tag or first frame`).toBe(true)
  }
  expect(state.bad).toBe(0)
  expect(state.markerLost).toBe(0)
}

test.describe('page entrance', () => {
  test.describe('with motion', () => {
    test.use({ reducedMotion: 'no-preference' })

    test('Home hard refresh enters every unit once, in a shared staggered timeline, never replays, and other screens share it', async ({ page }) => {
      await watchReveal(page)
      const member = await signedIn(page, { installHint: true, importHint: true })
      const today = isoDay()
      const library = createLibrary(member.client)
      // Three entries: one reading, one want-to-read, one finished today. That also leaves Home's small import
      // offer in place; the daily and yearly goals bring the reading-streak stats and the tally's goal caption.
      const reading = await library.addToLibrary(dayBook('Entrance reading', 300), { status: 'reading', startedOn: today })
      expect(reading.error).toBeNull()
      const wanted = await library.addToLibrary(dayBook('Entrance up next', 200), { status: 'want_to_read' })
      expect(wanted.error).toBeNull()
      const finished = await library.addToLibrary(dayBook('Entrance tally', 180), { status: 'finished', startedOn: addDays(today, -2), endedOn: today })
      expect(finished.error).toBeNull()
      // Reading together: an active buddy read of the reading Book (no extra Library entry, so the import offer stays).
      const together = await buddyOf(member).create({
        bookId: defined(reading.data).book.id,
        clientId: crypto.randomUUID(),
        sections: sectionsOf(2),
        link: true,
      })
      expect(together.error).toBeNull()
      // Your friends: a follow request waiting from another member (no Library entry of its own, no feed settle window).
      const second = await signUpMember()
      expect((await member.client.rpc('set_private', { p_private: true })).error).toBeNull()
      const mine = await member.client.rpc('my_social')
      expect(mine.error).toBeNull()
      expect((await second.client.rpc('follow_target', { p_token: defined(mine.data).link })).error).toBeNull()
      expect((await second.client.rpc('follow', { p_member: member.id })).error).toBeNull()
      const stats = createHomeReadingStats(member.client, { online: () => true })
      expect(await stats.saveGoal(member.id, { dailyPages: 30, weeklyPages: null, yearlyBooks: 2 })).toBe(true)

      await page.reload()
      await expect(page.getByTestId('home.title')).toBeVisible()
      for (const id of ['home.installHint', 'home.importOffer', 'home.readingCard', 'home.together', 'home.friends', 'home.tallyGoal', 'home.upNextEntry', 'home.stats']) {
        await expect(page.getByTestId(id)).toBeVisible()
      }
      await expect(page.getByTestId('home.stats').locator('li')).toHaveCount(2)
      await expect.poll(async () => {
        const state = await revealState(page)
        return (
          ['shell.avatar', 'home.date', 'home.title', 'home.installHint', 'home.importOffer', 'home.readingCard', 'home.together', 'home.friends', 'home.tallyGoal'].every((id) =>
            hasEntry(state, (entry) => entry.testid === id),
          ) &&
          hasEntry(state, (entry) => entry.marker && entry.innerTestid === 'home.tally') &&
          hasEntry(state, (entry) => entry.marker && entry.innerTestid === 'home.upNextEntry') &&
          hasEntry(state, (entry) => entry.marker && entry.section === 'home.reading' && entry.testid === null && entry.tag === 'div') &&
          hasEntry(state, (entry) => entry.marker && entry.section === 'home.upNext' && entry.testid === null && entry.tag === 'div') &&
          state.entries.filter((entry) => entry.section === 'home.stats' && entry.tag === 'li').length >= 2
        )
      }).toBe(true)
      await settled(page)

      const state = await revealState(page)
      // Every Home unit: header pieces, the stats items, the install hint, the import offer, the reading heading
      // and its card, the tally and its goal caption, the up-next heading and its book.
      expect(hasEntry(state, (entry) => entry.testid === 'shell.avatar')).toBe(true)
      expect(hasEntry(state, (entry) => entry.testid === 'home.date')).toBe(true)
      expect(hasEntry(state, (entry) => entry.testid === 'home.title')).toBe(true)
      expect(state.entries.filter((entry) => entry.section === 'home.stats' && entry.tag === 'li')).toHaveLength(2)
      expect(hasEntry(state, (entry) => entry.testid === 'home.installHint')).toBe(true)
      expect(hasEntry(state, (entry) => entry.testid === 'home.importOffer')).toBe(true)
      const readingHeading = state.entries.find((entry) => entry.marker && entry.section === 'home.reading' && entry.testid === null && entry.tag === 'div')
      expect(readingHeading).toBeTruthy()
      expect(hasLanded(defined(readingHeading))).toBe(true)
      const readingCard = state.entries.find((entry) => entry.testid === 'home.readingCard')
      expect(readingCard).toBeTruthy()
      expect(defined(readingCard).marker).toBe(true)
      expect(hasLanded(defined(readingCard))).toBe(true)
      expect(hasEntry(state, (entry) => entry.testid === 'home.together')).toBe(true)
      expect(hasEntry(state, (entry) => entry.testid === 'home.friends')).toBe(true)
      expect(hasEntry(state, (entry) => entry.marker && entry.innerTestid === 'home.tally')).toBe(true)
      expect(hasEntry(state, (entry) => entry.testid === 'home.tallyGoal')).toBe(true)
      expect(hasEntry(state, (entry) => entry.marker && entry.section === 'home.upNext' && entry.testid === null && entry.tag === 'div')).toBe(true)
      expect(hasEntry(state, (entry) => entry.marker && entry.innerTestid === 'home.upNextEntry')).toBe(true)
      sharedMotion(state)
      // One quiet step (60 ms), capped at ten (600 ms delay, under 900 ms with the fade); several distinct steps ran.
      const indexes = new Set(state.entries.map((entry) => entry.index))
      expect(indexes.has(0)).toBe(true)
      // A late Home batch that lands after the wave ended starts its own stagger from zero (PageReveal), so the
      // cap is an upper bound here; the cap itself is checked in tests/page-reveal.test.ts and the delay cap above.
      expect(Math.max(...state.entries.map((entry) => entry.index ?? 0))).toBeLessThanOrEqual(10)
      expect(indexes.size).toBeGreaterThanOrEqual(6)
      // Later batches join the running wave, so `delay` is the remaining CSS delay after `taggedAt`; measure
      // the scheduled start from the first observed tag instead (cap 10 * 60 ms = 600 ms).
      const firstTaggedAt = Math.min(...state.entries.map((entry) => entry.taggedAt))
      expect(Math.max(...state.entries.map((entry) => entry.taggedAt - firstTaggedAt + entry.delay))).toBeGreaterThan(500)
      expect(Math.max(...state.entries.map((entry) => entry.delay + entry.duration))).toBeLessThanOrEqual(900)

      // One-shot in this document: tab switches, Back, a push and a kept-alive Home never replay it.
      const before = await revealState(page)
      await page.getByTestId('shell.tab.library').click()
      await expect(page.getByTestId('library.title')).toBeVisible()
      await untilStill(page)
      await page.getByTestId('shell.tab.home').click()
      await expect(page.getByTestId('home.title')).toBeVisible()
      await untilStill(page)
      await page.getByTestId('shell.avatar').click()
      await expect(page).toHaveURL(/\/profile\/?$/)
      await expect(page.getByTestId('profile')).toBeVisible()
      await untilStill(page)
      await page.getByTestId('profile.back').click()
      await expect(page.getByTestId('home.title')).toBeVisible()
      await untilStill(page)
      let after = await revealState(page)
      expect(after.seen).toBe(before.seen)
      expect(await page.locator('[data-page-reveal-block]').count()).toBe(0)
      expect(await page.locator('[data-page-reveal][data-moving]').count()).toBe(0)

      // A fresh document deep link to another tab (Library) gets the generic entrance: header pieces and its
      // page blocks, same tokens.
      await goto(page, '/library')
      await expect(page.getByTestId('library.title')).toBeVisible()
      await expect(page.getByTestId('library.segment.reading')).toBeVisible()
      await expect.poll(async () => (await revealState(page)).entries.length).toBeGreaterThan(0)
      await settled(page)
      after = await revealState(page)
      expect(after.seen).toBeGreaterThanOrEqual(1)
      expect(after.cleared).toBe(after.seen)
      expect(hasEntry(after, (entry) => entry.testid === 'shell.avatar')).toBe(true)
      expect(hasEntry(after, (entry) => entry.testid === 'library.title')).toBe(true)
      expect(hasEntry(after, (entry) => !entry.marker)).toBe(true)
      sharedMotion(after)

      // A fresh deep link to a pushed screen (Settings) also gets the generic entrance for its blocks.
      await goto(page, '/profile/settings')
      await expect(page.getByTestId('settings.title')).toBeVisible()
      await expect.poll(async () => (await revealState(page)).entries.length).toBeGreaterThan(0)
      await settled(page)
      after = await revealState(page)
      expect(after.seen).toBeGreaterThanOrEqual(1)
      expect(after.cleared).toBe(after.seen)
      expect(hasEntry(after, (entry) => entry.name === 'page-reveal')).toBe(true)
      expect(hasEntry(after, (entry) => !entry.marker)).toBe(true)
      sharedMotion(after)
    })

    test('the lazy reading gallery joins the entrance on a hard refresh', async ({ page }) => {
      await watchReveal(page)
      const member = await signedIn(page)
      // A non-owner keeps the list unless the device picked a gallery; seed two reads and the Accordion.
      await page.addInitScript(() => localStorage.setItem('libellus-reading-layout', 'accordion'))
      const today = isoDay()
      const library = createLibrary(member.client)
      const first = await library.addToLibrary(dayBook('Gallery one', 300), { status: 'reading', startedOn: today })
      expect(first.error).toBeNull()
      const second = await library.addToLibrary(dayBook('Gallery two', 280), { status: 'reading', startedOn: today })
      expect(second.error).toBeNull()

      await page.reload()
      await expect(page.getByTestId('home.readingGallery')).toBeVisible()
      await expect.poll(async () => hasEntry(await revealState(page), (entry) => entry.testid === 'home.readingGallery')).toBe(true)
      await settled(page)
      const state = await revealState(page)
      const gallery = state.entries.find((entry) => entry.testid === 'home.readingGallery')
      expect(gallery).toBeTruthy()
      expect(defined(gallery).marker).toBe(true)
      expect(hasLanded(defined(gallery))).toBe(true)
      const readingHeading = state.entries.find((entry) => entry.marker && entry.section === 'home.reading' && entry.testid === null && entry.tag === 'div')
      expect(readingHeading).toBeTruthy()
      expect(hasLanded(defined(readingHeading))).toBe(true)
      sharedMotion(state)
    })

    test('a delayed stats RPC and the tally goal join the entrance without a pop', async ({ page: initial }) => {
      await watchReveal(initial)
      let release!: () => void
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      const statsRequest = '**/rest/v1/rpc/home_reading_stats*'
      await initial.context().route(statsRequest, async (route) => {
        if (route.request().method() !== 'GET') return route.continue()
        await held
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: {
            'access-control-allow-origin': '*',
            'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type, accept-profile',
          },
          // One book read this year with a daily goal (30 left today) and a yearly goal of two: two stat items
          // and the tally's goal caption.
          body: JSON.stringify({
            pages_today: 0,
            streak_days: 2,
            finished_today: 0,
            goal_pages: 30,
            pages_this_week: 0,
            goal_weekly_pages: null,
            books_this_year: 1,
            goal_yearly_books: 2,
          }),
        }).catch(() => { /* noop */ })
      })
      const member = await signedIn(initial)
      const today = isoDay()
      const library = createLibrary(member.client)
      const finished = await library.addToLibrary(dayBook('Late tally goal', 180), { status: 'finished', startedOn: addDays(today, -2), endedOn: today })
      expect(finished.error).toBeNull()

      let page: Page
      try {
        page = await reopen(initial)
        await expect(page.getByTestId('home.tallyCount')).toHaveText('1')
        await expect(page.getByTestId('home.stats')).toHaveCount(0)
        await expect(page.getByTestId('home.tallyGoal')).toHaveCount(0)
        await untilStill(page)
        const before = await revealState(page)
        expect(before.seen).toBeGreaterThanOrEqual(1)
        expect(before.entries.every(hasLanded)).toBe(true)
        expect(hasEntry(before, (entry) => entry.testid === 'home.tallyGoal')).toBe(false)

        release()
        await expect(page.getByTestId('home.stats').locator('li')).toHaveCount(2)
        await expect(page.getByTestId('home.tallyGoal')).toBeVisible()
        await expect.poll(async () => hasEntry(await revealState(page), (entry) => entry.testid === 'home.tallyGoal')).toBe(true)
        await settled(page)
        const state = await revealState(page)
        expect(state.seen).toBeGreaterThan(before.seen)
        const statsItems = state.entries.filter((entry) => entry.section === 'home.stats' && entry.tag === 'li')
        expect(statsItems).toHaveLength(2)
        for (const item of statsItems) {
          expect(item.name).toBe('page-reveal')
          expect(hiddenAtArrival(item)).toBe(true)
          expect(hasLanded(item)).toBe(true)
        }
        const goal = state.entries.find((entry) => entry.testid === 'home.tallyGoal')
        expect(goal).toBeTruthy()
        expect(defined(goal).marker).toBe(true)
        expect(defined(goal).name).toBe('page-reveal')
        expect(hiddenAtArrival(defined(goal))).toBe(true)
        expect(hasLanded(defined(goal))).toBe(true)
        sharedMotion(state)
      } finally {
        release()
        await initial.context().unroute(statsRequest)
      }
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
      expect(state.entries).toHaveLength(0)
      expect(await page.locator('[data-page-reveal-block]').count()).toBe(0)
      expect(await page.locator('[data-page-reveal][data-moving]').count()).toBe(0)
    })
  })
})
