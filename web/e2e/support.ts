import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { expect, type Locator, type Page } from '@playwright/test'
import { ratingX } from '../app/utils/rating'
import { appleAnswer, appleCover } from '../tests/support/apple'
import { openLibraryAnswer } from '../tests/support/openLibrary'
import { INSTALL_HINT_KEY } from '../app/utils/installHint'
import { IMPORT_HINT_KEY } from '../app/utils/importHint'
import { signUpMember } from '../tests/support/member'
import { emailCooldown, newClient, readMailedCode, serviceRoleKey, sql, stack } from '../tests/support/stack'
import { shelfOwner } from './shelfOwner'
import { seedFeatureIntroSeen } from './support/feature-intro'

/**
 * Answers every source behind search from the recordings: Apple
 * (tests/fixtures/apple) and OpenLibrary (tests/fixtures/openlibrary), their
 * search APIs and their covers. No flow ever reaches a live API. Covers are
 * the recorded stand-in, served with the CDNs' CORS header, so the app can
 * read them to make the thumbhash.
 */
export async function recordedApple(page: Page) {
  await page.route('https://itunes.apple.com/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify(appleAnswer(new URL(route.request().url()))),
    }),
  )
  await page.route('https://openlibrary.org/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify(openLibraryAnswer(new URL(route.request().url()))),
    }),
  )
  await page.route('https://covers.openlibrary.org/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/jpeg',
      headers: { 'access-control-allow-origin': '*' },
      body: appleCover(),
    }),
  )
  await page.route(/^https:\/\/is\d-ssl\.mzstatic\.com\//, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/jpeg',
      headers: { 'access-control-allow-origin': '*' },
      body: appleCover(),
    }),
  )
}

/** What supabase-js keeps of a session (`sb-<host>-auth-token`), kept in memory on the test's side. */
export function sessionStorageInMemory() {
  const kept = new Map<string, string>()
  return {
    kept,
    storage: {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
      removeItem: (key: string) => void kept.delete(key),
    },
  }
}

/**
 * Hands a session made through the API (`signUpMember`) to the page: the
 * entries supabase-js wrote are put into its localStorage before the app boots, so the app
 * starts signed in, the way it does for a member who signed in before. Once per tab (a flag in
 * sessionStorage): a sign-out in the flow sticks, and a second call for someone else (the next
 * member on the same page) puts theirs in on the next load.
 */
export async function handSession(page: Page, kept: Map<string, string>) {
  await page.addInitScript(
    ([flag, entries]) => {
      if (sessionStorage.getItem(flag)) return
      sessionStorage.setItem(flag, '1')
      for (const [key, value] of entries) localStorage.setItem(key, value)
    },
    [`libellus-e2e:session-${randomUUID()}`, [...kept]] as const,
  )
}

/**
 * A fresh member, signed in. The sign-in itself is e2e/auth.spec.ts's (and a11y's, and
 * core-loop's, with `throughTheScreens`): here the member signs up through the API (an invite, a
 * mailed code, the code typed back) and the page is handed that session (`handSession`), so a
 * flow starts on Home without the sign-in screens, a second mail and a wait for the mail's cooldown. The test's client keeps the same session for
 * the setup it does through the API; it never refreshes it in a flow's minute (the token lives
 * an hour), so the page's refresh token stays the one in use.
 *
 * Every flow runs on an iPhone's Safari, where Home shows the install hint
 * (issue #94) above what the flow reads and taps. It is dismissed from the
 * start, the way a member who has been here before has: `installHint: true`
 * leaves it to a flow that is about it (none now: tests/install-hint.test.ts).
 *
 * The same goes for Home's offer of the import (a card on the empty Home and over a Library of
 * a few Books, utils/importHint.ts): the member is marked as one who imported before, so no flow
 * has it above what it reads and taps. `importHint: true` leaves it to a flow that is
 * about it (none now: tests/import-hint.test.ts).
 */
export async function signedIn(
  page: Page,
  {
    installHint = false,
    importHint = false,
    throughTheScreens = false,
  }: { installHint?: boolean; importHint?: boolean; throughTheScreens?: boolean } = {},
) {
  if (!installHint) {
    await page.addInitScript((key) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, String(Date.now()))
    }, INSTALL_HINT_KEY)
  }
  const { kept, storage } = sessionStorageInMemory()
  const member = await signUpMember(storage)
  await seedFeatureIntroSeen(page, member.id)
  if (!throughTheScreens) await handSession(page, kept)
  if (!importHint) {
    await page.addInitScript(
      ([key, id]: [string, string]) => localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? '{}'), [id]: 'imported' })),
      [IMPORT_HINT_KEY, member.id],
    )
  }
  if (throughTheScreens) {
    await emailCooldown()
    await page.goto('/sign-in')
    await page.getByTestId('signIn.email').fill(member.email)
    await page.getByTestId('signIn.submit').click()
    await expect(page).toHaveURL(/\/verify$/)
    await page.getByTestId('verify.code').fill(await readMailedCode(member.email, 2))
  } else {
    await page.goto('/')
  }
  await expect(page.getByTestId('home.title')).toBeVisible()
  return member
}

/**
 * The owner's sign-in token: minted by the auth admin, not mailed, so parallel flows do not race the mail window.
 */
async function ownerSignInToken(email: string): Promise<string> {
  const key = serviceRoleKey()
  const response = await fetch(`${stack.url}/auth/v1/admin/generate_link`, {
    method: 'POST',
    headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'magiclink', email }),
  })
  if (!response.ok) throw new Error(`The owner's sign-in token could not be made: ${response.status} ${await response.text()}`)
  const made = await response.json() as { hashed_token?: string }
  if (!made.hashed_token) throw new Error('The owner sign-in token was missing from the auth admin answer')
  return made.hashed_token
}

const ownerLocks = new WeakMap<Page, string>()

function ownerLockPath(): string {
  const id = createHash('sha256').update(stack.url).digest('hex').slice(0, 12)
  return join(tmpdir(), `libellus-owner-${id}.lock`)
}

async function ownerLockStale(lock: string): Promise<boolean> {
  const pid = Number(await readFile(join(lock, 'pid'), 'utf8').catch(() => ''))
  if (Number.isInteger(pid) && pid > 0) {
    try {
      process.kill(pid, 0)
      return false
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'ESRCH'
    }
  }
  const age = await stat(lock).then((info) => Date.now() - info.mtimeMs).catch(() => 0)
  return age > 120_000
}

/**
 * The auth admin rotates the magic link on every call, and every owner flow seeds and sweeps the owner's one
 * Library; hold the lock for the whole flow (until its page closes) so owner flows run one at a time.
 */
async function acquireOwnerLock(page: Page): Promise<string | null> {
  if (ownerLocks.has(page)) return null
  const lock = ownerLockPath()
  const deadline = Date.now() + 5 * 60_000
  for (;;) {
    try {
      await mkdir(lock)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      if (await ownerLockStale(lock)) {
        await rm(lock, { recursive: true, force: true })
        continue
      }
      if (Date.now() > deadline) throw new Error(`Timed out waiting for the owner sign-in lock at ${lock}`, { cause: error })
      await new Promise((resolve) => setTimeout(resolve, 25))
      continue
    }
    await writeFile(join(lock, 'pid'), String(process.pid))
    ownerLocks.set(page, lock)
    page.once('close', () => void releaseOwnerLock(page, lock))
    return lock
  }
}

async function releaseOwnerLock(page: Page, lock: string | null) {
  if (!lock) return
  if (ownerLocks.get(page) === lock) ownerLocks.delete(page)
  await rm(lock, { recursive: true, force: true })
}

/**
 * The instance's owner, signed in: the member the flows' build names as the owner (`shelfOwner`, the
 * app's NUXT_PUBLIC_SHELF_OWNER_ID) and the one the database names (`private.instance_owner`, which
 * the owner's screens ask: Waitlist, Errors, Feedback). She is not made by a sign-up, so she signs in
 * through a one-time sign-in token the local auth admin mints without sending a mail, and the page is handed that session (`handSession`).
 */
export async function signedInAsOwner(page: Page) {
  const owner = await shelfOwner()
  await sql('update private.instance_owner set owner_id = $1', [owner.id])
  await page.addInitScript((key) => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, String(Date.now()))
  }, INSTALL_HINT_KEY)
  await page.addInitScript(
    ([key, id]: [string, string]) => localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? '{}'), [id]: 'imported' })),
    [IMPORT_HINT_KEY, owner.id],
  )
  const lock = await acquireOwnerLock(page)
  const { kept, storage } = sessionStorageInMemory()
  let client: ReturnType<typeof newClient>
  try {
    client = newClient(storage)
    const token = await ownerSignInToken(owner.email)
    const verified = await client.auth.verifyOtp({ token_hash: token, type: 'magiclink' })
    if (verified.error || !verified.data.session) throw new Error(`The owner could not sign in: ${verified.error?.message ?? 'no session'}`)
  } catch (error) {
    await releaseOwnerLock(page, lock)
    throw error
  }
  await seedFeatureIntroSeen(page, owner.id)
  await handSession(page, kept)
  await page.goto('/')
  await expect(page.getByTestId('home.title')).toBeVisible()
  return { ...owner, client }
}

/**
 * Waits until the page is up and nothing on it is moving. Up first: a document that
 * is still starting has nothing moving either, and a flow that reads it then reads the
 * HTML the build serves, not a screen (`#__nuxt` is empty until the app has rendered
 * its first page; an address opened from such a page is lost — `goto`).
 *
 * Then nothing moving: no sheet rising or sliding away, no list opening or closing an
 * item's room (both carry `data-moving` until their transition has ended), and no page
 * still on its way to its scroll place after a navigation (the document carries it
 * until the router has scrolled, app/router.options.ts). Watching an element's box
 * instead is not enough: a slow runner may paint no frame between two looks, and a
 * sheet mid-rise then seems to stand still.
 */
export async function untilStill(page: Page) {
  await expect(page.locator('#__nuxt > *')).not.toHaveCount(0)
  await expect(page.locator('[data-moving]')).toHaveCount(0)
}

/**
 * Opens the Profile from the avatar and waits until it has come to rest, the
 * way a member waits to read it before she reaches for a row. The page stands
 * in its final shape from the first frame (a member with nothing finished has
 * the empty state and legal line at once, the Library being on the
 * device), so the reading sections no longer slide when the reading record lands
 * (no flow watches them now). Still: the record in (`profile.library`
 * is the hero's line for it), then nothing moving, so a flow reads the page as
 * a member does and a Library the device did not have yet has been settled too.
 */
export async function openProfile(page: Page) {
  await page.getByTestId('shell.avatar').click()
  // A tap before the app took the page over is a plain link: Pages answers it with the slash.
  await expect(page).toHaveURL(/\/profile\/?$/)
  await expect(page.getByTestId('profile.library')).toBeVisible()
  await untilStill(page)
}


/** Opens Settings from the Profile (or from a tab shell through the Profile); already there is a no-op. */
export async function openSettings(page: Page) {
  const path = new URL(page.url()).pathname.replace(/\/$/, '')
  if (path !== '/profile/settings') {
    if (path !== '/profile') await openProfile(page)
    await page.getByTestId('profile.settings').click()
    await expect(page).toHaveURL(/\/profile\/settings\/?$/)
  }
  await expect(page.getByTestId('settings.title')).toBeVisible()
  await untilStill(page)
}
/** The page she is on has come to rest: the app up and nothing moving, no sheet's history entry on top of it, nothing in flight. */
async function atRest(page: Page) {
  await atLayer(page, 0)
}

/**
 * A depth-aware rest wait: the app up and nothing moving, with exactly `expected` layers' history entries
 * on top of the page (`history.state.uiLayer`; 0 the bare page, 1 the Book sheet, 2 a sheet above it).
 * `atRest` is this at 0; a flow that deliberately leaves a Book or Search layer open waits on its own depth
 * instead of polling for 0, which would never come.
 */
export async function atLayer(page: Page, expected = 0) {
  await untilStill(page)
  const layers = () => page.evaluate(() => (history.state as { uiLayer?: number } | null)?.uiLayer ?? 0)
  await expect.poll(layers).toBe(expected)
  await page.waitForLoadState('networkidle')
}

/**
 * Opens an address the way a member types it in, once the page she is on has come
 * to rest: the app up and nothing moving (`untilStill`), and no sheet's own history
 * entry left on top of the page's (the UI base's useBackDismiss, `history.state.uiLayer`). A sheet that has
 * just closed steps back off its entry a moment later, and WebKit loses a page load
 * that starts during that step back: `load` never comes, or its driver reports an
 * internal error (seen in CI).
 *
 * A page that is still fetching its own code loses one the same way, and the two
 * loads then cancel each other: the load cancels the chunk the app is importing, and
 * Nuxt cannot tell a cancelled import from a chunk a deploy replaced (app:chunkError
 * → nuxt:chunk-reload), so it reloads the page it is on while the member is leaving
 * it — WebKit reports `Frame load interrupted` or an internal error, or `load` never
 * comes. That is what made four flows (imports, no-side-scroll, the shelf's) flaky on main
 * (a `page.goto` a moment after the one before it),
 * and why `untilStill` waits for the app: a load from here is a load from a page
 * that is done.
 *
 * Done also means no request in flight (`networkidle`): a load that cuts one off (Home's feed
 * and its likes, the avatar, the stats) makes WebKit report "Fetch API cannot load … due to access
 * control checks" as an uncaught error of the page, handled or not, and the fixture fails the
 * flow for it (friends.spec.ts and friends-tab.spec.ts on a slow runner, release 1.15.1).
 */
export async function goto(page: Page, url: string) {
  await atRest(page)
  await page.goto(url)
}

/**
 * The app opened again, the way a member does it: the tab she had is gone and a new one starts at the address
 * she left, on the same device (what the app keeps in localStorage and the session are the context's). Not
 * `page.reload()`: WebKit loses a load that begins while the page it replaces still has work in flight — the
 * reason `goto` waits for a page at rest — and the release run of v1.25.0 (39497401199) hung on exactly that:
 * `page.reload` waited the whole minute of the flow's timeout for a `load` that never came, the Library still
 * on screen, while the job's socket was open under it. A new document is also what a closed and reopened app
 * is, and it starts the service worker's life rather than interrupting it.
 *
 * `page.route` dies with the page, so a flow that needs its own answers after this asks for them again on the page
 * it gets back; the context's own (e2e/fixtures.ts: the recordings' covers, the refused hosts, the untagged-control
 * watch) are on the context and stay.
 */
export async function reopen(page: Page, address = page.url()): Promise<Page> {
  const context = page.context()
  await untilStill(page)
  await page.close()
  const opened = await context.newPage()
  await opened.goto(address)
  await untilStill(opened)
  return opened
}

/**
 * Where an element is once the sheet it is in has finished rising: it is on
 * the page, nothing is moving (`untilStill`) and its box held still between
 * two looks (a sheet that opens a moment after the tap has to have started
 * rising first).
 */
export async function settledBox(locator: Locator) {
  const moving = locator.page().locator('[data-moving]')
  let last = null as Awaited<ReturnType<Locator['boundingBox']>>
  await expect
    .poll(
      async () => {
        // Nothing moving first, then the box: a box read after that is in place.
        const calm = (await moving.count()) === 0
        const box = await locator.boundingBox()
        const still = calm && Boolean(box && last && box.y === last.y)
        last = box
        return still
      },
      { intervals: [100] },
    )
    .toBe(true)
  if (!last) throw new Error('the element never had a box')
  return last
}

/**
 * How a read ends from the book page: its one action while reading, Update progress, and in that
 * sheet Finish or DNF (the page carries neither). The progress sheet gives way to the Finish or DNF
 * sheet, which is open, at rest, when this returns.
 */
export async function endFromBook(page: Page, how: 'finish' | 'abandon') {
  await page.getByTestId('book.updateProgress').click()
  await expect(page.getByTestId('progress')).toBeVisible()
  await page.getByTestId(`progress.${how}`).click()
  await expect(page.getByTestId('progress')).toBeHidden()
  await expect(page.getByTestId(how)).toBeVisible()
  await untilStill(page)
}

/** Confirms the open Finish sheet with the slide's keyboard commit (End); flows not about the drag itself use it. */
export async function slideToFinish(page: Page) {
  const handle = page.getByTestId('finish.submit.handle')
  await handle.focus()
  await page.keyboard.press('End')
}

/** A finger (here a mouse) pressed on the stars and dragged to `quarters`. */
export async function dragRating(page: Page, control: Locator, quarters: number) {
  const box = await settledBox(control)
  const y = box.y + box.height / 4
  const [size, gap] = [44, 12]
  await page.mouse.move(box.x + size / 2, y)
  await page.mouse.down()
  for (const q of [4, 8, 12, quarters]) await page.mouse.move(box.x + ratingX(q, size, gap) + 1, y, { steps: 4 })
  await page.mouse.up()
}

/**
 * The page never moves sideways (docs/DESIGN.md, The page does not scroll sideways): the
 * document is no wider than the viewport, and no element of the page itself sticks out of it.
 *
 * `html` and `body` clip the x axis (main.css), so the page cannot be wider whatever is
 * inside it, and `scrollWidth` alone would stay quiet about an element that is cut off. The
 * second look finds those: every element whose box leaves the viewport, except where the
 * box is meant to: inside something that scrolls or clips (the year cards, Regal's row) and
 * what is fixed to the screen (a sheet's own frame, Regal's out-of-the-row view).
 */
export async function expectNoSideScroll(page: Page, where: string) {
  const found = await page.evaluate(() => {
    const root = document.documentElement
    const width = root.clientWidth
    const clipsAt = (el: Element) => {
      if (getComputedStyle(el).position === 'fixed') return true
      for (let parent = el.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        if (getComputedStyle(parent).overflowX !== 'visible') return true
      }
      return false
    }
    const outside: string[] = []
    const name = (el: Element) => {
      const id = el.getAttribute('data-testid')
      return `${el.tagName.toLowerCase()}${id ? `[${id}]` : ''}`
    }
    for (const el of document.body.querySelectorAll('*')) {
      const box = el.getBoundingClientRect()
      if (!box.width && !box.height) continue
      if (box.right <= width + 0.5 && box.left >= -0.5) continue
      // Visually hidden for assistive tech (`sr-only`, Nuxt's route announcer): a clipped 1 px box.
      if (box.width <= 1 && box.height <= 1 && getComputedStyle(el).overflow === 'hidden') continue
      if (clipsAt(el)) continue
      outside.push(`${name(el)} ${Math.round(box.left)}…${Math.round(box.right)}`)
    }
    // A word wider than its box runs out of it without widening the box: look at the text itself.
    const words = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let node = words.nextNode(); node; node = words.nextNode()) {
      const parent = node.parentElement
      if (!parent || !node.textContent?.trim() || getComputedStyle(parent).overflowX !== 'visible' || clipsAt(parent) || parent.closest('[aria-hidden="true"]')) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      for (const box of range.getClientRects()) {
        if (box.right <= width + 0.5 && box.left >= -0.5) continue
        outside.push(`text in ${name(parent)} ${Math.round(box.left)}…${Math.round(box.right)}`)
        break
      }
    }
    return { scrollWidth: root.scrollWidth, clientWidth: width, scrollX: window.scrollX, outside }
  })
  expect.soft(found.scrollWidth, `${where}: the document is wider than the viewport`).toBeLessThanOrEqual(found.clientWidth)
  expect.soft(found.scrollX, `${where}: the page was moved sideways`).toBe(0)
  expect.soft(found.outside, `${where}: elements stick out of the viewport`).toEqual([])
}

// ------------------------------------------------------------- accessibility

/** The WCAG 2.2 A and AA rules and axe's best practices. */
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa', 'best-practice']

/** Known violations: the rule, where (text the node's selector or its HTML contains), and why it is allowed. */
export const ALLOWED: { rule: string; where: string; reason: string }[] = [
]

const allowed = (rule: string, node: { target: string; html: string }) =>
  ALLOWED.some((a) => a.rule === rule && (node.target.includes(a.where) || node.html.includes(a.where)))

/** Both rooms: a scan in the page's own colour scheme first, then in the other (the design's own room is dark). */
const SCHEMES = ['dark', 'light'] as const

/**
 * Scans the page as it is now (once nothing moves), in the dark room and in the light one, and fails on a
 * serious or critical violation. The text tokens are checked in both rooms by the contrast table in
 * docs/ACCESSIBILITY.md; this is what catches a light-room regression in markup, names, focus or colour.
 */
export async function expectAccessible(page: Page, where: string) {
  await untilStill(page)
  const own = (await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)) ? 'dark' : 'light'
  for (const scheme of [own, ...SCHEMES.filter((one) => one !== own)]) {
    if (scheme !== own) await page.emulateMedia({ colorScheme: scheme })
    await scan(page, `${where} (${scheme})`)
  }
  await page.emulateMedia({ colorScheme: own })
}

async function scan(page: Page, where: string) {
  // Lists fade in over `standard` once they have room; axe reads colours as drawn. Animations that never finish
  // (endless, or paused like the slide's idle spinner) are not waited for; under Reduce Motion finite ones take 1 ms.
  await page.evaluate(async () => {
    const running = () => document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity)
    for (let round = 0; round < 100 && running().length; round++) {
      await Promise.all(running().map((a) => a.finished.catch(() => { /* no-op */ })))
      await new Promise(requestAnimationFrame)
    }
  })
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze()
  const found = violations.flatMap((v) =>
    v.nodes
      .filter((node) => !allowed(v.id, { target: node.target.join(' '), html: node.html }))
      .map((node) => ({ rule: v.id, impact: v.impact ?? 'minor', target: node.target.join(' '), summary: node.failureSummary ?? '' })),
  )
  const blocking = found.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  const other = found.filter((v) => !blocking.includes(v))
  if (other.length) console.log(`[a11y] ${where}: ${other.map((v) => `${v.impact} ${v.rule} ${v.target}`).join('; ')}`)
  // Soft: one scan's findings do not hide the next screen's.
  expect.soft(
    blocking.map((v) => `${v.impact} ${v.rule} at ${v.target}: ${v.summary.split('\n').slice(0, 2).join(' ')}`),
    `serious or critical accessibility violations on ${where}`,
  ).toEqual([])
}
