import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { makeChapters, notesOf, sharedBook, shelveBook, writeNote } from '../tests/support/notes'
import { goto, signedIn } from './support'

/**
 * The chapter count of a Book, corrected from the Notes page (docs/plans/book-notes.md parts 2.2, 5; docs/parity.md, *Notes page*): a count
 * typed one digit too long (20 for a Book of 7) is mended through the ⋯ and its *Chapter count* sheet, and the list redraws to 7. The row is
 * offered only while the page says the count is hers to change (`chapterEdit`, decided by `book_notes`): once a chapter of the Book holds a
 * note, the menu has no count row at all, so nothing on the screen reveals which chapter it is. The rules are pgTAP's
 * (supabase/tests/book_notes_rules_test.sql), the sheet's refusals Vitest's (tests/chapter-count-sheet.test.ts).
 */

const sub = (count: number) => {
  const [, second] = en.notes.page.sub.split(' | ')
  if (second === undefined) throw new Error('notes.page.sub has no count variant')
  return second.replace('{count}', String(count))
}
const rows = (page: Page) => page.getByTestId('notes.chapter.row')

test('Ida types 20 chapters for a Book of 7 and corrects it through the menu and its sheet', async ({ page }) => {
  const member = await signedIn(page)
  const bookId = await shelveBook(member, sharedBook('Chapter Count'), 'reading')

  // Nobody has made the chapters: the page asks, and 20 is one digit too many. The list is 20 and *The whole book*.
  await goto(page, `/notes/${bookId}`)
  await expect(page.getByTestId('notes.count.title')).toHaveText(en.notes.count.title)
  await page.getByTestId('notes.count.field').fill('20')
  await page.getByTestId('notes.count.make').click()
  await expect(rows(page)).toHaveCount(21)
  await expect(page.getByTestId('notes.sub')).toHaveText(sub(20))

  // The ⋯ offers *Chapter count* beside *Add chapters*; the sheet opens on the count there is, not empty.
  await page.getByTestId('notes.more').click()
  await expect(page.getByTestId('notes.menu')).toBeVisible()
  await expect(page.getByTestId('notes.menu.add')).toBeVisible()
  await page.getByTestId('notes.menu.count').click()
  await expect(page.getByTestId('notes.editCount')).toBeVisible()
  await expect(page.getByTestId('notes.editCount.field')).toHaveValue('20')
  // Not the owner's: no administrator line.
  await expect(page.getByTestId('notes.editCount.owner')).toHaveCount(0)

  // 7 saves, the sheet closes, and the page is the list it now has: seven chapters and *The whole book*.
  await page.getByTestId('notes.editCount.field').fill('7')
  await page.getByTestId('notes.editCount.action').click()
  await expect(page.getByTestId('notes.editCount')).toBeHidden()
  await expect(rows(page)).toHaveCount(8)
  await expect(page.getByTestId('notes.sub')).toHaveText(sub(7))
  // The Book's own page follows too (the count the sheet wrote, read back through the repository).
  expect((await notesOf(member).page(bookId)).data?.room?.chapterCount).toBe(7)
})

test('a Book whose chapter holds a note has no count row in the menu at all', async ({ page }) => {
  const member = await signedIn(page)
  const bookId = await shelveBook(member, sharedBook('Chapter Count With A Note'), 'reading')
  const room = await makeChapters(member, bookId, 12)
  const fourth = room.chapters.find((c) => c.position === 4)
  if (!fourth) throw new Error('Fixture failed: no fourth chapter')
  await writeNote(member, room, fourth.id, 'A note, so the count is not hers to change', 'private')

  await goto(page, `/notes/${bookId}`)
  await expect(rows(page)).toHaveCount(13)
  await page.getByTestId('notes.more').click()
  await expect(page.getByTestId('notes.menu')).toBeVisible()
  await expect(page.getByTestId('notes.menu.add')).toBeVisible()
  await expect(page.getByTestId('notes.menu.count')).toHaveCount(0)
})
