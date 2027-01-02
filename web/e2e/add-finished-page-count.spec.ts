import { expect, type Page } from '@playwright/test'
import en from '../i18n/locales/en.json' with { type: 'json' }
import type { BookSnapshot } from '../app/data/books'
import { createLibrary } from '../app/data/library'
import { runTitle, sql, TEST_PUBLISHER, uniqueAppleId } from '../tests/support/stack'
import { signUpMember } from '../tests/support/member'
import { test } from './fixtures'
import { expectAccessible, goto, recordedApple, signedIn, untilStill } from './support'

/**
 * Her own page count when adding a Book straight to Finished (owner request): the Add
 * sheet carries the finished read's "Your page count for this read" after the dates,
 * stores it as library_entries.page_count_override in the same call, and follows the
 * edition when left empty or equal. A Manual book keeps its own Pages field as the
 * count and shows no second page-count input.
 */

function snapshot(title: string, pageCount: number | null = 144): BookSnapshot {
  return {
    title: runTitle(title),
    authors: ['Ursula K. Le Guin'],
    isbn13: null,
    isbn10: null,
    pageCount,
    year: 1972,
    language: 'en',
    publisher: TEST_PUBLISHER,
    description: null,
    coverUrl: `https://is1-ssl.mzstatic.com/image/thumb/Publication${title.replace(/\W/g, '')}/600x900bb.jpg`,
    coverThumbhash: null,
    coverColors: null,
    source: 'apple',
    appleId: uniqueAppleId(),
    openLibraryEditionKey: null,
    openLibraryWorkKey: null,
  }
}

/** A Catalogue Book with the given edition page count, held by another member so the flow's member has it to add. */
async function seedCatalogue(title: string, pageCount = 144) {
  const owner = await signUpMember()
  const added = await createLibrary(owner.client).addToLibrary(snapshot(title, pageCount), { status: 'want_to_read' })
  if (added.error) throw new Error(`seed add failed: ${added.error}`)
  return { id: added.data.book.id, title: runTitle(title), pageCount }
}

async function openFinishedAdd(page: Page, seeded: { id: string; title: string }) {
  await goto(page, `/book/${seeded.id}`)
  await expect(page.getByTestId('book.title')).toHaveText(seeded.title)
  await page.getByTestId('book.add').click()
  await expect(page.getByTestId('add')).toBeVisible()
  await page.getByTestId('add.status.finished').click()
  await expect(page.getByTestId('add.finished')).toBeVisible()
}

async function stored(memberId: string, bookId: string) {
  return sql<{ page_count_override: number | null; book_count: number | null }>(
    `select e.page_count_override, b.page_count as book_count
       from public.library_entries e join public.books b on b.id = e.book_id
      where e.member_id = $1 and e.book_id = $2`,
    [memberId, bookId],
  )
}

test.beforeEach(async ({ page }) => {
  await recordedApple(page)
})

test('adding a finished Book with her own page count stores it right there and the Profile counts it', async ({ page }) => {
  const member = await signedIn(page)
  const seeded = await seedCatalogue('Word for World')

  await openFinishedAdd(page, seeded)
  const field = page.getByTestId('add.pageCount')
  await expect(field).toBeVisible()
  await expect(field).toHaveValue('144')
  await expect(field).toHaveAttribute('type', 'number')
  await expect(field).toHaveAttribute('inputmode', 'numeric')
  await expect(field).toHaveAttribute('min', '1')
  await expect(field).toHaveAttribute('max', '99999')
  await expect(page.getByTestId('add')).toContainText(en.add.pageCount)
  await expect(page.getByTestId('add')).toContainText(en.add.pageCountHint.replace('{count}', '144'))
  // A number field with a label: the sheet's scan stays green in both rooms.
  await expectAccessible(page, 'the Add sheet with the finished-read page count')

  await field.fill('132')
  await page.getByTestId('add.submit').click()
  await expect(page.getByTestId('add')).toBeHidden()
  await expect(page.getByTestId('book.status')).toHaveText(en.status.finished)
  await untilStill(page)

  expect(await stored(member.id, seeded.id)).toEqual([{ page_count_override: 132, book_count: 144 }])

  // The Profile's Pages figure counts her own count, not the edition's.
  await page.getByTestId('book.sheet.close').click()
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await goto(page, '/profile')
  await expect(page.getByTestId('profile.library')).toBeVisible()
  await untilStill(page)
  await expect(page.getByTestId('profile.pages')).toHaveText('132')
  await expect(page.getByTestId('profile.pagesMissing')).toHaveCount(0)
})

test('a finished add refuses an invalid page count and follows the edition when left empty', async ({ page }) => {
  const member = await signedIn(page)
  const seeded = await seedCatalogue('Follows Edition')

  await openFinishedAdd(page, seeded)
  const field = page.getByTestId('add.pageCount')

  await field.fill('0')
  await page.getByTestId('add.submit').click()
  await expect(page.getByTestId('add.pageCountError')).toHaveText(en.add.pageCountInvalid)
  await expect(field).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByTestId('add')).toBeVisible()
  expect(await stored(member.id, seeded.id)).toEqual([])

  await field.fill('')
  await page.getByTestId('add.submit').click()
  await expect(page.getByTestId('add')).toBeHidden()
  await untilStill(page)
  expect(await stored(member.id, seeded.id)).toEqual([{ page_count_override: null, book_count: 144 }])

  // The finished read counts the edition's 144 pages.
  await page.getByTestId('book.sheet.close').click()
  await expect(page.getByTestId('book.sheet')).toHaveCount(0)
  await goto(page, '/profile')
  await expect(page.getByTestId('profile.library')).toBeVisible()
  await untilStill(page)
  await expect(page.getByTestId('profile.pages')).toHaveText('144')
})

test('a finished Manual book keeps its own Pages field as the count and shows no second page-count input', async ({ page }) => {
  const member = await signedIn(page)
  await page.getByTestId('shell.tab.library').click()
  await expect(page).toHaveURL(/\/library$/)
  await page.getByTestId('shell.tab.search').click()
  await page.getByTestId('search.query').fill('qxzvwlmbrt')
  await page.getByTestId('search.addManually').click()
  await expect(page.getByTestId('manual')).toBeVisible()

  await page.getByTestId('manual.title').fill('Manual counted')
  await page.getByTestId('manual.author').fill('Ida Beispiel')
  await page.getByTestId('manual.pageCount').fill('312')
  await page.getByTestId('manual.status.finished').click()
  await expect(page.getByTestId('manual.finished')).toBeVisible()
  // Only the form's Pages field: no finished-read override field beside it.
  await expect(page.getByTestId('manual.pageCount')).toHaveCount(1)
  await expect(page.getByTestId('manual')).not.toContainText(en.add.pageCount)

  await page.getByTestId('manual.action').click()
  await expect(page.getByTestId('manual')).toBeHidden()
  await expect(page.getByTestId('book.title')).toHaveText('Manual counted')
  await untilStill(page)

  const [book] = await sql<{ id: string }>(
    `select b.id from public.books b where b.owner_id = $1 and b.title = 'Manual counted'`,
    [member.id],
  )
  if (!book) throw new Error('the Manual book was not made')
  expect(await stored(member.id, book.id)).toEqual([{ page_count_override: null, book_count: 312 }])
})
