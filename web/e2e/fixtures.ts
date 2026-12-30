import { expect, test as base, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { isChunkError } from '../app/data/errorLog'
import { appleCover } from '../tests/support/apple'
import { stack } from '../tests/support/stack'
import { CSP_REPORT_ANSWER, isCspReport } from './reporting'
import { isLocalAddress, isOwnRefusal } from './refusedRead'

const must = <T>(value: T | null | undefined): T => { if (value == null) throw new Error('expected a value'); return value }

/**
 * Where the flows may go: the app itself and the local stack, nothing else. A
 * request to any other host that no spec answered from the recordings
 * (e2e/support.ts, recordedApple) is refused and fails the test, so a flow can
 * never reach a live Apple, OpenLibrary or CDN, in CI or on a laptop.
 */
const isLocal = isLocalAddress

// The cover CDNs. A Catalogue that already holds Books (a developer's, the
// sign-in wall's covers) points at them; they answer the recorded stand-in.
const isCoverCdn = (url: URL) => /(^|\.)mzstatic\.com$|^covers\.openlibrary\.org$/.test(url.hostname)

/** The `goodreads-rating` edge function on the local stack (supabase/functions/goodreads-rating). */
export const GOODREADS_FUNCTION = '**/functions/v1/goodreads-rating'

/** An answer of that function, as `route.fulfill` takes it. */
export function goodreadsAnswer(body: unknown, status = 200) {
  return {
    status,
    contentType: 'application/json',
    headers: {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
    },
    body: JSON.stringify(body),
  }
}

/**
 * Every control a member can reach carries a `data-testid` (web/AGENTS.md). The
 * page reports each one it ever showed without, from every screen and state
 * any flow visits; the test fails on the first of them. The dev playground
 * (/prototype) is not a screen and is skipped, nor is a book's page in the reader.
 */
const WATCH_CONTROLS = () => {
  const CONTROLS =
    'button, a[href], input:not([type=hidden]), textarea, select, summary, ' +
    '[role=button], [role=link], [role=tab], [role=slider], [role=switch], [role=checkbox], [role=radio], [role=menuitem], [role=option]'
  const seen = new WeakSet<Element>()
  const describe = (el: Element) => {
    const text = (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 40)
    return `${location.pathname}: <${el.tagName.toLowerCase()} class="${String(el.getAttribute('class') ?? '').slice(0, 60)}"> ${text}`
  }
  const scan = () => {
    if (location.pathname.startsWith('/prototype')) return
    // A book's own pages (the reader's blob: frames, #131) are the publisher's markup, not a screen of BetterReads.
    if (location.protocol === 'blob:') return
    for (const el of document.querySelectorAll(CONTROLS)) {
      if (seen.has(el) || el.hasAttribute('data-testid')) continue
      if (el.closest('[aria-hidden=true], [hidden], [inert], .nuxt-devtools-frame')) continue
      // Regal's own controls (the shelf's row: its arrows and details over the page, #23; the Stack's and the
      // row's hidden Book list, whose buttons are Regal's `accessible-list`; the reel's pause button and its
      // dots in "You both read", which are the layer's `RegalBooksReel` too) are the layer's.
      if (el.closest('.regal-books-row, .row-card__details, .regal-book-list, .regal-books-reel')) continue
      seen.add(el)
      ;(window as unknown as { __untaggedControl(d: string): void }).__untaggedControl(describe(el))
    }
  }
  let queued = false
  const queue = () => {
    if (queued) return
    queued = true
    requestAnimationFrame(() => {
      queued = false
      scan()
    })
  }
  new MutationObserver(queue).observe(document, { childList: true, subtree: true, attributes: true })
  queue()
}

/**
 * A tap never lands in a sheet that is still rising or sliding away (UiSheet
 * carries `data-moving` until its transition has ended). Playwright waits for
 * the target's box to hold still between two frames, but a starved CI runner
 * paints no frame between two looks: a control mid-rise then seems to stand
 * still, the tap goes where it was, and the sheet stays open (seen on Add and
 * Add manually). Every click waits for the sheets to be still first, as a
 * member's finger meets a sheet that has arrived. Other motion (a cover in
 * flight, the search morph) is not waited for: some flows tap into it on
 * purpose. Installed once per worker, on Playwright's own Locator.
 */
function tapsWaitForSheets(page: Page) {
  const locator = Object.getPrototypeOf(page.locator('body')) as Locator & { __waitsForSheets?: true }
  if (locator.__waitsForSheets) return
  const click = locator.click
  locator.click = async function (this: Locator, options) {
    await expect(this.page().locator('[role=dialog][data-moving]')).toHaveCount(0)
    return click.call(this, options)
  }
  locator.__waitsForSheets = true
}

/**
 * Errors a page may throw by design. Empty: an uncaught exception is a bug until a flow
 * proves it is the point of the flow. Every entry says why, so none is added to quiet a flow.
 */
const EXPECTED_PAGE_ERRORS: { match: RegExp; why: string }[] = []

/**
 * The origins a refusal may name and still be this app's own: the app the flows are served and the
 * local stack it reads, exactly (see `isOwnRefusal`, e2e/refusedRead.ts). Asked of the run, so a moved
 * `LIBELLUS_E2E_PORT` or another stack is not mistaken for a host that has no business being read.
 */
const ownOrigins = (baseURL: string) => [new URL(baseURL).origin, new URL(stack.url).origin]

type AutoFixtureValue = ReturnType<() => void>

export const test = base.extend<{
  noLiveApis: AutoFixtureValue
  everyControlHasATestId: AutoFixtureValue
  stillSheets: AutoFixtureValue
  noPageErrors: AutoFixtureValue
  /**
   * Whether this flow takes chunks of the build away on purpose, so the app's own recovery can be proved
   * (reader-stale-chunk.spec.ts fulfils the reader's files with 404 to pretend a release pruned them).
   * `noPageErrors` refuses a missing chunk otherwise, because a build that lost one is a bug. Off by default:
   * a spec that turns it on says so at its top, beside why.
   */
  chunksMayBeMissing: boolean
}>({
  stillSheets: [
    async ({ page }, use) => {
      tapsWaitForSheets(page)
      await use()
    },
    { auto: true },
  ],
  chunksMayBeMissing: [false, { option: true }],
  noPageErrors: [
    async ({ context, browser, baseURL, chunksMayBeMissing }, use) => {
      // An uncaught exception of any page (`pageerror`: Playwright reports an uncaught throw and an
      // unhandled rejection there, not as a `console` error) fails the test at its end, with each
      // one's message and stack. A feed refresh once threw on every load and the suite passed (social v1).
      const thrown: string[] = []
      const own = ownOrigins(must(baseURL))
      const watch = (ctx: BrowserContext) => {
        const onPage = (page: Page) => {
          page.on('pageerror', (error) => {
            const text = error.stack || `${error.name}: ${error.message}`
            if (EXPECTED_PAGE_ERRORS.some(({ match }) => match.test(text))) return
            // WebKit refusing a read of this app's own: nothing failed, nothing a member sees.
            if (isOwnRefusal(text, own)) return
            // A chunk the page could not import, in the app's own definition of it (data/errorLog.ts,
            // `isChunkError`): a document load cancelling an import the load before it started, which a page
            // nulls out when it navigates away. The app treats these as a condition it recovers from (Nuxt
            // reloads on the next navigation; plugins/error-log.client.ts files it as `chunk`, not as a bug), so
            // a flow must not fail on one — otherwise the race lands on whichever spec is unlucky that run.
            // A build that is genuinely missing a chunk still fails: `unservedChunks` below is the guard, and it
            // fails with the chunk's own address instead of a stack about a cancelled import.
            if (isChunkError(text)) return
            thrown.push(`${page.url()}\n${text}`)
          })
        }
        for (const page of ctx.pages()) onPage(page)
        ctx.on('page', onPage)
      }
      // The guard that keeps the filter above honest: a chunk of the build the app asked for and did not get. A
      // real missing chunk fails here, named by its address, rather than as a stack about a cancelled import.
      //
      // A flow that takes a chunk away on purpose is exempt and says so with
      // `test.use({ chunksMayBeMissing: true })` (reader-stale-chunk.spec.ts, which fulfils the reader's files with
      // 404 to prove the app's own recovery). Everything else: a `/_nuxt/` script or stylesheet that answered 404
      // or 5xx is a chunk this build lost.
      const unservedChunks: string[] = []
      const watchChunks = (ctx: BrowserContext) => {
        ctx.on('response', (response) => {
          const url = response.url()
          if (!/\/_nuxt\/.+\.(?:js|css)$/.test(url)) return
          const status = response.status()
          if (status !== 404 && status < 500) return
          unservedChunks.push(`${status} ${url}`)
        })
      }
      if (!chunksMayBeMissing) watchChunks(context)
      watch(context)
      // A flow that needs a second member makes her a context of her own (friends.spec.ts:
      // `browser.newContext`); every context made while the test runs is watched too.
      const newContext = browser.newContext
      browser.newContext = async function (this: typeof browser, ...args: Parameters<typeof newContext>) {
        const made = await newContext.apply(this, args)
        watch(made)
        if (!chunksMayBeMissing) watchChunks(made)
        return made
      } as typeof newContext
      try {
        await use()
      } finally {
        browser.newContext = newContext
      }
      expect(thrown, 'uncaught errors in a page').toEqual([])
      if (!chunksMayBeMissing) expect(unservedChunks, 'chunks of the build the app asked for and did not get').toEqual([])
    },
    { auto: true },
  ],
  noLiveApis: [
    async ({ context, browser }, use) => {
      const reached: string[] = []
      // The app's CSP reports (app/utils/csp.ts `Reporting-Endpoints`): production's endpoint is
      // absolute, so a browser reporting a violation would otherwise reach betterreads.de and trip
      // the unrecorded-host guard below. Answer them locally with 204; the guard stays strict for
      // every other host and path.
      const answerReports = (ctx: BrowserContext) => ctx.route(isCspReport, (route) => route.fulfill(CSP_REPORT_ANSWER))
      await answerReports(context)
      // A flow that opens a second member's context (`browser.newContext`) must answer reports too.
      const newContext = browser.newContext
      browser.newContext = async function (this: typeof browser, ...args: Parameters<typeof newContext>) {
        const made = await newContext.apply(this, args)
        await answerReports(made)
        return made
      } as typeof newContext
      // Page routes (the recordings) win over these context-wide ones.
      await context.route(
        (url) => /^https?:$/.test(url.protocol) && isCoverCdn(url),
        (route) =>
          route.fulfill({
            status: 200,
            contentType: 'image/jpeg',
            headers: { 'access-control-allow-origin': '*' },
            body: appleCover(),
          }),
      )
      // The Goodreads line (#69): the function is never reached, so no flow can
      // make it ask Goodreads. Unknown.
      await context.route(GOODREADS_FUNCTION, (route) => route.fulfill(goodreadsAnswer({ status: 'not_found' })))
      await context.route(
        (url) => /^https?:$/.test(url.protocol) && !isLocal(url) && !isCoverCdn(url) && !isCspReport(url),
        (route) => {
          reached.push(`${route.request().method()} ${route.request().url()}`)
          return route.abort('blockedbyclient')
        },
      )
      try {
        await use()
      } finally {
        browser.newContext = newContext
      }
      expect(reached, 'requests to hosts no recording answers').toEqual([])
    },
    { auto: true },
  ],
  everyControlHasATestId: [
    async ({ context }, use) => {
      const untagged = new Set<string>()
      await context.exposeFunction('__untaggedControl', (description: string) => untagged.add(description))
      await context.addInitScript(`document.addEventListener('DOMContentLoaded', ${WATCH_CONTROLS.toString()})`)
      await use()
      expect([...untagged], 'controls without a data-testid').toEqual([])
    },
    { auto: true },
  ],
})

export { expect }
