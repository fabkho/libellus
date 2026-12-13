import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { makeChapters, sharedBook, shelveBook } from '../tests/support/notes'
import { goto, signedIn } from './support'

/**
 * A page reference recognised **while it is typed** (utils/pageRefs.ts; components/notes/PageRefStrip.vue; docs/plans/page-refs.md,
 * slice 2): the preview strip over the composer's capsule. She types `S. 120` key by key and the strip draws it as the chip the posted
 * note will draw — the same component (`components/notes/PageRef.vue`), the same words, the same localised accessible name — above the
 * field and never inside it: the draft is hers, the parser is only read, and the field keeps every character typed, its value asserted
 * at every step.
 *
 * The two rules the announcement lives by are Vitest's (`tests/page-ref-announce.test.ts`, the set change); what this sees is the two of
 * them joined up in the browser: typing `S. 120` says it once — not for `S.`, `S. 1`, `S. 12` — and the strip arrives and goes with the
 * draft. The same flow runs twice: with the app's own Reduce Motion (the Playwright config's default, `reducedMotion: 'reduce'`) and
 * with motion on (`'no-preference'`) — no assertion on any animation, only that the strip is there and then gone.
 */

/** What a screen reader is told of `S. 120`, in the announcement's own frame. */
const SAID = en.notes.pageRefStrip.announce.replace('{names}', en.notes.pageRef.page.replace('{n}', '120'))

/** The chip's words and its name as the thread draws them for page 120 — the twin the strip's chip must be. */
const CHIP = 'S. 120'
const NAME = en.notes.pageRef.page.replace('{n}', '120')
const SENTENCE = 'S. 120: the sentence that struck me'

/**
 * The one flow, on whatever motion the describe below sets. She types the owner's own note — marker, page, colon, sentence — and the
 * strip reads it out of the draft as she goes; then she clears it away; then she writes it once more and sends it, so the chip the strip
 * drew can be compared with the chip the note draws.
 */
async function typingFlow(page: Page) {
  const member = await signedIn(page)
  const bookId = await shelveBook(member, sharedBook('Page Refs While Typing'), 'reading')
  await makeChapters(member, bookId, 2)
  await goto(page, `/notes/${bookId}/1`)

  const input = page.getByTestId('notesThread.input')
  const strip = page.getByTestId('notesThread.pageRefStrip')
  const chip = page.getByTestId('notesThread.pageRefStrip.chip')
  const status = page.getByTestId('notesThread.pageRefStrip.status')

  // Nothing of the strip while the draft is empty: no chip, no room above the capsule.
  await expect(chip).toHaveCount(0)
  await expect(strip).toBeHidden()

  // She types `S. 120`, key by key. The strip recognises the reference as it is completed (one chip, its words growing inside it), and
  // the field is hers: exactly what was typed, and the focus never left it (the strip takes no tap and no focus).
  await input.pressSequentially(CHIP)
  await expect(chip).toHaveCount(1)
  await expect(chip).toHaveText(CHIP)
  await expect(chip).toHaveAttribute('aria-label', NAME)
  await expect(input).toHaveValue(CHIP)
  await expect(input).toBeFocused()

  // The rest of the sentence: still one chip — the words after the reference are no reference — and every character is in the field.
  await input.pressSequentially(': the sentence that struck me')
  await expect(chip).toHaveCount(1)
  await expect(chip).toHaveText(CHIP)
  await expect(input).toHaveValue(SENTENCE)
  await expect(input).toBeFocused()

  // The announcement settles on the set the draft holds: the words of the chip's own name, once, in the frame. The half-typed
  // references (`S.`, `S. 1`, `S. 12`) were never said — the debounce waited for the typing to settle and the set to be one page 120.
  await expect(status).toHaveText(SAID)

  // Clearing the field takes the strip away and leaves nothing behind.
  await input.fill('')
  await expect(chip).toHaveCount(0)
  await expect(strip).toBeHidden()
  await expect(input).toHaveValue('')
  await expect(input).toBeFocused()

  // Once more, and sent: what the strip drew is what the note draws — the same words and the same name, and the body posted is still
  // the sentence exactly as she typed it (e2e/notes-page-ref.spec.ts holds the posted chip itself).
  await input.pressSequentially(SENTENCE)
  await expect(chip).toHaveCount(1)
  const words = (await chip.textContent())?.replace(/\s+/g, ' ').trim()
  const name = await chip.getAttribute('aria-label')
  await expect(input).toHaveValue(SENTENCE)
  await page.getByTestId('notesThread.send').click()

  const posted = page.getByTestId('notesThread.pageRef')
  await expect(posted).toHaveCount(1)
  await expect(posted).toHaveText(words ?? '')
  await expect(posted).toHaveAttribute('aria-label', name ?? '')
  // The draft the send emptied takes the strip with it.
  await expect(chip).toHaveCount(0)
  await expect(input).toHaveValue('')
}

test.describe('the strip while she types, with Reduce Motion', () => {
  // The app's own setting (docs/MOTION.md rule 4): every transition finishes at once, and the strip still arrives — this is the proof.
  test.use({ reducedMotion: 'reduce' })

  test('a reference recognised while typing shows the chip above the field', async ({ page }) => {
    await typingFlow(page)
  })
})

test.describe('the strip while she types, with motion', () => {
  test.use({ reducedMotion: 'no-preference' })

  test('a reference recognised while typing shows the chip above the field', async ({ page }) => {
    await typingFlow(page)
  })
})
