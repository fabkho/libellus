/** Shared capture order and copy. Compose reads only the names and headlines. */
import assert from 'node:assert/strict'
import type { Page } from '@playwright/test'

export const work = '/tmp/betterreads-play'
export type Seed = { viewer: string; readerEmail: string; reader: string; readerEntry: string; detail: string; covers: Record<string, string> }
type Shot = {
  name: string
  headline: string
  route: (seed: Seed) => string
  ready: (page: Page) => Promise<void>
}

async function showShelf(page: Page) {
  const row = page.getByTestId('profile.shelfRow')
  await row.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await row.locator('canvas').first().waitFor({ timeout: 30_000 })
  // Leave space for the sticky controls, with the records directly below the spines.
  await row.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().top - 95))
}

export const shots: Shot[] = [
  {
    name: 'home', headline: "What you're reading tonight", route: () => '/',
    async ready(page) {
      await page.getByTestId('home.tallyGoal').waitFor()
      assert.match(await page.getByTestId('home.stats').innerText(), /streak/i)
      assert.match(await page.getByTestId('home.readingCard').innerText(), /Stoner/)
      const buddy = page.getByTestId('home.togetherRow')
      await buddy.waitFor()
      assert.match(await buddy.innerText(), /Ubik/)
      assert.match(await buddy.locator('[data-cover] img:not([aria-hidden])').getAttribute('src') ?? '', /\/10507192-[SML]\.jpg/)
    },
  },
  {
    name: 'shelf', headline: 'Your shelf, in three dimensions', route: () => '/profile',
    ready: showShelf,
  },
  {
    name: 'book', headline: 'Notes and buddy reads, kept with the book', route: seed => '/book/' + seed.detail,
    async ready(page) {
      for (const id of ['book.rating', 'book.since', 'book.notes.friends', 'book.together.open']) await page.getByTestId(id).waitFor()
    },
  },
  {
    name: 'reader', headline: 'Bring your own EPUB and read it here', route: seed => '/book/' + seed.reader,
    async ready(page) {
      await page.getByTestId('book.options').click()
      await page.getByTestId('bookOptions.addEbook').setInputFiles(work + '/metamorphosis.epub')
      await page.getByTestId('book.read').click()
      const reader = page.locator('[data-testid="reader"][data-ready="true"]')
      await reader.waitFor()
      // Opening the book alone never writes progress. Turn a page and return to the opening.
      const first = await reader.getAttribute('data-fraction')
      for (const direction of ['next', 'previous']) {
        await page.getByTestId(`reader.assist.${direction}`).focus()
        await page.keyboard.press('Enter')
        await page.waitForFunction(({ first, direction }) =>
          (document.querySelector('[data-testid="reader"]')?.getAttribute('data-fraction') === first) === (direction === 'previous'), { first, direction })
      }
      await page.touchscreen.tap(195, 422)
      await page.getByTestId('reader.where').waitFor()
      await page.waitForFunction(() => {
        const pill = document.querySelector('[data-testid="reader.capsule"]')
        return pill && getComputedStyle(pill).opacity === '1' && !pill.classList.contains('capsule-enter-active')
      })
      assert.match(await page.getByTestId('reader.where').innerText(), /\d+\s*%/)
      assert.equal(await page.getByTestId('reader.scrubber').count(), 0)
    },
  },
  {
    name: 'friends', headline: 'See what your friends are reading', route: () => '/friends',
    async ready(page) {
      await page.getByTestId('friends.entry').nth(2).waitFor()
    },
  },
  {
    name: 'search', headline: 'Find any book, add it in a tap', route: () => '/?search=1',
    async ready(page) {
      const query = page.getByTestId('search.query')
      await query.fill('The')
      await page.getByTestId('search.resultTitle').nth(7).waitFor()
      await page.getByTestId('search.resultStatus').first().waitFor()
      await page.getByTestId('search.add').first().waitFor()
      await query.blur()
      // The list grows upward from the query. Bring the edition hint clear of the top fade.
      await page.getByTestId('search.hint').evaluate(el => el.scrollIntoView({ block: 'start', behavior: 'instant' }))
      await page.getByTestId('search.ownLabel').waitFor()
    },
  },
  {
    name: 'pick', headline: 'Pull a book from the shelf', route: () => '/profile',
    async ready(page) {
      await showShelf(page)
      await page.waitForLoadState('networkidle')
      // Focus Hyperion first so the title under the spines matches the book being pulled out.
      const book = page.getByTestId('profile.shelfRow').getByRole('button', { name: /^Hyperion,/ })
      await book.focus()
      await book.blur()
      await page.getByTestId('profile.shelfRow').getByText('Hyperion', { exact: true }).waitFor()
      await page.screenshot({ path: work + '/raw/pick-rest.png', animations: 'disabled', caret: 'hide' })
      await book.press('Enter')
      await page.getByTestId('shelfRow.putBack').waitFor()
      assert.equal(await page.getByTestId('shelfRow.title').innerText(), 'Hyperion')
      assert.match(await page.getByTestId('shelfRow.detailMeta').innerText(), /512 pages/i)
      assert.match(await page.getByTestId('shelfRow.about').innerText(), /Time Tombs/)
      // A slight turn reveals the spine. Pause before releasing so the book does not coast.
      await page.mouse.move(180, 364)
      await page.mouse.down()
      await page.mouse.move(242, 364, { steps: 20 })
      await page.waitForTimeout(350)
      await page.mouse.up()
      await page.waitForTimeout(750)
    },
  },
]
