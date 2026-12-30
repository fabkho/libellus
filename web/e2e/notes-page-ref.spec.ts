import type { Locator, Page } from '@playwright/test'
import { expect, test } from './fixtures'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { makeChapters, sharedBook, shelveBook, writeNote } from '../tests/support/notes'
import { sql } from '../tests/support/stack'
import { goto, reopen, signedIn } from './support'

/**
 * A page reference inside a note, drawn as a chip (utils/pageRefs.ts; components/notes/PageRef.vue; docs/plans/page-refs.md, slice 1,
 * the owner's direction A of docs/prototypes/page-refs/chips.html): she types `S. 120: the sentence that struck me` in the composer,
 * and the note comes back with `S. 120` as a chip and the colon and the sentence after it as ordinary text — while the note the
 * database holds is still, character for character, what she typed. The chip is a **label** in this slice: no ring, no tap, nothing
 * that promises a jump, and its accessible name is the reader's words ("page 120", "pages 120 to 125", "page 120, line 21") instead of
 * "S.120" spelled out; the words on it stay his own. Then the four forms he writes, at 412 px: no chip overflows its bubble, the join
 * is the chip's 2.6 px gap (never a space of any face), and the body is exactly as tall as the same words without a chip.
 *
 * The rules behind it are Vitest's (tests/page-refs.test.ts for the parser, tests/page-ref-chip.test.ts for the chip's characters and
 * the thread's guard); this is the two screens joined up, in the browser the fields cannot be read in.
 */

/** The four references the owner writes, the chip's words (his own, never reworded) and what a screen reader says of each. */
const FORMS: { body: string; chip: string; label: string; after?: string }[] = [
  { body: 'S. 120: the sentence that struck me', chip: 'S. 120', label: en.notes.pageRef.page.replace('{n}', '120'), after: ': the sentence that struck me' },
  { body: 'S. 120–125: the whole passage', chip: 'S. 120–125', label: en.notes.pageRef.pages.replace('{from}', '120').replace('{to}', '125') },
  { body: 'S. 120ff: and the rest of it', chip: 'S. 120ff', label: en.notes.pageRef.pageNextMany.replace('{n}', '120') },
  {
    body: 'S. 120 Z. 21: that line',
    chip: 'S. 120 Z. 21',
    label: en.notes.pageRef.pageAndLine
      .replace('{page}', en.notes.pageRef.page.replace('{n}', '120'))
      .replace('{line}', en.notes.pageRef.line.replace('{n}', '21')),
  },
]

/**
 * One note's bubble, by exactly the words in it: a bubble that answers another carries the quote's words too, so the body is what
 * tells them apart.
 */
const bubbleOf = (page: Page, words: string) =>
  page.getByTestId('notesThread.bubble').filter({ hasText: new RegExp(`^${words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) })

/**
 * What the chip does to the body it sits in, measured in the page: the body's own line height and height (a body is whole lines: a chip
 * that grew one would make the height more than whole lines of `line-height`), the chip's box and its margins (its margin box is what
 * takes part in the line), the join it draws, the gap it leaves before the text that follows it (the hole a ring's unearned padding
 * showed), and both scroll boxes, the test an overflowing chip fails.
 */
const measurement = (bubble: Locator) =>
  bubble.evaluate((element) => {
    const bubble = element as HTMLElement
    const chip = bubble.querySelector<HTMLElement>('[data-testid="notesThread.pageRef"]')
    const body = chip?.parentElement
    if (!chip || !body) throw new Error('this bubble draws no chip')
    const style = getComputedStyle(chip)
    // The first character of the text after the chip (Vue leaves empty text nodes between a template's fragments).
    let next = chip.nextSibling
    while (next && !(next.nodeType === Node.TEXT_NODE && next.textContent)) next = next.nextSibling
    let after: number | null = null
    if (next) {
      const first = document.createRange()
      first.setStart(next, 0)
      first.setEnd(next, 1)
      after = first.getBoundingClientRect().left - chip.getBoundingClientRect().right
    }
    return {
      lineHeight: parseFloat(getComputedStyle(body).lineHeight),
      bodyHeight: Math.round(body.getBoundingClientRect().height),
      chip: chip.getBoundingClientRect().height,
      chipMarginBox: chip.getBoundingClientRect().height + parseFloat(style.marginBlockStart) + parseFloat(style.marginBlockEnd),
      join: style.gap,
      padding: style.paddingInline,
      after,
      chipScroll: chip.scrollWidth,
      chipClient: chip.clientWidth,
      bubbleScroll: bubble.scrollWidth,
      bubbleClient: bubble.clientWidth,
    }
  })

test('Ida writes a page reference and it comes back as a chip, with the note still the words she typed', async ({ page }) => {
  const member = await signedIn(page)
  const bookId = await shelveBook(member, sharedBook('Page Refs'), 'reading')
  const room = await makeChapters(member, bookId, 3)
  const chapter = room.chapters.find((one) => one.position === 1)
  if (!chapter) throw new Error('Fixture failed: no chapter 1')
  // The chapter's thread (utils/notesRoute.ts: `/notes/<book>/<chapter>`, the whole book's being `whole`).
  await goto(page, `/notes/${bookId}/1`)

  // The note as she writes it today: the marker, the page, a colon, the sentence. Nothing of the composer changes.
  const typed = FORMS[0]
  if (!typed) throw new Error('Fixture failed: no first form')
  await page.getByTestId('notesThread.input').fill(typed.body)
  await page.getByTestId('notesThread.send').click()

  const bubble = bubbleOf(page, typed.body)
  await expect(bubble).toBeVisible()
  const chip = page.getByTestId('notesThread.pageRef')
  await expect(chip).toHaveCount(1)

  // The chip's words are his own `S. 120`, space included, and the colon and the sentence after it are ordinary text in the bubble.
  await expect(chip).toHaveText(typed.chip)
  // The text after the chip, node by node (Vue leaves empty text nodes between a template's fragments, which is why this is not one
  // `nextSibling`): the colon and the sentence are the bubble's ordinary text, outside the chip.
  expect(
    await chip.evaluate((element) => {
      let after = ''
      for (let node = element.nextSibling; node; node = node.nextSibling) after += node.textContent ?? ''
      return after
    }),
  ).toBe(typed.after)
  // The whole body is the note's own characters, character for character: nothing lost, nothing invented (a chip is a `span`, so a
  // space the template put between two of them would show up here).
  expect(await bubble.evaluate((element) => element.textContent)).toBe(typed.body)

  // It is a label: named in the reader's language, and nothing that promises a jump.
  await expect(chip).toHaveAttribute('aria-label', typed.label)
  await expect(chip.locator('a, button, [role="link"], [role="button"]')).toHaveCount(0)
  await expect(chip).toHaveAttribute('role', 'note')

  // What the database holds is still what she typed: the body was never rewritten, only drawn.
  const stored = await sql<{ id: string; body: string }>('select id, body from public.room_messages where room_id = $1 and author_id = $2 order by created_at desc', [room.id, member.id])
  const storedNote = stored[0]
  if (!storedNote) throw new Error('Fixture failed: no stored note')
  expect(storedNote.body).toBe(typed.body)

  // The other three forms, a note without one, and an answer that carries a reference and a quote, written through the repository:
  // every body is read back the way the thread drew it.
  for (const form of FORMS.slice(1)) await writeNote(member, room, chapter.id, form.body, 'private')
  await writeNote(member, room, chapter.id, 'A note with no reference at all', 'private')
  await writeNote(member, room, chapter.id, 'S120 L3: answering that', 'friends', storedNote.id)
  const opened = await reopen(page)
  await expect(opened.getByTestId('notesThread.message')).toHaveCount(6)

  for (const form of FORMS) {
    const drawn = bubbleOf(opened, form.body)
    await expect(drawn).toBeVisible()
    const chip = drawn.getByTestId('notesThread.pageRef')
    await expect(chip, form.body).toHaveCount(1)
    await expect(chip).toHaveText(form.chip)
    await expect(chip).toHaveAttribute('aria-label', form.label)
    expect(await drawn.evaluate((element) => element.textContent), form.body).toBe(form.body)

    // The line does not grow, the chip stays inside its bubble, the join is the chip's own 2.6 px and not a space, and the ring's 5 px
    // of room is not spent while no ring is drawn: the colon right after the figures sits against them, with no hole.
    const measured = await measurement(drawn)
    expect(measured.lineHeight, form.body).toBe(20)
    // A body is whole lines: a chip taller than the line would leave a remainder.
    expect(measured.bodyHeight % measured.lineHeight, form.body).toBe(0)
    // What a chip contributes to the line is its margin box, and it is no taller than the body's own line.
    expect(measured.chipMarginBox, form.body).toBeLessThanOrEqual(measured.lineHeight)
    expect(parseFloat(measured.join), form.body).toBeCloseTo(2.6, 1)
    expect(measured.padding, form.body).toBe('0px')
    // The colon abuts the figures (a text run starts where the chip's border box ends; the residue is subpixel rounding), where the
    // ring's 5 px of padding used to stand: half a pixel of slack, never the 5 px hole.
    expect(Math.abs(measured.after ?? Number.POSITIVE_INFINITY), form.body).toBeLessThan(1)
    expect(measured.chipScroll, form.body).toBeLessThanOrEqual(measured.chipClient)
    expect(measured.bubbleScroll, form.body).toBeLessThanOrEqual(measured.bubbleClient)
  }

  // An answer that holds a chip still draws its quote (the body slot is the base's whole body, so the quote is drawn in it).
  const answer = opened.getByTestId('notesThread.message').filter({ hasText: 'S120 L3: answering that' })
  await expect(answer.getByTestId('notesThread.quote')).toBeVisible()
  const answerChip = answer.getByTestId('notesThread.pageRef')
  await expect(answerChip).toHaveText('S120 L3')
  // The body's own span, beside the quote: its words, and nothing the quote added.
  expect(await answerChip.evaluate((element) => element.parentElement?.textContent)).toBe('S120 L3: answering that')
  expect(await answerChip.getAttribute('aria-label')).toBe(
    en.notes.pageRef.pageAndLine.replace('{page}', en.notes.pageRef.page.replace('{n}', '120')).replace('{line}', en.notes.pageRef.line.replace('{n}', '3')),
  )

  // A text without a reference keeps the base's body: the plain string, and no chip.
  const plain = bubbleOf(opened, 'A note with no reference at all')
  await expect(plain).toBeVisible()
  await expect(plain.getByTestId('notesThread.pageRef')).toHaveCount(0)
  expect(await plain.evaluate((element) => element.textContent)).toBe('A note with no reference at all')
})

/**
 * The owner's question, kept as a test: does a note that carried a page marker long before any of this existed get the chip too?
 *
 * The note below never passes through the composer or the repository: it goes straight into `public.room_messages` with `sql`, stamped a
 * year and a month ago, the way the rows written before this feature were. It is drawn with the chip anyway, and with its body unchanged,
 * because a chip is not stored: `pageRefSegments` runs while the bubble draws (docs/plans/page-refs.md, *Render time, not a column*). So
 * there is no backfill, no migration and nothing that has to know when a note was written — a note from before the chip exists looks
 * exactly like one written after it.
 *
 * Scope: this test is the **notes thread**. A buddy read draws the same chip now too (docs/plans/page-refs.md, slice 2;
 * `web/e2e/buddy-page-ref.spec.ts` is its flow) — the chip drawn here is unchanged either way.
 */
test('a page marker written long before the chip existed is drawn with the chip too', async ({ page }) => {
  const member = await signedIn(page)
  const bookId = await shelveBook(member, sharedBook('Page Refs Before The Chip'), 'reading')
  const room = await makeChapters(member, bookId, 3)
  const chapter = room.chapters.find((one) => one.position === 1)
  if (!chapter) throw new Error('Fixture failed: no chapter 1')
  const body = 'S. 120: written long before any of this existed'

  // Bypassing the repository and the composer both: this is the row an import, a migration or an old client would have left.
  const inserted = await sql<{ id: string; created_at: string }>(
    `insert into public.room_messages (room_id, section_id, author_id, client_id, kind, body, visibility, created_at)
     values ($1, $2, $3, gen_random_uuid(), 'text', $4, 'private', now() - interval '400 days')
     returning id, created_at`,
    [room.id, chapter.id, member.id, body],
  )
  const insertedRow = inserted[0]
  if (!insertedRow) throw new Error('Fixture failed: no inserted note')
  expect(Date.now() - new Date(insertedRow.created_at).getTime()).toBeGreaterThan(300 * 24 * 60 * 60 * 1000)

  await goto(page, `/notes/${bookId}/1`)
  const bubble = bubbleOf(page, body)
  await expect(bubble).toBeVisible()

  // The chip, its own words, and the reader's words for it.
  const chip = bubble.getByTestId('notesThread.pageRef')
  await expect(chip).toHaveCount(1)
  await expect(chip).toHaveText('S. 120')
  await expect(chip).toHaveAttribute('aria-label', en.notes.pageRef.page.replace('{n}', '120'))

  // The colon and everything after it are the bubble's ordinary text, and the body is its own characters, character for character.
  expect(
    await chip.evaluate((element) => {
      let after = ''
      for (let node = element.nextSibling; node; node = node.nextSibling) after += node.textContent ?? ''
      return after
    }),
  ).toBe(': written long before any of this existed')
  expect(await bubble.evaluate((element) => element.textContent)).toBe(body)

  // And the row is untouched: drawing the note wrote nothing back.
  expect((await sql<{ body: string }>('select body from public.room_messages where id = $1', [insertedRow.id]))[0]?.body).toBe(body)
})

test('a spoiler with a page reference stays veiled until Show anyway, then shows its chip and words', async ({ page }) => {
  const member = await signedIn(page)
  const bookId = await shelveBook(member, sharedBook('Page Refs Spoiler'), 'reading')
  const room = await makeChapters(member, bookId, 2)
  const chapter = room.chapters.find((one) => one.position === 1)
  if (!chapter) throw new Error('Fixture failed: no chapter 1')
  const body = 'S. 120: the ending is a secret'
  await writeNote(member, room, chapter.id, body, 'private')
  await sql(`update public.room_messages set spoiler = true where room_id = $1 and body = $2`, [room.id, body])

  await goto(page, `/notes/${bookId}/1`)
  const veil = page.getByTestId('notesThread.veil')
  await expect(veil).toHaveText(`${en.uiText.chat.veiled.label} · ${en.uiText.chat.veiled.show}`)
  // Before reveal the custom chip card is not mounted: the base draws the invisible, inert body behind the veil.
  await expect(page.getByTestId('notesThread.pageRef')).toHaveCount(0)
  await expect(page.getByText(body)).toBeHidden()

  await veil.click()
  await expect(page.getByTestId('notesThread.veil')).toHaveCount(0)
  const chip = page.getByTestId('notesThread.pageRef')
  await expect(chip).toBeVisible()
  await expect(chip).toHaveText('S. 120')
  await expect(chip).toHaveAttribute('aria-label', en.notes.pageRef.page.replace('{n}', '120'))
  await expect(page.getByText(body)).toBeVisible()
})
