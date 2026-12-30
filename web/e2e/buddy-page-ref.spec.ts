import type { BrowserContextOptions, Locator, Page } from '@playwright/test'
import { expect, test } from './fixtures'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { buddyOf, follows, joinRead, startRead } from '../tests/support/buddy'
import { sql } from '../tests/support/stack'
import { goto, signedIn, untilStill } from './support'

const defined = <T>(value: T | null | undefined, what = 'expected a value'): T => {
  if (value == null) throw new Error(what)
  return value
}

/**
 * A page reference inside a buddy read's message, drawn as the same chip a note has (utils/pageRefs.ts;
 * components/notes/PageRef.vue; docs/plans/page-refs.md, slice 2): Ida writes `S. 120: the sentence that struck me` in a
 * Section's thread and Ben, in a browser of his own, gets it with `S. 120` as a chip and the colon and the sentence after it as
 * ordinary text — while the message the database holds is still, character for character, what she typed. The chip is a **label**:
 * no ring, no tap, nothing that promises a jump, and its accessible name is the reader's words ("page 120", "page 120, line 21")
 * instead of "S.120" spelled out. Then the case the `#body` slot makes risky: a message that **answers another and holds a
 * reference** still draws its quote above the chip (the body slot is the base's whole card, so the card draws the quote too), on
 * both sides of the thread. And a message without a reference keeps the base's body untouched: no chip, the plain words. No
 * overflow: neither the chip nor the bubble scrolls sideways, and the line the chip sits in is the body's 20 px as before. The
 * flow runs in both themes (the chip's ink inverts over her own ink bubble).
 *
 * The rules behind it are Vitest's (tests/page-refs.test.ts for the parser, tests/page-ref-chip.test.ts for the chip's characters
 * and the thread's guard); this is the buddy thread joined up, in the browser the fields cannot be read in. The notes thread's own
 * flow is web/e2e/notes-page-ref.spec.ts (the same chip, the same checks).
 */

/** The message as she writes it today: the marker, the page, a colon, the sentence — and what the chip shows and says of it. */
const TYPED = {
  body: 'S. 120: the sentence that struck me',
  chip: 'S. 120',
  label: en.notes.pageRef.page.replace('{n}', '120'),
  after: ': the sentence that struck me',
}

/** The answer that holds a reference of its own: a page and a line, the one chip the two halves make. */
const ANSWER = {
  body: 'S120 L3: answering that',
  chip: 'S120 L3',
  label: en.notes.pageRef.pageAndLine
    .replace('{page}', en.notes.pageRef.page.replace('{n}', '120'))
    .replace('{line}', en.notes.pageRef.line.replace('{n}', '3')),
}

/** A message with no reference at all: the base draws its body, exactly as it did before any of this. */
const PLAIN = 'A message with no reference at all'

/** The first message with these words: an answer that quotes a message carries its words too, and comes after it. */
const bubble = (page: Page, text: string) => page.getByTestId('buddyThread.message').filter({ hasText: text }).first()

/**
 * What the chip does to the body it sits in, measured in the page (the notes flow's measurement, one thread along): the body's own
 * line height and height, the chip's box and its margins (its margin box is what takes part in the line), the join it draws, the gap
 * it leaves before the text that follows it, and both scroll boxes — the test an overflowing chip fails.
 */
const measurement = (card: Locator) =>
  card.evaluate((element) => {
    const card = element as HTMLElement
    const chip = card.querySelector<HTMLElement>('[data-testid="buddyThread.pageRef"]')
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
      chipMarginBox: chip.getBoundingClientRect().height + parseFloat(style.marginBlockStart) + parseFloat(style.marginBlockEnd),
      join: style.gap,
      after,
      chipScroll: chip.scrollWidth,
      chipClient: chip.clientWidth,
      cardScroll: card.scrollWidth,
      cardClient: card.clientWidth,
    }
  })

/** Two members, a read and the first Section's thread: Ida the host, Ben the other reader, each with her marker on Section 1. */
async function pair(page: Page, browser: import('@playwright/test').Browser) {
  const context = await browser.newContext(test.info().project.use as BrowserContextOptions)
  const ben = await context.newPage()
  const ida = await signedIn(page)
  const benMember = await signedIn(ben)
  await Promise.all([ida, benMember].map((member, i) => sql(`update auth.users set raw_user_meta_data = raw_user_meta_data || jsonb_build_object('name', $2::text) where id = $1`, [member.id, i ? 'Ben' : 'Ida'])))
  await follows(ida, benMember)
  const made = await startRead(ida, { title: 'Page Refs', parts: 2, link: true })
  await joinRead(benMember, defined(made.linkToken))
  for (const member of [ida, benMember]) expect((await buddyOf(member).setHand(made.id, 1)).error).toBeNull()
  const [first] = defined((await buddyOf(ida).read(made.id)).data).chapters
  return { context, ben, idaMember: ida, benMember, made, section: defined(first).id, thread: `/together/${made.id}/${defined(first).id}` }
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`${scheme} theme`, () => {
    test.use({ colorScheme: scheme })

    test('Ida writes a page reference and Ben gets it as a chip, with the message still the words she typed', async ({ page, browser }) => {
      test.setTimeout(120_000)
      const { context, ben, idaMember, made, thread } = await pair(page, browser)
      try {
        await goto(ben, thread)
        await expect(ben.getByTestId('buddyThread.screen')).toHaveAttribute('data-status', 'ready')
        await goto(page, thread)
        await expect(page.getByTestId('buddyThread.screen')).toHaveAttribute('data-status', 'ready')

        // Ida writes it as the owner writes it today: the marker, the page, a colon, the sentence. Nothing of the composer changes.
        await page.getByTestId('buddyThread.input').fill(TYPED.body)
        await page.getByTestId('buddyThread.send').click()

        // Ben gets it live, and it holds one chip.
        const first = bubble(ben, TYPED.body)
        await expect(first).toBeVisible({ timeout: 15_000 })
        const chip = first.getByTestId('buddyThread.pageRef')
        await expect(chip).toHaveCount(1)

        // The chip's words are his own `S. 120`, space included, and the colon and the sentence after it are ordinary text in the bubble.
        await expect(chip).toHaveText(TYPED.chip)
        expect(
          await chip.evaluate((element) => {
            let after = ''
            for (let node = element.nextSibling; node; node = node.nextSibling) after += node.textContent ?? ''
            return after
          }),
        ).toBe(TYPED.after)
        // The whole body is the message's own characters, character for character: nothing lost, nothing invented.
        expect(await first.getByTestId('buddyThread.bubble').evaluate((element) => element.textContent)).toBe(TYPED.body)

        // It is a label: named in the reader's language, and nothing that promises a jump.
        await expect(chip).toHaveAttribute('aria-label', TYPED.label)
        await expect(chip).toHaveAttribute('role', 'note')
        await expect(chip.locator('a, button, [role="link"], [role="button"]')).toHaveCount(0)

        // What the database holds is still what she typed: the body was never rewritten, only drawn.
        const stored = await sql<{ body: string }>('select body from public.buddy_messages where buddy_read_id = $1 order by created_at', [made.id])
        expect(stored.map((row) => row.body)).toEqual([TYPED.body])

        // The answer that makes the body slot risky: Ben answers the message and holds a reference of his own, so the card must draw
        // the quote above the chip.
        await untilStill(ben)
        await first.getByTestId('buddyThread.react').focus()
        await ben.keyboard.press('Enter')
        await expect(ben.getByTestId('buddyThread.reactionBar')).toBeVisible()
        await ben.getByTestId('buddyThread.reactionReply').click()
        await expect(ben.getByTestId('buddyThread.quoteBar')).toBeVisible()
        await expect(ben.getByTestId('buddyThread.quoteBarPreview')).toHaveText(TYPED.body)
        await ben.getByTestId('buddyThread.input').fill(ANSWER.body)
        await ben.getByTestId('buddyThread.send').click()

        // His own answer: the quote of the message it answers, and its chip — on the ink bubble his chip's words are on-ink.
        const answer = bubble(ben, ANSWER.body)
        await expect(answer.getByTestId('buddyThread.quote')).toBeVisible()
        await expect(answer.getByTestId('buddyThread.quotePreview')).toHaveText(TYPED.body)
        await expect(answer.getByTestId('buddyThread.quoteName')).toHaveText('Ida')
        const answerChip = answer.getByTestId('buddyThread.pageRef')
        await expect(answerChip).toHaveText(ANSWER.chip)
        await expect(answerChip).toHaveAttribute('aria-label', ANSWER.label)
        // The body's own span, beside the quote: its words, and nothing the quote added.
        expect(await answerChip.evaluate((element) => defined(element.parentElement).textContent)).toBe(ANSWER.body)

        // And Ida sees the same thing live: the quote drawn correctly over a message that holds a reference.
        const there = bubble(page, ANSWER.body)
        await expect(there.getByTestId('buddyThread.quotePreview')).toHaveText(TYPED.body, { timeout: 10_000 })
        await expect(there.getByTestId('buddyThread.pageRef')).toHaveText(ANSWER.chip)

        // A text without a reference keeps the base's body: the plain string, and no chip.
        await page.getByTestId('buddyThread.input').fill(PLAIN)
        await page.getByTestId('buddyThread.send').click()
        const plain = bubble(ben, PLAIN)
        await expect(plain).toBeVisible({ timeout: 15_000 })
        await expect(plain.getByTestId('buddyThread.pageRef')).toHaveCount(0)
        expect(await plain.getByTestId('buddyThread.bubble').evaluate((element) => element.textContent)).toBe(PLAIN)

        // The stored bodies are still, character for character, what the two typed.
        const all = await sql<{ body: string }>('select body from public.buddy_messages where buddy_read_id = $1 order by created_at', [made.id])
        expect(all.map((row) => row.body)).toEqual([TYPED.body, ANSWER.body, PLAIN])

        // The line does not grow, the chip stays inside its bubble, and the join is the chip's own 2.6 px and not a space — on the
        // plain card and on the answer's (which draws its quote above the words).
        for (const card of [first.getByTestId('buddyThread.bubble'), answer.getByTestId('buddyThread.bubble')]) {
          const measured = await measurement(card)
          expect(measured.lineHeight).toBe(20)
          // A body is whole lines: a chip taller than the line would leave a remainder.
          expect(measured.bodyHeight % measured.lineHeight).toBe(0)
          // What a chip contributes to the line is its margin box, and it is no taller than the body's own line.
          expect(measured.chipMarginBox).toBeLessThanOrEqual(measured.lineHeight)
          expect(parseFloat(measured.join)).toBeCloseTo(2.6, 1)
          expect(Math.abs(measured.after ?? Number.POSITIVE_INFINITY)).toBeLessThan(1)
          expect(measured.chipScroll).toBeLessThanOrEqual(measured.chipClient)
          expect(measured.cardScroll).toBeLessThanOrEqual(measured.cardClient)
        }
        void idaMember
      } finally {
        await context.close()
      }
    })
  })
}
