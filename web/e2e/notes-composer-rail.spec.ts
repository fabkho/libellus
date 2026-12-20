import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import en from '../i18n/locales/en.json' with { type: 'json' }
import { makeChapters, sharedBook, shelveBook } from '../tests/support/notes'
import { goto, signedIn } from './support'

/**
 * The composer rail (components/notes/NotesComposerRail.vue; docs/plans/composer-rail.md): the shared 34 px row above the capsule where
 * a page reference recognised **while it is typed** (utils/pageRefs.ts, utils/pageRefChips.ts) is drawn as the chip the posted note
 * will draw — the same component (`components/notes/PageRef.vue`), the same words, the same localised accessible name — and where the
 * Photo / GIF / Spoiler tools live. The reference chips lead, the tools follow, and the draft is hers: the parser is only read, the
 * field keeps every character typed and the focus never leaves it.
 *
 * The chip's identity is the point of the rail: typing `S. 120` key by key grows **one** chip's words inside it (no per-digit remount),
 * and a reference added before an existing one slides the old chip along instead of redrawing it (`data-chip-id` is the probe). The
 * announcement is Vitest's (`tests/page-ref-announce.test.ts`); what this sees is it joined up in the browser: typing `S. 120` says it
 * once — not for `S.`, `S. 1`, `S. 12`. The same flow runs twice: with the app's own Reduce Motion (the Playwright config's default,
 * `reducedMotion: 'reduce'`) and with motion on (`'no-preference'`) — no assertion on any animation, only that chips arrive and go.
 */

/** What a screen reader is told of `S. 120`, in the announcement's own frame. */
const SAID = en.notes.pageRefStrip.announce.replace('{names}', en.notes.pageRef.page.replace('{n}', '120'))

/** The chip's words and its name as the thread draws them for page 120 — the twin the rail's chip must be. */
const CHIP = 'S. 120'
const NAME = en.notes.pageRef.page.replace('{n}', '120')
const SENTENCE = 'S. 120: the sentence that struck me'
const INSERTED = 'S. 5 plus '

/**
 * The one flow, on whatever motion the describe below sets. She types the owner's own note — marker, page, colon, sentence — and the
 * rail reads it out of the draft as she goes; then she clears it away; then she writes it once more and sends it, so the chip the rail
 * drew can be compared with the chip the note draws.
 */
async function typingFlow(page: Page) {
  const member = await signedIn(page)
  const bookId = await shelveBook(member, sharedBook('Composer Rail While Typing'), 'reading')
  await makeChapters(member, bookId, 2)
  await goto(page, `/notes/${bookId}/1`)

  const input = page.getByTestId('notesThread.input')
  const chip = page.getByTestId('notesThread.rail.ref')
  const status = page.getByTestId('notesThread.rail.status')

  // The tools are always there: Photo, GIF, Spoiler, in that order, after where the references will lead. Nothing of a reference while
  // the draft is empty.
  await expect(page.getByTestId('notesThread.rail.photo')).toHaveText(en.notes.rail.photo)
  await expect(page.getByTestId('notesThread.rail.photo')).toHaveAccessibleName(en.notes.rail.photoLabel)
  await expect(page.getByTestId('notesThread.rail.gif')).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByTestId('notesThread.rail.gif')).toHaveText(en.notes.rail.gif)
  await expect(page.getByTestId('notesThread.rail.spoiler')).toHaveText(en.notes.rail.spoiler)
  await expect(chip).toHaveCount(0)

  // She types `S. 120`, key by key. The rail recognises the reference as it is completed (one chip, its words growing inside it), and
  // the field is hers: exactly what was typed, and the focus never left it (the rail takes no tap and no focus).
  await input.pressSequentially(CHIP)
  await expect(chip).toHaveCount(1)
  await expect(chip).toHaveText(CHIP)
  await expect(chip).toHaveAttribute('aria-label', NAME)
  await expect(input).toHaveValue(CHIP)
  await expect(input).toBeFocused()

  // The chip kept one identity across those keystrokes: still the same chip that first appeared at `S.`, growing, never remounting.
  const identity = await chip.getAttribute('data-chip-id')

  // The rest of the sentence: still one chip — the words after the reference are no reference — and every character is in the field.
  await input.pressSequentially(': the sentence that struck me')
  await expect(chip).toHaveCount(1)
  await expect(chip).toHaveAttribute('data-chip-id', identity)
  await expect(chip).toHaveText(CHIP)
  await expect(input).toHaveValue(SENTENCE)
  await expect(input).toBeFocused()

  // A reference added before the existing one enters at the head and the old chip slides along: it keeps its identity, whatever its
  // place in the row. Set the complete draft in one input event: typing a prefix at offset zero would temporarily glue characters onto
  // the existing marker, so the parser correctly removes that chip between keystrokes. The atomic edit isolates the rail's enter/move.
  await input.fill(INSERTED + SENTENCE)
  await expect(input).toHaveValue(INSERTED + SENTENCE)
  await expect(chip).toHaveCount(2)
  await expect(chip.nth(1)).toHaveAttribute('data-chip-id', identity)
  await expect(chip.nth(0)).toHaveText('S. 5')
  // Removing the prefix in one input event makes the inserted chip leave; the original keeps its identity.
  await input.fill(SENTENCE)
  await expect(input).toHaveValue(SENTENCE)
  await expect(chip).toHaveCount(1)
  await expect(chip).toHaveAttribute('data-chip-id', identity)

  // The announcement settles on the set the draft holds: the words of the chip's own name, once, in the frame. The half-typed
  // references (`S.`, `S. 1`, `S. 12`) were never said — the debounce waited for the typing to settle and the set to be one page 120.
  await expect(status).toHaveText(SAID)

  // Clearing the field takes the chips away and leaves nothing behind (the tools stay: they belong to every draft).
  await input.fill('')
  await expect(chip).toHaveCount(0)
  await expect(input).toHaveValue('')
  await expect(input).toBeFocused()

  // Once more, and sent: what the rail drew is what the note draws — the same words and the same name, and the body posted is still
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
  // The draft the send emptied takes the chips with it.
  await expect(chip).toHaveCount(0)
  await expect(input).toHaveValue('')
}

test.describe('the rail while she types, with Reduce Motion', () => {
  // The app's own setting (docs/MOTION.md rule 4): every transition finishes at once, and the chips still arrive — this is the proof.
  test.use({ reducedMotion: 'reduce' })

  test('a reference recognised while typing leads the rail, with one identity all along', async ({ page }) => {
    await typingFlow(page)
  })
})

test.describe('the rail while she types, with motion', () => {
  test.use({ reducedMotion: 'no-preference' })

  test('a reference recognised while typing leads the rail, with one identity all along', async ({ page }) => {
    await typingFlow(page)
  })
})
